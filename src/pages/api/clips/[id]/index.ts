import type { APIRoute } from "astro";
import { requireAdmin } from "../../../../lib/admin/config";
import { authEnv, forgetClip } from "../../../../lib/auth/store";
import { requireSession } from "../../../../lib/auth/viewer";
import { R2_MAX_PUT_BYTES, videoKey } from "../../../../lib/clips/config";
import { isClipId } from "../../../../lib/clips/id";
import { cleanTitle, encodeMeta } from "../../../../lib/clips/meta";
import { ownsClip } from "../../../../lib/clips/mine";
import {
  clipEnv,
  deleteClip,
  fail,
  json,
  loadClip,
  noBackend,
  publicClip,
} from "../../../../lib/clips/store";

export const prerender = false;

/** What the share page polls to keep its countdown honest. */
export const GET: APIRoute = async ({ params }) => {
  const env = clipEnv();
  if (!env) return noBackend();

  const id = params.id;
  if (!isClipId(id)) return fail(404, "No such clip.");

  const found = await loadClip(env, id);
  if (found.state === "expired") return fail(410, "That clip has expired.");
  if (found.state === "missing") return fail(404, "No such clip.");

  return json(publicClip(id, found.clip));
};

/**
 * Retitles a clip.
 *
 * Read the note on the rewrite below before touching this. Changing a clip's
 * title is not a cheap operation and there is no version of it that is, given
 * where the title is stored.
 *
 * No 401 here, unlike DELETE. Anyone at all can already read this clip's record
 * through the GET above, so answering 404 or 410 before checking credentials
 * tells a caller nothing they could not learn a line higher up.
 */
export const PATCH: APIRoute = async ({ request, params }) => {
  const env = clipEnv();
  if (!env) return noBackend();

  const id = params.id;
  if (!isClipId(id)) return fail(404, "No such clip.");

  const found = await loadClip(env, id);
  if (found.state === "expired") return fail(410, "That clip has expired.");
  if (found.state === "missing") return fail(404, "No such clip.");

  if (!(await ownsClip(request, found.clip.meta))) {
    return fail(403, "That clip is not yours to edit.");
  }

  let body: Record<string, unknown> | null = null;
  try {
    body = (await request.json()) as Record<string, unknown> | null;
  } catch {
    body = null;
  }

  // Same cleaner the upload path uses: strips control characters and caps the
  // length. The title is rendered on the share page and on every collection
  // that claims this clip, so it does not get stored raw. An empty title is a
  // legitimate result (a pilot clearing one), not a 400.
  const title = cleanTitle(body?.title);

  // A no-op PATCH costs nothing. Worth the branch rather than the tidier
  // unconditional write: see what an actual write costs, below. A client that
  // saves on blur will send the unchanged title every time the pilot tabs
  // through the field, and each of those would otherwise re-write the media.
  if (title === found.clip.meta.title) {
    return json(publicClip(id, found.clip));
  }

  // R2 will not take this object back in a single put, so the rewrite below
  // cannot succeed. Say so now instead of streaming gigabytes first.
  if (found.clip.size > R2_MAX_PUT_BYTES) {
    return fail(413, "That clip is too large to retitle. Its title stays as it was uploaded.");
  }

  const key = videoKey(id);

  // The expensive part, and the reason this comment is long.
  //
  // A clip's whole record lives in its R2 object's custom metadata (see
  // meta.ts), and R2's Workers binding has no way to change that metadata in
  // place. The binding is head / get / put / createMultipartUpload /
  // resumeMultipartUpload / delete / list, and none of those touch metadata
  // without also carrying a body. There is no copy, and `put` has no
  // metadata-only mode.
  //
  // The only server-side metadata edit R2 offers at all is CopyObject over the
  // S3 API, with `x-amz-metadata-directive: REPLACE` (or R2's `MERGE`
  // extension) and the source and destination set to the same key. That does
  // not move bytes, but it is not reachable from a binding: it needs R2 S3
  // credentials and a SigV4-signed request, which this Worker has neither the
  // secrets nor the signing code for. If retitling ever becomes common, that
  // is the fix, not this.
  //
  // So: a retitle re-writes the entire object. Changing one string on a 5 GiB
  // clip (`R2_MAX_PUT_BYTES`, the most this can rewrite) streams 5 GiB out of
  // R2 and back into it, billed as
  // a Class B read plus a Class A write, and takes as long as that takes. It
  // is streamed rather than buffered so it will not blow the isolate's memory,
  // but it is genuinely a full re-upload and should be treated as one.
  const object = await env.bucket.get(key);
  // The clip aged out or was deleted between the head above and this get. Rare,
  // and reported as the missing clip it now is.
  if (!object) return fail(404, "No such clip.");

  const meta = { ...found.clip.meta, title };

  // `httpMetadata` is passed straight back through. It carries the content type
  // and the cache-control the upload set, and a put that omits it would drop
  // both: the clip would come back as a download rather than playing, and the
  // edge would stop caching it.
  const written = await env.bucket.put(key, object.body, {
    httpMetadata: object.httpMetadata,
    customMetadata: encodeMeta(meta),
  });

  // The poster (`posterKey`) is a separate object and is untouched, which is
  // right: nothing about it changes when the title does.
  return json(
    publicClip(id, { meta, size: written.size, uploaded: written.uploaded }),
  );
};

/**
 * Takes a clip down early.
 *
 * Two proofs are accepted, and either is enough. The owner token is minted at
 * create, handed back once, and never stored in the clear: the object carries
 * only its SHA-256, so the only copy is the one in the uploader's browser.
 * That copy is per-browser, which is why the clip also records the member who
 * uploaded it; a pilot signed in on their phone can delete a clip they pushed
 * from a laptop. Clips uploaded before that field existed have no member
 * recorded and are still token-only, so losing the token there still means
 * waiting out the three days. See `ownsClip`.
 *
 * There is a third proof, and it is the only one that is not about ownership:
 * an admin on the ADMIN_MEMBER_IDS allowlist may take any clip down from the
 * console at /admin/clips. A share link is public to anybody who has it, so
 * "wait three days" is not an answer when something is up that should not be.
 * It is checked after `ownsClip` rather than instead of it, so the ordinary
 * path is untouched and an admin deleting their own clip never reaches it.
 * Note what this does NOT extend to: PATCH above is still owner-only, because
 * an admin editing somebody's title is not moderation, it is ventriloquism.
 */
export const DELETE: APIRoute = async ({ request, params }) => {
  const env = clipEnv();
  if (!env) return noBackend();

  const id = params.id;
  if (!isClipId(id)) return fail(404, "No such clip.");

  // Both proofs are checked for presence before the clip is loaded, so a caller
  // with neither is told to authenticate instead of being told whether the id
  // exists. `ownsClip` reads the session again below; that is a cookie and an
  // HMAC verify, no store to hit, so it is cheaper than restructuring around it.
  const token = request.headers.get("x-clip-token");
  const session = await requireSession(request);
  if (!token && !session) {
    return fail(401, "Sign in, or send the owner token for that clip.");
  }

  const found = await loadClip(env, id);
  // An expired clip is already deleting itself, so report the delete as done
  // rather than making the caller reason about the difference.
  if (found.state === "expired") return json({ deleted: true });
  if (found.state === "missing") return fail(404, "No such clip.");

  if (!(await ownsClip(request, found.clip.meta)) && !(await requireAdmin(request))) {
    return fail(403, "That clip is not yours to delete.");
  }

  await deleteClip(env, id);

  // Clear the download ledger too, so a clip deleted early does not leave
  // rows behind for an id that will never resolve to anything again. Guarded
  // because a checkout with no D1 bound has `authEnv()` come back null the
  // same way `clipEnv()` does for the bucket, and that is a normal
  // configuration, not an error, so it must not throw here.
  const auth = authEnv();
  if (auth) await forgetClip(auth, id);

  return json({ deleted: true });
};
