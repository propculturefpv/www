/**
 * Pages that exist and are not published.
 *
 * `/signal` is the end of Find The Signal and nothing on the site links to it.
 * Three separate things have to agree for that to hold, and they are in three
 * different files: the page carries `noindex`, the sitemap leaves it out, and
 * `/robots.txt` names it only in a comment. The one that is easy to get wrong
 * is the sitemap, because it is generated: `/sitemap-0.xml` is a public file
 * that lists URLs, so a page left in it is published whether or not anything
 * links to it, and a crawler following it would put the end of a hunt into a
 * search result.
 *
 * `.mjs` rather than `.ts` on purpose. `astro.config.mjs` imports this at
 * config load time, which is the same reason `src/lib/admin/gate.mjs` is a
 * `.mjs`, and the admin rule's note on anchoring applies here too: the match
 * is exact or on a path segment, so a page named `/signal-boost` added later
 * stays in the sitemap rather than quietly disappearing from it.
 */

/** @type {string[]} */
export const UNLISTED_PATHS = ["/signal"];

/**
 * @param {string} pathname
 * @returns {boolean} true if this page must stay out of the sitemap.
 */
export function isUnlistedPath(pathname) {
  // Trailing slash tolerated, since that is a build setting away from being
  // how every URL in the sitemap is written.
  const path = pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname;
  return UNLISTED_PATHS.includes(path);
}
