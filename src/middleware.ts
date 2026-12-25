import { defineMiddleware } from "astro:middleware";
import { adminRefusal, checkAdmin } from "./lib/admin/config.ts";
import { isAdminPath } from "./lib/admin/gate.mjs";
import { authEnv } from "./lib/auth/store.ts";
import { requireSession } from "./lib/auth/viewer.ts";
import { isGated, signInRedirect } from "./lib/tools-gate.mjs";

/**
 * The tools that keep something are for members.
 *
 * A page under /tools requires a Discord sign-in unless it is listed in
 * OPEN_TOOLS. The open ones run in the browser and store nothing, so a
 * stranger using them costs us nothing. Clip Drop uploads to our bucket, so it
 * stays behind the gate. This is a membership decision rather than a security
 * one: the routes that touch a member's own data (the clip drop and the hangar
 * config store) check the session again in their own API routes. Nothing here
 * is the only thing standing between a stranger and somebody's data.
 *
 * Doing it in middleware rather than page by page buys one property worth
 * having: a tool added to src/pages/tools/ later is gated the day it lands,
 * without anyone remembering to add a check, and is only opened by adding it
 * to the list. check-tools-gate.mjs asserts that, because the failure mode is
 * a page that is quietly public.
 *
 * A gated page must also be server rendered. A prerendered page bakes in
 * whatever the session looked like at build time, which is always signed out,
 * so the gate would either lock everyone out for ever or not run at all.
 * tools/drop.astro already carries that scar and its comment explains it; the
 * check script enforces `prerender = false` across the whole directory, open
 * pages included, so moving one back behind the gate is a one-line change.
 */

/**
 * The admin console, which is gated the other way round.
 *
 * /tools opens up when auth is unconfigured, on the grounds that the tools
 * hold nothing and a checkout with no backend still has to be able to open
 * one. /admin reads every other member's rows, so every unknown is a no: no
 * database, no allowlist, not on the allowlist, all of them end here.
 *
 * A signed-in member who is not an admin gets 404 rather than 403, matching
 * what the hangar routes do for another member's craft and what
 * /api/invite-revoke does for a non-admin: there is nothing to be gained by
 * confirming the page exists or who can open it. A signed-out visitor is sent
 * to sign in, because that is a question we can usefully answer, and because
 * an admin arriving on a new phone would otherwise see the same blank 404 as
 * a stranger.
 */
export const onRequest = defineMiddleware(async (context, next) => {
  const { pathname } = new URL(context.request.url);

  if (isAdminPath(pathname)) {
    const check = await checkAdmin(context.request);
    return check.state === "admin" ? next() : adminRefusal(check, pathname);
  }

  if (!isGated(pathname)) return next();

  // Auth not configured at all is the "runs without a backend" case that
  // clips/store.ts and viewer.ts both already tell: on such a checkout every
  // cookie fails to verify, so gating here would lock the tools shut for
  // everyone including local `npm run dev`. Letting the request through is
  // safe precisely because these pages hold nothing; the routes that do hold
  // something refuse on their own.
  if (!authEnv()) return next();

  const session = await requireSession(context.request);
  if (session) return next();

  return context.redirect(signInRedirect(pathname), 302);
});
