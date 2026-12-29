import { env, waitUntil } from "cloudflare:workers";
import { featuredVideos, type FeaturedVideo } from "../data/videos.ts";
import { classifyShort, readFeed, type FeedDeps } from "./youtube-feeds.ts";

export type YouTubeVideo = {
  id: string;
  title: string;
  url: string;
  thumbnail: string;
  published: string;
  /** Channel the video is on, shown under the title. */
  credit: string;
  /** Channel the video is on, as an id. Only used to find our own. */
  channelId: string;
};

/**
 * Nicholas's personal channel, held to one slot because his back catalogue is
 * not what the row is for. The club's own channel is a different one, in FEEDS
 * below, and has no such limit.
 */
const OUR_CHANNEL_ID = "UCRg-cd0XZe9FMVr_3DKGXEw";

/**
 * Feeds that fill "Recent Flights", as query strings for YouTube's Atom feed.
 *
 * The club's channel comes in whole. Nicholas's own videos come in by playlist,
 * so that channel keeps a say in what the site shows. A club member's channel comes in whole: everything they post is
 * club flying, and asking them to keep a playlist tidy on our behalf is not a
 * thing that would keep happening.
 */
const FEEDS = [
  "channel_id=UCyOHU-8nEZYYM69x9EuvRTg", // Prop Culture FPV, the club
  "playlist_id=PLEkOaEkMOS02QiOOQ9rVAmsku1cP5mefu", // Flight Club Reviews
  "playlist_id=PLEkOaEkMOS03EG0PQ8oEJD1MMeN0RjV56", // Freestyle
  "channel_id=UCt2Clt_--5h7PXCq6Q9cCYg", // Guerrilla FPV
  "channel_id=UCCsmdtlEAoH9dQ09HGiYNvg", // MattyFPV
];

/** The five entities an Atom feed escapes. Titles are not ours to control. */
function decode(text: string): string {
  return text
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&");
}

function toVideo(
  id: string,
  title: string,
  published: string,
  credit: string,
  channelId: string,
): YouTubeVideo {
  return {
    id,
    title,
    url: `https://www.youtube.com/watch?v=${id}`,
    thumbnail: `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
    published,
    credit,
    channelId,
  };
}

function parseFeed(xml: string): YouTubeVideo[] {
  return xml
    .split("<entry>")
    .slice(1)
    .map((entry) => {
      const id = entry.match(/<yt:videoId>([^<]+)<\/yt:videoId>/)?.[1] ?? "";
      const title = entry.match(/<title>([^<]+)<\/title>/)?.[1] ?? "";
      const published =
        entry.match(/<published>([^<]+)<\/published>/)?.[1] ?? "";
      // Each entry carries its own author, which is the channel that uploaded
      // the video rather than the owner of the playlist. The feed-level author
      // sits before the first entry and is dropped by the split above.
      const credit =
        entry.match(/<author>\s*<name>([^<]+)<\/name>/)?.[1] ?? "";
      const channelId =
        entry.match(/<yt:channelId>([^<]+)<\/yt:channelId>/)?.[1] ?? "";
      return toVideo(id, decode(title), published, decode(credit), channelId);
    })
    .filter((v) => v.id);
}

// A video is pinned by hand precisely because it is ours and is in none of the
// feeds, so it counts against our one slot like any other video of ours.
function fromFeatured(video: FeaturedVideo): YouTubeVideo {
  return toVideo(
    video.id,
    video.title,
    video.published,
    video.credit,
    OUR_CHANNEL_ID,
  );
}

export async function fetchRecentVideos(limit = 6): Promise<YouTubeVideo[]> {
  // Pinned videos go in first so that a video which is both pinned and in a
  // feed keeps the title we gave it, and so the section still has something in
  // it when the feeds are unreachable.
  const merged: YouTubeVideo[] = featuredVideos.map(fromFeatured);
  const seen = new Set(merged.map((v) => v.id));

  // A feed YouTube will not serve falls back to its last good copy in KV
  // (see youtube-feeds.ts), so a spell of 503s no longer changes the row from
  // one visit to the next. Only a feed with no saved copy is skipped. No KV
  // bound, as in plain `astro dev`, means live or nothing, as before.
  const deps: FeedDeps = {
    fetchFeed: (query) =>
      fetch(`https://www.youtube.com/feeds/videos.xml?${query}`),
    store: env?.CLIPS_KV ?? null,
    defer: (work) => waitUntil(work),
    now: () => Date.now(),
  };
  const feeds = await Promise.all(FEEDS.map((query) => readFeed(query, deps)));
  for (const { xml } of feeds) {
    for (const video of parseFeed(xml)) {
      if (seen.has(video.id)) continue;
      seen.add(video.id);
      merged.push(video);
    }
  }

  if (merged.length === featuredVideos.length) {
    console.warn(
      "[youtube] no feed entries, live or saved. Recent Flights is showing " +
        "only the pinned videos in src/data/videos.ts.",
    );
  }

  // Downtown runs first, then everything else, each half newest first. This
  // is a deliberate departure from "most recent wins": the front page is
  // supposed to open with the flying the crew is actually known for, and a
  // bench video from Tuesday was outranking a downtown dive every time.
  merged.sort(
    (a, b) =>
      Number(isDowntownRun(b)) - Number(isDowntownRun(a)) ||
      new Date(b.published).getTime() - new Date(a.published).getTime(),
  );
  return pickRow(merged, limit);
}

/**
 * Words that mean a video is a downtown run.
 *
 * Matched against the title, which is the only thing a feed entry gives us
 * that says anything about the flying. There is no metadata for "this is a
 * dive through a building": the Atom entry has an id, a title, a date and an
 * author, so the title is it.
 *
 * Kept narrow on purpose. "city" and "street" were in an earlier version of
 * this list and both of them promote half the catalogue, which promotes
 * nothing. Every word here has to be one that a title uses to mean this kind
 * of flying and not something else, so `\bdive\b` is in (a dive is the shot)
 * and "freestyle" is out (true of most of what we post).
 *
 * `\b` on both ends throughout, so "divebomb" and "whooping" match through
 * their stems below but "divergent" does not match "dive".
 */
const DOWNTOWN =
  /\b(downtown|dive|dives|dived|diving|divebomb|whoop|whoops|whooping|rooftop|urban|alley|garage|lodo|larimer|skyline|bando)\b/i;

/**
 * Whether a video goes in the first half of the row.
 *
 * Exported so the ordering is a thing that can be read and argued with rather
 * than a condition buried in a comparator.
 */
export function isDowntownRun(video: YouTubeVideo): boolean {
  return DOWNTOWN.test(video.title);
}

/**
 * Whether a video is a Short. Nothing in the feed says so, so this asks
 * `/shorts/<id>` with a HEAD and keeps the answer; see `classifyShort`.
 */
function isShort(id: string): Promise<boolean> {
  return classifyShort(id, {
    fetchShort: (videoId) =>
      fetch(`https://www.youtube.com/shorts/${videoId}`, {
        method: "HEAD",
        redirect: "manual",
      }),
    store: env?.CLIPS_KV ?? null,
    defer: (work) => waitUntil(work),
  });
}

/**
 * The row itself: up to `limit` videos, newest first, no Shorts, and at most
 * one from OUR_CHANNEL_ID.
 *
 * Both rules are applied in the same pass because they interact. Our newest
 * video might be a Short, and deciding "this is our one" before knowing that
 * would spend the slot on a video that then gets dropped, leaving our channel
 * off its own front page for no reason.
 *
 * Shorts are checked a page at a time rather than all at once. The pool is
 * every video in every feed, and the row is usually settled by the first
 * handful.
 */
async function pickRow(
  videos: YouTubeVideo[],
  limit: number,
): Promise<YouTubeVideo[]> {
  const kept: YouTubeVideo[] = [];
  let keptOurs = false;
  for (let i = 0; i < videos.length && kept.length < limit; i += limit) {
    const batch = videos.slice(i, i + limit);
    const shorts = await Promise.all(batch.map((v) => isShort(v.id)));
    batch.forEach((video, n) => {
      if (shorts[n] || kept.length >= limit) return;
      const ours = video.channelId === OUR_CHANNEL_ID;
      if (ours && keptOurs) return;
      keptOurs ||= ours;
      kept.push(video);
    });
  }
  return kept;
}
