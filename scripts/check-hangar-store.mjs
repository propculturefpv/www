#!/usr/bin/env node
/**
 * Checks on the hangar: `src/lib/hangar/redact.ts` and
 * `src/lib/hangar/store.ts`, which between them decide what a Betaflight
 * configuration looks like once this site has stored it, and who can read it
 * back.
 *
 * Three things here are worth more than the rest:
 *
 *   1. Redaction really removes what it claims to. A `dump all` carries
 *      `expresslrs_uid`, which is derived from the pilot's ELRS binding
 *      phrase, so it is key material for their radio link. The check builds a
 *      dump with real secrets in it, redacts it, and asserts the secret bytes
 *      are nowhere in the result, that the redaction happened on the way IN
 *      (the row in the database never held them), and that nothing else in the
 *      file moved.
 *
 *   2. One member cannot reach another's rows. Every read and delete is tried
 *      as the wrong member and has to come back empty, with the right member
 *      as the control so a green run cannot be green because nothing works.
 *
 *   3. A real dump round-trips byte for byte, CRLF line endings and all.
 *
 * The store takes its `D1Database` as an argument and never reaches for a
 * binding, so all of this runs against a real SQLite database (node:sqlite)
 * with the real migration applied and the real statements executed. No server,
 * no Workers runtime, no wrangler.
 *
 *   node scripts/check-hangar-store.mjs
 */

import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";

import {
    REDACTION,
    REDACTIONS,
    isSensitiveDirective,
    isSensitiveSetting,
    redactDump,
    redactLine,
} from "../src/lib/hangar/redact.ts";
import { HISTORY_LIMIT, MAX_DUMP_BYTES } from "../src/lib/hangar/config.ts";
import {
    cleanCraftName,
    deleteConfig,
    deleteCraft,
    getConfig,
    getCraft,
    getLatestConfig,
    listConfigs,
    listCraft,
    storeConfig,
} from "../src/lib/hangar/store.ts";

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
 * node:sqlite.
 *
 * This is a shim for the *interface*, not for the behaviour under test: every
 * SQL string, every bound parameter and every result mapping below is the
 * store's own. If this file had to reimplement the queries it would be testing
 * itself, which is the failure mode most database tests have.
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
        // For the batch below, which needs the statement's own text and params.
        __sql: sql,
        __params: params,
    });

    return {
        prepare: (sql) => statement(sql, []),
        // D1 runs a batch inside one implicit transaction, so this does too.
        batch: async (statements) => {
            sqlite.exec("BEGIN");
            try {
                const out = statements.map((s) => {
                    const result = sqlite.prepare(s.__sql).run(...s.__params);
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

const migrationPath = new URL("../migrations/0006_hangar.sql", import.meta.url);
const migration = readFileSync(migrationPath, "utf8");

function freshDb() {
    const sqlite = new DatabaseSync(":memory:");
    sqlite.exec(migration);
    return { db: d1(sqlite), sqlite };
}

/* ------------------------------------------------------------- the fixture */

// A real, already-redacted `dump all` off a CRAZYBEEF4SX1280. Shared with the
// fleet tool, which diffs dumps against the club standards.
const fixturePath = new URL("./fixtures/halo-dump.txt", import.meta.url);
let fixture;
try {
    fixture = readFileSync(fixturePath, "utf8");
} catch {
    console.error(
        "  FAIL  scripts/fixtures/halo-dump.txt is missing. It is a redacted `dump all` and every check below needs it.",
    );
    process.exit(1);
}

/**
 * The same dump with the real secrets put back, which is what a member's
 * browser actually sends. Everything about redaction is checked against this,
 * because checking a redactor against already-redacted text proves nothing.
 */
const REAL_UID = "0,0,177,166,164,159";
const REAL_MCU = "0044002E3438510C33383132";
const raw = fixture
    .replace(`set expresslrs_uid = ${REDACTION}`, `set expresslrs_uid = ${REAL_UID}`)
    .replace(`set expresslrs_model_id = ${REDACTION}`, "set expresslrs_model_id = 3")
    .replace(`set craft_name = ${REDACTION}`, "set craft_name = Halo")
    .replace(`set pilot_name = ${REDACTION}`, "set pilot_name = Nicholas")
    .replace(`mcu_id ${REDACTION}`, `mcu_id ${REAL_MCU}`);

console.log("\nthe fixture");
check("the fixture is a CRLF dump", raw.includes("\r\n"));
check("the secrets really are in the raw dump", raw.includes(REAL_UID) && raw.includes(REAL_MCU));
check("the raw dump names the pilot", raw.includes("set pilot_name = Nicholas"));
check("the raw dump names the craft twice", raw.includes("set craft_name = Halo") && raw.includes("# name: Halo"));

/* ------------------------------------------------------------- the list */

console.log("\nthe redaction list");

// The floor. Losing any of these is losing the reason this module exists.
for (const key of ["expresslrs_uid", "expresslrs_model_id", "craft_name", "pilot_name"]) {
    check(`${key} is redacted by name`, isSensitiveSetting(key));
}
check("_uid is a redacted suffix", REDACTIONS.suffixes.includes("_uid"));
check("mcu_id is a redacted directive", isSensitiveDirective("mcu_id"));
check("signature is a redacted directive", isSensitiveDirective("signature"));

// Case, because a hand-edited dump can carry anything.
check("matching ignores case", isSensitiveSetting("ExpressLRS_UID"));
check("directive matching ignores case", isSensitiveDirective("MCU_ID"));

// A setting nobody has heard of yet, shaped like a binding secret.
check("an unknown *_uid setting is redacted by suffix", isSensitiveSetting("vtx_uid"));
check("and so is one with a longer name", isSensitiveSetting("some_future_link_uid"));
// The suffix must not match the empty name.
check("a setting named exactly _uid is not matched by its own suffix", !isSensitiveSetting("_uid"));

// The one that would silently break the fleet tool. `osd_craft_name_pos`
// contains the string "craft_name" and is a screen position that gets compared
// against the club OSD standard. Matching by substring rather than by exact
// name would redact it and every layout check would go quietly wrong.
check("osd_craft_name_pos is NOT redacted", !isSensitiveSetting("osd_craft_name_pos"));
check("osd_pilot_name_pos is NOT redacted", !isSensitiveSetting("osd_pilot_name_pos"));
check("expresslrs_domain is NOT redacted", !isSensitiveSetting("expresslrs_domain"));
check("board_name is NOT a redacted directive", !isSensitiveDirective("board_name"));
check("manufacturer_id is NOT a redacted directive", !isSensitiveDirective("manufacturer_id"));

/* --------------------------------------------------------------- one line */

console.log("\none line at a time");

eq(
    "a secret setting is masked, keeping the line shape",
    redactLine("set expresslrs_uid = 0,0,177,166,164,159\r\n").line,
    "set expresslrs_uid = REDACTED\r\n",
);
eq(
    "the line ending is preserved exactly (CRLF stays CRLF)",
    redactLine("set craft_name = Halo\r\n").line.slice(-2),
    "\r\n",
);
eq(
    "a bare LF stays a bare LF",
    redactLine("set craft_name = Halo\n").line,
    "set craft_name = REDACTED\n",
);
eq(
    "a last line with no ending does not gain one",
    redactLine("set craft_name = Halo").line,
    "set craft_name = REDACTED",
);
eq(
    "indentation survives",
    redactLine("    set pilot_name = Nicholas\n").line,
    "    set pilot_name = REDACTED\n",
);
// The CLI accepts `set key=value`, and a dump pasted through an editor or a
// chat client can arrive that way. Missing those would mean storing the secret.
eq(
    "a dump written without spaces around = is still redacted",
    redactLine("set expresslrs_uid=0,0,177,166,164,159").line,
    "set expresslrs_uid = REDACTED",
);
eq(
    "an ordinary setting is returned untouched",
    redactLine("set osd_craft_name_pos = 2103\r\n").line,
    "set osd_craft_name_pos = 2103\r\n",
);
eq(
    "a board directive is masked",
    redactLine(`mcu_id ${REAL_MCU}\r\n`).line,
    "mcu_id REDACTED\r\n",
);
// An argument-less directive says nothing about the board, so it must not gain
// a value it never had. The fixture has exactly this line.
eq(
    "an argument-less `signature` is left alone",
    redactLine("signature \r\n").line,
    "signature \r\n",
);
eq(
    "the craft name in the header comment is masked too",
    redactLine("# name: Halo\r\n").line,
    "# name: REDACTED\r\n",
);
eq(
    "an ordinary comment is untouched",
    redactLine("# pin A03: TIM9 CH2 (AF3)\r\n").line,
    "# pin A03: TIM9 CH2 (AF3)\r\n",
);
eq(
    "a resource line mentioning expresslrs is untouched",
    redactLine("resource RX_SPI_EXPRESSLRS_RESET 1 A08\r\n").line,
    "resource RX_SPI_EXPRESSLRS_RESET 1 A08\r\n",
);

/* ------------------------------------------------------------- whole dump */

console.log("\na whole dump");

const redacted = redactDump(raw);

// The point of the whole module. If any of these three fail, this site is
// storing key material for somebody's radio link.
check("the ELRS UID is gone from the text", !redacted.text.includes(REAL_UID));
check("the MCU id is gone from the text", !redacted.text.includes(REAL_MCU));
check("the pilot's name is gone from the text", !redacted.text.includes("Nicholas"));
check(
    "the craft's name is gone from the text, comment included",
    !redacted.text.includes("Halo"),
);

same("it reports exactly what it masked", redacted.removed, [
    "# name",
    "craft_name",
    "expresslrs_model_id",
    "expresslrs_uid",
    "mcu_id",
    "pilot_name",
]);

// Everything the fleet tool reads has to survive, or a redacted dump would
// stop planning identically to its original.
for (const line of [
    "set osd_craft_name_pos = 2103",
    "set osd_pilot_name_pos = 341",
    "set expresslrs_domain = ISM2400",
    "set rx_spi_protocol = EXPRESSLRS",
    "board_name CRAZYBEEF4SX1280",
    "manufacturer_id HAMO",
]) {
    check(`\`${line}\` survives`, redacted.text.includes(line));
}

const rawLines = raw.split("\r\n");
const outLines = redacted.text.split("\r\n");
eq("the line count does not change", outLines.length, rawLines.length);
// Every ending was CRLF and stayed CRLF: splitting on CRLF gives the same
// count, and stripping the CRLFs leaves no lone LF behind.
eq("no bare LF is introduced", redacted.text.replace(/\r\n/g, "").includes("\n"), false);

// Exactly the six lines that carry a secret differ, and nothing else moved.
// This is the "plans identically to its original" property, checked line by
// line rather than asserted: 1451 of the 1457 lines are untouched bytes.
const moved = rawLines
    .map((line, i) => (line === outLines[i] ? null : i))
    .filter((i) => i !== null);
eq("exactly six lines changed", moved.length, 6);
same(
    "and they are the six secrets, in file order",
    moved.map((i) => outLines[i]),
    [
        "mcu_id REDACTED",
        "# name: REDACTED",
        "set expresslrs_uid = REDACTED",
        "set expresslrs_model_id = REDACTED",
        "set craft_name = REDACTED",
        "set pilot_name = REDACTED",
    ],
);

// Redacting twice changes nothing, which is what makes storing an
// already-redacted dump safe and makes the fixture a fixed point.
eq("redaction is idempotent", redactDump(redacted.text).text, redacted.text);

// The fixture came out of the reference implementation in Rust
// (hangar-core/src/redact.rs). Running this port over it must leave every
// setting and directive exactly as they are; the only line that moves is the
// `# name:` comment, which is this port's one deliberate addition (a website
// storing everyone's dumps should not keep the pilot's name for the craft in a
// comment while masking the same name in the setting two hundred lines below).
{
    const again = redactDump(fixture);
    const before = fixture.split("\r\n");
    const after = again.text.split("\r\n");
    const differing = before
        .map((line, i) => (line === after[i] ? null : i))
        .filter((i) => i !== null);
    eq("the reference fixture moves by exactly one line", differing.length, 1);
    eq("and that line is the name comment", after[differing[0]], "# name: REDACTED");
}

/* --------------------------------------------------------- the round trip */

console.log("\nstorage round trip");

const A = "member-aaaaaaaaaaaaaaaa";
const B = "member-bbbbbbbbbbbbbbbb";

const { db, sqlite } = freshDb();

const stored = await storeConfig(db, A, { name: "Halo", dump: raw });
check("storing a real dump succeeds", stored.ok === true, JSON.stringify(stored));
if (!stored.ok) process.exit(1);

check("it made the craft", stored.created === true);
check("it counted as a change", stored.changed === true);
eq("the craft carries the member's own name", stored.craft.name, "Halo");
// The name cannot come from the dump: `craft_name` is REDACTED by the time
// anything is written, and `board_name` names a board type, not an aircraft.
eq("the board is recorded for display", stored.craft.boardName, "CRAZYBEEF4SX1280");
check("the firmware line is recorded", stored.craft.firmware.startsWith("Betaflight /"));
same("the member is told what was masked", stored.config.redacted, redacted.removed);

const fetched = await getLatestConfig(db, A, stored.craft.id);
check("the configuration comes back", fetched !== null);
eq("byte for byte, it is the redacted dump", fetched.dump, redacted.text);
eq("byte length matches", Buffer.byteLength(fetched.dump, "utf8"), Buffer.byteLength(redacted.text, "utf8"));
eq("the recorded byte count matches the text", fetched.bytes, Buffer.byteLength(redacted.text, "utf8"));
eq("CRLF endings survived the database", fetched.dump.split("\r\n").length, raw.split("\r\n").length);
eq("the trailing bytes are intact", fetched.dump.slice(-40), redacted.text.slice(-40));

/* ------------------------------------------------- redacted on the way in */

console.log("\nredacted on the way in, not on the way out");

// Read straight out of SQLite, bypassing the store entirely, because the
// question is what is written down and not what a getter chooses to return. A
// redactor that ran on read instead of on write would pass every check above
// and still leave the binding phrase sitting in the database.
{
    const row = sqlite
        .prepare("SELECT dump, redacted FROM craft_configs WHERE member_id = ?")
        .get(A);
    check("the stored row does not contain the ELRS UID", !row.dump.includes(REAL_UID));
    check("the stored row does not contain the MCU id", !row.dump.includes(REAL_MCU));
    check("the stored row does not contain the pilot's name", !row.dump.includes("Nicholas"));
    check("the stored row does not contain the craft's name", !row.dump.includes("Halo"));
    check("the row records what was masked", row.redacted.includes("expresslrs_uid"));
    // And the settings themselves are still there, masked, rather than the
    // lines having been dropped: a dump with lines missing would not restore.
    check("the masked settings are present as REDACTED", row.dump.includes("set expresslrs_uid = REDACTED"));
}

/* ------------------------------------------------------------- isolation */

console.log("\none member cannot reach another's");

const bStored = await storeConfig(db, B, { name: "Not Yours", dump: fixture });
check("the second member can store their own", bStored.ok === true);

const aCraft = stored.craft.id;
const aConfig = stored.config.id;

// Reads.
same("B's listing does not include A's craft", (await listCraft(db, B)).map((c) => c.name), ["Not Yours"]);
eq("B cannot read A's craft", await getCraft(db, B, aCraft), null);
same("B cannot list A's revisions", await listConfigs(db, B, aCraft), []);
eq("B cannot read A's configuration by id", await getConfig(db, B, aConfig), null);
eq("B cannot read A's latest configuration", await getLatestConfig(db, B, aCraft), null);

// The control. Every "cannot" above has to be a "can" for the owner, or this
// section would pass just as well against a store where nothing works at all.
check("A can read their own craft", (await getCraft(db, A, aCraft)) !== null);
check("A can read their own configuration", (await getConfig(db, A, aConfig)) !== null);
eq("A's own listing has their craft", (await listCraft(db, A)).length, 1);

// Writes. These are the ones that would be destructive, so they are checked by
// their effect as well as by their return value.
eq("B's delete of A's configuration reports nothing deleted", await deleteConfig(db, B, aConfig), false);
check("and A's configuration is still there", (await getConfig(db, A, aConfig)) !== null);

eq("B's delete of A's craft reports nothing deleted", await deleteCraft(db, B, aCraft), false);
check("and A's craft is still there", (await getCraft(db, A, aCraft)) !== null);
eq(
    "and A's rows are all still in the table",
    sqlite.prepare("SELECT COUNT(*) AS n FROM craft_configs WHERE member_id = ?").get(A).n,
    1,
);

// The delete that should work, so "nothing was deleted" is not the answer to
// everything.
eq("A can delete their own craft", await deleteCraft(db, A, aCraft), true);
eq(
    "and it takes its configurations with it",
    sqlite.prepare("SELECT COUNT(*) AS n FROM craft_configs WHERE member_id = ?").get(A).n,
    0,
);
eq(
    "while B's are untouched",
    sqlite.prepare("SELECT COUNT(*) AS n FROM craft_configs WHERE member_id = ?").get(B).n,
    1,
);

/* ---------------------------------------------------------------- history */

console.log("\nhistory");

{
    const { db: db2 } = freshDb();

    const first = await storeConfig(db2, A, { name: "Halo", dump: raw });
    const again = await storeConfig(db2, A, { name: "Halo", dump: raw });
    check("an unchanged dump is not stored a second time", again.ok && again.changed === false);
    eq("and it points at the revision already held", again.config.id, first.config.id);
    eq("so the craft still has one revision", (await listConfigs(db2, A, first.craft.id)).length, 1);
    check("but the craft was touched", again.craft.updatedAt >= first.craft.updatedAt);

    // Twelve genuinely different configurations, oldest first. Each one moves
    // one OSD element, which is the shape of a real edit and also gives every
    // revision text that can be told apart from the others.
    const ids = [];
    const values = [];
    for (let i = 0; i < HISTORY_LIMIT + 2; i++) {
        const value = 2104 + i;
        const dump = raw.replace("set osd_craft_name_pos = 2103", `set osd_craft_name_pos = ${value}`);
        const result = await storeConfig(db2, A, { name: "Halo", dump });
        check(`revision ${i + 1} stored`, result.ok && result.changed === true);
        ids.push(result.config.id);
        values.push(value);
    }

    const kept = await listConfigs(db2, A, first.craft.id);
    eq(`only ${HISTORY_LIMIT} revisions are kept`, kept.length, HISTORY_LIMIT);
    same(
        "and they are the newest ones, newest first",
        kept.map((c) => c.id),
        ids.slice(-HISTORY_LIMIT).reverse(),
    );

    // The whole point of keeping a history: yesterday's configuration is still
    // there after today's has been stored.
    const yesterday = await getConfig(db2, A, ids[ids.length - 2]);
    check("yesterday's configuration can still be fetched", yesterday !== null);
    check(
        "and it is the older text, not the newest",
        yesterday.dump.includes(`set osd_craft_name_pos = ${values[values.length - 2]}`) &&
            !yesterday.dump.includes(`set osd_craft_name_pos = ${values[values.length - 1]}`),
    );

    const pruned = await getConfig(db2, A, ids[0]);
    eq("the pruned one is gone", pruned, null);

    // Deleting one revision leaves the rest.
    eq("a single revision can be deleted", await deleteConfig(db2, A, ids[ids.length - 1]), true);
    eq("and the others remain", (await listConfigs(db2, A, first.craft.id)).length, HISTORY_LIMIT - 1);
}

/* ------------------------------------------------------------------ names */

console.log("\nnames, because board_name is not one");

{
    const { db: db3 } = freshDb();

    // Two craft on the same board. This is the normal case, not the edge one:
    // a fleet routinely has several airframes flying the same target, so the
    // member's own name is the only thing that tells them apart.
    const halo = await storeConfig(db3, A, { name: "Halo", dump: raw });
    const spare = await storeConfig(db3, A, { name: "Halo spare", dump: raw });
    eq("two names on the same board make two craft", (await listCraft(db3, A)).length, 2);
    check("with the same board recorded on both", halo.craft.boardName === spare.craft.boardName);
    check("and different ids", halo.craft.id !== spare.craft.id);

    // The same name lands on the same craft rather than making a second one.
    const later = await storeConfig(db3, A, {
        name: "Halo",
        dump: raw.replace("set osd_craft_name_pos = 2103", "set osd_craft_name_pos = 2104"),
    });
    eq("uploading again under the same name extends that craft", later.craft.id, halo.craft.id);
    eq("and does not make a third", (await listCraft(db3, A)).length, 2);
    eq("it says so", later.created, false);
    eq("that craft now has two revisions", (await listConfigs(db3, A, halo.craft.id)).length, 2);

    // Two members may both call a craft "Halo"; the UNIQUE is per member.
    const bHalo = await storeConfig(db3, B, { name: "Halo", dump: raw });
    check("another member may use the same name", bHalo.ok === true);
    check("and gets their own craft", bHalo.ok && bHalo.craft.id !== halo.craft.id);

    // Cleaning, because the name is typed and then rendered back.
    eq("whitespace collapses", cleanCraftName("  Halo   spare \n"), "Halo spare");
    eq("control characters come out", cleanCraftName("Halo\u0007spare"), "Halo spare");
    eq("a non-string is empty", cleanCraftName(null), "");
    check("and the length is capped", cleanCraftName("x".repeat(500)).length <= 48);
}

/* --------------------------------------------------------------- refusals */

console.log("\nrefusals");

{
    const { db: db4 } = freshDb();

    const noName = await storeConfig(db4, A, { name: "   ", dump: raw });
    check("a nameless craft is refused", noName.ok === false && noName.status === 400);

    const noDump = await storeConfig(db4, A, { name: "Halo", dump: "" });
    check("an empty dump is refused", noDump.ok === false && noDump.status === 400);

    const notADump = await storeConfig(db4, A, {
        name: "Halo",
        dump: "these are my flight logs, not a config, and they go on for a while",
    });
    check("something that is not a dump is refused", notADump.ok === false && notADump.status === 400);

    const huge = await storeConfig(db4, A, {
        name: "Halo",
        dump: `set craft_name = x\r\n${"# padding\r\n".repeat(MAX_DUMP_BYTES / 10)}`,
    });
    check("an oversized paste is refused", huge.ok === false && huge.status === 413);

    eq("and nothing was stored by any of them", (await listCraft(db4, A)).length, 0);
}

/* -------------------------------------------------------------- migration */

console.log("\nmigration invariants");

// The UNIQUE is what makes "upload again for Halo" land on the Halo that
// already exists. Without it the upsert has nothing to conflict on, and every
// upload mints a new craft with an empty history, which is the failure a
// member would notice last and mind most.
check(
    "craft has a UNIQUE constraint on (member_id, name)",
    /UNIQUE\s*\(\s*member_id\s*,\s*name\s*\)/i.test(migration),
);

// `craft_configs.member_id` is the column every ownership check is written
// against. If a future migration drops it, the checks above would have to be
// rewritten as joins to `craft`, and a join is the thing a refactor can lose
// without anything failing loudly. This notices instead.
check(
    "craft_configs carries its own member_id, NOT NULL",
    /CREATE TABLE IF NOT EXISTS craft_configs\s*\([^;]*?member_id\s+TEXT\s+NOT NULL/is.test(migration),
);
check(
    "craft carries member_id, NOT NULL",
    /CREATE TABLE IF NOT EXISTS craft\s*\([^;]*?member_id\s+TEXT\s+NOT NULL/is.test(migration),
);
check(
    "the revisions of one craft are indexed",
    /CREATE INDEX IF NOT EXISTS craft_configs_by_craft/i.test(migration),
);
check(
    "and a member's craft are indexed",
    /CREATE INDEX IF NOT EXISTS craft_by_member/i.test(migration),
);

// The migration is where the privacy rule is written down for whoever reads
// the schema first. Losing that paragraph would not break anything today and
// would lose the reason for all of the above.
check(
    "the migration still explains why expresslrs_uid is redacted",
    /expresslrs_uid/i.test(migration) && /binding phrase/i.test(migration),
);

/* ----------------------------------------------------------------- result */

console.log(`\n${checks - failures}/${checks} checks passed`);
process.exit(failures > 0 ? 1 : 0);
