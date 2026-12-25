/**
 * What must never be written down.
 *
 * A Betaflight `dump all` is mostly harmless settings and partly secrets. This
 * module removes the secrets, and it runs on the way IN: `storeConfig` calls it
 * before the INSERT, so nothing unredacted is ever written to the database. It
 * is not an option a route can pass, not a filter on the way out, and never
 * something the browser is trusted to have done first. The browser belongs to
 * the member and can be modified; a bug there would silently persist key
 * material on the server, and no amount of filtering afterwards un-stores it.
 *
 * The one that matters most is `expresslrs_uid`. It is not an opaque serial: it
 * is derived from the pilot's ELRS *binding phrase*, so publishing it is
 * publishing key material. A real dump carries
 * `set expresslrs_uid = 0,0,177,166,164,159`, and anyone holding those six
 * bytes can bind to that receiver.
 *
 * Redaction is safe to do this early because it does not change what the fleet
 * tool reads. Every setting a plan compares (the `osd_*`, the rates, the
 * alarms) survives untouched, the line count and order do not move, and line
 * endings are preserved, so a redacted dump plans identically to its original
 * for every key that was not redacted.
 *
 * Ported from the Rust in hangar-core (`crates/hangar-core/src/redact.rs`),
 * which is the same list and the same line-shape-preserving approach. The one
 * deliberate difference is `# name:`, below.
 */

/** What a redacted value becomes. Chosen so the line still parses as `set key = value`. */
export const REDACTION = "REDACTED";

/**
 * The list. One constant, exported, so it can be read in full and added to
 * without hunting through the code: this is the floor, not the ceiling.
 */
export const REDACTIONS = {
  /**
   * Settings redacted by exact name.
   *
   * Exact, never substring. `osd_craft_name_pos` contains "craft_name" and is a
   * screen position that the fleet tool compares against the club standard; a
   * substring match here would redact it and every OSD layout check would go
   * quietly wrong.
   */
  settings: [
    // Key material: derived from the pilot's binding phrase.
    "expresslrs_uid",
    // Pairs with the UID to identify one link.
    "expresslrs_model_id",
    // Personally identifying.
    "craft_name",
    "pilot_name",
  ],

  /**
   * Settings redacted by suffix, so a binding secret a future firmware adds is
   * masked before anyone here has heard of it.
   */
  suffixes: ["_uid"],

  /**
   * Bare `dump all` directives that identify one specific physical board rather
   * than a board type. `mcu_id` is the chip's unique serial number.
   */
  directives: ["mcu_id", "signature"],

  /**
   * Comment lines of the form `# <key>: <value>`.
   *
   * Betaflight writes `# name: Halo` above the settings, from the same craft
   * name that `set craft_name` carries. hangar-core leaves comments alone,
   * which is right for a local workshop tool and wrong for a website: masking
   * `set craft_name` while storing the pilot's name for the craft two hundred
   * lines above it would make the promise on this page false. A comment is
   * inert to every parser, so masking it costs nothing.
   */
  comments: ["name"],
} as const;

/** True when a setting name is one we refuse to store. */
export function isSensitiveSetting(key: string): boolean {
  const name = key.trim().toLowerCase();
  if (REDACTIONS.settings.some((k) => k === name)) return true;
  // `key.length > suffix.length` so a setting named exactly "_uid" is not
  // matched by its own suffix; there is no such setting, and matching it would
  // be matching the empty name.
  return REDACTIONS.suffixes.some((s) => name.length > s.length && name.endsWith(s));
}

/** True when a bare directive (`mcu_id 0044002E...`) identifies one board. */
export function isSensitiveDirective(word: string): boolean {
  const name = word.trim().toLowerCase();
  return REDACTIONS.directives.some((d) => d === name);
}

/** What one line's redaction did: the line to write, and the name masked in it. */
interface LineResult {
  line: string;
  /** The setting or directive masked, or null when the line was left alone. */
  removed: string | null;
}

const ENDING = /(\r\n|\n|\r)$/;

/**
 * Masks one line, keeping its shape.
 *
 * A line with nothing to mask comes back identical, so line count, order and
 * every other setting survive, and the line ending it arrived with is the line
 * ending it leaves with. That last part matters: a dump read off a board is
 * CRLF throughout, and rewriting it to LF would make every line of a diff
 * against the original look changed.
 */
export function redactLine(raw: string): LineResult {
  const match = ENDING.exec(raw);
  const ending = match ? match[0] : "";
  const body = ending ? raw.slice(0, -ending.length) : raw;
  const trimmed = body.trimStart();
  const indent = body.slice(0, body.length - trimmed.length);

  // `set key = value`. The separator is written with spaces by `dump`, but the
  // CLI accepts `set key=value` and a dump that has been through an editor or a
  // chat client can arrive that way, so both are matched. Missing one of those
  // would mean storing the secret, which is the one outcome worth being loose
  // about the grammar for.
  const setting = /^set\s+([A-Za-z0-9_]+)\s*=/.exec(trimmed);
  if (setting) {
    const key = setting[1];
    if (isSensitiveSetting(key)) {
      return { line: `${indent}set ${key} = ${REDACTION}${ending}`, removed: key.toLowerCase() };
    }
    return { line: raw, removed: null };
  }

  // `# name: Halo`. See REDACTIONS.comments.
  const comment = /^#\s*([A-Za-z0-9_]+)\s*:\s*(\S.*)$/.exec(trimmed);
  if (comment) {
    const key = comment[1].toLowerCase();
    if ((REDACTIONS.comments as readonly string[]).includes(key)) {
      return { line: `${indent}# ${key}: ${REDACTION}${ending}`, removed: `# ${key}` };
    }
    return { line: raw, removed: null };
  }

  // A bare directive: `mcu_id 0044002E3438510C33383132`. An argument-less one
  // (`signature` on a board that has none) says nothing about the board, so it
  // is left exactly as it is rather than gaining a value it never had.
  if (!trimmed.startsWith("#")) {
    const words = trimmed.split(/\s+/);
    if (words.length > 1 && words[1] !== "" && isSensitiveDirective(words[0])) {
      const word = words[0].toLowerCase();
      return { line: `${indent}${word} ${REDACTION}${ending}`, removed: word };
    }
  }

  return { line: raw, removed: null };
}

export interface RedactedDump {
  /** The text as it will be stored and handed back. */
  text: string;
  /**
   * Every name that was masked, deduplicated and sorted, for telling the member
   * what was removed and for auditing that redaction ran at all.
   */
  removed: string[];
}

/**
 * Masks the secrets in a whole dump.
 *
 * Splitting keeps the line endings on the lines, so a CRLF dump stays CRLF and
 * a file with no trailing newline does not gain one.
 */
export function redactDump(dump: string): RedactedDump {
  const removed = new Set<string>();
  let out = "";
  let start = 0;

  for (let i = 0; i < dump.length; i++) {
    if (dump[i] !== "\n") continue;
    const result = redactLine(dump.slice(start, i + 1));
    out += result.line;
    if (result.removed) removed.add(result.removed);
    start = i + 1;
  }
  if (start < dump.length) {
    const result = redactLine(dump.slice(start));
    out += result.line;
    if (result.removed) removed.add(result.removed);
  }

  return { text: out, removed: [...removed].sort() };
}
