/**
 * Cleaning text somebody typed, for the two features that store any.
 *
 * A pilot's profile and an event both take free text from a person and put it
 * on a page other people read, and both had the same three jobs to do: flatten
 * a single-line field, keep the shape of a block of prose, and refuse a link
 * that is not a web address. They were written once for profiles (0007) and
 * moved here when events needed them, rather than copied, because the third
 * one is a security rule and a security rule with two implementations has one
 * that is out of date.
 *
 * The habit that runs through all of it, and the reason the first two differ
 * from the third: **text is cleaned, links are refused.** Trimming a title or
 * collapsing a double space is invisible and helpful, so it happens silently.
 * Quietly dropping a URL somebody pasted is neither, and from their side it
 * looks exactly like the site losing their work, so a bad one comes back as an
 * error with the reason.
 */

/**
 * Control characters, stripped out of anything a person typed.
 *
 * The tab and the newline are in this range and go with the rest, because a
 * single-line field is one line. `cleanProse` has its own version that keeps
 * newlines, since there a newline is the point.
 */
const CONTROL = new RegExp("[\\u0000-\\u001F\\u007F]", "g");

/** The same set minus newline. */
const CONTROL_KEEP_NEWLINES = new RegExp("[\\u0000-\\u0009\\u000B-\\u001F\\u007F]", "g");

/**
 * A single-line field: no control characters, no runs of whitespace, trimmed,
 * capped.
 *
 * The cap counts code points rather than UTF-16 units, so a title made of
 * emoji is cut between characters instead of through the middle of a surrogate
 * pair, which would store half a character and render as a replacement box.
 */
export function cleanLine(value: unknown, max: number): string {
  if (typeof value !== "string") return "";
  const flat = value.replace(CONTROL, " ").replace(/\s+/g, " ").trim();
  return Array.from(flat).slice(0, max).join("");
}

/**
 * A block of prose, which is allowed to have shape.
 *
 * Newlines survive, because prose without paragraphs reads like a form field.
 * Runs of more than two newlines collapse to two, so nobody can push a page
 * a screen tall with an empty gap, and trailing whitespace on a line goes,
 * since it is invisible and only ever arrives by accident.
 */
export function cleanProse(value: unknown, max: number): string {
  if (typeof value !== "string") return "";
  const text = value
    .replace(CONTROL_KEEP_NEWLINES, " ")
    // Normalise the line endings a textarea can send before counting them.
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return Array.from(text).slice(0, max).join("");
}

/**
 * A link, or a refusal.
 *
 * Empty is fine and means "no link". Anything else has to parse as a URL and
 * be http or https, and the scheme check is the point of this function: the
 * string ends up in an `href`, and `javascript:` in an href is script
 * execution on a page every club member is signed in to.
 *
 * The host is not checked against a list. The club has people on YouTube,
 * Vimeo, Instagram and their own sites, and an allow list would refuse a real
 * answer far more often than it would stop anything: the scheme carries the
 * risk, not the domain.
 */
export function cleanUrl(
  value: unknown,
  label: string,
  max: number,
): { ok: true; url: string } | { ok: false; message: string } {
  if (typeof value !== "string") return { ok: true, url: "" };
  const trimmed = value.trim();
  if (!trimmed) return { ok: true, url: "" };

  if (trimmed.length > max) {
    return {
      ok: false,
      message: `That ${label} is longer than ${max} characters. Paste the plain address, without the tracking parameters on the end.`,
    };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return {
      ok: false,
      message: `That ${label} is not a web address. It needs to start with https://`,
    };
  }

  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    return {
      ok: false,
      message: `That ${label} is not a web address. It needs to start with https://`,
    };
  }

  // Stored as the parser serialised it, not as it was typed, so what is
  // written down is what was actually parsed and checked.
  return { ok: true, url: parsed.toString() };
}
