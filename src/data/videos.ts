/**
 * Videos pinned into "Recent Flights" by hand.
 *
 * Almost nothing needs to be here. The section is fed by the YouTube feeds in
 * `src/lib/youtube.ts`, and a video in one of those carries its own title,
 * date and credit. This file is for a video that belongs on the front page but
 * is in none of them, which in practice means one of ours that has not been
 * added to a playlist yet.
 *
 * `published` is the upload time in UTC, because the merged list is sorted by
 * it. Everything else about a video (thumbnail, watch URL) is derived from the
 * id, so an entry is four facts.
 */

export interface FeaturedVideo {
  /** YouTube video id, the part after `watch?v=`. */
  id: string;
  title: string;
  /** Upload time, UTC, ISO 8601. */
  published: string;
  /**
   * Channel the video is on, spelled the way that channel spells it. Feed
   * videos take this from the entry's own author, so the two agree.
   */
  credit: string;
}

export const featuredVideos: FeaturedVideo[] = [
  {
    id: "Vta0UfrfV94",
    title: "Cinematic Colorado FPV: Nederland and Boulder Creek",
    published: "2026-11-26T18:15:11Z",
    credit: "Nicholas Young",
  },
];
