/**
 * Limits for a pilot profile.
 *
 * A profile is the only place on the site where a member types prose that
 * other members read, so these numbers are doing two jobs: keeping the table
 * small, and keeping the page readable. The second is the tighter constraint
 * everywhere except the bio.
 *
 * Every one of these is enforced in `profile.ts`, which the store calls before
 * it writes and which the form uses for its `maxlength` attributes, so the
 * browser and the server count the same characters against the same numbers.
 * The browser's copy is a courtesy; the store's is the rule.
 */

/**
 * The name a pilot goes by.
 *
 * Long enough for a real name plus a callsign in brackets, short enough that it
 * cannot push a directory row onto three lines.
 */
export const MAX_PILOT_NAME = 48;

/**
 * The bio.
 *
 * About four paragraphs. Long enough to say how you got into the hobby and
 * what you like flying, short enough that a directory of them is still
 * skimmable, and small enough that a member's whole profile is a fraction of
 * one stored Betaflight dump.
 */
export const MAX_BIO = 1200;

/** Where they usually fly. One venue, not a list. */
export const MAX_HOME_FIELD = 80;

/** "Radiomaster Boxer", "TX16S". One radio, the one they actually hold. */
export const MAX_RADIO = 60;

/** "HDZero Goggle 2", "DJI O4 with Goggles 3", "analog on a Skyzone". */
export const MAX_VIDEO_SYSTEM = 60;

/**
 * A link.
 *
 * Long enough for a channel URL with a full handle in it. Anything longer than
 * this is a share link carrying tracking parameters, and the profile is a
 * better page without those.
 */
export const MAX_URL = 200;

/**
 * Aircraft listed on a profile.
 *
 * The hangar allows 32 craft because it is a member's own record of every
 * board they own, spares included. A profile is the fleet they want other
 * people to know about, which is a much shorter list, and a page with 32 of
 * them stops being a profile and starts being an inventory.
 */
export const MAX_AIRCRAFT = 12;

/** What they call one aircraft. Matches `MAX_CRAFT_NAME` in the hangar. */
export const MAX_AIRCRAFT_NAME = 48;

/** "5 inch freestyle", "cinewhoop", "3 inch toothpick". */
export const MAX_AIRCRAFT_KIND = 48;

/** Per aircraft, since a pilot with three quads usually has two video systems. */
export const MAX_AIRCRAFT_VIDEO = 40;

/** One line about one aircraft. The bio is the place for paragraphs. */
export const MAX_AIRCRAFT_NOTES = 140;

/**
 * One part on one aircraft: the frame, the motors, the stack, the ESC, the
 * props, the VTX, the camera, the receiver, the battery, the weight.
 *
 * One number for all ten rather than ten tuned numbers, because the honest
 * answer for every one of them is the same: a manufacturer plus a model plus
 * a size, which is "iFlight Nazgul Evoque F5 V2" or "T-Motor F60 Pro IV
 * 1950KV" and lands in the fifties at the long end. Ten constants here would
 * imply the fields differ in a way they do not, and the first time somebody
 * typed a longer motor name than a longer frame name the difference would be
 * revealed as arbitrary.
 *
 * It is generous on purpose. A part name truncated in the middle is worse
 * than no part name, because a reader cannot tell a 1950KV from a 1950KV that
 * got cut off, and somebody buying the same motor needs the whole string.
 */
export const MAX_AIRCRAFT_PART = 64;

/**
 * The earliest year `flyingSince` accepts.
 *
 * The hobby as anybody here would recognise it starts around the first cheap
 * brushless quads and the first analog goggles. A year before this is a typo,
 * and letting 1975 stick in a field labelled "flying since" would make that
 * column meaningless everywhere it is shown.
 */
export const EARLIEST_YEAR = 2005;

/** How a profile shows up in the directory. The same two words collections use. */
export type Visibility = "listed" | "unlisted";

/**
 * The shortest profile address.
 *
 * Two characters is a real set of initials and a real callsign. Anything
 * shorter is almost always a slip in the field rather than a choice, and the
 * single-character namespace is worth keeping free.
 */
export const MIN_SLUG = 2;

/**
 * The longest.
 *
 * A name plus a surname plus a hyphen fits comfortably. Past this a slug stops
 * being something anybody repeats out loud, which is the only reason it exists
 * instead of the member id.
 */
export const MAX_SLUG = 40;

/**
 * What to call one link.
 *
 * Optional, and short: the label sits on a button next to a dozen others, and
 * the host name is the fallback, which for a channel or a profile is usually
 * the better label anyway.
 */
export const MAX_LINK_LABEL = 48;

/**
 * Links on a profile, and videos on a profile, counted separately.
 *
 * 0007 allowed exactly two URLs, as a fixed pair of columns, explicitly to
 * stop a profile becoming a link farm. That worked and it was also too tight:
 * a channel, an Instagram and a build log is three, and somebody had to go.
 *
 * These numbers keep the same promise in a place where it can be argued with.
 * Six of each is a pilot's real set of places and still a page you can read in
 * one go. They are separate ceilings rather than one pooled total, so filling
 * the video list never costs somebody their links.
 */
export const MAX_LINKS = 6;
export const MAX_VIDEOS = 6;

/**
 * The largest profile photo accepted.
 *
 * Nothing on the server can resize: Sharp is a build-time dependency and does
 * not run on Workers, and there is no Images binding. So the cap is the only
 * thing between the directory and somebody's 12 megapixel camera original, and
 * the browser does the downscaling before the upload (see the form). Two
 * mebibytes is generous for a head-and-shoulders photo that renders at a few
 * hundred pixels, and small enough that a flight-line connection can send one.
 */
export const PHOTO_MAX_BYTES = 2 * 1024 * 1024;
