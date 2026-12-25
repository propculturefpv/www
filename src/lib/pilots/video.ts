/**
 * Videos on a profile, and what a page is allowed to do with one.
 *
 * A video on a pilot's page should be watchable there. The obvious way to do
 * that is to drop an iframe in, and the obvious way is the one thing this site
 * does not do anywhere else: `astro.config.mjs` downloads and self-hosts every
 * font specifically so that no visitor's browser ever asks a third party for
 * anything, and the front page serves its own mp4 rather than embedding the
 * channel. An iframe that loads on sight would make a members-only directory
 * tell YouTube who opened whose profile and when.
 *
 * So the page renders a button, and the iframe is created only when a member
 * clicks it. Nothing is requested from the provider until somebody has asked
 * to watch, which is the whole of the difference, and it costs one click. A
 * URL from a provider this file does not know is rendered as a plain link,
 * which is also the right answer: it is somewhere to go rather than something
 * to play, and the page should not pretend otherwise.
 *
 * `embedUrl` is built from the parsed id and the provider's own documented
 * embed path, never from the URL that was typed. That is deliberate: the
 * string that goes in an iframe `src` is assembled here out of a known host
 * and an id matched against a narrow character class, so there is no path
 * where a member's text reaches that attribute.
 */

export interface PilotVideo {
  provider: "youtube" | "vimeo";
  id: string;
  /** Built here from the id, never copied from the member's URL. */
  embedUrl: string;
  label: string;
}

/** Ids are matched narrowly, because this one goes into an iframe src. */
const YOUTUBE_ID = /^[A-Za-z0-9_-]{6,20}$/;
const VIMEO_ID = /^\d{6,12}$/;

/**
 * Works out what a video URL points at, or null when nothing is recognised.
 *
 * YouTube has four shapes in the wild and all four turn up in Discord:
 * `watch?v=`, the `youtu.be` short link, `/shorts/`, and `/embed/`. Vimeo is
 * one numeric path segment. Anything else, including a channel page or a
 * playlist, comes back null and is drawn as a link.
 */
export function parseVideo(raw: unknown): PilotVideo | null {
  if (typeof raw !== "string" || !raw.trim()) return null;

  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;

  const host = url.hostname.toLowerCase().replace(/^www\./, "");
  const segments = url.pathname.split("/").filter(Boolean);

  if (host === "youtu.be") {
    const id = segments[0] ?? "";
    return youtube(id);
  }

  if (host === "youtube.com" || host === "m.youtube.com" || host === "youtube-nocookie.com") {
    if (segments[0] === "watch") return youtube(url.searchParams.get("v") ?? "");
    if (segments[0] === "shorts" || segments[0] === "embed" || segments[0] === "live") {
      return youtube(segments[1] ?? "");
    }
    return null;
  }

  if (host === "vimeo.com" || host === "player.vimeo.com") {
    // player.vimeo.com/video/<id>, vimeo.com/<id>
    const id = segments[0] === "video" ? (segments[1] ?? "") : (segments[0] ?? "");
    if (!VIMEO_ID.test(id)) return null;
    return {
      provider: "vimeo",
      id,
      embedUrl: `https://player.vimeo.com/video/${id}`,
      label: "Vimeo",
    };
  }

  return null;
}

function youtube(id: string): PilotVideo | null {
  if (!YOUTUBE_ID.test(id)) return null;
  return {
    provider: "youtube",
    id,
    // The no-cookie host, which is the one YouTube publishes for exactly this
    // situation. It does not make the request private, and the click-to-load
    // above is what actually keeps it from happening unasked, but there is no
    // reason to pick the other one.
    embedUrl: `https://www.youtube-nocookie.com/embed/${id}`,
    label: "YouTube",
  };
}

/**
 * What to print on a link whose owner did not label it.
 *
 * The host without its `www.` is nearly always the right answer, because the
 * links people put on a profile are a channel, a shop or their own site, and
 * the domain is what they would have typed anyway. Falling back to the whole
 * URL would put a sixty character string on a button.
 */
export function linkLabel(label: string, url: string): string {
  if (label.trim()) return label.trim();
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "Link";
  }
}
