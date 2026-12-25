import type { APIRoute } from "astro";
import { requireAdmin } from "../../../lib/admin/config";
import { authEnv } from "../../../lib/auth/store";
import { fail, json } from "../../../lib/clips/store";
import { cleanEvent } from "../../../lib/events/event";
import { saveEvent } from "../../../lib/events/store";
import { readBody } from "../../../lib/hangar/api";

export const prerender = false;

/**
 * Making an event.
 *
 * Admin only, through the same `requireAdmin` and the same ADMIN_MEMBER_IDS
 * allowlist that opens the console, answering 404 rather than 403 to anybody
 * else for the same reason every other admin surface does.
 *
 * There is no public read route here on purpose. `/events` and
 * `/events/<slug>` are pages, they are not gated, and they render the calendar
 * for anybody; a JSON mirror of them would be a second thing to keep in step
 * with no reader asking for it. The .ics feed at `/events.ics` is the machine
 * readable form and it already exists.
 */

const noEvents = () =>
  fail(
    503,
    "Events are not configured on this server. Run it with `npm run preview`, which starts the Workers runtime with the database bound.",
  );

export const POST: APIRoute = async ({ request }) => {
  const auth = authEnv();
  if (!auth) return noEvents();

  if (!(await requireAdmin(request))) return fail(404, "Not found.");

  const body = await readBody(request);
  if (!body) return fail(400, "Send a JSON body with the event in it.");

  const cleaned = cleanEvent(body);
  if (!cleaned.ok) return fail(cleaned.status, cleaned.message);

  const result = await saveEvent(auth.db, null, cleaned.event);
  if (!result.ok) return fail(result.status, result.message);

  return json({ event: result.event, created: true }, 201);
};
