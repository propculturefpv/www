/**
 * Markdown, in a narrow subset, rendered to HTML.
 *
 * Three things use this: a pilot's bio, the prose on an event page, and that
 * event's one-line description, which takes `renderInline` at the bottom
 * rather than the block renderer because it is one line by construction. It was
 * written for the first and the reasoning below is in those terms, which still
 * holds for the second with one difference worth naming: an event is written
 * by an admin rather than by any member, so it is a smaller target. The subset
 * does not widen for that. An admin account is exactly the one worth stealing,
 * and a renderer with two modes has a mode somebody will pick wrongly.
 *
 * A bio used to be flat text printed inside a `<p>`, which is safe by
 * construction and reads like a form field: no paragraphs that survive, no way
 * to list three things, no way to link a build log inside a sentence. This
 * file is the smallest renderer that fixes that without opening the hole the
 * old approach did not have.
 *
 * It is deliberately not a markdown library. A real one supports raw HTML
 * passthrough, which is the single feature this must not have, and turning it
 * off correctly is a harder thing to get right than writing the subset: a
 * profile is the one place on this site where text one member typed is put in
 * front of every other signed-in member, which is the definition of a stored
 * cross-site scripting target.
 *
 * Three properties hold, and `check:pilots` asserts each of them.
 *
 *   1. **No input can produce an angle bracket in the output that this file
 *      did not write.** Every run of literal text goes through `escapeHtml`
 *      on the way out. The tags in the result are a closed set, written as
 *      string literals below: p, br, strong, em, code, a, ul, ol, li,
 *      blockquote, h3, h4. There is no branch that copies a tag from input.
 *
 *   2. **Every href is a URL that parsed as http or https.** A link whose
 *      target fails that check is not rendered as a link at all; it comes out
 *      as the literal text somebody typed, which is visible, harmless, and
 *      honest about what happened. `javascript:`, `data:` and the rest end up
 *      on screen as words.
 *
 *   3. **An unclosed marker is text.** `**` with no partner, a stray
 *      backtick, half a link: all of it renders as the characters it is. The
 *      renderer never leaves a tag open, because a block is assembled from
 *      matched pairs and whatever is left over is escaped.
 *
 * The subset is what a club bio actually uses: paragraphs, line breaks, bold,
 * italic, inline code, links, bullet and numbered lists, block quotes, and two
 * levels of small heading. Images are not in it, because an image tag in a bio
 * is a way to load a third party's URL on a members-only page and to measure
 * who opened it; the profile has a photo field for a photo.
 */

/** The five characters that can end a run of text and start markup. */
export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * A link target, or null.
 *
 * The same rule as `cleanUrl` in profile.ts, written again here rather than
 * imported, because that one is about storing a field and returns wording for
 * a member to read, and this one is about rendering and has to answer yes or
 * no in the middle of a sentence. Both say the same thing: http or https, and
 * the scheme carries the risk rather than the host.
 */
function safeHref(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
  return parsed.toString();
}

/**
 * Inline markup inside one block.
 *
 * One pass, one regex. Text between matches is escaped as it is emitted, so
 * there is no moment where unescaped input is in the output buffer. The
 * alternatives are ordered: code first, so markup inside backticks stays
 * literal, then links, then bold before italic so that `**` is not read as two
 * italics.
 */
function inline(raw: string): string {
  const pattern = new RegExp(
    [
      "(`+)([\\s\\S]*?)\\1", // 1,2 code span
      "\\[([^\\]\\n]*)\\]\\(([^)\\s]+)\\)", // 3,4 link
      "\\*\\*([\\s\\S]+?)\\*\\*", // 5 bold
      "__([\\s\\S]+?)__", // 6 bold
      "\\*([^*\\n]+)\\*", // 7 italic
      "_([^_\\n]+)_", // 8 italic
    ].join("|"),
    "g",
  );

  let out = "";
  let last = 0;
  let match: RegExpExecArray | null;

  while ((match = pattern.exec(raw)) !== null) {
    out += escapeHtml(raw.slice(last, match.index));

    if (match[1] !== undefined) {
      out += `<code>${escapeHtml(match[2])}</code>`;
    } else if (match[3] !== undefined) {
      const href = safeHref(match[4]);
      // A refused target renders as the characters that were typed. The
      // member sees their link did not take, and nothing is linked anywhere.
      out += href
        ? `<a href="${escapeHtml(href)}" rel="noopener noreferrer" target="_blank">${inline(match[3])}</a>`
        : escapeHtml(match[0]);
    } else if (match[5] !== undefined || match[6] !== undefined) {
      out += `<strong>${inline(match[5] ?? match[6])}</strong>`;
    } else {
      out += `<em>${inline(match[7] ?? match[8])}</em>`;
    }

    last = pattern.lastIndex;
  }

  return out + escapeHtml(raw.slice(last));
}

/** Lines joined with a break, which is what a single newline means in a bio. */
const joinLines = (lines: string[]): string =>
  lines.map((line) => inline(line)).join("<br />");

/**
 * The four line shapes that open a block, and the heading's own capture.
 *
 * Named once and used three ways each: to test whether a line opens a block,
 * to walk the run of lines that belongs to one, and to take the marker off the
 * front. None carries the `g` flag, so none keeps a `lastIndex` between calls,
 * which is the way a shared regex usually goes wrong.
 */
const HEADING = /^(#{1,6})\s+(.*)$/;
const BULLET = /^\s*[-*]\s+/;
const ORDERED = /^\s*\d+[.)]\s+/;
const QUOTE = /^\s*>\s?/;

/** Whether a line starts something other than the paragraph it sits in. */
function opensBlock(line: string): boolean {
  return HEADING.test(line) || BULLET.test(line) || ORDERED.test(line) || QUOTE.test(line);
}

/**
 * Renders a bio to HTML.
 *
 * Blocks are separated by a blank line, which is the one piece of markdown
 * structure everybody already knows. Inside a block, a single newline is a
 * line break rather than a space: in a bio people break lines on purpose, and
 * reflowing them is a surprise.
 *
 * A blank line separates; it is not a requirement. This used to ask that a
 * whole block be one kind of thing: a heading counted only as the single line
 * of its own block, and a list only when every line of the block was an item.
 * Written with a blank line after every heading that reads fine, which is how
 * it survived, and the event form's own placeholder is written that way.
 * Written the way the rest of the world writes markdown:
 *
 *     ## What to bring
 *     - Charged packs
 *     - Goggles and your radio
 *
 * every marker came out on screen as the characters `##` and `-`, because that
 * block holds two kinds of line, so it matched neither rule and fell through
 * to a paragraph. That is a live event page, and it is the bug this loop
 * exists not to have: a block is walked line by line and each run of one kind
 * becomes its own element, so a heading is a heading wherever it sits and a
 * list starts at its first item rather than at a blank line.
 */
export function renderMarkdown(value: unknown): string {
  if (typeof value !== "string" || !value.trim()) return "";

  const blocks = value.replace(/\r\n?/g, "\n").split(/\n{2,}/);
  const html: string[] = [];

  for (const block of blocks) {
    const lines = block.split("\n").filter((line) => line.trim() !== "");

    let i = 0;
    while (i < lines.length) {
      const heading = HEADING.exec(lines[i]);
      // h3 and h4 and no higher: the page this lands on already has an h1 for
      // the pilot's name and an h2 for the section, and a bio that outranks
      // them breaks the outline of somebody else's page. A level the page
      // cannot give is demoted rather than printed, because a literal `#` on
      // screen is the thing being fixed here, not a thing to add.
      if (heading) {
        const tag = heading[1].length <= 2 ? "h3" : "h4";
        html.push(`<${tag}>${inline(heading[2])}</${tag}>`);
        i += 1;
        continue;
      }

      if (BULLET.test(lines[i])) {
        const items: string[] = [];
        while (i < lines.length && BULLET.test(lines[i])) {
          items.push(`<li>${inline(lines[i].replace(BULLET, ""))}</li>`);
          i += 1;
        }
        html.push(`<ul>${items.join("")}</ul>`);
        continue;
      }

      if (ORDERED.test(lines[i])) {
        const items: string[] = [];
        while (i < lines.length && ORDERED.test(lines[i])) {
          items.push(`<li>${inline(lines[i].replace(ORDERED, ""))}</li>`);
          i += 1;
        }
        html.push(`<ol>${items.join("")}</ol>`);
        continue;
      }

      if (QUOTE.test(lines[i])) {
        const quoted: string[] = [];
        while (i < lines.length && QUOTE.test(lines[i])) {
          quoted.push(lines[i].replace(QUOTE, ""));
          i += 1;
        }
        html.push(`<blockquote>${joinLines(quoted)}</blockquote>`);
        continue;
      }

      // Whatever is left is prose, and it runs until a line that opens
      // something else. The line this starts on is prose by elimination, so
      // the run always takes at least one line and the loop always moves on.
      const paragraph: string[] = [];
      while (i < lines.length && !opensBlock(lines[i])) {
        paragraph.push(lines[i]);
        i += 1;
      }
      html.push(`<p>${joinLines(paragraph)}</p>`);
    }
  }

  return html.join("");
}

/**
 * Inline markup only, with nothing wrapped around it.
 *
 * For a single-line field, of which an event's description is the one that
 * exists. That field goes through `cleanLine`, which takes the newlines out,
 * so there is no block structure in it to find and nothing for a `<p>` of its
 * own to do but nest inside the one the page already put there. What is left
 * is what a one-sentence summary actually uses: bold, italic, code, a link.
 *
 * The three properties at the top of this file hold here too, because this is
 * the same `inline` pass the block renderer runs on every line it emits.
 */
export function renderInline(value: unknown): string {
  if (typeof value !== "string" || !value) return "";
  return inline(value);
}

/**
 * The bio with its markup taken off, for the places that need words and not
 * HTML: the directory tagline, a meta description, the admin console's roster.
 *
 * Written as a separate pass over the source rather than as a strip of the
 * rendered output, because stripping tags out of HTML to get text is the
 * manoeuvre that goes wrong, and because nothing here should ever be handed a
 * string that was briefly HTML.
 */
export function plainText(value: unknown): string {
  if (typeof value !== "string") return "";
  return value
    .replace(/\r\n?/g, "\n")
    .replace(/^\s*#{1,6}\s+/gm, "")
    .replace(/^\s*>\s?/gm, "")
    .replace(/^\s*[-*]\s+/gm, "")
    .replace(/^\s*\d+[.)]\s+/gm, "")
    .replace(/\[([^\]\n]*)\]\(([^)\s]+)\)/g, "$1")
    .replace(/(`+)([\s\S]*?)\1/g, "$2")
    .replace(/\*\*([\s\S]+?)\*\*/g, "$1")
    .replace(/__([\s\S]+?)__/g, "$1")
    .replace(/\*([^*\n]+)\*/g, "$1")
    .replace(/_([^_\n]+)_/g, "$1")
    .replace(/[ \t]+/g, " ")
    .trim();
}
