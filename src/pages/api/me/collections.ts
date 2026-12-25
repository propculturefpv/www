import type { APIRoute } from "astro";
import { authEnv } from "../../../lib/auth/store";
import { requireSession } from "../../../lib/auth/viewer";
import { fail, json } from "../../../lib/clips/store";

export const prerender = false;

/**
 * The signed-in member's own collections, for the account page.
 *
 * This is deliberately not `listProfile`. That query is the public read of a
 * pilot's profile and filters to `visibility = 'listed'`, which is exactly
 * wrong here: a pilot managing their own stuff has to see the unlisted ones,
 * since an unlisted collection is invisible everywhere else on the site and
 * would otherwise be unmanageable from anywhere but the link itself.
 *
 * What is kept from that query is the expiry filter. A collection past its
 * three days is gone rather than hidden, nothing sweeps the rows, and offering
 * a rename on something whose clips have already been deleted would be a
 * control that cannot work.
 *
 * One statement, not one per collection. Days and their aircraft come back in
 * the same result set and are assembled into the tree here, because the shape
 * the account page needs (a day, its clip count, its aircraft under it) is two
 * levels deep and exactly two levels deep; `parent_id` is only ever null or a
 * day, enforced by `createSubCollection`.
 *
 * `clipCount` counts rows in `collection_clips`, which is a count of clips that
 * were added rather than a promise that every one still exists. Clips expire on
 * their own schedule and nothing reconciles the two sides. The collection page
 * heads each object and reports what is really there; this is "how big the
 * session was", which is what a listing wants.
 */

interface Row {
  id: string;
  title: string | null;
  created_at: number;
  expires_at: number;
  visibility: string;
  parent_id: string | null;
  clip_count: number;
}

export interface MyCollection {
  id: string;
  title: string;
  createdAt: number;
  expiresAt: number;
  /** Exactly 'listed' or 'unlisted'. Listed is what a profile page shows. */
  visibility: string;
  clipCount: number;
  /** Aircraft inside this day, in creation order. Always empty on a child. */
  children: MyCollection[];
}

const toCollection = (row: Row): MyCollection => ({
  id: row.id,
  // The column is NOT NULL with an empty-string default, but a row that
  // predates that default coming back null should render as untitled rather
  // than throw on the page.
  title: row.title ?? "",
  createdAt: row.created_at,
  expiresAt: row.expires_at,
  visibility: row.visibility,
  clipCount: row.clip_count,
  children: [],
});

export const GET: APIRoute = async ({ request }) => {
  // Same configuration answer the other collection routes give. A checkout
  // with no D1 bound should render the site and refuse this, not crash.
  const auth = authEnv();
  if (!auth) {
    return fail(
      503,
      "Collections are not configured on this server. Run it with `npm run preview`, which starts the Workers runtime with the database bound.",
    );
  }

  const session = await requireSession(request);
  if (!session) return fail(401, "Sign in to see your collections.");

  const now = Date.now();
  const result = await auth.db
    .prepare(
      `SELECT c.id              AS id,
              c.title           AS title,
              c.created_at      AS created_at,
              c.expires_at      AS expires_at,
              c.visibility      AS visibility,
              c.parent_id       AS parent_id,
              COUNT(cc.clip_id) AS clip_count
         FROM collections c
         LEFT JOIN collection_clips cc ON cc.collection_id = c.id
        WHERE c.member_id = ? AND c.expires_at > ?
        GROUP BY c.id, c.title, c.created_at, c.expires_at, c.visibility, c.parent_id
        ORDER BY c.created_at DESC, c.id DESC`,
    )
    .bind(session.memberId, now)
    .all<Row>();

  const rows = result.results ?? [];

  const days: MyCollection[] = [];
  const byId = new Map<string, MyCollection>();
  for (const row of rows) {
    const collection = toCollection(row);
    byId.set(collection.id, collection);
    if (row.parent_id === null) days.push(collection);
  }

  // A second pass, because a child can appear in the result set before its
  // parent does: the order is by creation time and an aircraft opened during an
  // evening is newer than the day holding it.
  for (const row of rows) {
    if (row.parent_id === null) continue;
    const child = byId.get(row.id);
    const parent = byId.get(row.parent_id);
    // A child whose day has expired has expired with it (the expiry is copied
    // from the parent), so an orphan here means a row that outlived its parent
    // some other way. Listing it as a day of its own would be a lie about the
    // shape, so it is dropped.
    if (child && parent) parent.children.push(child);
  }

  // Aircraft read in the order the pilot flew them, which is the order the
  // collection page uses too. The days themselves stay newest first.
  for (const day of days) {
    day.children.sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id));
  }

  // Never cached. This is the one view that shows unlisted collections, and it
  // changes the moment the pilot renames or deletes anything on the page.
  return json({ collections: days }, 200, { "cache-control": "no-store" });
};
