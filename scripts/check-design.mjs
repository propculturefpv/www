/**
 * Checks the visual identity in `src/styles/global.css`.
 *
 * The identity is sampled from the badge in `src/assets/logo.png`: a burnt
 * orange ring, bone lettering, a near black field. Before it existed the site
 * was Tailwind's factory `sky` on `slate`, which is a cold blue nobody chose,
 * and roughly a thousand colour utilities had to be rewritten to get here.
 * That history is the reason for this file: the failure mode is not a broken
 * page, it is one new section written in `slate-900` that nobody notices until
 * the site is two palettes again.
 *
 * Four things are worth a script.
 *
 * One: a stock Tailwind palette class appearing anywhere in `src/`. The brand
 * scales are the only ones that exist and a stock class is always a mistake,
 * but it renders perfectly, so nothing else will ever catch it.
 *
 * Two: contrast. Every pair below is a combination the site actually ships,
 * and the ratios are computed from the tokens as they are written in the CSS
 * rather than copied here, so editing a swatch re-tests it instead of
 * silently invalidating a number in a comment.
 *
 * Three: the hover trap. A primary button is white on `rust-500`, and the
 * obvious hover is one step lighter, the way `sky-500` went to `sky-400`. On
 * this palette that is 3.13:1 and fails AA. The primary action must darken.
 *
 * Four: a font class that nothing defines. `Layout.astro` carried
 * `font-humanist` for months; no such utility existed in Tailwind or in this
 * project, so every page on the site rendered in the browser's default UI
 * font and looked close enough to styled that nobody checked. Each font
 * variable in the theme is now matched against the families actually
 * configured in `astro.config.mjs`.
 *
 * No server needed.
 */

import { readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const css = readFileSync(join(root, "src/styles/global.css"), "utf8");
const astroConfig = readFileSync(join(root, "astro.config.mjs"), "utf8");

let passed = 0;
let failed = 0;

function ok(what, detail = "") {
  passed += 1;
  console.log(`  ok   ${what}${detail ? `  (${detail})` : ""}`);
}

function bad(what, detail = "") {
  failed += 1;
  console.log(` FAIL  ${what}${detail ? `  (${detail})` : ""}`);
}

/** Every `--color-*` in the theme block, read out of the stylesheet. */
function themeColors() {
  const colors = new Map();
  for (const m of css.matchAll(/--color-([a-z0-9-]+):\s*(#[0-9a-fA-F]{6})\s*;/g)) {
    colors.set(m[1], m[2].toLowerCase());
  }
  return colors;
}

/** WCAG 2.1 relative luminance and contrast. */
function luminance(hex) {
  const channels = [1, 3, 5]
    .map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
}

function contrast(a, b) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/** Every file that can carry a class name. */
function sourceFiles(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) out.push(...sourceFiles(path));
    else if (/\.(astro|ts|tsx|mjs|js|md)$/.test(name)) out.push(path);
  }
  return out;
}

const colors = themeColors();

console.log("The palette is defined and comes off the badge");
// The three anchors, sampled from logo.png. If one of these moves the site is
// no longer wearing its own patch, which is a decision and not a tweak.
const anchors = [
  ["rust-500", "#b84018", "the ring"],
  ["ink-950", "#151615", "the field"],
  ["bone", "#e8e0d0", "the lettering"],
];
for (const [token, expected, what] of anchors) {
  const actual = colors.get(token);
  actual === expected
    ? ok(`${token} is ${what}`, expected)
    : bad(`${token} is ${what}`, `got ${actual ?? "nothing"}, wanted ${expected}`);
}

// A scale with a hole in it fails as a missing class, which Tailwind renders
// as no colour at all rather than as an error.
const SHADES = [50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950];
for (const scale of ["rust", "ink", "danger", "signal"]) {
  const missing = SHADES.filter((s) => !colors.has(`${scale}-${s}`));
  missing.length === 0
    ? ok(`${scale} is a complete scale`, "50 through 950")
    : bad(`${scale} is a complete scale`, `missing ${missing.join(", ")}`);
}

console.log("\nNo stock Tailwind palette survives anywhere in src/");
// `bone` has no numeric shades, so it is matched on its own.
const STOCK = [
  "slate", "gray", "zinc", "neutral", "stone", "red", "orange", "amber",
  "yellow", "lime", "green", "emerald", "teal", "cyan", "sky", "blue",
  "indigo", "violet", "purple", "fuchsia", "pink", "rose",
];
const stockClass = new RegExp(`-(${STOCK.join("|")})-\\d{2,3}\\b`, "g");
const offenders = [];
for (const file of sourceFiles(join(root, "src"))) {
  if (file.endsWith("global.css")) continue;
  const text = readFileSync(file, "utf8");
  for (const [index, line] of text.split("\n").entries()) {
    for (const hit of line.matchAll(stockClass)) {
      offenders.push(`${relative(root, file)}:${index + 1} ${hit[0].slice(1)}`);
    }
  }
}
offenders.length === 0
  ? ok("every colour on the site is a brand colour")
  : bad(
      "every colour on the site is a brand colour",
      `${offenders.length} stock class(es): ${offenders.slice(0, 5).join(", ")}${offenders.length > 5 ? ", ..." : ""}`,
    );

console.log("\nEverything the site ships meets WCAG AA (4.5:1)");
// Each pair is a combination that appears on a real page. White is here
// because the primary button and the dark surfaces use it directly.
const WHITE = "#ffffff";
const pairs = [
  ["body copy on the light surface", colors.get("ink-600"), colors.get("ink-50")],
  ["headings on the light surface", colors.get("ink-900"), colors.get("ink-50")],
  ["muted copy on the dark surface", colors.get("ink-400"), colors.get("ink-950")],
  ["body copy on the dark surface", colors.get("ink-300"), colors.get("ink-950")],
  ["bone on the dark surface", colors.get("bone"), colors.get("ink-950")],
  ["a link on the light surface", colors.get("rust-600"), colors.get("ink-50")],
  ["a link on the dark surface", colors.get("rust-400"), colors.get("ink-950")],
  ["the primary button", WHITE, colors.get("rust-500")],
  ["the primary button, hovered", WHITE, colors.get("rust-600")],
  ["an error banner, light", colors.get("danger-700"), colors.get("danger-50")],
  ["an error banner, dark", colors.get("danger-300"), colors.get("danger-950")],
  // The footer is always dark in both themes, so it is its own surface and
  // `ink-900` is not covered by any of the `ink-950` pairs above. The beacon
  // chip's count sits on it, and `ink-500` there is 3.60:1.
  ["the footer's muted type", colors.get("ink-400"), colors.get("ink-900")],
  ["the warning callout, light", colors.get("signal-900"), colors.get("signal-50")],
  ["the warning callout, dark", colors.get("signal-200"), colors.get("ink-950")],
];
for (const [what, fg, bg] of pairs) {
  if (!fg || !bg) {
    bad(what, "a token in this pair is missing from the theme");
    continue;
  }
  const ratio = contrast(fg, bg);
  ratio >= 4.5
    ? ok(what, `${ratio.toFixed(2)}:1`)
    : bad(what, `${ratio.toFixed(2)}:1, wanted 4.5:1 — ${fg} on ${bg}`);
}

console.log("\nThe primary action darkens on hover, it never lightens");
// Stated as the thing that is actually true of the colours rather than as a
// rule about class names: white has to stay legible on whatever the hover is.
const hoverLightens = contrast(WHITE, colors.get("rust-400"));
hoverLightens < 4.5
  ? ok("white on rust-400 is known to fail", `${hoverLightens.toFixed(2)}:1, which is why hover goes darker`)
  : bad("white on rust-400 is known to fail", "the scale moved; re-check every button hover");

const lightening = [];
for (const file of sourceFiles(join(root, "src"))) {
  for (const [index, line] of readFileSync(file, "utf8").split("\n").entries()) {
    // A button that paints rust-500 or darker and then hovers to something
    // lighter than it. Only the 400 step is light enough to break, so that is
    // the one worth naming.
    if (/bg-rust-(5|6|7)00/.test(line) && /hover:bg-rust-400/.test(line)) {
      lightening.push(`${relative(root, file)}:${index + 1}`);
    }
  }
}
lightening.length === 0
  ? ok("no button hovers to rust-400")
  : bad("no button hovers to rust-400", lightening.join(", "));

console.log("\nEvery font the theme names is actually configured and shipped");
// The `font-humanist` bug: a utility that nothing defines renders as the
// browser default and looks close enough to deliberate to survive for months.
const fontVars = [...css.matchAll(/--font-[a-z-]+:\s*var\((--font-[a-z0-9-]+)\)/g)].map((m) => m[1]);
fontVars.length > 0
  ? ok("the theme names its faces through CSS variables", fontVars.join(", "))
  : bad("the theme names its faces through CSS variables", "none found");

for (const variable of fontVars) {
  astroConfig.includes(`cssVariable: "${variable}"`)
    ? ok(`${variable} is configured in astro.config.mjs`)
    : bad(`${variable} is configured in astro.config.mjs`, "nothing will define it, so the text falls back to the UI font");
}

// The faces are downloaded at build time and served from our own origin. A
// provider swap that reaches for a CDN at runtime is a privacy change, not a
// styling one, so it should not pass quietly.
/fontProviders\./.test(astroConfig)
  ? ok("the faces are self-hosted at build time")
  : bad("the faces are self-hosted at build time", "no font provider configured");

// Tailwind's own `font-sans` is what `<body>` inherits, so the body face has
// to be bound to it or the humanist never actually renders.
/--font-sans:\s*var\(/.test(css)
  ? ok("the body face is bound to font-sans")
  : bad("the body face is bound to font-sans", "body copy will fall back to the UI font");

console.log(`\n${passed} of ${passed + failed} checks passed.`);
if (failed) {
  console.log(`${failed} failed.`);
  process.exit(1);
}
