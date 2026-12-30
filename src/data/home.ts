/**
 * The words on the front page.
 *
 * DRAFT. The revamp brief lists the front page copy as an open item: Nicholas
 * is writing the edit, and this is a stand-in so the layout can be built,
 * reviewed and shipped without waiting on it. Everything here is replaceable
 * without touching `src/pages/index.astro`, which is the entire reason this
 * file exists.
 *
 * `headline` is the exception and is not a draft. It was given in the brief
 * word for word and should not be reworded.
 *
 * Two things to keep in mind when the real copy arrives. The front page has
 * four jobs (say who we are, make a first time pilot feel invited, point at
 * the footage, point at the next session) and a paragraph that does none of
 * them is a paragraph to cut. And nothing here may use an em-dash.
 */

export const home = {
  /**
   * The `<title>`, which is deliberately not the headline.
   *
   * Layout prefixes the club's name, so using the headline here produced
   * "Prop Culture Flight Club | We build together. We fly together. We repair
   * together.", which is 82 characters and gets cut off in every search result
   * it appears in. The headline is for the page; this is for the tab and the
   * result.
   */
  title: "Denver FPV Crew",

  /**
   * Given in the brief, and shortened by Nicholas on 2026-11-15.
   *
   * It was "We build together. We fly together. We repair together.", three
   * sentences that land "together" three times. The anaphora reads well out
   * loud and is a lot of weight on a page that then says the same thing again
   * in the lede. This is the same sentence with two of the three repeats
   * taken out. `/about` uses it as its H1 and must be changed with it.
   */
  headline: "We build, fly, and repair together.",

  /** Over the headline, small and uppercase. */
  kicker: "Colorado FPV crew",

  /**
   * One paragraph under the headline. Draft.
   *
   * Two things this paragraph is not allowed to do.
   *
   * It does not claim the crew builds every quad it flies. That was untrue and
   * it argued against /new-to-fpv, which tells a beginner to buy a small ready
   * to fly whoop and put the real money into goggles.
   *
   * And it does not fix that by negation. A draft reading "not everybody here
   * built what they fly, and nobody needs to" was worse than the boast it
   * replaced: it defends against a charge nobody made, which is the apologetic
   * register /how-we-fly was rewritten four times to get out of. The crew is
   * described by what it is, never by what it is not. The range does that work
   * on its own, because whoops and cinelifters are not a thing one person
   * builds and flies alone.
   */
  lede:
    "We're a Colorado FPV crew flying everything from tiny whoops to cinelifters. We dive the buildings downtown, thread quads through spaces nobody expects to see an aircraft, and fix what we fly at the bench together, because a pilot who can fix their own gear is the best kind. If you've never flown, that's the best time to find us.",

  /**
   * The "What We Do" band, which is the STEM mission in four cards. The cards
   * themselves are kept in the brief's list (Build, Code, Fly, Create) and
   * should stay four; a fifth breaks the row at every width.
   */
  whatWeDo: {
    heading: "Build. Code. Fly. Create.",
    lede:
      "A quad is the rare project where electronics, firmware, control theory, aerodynamics and RF all show up at once, on something that leaves the ground at the end of it.",
  },

  /**
   * The band aimed at somebody who has never worn goggles. Draft.
   *
   * The last sentence is Nicholas's, word for word, and the order in it is the
   * argument `/new-to-fpv` is built around: simulator first, hardware later.
   * Do not flip it, and do not soften the invitation back into watching from
   * the side; a newcomer gets the goggles handed to them.
   */
  newcomer: {
    heading: "Never Flown FPV?",
    lede:
      "Then you're exactly who we want at the next session. You don't need a quad, a radio, or any idea what you're doing. Start in the simulator, then join us for a few packs from the pilot's point of view.",
  },

  /**
   * The band over the events list. Draft.
   *
   * This lede sits above both states of that list, so it has to read right
   * whether the calendar has three runs on it or none. Anything posted is a
   * real plan; an empty calendar means the next one is being sorted out in
   * Discord, which is what the empty state below says at length.
   */
  events: {
    heading: "Next Time Out",
    lede:
      "Gear or no gear, come join us. Anything posted here is scheduled, and when nothing is, the next run is coming together in Discord.",
  },

  /** The band over the YouTube grid. Draft. */
  flights: {
    heading: "Recent Flights",
    lede: "What the crew has been putting up lately, from their own channels.",
  },

  /** The band over the two project cards, whose words are in `projects.ts`. Draft. */
  projects: {
    heading: "What We're Building",
    lede: "Things we wanted in our own goggles, so we're making them.",
  },

  /** The closing invitation. Draft. */
  join: {
    heading: "Come Fly With Us",
    lede:
      "Discord is where the next session gets planned, where builds get argued about, and where somebody will tell you what to buy before you waste money on the wrong thing.",
  },
} as const;
