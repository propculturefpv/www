import type { APIRoute } from "astro";
import { authEnv } from "../../../lib/auth/store";
import { requireSession } from "../../../lib/auth/viewer";
import { clipEnv, fail, json } from "../../../lib/clips/store";
import { PHOTO_MAX_BYTES } from "../../../lib/pilots/config";
import { putPhoto, removePhoto } from "../../../lib/pilots/photo";

export const prerender = false;

/**
 * The signed-in member's own profile photo.
 *
 * `/api/pilots/photo` and not `/api/pilots/<id>/photo`, for exactly the reason
 * `/api/pilots/me` is not `/api/pilots/<id>`: the member comes from the
 * session, so there is no id in the path to compare against it and therefore
 * no comparison to forget. An admin setting somebody else's photo goes through
 * `/api/pilots/<id>/photo`, which is a different route because it is a
 * different question, and which checks the allowlist.
 *
 * The body is the image, raw. No multipart, because there is exactly one field
 * and parsing a multipart envelope to find it would be work with its own bugs.
 * The declared content type is ignored entirely: `checkPhoto` reads the bytes.
 */

const noPhotos = () =>
  fail(
    503,
    "Profile photos are not configured on this server. Run it with `npm run preview`, which starts the Workers runtime with the bucket bound.",
  );

/**
 * Reads the body, refusing an oversized one before it is all in memory.
 *
 * `content-length` is a claim and is checked anyway, because believing it
 * costs nothing when it is honest and the real check below catches it when it
 * is not. A client that lies low gets refused a moment later on the bytes.
 */
export async function readImage(
  request: Request,
): Promise<{ ok: true; bytes: Uint8Array } | { ok: false; status: number; message: string }> {
  const declared = Number(request.headers.get("content-length") ?? "0");
  if (Number.isFinite(declared) && declared > PHOTO_MAX_BYTES) {
    const mb = Math.round((PHOTO_MAX_BYTES / (1024 * 1024)) * 10) / 10;
    return {
      ok: false,
      status: 413,
      message: `A profile photo has to be under ${mb} MB. Crop it or save it smaller and try again.`,
    };
  }
  try {
    return { ok: true, bytes: new Uint8Array(await request.arrayBuffer()) };
  } catch {
    return { ok: false, status: 400, message: "That upload did not arrive in one piece." };
  }
}

export const POST: APIRoute = async ({ request }) => {
  const auth = authEnv();
  const clips = clipEnv();
  if (!auth || !clips) return noPhotos();

  const session = await requireSession(request);
  if (!session) return fail(401, "Sign in to set your profile photo.");

  const body = await readImage(request);
  if (!body.ok) return fail(body.status, body.message);

  const result = await putPhoto(auth.db, clips.bucket, session.memberId, body.bytes);
  if (!result.ok) return fail(result.status, result.message);

  return json({ photoAt: result.photoAt });
};

/**
 * Removes it, and falls back to the Discord avatar.
 *
 * Idempotent on purpose. A member clicking remove twice, or removing a photo
 * they never had, is told it is gone rather than told it was not there, which
 * is both true and the only useful answer.
 */
export const DELETE: APIRoute = async ({ request }) => {
  const auth = authEnv();
  const clips = clipEnv();
  if (!auth || !clips) return noPhotos();

  const session = await requireSession(request);
  if (!session) return fail(401, "Sign in to change your profile photo.");

  await removePhoto(auth.db, clips.bucket, session.memberId);
  return json({ photoAt: 0 });
};
