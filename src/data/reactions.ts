/**
 * What people say when they stop to talk.
 *
 * Downtown flying draws a crowd. Somebody walking home sees a quad thread a
 * gap they walk past every day, comes over to ask what it is, and ends up
 * looking through a spare set of goggles. Those conversations are the most
 * persuasive thing the club has, and they were nowhere on the site.
 *
 * Two rules, both of them about not making anything up.
 *
 * These are real things real people said. Not a composite, not a tidied up
 * version, not something written to sound like a stranger on Larimer. If
 * nobody wrote it down at the time, it does not go here.
 *
 * And `who` describes somebody without naming them. A person who chatted to a
 * pilot on a Friday night consented to a conversation, not to being on a
 * website, so they get "a bartender closing up on Larimer" rather than a name.
 * Add `name` only for somebody who asked to be credited.
 *
 * The section on the front page renders only when this array has something in
 * it, the same way "Recent Flights" does, so an empty list is a missing
 * section rather than a heading over a gap.
 */

export interface Reaction {
  /** Their words. */
  quote: string;
  /** Who they were, not their name, unless `name` is set. */
  who: string;
  /** Only when they asked to be credited. */
  name?: string;
  /** Roughly where, when it helps make sense of the quote. */
  where?: string;
}

/**
 * TODO (open item on the revamp brief): this is empty on purpose and the
 * section is hidden while it is. The quotes have to come off a phone or out of
 * somebody's memory of an actual run; writing three plausible ones here would
 * be inventing testimonials, which is the one thing this file must not do.
 */
export const reactions: Reaction[] = [];
