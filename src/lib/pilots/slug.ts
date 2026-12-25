import { isClipId } from "../clips/id.ts";
import { slugify } from "../slugify.ts";
import { MAX_SLUG, MIN_SLUG } from "./config.ts";

/**
 * Re-exported, not redefined. Events need the same folding, and `slugify`
 * moved to `src/lib/slugify.ts` when they did; this keeps the one import path
 * that everything about a profile address already uses.
 */
export { slugify };

/**
 * A profile's address.
 *
 * `/pilots/qqtgny7j8we2a070bxm0` is not an address anybody can say at a field
 * or recognise in a Discord message. A slug is the readable half of that, and
 * this file is every rule about what one may be. It has no database in it, so
 * `scripts/check-pilots.mjs` runs the real rules with no server, and the store
 * cannot become a second place where a slug is decided.
 *
 * The rule worth reading twice is `isClipId` below.
 *
 * Slugs and member ids share one namespace, because `/pilots/<thing>` resolves
 * a slug first and falls back to a member id so that every link written before
 * slugs existed still works. That fallback is also a hole: a member who sets
 * their slug to another member's id would be handed that URL, because the
 * resolver tries slugs first and would find theirs. So a slug shaped like an
 * id is refused outright. It costs nothing (a 20 character string of Crockford
 * base32 is not a name anybody wants) and it closes the one way this scheme
 * can be turned into a takeover.
 */

/**
 * Addresses the directory needs for itself.
 *
 * `/pilots/edit` is a real page and would be shadowed by a member called
 * "edit". The rest are either routes that exist, routes that plausibly will,
 * or words that would make a URL lie about what is behind it. Refusing a few
 * harmless names is a much smaller cost than a member whose profile silently
 * cannot be reached.
 */
export const RESERVED_SLUGS = [
  "admin",
  "all",
  "api",
  "directory",
  "edit",
  "index",
  "me",
  "new",
  "photo",
  "photos",
  "pilot",
  "pilots",
  "search",
];

/** The shape a stored slug must have. Lowercase, no leading, trailing or doubled hyphen. */
const SHAPE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/**
 * Checks a slug a member typed, or explains why it will not do.
 *
 * Empty is allowed and means "work one out for me", which is what the form
 * sends when somebody never touches the field. Everything else is held to the
 * shape above, because a slug is rendered into a URL, compared as a string,
 * and shown to people, and normalising a near miss silently would mean the
 * address somebody chose is not the address they got.
 */
export function cleanSlug(
  value: unknown,
): { ok: true; slug: string } | { ok: false; message: string } {
  if (value === null || value === undefined) return { ok: true, slug: "" };
  if (typeof value !== "string") {
    return { ok: false, message: "That profile address is not text." };
  }

  const slug = value.trim().toLowerCase();
  if (!slug) return { ok: true, slug: "" };

  if (slug.length < MIN_SLUG) {
    return {
      ok: false,
      message: `A profile address needs at least ${MIN_SLUG} characters.`,
    };
  }
  if (slug.length > MAX_SLUG) {
    return {
      ok: false,
      message: `A profile address can be up to ${MAX_SLUG} characters.`,
    };
  }
  if (!SHAPE.test(slug)) {
    return {
      ok: false,
      message:
        "A profile address can use lowercase letters, numbers and hyphens, with no hyphen at either end.",
    };
  }
  if (RESERVED_SLUGS.includes(slug)) {
    return { ok: false, message: `"${slug}" is kept for the site. Pick another one.` };
  }
  // See the note at the top of this file. This is the takeover guard, not a
  // tidiness rule.
  if (isClipId(slug)) {
    return {
      ok: false,
      message: "That profile address looks like a member id. Pick something readable instead.",
    };
  }

  return { ok: true, slug };
}

/**
 * The slug to use when the member did not choose one.
 *
 * Their chosen name first, then the Discord handle, then nothing. The member
 * id is deliberately not a fallback: a slug derived from an id is the same
 * unreadable string the slug exists to replace, and leaving it empty means the
 * page keeps its id URL, which already works.
 */
export function deriveSlug(pilotName: string, handle: string): string {
  const fromName = slugify(pilotName, MAX_SLUG);
  if (fromName.length >= MIN_SLUG) return fromName;
  const fromHandle = slugify(handle, MAX_SLUG);
  if (fromHandle.length >= MIN_SLUG) return fromHandle;
  return "";
}

/**
 * The next candidate when one is taken: "dani", then "dani-2", "dani-3".
 *
 * Numbered rather than randomised, because the whole point of a slug is that
 * a person can remember it, and "dani-2" is a thing somebody can be told. The
 * suffix is trimmed off the base first, so a retry of "dani-2" produces
 * "dani-3" rather than "dani-2-2", and the base is shortened when it has to be
 * so the result still fits.
 */
export function nextSlug(base: string, attempt: number): string {
  const stem = base.replace(/-\d+$/, "") || base;
  if (attempt <= 1) return stem.slice(0, MAX_SLUG).replace(/-+$/g, "");
  const suffix = `-${attempt}`;
  return `${stem.slice(0, MAX_SLUG - suffix.length).replace(/-+$/g, "")}${suffix}`;
}

/**
 * Where a pilot's page is.
 *
 * The slug when they have one, the member id when they do not, and never a
 * choice a page makes for itself. Every profile written before 0008 has no
 * slug and still has to be linkable, and a page that built this URL inline
 * would be one `?? ""` away from linking to `/pilots/`.
 */
export function profileHref(slug: string, memberId: string): string {
  return slug ? `/pilots/${slug}` : `/pilots/${memberId}`;
}
