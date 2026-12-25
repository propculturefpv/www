/**
 * Reading one YouTube feed, with the last good copy kept as a fallback.
 *
 * The front page is server rendered, so Recent Flights asks YouTube for every
 * feed on every visit. YouTube's Atom endpoint goes through spells of answering
 * 503 to most requests, and before this a failed feed was simply skipped: on
 * 2026-12-13 six loads of the live page in a row showed 3, 6, 1, 3, 1 and 3
 * videos. So each feed's last good answer is kept in KV and served when the
 * live fetch fails.
 *
 * Kept free of `cloudflare:workers` so scripts/check-youtube-feeds.mjs can run
 * it under plain Node with a fake fetch and a fake store.
 */

/** The slice of a KV namespace this needs. */
export interface FeedStore {
  get(key: string): Promise<string | null>;
  put(
    key: string,
    value: string,
    options?: { expirationTtl?: number },
  ): Promise<void>;
}

export interface FeedDeps {
  /** Fetches the feed. A rejection and a non-2xx answer both count as down. */
  fetchFeed: (query: string) => Promise<Response>;
  /** Null when no KV is bound, as in a plain `astro dev`. */
  store: FeedStore | null;
  /** Runs a write after the response has gone, where the runtime allows it. */
  defer: (work: Promise<unknown>) => void;
  now: () => number;
}

export type FeedSource = "live" | "saved" | "none";

export const FEED_KEY_PREFIX = "youtube-feed:";

/**
 * Rewrite the saved copy at most once an hour per feed. Every visit would
 * otherwise be four KV writes, and the copy is only read during an outage, so
 * an hour old is plenty fresh.
 */
export const REFRESH_AFTER_MS = 60 * 60 * 1000;

/**
 * Forget a saved copy nobody has refreshed in 30 days, so the namespace still
 * empties itself the way wrangler.jsonc says it does. An outage that long is
 * not one a cache should paper over.
 */
export const SAVED_TTL_SECONDS = 30 * 24 * 60 * 60;

interface Saved {
  savedAt: number;
  xml: string;
}

function parseSaved(raw: string | null): Saved | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw);
    if (typeof value?.savedAt === "number" && typeof value?.xml === "string") {
      return value;
    }
  } catch {
    // A corrupt copy is treated as no copy; the next good fetch replaces it.
  }
  return null;
}

/**
 * A feed answer is good only if it has at least one entry. YouTube has been
 * seen answering 200 with an error page, and saving that would replace a real
 * copy with nothing.
 */
async function fetchLive(query: string, deps: FeedDeps): Promise<string | null> {
  try {
    const res = await deps.fetchFeed(query);
    if (!res.ok) {
      console.warn(`[youtube] feed answered ${res.status}: ${query}`);
      return null;
    }
    const xml = await res.text();
    if (!xml.includes("<entry>")) {
      console.warn(`[youtube] feed answered with no entries: ${query}`);
      return null;
    }
    return xml;
  } catch (error) {
    console.warn(`[youtube] feed unreachable: ${query}`, error);
    return null;
  }
}

async function readSaved(key: string, store: FeedStore | null): Promise<Saved | null> {
  if (!store) return null;
  try {
    return parseSaved(await store.get(key));
  } catch (error) {
    console.warn(`[youtube] could not read the saved copy: ${key}`, error);
    return null;
  }
}

/**
 * The feed's XML: live when YouTube answers, the saved copy when it does not,
 * and an empty string only when there is neither. Never throws.
 */
export async function readFeed(
  query: string,
  deps: FeedDeps,
): Promise<{ xml: string; source: FeedSource }> {
  const key = FEED_KEY_PREFIX + query;
  // Both at once, so a working feed costs no extra latency for the KV read.
  const [live, saved] = await Promise.all([
    fetchLive(query, deps),
    readSaved(key, deps.store),
  ]);

  if (live !== null) {
    const now = deps.now();
    if (deps.store && (!saved || now - saved.savedAt >= REFRESH_AFTER_MS)) {
      const value: Saved = { savedAt: now, xml: live };
      deps.defer(
        deps.store
          .put(key, JSON.stringify(value), { expirationTtl: SAVED_TTL_SECONDS })
          .catch((error) =>
            console.warn(`[youtube] could not save the feed: ${key}`, error),
          ),
      );
    }
    return { xml: live, source: "live" };
  }

  if (saved) {
    const hours = Math.round((deps.now() - saved.savedAt) / 3_600_000);
    console.warn(`[youtube] serving the saved copy (${hours} h old): ${query}`);
    return { xml: saved.xml, source: "saved" };
  }

  return { xml: "", source: "none" };
}

export const SHORT_KEY_PREFIX = "youtube-short:";

/**
 * Whether a video is a Short, with the answer kept once known.
 *
 * `/shorts/<id>` answers 200 for a Short and redirects anything else to
 * `/watch`. Any other status says nothing, and that matters more now that the
 * saved feeds keep videos in the row during an outage: the same outage answers
 * this check with 503, and reading that as "long form" would let a Short in.
 * Whether a video is a Short never changes, so the first real answer is kept
 * and used whenever YouTube gives no answer. With no answer ever, it is long
 * form, as before.
 */
export async function classifyShort(
  id: string,
  deps: Pick<FeedDeps, "store" | "defer"> & {
    fetchShort: (id: string) => Promise<Response>;
  },
): Promise<boolean> {
  const key = SHORT_KEY_PREFIX + id;
  const [status, saved] = await Promise.all([
    deps
      .fetchShort(id)
      .then((res) => res.status)
      .catch(() => 0),
    deps.store
      ? deps.store.get(key).catch(() => null)
      : Promise.resolve(null),
  ]);

  const known =
    status === 200 ? true : status >= 300 && status < 400 ? false : null;
  if (known === null) return saved === "1";

  const value = known ? "1" : "0";
  if (deps.store && saved !== value) {
    deps.defer(
      deps.store
        .put(key, value, { expirationTtl: SAVED_TTL_SECONDS })
        .catch((error) =>
          console.warn(`[youtube] could not save the Short check: ${key}`, error),
        ),
    );
  }
  return known;
}
