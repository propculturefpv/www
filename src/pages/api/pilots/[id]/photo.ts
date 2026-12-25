import type { APIRoute } from "astro";
import { requireAdmin } from "../../../../lib/admin/config";
import { authEnv } from "../../../../lib/auth/store";
import { clipEnv, fail, json } from "../../../../lib/clips/store";
import { isClipId } from "../../../../lib/clips/id";
import { putPhoto, removePhoto } from "../../../../lib/pilots/photo";
import { readImage } from "../photo";

export const prerender = false;

/**
 * Somebody else's profile photo, for an admin.
 *
 * The member's own route is `/api/pilots/photo`, which carries no id at all.
 * This one carries one because it has to, and everything that follows from
 * that is the reason the two are separate files rather than one with a branch:
 * the id here is never compared against a session, it is only ever used after
 * the caller has been checked against the ADMIN_MEMBER_IDS allowlist, and a
 * non-admin gets 404 rather than 403, the way every other admin surface does.
 *
 * The reading and the writing are `readImage` and `putPhoto`, the same two
 * functions the member's own route calls. Nothing about what a photo may be is
 * decided twice.
 */

const noPhotos = () =>
  fail(
    503,
    "Profile photos are not configured on this server. Run it with `npm run preview`, which starts the Workers runtime with the bucket bound.",
  );

/** 404 for anyone who is not an admin: the same answer /admin itself gives. */
const notFound = () => fail(404, "No such pilot.");

export const POST: APIRoute = async ({ request, params }) => {
  const auth = authEnv();
  const clips = clipEnv();
  if (!auth || !clips) return noPhotos();

  if (!(await requireAdmin(request))) return notFound();

  const id = params.id;
  if (!isClipId(id)) return notFound();

  const body = await readImage(request);
  if (!body.ok) return fail(body.status, body.message);

  const member = await auth.db
    .prepare("SELECT id FROM members WHERE id = ?")
    .bind(id)
    .first<{ id: string }>();
  // Checked before the bucket is touched, so an admin typing a wrong id does
  // not leave an object behind for a member that does not exist.
  if (!member) return notFound();

  const result = await putPhoto(auth.db, clips.bucket, id, body.bytes);
  if (!result.ok) return fail(result.status, result.message);

  return json({ photoAt: result.photoAt });
};

export const DELETE: APIRoute = async ({ request, params }) => {
  const auth = authEnv();
  const clips = clipEnv();
  if (!auth || !clips) return noPhotos();

  if (!(await requireAdmin(request))) return notFound();

  const id = params.id;
  if (!isClipId(id)) return notFound();

  await removePhoto(auth.db, clips.bucket, id);
  return json({ photoAt: 0 });
};
