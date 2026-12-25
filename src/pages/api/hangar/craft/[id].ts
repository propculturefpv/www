import type { APIRoute } from "astro";
import { authEnv } from "../../../../lib/auth/store";
import { requireSession } from "../../../../lib/auth/viewer";
import { isClipId } from "../../../../lib/clips/id";
import { fail, json } from "../../../../lib/clips/store";
import { noHangar } from "../../../../lib/hangar/api";
import {
  deleteConfig,
  deleteCraft,
  getConfig,
  getCraft,
  getLatestConfig,
  listConfigs,
} from "../../../../lib/hangar/store";

export const prerender = false;

/**
 * One craft: its revisions, one revision's text, and deleting either.
 *
 * Nothing here is public and nothing here is another member's. Every store call
 * takes the session's member id and filters on `member_id` on the row itself,
 * so a craft id belonging to somebody else comes back as "no such craft" from
 * the database rather than from a check this file could forget to write.
 *
 * That is also why the answer is 404 and not 403. A craft id is unguessable, so
 * telling a signed-in member "that exists but is not yours" apart from "that
 * does not exist" would turn this route into an oracle for which ids are real,
 * and anyone with a session could then walk the space and learn who keeps what.
 * The collection routes make the same choice for the same reason; the
 * difference is that they can afford a 403 on a link that has been handed out
 * deliberately, and nothing here is ever handed out.
 */

const noSuchCraft = () => fail(404, "No such craft.");

/**
 * Reads a craft.
 *
 * By default: the craft and its revisions, without any dump text, which is what
 * a list of "what have I got stored for this quad" needs.
 *
 * With `?config=latest`, or `?config=<id>`: the same, plus that revision's
 * `dump`. This is the "give me back yesterday's config" path, and it is a
 * separate request on purpose. A dump is around 37 KB, so shipping the newest
 * one on every read of the list would be pure waste for the common case.
 */
export const GET: APIRoute = async ({ request, params, url }) => {
  const auth = authEnv();
  if (!auth) return noHangar();

  const session = await requireSession(request);
  if (!session) return fail(401, "Sign in to see your hangar.");

  const id = params.id;
  // Craft ids are minted by `newClipId()`, so they validate identically.
  // Anything off-shape never reaches the query.
  if (!isClipId(id)) return noSuchCraft();

  const craft = await getCraft(auth.db, session.memberId, id);
  if (!craft) return noSuchCraft();

  const configs = await listConfigs(auth.db, session.memberId, craft.id);

  const wanted = url.searchParams.get("config");
  if (!wanted) return json({ craft, configs });

  const config =
    wanted === "latest"
      ? await getLatestConfig(auth.db, session.memberId, craft.id)
      : isClipId(wanted)
        ? await getConfig(auth.db, session.memberId, wanted)
        : null;

  // A revision that belongs to another member comes back null from the store,
  // and so does one that belongs to another of this member's craft. The second
  // check is the one that stops `?config=` on a craft you own from reaching a
  // revision of a craft you do not.
  if (!config || config.craftId !== craft.id) {
    return fail(404, "No such configuration.");
  }

  return json({ craft, configs, config });
};

/**
 * Deletes a craft and everything stored against it, or one revision of it.
 *
 * `?config=<id>` deletes just that revision and leaves the craft. Without it,
 * the craft and all of its revisions go. Both are scoped to the session's
 * member, so a delete aimed at somebody else's row removes nothing and says
 * the same "no such craft" a made-up id gets.
 */
export const DELETE: APIRoute = async ({ request, params, url }) => {
  const auth = authEnv();
  if (!auth) return noHangar();

  const session = await requireSession(request);
  if (!session) return fail(401, "Sign in to manage your hangar.");

  const id = params.id;
  if (!isClipId(id)) return noSuchCraft();

  const craft = await getCraft(auth.db, session.memberId, id);
  if (!craft) return noSuchCraft();

  const wanted = url.searchParams.get("config");
  if (wanted) {
    if (!isClipId(wanted)) return fail(404, "No such configuration.");

    // Read first, so a revision id that belongs to another craft (this
    // member's or anyone's) is refused rather than silently deleting nothing
    // and reporting success.
    const config = await getConfig(auth.db, session.memberId, wanted);
    if (!config || config.craftId !== craft.id) return fail(404, "No such configuration.");

    const gone = await deleteConfig(auth.db, session.memberId, wanted);
    if (!gone) return fail(404, "No such configuration.");
    return json({ deleted: true, craft: craft.id, config: wanted });
  }

  const gone = await deleteCraft(auth.db, session.memberId, craft.id);
  if (!gone) return noSuchCraft();

  return json({ deleted: true, craft: craft.id });
};
