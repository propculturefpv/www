#!/usr/bin/env node
/**
 * Checks on short links: the rules in `src/lib/short/short.ts` and the real
 * statements in `store.ts`, against SQLite with the real migration.
 *
 *   node scripts/check-short.mjs
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { MAX_SHORT_URL, RANDOM_SLUG_LENGTH } from "../src/lib/short/config.ts";
import { cleanShort, endsAt, isOver, isShortSlug, signedUntil } from "../src/lib/short/short.ts";
import {
    createShort,
    deleteShort,
    followShort,
    getShort,
    listShorts,
    updateShort,
} from "../src/lib/short/store.ts";

const root = new URL("..", import.meta.url).pathname;
let checks = 0;
let failures = 0;
function check(label, cond) {
    checks++;
    if (cond) console.log(`  ok    ${label}`);
    else {
        failures++;
        console.error(`  FAIL  ${label}`);
    }
}
const eq = (label, got, want) =>
    check(got === want ? label : `${label} (got ${JSON.stringify(got)}, want ${JSON.stringify(want)})`, got === want);

const migration = readFileSync(join(root, "migrations/0015_short_links.sql"), "utf8");
function freshDb() {
    const sqlite = new DatabaseSync(":memory:");
    sqlite.exec(migration);
    const statement = (sql, params) => ({
        bind: (...next) => statement(sql, next),
        first: async () => sqlite.prepare(sql).get(...params) ?? null,
        all: async () => ({ results: sqlite.prepare(sql).all(...params) }),
        run: async () => ({ meta: { changes: Number(sqlite.prepare(sql).run(...params).changes) } }),
    });
    return { prepare: (sql) => statement(sql, []) };
}

const DAY = 86400000;
const NOW = Date.UTC(2027, 0, 1, 12);
const SIGNED =
    "https://account.r2.cloudflarestorage.com/bucket/a/file.zip?X-Amz-Algorithm=AWS4-HMAC-SHA256" +
    "&X-Amz-Credential=key%2F20270101%2Fauto%2Fs3%2Faws4_request&X-Amz-Date=20270101T000000Z" +
    "&X-Amz-Expires=604800&X-Amz-SignedHeaders=host&X-Amz-Signature=abc123";
const clean = (over = {}) => {
    const result = cleanShort({ url: "https://example.com/x", ...over }, NOW);
    if (!result.ok) throw new Error(result.message);
    return result.short;
};
const refused = (over) => cleanShort({ url: "https://example.com/x", ...over }, NOW).ok === false;

console.log("\nwhere it may go");
for (const url of [
    "javascript:alert(1)",
    "  JavaScript:alert(1)",
    "data:text/html,x",
    "file:///etc/passwd",
    "//evil.example.com",
    "example.com",
    "/links",
    "",
    undefined,
    "https://propculturefpv.com/go/loop",
    "https://www.propculturefpv.com/go/loop",
    `https://example.com/${"a".repeat(MAX_SHORT_URL)}`,
]) check(`refused: ${String(url).slice(0, 44)}`, refused({ url }));
eq("a signed link is stored to the letter", clean({ url: SIGNED }).url, SIGNED);
check("another page of ours is fine", !refused({ url: "https://propculturefpv.com/events" }));
check("a body that is not an object is refused", !cleanShort("no").ok && !cleanShort(null).ok);

console.log("\nthe name");
for (const slug of ["a", "-a", "a-", "a--b", "a b", "a/b", "../admin", "é", "x".repeat(41)])
    check(`refused: ${slug.slice(0, 12)}`, refused({ slug }));
eq("capitals are folded", clean({ slug: " Bench-Day " }).slug, "bench-day");
eq("empty is allowed, and means random", clean({ slug: "" }).slug, "");

console.log("\nwhen it ends");
eq("a signed link says when", signedUntil(SIGNED), Date.UTC(2027, 0, 8));
eq("any other address does not", signedUntil("https://example.com/"), null);
eq("nor half a signature", signedUntil("https://example.com/?X-Amz-Expires=60"), null);
check(
    "one that has already ended is refused",
    !cleanShort({ url: SIGNED }, Date.UTC(2027, 0, 8)).ok,
);
eq("no choice is no date", clean({ days: "" }).expiresAt, null);
eq("days count from now", clean({ days: "7" }).expiresAt, NOW + 7 * DAY);
for (const days of ["0", "-1", "8", "forever"]) check(`refused: ${days} days`, refused({ days }));
eq("the signature wins when it is sooner", endsAt({ url: SIGNED, expiresAt: NOW + 30 * DAY }), Date.UTC(2027, 0, 8));
eq("the choice wins when it is sooner", endsAt({ url: SIGNED, expiresAt: NOW + DAY }), NOW + DAY);
check("it is over at that moment, not after it", isOver({ url: "https://example.com/", expiresAt: NOW }, NOW));

console.log("\nmaking, following, changing and deleting");
{
    const db = freshDb();
    const made = await createShort(db, clean({ slug: "bench-day", url: SIGNED, note: "A test" }), NOW);
    eq("it saves", made.ok && made.short.slug, "bench-day");
    const again = await createShort(db, clean({ slug: "bench-day", url: "https://evil.example/" }), NOW);
    eq("a taken name is refused", !again.ok && again.status, 409);
    eq("and still goes where it went", await followShort(db, "bench-day", NOW), SIGNED);
    eq("each visit is counted", (await getShort(db, "bench-day")).opened, 1);

    eq("it ends with the signature", await followShort(db, "bench-day", Date.UTC(2027, 0, 8)), null);
    eq("and then nothing is counted", (await getShort(db, "bench-day")).opened, 1);
    const fresh = SIGNED.replace("20270101T", "20270108T");
    await updateShort(db, "bench-day", clean({ url: fresh, days: "" }), NOW);
    eq("a fresh one turns the same address back on", await followShort(db, "bench-day", Date.UTC(2027, 0, 9)), fresh);

    await updateShort(db, "bench-day", clean({ days: "7" }), NOW);
    await updateShort(db, "bench-day", clean({ days: "keep", note: "New note" }), NOW + DAY);
    eq("an edit can leave the date alone", (await getShort(db, "bench-day")).expiresAt, NOW + 7 * DAY);
    await updateShort(db, "bench-day", clean({ days: "" }), NOW);
    eq("or take it away", (await getShort(db, "bench-day")).expiresAt, null);

    const random = await createShort(db, clean(), NOW);
    check("a random name is a valid one", random.ok && isShortSlug(random.short.slug));
    eq("and long enough", random.ok && random.short.slug.length, RANDOM_SLUG_LENGTH);
    eq("both are listed", (await listShorts(db)).length, 2);

    eq("deleting works", await deleteShort(db, "bench-day"), true);
    eq("once", await deleteShort(db, "bench-day"), false);
    eq("then it goes nowhere", await followShort(db, "bench-day", NOW), null);
    const stale = await updateShort(db, "bench-day", clean(), NOW);
    eq("an old tab cannot bring it back", !stale.ok && stale.status, 404);

    const broken = { prepare: (sql) => (sql.startsWith("UPDATE") ? { bind: () => ({ run: async () => { throw new Error("busy"); } }) } : db.prepare(sql)) };
    const silence = console.error;
    console.error = () => {};
    eq("a count that fails does not cost the visitor the link", await followShort(broken, random.short.slug, NOW), "https://example.com/x");
    console.error = silence;
}

console.log("\nthe wiring");
for (const [path, handlers] of [["src/pages/api/short/index.ts", 1], ["src/pages/api/short/[slug].ts", 2]]) {
    const source = readFileSync(join(root, path), "utf8");
    eq(`${path}: every handler asks for an admin`, source.split("await requireAdmin(request)").length - 1, handlers);
    check(`${path} is not prerendered`, source.includes("export const prerender = false;"));
}
const page = readFileSync(join(root, "src/pages/go/[slug].astro"), "utf8");
check("the redirect is not prerendered", page.includes("export const prerender = false;"));
check("and no browser keeps it", page.includes('"cache-control": "no-store"') && page.includes("status: 302"));

console.log(`\n${checks - failures}/${checks} checks passed`);
process.exit(failures === 0 ? 0 : 1);
