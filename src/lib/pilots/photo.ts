import { PHOTO_MAX_BYTES } from "./config.ts";

/**
 * The profile photo: where it lives, and what counts as one.
 *
 * The club has had a picture of every member since sign-in existed, because
 * Discord sends an avatar and `members.avatar_url` keeps it. That is still the
 * fallback and it is a good one. What it is not is a photo of a pilot: it is
 * whatever they picked for Discord, which for half the club is a cartoon.
 *
 * No database in this file and no bucket either, so the rules run under
 * `check:pilots` with no server and the two callers (the upload route and the
 * serving route) cannot disagree about where a photo is.
 *
 *
 * WHY THE KEY IS DERIVED AND NOT STORED
 *
 * One member has at most one photo and its key is a pure function of their
 * member id. Nothing in D1 records a key, so there is no row that can point at
 * an object that is not there and no object that outlives the row that named
 * it. A replacement is a put over the same key, which means there is never a
 * second object to collect, and deleting a profile deletes the photo by
 * working the key out again.
 *
 * The cost of that is caching: a stable URL serving changing bytes is exactly
 * what a cache gets wrong. `pilot_profiles.photo_at` is the answer, and it is
 * why that column is a timestamp rather than a flag. The page hangs it on the
 * URL as a query parameter, so every replacement is a new URL to every cache
 * between the bucket and the member, while the key underneath never moves.
 *
 *
 * WHY THE TYPE IS SNIFFED AND NOT TRUSTED
 *
 * A browser sends a content type with an upload and it is a claim, not a fact:
 * it comes from the file extension on the uploader's machine. The bytes are
 * checked instead. This matters more than it looks, because the serving route
 * echoes a content type back to every member's browser, and a file that says
 * `image/png` while holding something a browser will treat as a document is
 * the long way round to running script on this origin.
 */

/** Where one member's photo lives in the clips bucket. */
export function photoKey(memberId: string): string {
  return `pilots/${memberId}/photo`;
}

/**
 * The URL a page should render for a photo.
 *
 * `photoAt` is the cache buster and the reason this is a function rather than
 * a template inline on the page: the two have to stay together, since a URL
 * without it serves a stale face and a URL with the wrong one serves a
 * cache miss on every view.
 */
export function photoUrl(memberId: string, photoAt: number): string {
  return `/pilots/photo/${memberId}?v=${photoAt}`;
}

/** The three formats accepted, by what their bytes actually start with. */
export const PHOTO_TYPES = ["image/jpeg", "image/png", "image/webp"];

const startsWith = (bytes: Uint8Array, signature: number[], offset = 0): boolean => {
  if (bytes.length < offset + signature.length) return false;
  for (let i = 0; i < signature.length; i++) {
    if (bytes[offset + i] !== signature[i]) return false;
  }
  return true;
};

/**
 * The real type of an upload, or null if it is not one of the three.
 *
 * JPEG and PNG are their leading bytes. WebP is a RIFF container, so it takes
 * two checks: the "RIFF" tag at the start and the "WEBP" form type at offset
 * 8, with the file length in between. Checking only "RIFF" would accept a WAV.
 */
export function sniffImage(bytes: Uint8Array): string | null {
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return "image/jpeg";
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "image/png";
  if (
    startsWith(bytes, [0x52, 0x49, 0x46, 0x46]) &&
    startsWith(bytes, [0x57, 0x45, 0x42, 0x50], 8)
  ) {
    return "image/webp";
  }
  return null;
}

/** What a photo upload is allowed to be, or the sentence explaining why not. */
export type PhotoCheck =
  | { ok: true; type: string; bytes: Uint8Array }
  | { ok: false; status: number; message: string };

/**
 * Checks an upload before anything touches the bucket.
 *
 * Size first, because it is the cheap test and the common failure, and because
 * refusing a large file after reading all of it is worse for the member on a
 * phone than refusing it on the length.
 */
export function checkPhoto(bytes: Uint8Array): PhotoCheck {
  if (bytes.length === 0) {
    return { ok: false, status: 400, message: "That upload was empty." };
  }
  if (bytes.length > PHOTO_MAX_BYTES) {
    const mb = Math.round((PHOTO_MAX_BYTES / (1024 * 1024)) * 10) / 10;
    return {
      ok: false,
      status: 413,
      message: `A profile photo has to be under ${mb} MB. Crop it or save it smaller and try again.`,
    };
  }

  const type = sniffImage(bytes);
  if (!type) {
    return {
      ok: false,
      status: 415,
      message: "That file is not a JPEG, PNG or WebP image.",
    };
  }

  return { ok: true, type, bytes };
}

/**
 * Writes a member's photo and records when.
 *
 * Takes its bucket and database as arguments, the way every store on this site
 * does, so the rules above run under `check:pilots` with no Workers runtime and
 * so there is no second place that decides where a photo goes.
 *
 * The row is upserted rather than updated. A member can reach for the photo
 * field before they have typed anything else, and an UPDATE against a row that
 * does not exist is a silent no-op: the object would land in the bucket and
 * nothing would ever point at it. Upserting means a photo on its own is a
 * profile, which is a reasonable thing for one to be. Note that `cleanProfile`
 * still refuses a form with nothing in it, so this is the only way to make one,
 * and it is a deliberate door rather than a hole: the member did supply
 * something, it just was not text.
 */
export async function putPhoto(
  db: D1Database,
  bucket: R2Bucket,
  memberId: string,
  bytes: Uint8Array,
  now = Date.now(),
): Promise<{ ok: true; photoAt: number } | { ok: false; status: number; message: string }> {
  const checked = checkPhoto(bytes);
  if (!checked.ok) return checked;

  await bucket.put(photoKey(memberId), checked.bytes, {
    httpMetadata: {
      contentType: checked.type,
      // A year, and safe at a year because the URL carries `photo_at`: a new
      // photo is a new URL, so nothing has to expire for a change to show.
      cacheControl: "private, max-age=31536000, immutable",
    },
  });

  await db
    .prepare(
      `INSERT INTO pilot_profiles (member_id, photo_at, created_at, updated_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT (member_id) DO UPDATE SET
         photo_at   = excluded.photo_at,
         updated_at = excluded.updated_at`,
    )
    .bind(memberId, now, now, now)
    .run();

  return { ok: true, photoAt: now };
}

/**
 * Takes a photo down.
 *
 * The object goes first and the column second. In the other order a failure
 * between the two would leave a row claiming a photo that is not there, which
 * renders as a broken image on a directory of people. This way the worst case
 * is an object nobody points at, which the next upload overwrites anyway.
 */
export async function removePhoto(
  db: D1Database,
  bucket: R2Bucket,
  memberId: string,
  now = Date.now(),
): Promise<void> {
  await bucket.delete(photoKey(memberId));
  await db
    .prepare("UPDATE pilot_profiles SET photo_at = 0, updated_at = ? WHERE member_id = ?")
    .bind(now, memberId)
    .run();
}
