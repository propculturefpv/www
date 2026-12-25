/**
 * Which paths the members-only gate covers, and where it sends people.
 *
 * Plain .mjs and free of Astro and Cloudflare imports on purpose:
 * src/middleware.ts uses it at runtime and scripts/check-tools-gate.mjs
 * imports the same functions to test them, so the rule is asserted rather
 * than reimplemented in the check. A check that restates the rule proves
 * only that someone typed it twice.
 */

/** Where an un-gated visitor is sent, so they get an explanation and a way back. */
export const SIGN_IN_PATH = "/account";

/**
 * The tools anyone can use without signing in, by page name under /tools
 * ("index" is /tools itself).
 *
 * A tool is open when it keeps nothing: it runs in the browser and never
 * calls a route that stores anything on our side. Clip Drop is the one that
 * does (it uploads to our bucket), so it is not here. The list is explicit
 * rather than "everything but drop" so the default stays closed: a tool added
 * later is gated until somebody decides it holds nothing and adds it.
 * check-tools-gate.mjs reads each open page and fails if it reaches for a
 * storage route.
 */
export const OPEN_TOOLS = ["index", "frequencies", "bind-phrase"];

/** The page name a /tools path lands on, or null if it is not under /tools. */
function toolName(pathname) {
  if (pathname === "/tools" || pathname === "/tools/") return "index";
  if (!pathname.startsWith("/tools/")) return null;
  return pathname.slice("/tools/".length).split("/")[0];
}

/**
 * True for a path under /tools that is not an open tool.
 *
 * Anchored on the segment rather than a bare prefix: "/toolsmith" must not be
 * gated by a rule written for "/tools", and "/tools/benchmark" is not the
 * bench, so it stays gated.
 */
export function isGated(pathname) {
  const name = toolName(pathname);
  return name !== null && !OPEN_TOOLS.includes(name);
}

/**
 * A path is safe to hand to the sign-in flow only if it is relative to this
 * site. One leading slash and not two: "//evil.example" is a protocol-relative
 * URL and would leave the site, and so would "https://evil.example".
 *
 * /api/auth/discord/start applies the same rule when it reads `next` back out
 * of the state cookie. This is the belt to that one's braces; both exist
 * because an open redirect on a sign-in flow is worth refusing twice.
 */
export function safeNext(pathname) {
  if (typeof pathname !== "string") return null;
  if (!pathname.startsWith("/")) return null;
  if (pathname.startsWith("//")) return null;
  return pathname;
}

/** Where to send someone who is not signed in. */
export function signInRedirect(pathname) {
  const next = safeNext(pathname);
  return next ? `${SIGN_IN_PATH}?next=${encodeURIComponent(next)}` : SIGN_IN_PATH;
}
