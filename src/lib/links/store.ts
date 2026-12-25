import { newClipId } from "../clips/id.ts";
import {
  DEFAULT_LINK_CATEGORY,
  isLinkCategory,
  LINK_CATEGORIES,
  type LinkCategory,
  type LinkVisibility,
} from "./config.ts";
import type { LinkInput } from "./link.ts";

/**
 * Reading and writing the links page.
 *
 * Takes its `D1Database` as an argument and never reaches for a binding, the
 * same way the events, hangar, pilot and admin stores do, so
 * `scripts/check-links.mjs` runs these exact statements against SQLite with no
 * Workers runtime in sight.
 *
 * Two rules live here rather than in the routes.
 *
 *   1. Nothing is written that `cleanLink` did not produce. These functions
 *      take a `LinkInput`, which has exactly one constructor, and that is
 *      where the URL rule and every limit live.
 *
 *   2. The public page reads `listedLinks` and the console reads `listLinks`.
 *      They are two functions rather than one with a flag because the
 *      difference between them is the difference between a draft and a
 *      published page, and that is not a parameter anybody should be able to
 *      pass by accident.
 */

export interface LinkRecord {
  id: string;
  name: string;
  url: string;
  blurb: string;
  category: string;
  visibility: LinkVisibility;
  position: number;
  updatedAt: number;
}

interface LinkRow {
  id: string;
  name: string;
  url: string;
  blurb: string | null;
  category: string;
  visibility: string;
  position: number;
  updated_at: number;
}

const COLUMNS = "id, name, url, blurb, category, visibility, position, updated_at";

/**
 * The order the page is read in: whatever somebody pinned, then alphabetical.
 *
 * Zero is "no preference" rather than "first", which is the whole reason there
 * is a CASE here instead of a plain `position ASC`. The column defaults to 0,
 * so sorting straight up would mean every entry nobody has touched outranks
 * the one somebody deliberately pinned, and the only way to pin anything would
 * be a negative number. So an entry with a number comes first, lowest first,
 * and everything else follows it alphabetically.
 *
 * `COLLATE NOCASE` because a list sorted by byte value puts every lowercase
 * name after every uppercase one, and a reader looking for a crew does not
 * know how its name was capitalised when it was typed in.
 */
const ORDER =
  "ORDER BY CASE WHEN position = 0 THEN 1 ELSE 0 END ASC, position ASC, name COLLATE NOCASE ASC";

function toLink(row: LinkRow): LinkRecord {
  return {
    id: row.id,
    name: row.name,
    url: row.url,
    blurb: row.blurb ?? "",
    category: row.category,
    // Anything that is not the word "unlisted" reads as listed, so a row
    // written by hand in the Cloudflare console cannot end up in a third state
    // that no page knows how to render.
    visibility: row.visibility === "unlisted" ? "unlisted" : "listed",
    position: Number(row.position ?? 0),
    updatedAt: row.updated_at,
  };
}

/** Every entry, drafts included. The console's view. */
export async function listLinks(db: D1Database): Promise<LinkRecord[]> {
  const { results } = await db
    .prepare(`SELECT ${COLUMNS} FROM friend_links ${ORDER}`)
    .all<LinkRow>();
  return (results ?? []).map(toLink);
}

/**
 * The entries that are on the page.
 *
 * Filtered in the statement rather than in the caller on purpose. An unlisted
 * entry reaching a public page is the one way this feature can embarrass
 * somebody, and a `WHERE` is harder to forget than a `.filter` further down a
 * template.
 */
export async function listedLinks(db: D1Database): Promise<LinkRecord[]> {
  const { results } = await db
    .prepare(`SELECT ${COLUMNS} FROM friend_links WHERE visibility = 'listed' ${ORDER}`)
    .all<LinkRow>();
  return (results ?? []).map(toLink);
}

export async function getLink(db: D1Database, id: string): Promise<LinkRecord | null> {
  const row = await db
    .prepare(`SELECT ${COLUMNS} FROM friend_links WHERE id = ?`)
    .bind(id)
    .first<LinkRow>();
  return row ? toLink(row) : null;
}

/** A section with something in it. */
export interface LinkSection {
  category: LinkCategory;
  links: LinkRecord[];
}

/**
 * Entries grouped under their headings, in the order the page prints them.
 *
 * Pure, so the check drives it directly, and it is where the one bit of
 * defensiveness about the `category` column lives: a row whose category is not
 * in `LINK_CATEGORIES` is folded under the default rather than skipped.
 * Skipping would mean that retiring a section quietly takes its entries off
 * the page, with nothing anywhere going red and no way to notice except
 * counting the cards.
 *
 * Empty sections are dropped, so a heading never appears over nothing.
 */
export function groupLinks(links: LinkRecord[]): LinkSection[] {
  const buckets = new Map<string, LinkRecord[]>();
  for (const category of LINK_CATEGORIES) buckets.set(category.slug, []);

  for (const link of links) {
    const slug = isLinkCategory(link.category) ? link.category : DEFAULT_LINK_CATEGORY;
    buckets.get(slug)?.push(link);
  }

  return LINK_CATEGORIES.map((category) => ({
    category,
    links: buckets.get(category.slug) ?? [],
  })).filter((section) => section.links.length > 0);
}

export type SaveLinkResult =
  | { ok: true; link: LinkRecord; created: boolean }
  | { ok: false; status: number; message: string };

/**
 * Writes a link, creating it when `id` is null.
 *
 * One function rather than a create and an update, the same way `saveEvent` is
 * one function, because the only difference between them is which row the
 * write lands on. An edit of an id that is not there is a 404 rather than a
 * quiet insert, so a stale form in another tab cannot resurrect an entry
 * somebody removed.
 */
export async function saveLink(
  db: D1Database,
  id: string | null,
  input: LinkInput,
  now = Date.now(),
): Promise<SaveLinkResult> {
  const existing = id ? await getLink(db, id) : null;
  if (id && !existing) {
    return { ok: false, status: 404, message: "That link is no longer here." };
  }

  // Looked up first only so the refusal can name the entry that already holds
  // the address, which is the difference between a message somebody can act on
  // and "that did not save". The UNIQUE index below is what enforces it.
  const clash = await db
    .prepare("SELECT id, name FROM friend_links WHERE url = ?")
    .bind(input.url)
    .first<{ id: string; name: string }>();
  if (clash && clash.id !== id) {
    return {
      ok: false,
      status: 409,
      message: `That address is already on the page under "${clash.name}".`,
    };
  }

  const linkId = id ?? newClipId();

  try {
    if (existing) {
      await db
        .prepare(
          `UPDATE friend_links SET
             name = ?, url = ?, blurb = ?, category = ?, visibility = ?,
             position = ?, updated_at = ?
           WHERE id = ?`,
        )
        .bind(
          input.name,
          input.url,
          input.blurb,
          input.category,
          input.visibility,
          input.position,
          now,
          linkId,
        )
        .run();
    } else {
      await db
        .prepare(
          `INSERT INTO friend_links
             (id, name, url, blurb, category, visibility, position, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(
          linkId,
          input.name,
          input.url,
          input.blurb,
          input.category,
          input.visibility,
          input.position,
          now,
          now,
        )
        .run();
    }
  } catch (error) {
    // The UNIQUE on `url` is the only constraint a cleaned link can still
    // trip, and it trips when two admins paste the same address between the
    // look above and this write. The index rather than that look is what keeps
    // one address off two rows, so the collision is reported as the ordinary
    // refusal it is instead of a 500.
    const message = String((error as { message?: string })?.message ?? error);
    if (/UNIQUE|constraint/i.test(message)) {
      return {
        ok: false,
        status: 409,
        message: "That address was added a moment ago. Reload the page.",
      };
    }
    throw error;
  }

  const saved = await getLink(db, linkId);
  if (!saved) return { ok: false, status: 500, message: "The link did not save. Try again." };
  return { ok: true, link: saved, created: !existing };
}

/**
 * Removes an entry. False means there was nothing there to remove.
 *
 * Deleting is for a mistake. Taking a friend off the page is the visibility
 * field, which keeps the row and the blurb somebody wrote, and the panel says
 * so next to both buttons.
 */
export async function deleteLink(db: D1Database, id: string): Promise<boolean> {
  const result = await db.prepare("DELETE FROM friend_links WHERE id = ?").bind(id).run();
  return (result.meta?.changes ?? 0) > 0;
}
