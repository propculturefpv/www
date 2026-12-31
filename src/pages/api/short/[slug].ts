import type { APIRoute } from "astro";
import { requireAdmin } from "../../../lib/admin/config";
import { authEnv } from "../../../lib/auth/store";
import { fail, json } from "../../../lib/clips/store";
import { readBody } from "../../../lib/hangar/api";
import { cleanShort, isShortSlug } from "../../../lib/short/short";
import { deleteShort, updateShort } from "../../../lib/short/store";

export const prerender = false;

const notConfigured = () => fail(503, "Short links are not configured on this server.");
/** The same 404 for a bad slug and for a caller who is not an admin. */
const notFound = () => fail(404, "No such link.");

export const PUT: APIRoute = async ({ request, params }) => {
  const auth = authEnv();
  if (!auth) return notConfigured();
  if (!(await requireAdmin(request))) return notFound();
  if (!isShortSlug(params.slug)) return notFound();

  const cleaned = cleanShort(await readBody(request));
  if (!cleaned.ok) return fail(cleaned.status, cleaned.message);

  const result = await updateShort(auth.db, params.slug, cleaned.short);
  if (!result.ok) return fail(result.status, result.message);
  return json({ short: result.short });
};

export const DELETE: APIRoute = async ({ request, params }) => {
  const auth = authEnv();
  if (!auth) return notConfigured();
  if (!(await requireAdmin(request))) return notFound();
  if (!isShortSlug(params.slug)) return notFound();
  return (await deleteShort(auth.db, params.slug)) ? json({ deleted: true }) : notFound();
};
