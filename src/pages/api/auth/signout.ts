import type { APIRoute } from "astro";
import { clearCookie } from "../../../lib/auth/session.ts";
import { isSecure } from "../../../lib/auth/viewer.ts";

export const prerender = false;

/**
 * Clears the session cookie.
 *
 * This is a POST, not a GET, on purpose beyond REST habit: Astro's built-in
 * CSRF check rejects a POST/PUT/DELETE that arrives without an `Origin`
 * header. A browser always sends one on a same-page form or fetch POST, so
 * this works from the account page; a cross-site form pointed at it, or a
 * bare `curl -X POST`, gets refused before this handler ever runs, which is
 * exactly the property a sign-out endpoint wants.
 */
export const POST: APIRoute = async ({ request }) => {
  const headers = new Headers({
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
  });
  headers.append("Set-Cookie", clearCookie(isSecure(request)));

  return new Response(JSON.stringify({ ok: true }), { status: 200, headers });
};
