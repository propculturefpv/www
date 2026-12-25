import type { APIRoute } from "astro";
import { authEnv } from "../../../lib/auth/store";
import { requireSession } from "../../../lib/auth/viewer";
import { MAX_COLLECTION_CLIPS, type CollectionRow } from "../../../lib/clips/collection";
import { addClip, countClips, getCollection } from "../../../lib/clips/collections";
import {
  MAX_CLIP_BYTES,
  MAX_PARTS,
  PART_SIZE,
  TTL_DAYS,
  videoKey,
} from "../../../lib/clips/config";
import { formatSize } from "../../../lib/clips/format.js";
import { hashToken, isClipId, newClipId, newOwnerToken } from "../../../lib/clips/id";
import { buildMeta, encodeMeta } from "../../../lib/clips/meta";
import { clipEnv, fail, json, noBackend } from "../../../lib/clips/store";
import { sniffContainer } from "../../../lib/clips/sniff";

export const prerender = false;

/**
 * Opens an upload.
 *
 * The client sends what it knows about the file plus its first 16 bytes, and
 * gets back an id, an owner token and a multipart upload to push parts into.
 * Nothing is written anywhere else: the multipart upload id is handed to the
 * client and handed back at complete, so there is no half-finished-upload table
 * to keep, and an abandoned upload is cleaned up by the bucket's
 * abort-multipart rule rather than by us.
 *
 * The 16 bytes are what let us set the right content type on an object whose
 * type cannot be changed after this call, and they are checked again against
 * the real first part in `part.ts`.
 */
export const POST: APIRoute = async ({ request }) => {
  const env = clipEnv();
  if (!env) return noBackend();

  // Uploading requires a member session; an anonymous poster never reaches
  // the bucket.
  const session = await requireSession(request);
  if (!session) return fail(401, "Sign in to upload clips.");

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return fail(400, "Expected JSON.");
  }

  const size = Number(body.size);
  if (!Number.isFinite(size) || size <= 0) {
    return fail(400, "Missing file size.");
  }
  if (size > MAX_CLIP_BYTES) {
    return fail(413, `That clip is over the ${formatSize(MAX_CLIP_BYTES)} limit. Trim it first.`);
  }

  const head = decodeHead(body.head);
  if (!head) return fail(400, "Missing the file header.");

  const contentType = sniffContainer(head);
  if (!contentType) {
    return fail(
      415,
      "That does not look like a video. MP4, MOV and WebM are the ones that play in a browser.",
    );
  }

  // Optional: the collection this clip is being dropped into.
  const target = await resolveCollection(body.collectionId, session.memberId);
  if (target instanceof Response) return target;

  const id = newClipId();
  const ownerToken = newOwnerToken();
  const meta = buildMeta({
    filename: body.filename,
    contentType,
    title: body.title as string | undefined,
    ownerHash: await hashToken(ownerToken),
    // Recorded so the uploader can manage this clip from any device, not just
    // the browser that happens to be holding the token.
    memberId: session.memberId,
    duration: body.duration as number | undefined,
    width: body.width as number | undefined,
    height: body.height as number | undefined,
  });

  const upload = await env.bucket.createMultipartUpload(videoKey(id), {
    httpMetadata: {
      contentType,
      // Immutable because the id is random and the bytes behind it never
      // change. The expiry is enforced by the route, not by the cache, and the
      // max-age is deliberately shorter than the TTL so an edge does not go on
      // serving a clip that has aged out.
      cacheControl: "public, max-age=86400, immutable",
    },
    customMetadata: encodeMeta(meta),
  });

  // Recorded only once the upload has actually opened, so an id that failed to
  // get a multipart upload behind it never ends up claimed by a collection.
  // Until the client finishes pushing parts there is still no object to head,
  // so the collection page simply counts this clip as missing for the minutes
  // the upload takes and picks it up once it lands. That is the same skip that
  // covers deleted clips, so no extra state is needed to track "uploading".
  if (target) await addClip(target.db, target.id, id, target.position);

  return json({
    id,
    ownerToken,
    uploadId: upload.uploadId,
    partSize: PART_SIZE,
    partCount: Math.max(1, Math.ceil(size / PART_SIZE)),
    maxParts: MAX_PARTS,
    contentType,
    expiresAt: meta.expiresAt,
    ttlDays: TTL_DAYS,
  });
};

interface CollectionTarget {
  db: D1Database;
  id: string;
  /** Where this clip lands in the order. The count as it stood at check time. */
  position: number;
}

/**
 * Works out which collection, if any, this upload belongs to.
 *
 * Returns null when the client did not ask for one (the ordinary case, and the
 * behavior this route had before collections existed), a target when the
 * member may add to it, or the Response to send back when they may not.
 *
 * Every refusal short of "that collection is full" is the same 403 with the
 * same wording: not found, expired, and owned by someone else are deliberately
 * indistinguishable. Collection ids are unguessable, and a signed-in member
 * being told apart "no such collection" from "not yours" would turn this route
 * into an oracle for which ids exist. The ownership check itself is the load
 * bearing part: without it any member could push clips into any collection
 * whose link they had been sent.
 */
async function resolveCollection(
  raw: unknown,
  memberId: string,
): Promise<CollectionTarget | Response | null> {
  if (raw === undefined || raw === null || raw === "") return null;

  const refused = fail(403, "That collection is not yours to add to.");
  if (!isClipId(raw)) return refused;

  // Collections live in D1 while clips do not, so a checkout with a bucket but
  // no database can still take ordinary uploads and only refuses this one
  // extra. Falling through would silently drop the clip out of the collection
  // the pilot asked for, which is worse than saying so.
  const auth = authEnv();
  if (!auth) {
    return fail(
      503,
      "Collections are not configured on this server. Run it with `npm run preview`, which starts the Workers runtime with the database bound.",
    );
  }

  const row: CollectionRow | null = await getCollection(auth.db, raw);
  if (!row) return refused;
  if (Date.now() >= row.expiresAt) return refused;
  if (row.memberId !== memberId) return refused;

  const position = await countClips(auth.db, row.id);
  if (position >= MAX_COLLECTION_CLIPS) {
    return fail(
      409,
      `A collection holds ${MAX_COLLECTION_CLIPS} clips. Start another one for the rest.`,
    );
  }

  return { db: auth.db, id: row.id, position };
}

/** The client sends the header as base64 so it fits in a JSON body. */
function decodeHead(raw: unknown): Uint8Array | null {
  if (typeof raw !== "string" || raw.length === 0 || raw.length > 256) return null;
  try {
    const binary = atob(raw);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
  } catch {
    return null;
  }
}
