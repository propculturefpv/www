import { TTL_MS } from "./config.ts";
import { newClipId } from "./id.ts";
import type { CollectionRow } from "./collection.ts";

/**
 * The database side of a collection.
 *
 * Clips themselves still have no database: a clip's record lives in its R2
 * object's custom metadata and nothing here duplicates it. All these
 * statements hold is the grouping, because grouping is the one question an
 * object store cannot answer without heading every object in the bucket.
 *
 * The consequence to keep in mind everywhere below: a row in
 * `collection_clips` is a claim that a clip was once added, not a promise that
 * the clip still exists. Clips expire and get deleted on their own schedule,
 * and nothing sweeps these rows in step with the bucket. The reader is what
 * reconciles the two, by heading each object and skipping the ones that have
 * gone. Do not add a foreign key or a cleanup pass on the assumption that the
 * two sides stay in sync; they are not meant to.
 *
 * Every statement here is prepared and bound. Ids are ours and validated, but
 * titles are typed by a member, so nothing gets interpolated into SQL.
 */

function toRow(row: {
  id: string;
  member_id: string;
  title: string;
  created_at: number;
  expires_at: number;
  parent_id: string | null;
}): CollectionRow {
  return {
    id: row.id,
    memberId: row.member_id,
    title: row.title,
    createdAt: row.created_at,
    expiresAt: row.expires_at,
    // Normalised to null rather than left as undefined, because callers branch
    // on `parentId === null` to decide whether a collection is a day. A column
    // that was added by a later migration comes back null for every row that
    // predates it, which is exactly right: those are all days.
    parentId: row.parent_id ?? null,
  };
}

/**
 * Mints a collection.
 *
 * The id comes from `newClipId()` on purpose: same CSPRNG, same 96 bits, same
 * alphabet, so `isClipId` validates a collection id too and a collection link
 * is exactly as unguessable as a clip link. A collection is unlisted, not
 * private, and it is the only thing standing between a stranger and a whole
 * evening of footage rather than one clip, so it must not be shorter.
 *
 * The expiry matches a clip's three days rather than being derived from the
 * clips inside. Deriving it would mean rewriting the row every time a clip is
 * added, and a collection outliving its last clip is harmless: it renders
 * empty.
 */
export async function createCollection(
  db: D1Database,
  memberId: string,
  title: string,
): Promise<CollectionRow> {
  const id = newClipId();
  const createdAt = Date.now();
  const row = await db
    .prepare(
      `INSERT INTO collections (id, member_id, title, created_at, expires_at)
       VALUES (?, ?, ?, ?, ?)
       RETURNING id, member_id, title, created_at, expires_at, parent_id`,
    )
    .bind(id, memberId, title, createdAt, createdAt + TTL_MS)
    .first();

  if (!row) throw new Error("createCollection: insert did not return a row");
  return toRow(row as never);
}

export async function getCollection(
  db: D1Database,
  id: string,
): Promise<CollectionRow | null> {
  const row = await db
    .prepare(
      "SELECT id, member_id, title, created_at, expires_at, parent_id FROM collections WHERE id = ?",
    )
    .bind(id)
    .first();
  return row ? toRow(row as never) : null;
}

/**
 * Mints a sub-collection: one aircraft inside a day.
 *
 * The whole thing is a single statement on purpose. Every condition a parent
 * has to meet (it exists, it belongs to this member, it has not expired, and it
 * is not itself a child) is a predicate on the SELECT that feeds the INSERT, so
 * a parent that fails any of them produces no row and this returns null. A
 * read-then-insert would say the same thing in two round trips and leave a
 * window between the check and the write.
 *
 * `parent_id IS NULL` is the one-level rule. The schema cannot express "a child
 * may not have children" (see migrations/0004_subcollections.sql), so this
 * predicate is the only thing enforcing it. Drop it and a pilot can nest
 * aircraft inside aircraft, at which point the collection page recurses.
 *
 * The expiry is copied from the parent rather than being three days from now.
 * A day and its aircraft have to die together: a folder created an hour into an
 * evening's upload would otherwise outlive the day it belongs to and sit there
 * as a live link to a collection whose parent has gone.
 *
 * Returns null for every refusal without saying which, and the caller is
 * expected to keep it that way; see the 403 in POST /api/collections.
 */
export async function createSubCollection(
  db: D1Database,
  memberId: string,
  parentId: string,
  title: string,
): Promise<CollectionRow | null> {
  const id = newClipId();
  const createdAt = Date.now();
  const row = await db
    .prepare(
      `INSERT INTO collections (id, member_id, title, created_at, expires_at, parent_id)
       SELECT ?, ?, ?, ?, parent.expires_at, parent.id
         FROM collections AS parent
        WHERE parent.id = ?
          AND parent.member_id = ?
          AND parent.parent_id IS NULL
          AND parent.expires_at > ?
       RETURNING id, member_id, title, created_at, expires_at, parent_id`,
    )
    .bind(id, memberId, title, createdAt, parentId, memberId, createdAt)
    .first();

  return row ? toRow(row as never) : null;
}

/**
 * A collection's children, oldest first.
 *
 * Empty for a leaf, which is both a sub-collection (children of children do not
 * exist) and a day nobody dropped folders into. The order is creation order
 * because that is the order the pilot flew the aircraft in, and
 * `collections_by_parent` is indexed on exactly `(parent_id, created_at)` to
 * serve it. `id` breaks a tie: two folders opened inside the same millisecond
 * would otherwise come back in whatever order the storage engine felt like, and
 * a grid that reshuffles between reloads looks broken. That last term costs a
 * sort the index cannot do, over the handful of aircraft in one evening, which
 * is cheap enough to be worth a stable order.
 */
export async function listChildren(
  db: D1Database,
  parentId: string,
): Promise<CollectionRow[]> {
  const result = await db
    .prepare(
      `SELECT id, member_id, title, created_at, expires_at, parent_id
         FROM collections
        WHERE parent_id = ?
        ORDER BY created_at ASC, id ASC`,
    )
    .bind(parentId)
    .all();
  return (result.results ?? []).map((row) => toRow(row as never));
}

/**
 * Puts a clip in a collection, idempotently.
 *
 * `INSERT OR IGNORE` against the `(collection_id, clip_id)` primary key, so a
 * retried upload (a dropped response, a double submit) lands on the row that
 * is already there instead of erroring or adding the clip twice. The first
 * write wins its position; a repeat does not shuffle the order.
 *
 * Positions are not unique and are not meant to be. Two uploads racing can be
 * handed the same position, which reads as a tie in the ordering and nothing
 * worse. Enforcing uniqueness would mean serialising the uploads, and the
 * client deliberately runs several at once.
 */
export async function addClip(
  db: D1Database,
  collectionId: string,
  clipId: string,
  position: number,
): Promise<void> {
  await db
    .prepare(
      `INSERT OR IGNORE INTO collection_clips (collection_id, clip_id, position, added_at)
       VALUES (?, ?, ?, ?)`,
    )
    .bind(collectionId, clipId, position, Date.now())
    .run();
}

/**
 * The clip ids in a collection, in the order they were dropped.
 *
 * Ordered by position and then by `added_at`, so tied positions still come
 * back in a stable order rather than in whatever order the storage engine
 * feels like. Callers head each id in the bucket afterwards; some of them will
 * have gone, and that is expected.
 */
export async function listClipIds(
  db: D1Database,
  collectionId: string,
): Promise<string[]> {
  const result = await db
    .prepare(
      `SELECT clip_id FROM collection_clips
       WHERE collection_id = ?
       ORDER BY position ASC, added_at ASC`,
    )
    .bind(collectionId)
    .all<{ clip_id: string }>();
  return (result.results ?? []).map((row) => row.clip_id);
}

/**
 * How many clips are claimed by this collection.
 *
 * This counts rows, not surviving clips, which is what the cap wants: the cap
 * is on how much one member may pile into one link, and a clip that has since
 * expired still used its slot for three days. Counting live objects instead
 * would mean forty heads on every create call.
 */
export async function countClips(
  db: D1Database,
  collectionId: string,
): Promise<number> {
  const row = await db
    .prepare("SELECT COUNT(*) AS n FROM collection_clips WHERE collection_id = ?")
    .bind(collectionId)
    .first<{ n: number }>();
  return row?.n ?? 0;
}

/**
 * Whether a collection shows up on its owner's public profile.
 *
 * Two values, and only two. This is the difference between a link a pilot hands
 * to three people and a page anyone browsing the club directory can find, so a
 * stray or misspelled value must be refused rather than coerced into one of
 * them. `profiles.ts` filters on `visibility = 'listed'` literally, so any
 * value that is neither of these two behaves as unlisted, and a pilot who asked
 * to be listed and quietly was not has no way to find out.
 */
export const VISIBILITIES = ["listed", "unlisted"] as const;

export type Visibility = (typeof VISIBILITIES)[number];

export const isVisibility = (value: unknown): value is Visibility =>
  typeof value === "string" && (VISIBILITIES as readonly string[]).includes(value);

/** A row plus the column `CollectionRow` does not carry, for the edit routes. */
export type CollectionRowWithVisibility = CollectionRow & { visibility: Visibility };

const RETURNED_COLUMNS =
  "id, member_id, title, created_at, expires_at, parent_id, visibility";

function toRowWithVisibility(row: {
  id: string;
  member_id: string;
  title: string;
  created_at: number;
  expires_at: number;
  parent_id: string | null;
  visibility: string;
}): CollectionRowWithVisibility {
  return {
    ...toRow(row),
    // Rows written before 0003 got the column's 'listed' default, so this is
    // never actually empty; normalised anyway so a hand-edited row cannot make
    // a route return a value its own type says is impossible.
    visibility: isVisibility(row.visibility) ? row.visibility : "listed",
  };
}

/**
 * Renames a collection and/or changes whether it is listed.
 *
 * Ownership is NOT checked here. The caller has the row already (it needed it
 * for the 404 and the expiry check), so re-deriving the owner in SQL would be a
 * second round trip that proves the same thing; `ownsCollection` in mine.ts is
 * the gate, and every caller must run it first.
 *
 * The SET clause is assembled from string literals in this file, keyed off
 * which fields the caller passed. No caller-supplied text ever reaches the SQL:
 * the title and the visibility are bound, always.
 *
 * An empty `changes` is a read, not an UPDATE with an empty SET (which is a
 * syntax error). A PATCH with nothing in it is a no-op that should still hand
 * back the current row rather than a 400, because the client sends whichever
 * fields the pilot touched and touching none of them is not an error.
 */
export async function updateCollection(
  db: D1Database,
  id: string,
  changes: { title?: string; visibility?: Visibility },
): Promise<CollectionRowWithVisibility | null> {
  const sets: string[] = [];
  const values: unknown[] = [];

  if (changes.title !== undefined) {
    sets.push("title = ?");
    values.push(changes.title);
  }
  if (changes.visibility !== undefined) {
    sets.push("visibility = ?");
    values.push(changes.visibility);
  }

  const statement = sets.length
    ? db
        .prepare(
          `UPDATE collections SET ${sets.join(", ")} WHERE id = ? RETURNING ${RETURNED_COLUMNS}`,
        )
        .bind(...values, id)
    : db
        .prepare(`SELECT ${RETURNED_COLUMNS} FROM collections WHERE id = ?`)
        .bind(id);

  const row = await statement.first();
  return row ? toRowWithVisibility(row as never) : null;
}

/**
 * Every clip id claimed by a collection and, when it is a day, by its aircraft.
 *
 * For the delete path, which has to reach the clips themselves and not just the
 * rows. `MAX_DAY_CLIPS` deliberately does not apply: that cap bounds how much
 * one *read* will render, and truncating a delete would leave clips in the
 * bucket that nothing points at any more, sitting there until their three days
 * ran out with no link and no way to find them.
 *
 * Deduplicated because `collection_clips` is keyed on `(collection_id,
 * clip_id)`, so the same clip can legitimately be claimed by a day and by one
 * of its aircraft. Without this, the same object would be queued for deletion
 * twice and the returned count would overstate what was removed.
 *
 * A child passed here yields only its own clips: nothing may be a child of a
 * child, so the `parent_id` half of the query never matches for one.
 */
export async function listTreeClipIds(
  db: D1Database,
  id: string,
): Promise<string[]> {
  const result = await db
    .prepare(
      `SELECT DISTINCT cc.clip_id AS clip_id
         FROM collection_clips cc
        WHERE cc.collection_id = ?
           OR cc.collection_id IN (SELECT c.id FROM collections c WHERE c.parent_id = ?)`,
    )
    .bind(id, id)
    .all<{ clip_id: string }>();
  return (result.results ?? []).map((row) => row.clip_id);
}

/**
 * Removes a collection, its aircraft, and every membership row under both.
 *
 * The two statements go through `db.batch`, which D1 runs as one transaction:
 * dropping the collections while their `collection_clips` rows survived would
 * leave orphan rows keyed to an id that no longer resolves, and those rows are
 * what the clip cap counts, so they would quietly follow the member around.
 * Order matters within the batch, memberships first, for the same reason.
 *
 * `parent_id = ?` is what makes this safe to call on a child: a child has no
 * children, so that predicate matches nothing and only the child itself goes.
 * Deleting an aircraft must never take its day with it, and nothing here walks
 * upward, so it cannot.
 */
export async function deleteCollectionTree(db: D1Database, id: string): Promise<void> {
  await db.batch([
    db
      .prepare(
        `DELETE FROM collection_clips
          WHERE collection_id = ?
             OR collection_id IN (SELECT c.id FROM collections c WHERE c.parent_id = ?)`,
      )
      .bind(id, id),
    db.prepare("DELETE FROM collections WHERE id = ? OR parent_id = ?").bind(id, id),
  ]);
}
