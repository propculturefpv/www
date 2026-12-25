import { newClipId } from "../clips/id.ts";
import {
  asLocationVisibility,
  asVisibility,
  canSeeEvent,
  forAudience,
  type Audience,
  type LocationVisibility,
  type Visibility,
} from "./audience.ts";
import { epochToZoned, eventSlug, type EventInput } from "./event.ts";

/**
 * Reading and writing the calendar.
 *
 * Takes its `D1Database` as an argument and never reaches for a binding, the
 * same way the hangar, pilot and admin stores do, so `scripts/check-events.mjs`
 * runs these exact statements against SQLite with no Workers runtime in sight.
 *
 * Two rules live here rather than in the routes.
 *
 *   1. Nothing is written that `cleanEvent` did not produce. These functions
 *      take an `EventInput`, which has exactly one constructor, and that is
 *      where every limit and the whole timezone question live.
 *
 *   2. An event keeps its address once it has one. `claimSlug` derives one
 *      from the date and the title when there is none, and leaves an existing
 *      one alone otherwise, so editing a title does not move a page that has
 *      already been shared. Changing it is possible and deliberate: the form
 *      has a field, and typing in it is the only thing that moves an event.
 */

/** An event as the pages want it: instants already turned into dates. */
export interface EventRecord {
  id: string;
  slug: string;
  title: string;
  date: Date;
  endDate?: Date;
  location: string;
  address?: string;
  coordinates?: { lat: number; lng: number };
  description: string;
  /** Markdown, rendered by `src/lib/markdown.ts` on the page. */
  body: string;
  rsvpUrl?: string;
  /**
   * Called off, but still on the calendar on purpose (0012).
   *
   * Not optional like the fields above it, because every surface has to make a
   * decision about it and a `undefined` would let one of them quietly skip
   * that. The feed marks it, the pages say it, the front page steps over it.
   */
  cancelled: boolean;
  /**
   * Who it is for (0013).
   *
   * Not optional, for the same reason `cancelled` is not: every surface that
   * renders the calendar has to make a decision about it, and an `undefined`
   * would let one of them quietly skip that. The decision is never made by
   * reading this field directly either; `canSeeEvent` in `audience.ts` is the
   * rule, and it is the only thing that compares it to anything.
   */
  visibility: Visibility;
  /**
   * The guest list, as member ids. Empty on a listed event.
   *
   * Loaded with the event rather than on demand, because the rule needs it to
   * answer anything at all and a list that arrives separately is a list a page
   * can render before it has it. The calendar is a few dozen rows and the whole
   * guest table is read in one query alongside them.
   *
   * Member ids, not handles: nothing on a public page prints these.
   */
  guests: string[];
  /**
   * Who may see where it is (0014).
   *
   * Independent of `visibility`: a listed event can keep its location back,
   * which is the case this column was added for. Like the two above it, this is
   * never compared directly by a page; `canSeeLocation` is the rule.
   */
  locationVisibility: LocationVisibility;
  /**
   * True when this record has had its location removed for whoever asked.
   *
   * Set by `redactLocation`, never read from the database. A page uses it to
   * say "shared with guests" rather than rendering the blank it would otherwise
   * see, which is indistinguishable from an event with no address entered.
   */
  locationRedacted: boolean;
  /**
   * Both timestamps, because the .ics feed needs the pair.
   *
   * `icsSequence` turns the distance between them into the entry's revision
   * number, so neither is presentational and dropping either one takes the
   * feed back to publishing every edit at SEQUENCE:0.
   */
  createdAt: number;
  updatedAt: number;
}

interface EventRow {
  id: string;
  slug: string;
  title: string;
  starts_at: number;
  ends_at: number | null;
  location: string;
  address: string | null;
  lat: number | null;
  lng: number | null;
  description: string;
  body: string | null;
  rsvp_url: string | null;
  cancelled: number;
  visibility: string;
  location_visibility: string;
  created_at: number;
  updated_at: number;
}

const COLUMNS =
  "id, slug, title, starts_at, ends_at, location, address, lat, lng, description, body, rsvp_url, cancelled, visibility, location_visibility, created_at, updated_at";

/**
 * The guest lists for a set of events, as one query.
 *
 * One statement for the whole calendar rather than one per event: the point of
 * `listEvents` being a single query is that `/events` is a page on a database,
 * and adding a round trip per row would undo that. An event with nobody on its
 * list is absent from the map, which is why the readers below default to `[]`
 * rather than indexing blind.
 */
async function guestsFor(db: D1Database, eventIds: string[]): Promise<Map<string, string[]>> {
  const byEvent = new Map<string, string[]>();
  if (eventIds.length === 0) return byEvent;

  const placeholders = eventIds.map(() => "?").join(", ");
  const { results } = await db
    .prepare(
      `SELECT event_id, member_id FROM event_guests
        WHERE event_id IN (${placeholders})
        ORDER BY added_at ASC`,
    )
    .bind(...eventIds)
    .all<{ event_id: string; member_id: string }>();

  for (const row of results ?? []) {
    const list = byEvent.get(row.event_id);
    if (list) list.push(row.member_id);
    else byEvent.set(row.event_id, [row.member_id]);
  }
  return byEvent;
}

function toEvent(row: EventRow, guests: string[] = []): EventRecord {
  return {
    id: row.id,
    slug: row.slug,
    title: row.title,
    date: new Date(row.starts_at),
    endDate: row.ends_at === null ? undefined : new Date(row.ends_at),
    location: row.location,
    address: row.address || undefined,
    // Both or neither, which the cleaner already guarantees. Checked again
    // here because a row written by hand in the console is not impossible and
    // half a pair would put a pin on the equator.
    coordinates:
      row.lat !== null && row.lng !== null ? { lat: row.lat, lng: row.lng } : undefined,
    description: row.description,
    body: row.body ?? "",
    rsvpUrl: row.rsvp_url || undefined,
    // SQLite has no boolean. Compared against 1 rather than coerced, so a row
    // written by hand in the console with something odd in the column reads as
    // "going ahead" instead of as cancelled: of the two ways to be wrong, a
    // session wrongly shown as on is the one people can recover from by
    // turning up, and the other quietly tells everybody to stay home.
    cancelled: row.cancelled === 1,
    // Through `asVisibility`, never compared here. A value nobody meant to
    // write reads as 'invite' rather than as 'listed', which is the opposite
    // default from `cancelled` above and for a reason: the recoverable mistake
    // there is an event wrongly shown as going ahead, and the recoverable
    // mistake here is an event wrongly hidden.
    visibility: asVisibility(row.visibility),
    guests,
    locationVisibility: asLocationVisibility(row.location_visibility),
    // Always false here. Redaction is something that happens to a record on
    // its way to an audience, not a fact stored about the event.
    locationRedacted: false,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/**
 * The events this audience may see, soonest first.
 *
 * `audience` has no default on purpose. Six surfaces call this or `loadEvents`
 * and they do not agree about who is reading: the front page and the .ics feed
 * have no reader at all, `/events` has whoever is signed in, the admin panel
 * has an admin. A default would be the right answer for one of them and a
 * silent leak in the others, and the one it would be wrong for is the feed that
 * nobody looks at until a house address is in it.
 *
 * The filter is `canSeeEvent` in JavaScript rather than a WHERE clause. Two
 * reasons: the rule stays in one file that runs with no database, and a query
 * that filtered in SQL would need the guest list joined in before it could
 * decide, which is the same two reads in a less obvious order. The calendar is
 * a few dozen rows.
 */
export async function listEvents(db: D1Database, audience: Audience): Promise<EventRecord[]> {
  const { results } = await db
    .prepare(`SELECT ${COLUMNS} FROM events ORDER BY starts_at ASC`)
    .all<EventRow>();
  const rows = results ?? [];
  const guests = await guestsFor(
    db,
    rows.map((row) => row.id),
  );
  return rows
    .map((row) => toEvent(row, guests.get(row.id) ?? []))
    .filter((event) => canSeeEvent(event, audience))
    // Redacted here, so every surface that renders a list is handed records
    // with no location in them rather than being trusted to check (0014). The
    // console passes the admin audience and is redacted by nothing.
    .map((event) => forAudience(event, audience));
}

/**
 * What is still to come, and what has been, split at an instant.
 *
 * Split in one pass over one query rather than two queries with a `WHERE`,
 * because every page that wants one of these also wants the other, and the
 * whole table is a few dozen rows.
 */
export function splitEvents(
  events: EventRecord[],
  now: number,
): { upcoming: EventRecord[]; past: EventRecord[] } {
  const upcoming: EventRecord[] = [];
  const past: EventRecord[] = [];
  for (const event of events) {
    // Judged on when it ENDS, not when it starts, so an event does not vanish
    // from "upcoming" while people are still standing in the car park at it.
    //
    // A cancelled event is split by its time like any other and is NOT moved
    // to Past early. It belongs in Upcoming, labelled, right up until the day
    // it was going to happen has gone by: somebody checking whether Sunday is
    // on needs to see that Sunday is off, and an event that drops out of
    // Upcoming the moment it is cancelled looks exactly like one that was
    // never on the calendar.
    const over = (event.endDate ?? event.date).getTime() < now;
    (over ? past : upcoming).push(event);
  }
  // Past events read best newest first: the most recent session is the one
  // anybody is looking for.
  past.reverse();
  return { upcoming, past };
}

/**
 * One row, with its guest list, and no filter applied.
 *
 * The two single-event reads deliberately do NOT take an audience, unlike
 * `listEvents`. `/events/<slug>` has to tell "no such event" apart from "not
 * for you" to answer the second one usefully: a guest who opens the link on a
 * phone they have not signed in on is sent to sign in, the way the admin
 * middleware sends an admin, and everybody else gets the same 404 as a slug
 * that was never an event. A read that returned null for both could not make
 * that distinction, so the caller applies `canSeeEvent` itself.
 *
 * `always` is what separates the two readers. On the public path an event that
 * is listed and shows its location skips the guest query, because no rule looks
 * at the list. One that keeps its location back does need it: without the list
 * every guest reads as a stranger and never gets the address (0014). And `/events/<slug>` is the hot path for every ordinary club
 * event. The console reads by id and passes `always`, because it has to show
 * the guest list in the form even while the event is listed: a list is kept
 * when "invite only" is unticked (see `EventInput.guests`), and a form that
 * dropped the names it was not currently enforcing would lose them on the next
 * save.
 */
async function withGuests(
  db: D1Database,
  row: EventRow | null,
  always = false,
): Promise<EventRecord | null> {
  if (!row) return null;
  const open =
    asVisibility(row.visibility) === "listed" &&
    asLocationVisibility(row.location_visibility) === "listed";
  if (!always && open) return toEvent(row, []);
  const guests = await guestsFor(db, [row.id]);
  return toEvent(row, guests.get(row.id) ?? []);
}

export async function getEventBySlug(
  db: D1Database,
  slug: string,
): Promise<EventRecord | null> {
  if (!slug) return null;
  const row = await db
    .prepare(`SELECT ${COLUMNS} FROM events WHERE slug = ?`)
    .bind(slug)
    .first<EventRow>();
  return withGuests(db, row);
}

export async function getEvent(db: D1Database, id: string): Promise<EventRecord | null> {
  const row = await db
    .prepare(`SELECT ${COLUMNS} FROM events WHERE id = ?`)
    .bind(id)
    .first<EventRow>();
  return withGuests(db, row, true);
}

export type SaveEventResult =
  | { ok: true; event: EventRecord; created: boolean }
  | { ok: false; status: number; message: string };

/**
 * Works out the address an event should have, or refuses.
 *
 * The same three cases a profile address has, and the middle one matters for
 * the same reason: an address somebody already shared must not move because a
 * title was edited. The difference is that an event address is derived from
 * the date as well as the title, so two sessions with the same name on
 * different Saturdays do not collide in the first place and the numbering
 * below is a rare fallback rather than the normal path.
 */
async function claimSlug(
  db: D1Database,
  id: string | null,
  asked: string,
  existing: string,
  input: EventInput,
): Promise<{ ok: true; slug: string } | { ok: false; status: number; message: string }> {
  const taken = async (slug: string) => {
    const row = await db
      .prepare("SELECT id FROM events WHERE slug = ?")
      .bind(slug)
      .first<{ id: string }>();
    return row && row.id !== id;
  };

  if (asked) {
    if (asked === existing) return { ok: true, slug: asked };
    if (await taken(asked)) {
      return {
        ok: false,
        status: 409,
        message: `"${asked}" is already another event's address. Pick another one.`,
      };
    }
    return { ok: true, slug: asked };
  }

  if (existing) return { ok: true, slug: existing };

  const { date } = epochToZoned(input.startsAt);
  const base = eventSlug(date, input.title);
  for (let attempt = 1; attempt <= 50; attempt++) {
    const candidate = attempt === 1 ? base : `${base}-${attempt}`;
    if (!(await taken(candidate))) return { ok: true, slug: candidate };
  }
  return {
    ok: false,
    status: 409,
    message: "Could not work out a free address for that event. Give it one yourself.",
  };
}

/**
 * Writes an event, creating it when `id` is null.
 *
 * One function rather than a create and an update, because the only difference
 * between them is which row the write lands on and every rule either side of
 * that is identical. A create with an id that does not exist is a 404 rather
 * than a quiet insert, so a stale edit form cannot resurrect an event somebody
 * deleted.
 */
/**
 * Refuses a guest list naming somebody who is not a member.
 *
 * `cleanEvent` has already checked that every entry is shaped like a member id;
 * this is the part that needs the database. It matters more than it looks: an
 * id that matches no row is not a harmless no-op, it is a guest list that reads
 * as three people in the console and gates the event on two. The event would
 * open for the two and 404 for the third, who would be told to sign in and then
 * 404 anyway, and nothing anywhere would go red.
 */
async function unknownGuests(db: D1Database, guests: string[]): Promise<string[]> {
  if (guests.length === 0) return [];
  const placeholders = guests.map(() => "?").join(", ");
  const { results } = await db
    .prepare(`SELECT id FROM members WHERE id IN (${placeholders})`)
    .bind(...guests)
    .all<{ id: string }>();
  const known = new Set((results ?? []).map((row) => row.id));
  return guests.filter((guest) => !known.has(guest));
}

/**
 * Replaces an event's guest list with the one that was saved.
 *
 * Delete then insert, rather than working out a difference. The list is at most
 * `MAX_GUESTS` rows for one event, the form always submits the whole thing, and
 * a diff would be a second description of what the list is. `added_at` is
 * therefore the time of the save that last named that guest and not the moment
 * they were first invited, which nothing reads except the ordering in
 * `guestsFor`; it is not shown anywhere as a fact about a person.
 */
async function writeGuests(
  db: D1Database,
  eventId: string,
  guests: string[],
  now: number,
): Promise<void> {
  const statements = [db.prepare("DELETE FROM event_guests WHERE event_id = ?").bind(eventId)];
  for (const memberId of guests) {
    statements.push(
      db
        .prepare(
          "INSERT OR IGNORE INTO event_guests (event_id, member_id, added_at) VALUES (?, ?, ?)",
        )
        .bind(eventId, memberId, now),
    );
  }
  // One batch, so a guest list is never half written: D1 runs a batch as a
  // transaction, and the window between the delete and the inserts is exactly
  // the window in which an event would be invite-only with nobody on it.
  await db.batch(statements);
}

export async function saveEvent(
  db: D1Database,
  id: string | null,
  input: EventInput,
  now = Date.now(),
): Promise<SaveEventResult> {
  const existing = id ? await getEvent(db, id) : null;
  if (id && !existing) {
    return { ok: false, status: 404, message: "That event no longer exists." };
  }

  const unknown = await unknownGuests(db, input.guests);
  if (unknown.length > 0) {
    return {
      ok: false,
      status: 400,
      message:
        unknown.length === 1
          ? "One of those guests is not a member any more. Pick the guests again."
          : `${unknown.length} of those guests are not members any more. Pick the guests again.`,
    };
  }

  const claimed = await claimSlug(db, id, input.slug, existing?.slug ?? "", input);
  if (!claimed.ok) return { ok: false, status: claimed.status, message: claimed.message };

  const eventId = id ?? newClipId();

  try {
    if (existing) {
      await db
        .prepare(
          `UPDATE events SET
             slug = ?, title = ?, starts_at = ?, ends_at = ?, location = ?,
             address = ?, lat = ?, lng = ?, description = ?, body = ?,
             rsvp_url = ?, cancelled = ?, visibility = ?,
             location_visibility = ?, updated_at = ?
           WHERE id = ?`,
        )
        .bind(
          claimed.slug,
          input.title,
          input.startsAt,
          input.endsAt,
          input.location,
          input.address,
          input.lat,
          input.lng,
          input.description,
          input.body,
          input.rsvpUrl,
          input.cancelled ? 1 : 0,
          input.visibility,
          input.locationVisibility,
          now,
          eventId,
        )
        .run();
    } else {
      await db
        .prepare(
          `INSERT INTO events
             (id, slug, title, starts_at, ends_at, location, address, lat, lng,
              description, body, rsvp_url, cancelled, visibility,
              location_visibility, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(
          eventId,
          claimed.slug,
          input.title,
          input.startsAt,
          input.endsAt,
          input.location,
          input.address,
          input.lat,
          input.lng,
          input.description,
          input.body,
          input.rsvpUrl,
          input.cancelled ? 1 : 0,
          input.visibility,
          input.locationVisibility,
          now,
          now,
        )
        .run();
    }
  } catch (error) {
    // The UNIQUE on `slug` is the only constraint a cleaned event can still
    // trip, and it trips when two admins claim one address between the check
    // above and this write. The index rather than the check is what actually
    // keeps two events off one URL, so the collision is reported as the
    // ordinary refusal it is instead of a 500.
    const message = String((error as { message?: string })?.message ?? error);
    if (/UNIQUE|constraint/i.test(message)) {
      return {
        ok: false,
        status: 409,
        message: "That event address was taken a moment ago. Pick another one.",
      };
    }
    throw error;
  }

  // After the row, so a guest list is never written against an event that
  // failed to save, and inside the same call so there is no state in which an
  // event is invite-only with last week's guests on it.
  await writeGuests(db, eventId, input.guests, now);

  const saved = await getEvent(db, eventId);
  if (!saved) return { ok: false, status: 500, message: "The event did not save. Try again." };
  return { ok: true, event: saved, created: !existing };
}

/**
 * Removes an event. False means there was nothing there to remove.
 *
 * The guest list goes explicitly rather than by the `ON DELETE CASCADE` the
 * table declares. The constraint is right and D1 enforces it, but foreign keys
 * are off by default in plain SQLite, which is what `scripts/check-events.mjs`
 * runs against, so relying on the cascade would mean the rows are swept in
 * production and the check that proves it cannot see the difference. Doing it
 * here makes it true in both, and leaves the constraint as the backstop for a
 * row deleted by hand in the console.
 */
export async function deleteEvent(db: D1Database, id: string): Promise<boolean> {
  const result = await db.prepare("DELETE FROM events WHERE id = ?").bind(id).run();
  const deleted = (result.meta?.changes ?? 0) > 0;
  if (deleted) {
    await db.prepare("DELETE FROM event_guests WHERE event_id = ?").bind(id).run();
  }
  return deleted;
}

/** A member as the guest picker needs them: an id, and something to read. */
export interface MemberChoice {
  id: string;
  handle: string;
}

/**
 * Everybody who could be invited, by handle.
 *
 * Its own query rather than `listMembers` from the admin store, which carries
 * five correlated subqueries per member for the roster page's counts. None of
 * that is a guest list, and this runs on every render of the event form.
 *
 * Ordered by handle, not by sign-up date like the roster: this is a list
 * somebody reads to find three names in, and the only order that helps is the
 * one the names are in. `COLLATE NOCASE` so a lowercase handle does not sort
 * into a block of its own after the capitals.
 */
export async function listMemberChoices(db: D1Database): Promise<MemberChoice[]> {
  const { results } = await db
    .prepare("SELECT id, handle FROM members ORDER BY handle COLLATE NOCASE ASC")
    .all<MemberChoice>();
  return results ?? [];
}

/**
 * The guest list of one event, with handles, for the console.
 *
 * Handles are resolved at read time and never stored on the guest row (0013),
 * because Discord's display name changes and `upsertMember` overwrites ours
 * from it on every sign-in. A member who has deleted their account leaves an id
 * with no row; it is returned with an empty handle rather than dropped, so the
 * panel can show that the list has somebody on it who is no longer here instead
 * of quietly showing a shorter list than the event is gated on.
 */
export async function listEventGuests(
  db: D1Database,
  guests: string[],
): Promise<Array<{ memberId: string; handle: string }>> {
  if (guests.length === 0) return [];
  const placeholders = guests.map(() => "?").join(", ");
  const { results } = await db
    .prepare(`SELECT id, handle FROM members WHERE id IN (${placeholders})`)
    .bind(...guests)
    .all<{ id: string; handle: string }>();
  const handles = new Map((results ?? []).map((row) => [row.id, row.handle]));
  return guests.map((memberId) => ({ memberId, handle: handles.get(memberId) ?? "" }));
}
