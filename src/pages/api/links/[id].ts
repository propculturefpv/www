import type { APIRoute } from "astro";
import { requireAdmin } from "../../../lib/admin/config";
import { authEnv } from "../../../lib/auth/store";
import { isClipId } from "../../../lib/clips/id";
import { fail, json } from "../../../lib/clips/store";
import { cleanLink } from "../../../lib/links/link";
import { deleteLink, saveLink } from "../../../lib/links/store";
import { readBody } from "../../../lib/hangar/api";

export const prerender = false;

/**
 * Changing or removing one link.
 *
 * Admin only, like the create route next to it. The id in the path is never
 * compared against a session, because there is nothing to compare it to: a
 * link belongs to the club rather than to a member, and the only question
 * worth asking is whether the caller is on the allowlist.
 *
 * A PUT replaces the whole entry. There is no field-level patch, so the form
 * submits everything it was given and what comes back is what is stored, and
 * there is no merge for two admins editing at once to get wrong. Last save
 * wins, as it does on an event and on a profile.
 */

const noLinks = () =>
  fail(
    503,
    "Links are not configured on this server. Run it with `npm run preview`, which starts the Workers runtime with the database bound.",
  );

/** The same 404 for a bad id and for a caller who is not an admin. */
const notFound = () => fail(404, "No such link.");

export const PUT: APIRoute = async ({ request, params }) => {
  const auth = authEnv();
  if (!auth) return noLinks();

  if (!(await requireAdmin(request))) return notFound();

  const id = params.id;
  if (!isClipId(id)) return notFound();

  const body = await readBody(request);
  if (!body) return fail(400, "Send a JSON body with the link in it.");

  const cleaned = cleanLink(body);
  if (!cleaned.ok) return fail(cleaned.status, cleaned.message);

  const result = await saveLink(auth.db, id, cleaned.link);
  if (!result.ok) return fail(result.status, result.message);

  return json({ link: result.link, created: false });
};

/**
 * Takes an entry off the page for good.
 *
 * Worth knowing what this is for, because the panel offers a gentler thing
 * next to it. Unlisting keeps the row and the blurb and simply stops rendering
 * it, which is what "they are not on the page any more" usually means. This is
 * for an entry that should never have been added.
 */
export const DELETE: APIRoute = async ({ request, params }) => {
  const auth = authEnv();
  if (!auth) return noLinks();

  if (!(await requireAdmin(request))) return notFound();

  const id = params.id;
  if (!isClipId(id)) return notFound();

  const deleted = await deleteLink(auth.db, id);
  if (!deleted) return notFound();

  return json({ deleted: true });
};
