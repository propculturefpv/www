/**
 * Who may open /admin, and which paths that covers.
 *
 * Plain .mjs and free of Astro and Cloudflare imports, for the same reason
 * `tools-gate.mjs` is: `src/middleware.ts` uses it at runtime and
 * `scripts/check-admin.mjs` imports the same functions to test them, so the
 * rule is asserted rather than restated in the check. A check that restates
 * the rule proves only that somebody typed it twice.
 *
 * This gate is the inverse of the tools gate in the one way that matters.
 * The tools gate deliberately lets a checkout with no auth configured through,
 * because the tools hold nothing and locking them would break `npm run dev`.
 * This one fails closed on every unknown: no database, no allowlist, an empty
 * member id, a member who is not on the list. The admin page is the one screen
 * that reads every other member's rows, so "we could not tell" has to mean no.
 */

/** The root of the admin console. Everything under it is admin-only. */
export const ADMIN_ROOT = "/admin";

/**
 * The sections of the console, in the order they appear in its nav.
 *
 * `slug` is the page name under `src/pages/admin/` ("index" is /admin itself).
 * The list lives here rather than in a component so `scripts/check-admin.mjs`
 * can assert it against the directory in both directions: a page with no
 * section is unreachable from the nav, and a section with no page is a dead
 * link. Adding a panel means adding both, and the check says which is missing.
 */
export const ADMIN_SECTIONS = [
  { slug: "index", title: "Overview", blurb: "What the club has on the server right now." },
  { slug: "members", title: "Members", blurb: "Everyone who has signed in, and what they have up." },
  { slug: "events", title: "Events", blurb: "The calendar, and what is missing from it." },
  { slug: "links", title: "Links", blurb: "The friends, shops and references on /links." },
  { slug: "short", title: "Short links", blurb: "Short addresses that send somebody on to a long one." },
  { slug: "invites", title: "Invites", blurb: "Live Discord invites, and the kill switch." },
  { slug: "clips", title: "Clips", blurb: "What is in the bucket and when it expires." },
  { slug: "pilots", title: "Pilots", blurb: "Listed profiles and the links on them." },
  { slug: "quarantine", title: "Quarantine", blurb: "Evidence the gateway bot captured." },
];

/** The URL a section is served at. */
export function sectionHref(slug) {
  return slug === "index" ? ADMIN_ROOT : `${ADMIN_ROOT}/${slug}`;
}

/**
 * True for a path inside the admin console.
 *
 * Anchored on the path segment rather than a bare prefix, the same way
 * `isGated` is: "/administration" and "/admins" are ordinary pages and a rule
 * written for "/admin" must not swallow them. A bare `startsWith("/admin")`
 * would, and the symptom would be an unrelated page 404ing for everybody.
 */
export function isAdminPath(pathname) {
  if (typeof pathname !== "string") return false;
  if (pathname === ADMIN_ROOT || pathname === `${ADMIN_ROOT}/`) return true;
  return pathname.startsWith(`${ADMIN_ROOT}/`);
}

/**
 * The ADMIN_MEMBER_IDS secret, as a list.
 *
 * One parser, used by `src/lib/admin/config.ts` for the console and by
 * `src/lib/invites/store.ts` for the revoke endpoint that predates it. The
 * revoke route and this page have to agree on who is an admin; two parsers
 * that each trim differently is how they would quietly stop agreeing.
 */
export function parseAdminIds(raw) {
  if (typeof raw !== "string") return [];
  return raw
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

/**
 * Whether this member id is an admin.
 *
 * Both empty cases are a deliberate no rather than an oversight. An empty
 * allowlist means nobody configured one, and the right reading of that is
 * "this deployment has no admins", not "everyone signed in is an admin" - the
 * second reading would hand the console to every club member the first time a
 * secret failed to deploy. An empty member id means we could not work out who
 * is asking, which is the same answer.
 */
export function isAdmin(adminIds, memberId) {
  if (!Array.isArray(adminIds) || adminIds.length === 0) return false;
  if (typeof memberId !== "string" || memberId.length === 0) return false;
  return adminIds.includes(memberId);
}

/**
 * Whether an admin action may be aimed at this member.
 *
 * The rule is one line: an admin is never a valid target. Three people hold
 * the console and none of them may remove, ban or demote another, so a
 * destructive action pointed at an admin is refused before it is reasoned
 * about, including when an admin points it at themselves.
 *
 * Note where this rule does NOT need enforcing, because that is most of it.
 * The allowlist is a deployment secret, not a table, so there is no statement
 * anywhere that could write it and no route that could drop somebody off it.
 * The website has never kicked or banned anybody either: the bot token can
 * (the club's moderation bot, which is not in this repository, uses it)
 * but nothing under src/pages ever calls that side of the API. So today this
 * function guards nothing, and `check-admin.mjs` asserts exactly that: no
 * route removes a member.
 *
 * It is written ahead of its call site on purpose. The day somebody adds a
 * "remove this member" or "ban from Discord" button to the console - and the
 * bot token already has the permission for the second - this is the check it
 * has to pass, sitting next to `isAdmin` where they will find it, rather than
 * a rule somebody has to remember was agreed in a conversation. The failure
 * mode it heads off is not subtle: two admins fall out and one of them wins.
 *
 * Self-targeting is refused with everybody else rather than allowed as a
 * "leave" action, because a console that can take its own operator out of it
 * is one misclick from a club with no admins and no way to appoint one short
 * of a deploy.
 */
export function mayRemove(adminIds, targetMemberId) {
  if (typeof targetMemberId !== "string" || targetMemberId.length === 0) return false;
  return !isAdmin(adminIds, targetMemberId);
}
