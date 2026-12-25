/**
 * The contract for collections, shared by the API routes, the collection page
 * and the browser uploader.
 *
 * A collection is one link holding several clips. It owns no media and no
 * metadata of its own beyond a title: the clips are still ordinary clips, each
 * with its record in its own R2 object, each reachable at its own /c/ link.
 * Deleting a clip does not break its collection, and a collection that has lost
 * every clip renders as empty rather than as an error.
 */

/** Same shape and alphabet as a clip id, so the two are validated identically. */
export const COLLECTION_PREFIX = "/k/";

/**
 * How many clips one collection may hold.
 *
 * Was 40, on the theory that a collection is a flight night rather than an
 * archive. It turns out a flight night is routinely bigger than that, and
 * being told "start another one for the rest" halfway through dropping a
 * session is a worse answer than a long page.
 *
 * This is a storage cap and nothing else. It deliberately no longer doubles as
 * the render budget, which is `MAX_DAY_CLIPS` below: a request that tried to
 * head 1024 objects would blow the Workers subrequest ceiling, so a collection
 * this size is held whole and read in part.
 */
export const MAX_COLLECTION_CLIPS = 1024;

/**
 * How many clips one request will read, across a day and all its aircraft.
 *
 * Rendering a collection heads every clip in it, one subrequest each, so this
 * is the number that has to stay inside the Workers subrequest ceiling: 1000
 * on the paid plan, 50 on the free one. 240 leaves room for the D1 queries and
 * a wide margin besides, and it is already more than anyone reads in one go.
 *
 * Unlike `MAX_COLLECTION_CLIPS` this is a render budget, not a storage cap. A
 * collection may hold four times this and is not truncated on disk; it is
 * truncated on the way out, and both the API response and the page say so
 * through `truncated` rather than quietly returning a short list. A day that
 * silently loses its last aircraft is worse than one that admits it was cut.
 */
export const MAX_DAY_CLIPS = 240;

export interface CollectionRow {
  id: string;
  memberId: string;
  title: string;
  createdAt: number;
  expiresAt: number;
  /**
   * The day this collection is an aircraft of, or null when it is the day
   * itself. Exactly one level is intended (Day -> Aircraft -> Clips), so a row
   * that has a parent must never be given children. SQLite cannot say that, so
   * `createSubCollection` is the only thing enforcing it; if that check is
   * lost, the page rendering is what breaks first, by recursing.
   */
  parentId: string | null;
}

/** What the API returns. Clip records are read from R2, not from the database. */
export interface CollectionView {
  id: string;
  title: string;
  createdAt: number;
  expiresAt: number;
  /** Ordered by the position the clips were dropped in, not by upload finish. */
  clips: Array<{
    id: string;
    title: string;
    filename: string;
    size: number;
    duration: number;
    width: number;
    height: number;
    expiresAt: number;
  }>;
  /**
   * Clips that were in the collection but have since expired or been deleted.
   * Counted across the whole view, groups included, because a pilot reading
   * "2 clips have aged out" does not care which aircraft they were under.
   */
  missing: number;
  /** True when the day held more clips than one request will read. */
  truncated: boolean;
  /** Set when this collection is an aircraft inside a day, null when it is a day. */
  parentId: string | null;
  /**
   * Present only on a top-level collection: its aircraft, in creation order.
   * Always empty on a sub-collection, because a child never has children.
   *
   * `clipCount` counts the clips actually in `clips`, not the rows the database
   * still claims, so a group whose footage has aged out reads 0 rather than a
   * number the list underneath it does not back up. The clips it lost are in
   * `missing` with everyone else's.
   */
  groups: Array<{
    id: string;
    title: string;
    clipCount: number;
    clips: CollectionView["clips"];
  }>;
}

export const collectionUrl = (origin: string, id: string) =>
  new URL(`${COLLECTION_PREFIX}${id}`, origin).toString();
