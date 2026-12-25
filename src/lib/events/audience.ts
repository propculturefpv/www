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
  if (audience.kind === "admin") return true;
  if (audience.kind === "public") return false;
  return event.guests.includes(audience.memberId);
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
