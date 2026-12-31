import type { APIRoute } from "astro";
import { requireAdmin } from "../../../lib/admin/config";
import { authEnv } from "../../../lib/auth/store";
import { fail, json } from "../../../lib/clips/store";
import { readBody } from "../../../lib/hangar/api";
import { cleanShort } from "../../../lib/short/short";
import { createShort } from "../../../lib/short/store";

export const prerender = false;

/** Making a short link. Admins only: an open one is a phishing tool with our name on it. */
export const POST: APIRoute = async ({ request }) => {
  const auth = authEnv();
  if (!auth) return fail(503, "Short links are not configured on this server.");
  if (!(await requireAdmin(request))) return fail(404, "Not found.");

  const cleaned = cleanShort(await readBody(request));
  if (!cleaned.ok) return fail(cleaned.status, cleaned.message);

  const result = await createShort(auth.db, cleaned.short);
  if (!result.ok) return fail(result.status, result.message);
  return json({ short: result.short }, 201);
};
