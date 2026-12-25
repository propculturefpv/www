/**
 * The read side of a pilot's collections.
 *
 * This file used to be the whole of a pilot's profile: a query over
 * collections that already existed, with no row of its own, on the rule that
 * the club directory should list flying rather than people. Collections are
 * deleted after three days, so that rule left `/pilots` empty most of the
 * week, and `migrations/0007_pilot_profiles.sql` changes it. A profile is now
 * a row the member writes, in `src/lib/pilots/`.
 *
 * What is left here is the half that was always right: what a pilot has up
 * right now. It is one section of their page rather than the whole of it, and
 * the directory listing has moved to `listDirectory` in
 * `src/lib/pilots/store.ts`, which unions these live collections with the
 * written profiles so that neither half can empty the page on its own.
 *
 * Two rules run through every statement here and must not be relaxed
 * separately in a caller:
 *
 *   - `visibility = 'listed'`. An unlisted collection is reachable only by its
 *     link, which is the private handoff the tool started as. It must never
 *     appear in a listing, not even the owner's own.
 *   - `expires_at > now`. A collection past its three days is gone rather than
 *     hidden, and the row outliving the clips is normal (nothing sweeps them),
 *     so the filter has to be in the query rather than in the page.
 *
 * `clipCount` counts rows in `collection_clips`, which is a count of clips that
 * were added, not a promise that every one still exists. Clips expire on their
 * own schedule and nothing reconciles the two sides; the collection page does
 * that by heading each object. So treat this as "how big the session was",
 * which is what it is useful for in a listing.
 *
 * Everything is prepared and bound. Handles come from Discord, so nothing here
 * is interpolated into SQL.
 */

export interface PilotSummary {
  memberId: string;
  handle: string;
  avatarUrl: string;
  collections: number;
}

export interface ProfileCollection {
  id: string;
  title: string;
  createdAt: number;
  expiresAt: number;
  clipCount: number;
}

interface PilotRow {
  member_id: string;
  handle: string;
  avatar_url: string | null;
  collections: number;
}

interface CollectionRow {
  id: string;
  title: string | null;
  created_at: number;
  expires_at: number;
  clip_count: number;
}

const toPilot = (row: PilotRow): PilotSummary => ({
  memberId: row.member_id,
  handle: row.handle,
  // The column is NOT NULL with an empty-string default, but a profile page
  // that throws because a row predates that default is a worse outcome than a
  // missing avatar, so normalise here rather than trusting the schema.
  avatarUrl: row.avatar_url ?? "",
  collections: row.collections,
});

/**
 * One pilot's live, listed collections, newest first.
 *
 * Null when there are none, which the routes turn into a 404. A member who
 * exists but has nothing live is indistinguishable from one who does not
 * exist, on purpose: a profile page is a view of current collections, so
 * confirming that some id is a real member would leak the one thing the sign
 * in gate is there to keep inside the club.
 *
 * Two statements in one `batch` rather than two round trips, and the clip
 * counts come from a single GROUP BY rather than a query per collection. The
 * join is a LEFT JOIN because an empty collection is a normal thing to have
 * (the client opens one, hands out the link, and uploads into it afterwards),
 * and an inner join would silently drop it.
 */
export async function listProfile(
  db: D1Database,
  memberId: string,
  now = Date.now(),
): Promise<{ pilot: PilotSummary; collections: ProfileCollection[] } | null> {
  const [pilotResult, collectionsResult] = await db.batch([
    db
      .prepare(
        `SELECT m.id         AS member_id,
                m.handle     AS handle,
                m.avatar_url AS avatar_url,
                COUNT(c.id)  AS collections
           FROM collections c
           JOIN members m ON m.id = c.member_id
          WHERE c.member_id = ? AND c.visibility = 'listed' AND c.expires_at > ?
          GROUP BY m.id, m.handle, m.avatar_url`,
      )
      .bind(memberId, now),
    db
      .prepare(
        `SELECT c.id              AS id,
                c.title           AS title,
                c.created_at      AS created_at,
                c.expires_at      AS expires_at,
                COUNT(cc.clip_id) AS clip_count
           FROM collections c
           LEFT JOIN collection_clips cc ON cc.collection_id = c.id
          WHERE c.member_id = ? AND c.visibility = 'listed' AND c.expires_at > ?
          GROUP BY c.id, c.title, c.created_at, c.expires_at
          ORDER BY c.created_at DESC`,
      )
      .bind(memberId, now),
  ]);

  const pilotRow = (pilotResult.results as PilotRow[] | undefined)?.[0];
  if (!pilotRow) return null;

  const rows = (collectionsResult.results as CollectionRow[] | undefined) ?? [];

  return {
    pilot: toPilot(pilotRow),
    collections: rows.map((row) => ({
      id: row.id,
      title: row.title ?? "",
      createdAt: row.created_at,
      expiresAt: row.expires_at,
      clipCount: row.clip_count,
    })),
  };
}
