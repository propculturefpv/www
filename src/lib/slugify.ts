/**
 * Turning something a person wrote into something that can sit in a URL.
 *
 * Shared because two features now need the same answer and they must not drift
 * into two: a pilot's profile address (`src/lib/pilots/slug.ts`) and an
 * event's address (`src/lib/events/event.ts`). What each of those does with
 * the result is their own business, and the rules about length, reserved words
 * and uniqueness live with them. This file only folds text.
 */

/**
 * Lowercase, accents folded, everything else a single hyphen.
 *
 * Accents are folded rather than stripped, so "Jörg" becomes "jorg" and not
 * "jrg". The decomposition does the work and the combining marks are what the
 * second replace removes.
 *
 * Returns an empty string when there is nothing left, which is a real answer
 * rather than an error: a title written entirely in a script this cannot fold
 * has no candidate, and the caller decides what to do about that.
 */
export function slugify(value: unknown, max = 40): string {
  if (typeof value !== "string") return "";

  const folded = value
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase();

  const hyphenated = folded
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/-{2,}/g, "-")
    .replace(/^-+|-+$/g, "");

  // Cut to the limit, then trim again: a cut that lands on a hyphen would
  // otherwise leave one hanging on the end.
  return hyphenated.slice(0, max).replace(/-+$/g, "");
}
