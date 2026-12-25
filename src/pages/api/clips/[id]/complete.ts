import type { APIRoute } from "astro";
import { requireSession } from "../../../../lib/auth/viewer";
import { MAX_CLIP_BYTES, MAX_PARTS, videoKey } from "../../../../lib/clips/config";
import { isClipId } from "../../../../lib/clips/id";
import { decodeMeta } from "../../../../lib/clips/meta";
import {
  clipEnv,
  deleteClip,
  fail,
  json,
  noBackend,
  publicClip,
} from "../../../../lib/clips/store";

export const prerender = false;

const FALLBACK_SITE = "https://propculturefpv.com";

/**
 * Closes an upload and makes the clip real.
 *
 * Until this runs the parts exist but no object does, so an upload abandoned
 * halfway leaves nothing to serve and nothing to clean up by hand.
 */
export const POST: APIRoute = async ({ request, params, site }) => {
  const env = clipEnv();
  if (!env) return noBackend();

  if (!(await requireSession(request))) return fail(401, "Sign in to upload clips.");

  const id = params.id;
  if (!isClipId(id)) return fail(404, "No such clip.");

  let body: { uploadId?: unknown; parts?: unknown };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return fail(400, "Expected JSON.");
  }

  const uploadId = body.uploadId;
  if (typeof uploadId !== "string" || !uploadId) return fail(400, "Missing upload id.");

  const parts = normaliseParts(body.parts);
  if (!parts) return fail(400, "Missing or malformed part list.");

  const upload = env.bucket.resumeMultipartUpload(videoKey(id), uploadId);
  let object;
  try {
    object = await upload.complete(parts);
  } catch {
    return fail(409, "Could not finish that upload. Some parts did not arrive. Start again.");
  }

  // Read the record back off the stored object rather than trusting what
  // `complete()` handed back.
  //
  // customMetadata is set once, at createMultipartUpload, and real R2 does not
  // populate it on the object returned by complete(). Miniflare does, which is
  // exactly why every local test passed and the first real upload in
  // production came back 500. Anything that needs the record after a multipart
  // upload has to head the object for it.
  let meta = decodeMeta(object.customMetadata);
  let size = object.size;
  if (!meta) {
    const stored = await env.bucket.head(videoKey(id));
    if (stored) {
      meta = decodeMeta(stored.customMetadata);
      size = stored.size;
    }
  }

  if (!meta) {
    // Deliberately does NOT delete the object, which is what the first version
    // of this did. The upload succeeded, the bytes are the member's, and they
    // may have just spent ten minutes of a phone tether on them; a metadata
    // read coming back empty is not a reason to destroy that. Nothing can
    // serve the clip without a record (loadClip refuses it), and the bucket's
    // lifecycle rule sweeps it within three days, so leaving it costs nothing
    // and throwing it away costs the upload.
    return fail(500, "That upload finished but its details did not. Please tell Nicholas.");
  }

  // The link is built from the host this request arrived on, not from the
  // configured site, so a link copied off a preview deployment or off
  // localhost points back at where it was made instead of at production.
  // Oversized is a policy breach rather than a mishap, and the part limits make
  // it unreachable arithmetic, so this one does delete.
  if (size > MAX_CLIP_BYTES) {
    await deleteClip(env, id);
    return fail(413, "That clip is over the size limit.");
  }

  const base = new URL(request.url).origin || site?.toString() || FALLBACK_SITE;
  return json({
    ...publicClip(id, { meta, size, uploaded: object.uploaded }),
    url: new URL(`/c/${id}`, base).toString(),
  });
};

/**
 * R2 wants the parts in ascending order with no gaps. The client sends them in
 * whatever order they finished, since it uploads several at once.
 */
function normaliseParts(raw: unknown): R2UploadedPart[] | null {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > MAX_PARTS) return null;

  const parts: R2UploadedPart[] = [];
  for (const entry of raw) {
    const partNumber = Number((entry as R2UploadedPart)?.partNumber);
    const etag = (entry as R2UploadedPart)?.etag;
    if (!Number.isInteger(partNumber) || partNumber < 1 || partNumber > MAX_PARTS) return null;
    if (typeof etag !== "string" || !etag) return null;
    parts.push({ partNumber, etag });
  }

  parts.sort((a, b) => a.partNumber - b.partNumber);
  for (let i = 0; i < parts.length; i++) {
    if (parts[i].partNumber !== i + 1) return null;
  }
  return parts;
}
