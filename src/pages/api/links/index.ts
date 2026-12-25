import type { APIRoute } from "astro";
import { requireAdmin } from "../../../lib/admin/config";
import { authEnv } from "../../../lib/auth/store";
import { fail, json } from "../../../lib/clips/store";
import { cleanLink } from "../../../lib/links/link";
import { saveLink } from "../../../lib/links/store";
import { readBody } from "../../../lib/hangar/api";

export const prerender = false;

/**
 * Adding a link to the links page.
 *
 * Admin only, through the same `requireAdmin` and the same ADMIN_MEMBER_IDS
 * allowlist that opens the console, answering 404 rather than 403 to anybody
 * else for the same reason every other admin surface does.
 *
 * There is no public read route here on purpose, the same call the events
 * routes made: /links is a page, it is not gated, and it renders the list for
 * anybody. A JSON mirror of a public page is a second thing to keep in step
 * with no reader asking for it.
 */

const noLinks = () =>
  fail(
    503,
    "Links are not configured on this server. Run it with `npm run preview`, which starts the Workers runtime with the database bound.",
  );

export const POST: APIRoute = async ({ request }) => {
  const auth = authEnv();
  if (!auth) return noLinks();

  if (!(await requireAdmin(request))) return fail(404, "Not found.");

  const body = await readBody(request);
  if (!body) return fail(400, "Send a JSON body with the link in it.");

  const cleaned = cleanLink(body);
  if (!cleaned.ok) return fail(cleaned.status, cleaned.message);

  const result = await saveLink(auth.db, null, cleaned.link);
  if (!result.ok) return fail(result.status, result.message);

  return json({ link: result.link, created: true }, 201);
};
