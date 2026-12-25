#!/usr/bin/env node
/**
 * Checks on pilot profiles: `src/lib/pilots/profile.ts`, which decides what a
 * member may put on their page, and `src/lib/pilots/store.ts`, which decides
 * who can read and change it.
 *
 * Four things here are worth more than the rest.
 *
 *   1. A link is never anything but http or https. The two URL fields are the
 *      only strings on this site that one member types and another member's
 *      browser puts in an `href`, so `javascript:` in one of them would be
 *      script execution on a page every club member is signed in to. The check
 *      throws the usual pile of schemes at it.
 *
 *   2. One member cannot reach another's rows. Every read, write and delete is
 *      tried as the wrong member and has to come back empty or leave the other
 *      member untouched, with the right member as the control so a green run
 *      cannot be green because nothing works at all.
 *
 *   3. Saving twice does not double a fleet. The aircraft list is replaced
 *      rather than merged, in the same batch as the profile, so a second save
 *      has to leave exactly what was submitted and nothing from before it.
 *
 *   4. The directory is a union and stays one. A written profile with no live
 *      collections and a live collection with no written profile both have to
 *      appear, since dropping either half is what made the old page empty
 *      between flight nights. An unlisted profile stays out of it.
 *
 * The store takes its `D1Database` as an argument and never reaches for a
 * binding, so all of this runs against a real SQLite database (node:sqlite)
 * with the real migrations applied and the real statements executed. No
 * server, no Workers runtime, no wrangler.
 *
 *   node scripts/check-pilots.mjs
 */

import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";

import {
    EARLIEST_YEAR,
    MAX_AIRCRAFT,
    MAX_AIRCRAFT_PART,
    MAX_BIO,
    MAX_PILOT_NAME,
    MAX_URL,
} from "../src/lib/pilots/config.ts";
import {
    AIRCRAFT_PARTS,
    AIRCRAFT_PART_LABELS,
    cleanBio,
    cleanLine,
    cleanProfile,
    cleanUrl,
    cleanYear,
    displayName,
    isEmpty,
} from "../src/lib/pilots/profile.ts";
import { escapeHtml, plainText, renderInline, renderMarkdown } from "../src/lib/markdown.ts";
import {
    checkPhoto,
    photoKey,
    photoUrl,
    putPhoto,
    removePhoto,
    sniffImage,
} from "../src/lib/pilots/photo.ts";
import {
    cleanSlug,
    deriveSlug,
    nextSlug,
    profileHref,
    RESERVED_SLUGS,
    slugify,
} from "../src/lib/pilots/slug.ts";
import { linkLabel, parseVideo } from "../src/lib/pilots/video.ts";
import {
    deleteProfile,
    getPilotPage,
    getProfile,
    hasContent,
    listDirectory,
    memberIdForSlug,
    saveProfile,
    tagline,
} from "../src/lib/pilots/store.ts";

let checks = 0;
let failures = 0;

function check(label, cond, detail = "") {
    checks++;
    if (cond) {
        console.log(`  ok    ${label}`);
    } else {
        failures++;
        console.error(`  FAIL  ${label}${detail ? `  (${detail})` : ""}`);
    }
}

function eq(label, got, want) {
    check(label, got === want, `got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);
}

function same(label, got, want) {
    check(
        label,
        JSON.stringify(got) === JSON.stringify(want),
        `got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`,
    );
}

/* ------------------------------------------------------------ the D1 shim */

/**
 * Just enough of the D1 binding to run the store's real statements against
 * node:sqlite. Lifted from `check-hangar-store.mjs`, and for the same reason:
 * this is a shim for the interface, not for the behaviour under test. Every
 * SQL string, bound parameter and result mapping below is the store's own.
 */
function d1(sqlite) {
    const statement = (sql, params) => ({
        bind: (...next) => statement(sql, next),
        // D1 returns null for "no row"; node:sqlite returns undefined.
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
        // D1 runs a batch inside one implicit transaction, so this does too.
        // The store depends on that: a save deletes the old aircraft before it
        // inserts the new ones.
        batch: async (statements) => {
            sqlite.exec("BEGIN");
            try {
                const out = statements.map((s) => {
                    const prepared = sqlite.prepare(s.__sql);
                    // A statement in a batch can be a read (the profile and
                    // aircraft are fetched as one batch) or a write.
                    if (/^\s*select/i.test(s.__sql)) {
                        return { results: prepared.all(...s.__params), success: true };
                    }
                    const result = prepared.run(...s.__params);
                    return { success: true, meta: { changes: Number(result.changes) } };
                });
                sqlite.exec("COMMIT");
                return out;
            } catch (error) {
                sqlite.exec("ROLLBACK");
                throw error;
            }
        },
    };
}

const migrationPath = new URL("../migrations/0007_pilot_profiles.sql", import.meta.url);
const migration = readFileSync(migrationPath, "utf8");
const media = readFileSync(
    new URL("../migrations/0008_pilot_media.sql", import.meta.url),
    "utf8",
);

/** The migrations this feature reads across: members, collections, profiles. */
const SCHEMA = [
    "0001_members_and_downloads.sql",
    "0002_collections.sql",
    "0003_collection_visibility.sql",
    "0004_subcollections.sql",
    "0007_pilot_profiles.sql",
    "0008_pilot_media.sql",
    "0010_pilot_aircraft_parts.sql",
];

function freshDb() {
    const sqlite = new DatabaseSync(":memory:");
    for (const name of SCHEMA) {
        sqlite.exec(readFileSync(new URL(`../migrations/${name}`, import.meta.url), "utf8"));
    }
    return { db: d1(sqlite), sqlite };
}

function addMember(sqlite, id, handle, avatar = "") {
    sqlite
        .prepare(
            "INSERT INTO members (id, provider, provider_id, handle, avatar_url, created_at) VALUES (?, 'discord', ?, ?, ?, ?)",
        )
        .run(id, `snowflake-${id}`, handle, avatar, Date.now());
}

function addCollection(sqlite, id, memberId, { visibility = "listed", expiresAt, createdAt }) {
    sqlite
        .prepare(
            "INSERT INTO collections (id, member_id, title, created_at, expires_at, visibility) VALUES (?, ?, '', ?, ?, ?)",
        )
        .run(id, memberId, createdAt, expiresAt, visibility);
}

/**
 * One aircraft, filled out the way `cleanProfile` fills one out.
 *
 * The store takes a `ProfileInput` and nothing else, and `cleanProfile` is its
 * only constructor, so every field is always present by the time a route calls
 * it. This helper keeps that true here rather than letting the checks feed the
 * store a shape TypeScript would never have let through.
 */
const craft = (name, over = {}) => ({
    name,
    kind: "",
    videoSystem: "",
    notes: "",
    // Built from the store's own list rather than typed out, so an aircraft
    // part added to `AIRCRAFT_PARTS` is covered by every check below without
    // anybody remembering this helper.
    ...Object.fromEntries(AIRCRAFT_PARTS.map((part) => [part, ""])),
    ...over,
});

/** A profile with one field in it, for tests that only care about existence. */
const someProfile = (over = {}) => ({
    pilotName: "",
    slug: "",
    bio: "",
    homeField: "",
    flyingSince: 0,
    radio: "",
    videoSystem: "",
    links: [],
    videos: [],
    visibility: "listed",
    aircraft: [],
    ...over,
});

/** One link, the way `cleanProfile` hands one to the store. */
const link = (url, label = "") => ({ label, url });

/** The smallest thing `sniffImage` will call a JPEG. */
const jpegBytes = () => new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0]);

/* ------------------------------------------------------------ the text rules */

console.log("\ncleaning what a member typed");

eq("a name is trimmed", cleanLine("  Rook  ", MAX_PILOT_NAME), "Rook");
eq("runs of whitespace collapse", cleanLine("Rook    the   Third", MAX_PILOT_NAME), "Rook the Third");
eq("control characters go", cleanLine("Ro ok", MAX_PILOT_NAME), "Ro ok");
eq("a newline in a one-line field goes", cleanLine("Rook\nSecond", MAX_PILOT_NAME), "Rook Second");
eq("a name is capped", cleanLine("x".repeat(200), MAX_PILOT_NAME).length, MAX_PILOT_NAME);
eq("anything that is not a string is empty", cleanLine({ toString: () => "sneaky" }, 10), "");

// The cap counts characters, not UTF-16 units, so an emoji name is cut between
// characters instead of through the middle of one. A half surrogate stored
// here renders as a replacement box on every page that shows the name.
const emoji = "\u{1F681}".repeat(40);
const cutEmoji = cleanLine(emoji, 10);
eq("an emoji name is cut at 10 characters", Array.from(cutEmoji).length, 10);
check("and not through the middle of one", !cutEmoji.includes("�") && !/[\uD800-\uDBFF]$/.test(cutEmoji));

console.log("\nthe bio, which is the one field with shape");

eq("paragraphs survive", cleanBio("One.\n\nTwo."), "One.\n\nTwo.");
eq("three blank lines become one", cleanBio("One.\n\n\n\n\nTwo."), "One.\n\nTwo.");
eq("trailing spaces on a line go", cleanBio("One.   \nTwo."), "One.\nTwo.");
eq("windows line endings are normalised", cleanBio("One.\r\n\r\nTwo."), "One.\n\nTwo.");
eq("a tab is not a control character loophole", cleanBio("One.\tTwo."), "One. Two.");
eq("the bio is capped", cleanBio("x".repeat(MAX_BIO * 2)).length, MAX_BIO);

/* -------------------------------------------------------------- the links */

console.log("\nlinks, which end up in an href");

// The reason this file exists. A profile is the one page here whose content is
// written by one member and read by another, so a scheme that executes has to
// be refused rather than escaped.
for (const hostile of [
    "javascript:alert(1)",
    "JavaScript:alert(1)",
    "  javascript:alert(1)  ",
    "data:text/html,<script>alert(1)</script>",
    "vbscript:msgbox(1)",
    "file:///etc/passwd",
    "blob:https://propculturefpv.com/abc",
]) {
    const result = cleanUrl(hostile, "video link");
    check(`refused: ${hostile.trim().slice(0, 32)}`, result.ok === false);
}

check("https is fine", cleanUrl("https://youtube.com/@rook", "video link").ok === true);
check("http is fine too", cleanUrl("http://example.com", "video link").ok === true);
check("empty is fine and means no link", cleanUrl("", "video link").ok === true);
check("so is a field that was never sent", cleanUrl(undefined, "video link").ok === true);
check("a bare domain is refused, since it is not a URL", cleanUrl("youtube.com/@rook", "video link").ok === false);
check("an over-long link is refused", cleanUrl(`https://x.com/${"y".repeat(MAX_URL)}`, "video link").ok === false);

const refusal = cleanUrl("javascript:alert(1)", "video link");
check("and the refusal says which field", refusal.ok === false && refusal.message.includes("video link"));

/* --------------------------------------------------------------- the year */

console.log("\nflying since");

const now = new Date("2026-09-06T00:00:00Z");
same("a real year is kept", cleanYear("2019", now), { ok: true, year: 2019 });
same("empty means they did not say", cleanYear("", now), { ok: true, year: 0 });
same("so does nothing at all", cleanYear(undefined, now), { ok: true, year: 0 });
check("a year before the hobby is refused", cleanYear(String(EARLIEST_YEAR - 1), now).ok === false);
check("a year in the future is refused", cleanYear("2027", now).ok === false);
check("this year is fine", cleanYear("2026", now).ok === true);
check("words are refused", cleanYear("ages ago", now).ok === false);
check("a fraction is refused", cleanYear("2019.5", now).ok === false);

/* ------------------------------------------------------------ the profile */

console.log("\na whole profile");

const empty = cleanProfile({ pilotName: "   ", bio: "" }, now);
check("an entirely empty profile is refused", empty.ok === false);
check("and says what to do about it", empty.ok === false && /at least one/.test(empty.message));

const oneField = cleanProfile({ bio: "I fly a lot." }, now);
check("one filled field is enough", oneField.ok === true);

const tooMany = cleanProfile(
    { aircraft: Array.from({ length: MAX_AIRCRAFT + 1 }, (_, i) => ({ name: `Quad ${i}` })) },
    now,
);
check("more aircraft than the limit is refused", tooMany.ok === false);
check(
    "and is refused rather than silently truncated",
    tooMany.ok === false && tooMany.message.includes(String(MAX_AIRCRAFT)),
);

const blanks = cleanProfile(
    {
        pilotName: "Rook",
        aircraft: [
            { name: "Halo", kind: "5 inch freestyle", videoSystem: "HDZero", notes: "" },
            { name: "   ", kind: "", videoSystem: "", notes: "" },
            { name: "", kind: "", videoSystem: "", notes: "left over from the form" },
            { name: "Pocket", kind: "3 inch", videoSystem: "analog", notes: "park quad" },
        ],
    },
    now,
);
check("a nameless aircraft row is dropped, not refused", blanks.ok === true);
same(
    "and the named ones keep their order",
    blanks.ok === true ? blanks.profile.aircraft.map((a) => a.name) : [],
    ["Halo", "Pocket"],
);

check(
    "a bad link fails the whole save rather than being dropped",
    cleanProfile({ pilotName: "Rook", links: [{ url: "javascript:alert(1)" }] }, now).ok === false,
);

eq("visibility defaults to listed", cleanProfile({ bio: "hi" }, now).profile.visibility, "listed");
eq(
    "and unlisted is the only other answer",
    cleanProfile({ bio: "hi", visibility: "sideways" }, now).profile.visibility,
    "listed",
);
eq(
    "unlisted sticks when asked for",
    cleanProfile({ bio: "hi", visibility: "unlisted" }, now).profile.visibility,
    "unlisted",
);

check("isEmpty agrees with the refusal", isEmpty(someProfile()) === true);
check("and a lone aircraft counts as content", isEmpty(someProfile({ aircraft: [{ name: "Halo" }] })) === false);

eq("a typed name wins", displayName("Rook", "rook_fpv"), "Rook");
eq("the handle is the fallback", displayName("", "rook_fpv"), "rook_fpv");
eq("and there is always something", displayName("", ""), "A pilot");

eq("a tagline is the first line of the bio", tagline("Line one.\n\nLine two."), "Line one.");
check("a long tagline is cut at a word", !tagline("word ".repeat(60)).endsWith("wor..."));
check("and marked as cut", tagline("word ".repeat(60)).endsWith("..."));

/* ---------------------------------------------------------------- storing */

console.log("\nstoring a profile");

const A = "aaaaaaaaaaaaaaaaaaaa";
const B = "bbbbbbbbbbbbbbbbbbbb";

{
    const { db, sqlite } = freshDb();
    addMember(sqlite, A, "rook_fpv", "https://cdn.discordapp.com/avatars/a.png");

    eq("a member with no profile has none", await getProfile(db, A), null);

    const first = await saveProfile(
        db,
        A,
        someProfile({
            pilotName: "Rook",
            bio: "Been flying since the Vortex.\n\nMostly freestyle.",
            homeField: "Easton Park",
            flyingSince: 2016,
            radio: "Radiomaster Boxer",
            videoSystem: "HDZero Goggle 2",
            videos: [link("https://youtube.com/@rook", "Channel")],
            aircraft: [
                craft("Halo", { kind: "5 inch freestyle", videoSystem: "HDZero", notes: "daily" }),
                craft("Pocket", { kind: "3 inch", videoSystem: "analog" }),
            ],
        }),
        1000,
    );

    check("the first save creates it", first.ok === true && first.created === true);
    eq("and the name comes back", first.ok ? first.profile.name : "", "Rook");

    const stored = await getProfile(db, A);
    eq("the bio is stored with its paragraphs", stored.bio, "Been flying since the Vortex.\n\nMostly freestyle.");
    same("the aircraft are in the order they were sent", stored.aircraft.map((a) => a.name), ["Halo", "Pocket"]);
    same("with positions to match", stored.aircraft.map((a) => a.position), [0, 1]);

    // The fleet is replaced, not merged. A second save that appended would
    // give a member two Halos and no way to remove either.
    const second = await saveProfile(
        db,
        A,
        someProfile({
            pilotName: "Rook",
            aircraft: [craft("Halo", { kind: "5 inch freestyle", videoSystem: "HDZero", notes: "rebuilt" })],
        }),
        2000,
    );
    check("the second save updates rather than creating", second.ok === true && second.created === false);

    const after = await getProfile(db, A);
    same("the fleet is replaced, not appended to", after.aircraft.map((a) => a.name), ["Halo"]);
    eq("and the row count matches what is shown", sqlite.prepare("SELECT COUNT(*) AS n FROM pilot_aircraft").get().n, 1);
    eq("created_at survives an update", after.createdAt, 1000);
    eq("updated_at moves", after.updatedAt, 2000);
    eq("there is still exactly one profile row", sqlite.prepare("SELECT COUNT(*) AS n FROM pilot_profiles").get().n, 1);

    // The page falls back to the Discord identity, which is never copied into
    // the profile table: it is overwritten on every sign in and a copy here
    // would go stale against the account it belongs to.
    const page = await getPilotPage(db, A);
    eq("the page carries the Discord handle", page.handle, "rook_fpv");
    eq("and the avatar", page.avatarUrl, "https://cdn.discordapp.com/avatars/a.png");

    eq("an unknown member has no page at all", await getPilotPage(db, "zzzzzzzzzzzzzzzzzzzz"), null);

    addMember(sqlite, B, "wren");
    const blank = await getPilotPage(db, B);
    check("a member who has written nothing still has a page shape", blank !== null);
    check("but it reports no content", hasContent(blank) === false);
    eq("and falls back to their handle", blank.name, "wren");
}

/* ------------------------------------------------------------ the parts */

console.log("\nthe parts on an aircraft");

{
    // Every part, filled in, through the real cleaner and the real store.
    // Written as a loop over AIRCRAFT_PARTS rather than ten assertions,
    // because the failure this guards against is a part that was added to the
    // interface and the form and left out of the column list or the bind
    // order, and that failure is per field: a hand written check covers the
    // fields somebody remembered.
    const { db, sqlite } = freshDb();
    addMember(sqlite, A, "rook_fpv");

    const filled = Object.fromEntries(AIRCRAFT_PARTS.map((part, i) => [part, `${part}-${i}`]));
    const saved = await saveProfile(
        db,
        A,
        someProfile({ aircraft: [{ ...craft("Lazarus"), ...filled }] }),
        1000,
    );
    check("a fleet with every part fills saves", saved.ok === true);

    const stored = await getProfile(db, A);
    const back = stored.aircraft[0];
    for (const part of AIRCRAFT_PARTS) {
        eq(`${part} comes back as it went in`, back[part], filled[part]);
    }

    // The bind order is the thing a loop like the one above cannot check on
    // its own: ten values that all round-trip could still be ten values in
    // the wrong columns if the test data were identical. The `-i` suffix
    // above is what makes this assertion mean something.
    eq("and not shuffled between columns", back.frame, "frame-0");
    eq("nor the last one into the first", back.weight, "weight-9");

    // Partial is the normal state, so it has to be a state the store can
    // hold: a member who knows their frame and nothing else.
    await saveProfile(
        db,
        A,
        someProfile({ aircraft: [craft("Skye", { frame: "BetaFPV Air65 II" })] }),
        2000,
    );
    const partial = (await getProfile(db, A)).aircraft[0];
    eq("a part nobody filled in is empty, never null", partial.motors, "");
    eq("and the one they did is kept", partial.frame, "BetaFPV Air65 II");

    // The cap is the cleaner's job, the same way every other length is.
    const long = "x".repeat(MAX_AIRCRAFT_PART + 40);
    const cleaned = cleanProfile({ aircraft: [{ name: "Lazarus", frame: long }] }, 1000);
    check("an over-long part is cut rather than refused", cleaned.ok === true);
    eq(
        "and cut to the limit",
        cleaned.ok ? cleaned.profile.aircraft[0].frame.length : -1,
        MAX_AIRCRAFT_PART,
    );

    // A part is one line. The form uses a text input, so a newline only
    // arrives from a paste or from something that is not the form at all.
    const pasted = cleanProfile(
        { aircraft: [{ name: "Lazarus", motors: "T-Motor F60\nPro IV 1950KV" }] },
        1000,
    );
    eq(
        "a pasted newline does not become a second line",
        pasted.ok ? pasted.profile.aircraft[0].motors : "",
        "T-Motor F60 Pro IV 1950KV",
    );

    // An aircraft row with parts but no name is still a row with no aircraft
    // on it, and goes the same way a nameless row has always gone.
    // The pilot name is there to keep the profile from being empty, since an
    // empty profile is refused on its own account and would mask the drop.
    const nameless = cleanProfile(
        { pilotName: "Rook", aircraft: [{ name: "  ", frame: "Source One" }] },
        1000,
    );
    same(
        "a nameless row full of parts is still dropped",
        nameless.ok ? nameless.profile.aircraft : null,
        [],
    );

    // Both halves of the pair the migration argues for. An AIO build answers
    // in `stack` and leaves `esc` blank; a stack build answers in both.
    await saveProfile(
        db,
        A,
        someProfile({
            aircraft: [
                craft("Skye", { stack: "BetaFPV F4 1S 5A AIO" }),
                craft("Lazarus", { stack: "SpeedyBee F405 V4", esc: "SpeedyBee 55A 4 in 1" }),
            ],
        }),
        3000,
    );
    const pair = (await getProfile(db, A)).aircraft;
    eq("an AIO build fills the stack and not the ESC", `${pair[0].stack}|${pair[0].esc}`, "BetaFPV F4 1S 5A AIO|");
    eq("a stack build fills both", `${pair[1].stack}|${pair[1].esc}`, "SpeedyBee F405 V4|SpeedyBee 55A 4 in 1");
}

{
    // The labels are what the form and the profile page both print. A part
    // with no label renders as an input with nothing on it, which is a field
    // nobody can fill in correctly.
    for (const part of AIRCRAFT_PARTS) {
        check(`${part} has a label`, Boolean(AIRCRAFT_PART_LABELS[part]));
    }
    eq(
        "and there are no labels for parts that do not exist",
        Object.keys(AIRCRAFT_PART_LABELS).length,
        AIRCRAFT_PARTS.length,
    );

    // The columns are named the same as the interface keys, which is what
    // lets the store build its column list out of AIRCRAFT_PARTS. If that
    // ever stops being true the store's SELECT works and its INSERT binds
    // into the wrong columns, so it is worth asserting rather than assuming.
    const parts = readFileSync(
        new URL("../migrations/0010_pilot_aircraft_parts.sql", import.meta.url),
        "utf8",
    );
    for (const part of AIRCRAFT_PARTS) {
        check(
            `${part} is a column, NOT NULL and empty by default`,
            new RegExp(`ADD COLUMN ${part} TEXT NOT NULL DEFAULT ''`).test(parts),
        );
    }
    check(
        "the migration still says these tables are not joined to the hangar",
        /join/i.test(parts) && /hangar/i.test(parts),
    );
}

/* ------------------------------------------------------------ member scope */

console.log("\none member cannot reach another's profile");

{
    const { db, sqlite } = freshDb();
    addMember(sqlite, A, "rook_fpv");
    addMember(sqlite, B, "wren");

    await saveProfile(db, A, someProfile({ pilotName: "Rook", aircraft: [craft("Halo")] }), 1000);
    await saveProfile(db, B, someProfile({ pilotName: "Wren", aircraft: [craft("Kestrel")] }), 1000);

    eq("A reads their own name", (await getProfile(db, A)).pilotName, "Rook");
    eq("B reads their own", (await getProfile(db, B)).pilotName, "Wren");
    same("and their own aircraft only", (await getProfile(db, B)).aircraft.map((a) => a.name), ["Kestrel"]);

    // Saving as A must not touch B, which is what the member_id predicate on
    // every statement is for. The aircraft DELETE is the dangerous one: a
    // missing predicate there would empty the whole table.
    await saveProfile(db, A, someProfile({ pilotName: "Rook", aircraft: [craft("Halo 2")] }), 2000);
    same("A saving again leaves B's fleet alone", (await getProfile(db, B)).aircraft.map((a) => a.name), ["Kestrel"]);

    check("deleting A's profile reports it went", (await deleteProfile(db, A)) === true);
    eq("A's profile is gone", await getProfile(db, A), null);
    eq("A's aircraft went with it", sqlite.prepare("SELECT COUNT(*) AS n FROM pilot_aircraft WHERE member_id = ?").get(A).n, 0);
    check("B is untouched", (await getProfile(db, B)) !== null);
    eq("including their fleet", sqlite.prepare("SELECT COUNT(*) AS n FROM pilot_aircraft WHERE member_id = ?").get(B).n, 1);
    check("deleting nothing says so rather than pretending", (await deleteProfile(db, A)) === false);

    // A session naming a member that is no longer in the table must not write
    // a profile with nothing behind it.
    const orphan = await saveProfile(db, "cccccccccccccccccccc", someProfile({ bio: "hello" }), 3000);
    check("a profile cannot be saved for a member who does not exist", orphan.ok === false);
    eq("and nothing was written", sqlite.prepare("SELECT COUNT(*) AS n FROM pilot_profiles").get().n, 1);
}

/* ------------------------------------------------------------- the directory */

console.log("\nthe directory, which is a union of two halves");

{
    const { db, sqlite } = freshDb();
    const nowMs = 1_000_000;
    const day = 24 * 60 * 60 * 1000;

    const WRITER = "aaaaaaaaaaaaaaaaaaaa";
    const FLIER = "bbbbbbbbbbbbbbbbbbbb";
    const HIDDEN = "cccccccccccccccccccc";
    const HIDDEN_FLIER = "dddddddddddddddddddd";
    const LURKER = "eeeeeeeeeeeeeeeeeeee";
    const STALE = "ffffffffffffffffffff";

    addMember(sqlite, WRITER, "rook_fpv");
    addMember(sqlite, FLIER, "wren");
    addMember(sqlite, HIDDEN, "quiet");
    addMember(sqlite, HIDDEN_FLIER, "quiet_flier");
    addMember(sqlite, LURKER, "lurker");
    addMember(sqlite, STALE, "last_month");

    // Wrote a profile, has nothing up. This is most of the club most of the
    // week, and the old directory showed none of them.
    await saveProfile(db, WRITER, someProfile({ pilotName: "Rook", bio: "Freestyle, mostly." }), nowMs - 5000);

    // Has footage up, never filled anything in. The old directory was right
    // about this half, and dropping it would lose the member the page is most
    // useful for on a Sunday.
    addCollection(sqlite, "k1", FLIER, { createdAt: nowMs - 1000, expiresAt: nowMs + day });

    // Unlisted, nothing up: absent, the same way an unlisted collection is.
    await saveProfile(db, HIDDEN, someProfile({ pilotName: "Quiet", visibility: "unlisted" }), nowMs - 4000);

    // Unlisted profile, but a listed collection up: present, because that
    // collection is listed and they chose to make it so.
    await saveProfile(db, HIDDEN_FLIER, someProfile({ pilotName: "Quiet Flier", visibility: "unlisted" }), nowMs - 3000);
    addCollection(sqlite, "k2", HIDDEN_FLIER, { createdAt: nowMs - 2000, expiresAt: nowMs + day });

    // Signed in once, wrote nothing, has nothing up.
    // Nothing to do: LURKER is here to be absent.

    // Had a collection, and it expired. Gone, not hidden.
    addCollection(sqlite, "k3", STALE, { createdAt: nowMs - 10 * day, expiresAt: nowMs - day });

    // An unlisted collection is not a reason to appear either.
    addCollection(sqlite, "k4", LURKER, {
        createdAt: nowMs - 500,
        expiresAt: nowMs + day,
        visibility: "unlisted",
    });

    const directory = await listDirectory(db, nowMs);
    const ids = directory.map((p) => p.memberId);

    check("a written profile with nothing up is listed", ids.includes(WRITER));
    check("a live collection with no profile is listed", ids.includes(FLIER));
    check("an unlisted profile with nothing up is not", !ids.includes(HIDDEN));
    check("an unlisted profile with a listed collection is", ids.includes(HIDDEN_FLIER));
    check("a member with neither is not", !ids.includes(LURKER));
    check("an unlisted collection is not a reason to appear", !ids.includes(LURKER));
    check("an expired collection is not either", !ids.includes(STALE));
    eq("which is three rows and no others", directory.length, 3);

    // Ordered by who has flown most recently, so the top of the page is the
    // club this week rather than whoever signed up first.
    eq("the most recent flier is first", ids[0], FLIER);
    eq("then the next most recent", ids[1], HIDDEN_FLIER);
    eq("and the writers follow", ids[2], WRITER);

    const flier = directory.find((p) => p.memberId === FLIER);
    eq("a member with no profile is named by their handle", flier.name, "wren");
    check("and is marked as having written nothing", flier.hasProfile === false);
    eq("their live collections are counted", flier.collections, 1);

    const writer = directory.find((p) => p.memberId === WRITER);
    eq("a writer is named by what they typed", writer.name, "Rook");
    eq("their tagline is their own first line", writer.tagline, "Freestyle, mostly.");
    eq("and they have nothing up, which is normal", writer.collections, 0);
}

/* --------------------------------------------- addresses, links, photos */

console.log("\nclaiming an address, and replacing a set of links");

{
    const { db, sqlite } = freshDb();
    const A = "aaaaaaaaaaaaaaaaaaaa";
    const B = "bbbbbbbbbbbbbbbbbbbb";
    const C = "cccccccccccccccccccc";
    addMember(sqlite, A, "rook_fpv");
    addMember(sqlite, B, "other_rook");
    addMember(sqlite, C, "third");

    const first = await saveProfile(db, A, someProfile({ pilotName: "Rook" }), 1000);
    eq("an address is minted from the name", first.ok ? first.profile.slug : "", "rook");

    // The second Rook gets a number, and is not handed the first one's page.
    const second = await saveProfile(db, B, someProfile({ pilotName: "Rook" }), 1100);
    eq("a second of the same name is numbered", second.ok ? second.profile.slug : "", "rook-2");

    const third = await saveProfile(db, C, someProfile({ pilotName: "Rook" }), 1200);
    eq("and a third keeps counting", third.ok ? third.profile.slug : "", "rook-3");

    // The property that protects every link anybody has already shared.
    const renamed = await saveProfile(
        db,
        A,
        someProfile({ pilotName: "Rook Harper" }),
        1300,
    );
    eq(
        "changing the name does not move the page",
        renamed.ok ? renamed.profile.slug : "",
        "rook",
    );

    const taken = await saveProfile(
        db,
        B,
        someProfile({ pilotName: "Rook", slug: "rook" }),
        1400,
    );
    check("asking for a taken address is refused", taken.ok === false);
    eq("with a conflict", taken.ok === false ? taken.status : 0, 409);
    check(
        "and it is not silently numbered instead",
        taken.ok === false && taken.message.includes("rook"),
    );

    const own = await saveProfile(
        db,
        A,
        someProfile({ pilotName: "Rook", slug: "rook" }),
        1500,
    );
    check("but asking for your own is fine", own.ok === true);

    const moved = await saveProfile(
        db,
        A,
        someProfile({ pilotName: "Rook", slug: "harper" }),
        1600,
    );
    eq("a chosen address is taken as given", moved.ok ? moved.profile.slug : "", "harper");

    eq("and resolves to its member", await memberIdForSlug(db, "harper"), A);
    eq("an unknown address resolves to nobody", await memberIdForSlug(db, "nobody"), null);
    // Every profile written before 0008 has slug '', and a lookup of '' must
    // not come back with whichever one the index reaches first.
    eq("and an empty address resolves to nobody", await memberIdForSlug(db, ""), null);

    // Links and videos: replaced on every save, never merged.
    const withLinks = await saveProfile(
        db,
        A,
        someProfile({
            pilotName: "Rook",
            slug: "harper",
            links: [link("https://example.com/a", "Site"), link("https://example.com/b")],
            videos: [link("https://youtu.be/dQw4w9WgXcQ", "A pack")],
        }),
        1700,
    );
    check("links save", withLinks.ok === true);

    const stored = await getProfile(db, A);
    same("in the order they were sent", stored.links.map((l) => l.url), [
        "https://example.com/a",
        "https://example.com/b",
    ]);
    same("with their positions", stored.links.map((l) => l.position), [0, 1]);
    eq("a label is kept", stored.links[0].label, "Site");
    eq("and an unlabelled one is empty, not missing", stored.links[1].label, "");
    same("videos are their own list", stored.videos.map((l) => l.label), ["A pack"]);

    await saveProfile(
        db,
        A,
        someProfile({
            pilotName: "Rook",
            slug: "harper",
            links: [link("https://example.com/c")],
            videos: [],
        }),
        1800,
    );
    const resaved = await getProfile(db, A);
    same("a second save replaces rather than doubles", resaved.links.map((l) => l.url), [
        "https://example.com/c",
    ]);
    eq("and an emptied list is emptied", resaved.videos.length, 0);

    // One member's save must not touch another's rows. The delete inside a
    // save is scoped by member_id on the row, the same way the aircraft delete
    // is, and this is what would catch losing that predicate.
    const otherBefore = await getProfile(db, B);
    await saveProfile(db, A, someProfile({ pilotName: "Rook", slug: "harper" }), 1900);
    const otherAfter = await getProfile(db, B);
    eq(
        "and never reaches another member's links",
        JSON.stringify(otherAfter.links),
        JSON.stringify(otherBefore.links),
    );

    /* ---- the photo, against a bucket that is a Map ---- */

    const objects = new Map();
    const bucket = {
        put: async (key, bytes, opts) => {
            objects.set(key, { bytes, opts });
        },
        delete: async (key) => {
            objects.delete(key);
        },
        get: async (key) => objects.get(key) ?? null,
    };

    const D = "dddddddddddddddddddd";
    addMember(sqlite, D, "newcomer");

    // A member who uploads a photo before typing anything has no profile row.
    // An UPDATE would be a silent no-op and the object would be unreachable.
    eq("a newcomer has no profile", await getProfile(db, D), null);
    const put = await putPhoto(db, bucket, D, jpegBytes(), 2000);
    check("a photo saves", put.ok === true);
    const madeByPhoto = await getProfile(db, D);
    check("and makes the profile row it needs", madeByPhoto !== null);
    eq("recording when", madeByPhoto.photoAt, 2000);
    check("the object is in the bucket", objects.has(photoKey(D)));
    eq(
        "with the type read off the bytes",
        objects.get(photoKey(D)).opts.httpMetadata.contentType,
        "image/jpeg",
    );

    // A form save must not undo an upload from another tab.
    await saveProfile(db, D, someProfile({ pilotName: "Newcomer" }), 2100);
    eq("saving the form leaves the photo alone", (await getProfile(db, D)).photoAt, 2000);

    const bad = await putPhoto(db, bucket, D, new TextEncoder().encode("<html>"), 2200);
    check("a file that is not an image is refused", bad.ok === false);
    eq("and the old photo is untouched", (await getProfile(db, D)).photoAt, 2000);

    await removePhoto(db, bucket, D, 2300);
    eq("removing clears the column", (await getProfile(db, D)).photoAt, 0);
    check("and takes the object with it", !objects.has(photoKey(D)));

    // Deleting a profile has to take the photo too, which is what the routes
    // do; here the two halves are checked to work in that order.
    await putPhoto(db, bucket, D, jpegBytes(), 2400);
    await deleteProfile(db, D);
    await removePhoto(db, bucket, D, 2500);
    check("a deleted profile leaves no face behind", !objects.has(photoKey(D)));
    eq("and no links behind either", sqlite.prepare("SELECT COUNT(*) AS n FROM pilot_links WHERE member_id = ?").get(D).n, 0);

    sqlite.close();
}

/* ----------------------------------------------------------------- slugs */

console.log("\nthe address of a page");

eq("a name becomes a slug", slugify("Nicholas Young"), "nicholas-young");
eq("accents are folded, not dropped", slugify("Jörg Müller"), "jorg-muller");
eq("punctuation becomes one hyphen", slugify("@dani!!  (fpv)"), "dani-fpv");
eq("and the ends are trimmed", slugify("  --rook--  "), "rook");
eq("nothing foldable is nothing", slugify("日本語"), "");

eq("an empty address is allowed", cleanSlug("").ok, true);
eq("and means work one out", cleanSlug("").slug, "");
eq("a good one is kept", cleanSlug("Dani").slug, "dani");
check("a leading hyphen is refused", cleanSlug("-dani").ok === false);
check("a trailing hyphen is refused", cleanSlug("dani-").ok === false);
check("a doubled hyphen is refused", cleanSlug("da--ni").ok === false);
check("an underscore is refused", cleanSlug("da_ni").ok === false);
check("a space is refused", cleanSlug("da ni").ok === false);
check("one character is too short", cleanSlug("d").ok === false);
check("and over the limit is too long", cleanSlug("d".repeat(41)).ok === false);

// The reserved list exists so a member cannot shadow a page the site owns.
for (const word of RESERVED_SLUGS) {
    check(`"${word}" is kept for the site`, cleanSlug(word).ok === false);
}
check("including the one the photo route needs", RESERVED_SLUGS.includes("photo"));
check("and the edit form's own address", RESERVED_SLUGS.includes("edit"));

// The takeover guard. /pilots/<thing> resolves a slug before it falls back to
// a member id, so a slug shaped like an id would be handed another member's
// URL. This is the single most important assertion in this section.
check(
    "a slug shaped like a member id is refused",
    cleanSlug("qqtgny7j8we2a070bxm0").ok === false,
);
check(
    "and the refusal says why",
    cleanSlug("qqtgny7j8we2a070bxm0").message.includes("member id"),
);
check(
    "a 19 character string is still a fine slug",
    cleanSlug("qqtgny7j8we2a070bxm").ok === true,
);

eq("a derived slug prefers the name", deriveSlug("Rook", "rook_fpv"), "rook");
eq("and falls back to the handle", deriveSlug("", "rook_fpv"), "rook-fpv");
eq("and gives up rather than inventing", deriveSlug("", ""), "");

eq("the first attempt is the base", nextSlug("dani", 1), "dani");
eq("the second is numbered", nextSlug("dani", 2), "dani-2");
eq("and a numbered base does not stack", nextSlug("dani-2", 3), "dani-3");
check("a numbered slug still fits the limit", nextSlug("d".repeat(40), 12).length <= 40);

eq("a page with an address is at it", profileHref("dani", "abc"), "/pilots/dani");
eq("and one without keeps its id", profileHref("", "abc"), "/pilots/abc");

/* -------------------------------------------------------------- the bio */

console.log("\nrendering a bio, which is the one place member text becomes HTML");

/**
 * The property that matters: no input produces a tag this renderer did not
 * write. Rather than checking a handful of payloads by eye, every angle
 * bracket in the output is matched against the closed set of tags
 * `markdown.ts` is allowed to emit, and anything else fails.
 */
const ALLOWED_TAGS = [
    "p", "br", "strong", "em", "code", "a", "ul", "ol", "li", "blockquote", "h3", "h4",
];

function onlyAllowedTags(html) {
    for (const match of html.matchAll(/<\/?([a-zA-Z0-9]+)/g)) {
        if (!ALLOWED_TAGS.includes(match[1].toLowerCase())) return match[1];
    }
    return null;
}

const NASTY = [
    "<script>alert(1)</script>",
    "<img src=x onerror=alert(1)>",
    "<iframe src=//evil.test></iframe>",
    "<style>body{display:none}</style>",
    "<svg/onload=alert(1)>",
    "</p><script>alert(1)</script><p>",
    "[click](javascript:alert(1))",
    "[click](JaVaScRiPt:alert(1))",
    "[click](data:text/html,<script>alert(1)</script>)",
    "[click](vbscript:msgbox)",
    "[click](  javascript:alert(1)  )",
    "![img](https://evil.test/x.png)",
    '**bold" onmouseover="alert(1)**',
    "`<script>`",
    "> <script>alert(1)</script>",
    "- <script>alert(1)</script>",
    "## <script>alert(1)</script>",
    "**unclosed",
    "`unclosed",
    "[unclosed](https://example.com",
];

let nastyClean = true;
for (const payload of NASTY) {
    const html = renderMarkdown(payload);
    const bad = onlyAllowedTags(html);
    if (bad) {
        nastyClean = false;
        console.error(`        ${payload}  ->  <${bad}`);
    }
}
check("no payload produces a tag the renderer does not write", nastyClean);

let noScriptUrls = true;
for (const payload of NASTY) {
    const html = renderMarkdown(payload);
    if (/href\s*=\s*"(?!https?:)/i.test(html)) {
        noScriptUrls = false;
        console.error(`        ${payload}  ->  ${html}`);
    }
}
check("and no href is anything but http or https", noScriptUrls);

check(
    "a script tag comes out as text",
    renderMarkdown("<script>alert(1)</script>").includes("&lt;script&gt;"),
);
check(
    "a javascript link comes out as the words that were typed",
    renderMarkdown("[click](javascript:alert(1))").includes("[click](javascript:alert(1))"),
);
check(
    "and is not a link at all",
    !renderMarkdown("[click](javascript:alert(1))").includes("<a "),
);

eq("a paragraph is a paragraph", renderMarkdown("Hello."), "<p>Hello.</p>");
eq("a blank line starts another", renderMarkdown("One.\n\nTwo."), "<p>One.</p><p>Two.</p>");
eq("a single newline is a break", renderMarkdown("One.\nTwo."), "<p>One.<br />Two.</p>");
eq("two stars are bold", renderMarkdown("a **b** c"), "<p>a <strong>b</strong> c</p>");
eq("one star is italic", renderMarkdown("a *b* c"), "<p>a <em>b</em> c</p>");
eq("backticks are code", renderMarkdown("a `b` c"), "<p>a <code>b</code> c</p>");
eq(
    "a dash list is a list",
    renderMarkdown("- one\n- two"),
    "<ul><li>one</li><li>two</li></ul>",
);
eq(
    "a numbered list is a list",
    renderMarkdown("1. one\n2. two"),
    "<ol><li>one</li><li>two</li></ol>",
);
eq("a quote is a quote", renderMarkdown("> said"), "<blockquote>said</blockquote>");
eq("two hashes are a small heading", renderMarkdown("## Gear"), "<h3>Gear</h3>");
eq("three hashes are smaller", renderMarkdown("### Gear"), "<h4>Gear</h4>");
check(
    "a heading never outranks the page",
    !renderMarkdown("## Gear").includes("<h1") && !renderMarkdown("## Gear").includes("<h2"),
);

/**
 * The block model, which is where this renderer was actually wrong.
 *
 * Every case above puts one kind of line in a block of its own, and all of
 * them passed while the live site printed `##` and `-` on an event page. A
 * blank line used to be load bearing: a heading counted only as the single
 * line of its block, and a list only when every line of the block was an
 * item, so the moment somebody wrote a heading with its paragraph on the next
 * line the whole block fell through to a paragraph and the markers came out as
 * characters. These cases are all written without the blank lines.
 */
eq(
    "a heading needs no blank line after it",
    renderMarkdown("## What to bring\nCharged packs."),
    "<h3>What to bring</h3><p>Charged packs.</p>",
);
eq(
    "a list starts at its first item rather than at a blank line",
    renderMarkdown("## What to bring\n- Packs\n- Goggles"),
    "<h3>What to bring</h3><ul><li>Packs</li><li>Goggles</li></ul>",
);
eq(
    "prose then a list, in one block",
    renderMarkdown("Bring:\n- Packs\n- Goggles"),
    "<p>Bring:</p><ul><li>Packs</li><li>Goggles</li></ul>",
);
eq(
    "a list then prose, in one block",
    renderMarkdown("- Packs\n- Goggles\nThat is all."),
    "<ul><li>Packs</li><li>Goggles</li></ul><p>That is all.</p>",
);
eq(
    "a numbered list mid block",
    renderMarkdown("Steps:\n1. one\n2. two"),
    "<p>Steps:</p><ol><li>one</li><li>two</li></ol>",
);
eq(
    "a quote mid block",
    renderMarkdown("He said:\n> this"),
    "<p>He said:</p><blockquote>this</blockquote>",
);
eq(
    "two headings and their paragraphs, no blank line anywhere",
    renderMarkdown("## One\nFirst.\n## Two\nSecond."),
    "<h3>One</h3><p>First.</p><h3>Two</h3><p>Second.</p>",
);
eq(
    "one hash is demoted rather than printed",
    renderMarkdown("# Gear"),
    "<h3>Gear</h3>",
);
eq("and four hashes are too", renderMarkdown("#### Gear"), "<h4>Gear</h4>");
check(
    "no heading level anybody can type reaches h1 or h2",
    ["#", "##", "###", "####", "#####", "######"].every(
        (hashes) => !/<h[12]/.test(renderMarkdown(`${hashes} Gear`)),
    ),
);
eq(
    "a hash with no space after it is still just words",
    renderMarkdown("#notaheading"),
    "<p>#notaheading</p>",
);

/**
 * The event page that found all of this, in the shape it was written in:
 * headings with their text on the next line, and a bullet list straight under
 * a heading. Before the fix every one of these markers was on screen.
 */
{
    const body =
        "## What to Expect\nStop by for breakfast.\n\n" +
        "## Travel\nParking is free downtown on Sundays.\nGarage parking costs about $10.\n\n" +
        "## What to Bring\n- A whoop\n- Charged controller\n- Warm clothes";
    const html = renderMarkdown(body);
    eq(
        "the page that found this renders as three sections",
        html,
        "<h3>What to Expect</h3><p>Stop by for breakfast.</p>" +
            "<h3>Travel</h3><p>Parking is free downtown on Sundays.<br />Garage parking costs about $10.</p>" +
            "<h3>What to Bring</h3><ul><li>A whoop</li><li>Charged controller</li><li>Warm clothes</li></ul>",
    );
    check("and leaves no hash on screen", !html.includes("#"));
    check("and no bullet character", !html.includes("<p>-") && !html.includes("<br />-"));
}

/* ------------------------------- the same renderer, for a one line field */

/**
 * `renderInline` is the event description's renderer: the same inline pass
 * with no block wrapper, because that field is one line by construction and a
 * `<p>` of its own would only nest inside the page's.
 */
eq("inline markup comes back unwrapped", renderInline("a **b** c"), "a <strong>b</strong> c");
check(
    "an inline link still leaves with noopener",
    renderInline("[x](https://example.com)").includes('rel="noopener noreferrer"'),
);
eq("inline escapes what it does not know", renderInline("<script>"), "&lt;script&gt;");
eq("an empty description is nothing at all", renderInline(""), "");
eq("and a non-string is nothing", renderInline(null), "");

let inlineClean = true;
for (const payload of NASTY) {
    const html = renderInline(payload);
    const bad = onlyAllowedTags(html);
    if (bad || /href\s*=\s*"(?!https?:)/i.test(html)) {
        inlineClean = false;
        console.error(`        ${payload}  ->  ${html}`);
    }
}
check("and it holds the same two properties the block renderer does", inlineClean);
check(
    "a link leaves with noopener",
    renderMarkdown("[x](https://example.com)").includes('rel="noopener noreferrer"'),
);
eq("an unclosed marker is text", renderMarkdown("**unclosed"), "<p>**unclosed</p>");
eq("an empty bio is nothing at all", renderMarkdown(""), "");
eq("and so is whitespace", renderMarkdown("   \n\n  "), "");
eq("a non-string is nothing", renderMarkdown(null), "");

eq("escaping covers the five", escapeHtml(`<>&"'`), "&lt;&gt;&amp;&quot;&#39;");

eq("plain text drops the markup", plainText("## Gear\n\n**bold** and `code`"), "Gear\n\nbold and code");
eq("and keeps the words of a link", plainText("[my channel](https://e.test)"), "my channel");
eq(
    "a tagline never starts with a hash",
    tagline("## Gear\n\nSomething else."),
    "Gear",
);

/* ------------------------------------------------------------- the photo */

console.log("\nthe photo, whose type is read rather than believed");

const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2]);
const webp = new Uint8Array([
    0x52, 0x49, 0x46, 0x46, 1, 2, 3, 4, 0x57, 0x45, 0x42, 0x50, 1,
]);
// RIFF, but a WAV rather than a WebP. A check on the first four bytes alone
// would accept this, which is why the form type at offset 8 is checked too.
const wav = new Uint8Array([
    0x52, 0x49, 0x46, 0x46, 1, 2, 3, 4, 0x57, 0x41, 0x56, 0x45, 1,
]);
const html = new TextEncoder().encode("<html><script>alert(1)</script>");

eq("a jpeg is a jpeg", sniffImage(jpeg), "image/jpeg");
eq("a png is a png", sniffImage(png), "image/png");
eq("a webp is a webp", sniffImage(webp), "image/webp");
eq("a wav is not a webp", sniffImage(wav), null);
eq("and a page of HTML is not an image", sniffImage(html), null);
eq("nor is a gif, which is not on the list", sniffImage(new TextEncoder().encode("GIF89a")), null);

check("an empty upload is refused", checkPhoto(new Uint8Array(0)).ok === false);
check(
    "a file that only claims to be an image is refused",
    checkPhoto(html).ok === false && checkPhoto(html).status === 415,
);
const huge = new Uint8Array(3 * 1024 * 1024);
huge.set(jpeg, 0);
check(
    "and an oversized one is refused on its size",
    checkPhoto(huge).ok === false && checkPhoto(huge).status === 413,
);
check("a real jpeg is accepted", checkPhoto(jpeg).ok === true);

eq("a key is derived from the member", photoKey("abc"), "pilots/abc/photo");
check(
    "and the URL carries the cache buster",
    photoUrl("abc", 1700000000000).includes("?v=1700000000000"),
);

/* ------------------------------------------------------------- the videos */

console.log("\nvideos, and what may reach an iframe");

eq("a watch link is YouTube", parseVideo("https://www.youtube.com/watch?v=dQw4w9WgXcQ")?.id, "dQw4w9WgXcQ");
eq("a short link is YouTube", parseVideo("https://youtu.be/dQw4w9WgXcQ")?.id, "dQw4w9WgXcQ");
eq("a short is YouTube", parseVideo("https://www.youtube.com/shorts/dQw4w9WgXcQ")?.id, "dQw4w9WgXcQ");
eq("an embed is YouTube", parseVideo("https://youtube.com/embed/dQw4w9WgXcQ")?.id, "dQw4w9WgXcQ");
eq("vimeo is vimeo", parseVideo("https://vimeo.com/123456789")?.id, "123456789");
eq("and so is its player", parseVideo("https://player.vimeo.com/video/123456789")?.id, "123456789");
eq("a channel is not a video", parseVideo("https://youtube.com/@propculturefpv"), null);
eq("a playlist is not a video", parseVideo("https://youtube.com/playlist?list=PL1"), null);
eq("somebody's blog is not a video", parseVideo("https://example.com/post"), null);
eq("a javascript url is not a video", parseVideo("javascript:alert(1)"), null);
eq("and neither is nonsense", parseVideo("not a url"), null);

// The src of an iframe is built here from a matched id and a fixed host. It is
// never the string a member typed, which is the whole point.
check(
    "the embed URL is built, not copied",
    parseVideo("https://youtube.com/watch?v=dQw4w9WgXcQ&evil=1")?.embedUrl ===
        "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ",
);
eq(
    "an id with a quote in it is refused",
    parseVideo('https://youtube.com/watch?v=abc"onload=alert(1)'),
    null,
);
eq("and so is one with a slash", parseVideo("https://youtube.com/watch?v=ab/cd"), null);

eq("a label is used when given", linkLabel("My channel", "https://e.test"), "My channel");
eq("the host is the fallback", linkLabel("", "https://www.youtube.com/@x"), "youtube.com");
eq("and something is always printed", linkLabel("", "nonsense"), "Link");

/* ------------------------------------------------------------ the migration */

console.log("\nthe migration itself");

// The ownership predicate is a column on the row, not a join, and a schema
// that lost the NOT NULL would let a scoped delete quietly match nothing.
check(
    "pilot_aircraft carries its own member_id, NOT NULL",
    /CREATE TABLE IF NOT EXISTS pilot_aircraft\s*\([^;]*?member_id\s+TEXT\s+NOT NULL/is.test(migration),
);
check(
    "a profile is keyed by the member, so there can only be one",
    /CREATE TABLE IF NOT EXISTS pilot_profiles\s*\(\s*[^;]*?member_id\s+TEXT\s+PRIMARY KEY/is.test(migration),
);
check(
    "visibility is constrained to the two words the queries filter on",
    /visibility\s+TEXT\s+NOT NULL\s+DEFAULT\s+'listed'\s+CHECK\s*\(visibility IN \('listed', 'unlisted'\)\)/i.test(
        migration,
    ),
);
check(
    "a member's aircraft are indexed in their order",
    /CREATE INDEX IF NOT EXISTS pilot_aircraft_by_member/i.test(migration),
);
check("and the directory's query is indexed", /CREATE INDEX IF NOT EXISTS pilot_profiles_listed/i.test(migration));

// The migration is where the reasoning is written down for whoever reads the
// schema first. Losing these paragraphs would break nothing today and would
// lose the reason for the shape of everything above.
check(
    "the migration still explains why this is not a column on members",
    /upsertMember/i.test(migration) && /sign in/i.test(migration),
);
check(
    "and still says the hangar is not to be joined to this",
    /hangar/i.test(migration) && /do not join/i.test(migration),
);

// 0008 adds the address, the photo and the link rows. The index below is the
// only thing that actually stops two members holding one address: the check in
// `claimSlug` has a window between its read and its write, and closing that
// window is the database's job, not the store's.
check(
    "the slug index is unique",
    /CREATE UNIQUE INDEX IF NOT EXISTS pilot_profiles_slug/i.test(media),
);
check(
    "and partial, so the empty default is not a value two rows can share",
    /pilot_profiles_slug[\s\S]*?WHERE\s+slug\s*!=\s*''/i.test(media),
);
check(
    "pilot_links carries its own member_id, NOT NULL",
    /CREATE TABLE IF NOT EXISTS pilot_links\s*\([^;]*?member_id\s+TEXT\s+NOT NULL/is.test(media),
);
check(
    "and its kind is constrained to the two the page draws",
    /kind\s+TEXT\s+NOT NULL\s+CHECK\s*\(kind IN \('link', 'video'\)\)/i.test(media),
);
check(
    "a member's links are indexed in their order",
    /CREATE INDEX IF NOT EXISTS pilot_links_by_member/i.test(media),
);
// Nobody's links may disappear on the deploy that ships this.
check(
    "the old pair is carried into the new table",
    /INSERT INTO pilot_links[\s\S]*?FROM pilot_profiles[\s\S]*?WHERE video_url != ''/i.test(media) &&
        /INSERT INTO pilot_links[\s\S]*?FROM pilot_profiles[\s\S]*?WHERE social_url != ''/i.test(media),
);
// And the old columns stay, because dropping a column while the previous
// deploy is still answering requests is an outage.
check(
    "and the old columns are not dropped in the same migration",
    !/ALTER TABLE pilot_profiles\s+DROP COLUMN/i.test(media),
);
check(
    "the migration explains why a slug may not look like a member id",
    /member id/i.test(media) && /take over|takeover/i.test(media),
);

/* ----------------------------------------------------------------- result */

console.log(`\n${checks - failures}/${checks} checks passed`);
process.exit(failures > 0 ? 1 : 0);
