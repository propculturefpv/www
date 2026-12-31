import { isOver, randomSlug, type ShortInput } from "./short.ts";

/**
 * Reading and writing short links. Takes its `D1Database` as an argument, like
 * the other stores, so `scripts/check-short.mjs` runs these exact statements.
 */

export interface ShortRecord {
  slug: string;
  url: string;
  note: string;
  /** The date somebody chose. `endsAt` also knows the one in the address. */
  expiresAt: number | null;
  opened: number;
  createdAt: number;
}

interface ShortRow {
  slug: string;
  url: string;
  note: string;
  expires_at: number | null;
  opened: number;
  created_at: number;
}

const COLUMNS = "slug, url, note, expires_at, opened, created_at";

const toShort = (row: ShortRow): ShortRecord => ({
  slug: row.slug,
  url: row.url,
  note: row.note,
  expiresAt: row.expires_at,
  opened: row.opened,
  createdAt: row.created_at,
});

export async function listShorts(db: D1Database): Promise<ShortRecord[]> {
  const { results } = await db
    .prepare(`SELECT ${COLUMNS} FROM short_links ORDER BY created_at DESC, slug ASC`)
    .all<ShortRow>();
  return (results ?? []).map(toShort);
}

export async function getShort(db: D1Database, slug: string): Promise<ShortRecord | null> {
  const row = await db
    .prepare(`SELECT ${COLUMNS} FROM short_links WHERE slug = ?`)
    .bind(slug)
    .first<ShortRow>();
  return row ? toShort(row) : null;
}

export type SaveShortResult =
  | { ok: true; short: ShortRecord }
  | { ok: false; status: number; message: string };

/**
 * A new link. A slug that is taken is refused and never overwritten, because
 * somebody may be holding it. The insert decides, not a look beforehand.
 */
export async function createShort(
  db: D1Database,
  input: ShortInput,
  now = Date.now(),
): Promise<SaveShortResult> {
  for (let attempt = 0; attempt < 5; attempt++) {
    const slug = input.slug || randomSlug();
    const result = await db
      .prepare(
        `INSERT OR IGNORE INTO short_links (slug, url, note, expires_at, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .bind(slug, input.url, input.note, input.expiresAt ?? null, now, now)
      .run();
    if (result.meta.changes > 0) {
      const short = await getShort(db, slug);
      if (short) return { ok: true, short };
      break;
    }
    if (input.slug) {
      return { ok: false, status: 409, message: `"${slug}" is taken. Pick another name, or edit that one.` };
    }
  }
  return { ok: false, status: 500, message: "The link did not save. Try again." };
}

/** Everything but the slug, which is what somebody was sent. */
export async function updateShort(
  db: D1Database,
  slug: string,
  input: ShortInput,
  now = Date.now(),
): Promise<SaveShortResult> {
  const existing = await getShort(db, slug);
  if (!existing) return { ok: false, status: 404, message: "That link is no longer here." };
  const expiresAt = input.expiresAt === undefined ? existing.expiresAt : input.expiresAt;
  await db
    .prepare("UPDATE short_links SET url = ?, note = ?, expires_at = ?, updated_at = ? WHERE slug = ?")
    .bind(input.url, input.note, expiresAt, now, slug)
    .run();
  const short = await getShort(db, slug);
  return short ? { ok: true, short } : { ok: false, status: 404, message: "That link is no longer here." };
}

export async function deleteShort(db: D1Database, slug: string): Promise<boolean> {
  const result = await db.prepare("DELETE FROM short_links WHERE slug = ?").bind(slug).run();
  return result.meta.changes > 0;
}

/**
 * Where a visitor goes, or null when the link is over or was never there. The
 * count is a courtesy, so failing to write it does not cost anybody the link.
 */
export async function followShort(
  db: D1Database,
  slug: string,
  now = Date.now(),
): Promise<string | null> {
  const short = await getShort(db, slug);
  if (!short || isOver(short, now)) return null;
  try {
    await db.prepare("UPDATE short_links SET opened = opened + 1 WHERE slug = ?").bind(slug).run();
  } catch (error) {
    console.error("short link count failed", error);
  }
  return short.url;
}
