import {
  EARLIEST_YEAR,
  MAX_AIRCRAFT,
  MAX_AIRCRAFT_KIND,
  MAX_AIRCRAFT_NAME,
  MAX_AIRCRAFT_NOTES,
  MAX_AIRCRAFT_PART,
  MAX_AIRCRAFT_VIDEO,
  MAX_BIO,
  MAX_HOME_FIELD,
  MAX_LINK_LABEL,
  MAX_LINKS,
  MAX_PILOT_NAME,
  MAX_RADIO,
  MAX_URL,
  MAX_VIDEO_SYSTEM,
  MAX_VIDEOS,
  type Visibility,
} from "./config.ts";
import { cleanSlug } from "./slug.ts";
import { cleanLine, cleanProse, cleanUrl as cleanUrlWithMax } from "../text.ts";

/**
 * Re-exported rather than redefined. `cleanLine` moved to `src/lib/text.ts`
 * when events needed the same job done, and everything that already imported
 * it from here keeps working.
 */
export { cleanLine };

/**
 * A link on a profile, or a refusal.
 *
 * The rule is `cleanUrl` in `src/lib/text.ts` and there is still only one of
 * those on the site, which is the part that matters: it is the function that
 * keeps `javascript:` out of an href. This wrapper exists so the ceiling that
 * applies to a profile link lives next to the profile rules rather than being
 * passed in correctly at four call sites and incorrectly at a fifth.
 */
export function cleanUrl(
  value: unknown,
  label: string,
): { ok: true; url: string } | { ok: false; message: string } {
  return cleanUrlWithMax(value, label, MAX_URL);
}

/**
 * The bio, which is the one profile field allowed to have shape.
 *
 * A thin wrapper so the cap lives next to the field it caps rather than at
 * every call site.
 */
export function cleanBio(value: unknown): string {
  return cleanProse(value, MAX_BIO);
}

/**
 * Everything that decides what a profile may contain.
 *
 * This file has no database in it and imports nothing that does, so the check
 * script runs the real rules with no server, and so the store cannot be the
 * place somebody adds a field without a limit: `cleanProfile` is the only way
 * a `ProfileInput` is made, and the store takes nothing else.
 *
 * Two habits run through all of it.
 *
 * Refusals carry their own wording. A rule and the sentence a member reads
 * about it are written on the same line, the way `storeConfig` does it in the
 * hangar, so a route never has to invent an explanation for a rule it does not
 * contain.
 *
 * Text is cleaned, links are refused. Those are different on purpose. Trimming
 * a name or collapsing double spaces is invisible and helpful, so it happens
 * silently. Quietly dropping a link somebody pasted is neither, and it looks
 * exactly like the site losing their work, so a bad URL comes back as an error
 * with the reason.
 */

/**
 * One link or one video, as a member typed it.
 *
 * The label is optional and the URL is not, which is the opposite way round
 * from how a form usually works and is right here: a bare URL is a complete
 * answer (the page falls back to the host name) and a label with nothing
 * behind it is not an answer at all.
 */
export interface LinkInput {
  label: string;
  url: string;
}

/**
 * One aircraft as a member typed it. Only `name` is required.
 *
 * The ten parts are one list in `AIRCRAFT_PARTS` below rather than ten lines
 * of cleaning, because they are ten of the same thing: a part name, trimmed
 * to one line, capped at `MAX_AIRCRAFT_PART`. Spelling them out separately
 * invites the eleventh to be added to the interface, the form and the store
 * and forgotten in the cleaner, which is the one of the four where forgetting
 * it matters.
 */
export interface AircraftInput {
  name: string;
  kind: string;
  videoSystem: string;
  notes: string;
  frame: string;
  motors: string;
  /** The flight controller, or the AIO that is also the ESCs. */
  stack: string;
  /** The ESC when it is its own part, which on a stack build it is. */
  esc: string;
  props: string;
  vtx: string;
  camera: string;
  receiver: string;
  battery: string;
  /** As flown, in their words: "248 g AUW with a 1300". */
  weight: string;
}

/**
 * The part fields, in the order a build sheet reads: airframe first, then what
 * turns the props, then what sends the picture back, then what powers it.
 *
 * This array is the single list of them. The cleaner walks it, the form builds
 * its inputs from it, the store binds in this order and the profile page lays
 * them out in it, so adding a part is one edit here and one column rather than
 * five places that have to agree.
 */
export const AIRCRAFT_PARTS = [
  "frame",
  "motors",
  "stack",
  "esc",
  "props",
  "vtx",
  "camera",
  "receiver",
  "battery",
  "weight",
] as const satisfies readonly (keyof AircraftInput)[];

export type AircraftPart = (typeof AIRCRAFT_PARTS)[number];

/**
 * What each part is called on screen.
 *
 * Here and not in the form, because the form and the profile page both print
 * these words and a frame labelled "Frame" on one page and "Airframe" on the
 * other is a member wondering whether they are two different fields. The
 * record is exhaustive by its type, so a part added to `AIRCRAFT_PARTS` with
 * no label fails the build.
 *
 * "FC or AIO" is the one that needs the slash. A whoop pilot looking for where
 * their AIO goes will not find it under "Flight controller", and a 5 inch
 * pilot will not look for their FC under "AIO".
 */
export const AIRCRAFT_PART_LABELS: Record<AircraftPart, string> = {
  frame: "Frame",
  motors: "Motors",
  stack: "FC or AIO",
  esc: "ESC",
  props: "Props",
  vtx: "VTX",
  camera: "Camera",
  receiver: "Receiver",
  battery: "Battery",
  weight: "Weight",
};

/** A whole profile, cleaned, ready for the store and for nothing else. */
export interface ProfileInput {
  pilotName: string;
  /**
   * The address of their page. Empty means "work one out for me", which the
   * store does from the name or the handle and then makes unique. Every rule
   * about the shape of one is in `slug.ts`.
   */
  slug: string;
  /**
   * Markdown, in a narrow subset. Stored as the member wrote it and rendered
   * by `markdown.ts`, never the other way round: storing HTML would mean the
   * decision about what is safe was made once, at write time, by whatever
   * version of the renderer happened to be deployed that day.
   */
  bio: string;
  homeField: string;
  flyingSince: number;
  radio: string;
  videoSystem: string;
  /** Somewhere to go. Drawn as a button. */
  links: LinkInput[];
  /** Something to watch. Drawn as a click-to-load player when recognised. */
  videos: LinkInput[];
  visibility: Visibility;
  aircraft: AircraftInput[];
}

/** Same shape the hangar's store uses: the refusal carries status and wording. */
export type CleanResult =
  | { ok: true; profile: ProfileInput }
  | { ok: false; status: number; message: string };

/**
 * A year, or a refusal.
 *
 * 0 and empty both mean "did not say", which is the common answer and must not
 * be an error. A year outside the range is a typo rather than a fact, and
 * saying so is better than storing 195 and rendering it on a page.
 */
export function cleanYear(
  value: unknown,
  now = new Date(),
): { ok: true; year: number } | { ok: false; message: string } {
  if (value === null || value === undefined || value === "") return { ok: true, year: 0 };

  const year = typeof value === "number" ? value : Number(String(value).trim());
  if (!Number.isInteger(year)) {
    return { ok: false, message: "Flying since wants a year, like 2019." };
  }
  if (year === 0) return { ok: true, year: 0 };

  const thisYear = now.getUTCFullYear();
  if (year < EARLIEST_YEAR || year > thisYear) {
    return {
      ok: false,
      message: `Flying since wants a year between ${EARLIEST_YEAR} and ${thisYear}.`,
    };
  }
  return { ok: true, year };
}

/** 'listed' unless the member explicitly said otherwise. */
export function cleanVisibility(value: unknown): Visibility {
  return value === "unlisted" ? "unlisted" : "listed";
}

/**
 * The aircraft list.
 *
 * A row with no name is dropped rather than refused, because the form ships
 * with an empty row in it and submitting one you did not fill in is not a
 * mistake worth an error message. Too many rows IS refused, since silently
 * keeping the first twelve would throw away something somebody typed.
 */
function cleanAircraft(
  value: unknown,
): { ok: true; aircraft: AircraftInput[] } | { ok: false; message: string } {
  if (value === null || value === undefined) return { ok: true, aircraft: [] };
  if (!Array.isArray(value)) {
    return { ok: false, message: "The aircraft list was not a list." };
  }

  const aircraft: AircraftInput[] = [];
  for (const entry of value) {
    if (!entry || typeof entry !== "object") continue;
    const row = entry as Record<string, unknown>;
    const name = cleanLine(row.name, MAX_AIRCRAFT_NAME);
    // The name is the aircraft. A row with only a note on it has nothing to
    // hang the note from, so it goes with the other empty rows.
    if (!name) continue;
    const craft: AircraftInput = {
      name,
      kind: cleanLine(row.kind, MAX_AIRCRAFT_KIND),
      videoSystem: cleanLine(row.videoSystem, MAX_AIRCRAFT_VIDEO),
      notes: cleanLine(row.notes, MAX_AIRCRAFT_NOTES),
      frame: "",
      motors: "",
      stack: "",
      esc: "",
      props: "",
      vtx: "",
      camera: "",
      receiver: "",
      battery: "",
      weight: "",
    };
    // Every part through the same cleaner and the same cap. A part somebody
    // did not fill in stays the empty string, which is what the column
    // defaults to and what the page reads as "they did not say".
    for (const part of AIRCRAFT_PARTS) {
      craft[part] = cleanLine(row[part], MAX_AIRCRAFT_PART);
    }
    aircraft.push(craft);
  }

  if (aircraft.length > MAX_AIRCRAFT) {
    return {
      ok: false,
      message: `A profile lists up to ${MAX_AIRCRAFT} aircraft. Take a few off and the rest will save.`,
    };
  }

  return { ok: true, aircraft };
}

/**
 * One list of links, or a refusal.
 *
 * Shares the shape of `cleanAircraft` above and differs in one way that
 * matters: a row with a label and no URL is dropped the way an unnamed
 * aircraft is, but a row with a URL that does not parse is REFUSED, with the
 * wording `cleanUrl` already carries. That is the same split 0007 drew and the
 * reason for it has not changed. Silently dropping a link somebody pasted is
 * indistinguishable, from their side, from the site losing their work.
 *
 * The ceiling is refused rather than truncated for the same reason.
 */
function cleanLinks(
  value: unknown,
  max: number,
  label: string,
): { ok: true; links: LinkInput[] } | { ok: false; message: string } {
  if (value === null || value === undefined) return { ok: true, links: [] };
  if (!Array.isArray(value)) {
    return { ok: false, message: `The ${label} list was not a list.` };
  }

  const links: LinkInput[] = [];
  for (const entry of value) {
    if (!entry || typeof entry !== "object") continue;
    const row = entry as Record<string, unknown>;

    // An empty row is the one the form ships with. Nobody submitted it on
    // purpose and it is not an error.
    const raw = typeof row.url === "string" ? row.url.trim() : "";
    if (!raw) continue;

    const url = cleanUrl(raw, label);
    if (!url.ok) return { ok: false, message: url.message };
    if (!url.url) continue;

    links.push({ label: cleanLine(row.label, MAX_LINK_LABEL), url: url.url });
  }

  if (links.length > max) {
    return {
      ok: false,
      message: `A profile lists up to ${max} ${label}s. Take a few off and the rest will save.`,
    };
  }

  return { ok: true, links };
}

/**
 * Cleans a whole profile, or explains why it will not save.
 *
 * The one thing here that is a rule rather than a limit: an entirely empty
 * profile is refused. Saving one would put a member in the club directory as a
 * blank row with nothing to read, which is worse for them than not being
 * listed at all, and it is almost always a form submitted by accident. Any one
 * field filled in is enough.
 */
export function cleanProfile(input: unknown, now = new Date()): CleanResult {
  if (!input || typeof input !== "object") {
    return { ok: false, status: 400, message: "Send a JSON body with the profile in it." };
  }
  const body = input as Record<string, unknown>;

  const year = cleanYear(body.flyingSince, now);
  if (!year.ok) return { ok: false, status: 400, message: year.message };

  const slug = cleanSlug(body.slug);
  if (!slug.ok) return { ok: false, status: 400, message: slug.message };

  const links = cleanLinks(body.links, MAX_LINKS, "link");
  if (!links.ok) return { ok: false, status: 400, message: links.message };

  const videos = cleanLinks(body.videos, MAX_VIDEOS, "video");
  if (!videos.ok) return { ok: false, status: 400, message: videos.message };

  const aircraft = cleanAircraft(body.aircraft);
  if (!aircraft.ok) return { ok: false, status: 400, message: aircraft.message };

  const profile: ProfileInput = {
    pilotName: cleanLine(body.pilotName, MAX_PILOT_NAME),
    slug: slug.slug,
    bio: cleanBio(body.bio),
    homeField: cleanLine(body.homeField, MAX_HOME_FIELD),
    flyingSince: year.year,
    radio: cleanLine(body.radio, MAX_RADIO),
    videoSystem: cleanLine(body.videoSystem, MAX_VIDEO_SYSTEM),
    links: links.links,
    videos: videos.links,
    visibility: cleanVisibility(body.visibility),
    aircraft: aircraft.aircraft,
  };

  if (isEmpty(profile)) {
    return {
      ok: false,
      status: 400,
      message:
        "There is nothing in this profile yet. Fill in at least one thing and it will save.",
    };
  }

  return { ok: true, profile };
}

/**
 * True when a cleaned profile says nothing at all.
 *
 * Visibility does not count: it is a switch about the profile rather than
 * content in it, and a profile that is only a choice of visibility is still an
 * empty profile. The slug does not count either, for the same reason and one
 * more: a slug can be minted by the store without the member typing anything,
 * so counting it would make every blank form a saveable profile.
 */
export function isEmpty(profile: ProfileInput): boolean {
  return (
    !profile.pilotName &&
    !profile.bio &&
    !profile.homeField &&
    !profile.radio &&
    !profile.videoSystem &&
    profile.links.length === 0 &&
    profile.videos.length === 0 &&
    profile.flyingSince === 0 &&
    profile.aircraft.length === 0
  );
}

/**
 * What to call a pilot on screen.
 *
 * The handle Discord gave us is the fallback and never the other way round: a
 * member who typed a name meant it, and a member who did not still has to have
 * something on their page. Both can be empty in principle, which is what the
 * last branch is for, since a nameless row in a directory is a dead link.
 */
export function displayName(pilotName: string, handle: string): string {
  return pilotName || handle || "A pilot";
}
