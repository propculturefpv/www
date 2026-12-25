#!/usr/bin/env node
/**
 * Checks the admin console: the gate on /admin, and the reads behind it.
 *
 * Four failure modes are worth a script, and they are not the ones a build
 * catches.
 *
 *   1. A panel ships without `export const prerender = false`, so it is served
 *      as a static file and the middleware never sees the request. Nothing
 *      looks broken: the page renders, with whatever the build machine could
 *      read, for anybody who guesses the URL. This is the same scar
 *      `check-tools-gate.mjs` carries, and it is worse here.
 *
 *   2. The allowlist stops failing closed. An empty ADMIN_MEMBER_IDS has to
 *      mean "no admins"; the day it means "everyone signed in" is the day a
 *      secret fails to deploy and the whole club gets the console.
 *
 *   3. The path rule drifts, either missing a panel or catching a page that
 *      has nothing to do with /admin.
 *
 *   4. A panel stops checking for itself. The middleware is the gate, but each
 *      page asks again, so a regression in one does not open everything.
 *
 * The page list is read off the directory rather than written down here, so a
 * panel added next month is covered without anyone remembering this file. The
 * store's statements run against real SQLite (node:sqlite) with the real
 * migrations applied, so no server, no Workers runtime, no wrangler.
 *
 *   node scripts/check-admin.mjs
 */

import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";

import {
  ADMIN_ROOT,
  ADMIN_SECTIONS,
  isAdmin,
  isAdminPath,
  mayRemove,
  parseAdminIds,
  sectionHref,
} from "../src/lib/admin/gate.mjs";
import { isGated } from "../src/lib/tools-gate.mjs";
import { clipIdFromKey } from "../src/lib/admin/clips.ts";
import { ago, bytes, duration } from "../src/lib/admin/format.ts";
import {
  firstLine,
  inviteState,
  listCollections,
  listInvites,
  listMembers,
  listProfiles,
  listQuarantine,
  overview,
} from "../src/lib/admin/store.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const adminPagesDir = join(root, "src/pages/admin");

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

function check(what, cond, detail = "") {
  cond ? ok(what) : bad(what, detail);
}

function is(what, actual, expected) {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  a === e ? ok(what) : bad(what, `got ${a}, wanted ${e}`);
}

/* --------------------------------------------------------- the D1 shim */

/**
 * Just enough of the D1 binding to run the store's real statements against
 * node:sqlite. Lifted from `check-pilots.mjs`, and for the same reason: this
 * is a shim for the interface, not for the behaviour under test. Every SQL
 * string, bound parameter and result mapping below is the store's own.
 */
function d1(sqlite) {
  const statement = (sql, params) => ({
    bind: (...next) => statement(sql, next),
    first: async () => sqlite.prepare(sql).get(...params) ?? null,
    all: async () => ({ results: sqlite.prepare(sql).all(...params), success: true }),
    run: async () => {
      const result = sqlite.prepare(sql).run(...params);
      return { success: true, meta: { changes: Number(result.changes) } };
    },
    __sql: sql,
    __params: params,
  });

  return {
    prepare: (sql) => statement(sql, []),
    batch: async (statements) =>
      statements.map((s) => {
        const prepared = sqlite.prepare(s.__sql);
        if (/^\s*select/i.test(s.__sql)) {
          return { results: prepared.all(...s.__params), success: true };
        }
        const result = prepared.run(...s.__params);
        return { success: true, meta: { changes: Number(result.changes) } };
      }),
  };
}

/** Every migration, because the console reads across all of them. */
const SCHEMA = readdirSync(join(root, "migrations"))
  .filter((n) => n.endsWith(".sql"))
  .sort();

function freshDb() {
  const sqlite = new DatabaseSync(":memory:");
  for (const name of SCHEMA) {
    sqlite.exec(readFileSync(join(root, "migrations", name), "utf8"));
  }
  return { db: d1(sqlite), sqlite };
}

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/* ------------------------------------------------- 1. the allowlist rule */

console.log("The allowlist fails closed");
// The single most important assertion in this file. Everything else is a
// convenience; this is the difference between an admin console and a public
// page that lists every member.
for (const empty of [[], parseAdminIds(""), parseAdminIds(undefined), parseAdminIds("  ,  , ")]) {
  check(
    `an empty allowlist admits nobody (${JSON.stringify(empty)})`,
    !isAdmin(empty, "member-1"),
    "an unset ADMIN_MEMBER_IDS must mean no admins, never everyone",
  );
}
check("a null allowlist admits nobody", !isAdmin(null, "member-1"));
check("an undefined allowlist admits nobody", !isAdmin(undefined, "member-1"));
check("a non-list admits nobody", !isAdmin("member-1", "member-1"));

const ids = parseAdminIds(" aaa , bbb,,ccc ");
is("the secret parses into trimmed ids", ids, ["aaa", "bbb", "ccc"]);
check("an id on the list is an admin", isAdmin(ids, "bbb"));
check("an id not on the list is not", !isAdmin(ids, "bbbb"));
check("an empty member id is never an admin", !isAdmin(ids, ""));
check("a missing member id is never an admin", !isAdmin(ids, undefined));
// A near miss, because `includes` is exact and has to stay that way: a
// prefix or substring match would make "aa" an admin.
check("matching is exact, not a prefix", !isAdmin(ids, "aa"));

console.log("\nAdmins cannot be removed, by anybody, including themselves");
// The club runs three admins and none of them may take another out. Today
// nothing in the console could: the allowlist is a deployment secret rather
// than a table, and the site has never kicked or banned anybody. The rule is
// written down anyway, because the bot token already holds "Ban Members" and
// the day a button reaches for it is the day this has to be true.
const three = parseAdminIds("nicholas-id,dani-id,matt-id");
for (const target of three) {
  check(`an admin is not a valid target: ${target}`, !mayRemove(three, target));
}
check("including the one doing the asking", !mayRemove(three, "nicholas-id"));
check("an ordinary member is a valid target", mayRemove(three, "some-member-id"));
check("an empty target is refused", !mayRemove(three, ""));
check("a missing target is refused", !mayRemove(three, undefined));
// With no allowlist nobody is an admin, so this reads "anybody is removable".
// It is the one case where the rule and the gate disagree about direction,
// and it is safe only because an empty allowlist means nobody can open the
// console to ask in the first place.
check(
  "with no admins configured the rule has nobody to protect",
  mayRemove([], "anybody"),
  "harmless only because an empty allowlist means nobody can reach a console action at all",
);

console.log("\nAnd nothing in the site can remove a member in the first place");
// This is the assertion that makes the rule above more than a comment. If
// somebody adds a remove-member or ban-from-Discord route, this trips, and
// whoever wrote it has to come and read `mayRemove`.
const siteFiles = [];
(function walk(dir) {
  for (const name of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, name.name);
    if (name.isDirectory()) walk(path);
    else if (/\.(astro|ts|mjs)$/.test(name.name)) siteFiles.push(path);
  }
})(join(root, "src"));

const REMOVAL = [
  /DELETE\s+FROM\s+members/i,
  // The Discord endpoints that take somebody out of the guild. The bot token
  // has the permission; the website has never used it.
  /guilds\/[^"'`\s]*\/(members|bans)\//,
];
const removers = [];
for (const file of siteFiles) {
  const text = readFileSync(file, "utf8");
  for (const re of REMOVAL) if (re.test(text)) removers.push(`${file.slice(root.length + 1)} (${re})`);
}
check(
  "no route removes a member or bans from the guild",
  removers.length === 0,
  `${removers.join(", ")} - if this is deliberate it must refuse an admin target via mayRemove()`,
);
check(
  "and nothing writes the allowlist",
  !siteFiles.some((f) =>
    /ADMIN_MEMBER_IDS\s*=(?!=)/.test(readFileSync(f, "utf8").replace(/^\s*\*.*$/gm, "")),
  ),
  "the allowlist is a deployment secret; a page that writes it is a page that can boot an admin",
);

console.log("\nOne parser, so the console and the revoke endpoint agree");
const invitesSrc = readFileSync(join(root, "src/lib/invites/store.ts"), "utf8");
check(
  "invites/store.ts uses the shared parser",
  invitesSrc.includes("parseAdminIds"),
  "a second copy of the split/trim can drift from the console's",
);
check(
  "and has no parser of its own left",
  !/ADMIN_MEMBER_IDS\s*\?\?\s*""\s*\)?\s*\n?\s*\.split/.test(invitesSrc),
  "the inline split is still there",
);

/* ------------------------------------------------------ 2. the path rule */

console.log("\nThe gate covers /admin and nothing else");
for (const p of ["/admin", "/admin/", "/admin/members", "/admin/clips/", "/admin/deep/path"]) {
  check(`gated: ${p}`, isAdminPath(p));
}
// The whole reason the rule is anchored on the segment. A bare
// startsWith("/admin") swallows every one of these, and the symptom is an
// unrelated page 404ing for everybody who is not an admin.
for (const p of ["/", "/administration", "/admins", "/adminx", "/tools", "/about", "/pilots/1"]) {
  check(`open: ${p}`, !isAdminPath(p), "the gate caught a path outside /admin");
}
check("a non-string path is not gated", !isAdminPath(undefined));

console.log("\nThe two gates do not overlap");
check("the tools gate ignores /admin", !isGated("/admin"));
check("the admin gate ignores /tools/drop", !isAdminPath("/tools/drop"));

/* ------------------------------------------- 3. the pages and the nav */

console.log("\nEvery panel is server rendered and checks for itself");
/**
 * Every .astro under src/pages/admin, nested ones included.
 *
 * This used to be a flat `readdirSync`, which was right while every panel was
 * a single file at the top level and quietly wrong the moment one was not:
 * `admin/pilots/[id].astro` is as much an admin page as `admin/pilots.astro`,
 * it reads and now writes another member's rows, and a flat listing skipped
 * every one of the gate checks below for it. The walk is the fix, and it
 * matters more than it looks: the whole point of reading the list off the
 * directory rather than out of a literal is that a page added later is covered
 * without anybody remembering this file.
 */
function astroPagesUnder(dir, prefix = "") {
  const found = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const name = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) found.push(...astroPagesUnder(join(dir, entry.name), name));
    else if (entry.name.endsWith(".astro")) found.push(name);
  }
  return found.sort();
}

const pages = astroPagesUnder(adminPagesDir);
check("there are panels to check", pages.length > 0);
// A page whose filename is a parameter is a detail page rather than a section,
// so it is held to every gate check below and excused only from the nav.
const isDynamic = (page) => page.includes("[");
check("the nested pilot editor is in the list", pages.includes("pilots/[id].astro"));

for (const page of pages) {
  const src = readFileSync(join(adminPagesDir, page), "utf8");

  // A prerendered page is served from assets and the middleware never sees
  // the request. On /tools that is a membership leak; here it is the roster.
  check(
    `${page} opts out of prerendering`,
    /^\s*export const prerender = false;?\s*$/m.test(src),
    "no `export const prerender = false`",
  );

  // Defence in depth: the middleware is the gate, and this is what still
  // holds if somebody edits the gate without knowing this page exists.
  check(
    `${page} checks admin itself`,
    src.includes("checkAdmin(Astro.request)") && src.includes("adminRefusal("),
    "a panel that trusts the middleware alone",
  );

  // The refusal has to be returned, not computed and dropped.
  check(
    `${page} returns the refusal`,
    /if \(gate\.state !== "admin"\) return adminRefusal\(/.test(src),
    "the check runs but the page renders anyway",
  );

  // noindex comes from the shell, so using the shell is the assertion.
  // A destructive control on a panel has to be pointed at something that is
  // not an admin. Today the two that exist (revoke an invite, take a clip
  // down) are aimed at a code and a clip id, neither of which is a member.
  if (/method: "DELETE"|invite-revoke/.test(src)) {
    check(
      `${page}'s destructive control does not target a member`,
      !/\/api\/members\//.test(src),
      "a control aimed at a member id has to go through mayRemove()",
    );
  }

  check(
    `${page} renders inside AdminShell`,
    src.includes("<AdminShell"),
    "a panel outside the shell has no noindex and no section nav",
  );
}

const shell = readFileSync(join(root, "src/components/AdminShell.astro"), "utf8");
check(
  "AdminShell is noindex, nofollow",
  /name="robots"\s+content="noindex, nofollow"/.test(shell),
  "gated is not the same as unindexed, and this needs to be both",
);

console.log("\nThe nav and the directory agree");
const sectionSlugs = ADMIN_SECTIONS.map((s) => s.slug);
is("no section is listed twice", sectionSlugs.length, new Set(sectionSlugs).size);
for (const section of ADMIN_SECTIONS) {
  check(
    `section has a page: ${section.slug}`,
    pages.includes(`${section.slug}.astro`),
    "a nav entry with no page is a dead link",
  );
}
for (const page of pages) {
  if (isDynamic(page)) continue;
  const slug = page.replace(".astro", "");
  check(
    `page is in the nav: ${slug}`,
    sectionSlugs.includes(slug),
    "a panel nobody can reach from the console",
  );
}
is("the overview is the root", sectionHref("index"), ADMIN_ROOT);
is("a section hangs off it", sectionHref("members"), `${ADMIN_ROOT}/members`);
for (const slug of sectionSlugs) {
  check(`and ${sectionHref(slug)} is gated`, isAdminPath(sectionHref(slug)));
}

console.log("\nThe console stays out of the published sitemap");
// noindex stops a crawler indexing these; it does nothing about the sitemap,
// which is a public file listing URLs. Leaving them in it hands anybody who
// fetches /sitemap-0.xml a map of the console, /admin/quarantine included.
const config = readFileSync(join(root, "astro.config.mjs"), "utf8");
check(
  "the sitemap is filtered",
  /sitemap\(\s*\{\s*filter/.test(config),
  "sitemap() with no filter publishes every admin URL",
);
check(
  "and it filters with the gate's own rule",
  config.includes("isAdminPath"),
  "a second copy of the path rule can drift from the gate",
);
const builtSitemap = join(root, "dist/client/sitemap-0.xml");
try {
  const xml = readFileSync(builtSitemap, "utf8");
  check(
    "the built sitemap has no admin URL in it",
    !/\/admin/.test(xml),
    "run `npm run build` and look at dist/client/sitemap-0.xml",
  );
} catch {
  // No build in this checkout. The two source assertions above still hold,
  // and this check must not fail just because nobody has built yet.
  ok("no built sitemap to check", "run `npm run build` first for that one");
}

console.log("\nThe middleware wires the rule up rather than restating it");
const mw = readFileSync(join(root, "src/middleware.ts"), "utf8");
check(
  "middleware imports the shared path rule",
  mw.includes('from "./lib/admin/gate.mjs"') && /isAdminPath\s*\(/.test(mw),
  "a second copy of the rule can drift from this one",
);
check(
  "and the shared check and refusal",
  mw.includes("checkAdmin(") && mw.includes("adminRefusal("),
);
// The one ordering bug that would matter: the admin branch has to answer the
// request itself, never fall through to the tools gate's "no auth configured,
// let them through" line.
check(
  "the admin branch answers the request itself",
  /isAdminPath\(pathname\)\)\s*\{[\s\S]{0,220}?return[\s\S]{0,80}?\}/.test(mw),
  "an admin path that falls through reaches the tools gate's open-on-unconfigured branch",
);

/* ------------------------------------------------------ 4. the reads */

console.log("\nThe roster counts what each member actually has");
{
  const { db, sqlite } = freshDb();
  const now = Date.now();

  const addMember = (id, handle, createdAt) =>
    sqlite
      .prepare(
        "INSERT INTO members (id, provider, provider_id, handle, avatar_url, created_at) VALUES (?, 'discord', ?, ?, '', ?)",
      )
      .run(id, `snowflake-${id}`, handle, createdAt);

  addMember("m1", "ripcord", now - 40 * DAY);
  addMember("m2", "bando", now - 2 * DAY);
  addMember("m3", "quiet", now - DAY);

  sqlite
    .prepare(
      "INSERT INTO craft (id, member_id, name, board_name, firmware, created_at, updated_at) VALUES (?, ?, ?, '', '', ?, ?)",
    )
    .run("c1", "m1", "Halo", now, now);
  sqlite
    .prepare(
      "INSERT INTO craft (id, member_id, name, board_name, firmware, created_at, updated_at) VALUES (?, ?, ?, '', '', ?, ?)",
    )
    .run("c2", "m1", "Toothpick", now, now);

  sqlite
    .prepare(
      "INSERT INTO pilot_profiles (member_id, pilot_name, bio, home_field, flying_since, radio, video_system, video_url, social_url, visibility, created_at, updated_at) VALUES (?, ?, ?, ?, 0, '', '', ?, '', ?, ?, ?)",
    )
    .run("m1", "Rip", "Flies most Saturdays.\nSecond line.", "Easton", "https://youtube.com/@rip", "listed", now, now);
  sqlite
    .prepare(
      "INSERT INTO pilot_profiles (member_id, pilot_name, bio, home_field, flying_since, radio, video_system, video_url, social_url, visibility, created_at, updated_at) VALUES (?, '', '', '', 0, '', '', '', ?, ?, ?, ?)",
    )
    .run("m2", "https://instagram.com/bando", "unlisted", now, now);

  for (const [id, member, position] of [["a1", "m1", 0], ["a2", "m1", 1], ["a3", "m2", 0]]) {
    sqlite
      .prepare(
        "INSERT INTO pilot_aircraft (id, member_id, position, name, kind, video_system, notes) VALUES (?, ?, ?, 'Quad', '', '', '')",
      )
      .run(id, member, position);
  }

  sqlite
    .prepare("INSERT INTO downloads (clip_id, member_id, downloaded_at) VALUES (?, ?, ?)")
    .run("clip1", "m1", now);

  const addCollection = (id, member, expiresAt, visibility = "listed", parent = null) =>
    sqlite
      .prepare(
        "INSERT INTO collections (id, member_id, title, created_at, expires_at, visibility, parent_id) VALUES (?, ?, 'Saturday', ?, ?, ?, ?)",
      )
      .run(id, member, now - HOUR, expiresAt, visibility, parent);

  addCollection("k_live", "m1", now + DAY);
  addCollection("k_dead", "m1", now - DAY);
  addCollection("k_child", "m2", now + DAY, "unlisted", "k_live");
  sqlite
    .prepare("INSERT INTO collection_clips (collection_id, clip_id, position, added_at) VALUES (?, ?, 0, ?)")
    .run("k_live", "clip1", now);

  const roster = await listMembers(db, now);
  is("newest member first", roster.map((m) => m.id), ["m3", "m2", "m1"]);

  const m1 = roster.find((m) => m.id === "m1");
  is("hangar craft are counted", m1.craft, 2);
  is("profile aircraft are counted separately", m1.aircraft, 2);
  is("downloads are counted", m1.downloads, 1);
  // The expired collection must not show up as something that is up: the row
  // outlives its clips, and counting it would tell an admin a link works when
  // it resolves to nothing.
  is("only live collections count", m1.liveCollections, 1);
  is("a written profile shows its visibility", m1.profileVisibility, "listed");

  const m3 = roster.find((m) => m.id === "m3");
  is("a member with nothing counts zero, not null", [m3.craft, m3.aircraft, m3.downloads], [0, 0, 0]);
  is("and has no profile", m3.profileVisibility, null);

  console.log("\nThe directory's rule is deliberately not this page's rule");
  const profiles = await listProfiles(db);
  is("every profile is listed here, unlisted included", profiles.length, 2);
  check(
    "including the unlisted one",
    profiles.some((p) => p.visibility === "unlisted"),
    "the moderation view that hides what a member hid is the wrong view",
  );
  const rip = profiles.find((p) => p.memberId === "m1");
  is("a pilot name wins over the handle", rip.name, "Rip");
  is("the tagline is the first line of the bio", rip.tagline, "Flies most Saturdays.");
  const bando = profiles.find((p) => p.memberId === "m2");
  is("an empty pilot name falls back to the handle", bando.name, "bando");

  console.log("\nCollections: live only, with their clip counts");
  const live = await listCollections(db, now);
  is("the expired row is left out", live.map((k) => k.id).sort(), ["k_child", "k_live"]);
  is("clips are counted", live.find((k) => k.id === "k_live").clips, 1);
  is("the handle comes from members", live.find((k) => k.id === "k_live").handle, "ripcord");
  is("a child knows its parent", live.find((k) => k.id === "k_child").parentId, "k_live");

  console.log("\nThe overview counts agree with the panels");
  const counts = await overview(db, now);
  is("members", counts.members, 3);
  is("new in 30 days", counts.newMembers, 2);
  is("profiles", counts.profiles, 2);
  is("listed profiles", counts.listedProfiles, 1);
  is("craft", counts.craft, 2);
  is("live collections", counts.liveCollections, 2);
  is("downloads", counts.downloads, 1);
  is("quarantined", counts.quarantined, 0);
}

console.log("\nAn invite's state is derived, in the right order");
{
  const { db, sqlite } = freshDb();
  const now = Date.now();
  const add = (code, over = {}) =>
    sqlite
      .prepare(
        "INSERT INTO issued_invites (code, created_at, expires_at, max_uses, redeemed, revoked, gate_passed) VALUES (?, ?, ?, ?, ?, ?, 'ratelimit')",
      )
      .run(
        code,
        over.createdAt ?? now - MINUTE,
        over.expiresAt ?? now + 10 * MINUTE,
        over.maxUses ?? 1,
        over.redeemed ?? 0,
        over.revoked ?? 0,
      );

  add("live");
  add("used", { redeemed: 1 });
  add("old", { expiresAt: now - MINUTE, createdAt: now - HOUR });
  add("killed", { revoked: 1 });
  // The precedence case: revoked AND expired AND used at once. Revoked is the
  // answer, because it is the one that says somebody did something.
  add("all-three", { revoked: 1, redeemed: 1, expiresAt: now - MINUTE, createdAt: now - 2 * HOUR });

  const rows = await listInvites(db, now);
  const state = (code) => rows.find((r) => r.code === code).state;
  is("a fresh link is live", state("live"), "live");
  is("a spent link is used", state("used"), "redeemed");
  is("an old link is expired", state("old"), "expired");
  is("a killed link is revoked", state("killed"), "revoked");
  is("revoked wins over everything", state("all-three"), "revoked");
  is("newest first", rows[0].code, "live");

  // Directly, so the precedence is asserted on the function and not only
  // through a table that happens to be ordered a certain way.
  is(
    "used wins over expired",
    inviteState({ revoked: 0, redeemed: 1, maxUses: 1, expiresAt: now - MINUTE }, now),
    "redeemed",
  );

  const counts = await overview(db, now);
  is("only the live one counts as open", counts.liveInvites, 1);
}

console.log("\nThe evidence log reads newest capture first and nothing more");
{
  const { db, sqlite } = freshDb();
  const now = Date.now();
  const add = (id, author, capturedAt, reason) =>
    sqlite
      .prepare(
        "INSERT INTO quarantined_messages (message_id, guild_id, channel_id, author_id, author_tag, content, posted_at, captured_at, reason) VALUES (?, 'g', 'c', ?, 'tag', 'text', ?, ?, ?)",
      )
      .run(id, author, capturedAt - 1000, capturedAt, reason);

  add("q1", "a1", now - 2 * HOUR, "watchlist");
  add("q2", "a2", now - HOUR, "automod");
  add("q3", "a1", now, "watchlist");

  const rows = await listQuarantine(db);
  is("newest capture first", rows.map((r) => r.messageId), ["q3", "q2", "q1"]);
  is("the reason survives", rows[0].reason, "watchlist");

  const counts = await overview(db, now);
  is("and the overview counts them", counts.quarantined, 3);

  // No write path exists on purpose. If one is ever added, this assertion is
  // the place to argue about it rather than the place to delete.
  const storeSrc = readFileSync(join(root, "src/lib/admin/store.ts"), "utf8");
  check(
    "the admin store never writes",
    !/\b(INSERT|UPDATE|DELETE|DROP|ALTER)\b/.test(storeSrc.replace(/\/\*[\s\S]*?\*\//g, "")),
    "the console reads; an edit goes through the route that owns that data",
  );
}

console.log("\nOnly a clip's video object carries a record");
// A real id: 20 characters of the alphabet `newClipId` mints from.
const CLIP = "a1b2c3d4e5f6g7h8j9k0";
is("a video key yields its id", clipIdFromKey(`clips/${CLIP}/video`), CLIP);
// The poster sits under the same prefix with no metadata on it. Listing it as
// a clip is how a bucket of N clips renders as 2N rows, half of them blank.
is("a poster key is not a clip", clipIdFromKey(`clips/${CLIP}/poster.jpg`), null);
is("the prefix alone is not a clip", clipIdFromKey("clips/"), null);
is("something outside the prefix is not a clip", clipIdFromKey(`other/${CLIP}/video`), null);
// The round trip alone would let this through, because `videoKey("a/b")`
// rebuilds it exactly. `isClipId` is what refuses it, and a row made from it
// would be a clip whose every link 404s.
is("a nested lookalike is refused", clipIdFromKey("clips/a/b/video"), null);
is("a short id is refused", clipIdFromKey("clips/abc123/video"), null);

console.log("\nThe console prints club time and coarse numbers");
is("bytes are decimal", bytes(1_500_000_000), "1.5 GB");
is("small sizes stay whole", bytes(900), "900 B");
is("nothing is zero, not a dash", bytes(0), "0 B");
is("a runtime is minutes and seconds", duration(134), "2:14");
is("a long one grows an hour", duration(3800), "1:03:20");
{
  const now = Date.UTC(2026, 10, 16, 18, 0, 0);
  is("the past reads as the past", ago(now - 3 * DAY, now), "3 days ago");
  is("the future reads as the future", ago(now + 2 * HOUR, now), "in 2 hours");
  is("one of something is singular", ago(now - DAY, now), "1 day ago");
  is("under a minute is just now", ago(now - 5000, now), "just now");
}

console.log(`\n${passed} of ${passed + failed} checks passed.`);
if (failed) {
  console.log(`${failed} failed.`);
  process.exit(1);
}
