/**
 * Who may see an event.
 *
 * One file, no database and nothing from `cloudflare:workers`, for the same
 * reason `event.ts` is shaped that way: `scripts/check-events.mjs` runs the
 * real rule with no server, and there is nowhere else for a second version of
 * it to grow. Six surfaces render the calendar (`/events`, `/events/<slug>`,
 * `/events.ics`, the front page, `/join`, and the admin panel) and the rule
 * they share is the whole feature, so it is not spelled out in any of them.
 *
 * The visibility column arrives in `migrations/0013_event_guests.sql`, which
 * carries the argument for a guest list rather than a "members only" level.
 */

/** What an event's `visibility` column may say. */
export type Visibility = "listed" | "invite";

export const VISIBILITIES: Visibility[] = ["listed", "invite"];

/**
 * What an event's `location_visibility` column may say (0014).
 *
 * A separate axis from `Visibility`, because they are separate questions:
 * whether the event exists as far as you are concerned, and whether you get to
 * know where it is. A screening the club should hear about, at an address only
 * the people coming should have, needs 'listed' on the first and 'guests' on
 * the second.
 */
export type LocationVisibility = "listed" | "guests";

export const LOCATION_VISIBILITIES: LocationVisibility[] = ["listed", "guests"];

/**
 * A stored value, as a rule this file understands.
 *
 * Anything unrecognised reads as 'invite', not as 'listed'. This is the one
 * deliberately paranoid line in the file: the column is free text (0013), so a
 * row written by hand in the D1 console can hold anything, and of the two ways
 * to be wrong about a value nobody meant to write, hiding an event is
 * recoverable and publishing somebody's home address is not. The same argument
 * `cancelled` makes in `store.ts` runs the other way here, because what is at
 * stake is not a wasted drive.
 */
export function asVisibility(value: unknown): Visibility {
  return value === "listed" ? "listed" : "invite";
}

/** The same paranoid default, for the same reason: an odd value hides. */
export function asLocationVisibility(value: unknown): LocationVisibility {
  return value === "listed" ? "listed" : "guests";
}

/**
 * Who is asking.
 *
 * Three cases rather than a `memberId: string | null`, because "an admin" is
 * not "a member who happens to be on the list" and the panel has to see every
 * event to be able to edit one. Every surface states its own case at the call
 * site, so a page cannot forget to decide; `load.ts` has the one function that
 * works it out from a request.
 */
export type Audience =
  | { kind: "public" }
  | { kind: "member"; memberId: string }
  | { kind: "admin" };

export const PUBLIC: Audience = { kind: "public" };

/** The fields of an event this rule reads. Anything with these two fits. */
export interface Gated {
  visibility: Visibility;
  /** Member ids. Empty for a listed event, and empty is not special. */
  guests: string[];
  /** 'listed' or 'guests' (0014). Optional so older callers still type check. */
  locationVisibility?: LocationVisibility;
}

/**
 * Is this audience on the guest list.
 *
 * Pulled out because two different questions now ask it: whether an invite
 * event is visible at all, and whether a listed event's location is. An admin
 * is always yes, because the console has to be able to edit both.
 */
function isGuest(event: Gated, audience: Audience): boolean {
  if (audience.kind === "admin") return true;
  if (audience.kind === "public") return false;
  return event.guests.includes(audience.memberId);
}

/**
 * The rule.
 *
 * An invite event with an empty guest list is visible to nobody but an admin.
 * That is correct and it is the useful default for a half-made event: the panel
 * warns about it rather than the store refusing it, because an event is
 * normally created before anybody has decided who is coming, and refusing it
 * would mean writing the guest list first in a form that does not exist yet.
 */
export function canSeeEvent(event: Gated, audience: Audience): boolean {
  if (event.visibility === "listed") return true;
  return isGuest(event, audience);
}

/**
 * Who may see where it is (0014).
 *
 * Note what this does NOT do: it does not check `canSeeEvent` first. The two
 * are independent on purpose, and the combination that matters is a listed
 * event with a withheld location, where the answer to "can you see this" is
 * yes and the answer to "can you see where" is no. Calling this on an event the
 * audience cannot see at all is harmless, because the caller has already
 * refused them the page by then.
 *
 * An invite event whose `location_visibility` is 'listed' is the ordinary case
 * and reads true: everybody who can see that event is a guest already.
 */
export function canSeeLocation(event: Gated, audience: Audience): boolean {
  if ((event.locationVisibility ?? "listed") === "listed") return true;
  return isGuest(event, audience);
}

/**
 * Whether an event belongs in a feed or a summary that has no reader.
 *
 * `/events.ics` is fetched by a calendar app with no cookie, the front page and
 * `/join` cache nothing per visitor and advertise the next session to a
 * stranger. None of the three can ask who is reading, so none of them may
 * carry an invite event, including for its own guests. 0013 says why that is
 * the trade and what it costs.
 *
 * A separate function from `canSeeEvent(event, PUBLIC)`, which it equals today,
 * because the two are different questions and will stop being the same answer
 * the moment there is a per-member feed. A call site that means "this has no
 * reader" should not read as one that means "this reader is a stranger".
 */
export function isPublishable(event: Gated): boolean {
  return event.visibility === "listed";
}

/**
 * The shape of the location fields, for the redactor below.
 *
 * Structural rather than importing `EventRecord`, so this file still has no
 * dependency on the store and `scripts/check-events.mjs` can drive it with a
 * literal.
 */
export interface Located {
  location: string;
  address?: string;
  coordinates?: { lat: number; lng: number };
  /**
   * True on a record whose location has been taken out.
   *
   * The pages need to tell "no address was ever entered" apart from "there is
   * one and it is not yours", because the first renders as nothing and the
   * second has to say so. Without this flag a blanked record is
   * indistinguishable from an event somebody left the address off.
   */
  locationRedacted?: boolean;
}

/**
 * An event with its location taken out.
 *
 * This is the function that makes the feature hold. The alternative was for
 * every surface to check `canSeeLocation` before printing an address, and there
 * are six of them: /events, the event page, the feed, the front page, /join and
 * the Google Calendar link, plus the structured data. Six places to remember is
 * one place to forget, and the way that forgetting shows up is a home address
 * in a public .ics file.
 *
 * So the store redacts before it returns, and the pages are handed a record
 * that does not contain a location at all. A page cannot leak what it was never
 * given. The coordinates go with the address rather than being kept for the
 * map, because a pin is a more precise answer to "where do you live" than the
 * street line is, and the forecast goes because it is derived from them.
 */
export function redactLocation<T extends Located>(event: T): T {
  return {
    ...event,
    location: "",
    address: undefined,
    coordinates: undefined,
    locationRedacted: true,
  };
}

/**
 * An event as this audience may have it.
 *
 * The one call a surface needs. `listEvents` applies it to every row it
 * returns, and the event page applies it to the row it looked up by slug.
 */
export function forAudience<T extends Gated & Located>(event: T, audience: Audience): T {
  return canSeeLocation(event, audience) ? event : redactLocation(event);
}
