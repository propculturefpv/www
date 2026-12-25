#!/usr/bin/env node
/**
 * Checks on the links page: `src/lib/links/link.ts`, which decides what a link
 * may be, and `src/lib/links/store.ts`, which writes it and groups it.
 *
 * Two of these matter far more than the rest.
 *
 * **The address.** Every other string a person types into this site and
 * another browser puts in an `href` is behind a sign-in: a pilot's profile
 * links and their bio are members-only pages. These are not. /links is public,
 * so the one rule worth a script is that nothing but an http or https address
 * can reach that attribute, and the check throws `javascript:`, `data:`,
 * `vbscript:` and a protocol-relative string at it rather than trusting that
 * `cleanUrl` is still being called.
 *
 * **The drafts.** An unlisted entry is how an admin writes something before
 * the club has agreed on it. There is exactly one thing standing between that
 * and a public page, which is that `loadListedLinks` calls the filtered
 * statement, so the filter is asserted against the real statement rather than
 * eyeballed in a template.
 *
 * The store takes its `D1Database` as an argument and never reaches for a
 * binding, so everything below runs against a real SQLite database
 * (node:sqlite) with the real migration applied and the real statements
 * executed. No server, no Workers runtime, no wrangler.
 *
 *   node scripts/check-links.mjs
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import {
    DEFAULT_LINK_CATEGORY,
    isLinkCategory,
    LINK_CATEGORIES,
    linkCategory,
    MAX_LINK_BLURB,
    MAX_LINK_NAME,
    MAX_LINK_POSITION,
    MAX_LINK_URL,
} from "../src/lib/links/config.ts";
import { cleanLink } from "../src/lib/links/link.ts";
import {
    deleteLink,
    getLink,
    groupLinks,
    listedLinks,
    listLinks,
    saveLink,
} from "../src/lib/links/store.ts";

const root = new URL("..", import.meta.url).pathname;

let checks = 0;
let failures = 0;

function check(label, cond, detail = "") {
    checks++;
    if (cond) console.log(`  ok    ${label}`);
    else {
        failures++;
        console.error(`  FAIL  ${label}${detail ? `  (${detail})` : ""}`);
    }
}
const eq = (label, got, want) =>
    check(label, got === want, `got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);
const same = (label, got, want) =>
    check(
        label,
        JSON.stringify(got) === JSON.stringify(want),
        `got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`,
    );

/* ------------------------------------------------------------ the D1 shim */

/** Just enough of the D1 binding to run the store's real statements. */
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
    return { prepare: (sql) => statement(sql, []) };
}

const migration = readFileSync(join(root, "migrations/0011_links.sql"), "utf8");

function freshDb() {
    const sqlite = new DatabaseSync(":memory:");
    // Only this migration is needed: the table joins to nothing.
    sqlite.exec(migration);
    return { db: d1(sqlite), sqlite };
}

/** A whole valid entry, so each test below only states what it is testing. */
const entry = (over = {}) => ({
    name: "Some Crew",
    url: "https://example.com/",
    blurb: "",
    category: "friends",
    visibility: "listed",
    position: "",
    ...over,
});

const cleaned = (over = {}) => {
    const result = cleanLink(entry(over));
    if (!result.ok) throw new Error(`fixture did not clean: ${result.message}`);
    return result.link;
};

/* ------------------------------------------- the address, which is the point */

console.log("\nthe address, which is the whole reason this file exists");

// These are the strings that matter. The URL on a card is written into an
// href on a page served to anybody, signed in or not, which is further than a
// pilot's links reach.
for (const scheme of [
    "javascript:alert(1)",
    "JavaScript:alert(1)",
    "  javascript:alert(1)  ",
    "data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==",
    "vbscript:msgbox(1)",
    "file:///etc/passwd",
    "about:blank",
    "blob:https://example.com/x",
]) {
    const result = cleanLink(entry({ url: scheme }));
    check(`refused: ${scheme.trim().slice(0, 32)}`, result.ok === false);
}

// Not a URL at all. A protocol-relative string is in here because it is the
// one that looks like an address to a person and is not one to a parser.
for (const bad of ["//evil.example.com", "example.com", "www.example.com", "/links", "not a url"]) {
    const result = cleanLink(entry({ url: bad }));
    check(`refused, not an absolute web address: ${bad}`, result.ok === false);
}

check("an entry with no address at all is refused", cleanLink(entry({ url: "" })).ok === false);
check("and so is one with only spaces", cleanLink(entry({ url: "   " })).ok === false);

// The refusal has to say what is wrong, because an admin who pasted a channel
// URL and got a blank failure will assume the site lost it.
const noUrl = cleanLink(entry({ url: "" }));
check(
    "the refusal names the fix",
    noUrl.ok === false && /https:\/\//.test(noUrl.message),
    "a refusal with no reason reads as the site losing somebody's work",
);

// Both schemes a club link can legitimately use.
eq("https is accepted", cleaned({ url: "https://example.com/x" }).url, "https://example.com/x");
eq(
    "http is accepted, since not every small site has moved",
    cleaned({ url: "http://example.com/x" }).url,
    "http://example.com/x",
);
// Stored as the parser serialised it, so what is written down is what was
// actually parsed and checked.
eq(
    "the stored address is the parsed one",
    cleaned({ url: "https://example.com" }).url,
    "https://example.com/",
);
check(
    "an address past the ceiling is refused",
    cleanLink(entry({ url: `https://example.com/${"a".repeat(MAX_LINK_URL)}` })).ok === false,
);

/* -------------------------------------------------------- the rest of a link */

console.log("\nwhat else an entry may be");

check("an entry needs a name", cleanLink(entry({ name: "" })).ok === false);
check("and a name of only spaces is no name", cleanLink(entry({ name: "   " })).ok === false);
eq("a name is trimmed", cleaned({ name: "  Some Crew  " }).name, "Some Crew");
eq(
    "a name is cut to the limit rather than refused",
    cleaned({ name: "x".repeat(MAX_LINK_NAME + 40) }).name.length,
    MAX_LINK_NAME,
);
eq(
    "a blurb is cut to the limit",
    cleaned({ blurb: "y".repeat(MAX_LINK_BLURB + 40) }).blurb.length,
    MAX_LINK_BLURB,
);
// A blurb is a caption, so it is flattened: a textarea can send newlines and
// the card has nowhere to put them.
eq("a blurb is one line", cleaned({ blurb: "one\n\ntwo" }).blurb, "one two");
eq("no blurb is fine", cleaned({ blurb: "" }).blurb, "");

eq("the default section is friends", cleaned({ category: "" }).category, DEFAULT_LINK_CATEGORY);
eq(
    "a section nobody has is the default rather than a refusal",
    cleaned({ category: "nonsense" }).category,
    DEFAULT_LINK_CATEGORY,
);
for (const category of LINK_CATEGORIES) {
    eq(`the ${category.slug} section is kept`, cleaned({ category: category.slug }).category, category.slug);
}

eq("an entry is listed unless it says otherwise", cleaned({ visibility: "" }).visibility, "listed");
eq("unlisted is kept", cleaned({ visibility: "unlisted" }).visibility, "unlisted");
eq(
    "and nothing else is a third state",
    cleaned({ visibility: "secret" }).visibility,
    "listed",
);

eq("no sort order is zero", cleaned({ position: "" }).position, 0);
eq("a sort order is a number", cleaned({ position: "3" }).position, 3);
// Refused rather than coerced: Number("3rd") is NaN, and storing that as 0
// would quietly move the entry somebody was trying to pin to the top.
check("a sort order that is not a number is refused", cleanLink(entry({ position: "3rd" })).ok === false);
check("a negative sort order is refused", cleanLink(entry({ position: "-1" })).ok === false);
check("a fractional one is refused", cleanLink(entry({ position: "1.5" })).ok === false);
check(
    "and one past the ceiling is refused",
    cleanLink(entry({ position: String(MAX_LINK_POSITION + 1) })).ok === false,
);

check("cleanLink refuses a body that is not an object", cleanLink("nope").ok === false);
check("and one that is nothing at all", cleanLink(null).ok === false);

/* ------------------------------------------------- the drafts and the page */

console.log("\nan unlisted entry is not on the page");

{
    const { db } = freshDb();
    await saveLink(db, null, cleaned({ name: "On The Page", url: "https://one.example/" }));
    await saveLink(
        db,
        null,
        cleaned({ name: "A Draft", url: "https://two.example/", visibility: "unlisted" }),
    );

    const all = await listLinks(db);
    same("the console sees both", all.map((l) => l.name), ["A Draft", "On The Page"]);

    const page = await listedLinks(db);
    same("the page sees one", page.map((l) => l.name), ["On The Page"]);
    check(
        "and nothing unlisted comes back from the page's statement",
        page.every((l) => l.visibility === "listed"),
    );
}

/* ------------------------------------------------------------- the ordering */

console.log("\nthe order the page reads in");

{
    const { db } = freshDb();
    // Deliberately inserted out of order, and with mixed capitals, because a
    // list sorted by byte value puts every lowercase name after every
    // uppercase one and nobody looking for a crew knows how it was typed in.
    await saveLink(db, null, cleaned({ name: "zulu crew", url: "https://z.example/" }));
    await saveLink(db, null, cleaned({ name: "Alpha Crew", url: "https://a.example/" }));
    await saveLink(db, null, cleaned({ name: "mike crew", url: "https://m.example/" }));
    await saveLink(
        db,
        null,
        cleaned({ name: "Pinned Crew", url: "https://p.example/", position: "1" }),
    );

    const page = await listedLinks(db);
    same(
        "pinned first, then alphabetical regardless of capitals",
        page.map((l) => l.name),
        ["Pinned Crew", "Alpha Crew", "mike crew", "zulu crew"],
    );
}

/* -------------------------------------------------------------- the grouping */

console.log("\nthe sections on the page");

{
    const make = (over) => ({
        id: over.id ?? "x",
        name: over.name ?? "A Crew",
        url: "https://example.com/",
        blurb: "",
        category: over.category ?? "friends",
        visibility: "listed",
        position: 0,
        updatedAt: 0,
    });

    const grouped = groupLinks([
        make({ id: "a", name: "A Shop", category: "shops" }),
        make({ id: "b", name: "A Friend", category: "friends" }),
    ]);
    same(
        "sections print in the order the config lists them, not insertion order",
        grouped.map((s) => s.category.slug),
        ["friends", "shops"],
    );

    // A heading over nothing reads as a mistake, so an empty section is gone.
    check(
        "a section with nothing in it does not appear",
        groupLinks([make({ id: "a", category: "friends" })]).length === 1,
    );
    same("and nothing at all is no sections", groupLinks([]), []);

    // The one bit of defensiveness worth asserting. Retiring a section must not
    // quietly take its entries off the page: nothing anywhere would go red, and
    // the only way to notice is counting the cards.
    const orphan = groupLinks([make({ id: "a", name: "Orphan", category: "retired-section" })]);
    eq("a row with a retired section still renders", orphan.length, 1);
    eq("under the default heading", orphan[0]?.category.slug, DEFAULT_LINK_CATEGORY);
    same("and keeps its entry", orphan[0]?.links.map((l) => l.name), ["Orphan"]);
}

check("a known section is recognised", isLinkCategory("friends"));
check("an unknown one is not", !isLinkCategory("retired-section"));
eq("and resolves to the default", linkCategory("retired-section").slug, DEFAULT_LINK_CATEGORY);
eq("a missing one too", linkCategory(undefined).slug, DEFAULT_LINK_CATEGORY);
check(
    "every section has a heading and a line under it",
    LINK_CATEGORIES.every((c) => c.slug && c.title && c.blurb),
);
eq(
    "no section is listed twice",
    LINK_CATEGORIES.length,
    new Set(LINK_CATEGORIES.map((c) => c.slug)).size,
);
check(
    "the default is one of them",
    LINK_CATEGORIES.some((c) => c.slug === DEFAULT_LINK_CATEGORY),
);

/* ------------------------------------------------------------- writing a link */

console.log("\nwriting, editing and removing");

{
    const { db } = freshDb();

    const created = await saveLink(db, null, cleaned({ name: "First", url: "https://one.example/" }));
    check("a new entry saves", created.ok === true && created.created === true);
    const id = created.ok ? created.link.id : "";
    eq("with an id that is a clip id", id.length, 20);

    const edited = await saveLink(
        db,
        id,
        cleaned({ name: "First, Renamed", url: "https://one.example/", blurb: "Now with a blurb." }),
    );
    check("an edit saves", edited.ok === true && edited.created === false);
    eq("and is not a second row", (await listLinks(db)).length, 1);
    eq("the name changed", edited.ok && edited.link.name, "First, Renamed");
    eq("and so did the blurb", edited.ok && edited.link.blurb, "Now with a blurb.");

    // The same address twice is a double paste rather than a decision, and what
    // it renders as is the same crew twice on a public page.
    const clash = await saveLink(db, null, cleaned({ name: "Second", url: "https://one.example/" }));
    check("a duplicate address is refused", clash.ok === false);
    eq("as a 409 rather than a 500", clash.ok === false && clash.status, 409);
    check(
        "and the refusal names the entry already holding it",
        clash.ok === false && /First, Renamed/.test(clash.message),
    );
    // An entry keeping its own address through an edit is the normal case and
    // must not trip the same check.
    check(
        "an entry may keep its own address",
        (await saveLink(db, id, cleaned({ name: "First", url: "https://one.example/" }))).ok === true,
    );

    // A stale form in another tab must not resurrect something removed.
    eq("deleting says it deleted", await deleteLink(db, id), true);
    eq("twice says there was nothing there", await deleteLink(db, id), false);
    eq("and it is gone", await getLink(db, id), null);
    const stale = await saveLink(db, id, cleaned({ name: "Back From The Dead" }));
    check("editing a deleted entry is a 404, not a quiet insert", stale.ok === false);
    eq("", stale.ok === false && stale.status, 404);
    eq("nothing was inserted", (await listLinks(db)).length, 0);
}

/* --------------------------------------------------------------- the wiring */

console.log("\nthe wiring, which a build will not check");

const read = (path) => readFileSync(join(root, path), "utf8");

const publicPage = read("src/pages/links.astro");
// A prerendered page bakes the list in at build time, when the table is
// whatever the build machine's database held, which is nothing. The entry an
// admin adds would then never appear and nothing anywhere would go red. This
// is the same scar /tools and every admin panel carry.
check(
    "/links opts out of prerendering",
    /^\s*export const prerender = false;?\s*$/m.test(publicPage),
    "a prerendered links page shows the list as it was at build time, for ever",
);
check(
    "/links reads the listed-only statement",
    publicPage.includes("loadListedLinks"),
    "the public page has no business reading the drafts",
);
check(
    "and never the console's",
    !/\blistLinks\b/.test(publicPage),
    "listLinks returns unlisted entries",
);

for (const route of ["src/pages/api/links/index.ts", "src/pages/api/links/[id].ts"]) {
    const src = read(route);
    check(`${route} is admin only`, src.includes("requireAdmin("));
    check(
        `${route} goes through cleanLink`,
        src.includes("cleanLink("),
        "a route that writes its own input has reached past every rule in link.ts",
    );
    check(
        `${route} opts out of prerendering`,
        /^\s*export const prerender = false;?\s*$/m.test(src),
    );
}

// One writer, so there is no second statement anybody has to remember to keep
// in step. Same grep the admin store gets, for the same reason.
const writers = ["INSERT INTO friend_links", "UPDATE friend_links", "DELETE FROM friend_links"];
const storeSrc = read("src/lib/links/store.ts");
for (const statement of writers) {
    check(`the store is the only place with "${statement}"`, storeSrc.includes(statement));
}

check(
    "/links is linked from the footer, so the page is reachable",
    read("src/components/Footer.astro").includes('href="/links"'),
);

/* ---------------------------------------------------------- the migration */

console.log("\nthe migration itself");

check(
    "the address is unique, so one link cannot be on the page twice",
    /url\s+TEXT\s+NOT NULL\s+UNIQUE/i.test(migration),
);
check(
    "the page is indexed in the order it is read",
    /CREATE INDEX IF NOT EXISTS friend_links_in_order/i.test(migration),
);
check(
    "visibility defaults to listed",
    /visibility\s+TEXT\s+NOT NULL\s+DEFAULT\s+'listed'/i.test(migration),
);
check(
    "the section is not a CHECK constraint, so renaming one is not a migration",
    !/CHECK\s*\(\s*category/i.test(migration),
);
// The one thing here not to "fix" later, so it is asserted rather than left to
// a comment nobody reads: who is a friend of this club is the club's call.
check(
    "nothing is seeded",
    !/INSERT INTO friend_links/i.test(migration),
    "an invented friend is worse than an empty page",
);
check(
    "and it says why it ships empty",
    /reactions\.ts/.test(migration) && /invented/i.test(migration),
);

/* ------------------------------------------------------------------ done */

console.log(
    failures === 0
        ? `\n${checks}/${checks} checks passed`
        : `\n${checks - failures}/${checks} checks passed, ${failures} failed`,
);
process.exit(failures === 0 ? 0 : 1);
