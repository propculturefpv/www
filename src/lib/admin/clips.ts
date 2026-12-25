import { KEY_PREFIX, videoKey } from "../clips/config.ts";
import { isClipId } from "../clips/id.ts";
import { decodeMeta, isExpired, type ClipMeta } from "../clips/meta.ts";

/**
 * The clips panel: what is actually in the bucket right now.
 *
 * Clips have no database (see `src/lib/clips/meta.ts`), so this is the only
 * panel in the console that is not a query. It is an R2 listing, and every
 * record it shows is read out of the object's own custom metadata, which is
 * the same place every other route reads it from.
 *
 * Kept out of `store.ts` so that module stays pure D1 and
 * `scripts/check-admin.mjs` can run it against SQLite with no R2 anywhere.
 */

/** A clip as the console shows it. */
export interface AdminClip {
  id: string;
  title: string;
  filename: string;
  contentType: string;
  size: number;
  duration: number;
  width: number;
  height: number;
  createdAt: number;
  expiresAt: number;
  /** The member who uploaded it, or "" for a clip that predates accounts. */
  memberId: string;
  /** Their Discord handle, filled in by `withHandles`. */
  handle: string;
  /**
   * True for a clip past its three days that R2's lifecycle rule has not swept
   * yet. The routes already refuse one of these and delete it behind the
   * response; showing them here is the only view anybody has of that lag.
   */
  expired: boolean;
}

export interface ClipListing {
  clips: AdminClip[];
  /** Bytes across everything listed. Not the bucket's total if `truncated`. */
  bytes: number;
  /**
   * True when the scan hit its ceiling and stopped early.
   *
   * Surfaced rather than swallowed, the same way `MAX_DAY_CLIPS` is on the
   * collection routes: a listing that silently drops its tail is worse than
   * one that admits it was cut, because the first looks like an empty bucket.
   */
  truncated: boolean;
}

/**
 * One page of an R2 listing.
 *
 * Small on purpose. Asking for custom metadata makes every entry heavier and
 * R2 caps a listing that includes it well below the 1000 a bare listing
 * allows, so this paginates rather than guessing a number that works today.
 */
const PAGE = 100;

/**
 * How many objects a single page view will walk, at most.
 *
 * Both the video and its poster live under the same prefix, so this is roughly
 * half as many clips. Three days of a club's flying is nowhere near it; the
 * ceiling exists so a bucket that somehow filled up cannot turn this page into
 * a thousand subrequests.
 */
const MAX_OBJECTS = 1000;

/**
 * Everything in the bucket, newest clip first.
 *
 * Only the video objects are read: a clip's record lives on `clips/<id>/video`
 * and the poster beside it carries none, so a poster entry is skipped rather
 * than rendered as a clip with no metadata.
 */
export async function listClips(bucket: R2Bucket, now = Date.now()): Promise<ClipListing> {
  const clips: AdminClip[] = [];
  let bytes = 0;
  let scanned = 0;
  let cursor: string | undefined;
  let truncated = false;

  for (;;) {
    const page = await bucket.list({
      prefix: KEY_PREFIX,
      limit: PAGE,
      cursor,
      include: ["customMetadata"],
    });

    for (const object of page.objects) {
      scanned += 1;
      // `videoKey(id)` is the only key shape that carries a record. Deriving
      // the id by stripping the prefix and the suffix, rather than splitting
      // on "/", means a key shape that changes in config.ts breaks here
      // loudly instead of producing clips with mangled ids.
      const id = clipIdFromKey(object.key);
      if (!id) continue;

      const meta = decodeMeta(object.customMetadata);
      // A video object whose metadata will not decode is one the routes
      // already treat as missing. It is listed as nothing rather than as a
      // clip, for the same reason: we cannot say when it expires.
      if (!meta) continue;

      bytes += object.size;
      clips.push(toAdminClip(id, meta, object.size, now));
    }

    cursor = page.truncated ? page.cursor : undefined;
    if (!cursor) break;
    if (scanned >= MAX_OBJECTS) {
      truncated = true;
      break;
    }
  }

  clips.sort((a, b) => b.createdAt - a.createdAt);
  return { clips, bytes, truncated };
}

/**
 * The clip id in a video key, or null for anything else under the prefix.
 *
 * Two gates, and both earn their place. The round trip through `videoKey`
 * rejects the poster that sits beside every clip, which is half the objects
 * under the prefix and carries no record; without it a bucket of N clips
 * renders as 2N rows with every other one blank. `isClipId` then rejects
 * anything whose id is not the fixed alphabet a clip id is drawn from, which
 * is what stops a stray key like `clips/a/b/video` becoming a row whose links
 * all 404. Neither catches what the other does.
 */
export function clipIdFromKey(key: string): string | null {
  if (!key.startsWith(KEY_PREFIX)) return null;
  const id = key.slice(KEY_PREFIX.length).replace(/\/video$/, "");
  if (!isClipId(id)) return null;
  return videoKey(id) === key ? id : null;
}

function toAdminClip(id: string, meta: ClipMeta, size: number, now: number): AdminClip {
  return {
    id,
    title: meta.title,
    filename: meta.filename,
    contentType: meta.contentType,
    size,
    duration: meta.duration,
    width: meta.width,
    height: meta.height,
    createdAt: meta.createdAt,
    expiresAt: meta.expiresAt,
    memberId: meta.memberId,
    handle: "",
    expired: isExpired(meta, now),
  };
}

/**
 * Fills in the uploader's handle from `members`.
 *
 * One query for the whole page rather than one per clip. A clip with no
 * `memberId` predates accounts and keeps an empty handle; so does one whose
 * member row is gone, which is the honest answer in both cases.
 */
export async function withHandles(db: D1Database, clips: AdminClip[]): Promise<AdminClip[]> {
  const ids = [...new Set(clips.map((c) => c.memberId).filter(Boolean))];
  if (ids.length === 0) return clips;

  const placeholders = ids.map(() => "?").join(", ");
  const { results } = await db
    .prepare(`SELECT id, handle FROM members WHERE id IN (${placeholders})`)
    .bind(...ids)
    .all<{ id: string; handle: string }>();

  const handles = new Map((results ?? []).map((r) => [r.id, r.handle]));
  return clips.map((clip) => ({ ...clip, handle: handles.get(clip.memberId) ?? "" }));
}
