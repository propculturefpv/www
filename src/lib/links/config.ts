/**
 * Limits for a link, and the sections the links page is divided into.
 *
 * Kept apart from `link.ts` the same way `src/lib/pilots/config.ts` is kept
 * apart from `profile.ts`: these are the numbers and the vocabulary the club
 * will want to argue about, and the form reads them for its `maxlength`
 * attributes so the browser and the server count the same characters against
 * the same numbers. The browser's copy is a courtesy; the server's is the rule.
 */

/**
 * What the thing is called.
 *
 * Room for a crew name with a city on the front of it, and short enough that
 * it cannot push a card heading onto three lines.
 */
export const MAX_LINK_NAME = 60;

/**
 * The sentence underneath.
 *
 * Tight on purpose. This is a caption, and the useful version of it is "the
 * crew we fly the downtown spots with" rather than a paragraph: a page of
 * twelve paragraphs is a page nobody reads to the bottom of. Anything longer
 * than this wants to be a link to their own site, which is the entry itself.
 */
export const MAX_LINK_BLURB = 200;

/** A link. The same ceiling a profile link has, for the same reason. */
export const MAX_LINK_URL = 200;

/**
 * The largest sort number.
 *
 * Arbitrary, and only here so the field cannot take something that is not a
 * sort order. Ten is already more than this page needs to separate. Note that
 * zero is not a position but the absence of one: see `ORDER` in `store.ts`.
 */
export const MAX_LINK_POSITION = 999;

/** How an entry shows up on the page. The same two words collections use. */
export type LinkVisibility = "listed" | "unlisted";

export interface LinkCategory {
  /** What is stored in the column, and nothing a reader ever sees. */
  slug: string;
  /** The heading on the public page. */
  title: string;
  /** The line under the heading, which says who belongs in the section. */
  blurb: string;
}

/**
 * The sections, in the order they appear on the page.
 *
 * Three rather than one, because the first time somebody adds a parts shop to
 * a flat list it sits next to a friend's channel and the page stops saying
 * anything. Three rather than a dozen, because a section with one entry in it
 * reads as an oversight.
 *
 * Friends is first and is the point of the page. The other two are there so
 * that a link which is plainly not a friend has somewhere to go that is not
 * the friends list.
 */
export const LINK_CATEGORIES: LinkCategory[] = [
  {
    slug: "friends",
    title: "Friends of the Club",
    blurb: "Crews, pilots and channels we fly with, watch, and trade parts with.",
  },
  {
    slug: "shops",
    title: "Shops and Builders",
    blurb: "Where people here buy parts, and who they hand a broken frame to.",
  },
  {
    slug: "learn",
    title: "Learning and Tools",
    blurb:
      "What we send somebody who is still in the simulator, and the references we keep going back to.",
  },
];

/**
 * Where an entry goes when nobody chose.
 *
 * Friends, because that is what the page is for and what the form opens on.
 * It is also where a row carrying a retired category is folded back to, so
 * renaming or dropping a section cannot take entries off the page with it.
 */
export const DEFAULT_LINK_CATEGORY = "friends";

export function isLinkCategory(value: unknown): value is string {
  return typeof value === "string" && LINK_CATEGORIES.some((c) => c.slug === value);
}

/** The section an entry belongs to, falling back to the default. */
export function linkCategory(slug: unknown): LinkCategory {
  const found = LINK_CATEGORIES.find((c) => c.slug === slug);
  return found ?? LINK_CATEGORIES.find((c) => c.slug === DEFAULT_LINK_CATEGORY)!;
}
