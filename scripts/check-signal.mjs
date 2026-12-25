#!/usr/bin/env node
/**
 * Checks Find The Signal, the beacon hunt in `src/lib/signal/`.
 *
 * A hidden feature is the hardest kind to keep working, because it has no
 * users who will complain. Every page on this site is looked at by somebody
 * every week; the hunt is looked at by whoever happens to be curious, and the
 * ways it breaks are all silent.
 *
 * Four of these matter and the rest are bookkeeping.
 *
 * **An unwinnable hunt.** A beacon added to the registry that no page ever
 * claims cannot be found, so the gate on `/signal` never opens and everybody
 * part way through is stuck for ever with no way to tell whether they have
 * missed something or the site has. So every id in the list has to be claimed
 * by a real `found()` call somewhere in `src/`, and the check greps for it
 * rather than trusting the registry to describe the site.
 *
 * **A renamed id.** The ids are in localStorage on other people's machines.
 * Renaming one is a silent reset of everybody's progress, which is why the
 * list below is written out by hand here: a rename has to be a decision, and
 * it has to be made twice.
 *
 * **The phrase.** List order is word order, so reordering the array rewrites
 * the prize into a sentence nobody checked. The expected phrase is asserted
 * here, where a reader hunting the site will not stumble over it.
 *
 * **The hidden term's triggers.** The glossary reveals it when the search box
 * holds a prefix of one of its tokens. A token like "the" or "and" would mean
 * the hidden entry appears for an ordinary search, which spends the egg on
 * nothing and makes the page look buggy.
 *
 * No server, no browser, no build.
 *
 *   node scripts/check-signal.mjs
 */

import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";

import {
  BEACONS,
  PHRASE,
  SIGNAL_CHANNEL,
  STORAGE_KEY,
  isComplete,
} from "../src/lib/signal/beacons.ts";
import { hiddenTerm, glossary } from "../src/data/glossary.ts";
import { BANDS, exactDuplicates } from "../src/lib/frequencies/bands.mjs";
import { isUnlistedPath } from "../src/lib/signal/unlisted.mjs";

const root = new URL("..", import.meta.url).pathname;

let checks = 0;
let failures = 0;

function check(label, cond, detail = "") {
  checks += 1;
  if (cond) console.log(`  ok    ${label}`);
  else {
    failures += 1;
    console.error(`  FAIL  ${label}${detail ? `  (${detail})` : ""}`);
  }
}

const eq = (label, got, want) =>
  check(label, got === want, `got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);

const read = (path) => readFileSync(join(root, path), "utf8");

/** Every file under src/ that could hold a claim. */
function sourceFiles(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) out.push(...sourceFiles(path));
    else if (/\.(astro|ts|mjs|js)$/.test(name)) out.push(path);
  }
  return out;
}

const sources = sourceFiles(join(root, "src")).map((path) => ({
  path: relative(root, path),
  text: readFileSync(path, "utf8"),
}));

console.log("The beacon ids are the ones already on people's machines");
// Written out by hand. These strings are in localStorage under `pc.signal` on
// the machine of everybody who has ever played, so a rename resets them all.
const IDS = ["scan", "foxhunt", "static", "range", "log"];
eq("the registry holds five beacons", BEACONS.length, IDS.length);
for (const id of IDS) {
  check(`"${id}" is still a beacon`, BEACONS.some((b) => b.id === id));
}
check(
  "no beacon id was added without updating this check",
  BEACONS.every((b) => IDS.includes(b.id)),
  BEACONS.map((b) => b.id).filter((id) => !IDS.includes(id)).join(", "),
);
eq("the storage key is unchanged", STORAGE_KEY, "pc.signal");
check(
  "the ids are unique",
  new Set(BEACONS.map((b) => b.id)).size === BEACONS.length,
);

console.log("\nEvery beacon is findable, and says so when it lands");
for (const beacon of BEACONS) {
  // The real failure mode for the whole feature: a beacon in the list that no
  // page can give you. The hunt would be unwinnable and nothing would say so.
  const claimed = sources.filter(
    (f) =>
      f.text.includes(`found("${beacon.id}")`) ||
      f.text.includes(`found('${beacon.id}')`),
  );
  check(
    `${beacon.id} is claimed by a page`,
    claimed.length > 0,
    "no found() call anywhere in src/, so this beacon cannot be found",
  );
  check(`${beacon.id} has a riddle`, beacon.where.trim().length > 20);
  check(`${beacon.id} has an OSD line`, beacon.heard.trim().length > 0);
  check(
    `${beacon.id}'s OSD line is upper case`,
    beacon.heard === beacon.heard.toUpperCase(),
    "the osd utility is uppercase, so a lower case string renders wrong",
  );
}

console.log("\nThe riddles hint and never instruct");
for (const beacon of BEACONS) {
  // A riddle naming the selector, the file or the click count is a manual.
  const gives = [
    "data-signal",
    "localStorage",
    ".astro",
    "click three",
    "tap three",
    "three times",
    "pc.listen",
  ].filter((s) => beacon.where.toLowerCase().includes(s.toLowerCase()));
  check(
    `${beacon.id} does not hand over the answer`,
    gives.length === 0,
    gives.join(", "),
  );
}

console.log("\nThe phrase is what the beacons spell, in order");
eq("the assembled phrase", PHRASE, "we all fly better together");
check(
  "it is a usable ELRS binding phrase",
  /^[a-z]+( [a-z]+)+$/.test(PHRASE),
  "a phrase is typed on a radio, so no capitals and no punctuation",
);
eq("one word per beacon", PHRASE.split(" ").length, BEACONS.length);

console.log("\nThe gate opens on all five and not on four");
check("all five opens it", isComplete(IDS));
for (const id of IDS) {
  check(
    `without ${id} it stays shut`,
    !isComplete(IDS.filter((other) => other !== id)),
  );
}
check(
  "a stale id does not pad the tally",
  !isComplete([...IDS.slice(0, 4), "a-beacon-from-an-older-deploy"]),
  "an id this build does not know about must not count towards the total",
);

console.log("\nThe hidden channel is a real channel");
// Derived from Betaflight's own table rather than compared against a second
// copy of it, which is the rule src/lib/frequencies/ already follows.
const band = BANDS.find((b) => b.letter === SIGNAL_CHANNEL.band);
check(`band ${SIGNAL_CHANNEL.band} exists`, Boolean(band));
eq(
  `${SIGNAL_CHANNEL.band}${SIGNAL_CHANNEL.channel} is the frequency the footer prints`,
  band?.freqs[SIGNAL_CHANNEL.channel - 1],
  SIGNAL_CHANNEL.mhz,
);
check(
  "it is the channel another factory band sits on top of",
  exactDuplicates().some((d) => d.mhz === SIGNAL_CHANNEL.mhz),
  "the collision is the joke, so if the table no longer has one, pick another channel",
);

console.log("\nThe hidden glossary term is not in the glossary");
check(
  "it is not a member of the published list",
  !glossary.some((t) => t.term.toLowerCase() === hiddenTerm.term.toLowerCase()),
  "it would land in the counts, the category sections and the JSON-LD",
);
check("it has a definition worth finding", hiddenTerm.definition.length > 120);
check(
  "it carries no category",
  !("category" in hiddenTerm),
  "a category would send it through sectionHit and into a section",
);

console.log("\nAn ordinary search does not reveal it");
// Matching is prefix-of-token, so the risk is a token that a common word is
// the start of. Each of these is a word somebody types into a glossary.
const COMMON = ["the", "and", "for", "that", "with", "you", "are", "not", "how"];
for (const word of COMMON) {
  const hit = hiddenTerm.tokens.filter((t) => t.startsWith(word));
  check(`"${word}" reveals nothing`, hit.length === 0, `matches ${hit.join(", ")}`);
}
check(
  "no token is shorter than the three character floor",
  hiddenTerm.tokens.every((t) => t.length >= 3),
  "the page will not search under three characters, so a shorter token is dead",
);
check(
  "the glossary page gets its tokens from the data file",
  read("src/pages/glossary.astro").includes("hiddenTerm.tokens"),
  "a second copy of the trigger list is a second thing to get wrong",
);

console.log("\n/signal is hidden, and only /signal");
check("the sitemap leaves it out", isUnlistedPath("/signal"));
check("a trailing slash is the same page", isUnlistedPath("/signal/"));
check(
  "a page named after it is still published",
  !isUnlistedPath("/signal-boost"),
  "the match must be the whole path, not a prefix",
);
check(
  "the page carries noindex",
  /noindex/.test(read("src/pages/signal.astro")),
);
// Two things link to the board and both belong to the hunt: the corner
// readout, which appears once somebody holds a beacon, and the footer chip,
// which appears only while nobody does. A third link, in the nav or the
// sitemap or a page's body copy, is how the board stops being a reward and
// becomes a menu item.
const ENTRY_POINTS = [
  "src/components/SignalHunt.astro",
  "src/components/Footer.astro",
  "src/pages/signal.astro",
];
const linkers = sources
  .filter((f) => !ENTRY_POINTS.includes(f.path))
  .filter((f) => f.text.includes('href="/signal"'))
  .map((f) => f.path);
check(
  "only the hunt's own two entry points link to the board",
  linkers.length === 0,
  linkers.join(", "),
);
check(
  "the nav does not",
  !read("src/components/Nav.astro").includes("/signal"),
  "the nav is the one place a link would end the hunt outright",
);

console.log("\nThe chip invites, and then gets out of the way");
const footer = read("src/components/Footer.astro");
const hunt = read("src/components/SignalHunt.astro");
check(
  "the footer carries a chip",
  footer.includes("data-signal-chip"),
  "without it the hunt is reachable only by accident",
);
check(
  "it ships hidden",
  /data-signal-chip[\s\S]{0,400}?class="[^"]*\bhidden\b/.test(footer),
  "rendered visible, it flashes 0/5 at somebody mid-hunt on every page load",
);
check(
  "the hunt is what reveals it",
  hunt.includes("[data-signal-chip]"),
  "the tally decides whether the chip is shown, and the tally lives in SignalHunt",
);
check(
  "it says how many there are",
  new RegExp(`0/${BEACONS.length}`).test(footer),
  "the count is the invitation: a definite end you have not started",
);
check(
  "robots.txt points at the sitemap and blocks nothing",
  (() => {
    const robots = read("public/robots.txt");
    return /^Sitemap:\s*https:/m.test(robots) && !/^Disallow:/m.test(robots);
  })(),
);

console.log("\nThe hunt stays on the reader's machine");
for (const file of ["src/components/SignalHunt.astro", "src/pages/signal.astro"]) {
  const text = read(file);
  check(
    `${file} makes no request`,
    !/\bfetch\s*\(/.test(text),
    "the tally is localStorage on purpose: a hunt that reports home is a tracker with a story",
  );
}

console.log("\nMotion is behind prefers-reduced-motion");
// Analog snow is a flashing high contrast pattern, which is the exact thing
// this query exists to turn off. Every file the hunt animates in has to
// honour it, and `global.css` is on the list because the blinking pip moved
// there once the footer chip needed one too.
for (const file of [
  "src/components/Footer.astro",
  "src/components/SignalHunt.astro",
  "src/styles/global.css",
]) {
  const text = read(file);
  check(
    `${file} honours it`,
    text.includes("prefers-reduced-motion"),
    "the burst, the blink and the toast all animate, so each needs an off switch",
  );
}
check(
  "the pip is defined once, not copied into a component",
  !read("src/components/SignalHunt.astro").includes("@keyframes signal-blink") &&
    read("src/styles/global.css").includes("@keyframes signal-blink"),
  "two scoped copies of the blink is two places to edit when it is too fast",
);

console.log(`\n${checks - failures} of ${checks} checks passed.`);
if (failures) {
  console.log(`${failures} failed.`);
  process.exit(1);
}
