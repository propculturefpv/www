import type { APIRoute } from "astro";
import { requireAdmin } from "../../../lib/admin/config";
import { authEnv } from "../../../lib/auth/store";
import { isClipId } from "../../../lib/clips/id";
import { fail, json } from "../../../lib/clips/store";
import { cleanEvent } from "../../../lib/events/event";
import { deleteEvent, saveEvent } from "../../../lib/events/store";
import { readBody } from "../../../lib/hangar/api";

export const prerender = false;

/**
 * Changing or removing one event.
 *
 * Admin only, like the create route next to it. The id in the path is never
 * compared against a session, because there is nothing to compare it to: an
 * event belongs to the club rather than to a member, and the only question
 * worth asking is whether the caller is on the allowlist.
 *
 * A PUT replaces the whole event. There is no field-level patch, so the form
 * submits everything it was given and what comes back is what is stored, and
 * there is no merge for two admins editing at once to get wrong. Last save
 * wins, as it does on a profile.
 */

const noEvents = () =>
  fail(
    503,
    "Events are not configured on this server. Run it with `npm run preview`, which starts the Workers runtime with the database bound.",
  );

/** The same 404 for a bad id and for a caller who is not an admin. */
const notFound = () => fail(404, "No such event.");

export const PUT: APIRoute = async ({ request, params }) => {
  const auth = authEnv();
  if (!auth) return noEvents();

  if (!(await requireAdmin(request))) return notFound();

  const id = params.id;
  if (!isClipId(id)) return notFound();

  const body = await readBody(request);
  if (!body) return fail(400, "Send a JSON body with the event in it.");

  const cleaned = cleanEvent(body);
  if (!cleaned.ok) return fail(cleaned.status, cleaned.message);

  const result = await saveEvent(auth.db, id, cleaned.event);
  if (!result.ok) return fail(result.status, result.message);

  return json({ event: result.event, created: false });
};

/**
 * Takes an event off the calendar.
 *
 * Worth knowing what this does not do: it does not tell anybody. Somebody who
 * added the event to their own calendar from `/events.ics` keeps it until
 * their client next reads the feed and notices it is gone, and a client that
 * only ever adds will keep it for ever.
 *
 * So this is not how a session gets called off. Cancelling means setting
 * `cancelled` through the PUT above (0012), which keeps the row, the page and
 * the feed entry and marks all three; the feed is the only part of it that
 * reaches a subscriber's phone, and it can only do that if the entry is still
 * there to be marked. Delete is for an event that should never have been
 * added, which is a different thing from one that is off.
 */
export const DELETE: APIRoute = async ({ request, params }) => {
  const auth = authEnv();
  if (!auth) return noEvents();

  if (!(await requireAdmin(request))) return notFound();

  const id = params.id;
  if (!isClipId(id)) return notFound();

  const deleted = await deleteEvent(auth.db, id);
  if (!deleted) return notFound();

  return json({ deleted: true });
};
