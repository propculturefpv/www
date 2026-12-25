import { plainText } from "../markdown.ts";

/**
 * Every read the admin console makes against D1.
 *
 * Two rules, both borrowed from `src/lib/pilots/store.ts` and
 * `src/lib/hangar/store.ts` because they earned their keep there:
 *
 *   1. Every function takes the `D1Database` as an argument and never reaches
 *      for a binding, so `scripts/check-admin.mjs` runs these exact statements
 *      against SQLite with the real migrations applied. No server, no Workers
 *      runtime, no wrangler.
 *
 *   2. Nothing here writes. The console is a window onto rows other features
 *      own, and it does not get a second way to change them: an edit goes
 *      through the route that already owns that data, with that route's rules.
 *      The one destructive thing on the page, revoking an invite, posts to
 *      `/api/invite-revoke`, which was written before this console existed and
 *      still does its own checks.
 *
 * Every member-scoped count below is a correlated subquery rather than a pile
 * of GROUP BY joins. The club is a few dozen people and these run once per
 * page view behind an admin gate, so the readable shape is the right one; if
 * the roster ever gets big enough for that to matter, the fix is a LIMIT on
 * the page, not a cleverer query.
 */

/** A row on the members panel: the account, plus what it has around the site. */
export interface AdminMember {
  id: string;
  handle: string;
  avatarUrl: string;
  provider: string;
  createdAt: number;
  /** Betaflight craft in the hangar. The dumps themselves are never read here. */
  craft: number;
  /** Aircraft listed on their pilot profile. Not the same thing as `craft`. */
  aircraft: number;
  /** Clips they have claimed, from the download ledger. */
  downloads: number;
  /** Collections of theirs that have not expired yet. Zero most of the week. */
  liveCollections: number;
  /** "listed", "unlisted", or null when they have never written a profile. */
  profileVisibility: string | null;
  profileUpdatedAt: number | null;
}

interface MemberRow {
  id: string;
  handle: string;
  avatar_url: string;
  provider: string;
  created_at: number;
  craft: number;
  aircraft: number;
  downloads: number;
  live_collections: number;
  profile_visibility: string | null;
  profile_updated_at: number | null;
}

/**
 * The whole roster, newest sign-up first.
 *
 * Deliberately not paginated. "Everyone who has ever signed in" is the number
 * this page exists to show, and a club that outgrows one screen of it has a
 * much better problem than a slow query.
 */
export async function listMembers(db: D1Database, now = Date.now()): Promise<AdminMember[]> {
  const { results } = await db
    .prepare(
      `SELECT m.id, m.handle, m.avatar_url, m.provider, m.created_at,
              (SELECT COUNT(*) FROM craft c WHERE c.member_id = m.id) AS craft,
              (SELECT COUNT(*) FROM pilot_aircraft a WHERE a.member_id = m.id) AS aircraft,
              (SELECT COUNT(*) FROM downloads d WHERE d.member_id = m.id) AS downloads,
              (SELECT COUNT(*) FROM collections k
                 WHERE k.member_id = m.id AND k.expires_at > ?) AS live_collections,
              p.visibility AS profile_visibility,
              p.updated_at AS profile_updated_at
         FROM members m
         LEFT JOIN pilot_profiles p ON p.member_id = m.id
        ORDER BY m.created_at DESC`,
    )
    .bind(now)
    .all<MemberRow>();

  return (results ?? []).map((row) => ({
    id: row.id,
    handle: row.handle,
    avatarUrl: row.avatar_url,
    provider: row.provider,
    createdAt: row.created_at,
    craft: Number(row.craft) || 0,
    aircraft: Number(row.aircraft) || 0,
    downloads: Number(row.downloads) || 0,
    liveCollections: Number(row.live_collections) || 0,
    profileVisibility: row.profile_visibility ?? null,
    profileUpdatedAt: row.profile_updated_at ?? null,
  }));
}

/**
 * What an invite is right now.
 *
 * Derived rather than stored, and the order of the branches is the point. A
 * revoked invite is revoked whatever its clock says, and an invite that was
 * used is spent even if it has not expired. Only something that is none of
 * those is still a live door, and "live" is the only state worth acting on.
 */
export type InviteState = "revoked" | "redeemed" | "expired" | "live";

export interface AdminInvite {
  code: string;
  createdAt: number;
  expiresAt: number;
  maxUses: number;
  redeemed: number;
  state: InviteState;
  /** Which checks the mint cleared. Free text, per migration 0005. */
  gatePassed: string;
}

interface InviteRow {
  code: string;
  created_at: number;
  expires_at: number;
  max_uses: number;
  redeemed: number;
  revoked: number;
  gate_passed: string | null;
}

export function inviteState(row: {
  revoked: number;
  redeemed: number;
  maxUses: number;
  expiresAt: number;
}, now: number): InviteState {
  if (row.revoked) return "revoked";
  if (row.maxUses > 0 && row.redeemed >= row.maxUses) return "redeemed";
  if (row.expiresAt <= now) return "expired";
  return "live";
}

/**
 * Recent invites, newest first.
 *
 * Capped, unlike the roster, because this table grows by one row every time
 * anybody presses the join button and nothing ever deletes from it. The cap is
 * the page's, not the feature's: the audit trail is still whole in D1.
 */
export async function listInvites(
  db: D1Database,
  now = Date.now(),
  limit = 100,
): Promise<AdminInvite[]> {
  const { results } = await db
    .prepare(
      `SELECT code, created_at, expires_at, max_uses, redeemed, revoked, gate_passed
         FROM issued_invites
        ORDER BY created_at DESC
        LIMIT ?`,
    )
    .bind(limit)
    .all<InviteRow>();

  return (results ?? []).map((row) => ({
    code: row.code,
    createdAt: row.created_at,
    expiresAt: row.expires_at,
    maxUses: Number(row.max_uses) || 0,
    redeemed: Number(row.redeemed) || 0,
    state: inviteState(
      {
        revoked: Number(row.revoked) || 0,
        redeemed: Number(row.redeemed) || 0,
        maxUses: Number(row.max_uses) || 0,
        expiresAt: row.expires_at,
      },
      now,
    ),
    gatePassed: row.gate_passed ?? "",
  }));
}

/** A profile as the console shows it: who wrote it, and the two links on it. */
export interface AdminProfile {
  memberId: string;
  handle: string;
  avatarUrl: string;
  /** What they chose to be called, falling back to the Discord handle. */
  name: string;
  /** Their page's address, empty for a profile written before 0008. */
  slug: string;
  /** 0 for no uploaded photo. */
  photoAt: number;
  homeField: string;
  /** First line of the bio, so a row stays a row. */
  tagline: string;
  /** Every link and video on the profile, which is what this panel reads for. */
  links: { kind: string; label: string; url: string }[];
  visibility: string;
  aircraft: number;
  updatedAt: number;
}

interface ProfileRow {
  member_id: string;
  pilot_name: string;
  slug: string;
  photo_at: number;
  bio: string;
  home_field: string;
  visibility: string;
  updated_at: number;
  handle: string;
  avatar_url: string;
  aircraft: number;
}

/**
 * Every profile, listed and unlisted.
 *
 * Unlisted ones are included on purpose, and it is the one place on the site
 * that does that: `listDirectory` filters them out because an unlisted profile
 * is a member's decision not to appear in the directory. This panel is not the
 * directory, it is the moderation view, and a profile that is hidden from
 * other members is exactly the one worth being able to see.
 */
export async function listProfiles(db: D1Database): Promise<AdminProfile[]> {
  // Two statements and one batch. The links are a second table now (0008) and
  // joining them to the profiles would multiply the rows against the aircraft
  // subquery, so they are fetched whole and attached in memory. There are a
  // few dozen of each on a club this size.
  const [profileResult, linkResult] = await db.batch([
    db.prepare(
      `SELECT p.member_id, p.pilot_name, p.slug, p.photo_at, p.bio, p.home_field,
              p.visibility, p.updated_at,
              m.handle, m.avatar_url,
              (SELECT COUNT(*) FROM pilot_aircraft a WHERE a.member_id = p.member_id) AS aircraft
         FROM pilot_profiles p
         JOIN members m ON m.id = p.member_id
        ORDER BY p.updated_at DESC`,
    ),
    db.prepare(
      `SELECT member_id, kind, label, url FROM pilot_links ORDER BY kind, position`,
    ),
  ]);

  const linkRows =
    (linkResult.results as { member_id: string; kind: string; label: string; url: string }[]) ?? [];
  const byMember = new Map<string, { kind: string; label: string; url: string }[]>();
  for (const row of linkRows) {
    const list = byMember.get(row.member_id) ?? [];
    list.push({ kind: row.kind, label: row.label ?? "", url: row.url });
    byMember.set(row.member_id, list);
  }

  return ((profileResult.results as ProfileRow[]) ?? []).map((row) => ({
    memberId: row.member_id,
    handle: row.handle,
    avatarUrl: row.avatar_url,
    name: row.pilot_name.trim() || row.handle,
    slug: row.slug ?? "",
    photoAt: row.photo_at ?? 0,
    homeField: row.home_field,
    tagline: firstLine(row.bio),
    links: byMember.get(row.member_id) ?? [],
    visibility: row.visibility,
    aircraft: Number(row.aircraft) || 0,
    updatedAt: row.updated_at,
  }));
}

/**
 * The first line of a bio, cut for a table cell.
 *
 * The bio is markdown now, so it goes through `plainBio` first: a profile that
 * opens with a heading or a bullet would otherwise put a hash or a dash at the
 * front of every row in this table.
 */
export function firstLine(bio: string, max = 120): string {
  const line = plainText(bio ?? "").split(/\r?\n/).find((l) => l.trim().length > 0) ?? "";
  const trimmed = line.trim();
  return trimmed.length > max ? `${trimmed.slice(0, max - 1)}…` : trimmed;
}

/** A collection that has not expired. */
export interface AdminCollection {
  id: string;
  memberId: string;
  /** The uploader's Discord handle, or "" for a row whose member is gone. */
  handle: string;
  title: string;
  createdAt: number;
  expiresAt: number;
  visibility: string;
  /** Null for a day; set for an aircraft inside one. See migration 0004. */
  parentId: string | null;
  clips: number;
}

interface CollectionRow {
  id: string;
  member_id: string;
  handle: string | null;
  title: string;
  created_at: number;
  expires_at: number;
  visibility: string;
  parent_id: string | null;
  clips: number;
}

/**
 * Live collections only.
 *
 * An expired collection's row survives its clips (nothing sweeps this table on
 * the three day boundary), so listing everything would fill the panel with
 * links that resolve to nothing. The console shows what is actually up.
 */
export async function listCollections(
  db: D1Database,
  now = Date.now(),
): Promise<AdminCollection[]> {
  const { results } = await db
    .prepare(
      `SELECT k.id, k.member_id, k.title, k.created_at, k.expires_at,
              k.visibility, k.parent_id, m.handle,
              (SELECT COUNT(*) FROM collection_clips cc
                 WHERE cc.collection_id = k.id) AS clips
         FROM collections k
         LEFT JOIN members m ON m.id = k.member_id
        WHERE k.expires_at > ?
        ORDER BY k.created_at DESC`,
    )
    .bind(now)
    .all<CollectionRow>();

  return (results ?? []).map((row) => ({
    id: row.id,
    memberId: row.member_id,
    handle: row.handle ?? "",
    title: row.title,
    createdAt: row.created_at,
    expiresAt: row.expires_at,
    visibility: row.visibility,
    parentId: row.parent_id,
    clips: Number(row.clips) || 0,
  }));
}

/** One captured message from the gateway bot's evidence ledger. */
export interface AdminQuarantine {
  messageId: string;
  channelId: string;
  authorId: string;
  authorTag: string;
  content: string;
  postedAt: number;
  capturedAt: number;
  reason: string;
}

interface QuarantineRow {
  message_id: string;
  channel_id: string;
  author_id: string;
  author_tag: string | null;
  content: string;
  posted_at: number;
  captured_at: number;
  reason: string;
}

/**
 * The evidence log, newest capture first.
 *
 * Read only, and it stays that way. This table is a record kept for a Trust &
 * Safety or law-enforcement report (see migration 0005),
 * and a record somebody can tidy from a web page is
 * not worth much as a record. Deleting from it is a deliberate trip to the D1
 * console.
 */
export async function listQuarantine(
  db: D1Database,
  limit = 200,
): Promise<AdminQuarantine[]> {
  const { results } = await db
    .prepare(
      `SELECT message_id, channel_id, author_id, author_tag, content,
              posted_at, captured_at, reason
         FROM quarantined_messages
        ORDER BY captured_at DESC
        LIMIT ?`,
    )
    .bind(limit)
    .all<QuarantineRow>();

  return (results ?? []).map((row) => ({
    messageId: row.message_id,
    channelId: row.channel_id,
    authorId: row.author_id,
    authorTag: row.author_tag ?? "",
    content: row.content,
    postedAt: row.posted_at,
    capturedAt: row.captured_at,
    reason: row.reason,
  }));
}

/** The numbers on the overview panel. */
export interface AdminOverview {
  members: number;
  /** Members who signed in for the first time in the last 30 days. */
  newMembers: number;
  profiles: number;
  listedProfiles: number;
  craft: number;
  liveCollections: number;
  liveInvites: number;
  downloads: number;
  quarantined: number;
}

const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;

/**
 * Every count on the front of the console, in one batch.
 *
 * A batch rather than nine awaits because D1 charges a round trip per
 * statement and this is the page most likely to be left open on a phone. The
 * order of the results is the order of the statements, which is the one thing
 * that will break if somebody inserts a tenth count in the middle: read them
 * out by index right next to where they are declared, not in a second pass
 * further down the file.
 */
export async function overview(db: D1Database, now = Date.now()): Promise<AdminOverview> {
  const count = (sql: string, ...params: unknown[]) => db.prepare(sql).bind(...params);

  const rows = await db.batch<{ n: number }>([
    count("SELECT COUNT(*) AS n FROM members"),
    count("SELECT COUNT(*) AS n FROM members WHERE created_at > ?", now - THIRTY_DAYS_MS),
    count("SELECT COUNT(*) AS n FROM pilot_profiles"),
    count("SELECT COUNT(*) AS n FROM pilot_profiles WHERE visibility = 'listed'"),
    count("SELECT COUNT(*) AS n FROM craft"),
    count("SELECT COUNT(*) AS n FROM collections WHERE expires_at > ?", now),
    count(
      "SELECT COUNT(*) AS n FROM issued_invites WHERE revoked = 0 AND redeemed < max_uses AND expires_at > ?",
      now,
    ),
    count("SELECT COUNT(*) AS n FROM downloads"),
    count("SELECT COUNT(*) AS n FROM quarantined_messages"),
  ]);

  const at = (i: number) => Number(rows[i]?.results?.[0]?.n) || 0;

  return {
    members: at(0),
    newMembers: at(1),
    profiles: at(2),
    listedProfiles: at(3),
    craft: at(4),
    liveCollections: at(5),
    liveInvites: at(6),
    downloads: at(7),
    quarantined: at(8),
  };
}
