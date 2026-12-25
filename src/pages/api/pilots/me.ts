import type { APIRoute } from "astro";
import { authEnv } from "../../../lib/auth/store";
import { requireSession } from "../../../lib/auth/viewer";
import { clipEnv, fail, json } from "../../../lib/clips/store";
import { readBody } from "../../../lib/hangar/api";
import {
  EARLIEST_YEAR,
  MAX_AIRCRAFT,
  MAX_AIRCRAFT_KIND,
  MAX_AIRCRAFT_NAME,
  MAX_AIRCRAFT_NOTES,
  MAX_AIRCRAFT_VIDEO,
  MAX_BIO,
  MAX_HOME_FIELD,
  MAX_LINK_LABEL,
  MAX_LINKS,
  MAX_PILOT_NAME,
  MAX_RADIO,
  MAX_SLUG,
  MAX_URL,
  MAX_VIDEO_SYSTEM,
  MAX_VIDEOS,
  MIN_SLUG,
  PHOTO_MAX_BYTES,
} from "../../../lib/pilots/config";
import { removePhoto } from "../../../lib/pilots/photo";
import { cleanProfile } from "../../../lib/pilots/profile";
import { deleteProfile, getProfile, saveProfile } from "../../../lib/pilots/store";

export const prerender = false;

/**
 * The signed-in member's own profile: read it, save it, delete it.
 *
 * This is `/api/pilots/me` and not `/api/pilots/<id>` on purpose. The id in a
 * URL is a thing a request can change; the member in a session is not. Writing
 * the route this way means there is no id to compare against the session and
 * therefore no comparison to forget, which is the mistake that turns an edit
 * form into a way to edit somebody else's page. The member id never appears in
 * the path of a write.
 *
 * The read side of somebody else's profile is `/api/pilots/<id>`, which is a
 * different route because it answers a different question and returns less.
 */

/** A 503 for a checkout with no database bound. Same shape as the hangar's. */
const noProfiles = () =>
  fail(
    503,
    "Profiles are not configured on this server. Run it with `npm run preview`, which starts the Workers runtime with the database bound.",
  );

/**
 * The limits, echoed to the page.
 *
 * The form sets its `maxlength` attributes from this rather than keeping its
 * own copy of the numbers, so raising a limit in `config.ts` raises it in the
 * browser too and the two cannot drift into a form that accepts what the
 * server then refuses.
 */
const LIMITS = {
  pilotName: MAX_PILOT_NAME,
  slug: MAX_SLUG,
  minSlug: MIN_SLUG,
  bio: MAX_BIO,
  linkLabel: MAX_LINK_LABEL,
  links: MAX_LINKS,
  videos: MAX_VIDEOS,
  photoBytes: PHOTO_MAX_BYTES,
  homeField: MAX_HOME_FIELD,
  radio: MAX_RADIO,
  videoSystem: MAX_VIDEO_SYSTEM,
  url: MAX_URL,
  aircraft: MAX_AIRCRAFT,
  aircraftName: MAX_AIRCRAFT_NAME,
  aircraftKind: MAX_AIRCRAFT_KIND,
  aircraftVideo: MAX_AIRCRAFT_VIDEO,
  aircraftNotes: MAX_AIRCRAFT_NOTES,
  earliestYear: EARLIEST_YEAR,
};

/**
 * The member's profile as they last saved it, or null when they have none.
 *
 * Null rather than an empty profile, so the form can tell "never filled in"
 * apart from "filled in and then cleared" and say something different about
 * each. The visibility comes back too, since this is the owner's own view and
 * the only place the unlisted flag is meaningful.
 */
export const GET: APIRoute = async ({ request }) => {
  const auth = authEnv();
  if (!auth) return noProfiles();

  const session = await requireSession(request);
  if (!session) return fail(401, "Sign in to edit your pilot profile.");

  const profile = await getProfile(auth.db, session.memberId);
  return json({ profile, handle: session.handle, limits: LIMITS });
};

/**
 * Saves the profile.
 *
 * PUT rather than POST because this replaces the whole profile every time: the
 * form submits every field and the entire aircraft list, and the aircraft rows
 * are rewritten from that list. There is no partial update and no field-level
 * patch, which keeps the ordering of the fleet a thing the member controls
 * rather than a thing the server merges.
 *
 * Everything about what may be in a profile is in `cleanProfile`, and this
 * route passes the body to it and returns whatever it says. The wording of
 * every refusal comes from there, so the rule and the sentence a member reads
 * stay written in the same place.
 */
export const PUT: APIRoute = async ({ request }) => {
  const auth = authEnv();
  if (!auth) return noProfiles();

  const session = await requireSession(request);
  if (!session) return fail(401, "Sign in to edit your pilot profile.");

  const body = await readBody(request);
  if (!body) return fail(400, "Send a JSON body with the profile in it.");

  const cleaned = cleanProfile(body);
  if (!cleaned.ok) return fail(cleaned.status, cleaned.message);

  const result = await saveProfile(auth.db, session.memberId, cleaned.profile);
  if (!result.ok) return fail(result.status, result.message);

  // The saved profile goes back rather than the submitted one, so the page
  // shows what was actually stored: trimmed names, a bio with its whitespace
  // collapsed, aircraft in their new positions.
  return json({ profile: result.profile, created: result.created }, result.created ? 201 : 200);
};

/**
 * Removes the profile.
 *
 * A member who wants out of the directory has two ways to do it and they are
 * different: unlisted keeps everything they wrote and hides them from the
 * listing, and this deletes it. Offering only the first would mean the site
 * kept text somebody asked it to forget.
 *
 * Their photo goes with it, because `photo.ts` promises that a profile delete
 * removes the object and an unreachable face left in a bucket is the one thing
 * a member asking to be forgotten would least expect to stay.
 *
 * Their clips are untouched. A collection is deleted three days after it is
 * made and has never depended on a profile.
 */
export const DELETE: APIRoute = async ({ request }) => {
  const auth = authEnv();
  if (!auth) return noProfiles();

  const session = await requireSession(request);
  if (!session) return fail(401, "Sign in to delete your pilot profile.");

  const deleted = await deleteProfile(auth.db, session.memberId);
  if (!deleted) return fail(404, "There was no profile to delete.");

  const clips = clipEnv();
  if (clips) await removePhoto(auth.db, clips.bucket, session.memberId);

  return json({ deleted: true });
};
