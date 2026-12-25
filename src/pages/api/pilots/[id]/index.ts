import type { APIRoute } from "astro";
import { requireAdmin } from "../../../../lib/admin/config";
import { authEnv } from "../../../../lib/auth/store";
import { requireSession } from "../../../../lib/auth/viewer";
import { isClipId } from "../../../../lib/clips/id";
import { listProfile } from "../../../../lib/clips/profiles";
import { clipEnv, fail, json } from "../../../../lib/clips/store";
import { readBody } from "../../../../lib/hangar/api";
import { removePhoto } from "../../../../lib/pilots/photo";
import { cleanProfile } from "../../../../lib/pilots/profile";
import { deleteProfile, getPilotPage, hasContent, saveProfile } from "../../../../lib/pilots/store";

export const prerender = false;

/**
 * One pilot by id: read as a member, written only by an admin.
 *
 * The read is gated on a session for the same reason the pages are: this is a
 * club directory, not a public index of who flies what. Leaving the JSON open
 * would hand out exactly what the pages refuse to, only in a form that is
 * easier to walk.
 *
 * The write is the newer half and it needs saying plainly, because 0007 said
 * the opposite. A profile is a member's own writing and the route for editing
 * it is `/api/pilots/me`, which takes no id so there is no ownership
 * comparison to get wrong. That is still the path every member uses, and it is
 * still the only path that does not need an allowlist.
 *
 * This route exists because the club asked for an admin to be able to fill one
 * in on somebody's behalf: a pilot who is on the field more than they are on a
 * laptop, a name that needs fixing, a link that has to come down now rather
 * than when its owner next signs in. It is the admin console's first write
 * into another member's words, and the terms are narrow.
 *
 *   - It checks the ADMIN_MEMBER_IDS allowlist through `requireAdmin`, the
 *     same list and the same function that opens `/admin`.
 *   - A caller who is not an admin gets 404, not 403, matching `/admin` and
 *     the hangar: nothing is gained by confirming whose page this is.
 *   - It takes a whole profile through `cleanProfile`, exactly as the member's
 *     own route does. There is no admin-only field, no way past a limit, and
 *     no second set of rules to keep in step.
 *   - Last save wins, with no merge and no lock. A member and an admin editing
 *     at the same moment is rare enough, and recoverable enough, that the
 *     alternative (a lock somebody has to remember to release, or a conflict
 *     screen) is worse than the problem.
 *
 * The one thing an admin cannot do here is touch the hangar, which is not
 * readable from the console by anybody, including them.
 */

const noProfiles = () =>
  fail(
    503,
    "Profiles are not configured on this server. Run it with `npm run preview`, which starts the Workers runtime with the database bound.",
  );

export const GET: APIRoute = async ({ request, params }) => {
  const auth = authEnv();
  if (!auth) return noProfiles();

  const session = await requireSession(request);
  if (!session) return fail(401, "Sign in to see club profiles.");

  // Member ids are minted by `newClipId`, so they validate identically. A
  // malformed one never reaches the database.
  const id = params.id;
  if (!isClipId(id)) return fail(404, "No such pilot.");

  const [pilot, collections] = await Promise.all([
    getPilotPage(auth.db, id),
    listProfile(auth.db, id),
  ]);

  const live = collections?.collections ?? [];

  // One 404 covers "no such member", "wrote nothing" and "nothing live", and
  // the answer is the same in all three cases on purpose. Distinguishing them
  // would confirm that an id belongs to a real club member, which is the one
  // thing the sign-in gate exists to keep inside the club.
  if (!pilot || (!hasContent(pilot) && live.length === 0)) return fail(404, "No such pilot.");

  return json({
    pilot: {
      memberId: pilot.memberId,
      slug: pilot.slug,
      name: pilot.name,
      handle: pilot.handle,
      avatarUrl: pilot.avatarUrl,
      photoAt: pilot.photoAt,
      // The bio goes out as the markdown the member wrote, not as rendered
      // HTML. What is safe to render is decided by `markdown.ts` at the moment
      // of rendering, so that a fix to the renderer fixes every bio at once
      // rather than only the ones saved after it shipped.
      bio: pilot.bio,
      homeField: pilot.homeField,
      flyingSince: pilot.flyingSince,
      radio: pilot.radio,
      videoSystem: pilot.videoSystem,
      links: pilot.links,
      videos: pilot.videos,
      aircraft: pilot.aircraft,
    },
    collections: live,
  });
};

/** 404 for anyone who is not an admin: the same answer /admin itself gives. */
const notFound = () => fail(404, "No such pilot.");

export const PUT: APIRoute = async ({ request, params }) => {
  const auth = authEnv();
  if (!auth) return noProfiles();

  if (!(await requireAdmin(request))) return notFound();

  const id = params.id;
  if (!isClipId(id)) return notFound();

  const body = await readBody(request);
  if (!body) return fail(400, "Send a JSON body with the profile in it.");

  const cleaned = cleanProfile(body);
  if (!cleaned.ok) return fail(cleaned.status, cleaned.message);

  const result = await saveProfile(auth.db, id, cleaned.profile);
  if (!result.ok) return fail(result.status, result.message);

  return json({ profile: result.profile, created: result.created }, result.created ? 201 : 200);
};

/**
 * Removes a profile.
 *
 * The member's own equivalent is the DELETE on `/api/pilots/me`. This one is
 * for the case that one does not cover: text that has to come off the
 * directory now, by somebody other than whoever wrote it.
 *
 * The photo goes with it. `photo.ts` derives an object key from the member id
 * alone and says in as many words that a profile delete removes the object
 * too, so this has to do it or that claim is false and the bucket collects
 * faces nobody can reach. It runs after the row is gone, and a checkout with
 * no bucket bound skips it rather than failing the delete.
 */
export const DELETE: APIRoute = async ({ request, params }) => {
  const auth = authEnv();
  if (!auth) return noProfiles();

  if (!(await requireAdmin(request))) return notFound();

  const id = params.id;
  if (!isClipId(id)) return notFound();

  const deleted = await deleteProfile(auth.db, id);
  if (!deleted) return fail(404, "There was no profile to delete.");

  const clips = clipEnv();
  if (clips) await removePhoto(auth.db, clips.bucket, id);

  return json({ deleted: true });
};
