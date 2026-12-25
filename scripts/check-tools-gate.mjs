/**
 * Checks the members-only gate on /tools.
 *
 * Three failure modes are worth a script. One: a tool page ships without
 * `prerender = false`, so it is served as a static file and the gate never
 * runs. Nothing about that looks broken - the page works, it is simply
 * public. Two: the gate's path rule drifts and either misses a page or
 * catches something outside /tools. Three: a tool on the open list starts
 * storing something, and strangers can now fill our bucket.
 *
 * The page list is read off the directory rather than written down here, so a
 * tool added next month is covered without anyone remembering this file. A
 * hardcoded list is how the eighth tool ships ungated.
 *
 * No server needed.
 */

import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { OPEN_TOOLS, SIGN_IN_PATH, isGated, safeNext, signInRedirect } from "../src/lib/tools-gate.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const toolsDir = join(root, "src/pages/tools");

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

function is(what, actual, expected) {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  a === e ? ok(what) : bad(what, `got ${a}, wanted ${e}`);
}

console.log("Every page under /tools is server rendered");
const pages = readdirSync(toolsDir).filter((n) => n.endsWith(".astro")).sort();
if (pages.length === 0) bad("there are pages to check");
else ok("found the tool pages", pages.length + ": " + pages.map((p) => p.replace(".astro", "")).join(", "));

for (const page of pages) {
  const src = readFileSync(join(toolsDir, page), "utf8");
  // A prerendered page is served from assets and the gate never sees the
  // request, so this is the assertion that keeps a page from being quietly
  // public. Match the statement, not a comment mentioning it.
  const declared = /^\s*export const prerender = false;?\s*$/m.test(src);
  declared ? ok(`${page} opts out of prerendering`) : bad(`${page} opts out of prerendering`, "no `export const prerender = false`");
}

console.log("\nThe gate covers /tools and nothing else");
for (const p of ["/tools/drop", "/tools/drop/", "/tools/drop/deep/path", "/tools/benchmark", "/tools/new-tool/"]) {
  isGated(p) ? ok(`gated: ${p}`) : bad(`gated: ${p}`);
}
for (const p of ["/", "/account", "/api/auth/discord/start", "/toolsmith", "/toolsy/bench", "/events", "/pilots/1"]) {
  !isGated(p) ? ok(`open: ${p}`) : bad(`open: ${p}`, "the gate caught a path outside /tools");
}

console.log("\nEvery page is either open by name or gated");
for (const name of OPEN_TOOLS) {
  pages.includes(`${name}.astro`) ? ok(`open tool exists: ${name}`) : bad(`open tool exists: ${name}`, "listed in OPEN_TOOLS with no page");
}
for (const page of pages) {
  const name = page.replace(".astro", "");
  const urls = name === "index" ? ["/tools", "/tools/"] : [`/tools/${name}`, `/tools/${name}/`];
  const open = OPEN_TOOLS.includes(name);
  for (const url of urls) {
    isGated(url) !== open ? ok(`${open ? "open" : "gated"}: ${url}`) : bad(`${open ? "open" : "gated"}: ${url}`);
  }
}
isGated("/tools/drop") ? ok("Clip Drop stays gated") : bad("Clip Drop stays gated", "it uploads to our bucket");

console.log("\nNo open tool stores anything");
// An open page may ask who is signed in, and nothing else of ours. Anything
// else under /api is a route that keeps something, and the lib modules below
// are the clients for those routes. Checked on the page source, which is
// where a tool reaches for them.
const STORING = [/\/api\/(?!auth\/me\b)/, /lib\/clips\//, /lib\/hangar\//, /lib\/invites\//, /lib\/auth\//];
for (const name of OPEN_TOOLS) {
  const file = join(toolsDir, `${name}.astro`);
  let src;
  try {
    src = readFileSync(file, "utf8");
  } catch {
    continue;
  }
  const hit = STORING.find((re) => re.test(src));
  hit ? bad(`${name} stores nothing`, `matches ${hit}; take it off OPEN_TOOLS`) : ok(`${name} stores nothing`);
}

console.log("\nThe redirect sends them somewhere useful, and back");
is("it points at the sign-in page", signInRedirect("/tools/fleet").split("?")[0], SIGN_IN_PATH);
is("carrying where they were going", new URL(signInRedirect("/tools/fleet"), "https://x").searchParams.get("next"), "/tools/fleet");
is("a path with a query survives intact", new URL(signInRedirect("/tools/fleet?dump=1"), "https://x").searchParams.get("next"), "/tools/fleet?dump=1");

console.log("\nIt cannot be turned into an open redirect");
for (const hostile of ["//evil.example", "//evil.example/path", "https://evil.example", "http://evil.example", "evil.example", ""]) {
  const got = safeNext(hostile);
  got === null
    ? ok(`refused: ${JSON.stringify(hostile)}`)
    : bad(`refused: ${JSON.stringify(hostile)}`, `let through as ${JSON.stringify(got)}`);
  const redirect = signInRedirect(hostile);
  redirect === SIGN_IN_PATH
    ? ok(`and falls back to ${SIGN_IN_PATH}`)
    : bad(`and falls back to ${SIGN_IN_PATH}`, `got ${redirect}`);
}
for (const fine of ["/tools", "/tools/bench", "/account"]) {
  safeNext(fine) === fine ? ok(`allowed: ${fine}`) : bad(`allowed: ${fine}`);
}

console.log("\nThe sign-in page and the OAuth start apply the same rule");
// Both read a `next` off the query. If either stops refusing a
// protocol-relative path, the gate becomes an open redirect, so assert the
// guard is present in each rather than trusting one of them.
for (const [file, path] of [
  ["account.astro", "src/pages/account.astro"],
  ["discord/start.ts", "src/pages/api/auth/discord/start.ts"],
]) {
  const src = readFileSync(join(root, path), "utf8");
  const guards = src.includes('startsWith("/")') && src.includes('startsWith("//")');
  guards ? ok(`${file} refuses a protocol-relative next`) : bad(`${file} refuses a protocol-relative next`);
}

console.log("\nThe middleware wires the rule up rather than restating it");
const mw = readFileSync(join(root, "src/middleware.ts"), "utf8");
mw.includes('from "./lib/tools-gate.mjs"')
  ? ok("middleware imports the shared rule")
  : bad("middleware imports the shared rule", "a second copy of the rule can drift from this one");
/isGated\s*\(/.test(mw) ? ok("and calls it") : bad("and calls it");
mw.includes("authEnv()") ? ok("and lets a checkout with no auth configured through") : bad("and lets a checkout with no auth configured through");

console.log(`\n${passed} of ${passed + failed} checks passed.`);
if (failed) {
  console.log(`${failed} failed.`);
  process.exit(1);
}
