/**
 * The clips the site plays itself, as opposed to the ones it links to on
 * YouTube.
 *
 * There are only ever a couple of these and they are referenced from two
 * pages, so they live here rather than being typed into the markup. The reason
 * that matters: a loop is a file in `public/`, a poster frame, a caption, and a
 * link to the full edit, and getting one of those four wrong is how you end up
 * with a hero that plays silently forever with nowhere to go. Keeping them
 * together means swapping the footage is one edit to one object.
 *
 * Every loop here is muted, autoplaying and looping, which browsers only allow
 * because it is muted. So the loop can never be the only place something is
 * said: it is decoration, the caption carries the words, and `fullUrl` is where
 * somebody goes when the loop makes them want the whole thing.
 */

export interface Loop {
  /** Path under `public/`, served as a static asset. */
  src: string;
  /** Shown before the first frame decodes, and in place of it on a slow link. */
  poster: string;
  /**
   * What the loop shows, in words. Printed under the hero and used as the
   * accessible description, since a muted decorative video says nothing on its
   * own to anybody who cannot see it.
   */
  caption: string;
  /**
   * The full edit this is cut from, where there is one. Optional because not
   * every loop is cut from something: the simulator clip below is a lap in
   * Liftoff and there is no longer version of it to send anybody to. A loop
   * with no `fullUrl` simply renders without the link.
   */
  fullUrl?: string;
  /** What to call that edit on the link to it. */
  fullLabel?: string;
}

/**
 * The front page hero.
 *
 * This was the open item on the revamp brief for months, and `ripping.mp4` is
 * it: the hero now opens downtown rather than on the old general purpose
 * flight loop. Frame 0 is two pilots stood against a wall on a downtown block
 * with the goggle OSD burned in over it, which is the club in one still.
 *
 * Keep it small where you can. This autoplays on a phone on cell data, so the
 * bitrate matters more than the resolution does.
 *
 * `ripping.mp4` is encoded from `ripping.mov` at 1280x720, 59.94fps, two pass
 * at 2900 kbps, no audio track, faststart, 23.62 MiB. The source is 1920x1080
 * 59.94 and 226 MiB with a music bed on it, none of which survives: the loop
 * is muted (browsers only autoplay muted) so the audio track is dropped rather
 * than carried at zero volume. Four notes if you re-encode it.
 *
 * **The cut mixes two sources and that is the look, so it is NOT denoised.**
 * Some of it is analog DVR, 4:3 inside a blurred pillarbox with the OSD burned
 * in, and some is clean 16:9 digital. Denoising would save a good deal of the
 * file and would also sand the grain off the half of it that is supposed to be
 * grainy; a clean version of that footage looks like somebody else's footage.
 *
 * **It is 60fps and that is not a free choice to undo.** The source is a true
 * 59.94, 3995 frames in 66.65 seconds, every one of them distinct. Halving it
 * would throw away real motion, which is the same call the previous hero
 * arrived at from the opposite direction (that one carried about 700 unique
 * frames in 4025 and genuinely lost nothing at 30fps).
 *
 * Which is why this is two pass at a target bitrate rather than CRF. **The
 * ceiling is not a preference: Cloudflare Workers refuses to deploy any single
 * asset over 25 MiB**, and the build fails at the miniflare asset manifest
 * rather than at upload, so you find out locally. 66.6 seconds against 25 MiB
 * is about 3.1 Mbps and no more, which CRF cannot promise, so the rate is set
 * and the quality falls where it falls. If this cut ever needs to be longer,
 * the duration has to come out of the quality, the resolution or the runtime,
 * because there is no fourth option.
 *
 * The poster is frame 0 and must stay frame 0. A poster is what the browser
 * paints until the first frame decodes, so any other frame makes an
 * autoplaying loop visibly jump the moment it starts. A nicer still is not
 * worth it; if the opening frame is weak, re-cut the loop so it opens on
 * something better.
 *
 * `flights.mp4` and its poster are deliberately still in `public/`: the first
 * person clip on /new-to-fpv below is the only thing pointing at them now, and
 * deleting them would leave that page with a dead `src`. They are not dead
 * weight to be swept up, they are that page's footage until it gets its own.
 */
export const heroLoop: Loop = {
  src: "/ripping.mp4",
  poster: "/ripping-poster.jpg",
  // Not "a pack through downtown Denver", even though the cut now opens
  // downtown: it runs on through a school field and a park, so downtown is
  // the first thing in it rather than the whole of it. The caption survived
  // the footage swap for exactly the reason it was written this way in the
  // first place. "The full run" stays gone, since there is no single run to
  // watch.
  caption: "Flights from across the club, flown and filmed by the crew.",
  fullUrl: "https://www.youtube.com/@propculturefpv",
  fullLabel: "More on YouTube",
};

/**
 * The clip on the New to FPV page, which has one job the hero does not: it has
 * to be first person.
 *
 * Somebody who has never worn goggles cannot picture what "you see what the
 * aircraft sees" means from a sentence, and a third person shot of a quad in
 * the air actively works against the point. So this is goggle feed, OSD and
 * all, with nothing cut to a beat.
 *
 * Still the hero file, and that is now a better fit than it was: the club cut
 * is analog goggle DVR with the OSD burned into it, which is literally what a
 * pilot sees. A dedicated first person cut would still be better.
 */
export const firstPersonClip: Loop = {
  src: "/flights.mp4",
  poster: "/flights-poster.jpg",
  caption: "What the pilot sees: live video from the quad, straight to the goggles.",
  fullUrl: "https://www.youtube.com/watch?v=gNx_UEA9sZU",
  fullLabel: "Watch a full flight",
};

/**
 * The clip in the "Learn In The Sim First" section on New to FPV.
 *
 * It is here rather than in the hero or next to "What FPV Is" for one reason:
 * this is simulator footage, and the other two loops are claims about real
 * flying. Dropping a sim lap into the hero would show a visitor something the
 * club does not fly, and putting it next to "you see what the aircraft sees"
 * would illustrate first person view with an aircraft that does not exist.
 * In the simulator section it is the actual subject.
 *
 * It argues the section's point better than the prose can: the OSD, the acro
 * mode and the stick work are the same ones a real quad asks for, which is why
 * twenty hours in there is twenty hours of practice.
 *
 * `sim-flight.mp4` is Liftoff capture, encoded at 1280x720, 59.94fps, CRF 26,
 * no audio, faststart, 13.4 MiB. Note the frame rate, which deliberately
 * breaks with `flights.mp4` next door. The hero is analog DVR carrying about
 * 700 unique frames in 4025, so 30fps costs it nothing. This source is a true
 * constant 59.94 with every frame distinct, and halving it would show as
 * judder on exactly the fast stick work the section is pointing at. A 1080p
 * version exists but needs CRF 29 to fit under the 25 MiB Workers limit, which
 * trades quality for pixels on a clip that never plays full width.
 */
export const simClip: Loop = {
  src: "/sim-flight.mp4",
  poster: "/sim-flight-poster.jpg",
  caption:
    "A lap in the simulator. Same sticks, same acro mode, and nothing to break when it goes wrong.",
};
