/**
 * Find The Signal: the beacon list, and the one place it is written down.
 *
 * The fiction is the oldest job in FPV. A quad goes down somewhere you cannot
 * see it, the video is gone, and the only thing left is a buzzer and a
 * bearing. You walk it down. The club does this on most runs, it is the reason
 * every build on this site has a beeper on it, and it is a far better hidden
 * thing for this website to carry than a Konami code, which belongs to
 * somebody else's hobby.
 *
 * So: five beacons, hidden around the site, each found by doing something a
 * pilot would already think to try. Find one and a readout appears in the
 * corner counting what you have. Find all five and `/signal` opens, which is
 * the only page here with nothing linking to it.
 *
 * Three rules this file exists to hold.
 *
 * **The order is the phrase.** Each beacon carries one word, and the five
 * words in list order make the binding phrase `/signal` hands over.
 * Reordering this array rewrites the prize, so the order is data and not
 * taste. `scripts/check-signal.mjs` asserts the assembled phrase.
 *
 * **The phrase is invented and must stay invented.** An ELRS binding phrase
 * hashes to the `expresslrs_uid` a radio and a receiver share, which is why
 * `src/lib/hangar/redact.ts` strips that line out of every dump before it is
 * stored. A real phrase belonging to a real pilot must never be pasted in
 * here. This one is a sentence about the club that happens to be usable on a
 * radio, and it is published on purpose.
 *
 * **`where` is a riddle and never an instruction.** It is shown on `/signal`
 * for a beacon still missing, so it has to say enough to be solvable and not
 * so much that the finding is done for you. An egg that explains itself is a
 * feature wearing a funny hat.
 */

export interface Beacon {
  /** Stored in localStorage, so it is a wire format: never rename one. */
  id: string;
  /** What the readout and the board call it. */
  name: string;
  /** The riddle shown on `/signal` while this one is still missing. */
  where: string;
  /** The OSD line the toast prints the moment it lands. */
  heard: string;
  /** This beacon's word of the phrase. List order is word order. */
  word: string;
}

export const BEACONS: Beacon[] = [
  {
    id: "scan",
    name: "Carrier",
    where:
      "Every page on this site ends with the band it flies on. Press it the way you press the button on a VTX, and keep pressing. Eight channels on the raceband, and one of them is not empty.",
    heard: "CARRIER FOUND  R7  5880 MHZ",
    word: "we",
  },
  {
    id: "foxhunt",
    name: "Fox hunt",
    where:
      "The glossary asks whether you have heard a term that is not on it. One is missing on purpose. Search for what the club does on foot when a quad is down in tall grass and the buzzer is still going.",
    heard: "BEACON HEARD  GLOSSARY",
    word: "all",
  },
  {
    id: "static",
    name: "Lost video",
    where:
      "The patch at the bottom of the page is a transmitter too. Tap it until the picture goes.",
    heard: "VIDEO LOST  BEACON HEARD",
    word: "fly",
  },
  {
    id: "range",
    name: "Out of range",
    where:
      "Ask this site for a page it does not have. Everybody flies past the edge eventually.",
    heard: "OUT OF RANGE  BEACON HEARD",
    word: "better",
  },
  {
    id: "log",
    name: "The log",
    where:
      "Nothing here is minified and nothing here is quiet. Open the console on any page: it has been talking to you the whole time.",
    heard: "CONSOLE OPEN  BEACON HEARD",
    word: "together",
  },
];

/**
 * The prize.
 *
 * Five words that are a sentence about the crew and a working ELRS binding
 * phrase at the same time, which is the whole joke: the quad was never the
 * point of walking out to find it. It rhymes with the front page headline
 * deliberately.
 */
export const PHRASE = BEACONS.map((b) => b.word).join(" ");

/** The localStorage key. A wire format too, so it is written down once. */
export const STORAGE_KEY = "pc.signal";

/**
 * The event the hunt fires on `window` whenever the tally changes in this tab,
 * so the board can redraw the moment a beacon lands instead of on the next
 * page load. Another tab's change arrives as a `storage` event on
 * `STORAGE_KEY` instead, since this one only reaches the tab that fired it.
 */
export const SIGNAL_EVENT = "pc:signal";

/**
 * The channel the downed quad is transmitting on, and the reason it is that
 * one.
 *
 * R7 is 5880 MHz and so is F8. That collision is real and comes out of
 * `src/lib/frequencies/bands.mjs`, which is Betaflight's own table: the one
 * raceband channel another factory band sits exactly on top of is a good place
 * to lose a signal and a better place to hide one. `check:signal` reads the
 * frequency out of the band table rather than trusting these two copies to
 * stay equal.
 */
export const SIGNAL_CHANNEL = { band: "R", channel: 7, mhz: 5880 };

/** Found every one of them. The gate on `/signal`, in one place. */
export const isComplete = (found: string[]) =>
  BEACONS.every((b) => found.includes(b.id));
