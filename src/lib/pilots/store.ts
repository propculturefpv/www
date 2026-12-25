import { newClipId } from "../clips/id.ts";
import type { Visibility } from "./config.ts";
import { plainText } from "../markdown.ts";
import {
  AIRCRAFT_PARTS,
  displayName,
  type AircraftInput,
  type LinkInput,
  type ProfileInput,
} from "./profile.ts";
import { deriveSlug, nextSlug } from "./slug.ts";

/**
 * Pilot profiles: the read and write sides of what a member writes about
 * themselves.
 *
 * Three rules live here rather than in the routes, because a route is the
 * thing most likely to be copied and edited in a hurry.
 *
 *   1. Nothing is written that `cleanProfile` did not produce. `saveProfile`
 *      takes a `ProfileInput`, which has exactly one constructor, in
 *      `profile.ts`, and that is where every limit is. A route cannot reach
 *      past it, because there is no other shape this function accepts.
 *
 *   2. Every statement is scoped to one member by a `member_id = ?` predicate
 *      on the row being touched, never by a join to `pilot_profiles` that a
 *      later refactor could drop. `pilot_aircraft.member_id` exists for this.
 *
 *   3. A save is one `db.batch`. D1 runs a batch in a single implicit
 *      transaction, and the aircraft list is rewritten by deleting the old
 *      rows and inserting the new ones, so anything short of a transaction
 *      would have a window where a member's fleet is empty or doubled.
 *
 * Like the hangar's store, this module takes the `D1Database` as an argument
 * and never reaches for a binding, so `scripts/check-pilots.mjs` runs the real
 * statements against SQLite with no Workers runtime in sight.
 */

/** One aircraft as it is stored. */
export interface PilotAircraft extends AircraftInput {
  id: string;
  position: number;
}

/** One link or video as it is stored. */
export interface PilotLink extends LinkInput {
  id: string;
  position: number;
}

/** A member's profile, as they see it when they edit it. */
export interface PilotProfile {
  memberId: string;
  pilotName: string;
  /** Their page's address. Empty on a profile written before slugs existed. */
  slug: string;
  bio: string;
  homeField: string;
  flyingSince: number;
  radio: string;
  videoSystem: string;
  /**
   * When the current photo was written, or 0 for none.
   *
   * Not touched by `saveProfile`: the photo is uploaded on its own route and
   * this column is that route's to write. A form submit that carried a stale
   * value would otherwise undo an upload made from another tab.
   */
  photoAt: number;
  links: PilotLink[];
  videos: PilotLink[];
  visibility: Visibility;
  createdAt: number;
  updatedAt: number;
  aircraft: PilotAircraft[];
}

/**
 * A profile with the identity Discord supplies, which is what a page needs.
 *
 * `handle` and `avatarUrl` are not columns on `pilot_profiles`: they belong to
 * `members`, are overwritten on every sign in, and copying them here would let
 * a profile go stale against the account it belongs to.
 */
export interface PilotPage extends PilotProfile {
  handle: string;
  avatarUrl: string;
  /** `pilotName` if they gave one, otherwise the Discord handle. */
  name: string;
}

/** A row in the directory. */
export interface PilotCard {
  memberId: string;
  handle: string;
  avatarUrl: string;
  /** Their page's address, empty when they have none. Use `profileHref`. */
  slug: string;
  /** 0 for no uploaded photo, in which case the Discord avatar is the picture. */
  photoAt: number;
  name: string;
  homeField: string;
  /** Their own one-line summary: the first line of the bio, cut for a list. */
  tagline: string;
  aircraft: number;
  /** Live, listed collections right now. Zero most of the week, by design. */
  collections: number;
  /** False for a member who is here on clips alone and has written nothing. */
  hasProfile: boolean;
}

/** The answer `saveProfile` gives, refusals carrying their own wording. */
export type SaveResult =
  | { ok: true; profile: PilotPage; created: boolean }
  | { ok: false; status: number; message: string };

interface ProfileRow {
  member_id: string;
  pilot_name: string;
  slug: string;
  bio: string;
  home_field: string;
  flying_since: number;
  radio: string;
  video_system: string;
  photo_at: number;
  visibility: string;
  created_at: number;
  updated_at: number;
}

interface LinkRow {
  id: string;
  member_id: string;
  kind: string;
  position: number;
  label: string;
  url: string;
}

interface AircraftRow {
  id: string;
  member_id: string;
  position: number;
  name: string;
  kind: string;
  video_system: string;
  notes: string;
  frame: string;
  motors: string;
  stack: string;
  esc: string;
  props: string;
  vtx: string;
  camera: string;
  receiver: string;
  battery: string;
  weight: string;
}

/**
 * What a read of a profile selects.
 *
 * `video_url` and `social_url` are gone from this list and are still columns
 * on the table. 0008 copied both into `pilot_links` and left them in place
 * deliberately, so that the deploy carrying this code could go out without a
 * window where the old code was reading columns the migration had dropped.
 * They are read by nothing now; a later migration takes them away.
 */
const PROFILE_COLUMNS =
  "member_id, pilot_name, slug, bio, home_field, flying_since, radio, video_system, photo_at, visibility, created_at, updated_at";

/**
 * Built from `AIRCRAFT_PARTS` rather than written out, because this string is
 * used three ways: as the SELECT list, as the INSERT column list, and (by its
 * length) as the number of placeholders that INSERT needs. Typing it by hand
 * means a new part has to be added to the same line twice and counted once,
 * and the failure is a bind count mismatch at runtime rather than a red build.
 *
 * The part columns are named the same in SQLite as in `AircraftInput`, which
 * is why this works. `video_system` is the one that is not, and it predates
 * the parts; it stays spelled out here.
 */
const AIRCRAFT_COLUMNS = [
  "id",
  "member_id",
  "position",
  "name",
  "kind",
  "video_system",
  "notes",
  ...AIRCRAFT_PARTS,
].join(", ");

const AIRCRAFT_PLACEHOLDERS = AIRCRAFT_COLUMNS.split(", ")
  .map(() => "?")
  .join(", ");

const LINK_COLUMNS = "id, member_id, kind, position, label, url";

const toProfile = (
  row: ProfileRow,
  aircraft: PilotAircraft[],
  links: PilotLink[],
  videos: PilotLink[],
): PilotProfile => ({
  memberId: row.member_id,
  pilotName: row.pilot_name ?? "",
  slug: row.slug ?? "",
  bio: row.bio ?? "",
  homeField: row.home_field ?? "",
  flyingSince: row.flying_since ?? 0,
  radio: row.radio ?? "",
  videoSystem: row.video_system ?? "",
  photoAt: row.photo_at ?? 0,
  links,
  videos,
  // Narrowed rather than cast. The column has a CHECK on it, but a row written
  // before that CHECK, or by hand, must not turn into an unknown visibility
  // that the directory's filter would then treat as neither.
  visibility: row.visibility === "unlisted" ? "unlisted" : "listed",
  createdAt: row.created_at,
  updatedAt: row.updated_at,
  aircraft,
});

const toLink = (row: LinkRow): PilotLink => ({
  id: row.id,
  position: row.position,
  label: row.label ?? "",
  url: row.url,
});

const toAircraft = (row: AircraftRow): PilotAircraft => {
  const craft = {
    id: row.id,
    position: row.position,
    name: row.name,
    kind: row.kind ?? "",
    videoSystem: row.video_system ?? "",
    notes: row.notes ?? "",
  } as PilotAircraft;
  // Null coalesced per part, because a row written before 0010 ran has no
  // value for any of them and a profile page must not print "null" where
  // somebody's frame goes.
  for (const part of AIRCRAFT_PARTS) craft[part] = row[part] ?? "";
  return craft;
};

/**
 * The first line of a bio, cut to fit a directory row.
 *
 * Taken from what the member already wrote rather than asked for separately,
 * because a profile with two summary fields is a profile where one of them is
 * always empty. The cut is at a word boundary when there is one nearby, since
 * a line ending mid-word reads like the page is broken.
 */
export function tagline(bio: string, max = 120): string {
  // Through `plainBio` first, so a bio that opens with a heading or a bullet
  // does not put a hash or a dash at the front of a directory row. The
  // markdown is the member's source, not something a list should show.
  const first = plainText(bio).split("\n").find((line) => line.trim()) ?? "";
  const line = first.trim();
  if (line.length <= max) return line;

  const cut = line.slice(0, max);
  const space = cut.lastIndexOf(" ");
  return `${(space > max - 24 ? cut.slice(0, space) : cut).trimEnd()}...`;
}

/**
 * One member's profile, or null when they have not written one.
 *
 * Null is the honest answer and the pages depend on it: it is what tells the
 * edit form to show an empty form rather than a form full of empty strings,
 * and what tells the profile page to fall back to the Discord handle alone.
 */
export async function getProfile(db: D1Database, memberId: string): Promise<PilotProfile | null> {
  const [profileResult, aircraftResult, linkResult] = await db.batch([
    db
      .prepare(`SELECT ${PROFILE_COLUMNS} FROM pilot_profiles WHERE member_id = ?`)
      .bind(memberId),
    db
      .prepare(
        `SELECT ${AIRCRAFT_COLUMNS} FROM pilot_aircraft WHERE member_id = ? ORDER BY position`,
      )
      .bind(memberId),
    // Both kinds in one statement, split in memory below. Two statements would
    // be two round trips to say the same thing, and the rows are a handful.
    db
      .prepare(
        `SELECT ${LINK_COLUMNS} FROM pilot_links WHERE member_id = ? ORDER BY kind, position`,
      )
      .bind(memberId),
  ]);

  const row = (profileResult.results as ProfileRow[] | undefined)?.[0];
  if (!row) return null;

  const aircraft = ((aircraftResult.results as AircraftRow[] | undefined) ?? []).map(toAircraft);
  const linkRows = (linkResult.results as LinkRow[] | undefined) ?? [];
  return toProfile(
    row,
    aircraft,
    linkRows.filter((r) => r.kind === "link").map(toLink),
    linkRows.filter((r) => r.kind === "video").map(toLink),
  );
}

/**
 * The member id behind a profile address, or null.
 *
 * Only ever matches a non-empty slug. The empty default that every profile
 * written before 0008 carries is not an address, and a lookup of "" must not
 * come back with whichever of them the index happens to reach first.
 */
export async function memberIdForSlug(db: D1Database, slug: string): Promise<string | null> {
  if (!slug) return null;
  const row = await db
    .prepare("SELECT member_id FROM pilot_profiles WHERE slug = ? AND slug != ''")
    .bind(slug)
    .first<{ member_id: string }>();
  return row?.member_id ?? null;
}

/**
 * A profile with the member's Discord identity attached, for a page.
 *
 * Returns null when there is no such member, and a profile-shaped answer with
 * empty fields when the member exists but has written nothing. That second
 * case is why this exists rather than callers joining it themselves: a member
 * who has never opened the form still has a page, because their clips can
 * point at it.
 */
export async function getPilotPage(db: D1Database, memberId: string): Promise<PilotPage | null> {
  const member = await db
    .prepare("SELECT id, handle, avatar_url FROM members WHERE id = ?")
    .bind(memberId)
    .first<{ id: string; handle: string; avatar_url: string | null }>();
  if (!member) return null;

  const profile = await getProfile(db, memberId);
  const handle = member.handle ?? "";
  const avatarUrl = member.avatar_url ?? "";

  if (!profile) {
    return {
      memberId,
      pilotName: "",
      slug: "",
      bio: "",
      homeField: "",
      flyingSince: 0,
      radio: "",
      videoSystem: "",
      photoAt: 0,
      links: [],
      videos: [],
      visibility: "listed",
      createdAt: 0,
      updatedAt: 0,
      aircraft: [],
      handle,
      avatarUrl,
      name: displayName("", handle),
    };
  }

  return {
    ...profile,
    handle,
    avatarUrl,
    name: displayName(profile.pilotName, handle),
  };
}

/** True when this page has anything on it beyond the Discord handle. */
export function hasContent(page: PilotPage): boolean {
  return page.createdAt > 0;
}

/**
 * Works out the address this profile should have, or refuses.
 *
 * Three cases, and the middle one is the one that matters.
 *
 * A member who typed an address gets it, unless somebody else already has it,
 * in which case they are told so. They are never silently given a numbered
 * variant of what they asked for: a member who types "dani" and lands on
 * "dani-2" without being told has been handed a different address than the one
 * they chose, and will give out the wrong one.
 *
 * A member who typed nothing and already has an address keeps it. This is the
 * case worth protecting. Re-deriving from the name on every save would mean
 * editing your display name quietly moves your page, breaking every link
 * anybody has to it, with no sign that it happened.
 *
 * A member who typed nothing and has no address gets one worked out from their
 * name or handle, numbered up if it is taken, because here there is no
 * existing address to break and no choice to override.
 *
 * The candidates are gathered in one query rather than by probing one slug at
 * a time, which would be a round trip per attempt.
 */
async function claimSlug(
  db: D1Database,
  memberId: string,
  asked: string,
  existing: string,
  handle: string,
  pilotName: string,
): Promise<{ ok: true; slug: string } | { ok: false; status: number; message: string }> {
  if (asked) {
    if (asked === existing) return { ok: true, slug: asked };
    const owner = await memberIdForSlug(db, asked);
    if (owner && owner !== memberId) {
      return {
        ok: false,
        status: 409,
        message: `"${asked}" is already somebody else's profile address. Pick another one.`,
      };
    }
    return { ok: true, slug: asked };
  }

  if (existing) return { ok: true, slug: existing };

  const base = deriveSlug(pilotName, handle);
  // Nothing to derive from, which happens when a name is written in a script
  // `slugify` cannot fold. The profile keeps its member id URL, which works.
  if (!base) return { ok: true, slug: "" };

  const taken = await db
    .prepare(
      `SELECT slug FROM pilot_profiles
        WHERE member_id != ? AND (slug = ? OR slug LIKE ?)`,
    )
    // The slug alphabet has no % or _ in it, so the pattern needs no escaping.
    .bind(memberId, base, `${base}-%`)
    .all<{ slug: string }>();
  const used = new Set((taken.results ?? []).map((row) => row.slug));

  for (let attempt = 1; attempt <= 50; attempt++) {
    const candidate = nextSlug(base, attempt);
    if (!used.has(candidate)) return { ok: true, slug: candidate };
  }
  // Fifty people called the same thing. Not a failure worth an error: the
  // profile saves with no address and keeps its member id URL.
  return { ok: true, slug: "" };
}

/**
 * Writes a member's profile, creating it the first time.
 *
 * The upsert is one statement keyed on `member_id`, so two tabs saving at once
 * cannot mint two profiles, and `created_at` is preserved by naming every
 * column in the DO UPDATE except that one. The aircraft and the links are
 * replaced rather than reconciled: the form submits the whole fleet and the
 * whole set of links in the order the member arranged them, positions are
 * handed out from that order, and there is no per-row id for the client to
 * hold or get wrong.
 *
 * `photo_at` is named in the INSERT and deliberately NOT in the DO UPDATE. The
 * photo is written by its own route, and a form submit must not be able to
 * carry a stale value back over an upload that happened in another tab.
 *
 * Everything runs in one batch. A save that deleted the old aircraft and then
 * failed to insert the new ones would leave a member's fleet empty, and the
 * batch is what makes that impossible rather than unlikely.
 *
 * The caller is whoever is allowed to call it. This function takes a member id
 * and does not ask how it was arrived at: `/api/pilots/me` takes it from the
 * session, and `/api/pilots/<id>` takes it from the path and refuses anybody
 * who is not an admin. Last save wins between the two, with no merge and no
 * lock, which is the behaviour the club asked for.
 */
export async function saveProfile(
  db: D1Database,
  memberId: string,
  input: ProfileInput,
  now = Date.now(),
): Promise<SaveResult> {
  const member = await db
    .prepare("SELECT id, handle FROM members WHERE id = ?")
    .bind(memberId)
    .first<{ id: string; handle: string | null }>();
  // A session names a member that is not in the table only if the row was
  // deleted while the cookie was still valid. Refusing here keeps the profile
  // tables free of rows with no member behind them.
  if (!member) return { ok: false, status: 404, message: "That account no longer exists." };

  const existing = await db
    .prepare("SELECT member_id, slug FROM pilot_profiles WHERE member_id = ?")
    .bind(memberId)
    .first<{ member_id: string; slug: string | null }>();

  const claimed = await claimSlug(
    db,
    memberId,
    input.slug,
    existing?.slug ?? "",
    member.handle ?? "",
    input.pilotName,
  );
  if (!claimed.ok) return { ok: false, status: claimed.status, message: claimed.message };

  const links = [
    ...input.links.map((link, index) => ({ kind: "link", index, link })),
    ...input.videos.map((link, index) => ({ kind: "video", index, link })),
  ];

  const statements = [
    db
      .prepare(
        `INSERT INTO pilot_profiles
           (member_id, pilot_name, slug, bio, home_field, flying_since,
            radio, video_system, visibility, created_at, updated_at, photo_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)
         ON CONFLICT (member_id) DO UPDATE SET
           pilot_name   = excluded.pilot_name,
           slug         = excluded.slug,
           bio          = excluded.bio,
           home_field   = excluded.home_field,
           flying_since = excluded.flying_since,
           radio        = excluded.radio,
           video_system = excluded.video_system,
           visibility   = excluded.visibility,
           updated_at   = excluded.updated_at`,
      )
      .bind(
        memberId,
        input.pilotName,
        claimed.slug,
        input.bio,
        input.homeField,
        input.flyingSince,
        input.radio,
        input.videoSystem,
        input.visibility,
        now,
        now,
      ),
    db.prepare("DELETE FROM pilot_aircraft WHERE member_id = ?").bind(memberId),
    ...input.aircraft.map((craft, index) =>
      db
        .prepare(
          `INSERT INTO pilot_aircraft (${AIRCRAFT_COLUMNS}) VALUES (${AIRCRAFT_PLACEHOLDERS})`,
        )
        .bind(
          newClipId(),
          memberId,
          index,
          craft.name,
          craft.kind,
          craft.videoSystem,
          craft.notes,
          // In `AIRCRAFT_PARTS` order, which is the order the column list was
          // built in. Do not reorder one without the other.
          ...AIRCRAFT_PARTS.map((part) => craft[part]),
        ),
    ),
    db.prepare("DELETE FROM pilot_links WHERE member_id = ?").bind(memberId),
    ...links.map((row) =>
      db
        .prepare(`INSERT INTO pilot_links (${LINK_COLUMNS}) VALUES (?, ?, ?, ?, ?, ?)`)
        .bind(newClipId(), memberId, row.kind, row.index, row.link.label, row.link.url),
    ),
  ];

  try {
    await db.batch(statements);
  } catch (error) {
    // The unique index on `slug` is the only constraint a valid, cleaned
    // profile can still trip, and it trips when two members claim the same
    // address between the check above and this write. That window is small and
    // real, and the index rather than the check is what actually keeps two
    // profiles off one address, so the collision is reported as the ordinary
    // refusal it is instead of a 500.
    const message = String((error as { message?: string })?.message ?? error);
    if (/UNIQUE|constraint/i.test(message)) {
      return {
        ok: false,
        status: 409,
        message: "That profile address was taken a moment ago. Pick another one.",
      };
    }
    throw error;
  }

  const profile = await getPilotPage(db, memberId);
  if (!profile) return { ok: false, status: 500, message: "The profile did not save. Try again." };

  return { ok: true, profile, created: !existing };
}

/**
 * Removes a member's profile and everything on it.
 *
 * Both tables, in one batch, and the aircraft go by `member_id` on their own
 * rows rather than by a join, so this cannot leave a fleet behind a profile
 * that no longer exists. False means there was nothing to delete, which the
 * route turns into a 404 rather than pretending it removed something.
 */
export async function deleteProfile(db: D1Database, memberId: string): Promise<boolean> {
  const existing = await db
    .prepare("SELECT member_id FROM pilot_profiles WHERE member_id = ?")
    .bind(memberId)
    .first<{ member_id: string }>();
  if (!existing) return false;

  await db.batch([
    db.prepare("DELETE FROM pilot_aircraft WHERE member_id = ?").bind(memberId),
    db.prepare("DELETE FROM pilot_links WHERE member_id = ?").bind(memberId),
    db.prepare("DELETE FROM pilot_profiles WHERE member_id = ?").bind(memberId),
  ]);
  return true;
}

interface CardRow {
  member_id: string;
  handle: string;
  avatar_url: string | null;
  slug: string | null;
  photo_at: number | null;
  pilot_name: string | null;
  home_field: string | null;
  bio: string | null;
  has_profile: number;
  aircraft: number;
  collections: number;
  latest: number | null;
  profile_updated_at: number | null;
}

/**
 * The club directory: everyone with a listed profile, plus everyone with
 * footage up right now.
 *
 * The union is the whole design of this page and neither half can be dropped.
 *
 * Collections alone was what the directory used to be, and it made the page
 * empty between flight nights: a collection is deleted after three days, so
 * most of the week nobody qualified. Profiles alone would drop a member who
 * dropped a pack of clips on Saturday and has never filled the form in, which
 * is the member the page is most useful for on a Sunday.
 *
 * An unlisted profile is excluded from the profile half by the join predicate,
 * exactly as an unlisted collection is excluded from the other half, and for
 * the same reason: unlisted means reachable by its link and absent from every
 * listing. A member who is unlisted but has live collections still appears,
 * because those collections are listed and they chose to make them so.
 *
 * The counts are correlated subqueries rather than joins with a GROUP BY,
 * because there are two independent things to count (collections and
 * aircraft), and counting both across one join multiplies the rows.
 *
 * Ordered by who has flown most recently, then by who last touched their
 * profile, so the top of the page is the club this week rather than whoever
 * signed up first.
 */
export async function listDirectory(db: D1Database, now = Date.now()): Promise<PilotCard[]> {
  const result = await db
    .prepare(
      `SELECT * FROM (
         SELECT m.id          AS member_id,
                m.handle      AS handle,
                m.avatar_url  AS avatar_url,
                p.slug        AS slug,
                p.photo_at    AS photo_at,
                p.pilot_name  AS pilot_name,
                p.home_field  AS home_field,
                p.bio         AS bio,
                p.updated_at  AS profile_updated_at,
                CASE WHEN p.member_id IS NULL THEN 0 ELSE 1 END AS has_profile,
                (SELECT COUNT(*) FROM pilot_aircraft a
                  WHERE a.member_id = m.id) AS aircraft,
                (SELECT COUNT(*) FROM collections c
                  WHERE c.member_id = m.id
                    AND c.visibility = 'listed'
                    AND c.expires_at > ?1) AS collections,
                (SELECT MAX(c.created_at) FROM collections c
                  WHERE c.member_id = m.id
                    AND c.visibility = 'listed'
                    AND c.expires_at > ?1) AS latest
           FROM members m
           LEFT JOIN pilot_profiles p
             ON p.member_id = m.id AND p.visibility = 'listed'
       )
       WHERE has_profile = 1 OR collections > 0
       ORDER BY latest DESC, profile_updated_at DESC, handle ASC`,
    )
    .bind(now)
    .all<CardRow>();

  return (result.results ?? []).map((row) => ({
    memberId: row.member_id,
    handle: row.handle ?? "",
    avatarUrl: row.avatar_url ?? "",
    slug: row.slug ?? "",
    photoAt: row.photo_at ?? 0,
    name: displayName(row.pilot_name ?? "", row.handle ?? ""),
    homeField: row.home_field ?? "",
    tagline: tagline(row.bio ?? ""),
    aircraft: row.aircraft ?? 0,
    collections: row.collections ?? 0,
    hasProfile: row.has_profile === 1,
  }));
}
