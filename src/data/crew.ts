/**
 * Who started this.
 *
 * Deliberately not `pilot_profiles` (migration 0007). That table is a row a
 * member writes about themselves, it is members only, and it empties out when
 * somebody deletes their profile. These three cards are part of the public
 * About page and have to be there whether or not anybody has signed in and
 * filled a form in, so they are a checked in constant.
 *
 * Every field except `name` is optional, and the card renders whatever it has.
 * That is not laziness: the bios and the photos are still an open item on the
 * revamp brief, and a card that quietly omits a paragraph it does not have yet
 * reads better than one holding a sentence somebody invented about a real
 * person. Fill these in and the cards fill in with them.
 */

export interface CrewMember {
  name: string;
  /**
   * What they do on a run. Not a job title: a run has a pilot in goggles, a
   * spotter whose eyes never leave the aircraft, and somebody minding the
   * public and the batteries, and which of those you are is the useful thing
   * to know about somebody in a crew.
   *
   * TODO (open item): awaiting Nicholas.
   */
  role?: string;
  /**
   * Two or three sentences.
   *
   * This is the public bio and it is not the same text as the one on their
   * pilot profile, which they write themselves and may change whenever they
   * like. Both exist on purpose: a founder card that read its paragraph out of
   * `pilot_profiles` would be blank on About for anybody who has not signed
   * in, and About is the page a stranger reads first. Do not delete one as a
   * duplicate of the other.
   *
   * Written from what the person has already published about themselves, and
   * from nothing else. Nicholas's is condensed out of the About copy on
   * secretfader.com; if a line here cannot be pointed at a source the person
   * wrote, it does not go in. An omitted bio is a blank space, and an invented
   * one is a sentence a real person now has to answer for.
   *
   * Two things to get right here, and they pull against each other.
   *
   * secretfader.com is a cinematic drone studio's site, so its own meta
   * description leads with "building custom cinematic drones", and a bio
   * condensed straight from it quietly files Nicholas as a cinematic pilot.
   * He builds and flies the whole range. Do not let a portfolio site's
   * positioning narrow a person on this page.
   *
   * But correcting that is not licence to sell him either. A draft read "his
   * freestyle is recognized around the world", which is true and was still
   * wrong: he said it as a fact in conversation and the card repeated it as a
   * boast. The range is the fact worth stating, and it carries the same point
   * without the brag. State what somebody does; let the reader decide how
   * impressed to be.
   */
  bio?: string;
  /**
   * Path under `public/crew/`. Left unset until the photos land, and the card
   * draws initials in a circle instead, so a missing file is a plain looking
   * card rather than a broken image icon.
   *
   * ONE PHOTO PER PILOT, AND IT IS THE ONE ON THEIR PROFILE.
   *
   * There is no second portrait of anybody. The file here is a copy of what
   * they uploaded to their pilot profile, exported from R2 and scaled to the
   * 320 square the card draws at 80:
   *
   *     npx wrangler r2 object get propculture-clips/pilots/<member id>/photo \
   *       --remote --file=/tmp/photo.jpg
   *     sips -s format jpeg -s formatOptions 80 -Z 320 /tmp/photo.jpg \
   *       --out public/crew/<name>.jpg
   *
   * It is a copy and not the live URL because `/pilots/photo/<id>` requires a
   * session: a member's face sits behind the same gate as the rest of the
   * directory, and `/about` is a public page. So the two cannot be the same
   * request, and the choice is between a copy that somebody re-exports when it
   * changes or a public route to an image that is deliberately not public.
   *
   * If a founder changes their profile photo this file goes stale and nothing
   * will say so. Re-run the two commands above.
   */
  photo?: string;
  /** Somewhere of their own, if they have one. */
  url?: string;
  /**
   * Their pilot profile address, if they have written one.
   *
   * The slug out of `pilot_profiles.slug` and not the row itself. This file
   * stays a checked in constant for the reason at the top (About is public and
   * prerendered, and a card has to render for somebody who has never signed
   * in), so the one thing copied out of the database is the address, which is
   * the thing a member is promised will not move once they have it.
   *
   * The card and the About prose both link here when it is set, because that
   * page is where a founder's own writing, their photo and what they fly
   * actually live. Note what the link costs: a pilot page is members only, so
   * a signed-out visitor who follows it lands on the sign-in explanation
   * rather than on a bio. That is the trade, and it is why `url` is still
   * drawn on the card underneath the bio instead of being replaced by this.
   */
  slug?: string;
}

/**
 * In the order the About copy names them, which is the order they should
 * appear in. Nothing sorts this list.
 *
 * Dani Haas and Matt Young both came off on 2026-11-15. Dani went back on
 * 2026-11-16, after Nicholas because the copy above names him and nothing
 * sorts this list, and went back as a name and nothing else. That is the
 * whole of what this file may say about Dani today: no bio has been supplied,
 * there is no photo in `public/crew/`, and there is no pilot profile written
 * yet, so there is no address to hang the name on either. The card draws
 * initials and a name, which is a finished card and not a waiting one. Matt
 * is still off and goes back the same way, by adding a name.
 *
 * Dani's pronouns are they/them. Worth writing down in the file that holds
 * the names, because a card drawn from this list says nothing either way and
 * the next person to describe somebody here will be reaching for a pronoun.
 *
 * Everything that reads this list (the cards, the grid, the schema.org
 * `founder` array) follows an entry on its own. Do not reconstruct anybody
 * from memory, and do not give an entry a bio, a photo path or a credential
 * they have not supplied. A blank space is somebody who has not told us yet;
 * an invented sentence is one a real person has to answer for.
 *
 * There is deliberately nowhere here to put a certificate. Two of these cards
 * used to carry "FAA Part 107" and the About copy named which two, which is
 * more than the question deserves: the club states it once, collectively, as
 * "founded by FAA Part 107 pilots", and that is the whole of it. Per person
 * credentials turn a crew into a staff listing and invite the next card to
 * answer back with one. If a credential ever has to appear, it goes in the
 * prose as a fact about the club, not in this file as a property of a person.
 */
export const crew: CrewMember[] = [
  {
    name: "Nicholas Young",
    url: "https://secretfader.com",
    slug: "nicholas",
    photo: "/crew/nicholas-young.jpg",
    bio: "A Colorado-based engineer and artist. He builds and flies everything from tiny whoops to cinelifters, writes open source software, and teaches STEM through FPV and aviation. On amateur radio he volunteers as a storm spotter, feeding reports to the networks that keep communities ahead of severe weather.",
  },
  {
    // A name on its own, and every other field left off rather than filled in
    // with something nobody said. `slug: "dani"` is the one line that turns
    // this name into a link, and it waits for a profile to exist at that
    // address: `/pilots/dani` answers 404 to a signed-in member until they
    // write one, and a founder's name that leads to a 404 is worse than a
    // founder's name that leads nowhere at all.
    name: "Dani Haas",
  },
];

/**
 * Where a founder's name links to.
 *
 * Their pilot profile when they have one, since that is their own writing kept
 * current by them, and their own site otherwise. One function so the prose
 * link and the name tape on the card cannot end up pointing at two different
 * places, which is exactly what they did before: the sentence sent you to
 * secretfader.com and so did the card, and neither sent you to the profile the
 * club actually keeps.
 *
 * Null when a member has neither, which the page renders as plain text rather
 * than as a link to nowhere.
 */
export function crewHref(member: CrewMember): string | null {
  if (member.slug) return `/pilots/${member.slug}`;
  return member.url ?? null;
}

/**
 * True when the card should also draw their own site under the bio.
 *
 * Only when the name tape has been taken by their profile. Otherwise the tape
 * is already that link and the card would say it twice.
 */
export function showsSite(member: CrewMember): boolean {
  return !!member.slug && !!member.url;
}

/**
 * The initials drawn in place of a missing photo.
 *
 * First letter of the first word and of the last, which is right for every
 * name in the list and degrades to a single letter for a mononym rather than
 * throwing.
 */
export function initials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return "?";
  const first = words[0]!.charAt(0);
  const last = words.length > 1 ? words[words.length - 1]!.charAt(0) : "";
  return (first + last).toUpperCase();
}
