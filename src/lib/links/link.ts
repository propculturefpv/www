import { cleanLine, cleanUrl } from "../text.ts";
import {
  DEFAULT_LINK_CATEGORY,
  isLinkCategory,
  MAX_LINK_BLURB,
  MAX_LINK_NAME,
  MAX_LINK_POSITION,
  MAX_LINK_URL,
  type LinkVisibility,
} from "./config.ts";

/**
 * What a link may be.
 *
 * No database here and nothing from `cloudflare:workers`, so
 * `scripts/check-links.mjs` runs the real rules with no server, and so the
 * store cannot become a second place where any of this is decided.
 *
 * `cleanLink` is the only constructor for a `LinkInput`, and `saveLink` takes
 * nothing else, so there is no route anywhere that can reach past these rules.
 *
 *
 * THE ONE RULE HERE THAT IS NOT HOUSEKEEPING
 *
 * The URL goes into an `href` on a page served to the public, which is further
 * than a pilot's links go: those are behind a sign-in. So the address has to
 * parse and has to be http or https, and that is `cleanUrl`'s job rather than
 * a second implementation here, because a security rule with two
 * implementations has one that is out of date. The rest of this file is
 * trimming text.
 *
 * Note which way the two kinds of field fail, which follows the habit written
 * down at the top of `src/lib/text.ts`: text is cleaned silently, because
 * trimming a name is invisible and helpful, and a link is refused out loud
 * with the reason, because quietly dropping a URL somebody pasted looks
 * exactly like the site losing their work.
 */

/** A link, cleaned, ready for the store and for nothing else. */
export interface LinkInput {
  name: string;
  url: string;
  blurb: string;
  category: string;
  visibility: LinkVisibility;
  position: number;
}

export type CleanLinkResult =
  | { ok: true; link: LinkInput }
  | { ok: false; status: number; message: string };

/**
 * The sort number, or a refusal.
 *
 * Empty is zero rather than an error: most entries never get one, and the
 * field sitting empty is the normal case. Anything that is not a whole number
 * in range is refused rather than coerced, because `Number("3rd")` is NaN and
 * storing that as 0 would silently move the entry somebody was trying to put
 * at the top.
 */
function cleanPosition(
  value: unknown,
): { ok: true; position: number } | { ok: false; message: string } {
  if (value === null || value === undefined || value === "") return { ok: true, position: 0 };
  const n = typeof value === "number" ? value : Number(String(value).trim());
  if (!Number.isInteger(n) || n < 0 || n > MAX_LINK_POSITION) {
    return {
      ok: false,
      message: `A sort order is a whole number between 0 and ${MAX_LINK_POSITION}. Leave it empty for the usual order.`,
    };
  }
  return { ok: true, position: n };
}

/**
 * Cleans a whole entry, or explains why it will not save.
 *
 * Two fields are required and the rest are not. A name and an address are what
 * makes an entry; a blurb is the part somebody writes later, and the page
 * renders a card without one perfectly well. A category nobody chose is the
 * default rather than a refusal, and anything not in the vocabulary is the
 * default too: the only way to send an unrecognised one is to call the route
 * by hand, and the honest reading of that is "they did not choose".
 */
export function cleanLink(input: unknown): CleanLinkResult {
  if (!input || typeof input !== "object") {
    return { ok: false, status: 400, message: "Send a JSON body with the link in it." };
  }
  const body = input as Record<string, unknown>;

  const name = cleanLine(body.name, MAX_LINK_NAME);
  if (!name) {
    return { ok: false, status: 400, message: "A link needs a name. It is what the card says." };
  }

  const link = cleanUrl(body.url, "link", MAX_LINK_URL);
  if (!link.ok) return { ok: false, status: 400, message: link.message };
  if (!link.url) {
    return {
      ok: false,
      status: 400,
      message: "A link needs a web address. It needs to start with https://",
    };
  }

  const position = cleanPosition(body.position);
  if (!position.ok) return { ok: false, status: 400, message: position.message };

  return {
    ok: true,
    link: {
      name,
      url: link.url,
      blurb: cleanLine(body.blurb, MAX_LINK_BLURB),
      category: isLinkCategory(body.category) ? body.category : DEFAULT_LINK_CATEGORY,
      // Listed unless somebody said otherwise. The form sends the word, and
      // the default is the one an admin filling in a form expects: they are
      // adding a friend to a page, not drafting one.
      visibility: body.visibility === "unlisted" ? "unlisted" : "listed",
      position: position.position,
    },
  };
}
