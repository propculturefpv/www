import { isClipId } from "../clips/id.ts";
import { slugify } from "../slugify.ts";
import { cleanLine, cleanProse, cleanUrl } from "../text.ts";
import {
  asLocationVisibility,
  asVisibility,
  type LocationVisibility,
  type Visibility,
} from "./audience.ts";
import { TIME_ZONE } from "./format.ts";

/**
 * What an event may be, and how a local time becomes an instant.
 *
 * No database in this file and nothing from `cloudflare:workers`, so
 * `scripts/check-events.mjs` runs the real rules with no server, and so the
 * store cannot become a second place where any of this is decided.
 *
 *
 * THE OFFSET, WHICH IS THE WHOLE REASON THIS IS WORTH A FILE
 *
 * When events were files, the frontmatter carried the offset by hand:
 *
 *     date: 2026-12-05T10:00:00-07:00
 *
 * Denver is -07:00 in winter and -06:00 in summer. Writing the wrong one did
 * not fail the build and did not look wrong in review; it moved the event by
 * an hour on everybody's phone, and the only way anybody found out was turning
 * up at the wrong time. Every file in the repo had to be written by somebody
 * who remembered which half of the year it was.
 *
 * The form takes a date and a local time and nothing else, and `zonedToEpoch`
 * below works the offset out from the date. There is no field for it, so there
 * is nothing to get wrong.
 */

/** Long enough for a real event name, short enough for a calendar row. */
export const MAX_TITLE = 80;
/** "Columbine High School, South Parking Lot". */
export const MAX_LOCATION = 120;
/** A postal address with a suite number on it. */
export const MAX_ADDRESS = 160;
/**
 * The description.
 *
 * One or two sentences, and the tightest cap here on purpose: this string is
 * the calendar row, the meta description, and the DESCRIPTION line in the .ics
 * feed, which is read in a notification on a phone.
 */
export const MAX_DESCRIPTION = 300;
/** The prose under it. About two screens, which is a long event page already. */
export const MAX_BODY = 8000;
/** A link. Matches the profile ceiling for the same reason. */
export const MAX_EVENT_URL = 200;
/** `YYYY-MM-DD-` is 11 characters of the slug before the title gets any. */
export const MAX_SLUG_TITLE = 60;
/**
 * How many people can be on one guest list.
 *
 * Not a storage limit; it is a sanity limit on a field the form builds from
 * checkboxes. A guest list the size of the club is a listed event that somebody
 * has made harder to find, and the one thing an invite event is for is being
 * smaller than the club.
 */
export const MAX_GUESTS = 60;

/** Addresses the events section needs for itself. */
export const RESERVED_EVENT_SLUGS = ["index", "new", "all", "past", "upcoming"];

/**
 * How many milliseconds `America/Denver` is ahead of UTC at a given instant.
 *
 * Works by asking `Intl` what the wall clock reads there at that instant,
 * reading that back as if it were UTC, and taking the difference. This is the
 * standard way to do it without a timezone database of our own, and it is
 * correct across a DST change because the question is asked about an instant
 * rather than about a date.
 */
function offsetAt(instant: number): number {
  const parts = ZONE.formatToParts(new Date(instant));
  const value = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0);
  const asIfUtc = Date.UTC(
    value("year"),
    value("month") - 1,
    value("day"),
    // Some locales render midnight as hour 24 under hour12: false.
    value("hour") % 24,
    value("minute"),
    value("second"),
  );
  return asIfUtc - instant;
}

const ZONE = new Intl.DateTimeFormat("en-US", {
  timeZone: TIME_ZONE,
  hour12: false,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
});

const DATE_SHAPE = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIME_SHAPE = /^(\d{1,2}):(\d{2})$/;

/**
 * True when a date and a time are both well formed but name an instant that
 * does not exist in Denver.
 *
 * This is one morning a year, the hour the clocks go forward, and it exists so
 * the panel can say what is actually wrong. "An event needs a date and a start
 * time" is the right message for an empty field and a useless one for somebody
 * who filled both in correctly and got refused anyway.
 */
export function isSkippedTime(date: unknown, time: unknown): boolean {
  if (typeof date !== "string" || typeof time !== "string") return false;
  if (!DATE_SHAPE.test(date.trim()) || !TIME_SHAPE.test(time.trim())) return false;
  return zonedToEpoch(date, time) === null;
}

/**
 * A date and a wall-clock time in Denver, as an instant.
 *
 * Two passes, and the second one is not optional. The offset has to be looked
 * up at an instant, but the instant is what we are trying to work out, so the
 * first pass guesses with the offset at the naive time and the second
 * re-reads it at the guess. On an ordinary day both agree and the second pass
 * changes nothing. On the two days a year the clocks move, the first guess can
 * land on the wrong side of the change, and the second pass is what fixes it.
 *
 * Returns null for a shape it does not understand or a date that does not
 * exist. February 30th is caught by formatting the result back and checking it
 * is the day that was asked for, because `Date.UTC` silently rolls it over to
 * March 2nd rather than refusing.
 */
export function zonedToEpoch(date: unknown, time: unknown): number | null {
  if (typeof date !== "string" || typeof time !== "string") return null;
  const d = DATE_SHAPE.exec(date.trim());
  const t = TIME_SHAPE.exec(time.trim());
  if (!d || !t) return null;

  const [year, month, day] = [Number(d[1]), Number(d[2]), Number(d[3])];
  const [hour, minute] = [Number(t[1]), Number(t[2])];
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  if (hour > 23 || minute > 59) return null;

  const naive = Date.UTC(year, month - 1, day, hour, minute);
  const guess = naive - offsetAt(naive);
  const instant = naive - offsetAt(guess);

  // The round trip, which catches two different things.
  //
  // A date that does not exist comes back as a different day, because
  // `Date.UTC` rolls February 30th over to March 2nd rather than refusing it.
  //
  // A TIME that does not exist comes back as a different hour. On the morning
  // the clocks go forward, Denver has no 02:30: it goes from 01:59 to 03:00.
  // Accepting it and quietly storing 03:30 would be the same class of mistake
  // the hand-written offset was, a time silently an hour away from the one
  // somebody typed, so it is refused and the panel says so. Note that the
  // ambiguous hour in autumn, which happens twice, is NOT refused: both
  // answers are real instants and either reads back as the time asked for.
  const back = epochToZoned(instant);
  const wanted = `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
  if (back.date !== `${d[1]}-${d[2]}-${d[3]}` || back.time !== wanted) return null;

  return instant;
}

/**
 * An instant as the date and time it reads in Denver, for filling a form in.
 *
 * The exact inverse of the above, so an event loaded into the edit form shows
 * the time it was entered as rather than a UTC time somebody then has to do
 * arithmetic on.
 */
export function epochToZoned(instant: number): { date: string; time: string } {
  const parts = ZONE.formatToParts(new Date(instant));
  const value = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  const hour = String(Number(value("hour")) % 24).padStart(2, "0");
  return {
    date: `${value("year")}-${value("month")}-${value("day")}`,
    time: `${hour}:${value("minute")}`,
  };
}

/**
 * The address of an event page: the day it happens, then its name.
 *
 * `2026-12-05-saturday-morning-fly-in`, which is exactly the filename
 * convention the markdown used, so the seven events that moved into the
 * database in 0009 kept the URLs they already had. The date goes first because
 * the club runs the same handful of event names over and over and the date is
 * the only part that tells two of them apart.
 */
export function eventSlug(date: string, title: string): string {
  const name = slugify(title, MAX_SLUG_TITLE);
  const d = DATE_SHAPE.exec((date ?? "").trim());
  const day = d ? `${d[1]}-${d[2]}-${d[3]}` : "";
  if (!day) return name;
  return name ? `${day}-${name}` : day;
}

/** The shape a stored slug must have: the same one a profile address has. */
const SLUG_SHAPE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export function cleanEventSlug(
  value: unknown,
): { ok: true; slug: string } | { ok: false; message: string } {
  if (value === null || value === undefined) return { ok: true, slug: "" };
  if (typeof value !== "string") return { ok: false, message: "That address is not text." };
  const slug = value.trim().toLowerCase();
  if (!slug) return { ok: true, slug: "" };
  if (slug.length < 3 || slug.length > 80) {
    return { ok: false, message: "An event address needs between 3 and 80 characters." };
  }
  if (!SLUG_SHAPE.test(slug)) {
    return {
      ok: false,
      message:
        "An event address can use lowercase letters, numbers and hyphens, with no hyphen at either end.",
    };
  }
  if (RESERVED_EVENT_SLUGS.includes(slug)) {
    return { ok: false, message: `"${slug}" is kept for the site. Pick another one.` };
  }
  return { ok: true, slug };
}

/** Coordinates, both or neither. */
function cleanCoordinates(
  lat: unknown,
  lng: unknown,
): { ok: true; lat: number | null; lng: number | null } | { ok: false; message: string } {
  const empty = (v: unknown) => v === null || v === undefined || v === "";
  if (empty(lat) && empty(lng)) return { ok: true, lat: null, lng: null };

  // Half a pair is always a mistake rather than a choice: one number alone
  // cannot put a pin anywhere, and storing it would make the map render at the
  // equator rather than not render at all.
  if (empty(lat) || empty(lng)) {
    return {
      ok: false,
      message: "Coordinates need both a latitude and a longitude. Leave both empty for no map.",
    };
  }

  const latitude = Number(lat);
  const longitude = Number(lng);
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) {
    return { ok: false, message: "Coordinates have to be numbers, like 39.6042 and -105.0755." };
  }
  if (latitude < -90 || latitude > 90) {
    return { ok: false, message: "A latitude is between -90 and 90." };
  }
  if (longitude < -180 || longitude > 180) {
    return { ok: false, message: "A longitude is between -180 and 180." };
  }
  return { ok: true, lat: latitude, lng: longitude };
}

/** An event, cleaned, ready for the store and for nothing else. */
export interface EventInput {
  slug: string;
  title: string;
  startsAt: number;
  endsAt: number | null;
  location: string;
  address: string;
  lat: number | null;
  lng: number | null;
  description: string;
  body: string;
  rsvpUrl: string;
  cancelled: boolean;
  /** 'listed' or 'invite'. See `audience.ts` and 0013. */
  visibility: Visibility;
  /** 'listed' or 'guests'. The second, independent axis (0014). */
  locationVisibility: LocationVisibility;
  /**
   * Member ids, deduplicated, in the order given.
   *
   * Kept whatever the visibility says, rather than cleared when an event is
   * listed. The list is data and `visibility` is the rule that consults it, so
   * an admin who takes "invite only" off to check how a page reads, and puts it
   * back, still has the guest list they typed. On a listed event it grants
   * nothing: `canSeeEvent` has already said yes to everybody before it looks.
   */
  guests: string[];
}

export type CleanEventResult =
  | { ok: true; event: EventInput }
  | { ok: false; status: number; message: string };

/**
 * A checkbox, from whatever the wire made of it.
 *
 * The form sends a real boolean, but this is the only field on an event that a
 * browser can submit as the string "on", and a flag that reads a bare
 * `Boolean(value)` would treat the string "false" as true. So the true values
 * are named and everything else is false, which also means a missing field is
 * an event that is going ahead rather than an error.
 */
function cleanFlag(value: unknown): boolean {
  if (typeof value === "boolean") return value;
  if (typeof value === "number") return value === 1;
  if (typeof value === "string") {
    const v = value.trim().toLowerCase();
    return v === "true" || v === "on" || v === "1" || v === "yes";
  }
  return false;
}

/**
 * A guest list, from whatever the form sent.
 *
 * Member ids and nothing else. The panel resolves a handle to an id before it
 * gets here, because a handle is neither unique nor stable: `upsertMember`
 * overwrites it from Discord on every sign-in, so a list keyed on one would
 * quietly change who is invited when somebody renamed themselves.
 *
 * Shape is checked but existence is not. Whether a member id names a real row
 * is a question for the store, which has the database; `isClipId` here only
 * refuses something that is not an id at all, so a typo cannot become a guest
 * list entry that matches nobody and looks like it matches somebody.
 */
function cleanGuests(
  value: unknown,
): { ok: true; guests: string[] } | { ok: false; message: string } {
  if (value === null || value === undefined) return { ok: true, guests: [] };
  if (!Array.isArray(value)) {
    return { ok: false, message: "A guest list has to be a list of members." };
  }

  const guests: string[] = [];
  for (const entry of value) {
    if (!isClipId(entry)) {
      return {
        ok: false,
        message: "That guest list has something in it that is not a member. Pick the guests again.",
      };
    }
    // Deduplicated rather than refused: inviting somebody twice is inviting
    // them, and the primary key in 0013 says the same thing about the row.
    if (!guests.includes(entry)) guests.push(entry);
  }

  if (guests.length > MAX_GUESTS) {
    return {
      ok: false,
      message: `A guest list holds up to ${MAX_GUESTS} people. More than that is an event for the club, so list it instead.`,
    };
  }

  return { ok: true, guests };
}

/** A day, for rolling an end time past midnight. */
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Cleans a whole event, or explains why it will not save.
 *
 * Four fields are required and the rest are not: an event with no title, no
 * date, no place and no description is not an event, and everything else is
 * detail that can be filled in later. Coordinates in particular are optional
 * rather than required, because an event with no map still renders and
 * refusing one would mean a session nobody can see rather than a session with
 * no pin. The panel flags it instead.
 */
export function cleanEvent(input: unknown): CleanEventResult {
  if (!input || typeof input !== "object") {
    return { ok: false, status: 400, message: "Send a JSON body with the event in it." };
  }
  const body = input as Record<string, unknown>;

  const title = cleanLine(body.title, MAX_TITLE);
  if (!title) return { ok: false, status: 400, message: "An event needs a title." };

  const startsAt = zonedToEpoch(body.date, body.startTime);
  if (startsAt === null) {
    return {
      ok: false,
      status: 400,
      message: isSkippedTime(body.date, body.startTime)
        ? "There is no such time that day: the clocks go forward and Denver skips that hour. Pick a time before 2am or after 3am."
        : "An event needs a date and a start time, like 2026-12-05 and 10:00.",
    };
  }

  let endsAt: number | null = null;
  const endTime = typeof body.endTime === "string" ? body.endTime.trim() : "";
  if (endTime) {
    const sameDay = zonedToEpoch(body.date, endTime);
    if (sameDay === null) {
      return { ok: false, status: 400, message: "That end time is not a time, like 13:00." };
    }
    // An end before the start is a session that runs past midnight, which the
    // club does have, rather than a mistake: a night flight that starts at
    // 22:00 and ends at 01:00 means the next day. There is no end-date field
    // because this covers every case anybody has actually asked for, and a
    // second date field is one more thing to get wrong.
    endsAt = sameDay <= startsAt ? sameDay + DAY_MS : sameDay;
  }

  const location = cleanLine(body.location, MAX_LOCATION);
  if (!location) {
    return { ok: false, status: 400, message: "An event needs somewhere to be." };
  }

  const description = cleanLine(body.description, MAX_DESCRIPTION);
  if (!description) {
    return {
      ok: false,
      status: 400,
      message: "An event needs a description. It is what the calendar entry says.",
    };
  }

  const coordinates = cleanCoordinates(body.lat, body.lng);
  if (!coordinates.ok) return { ok: false, status: 400, message: coordinates.message };

  const rsvp = cleanUrl(body.rsvpUrl, "RSVP link", MAX_EVENT_URL);
  if (!rsvp.ok) return { ok: false, status: 400, message: rsvp.message };

  const slug = cleanEventSlug(body.slug);
  if (!slug.ok) return { ok: false, status: 400, message: slug.message };

  const guests = cleanGuests(body.guests);
  if (!guests.ok) return { ok: false, status: 400, message: guests.message };

  return {
    ok: true,
    event: {
      // Empty means "work one out", which the store does from the date and the
      // title. An event that already has an address keeps it, the same way a
      // profile does, because an event URL is the one on this site most likely
      // to have been pasted into a group chat already.
      slug: slug.slug,
      title,
      startsAt,
      endsAt,
      location,
      address: cleanLine(body.address, MAX_ADDRESS),
      lat: coordinates.lat,
      lng: coordinates.lng,
      description,
      body: cleanProse(body.body, MAX_BODY),
      rsvpUrl: rsvp.url,
      // Nothing about a cancellation is validated, because there is nothing to
      // get wrong: it is a yes or no, and either answer is a legitimate state
      // for an event to be in. It is deliberately NOT a reason to skip the
      // checks above. A cancelled event still needs a title, a date, a place
      // and a description, because its page still has to be readable by
      // somebody who shows up to the car park wondering where everybody is.
      cancelled: cleanFlag(body.cancelled),
      /**
       * Nothing is validated here either, and the default is the safe one.
       *
       * `asVisibility` reads anything it does not recognise as 'invite', so a
       * client that sends a typo, or a field this version has never heard of,
       * ends up with an event nobody outside its guest list can see. A missing
       * field is the exception and is deliberately 'listed': the form always
       * sends this, and every caller that does not is asking for the ordinary
       * club event the calendar held before 0013.
       */
      visibility: body.visibility === undefined ? "listed" : asVisibility(body.visibility),
      /**
       * The same rule as `visibility` above, one axis over: a missing field is
       * the ordinary public event the calendar held before 0014, and anything
       * present but unrecognised withholds the location rather than publishing
       * it.
       */
      locationVisibility:
        body.locationVisibility === undefined
          ? "listed"
          : asLocationVisibility(body.locationVisibility),
      guests: guests.guests,
    },
  };
}
