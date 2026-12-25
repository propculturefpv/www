/**
 * Write a pilot profile for somebody who has not filled the form in.
 *
 * A profile is normally a row its own member writes, through `/pilots/edit`,
 * and that is the only path that exists in the app on purpose: the member is
 * taken from the session, so there is no id in a URL to compare against and
 * therefore no comparison to get wrong. This script is the deliberate
 * exception, for the case where a member's fleet is known at the bench and
 * typing it for them is the difference between a directory with their quads
 * in it and a directory without.
 *
 * It does not talk to the database. It prints SQL, which you apply yourself:
 *
 *     node scripts/seed-profile.mjs scripts/seed/dani.json > /tmp/dani.sql
 *     npx wrangler d1 execute propculture-clips --remote --file=/tmp/dani.sql
 *
 * Two reasons for that shape. The script never needs a Cloudflare credential,
 * so it is safe to run and safe to read; and the SQL is a file you can look at
 * before it touches the club's data, which matters when the statements start
 * with DELETE.
 *
 *
 * WHY IT RUNS THE REAL STORE
 *
 * The statements are not written here. The script applies the migrations to an
 * in-memory SQLite database, calls the app's own `cleanProfile` and
 * `saveProfile` against it, and then dumps the rows those left behind. So the
 * caps in `src/lib/pilots/config.ts` apply, a bad link is refused the same way
 * it would be refused in the browser, the slug is derived and made unique by
 * `slug.ts`, and the aircraft come out in the order they were given with
 * positions to match. A hand written INSERT in a script would be a second
 * implementation of the write path, and the first time the two disagreed the
 * seeded profile would be the wrong one.
 *
 * The member row has to exist in production already, which means the person
 * has signed in with Discord at least once. The id is theirs from
 * `/admin/members`.
 */

import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";

import { cleanProfile } from "../src/lib/pilots/profile.ts";
import { saveProfile } from "../src/lib/pilots/store.ts";

/** The migrations a profile write touches. */
const SCHEMA = [
    "0001_members_and_downloads.sql",
    "0002_collections.sql",
    "0003_collection_visibility.sql",
    "0004_subcollections.sql",
    "0007_pilot_profiles.sql",
    "0008_pilot_media.sql",
    "0010_pilot_aircraft_parts.sql",
];

/**
 * Enough of the D1 binding for the store's statements, over node:sqlite.
 * The same shim `check-pilots.mjs` uses, and for the same reason: every SQL
 * string and bound parameter below belongs to the store, not to this file.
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
        batch: async (statements) => {
            sqlite.exec("BEGIN");
            try {
                const out = statements.map((s) => {
                    const prepared = sqlite.prepare(s.__sql);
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

const die = (message) => {
    console.error(message);
    process.exit(1);
};

const path = process.argv[2];
if (!path) {
    die(
        "usage: node scripts/seed-profile.mjs <profile.json>\n" +
            "The file needs a memberId, a handle, and the profile fields.",
    );
}

const input = JSON.parse(readFileSync(path, "utf8"));
const { memberId, handle = "", ...profile } = input;
if (!memberId) die(`${path}: no memberId. Take it from /admin/members.`);
if (!/^[a-z0-9]{20}$/.test(memberId)) {
    die(`${path}: "${memberId}" is not a member id. They are twenty characters, a-z and 0-9.`);
}

const sqlite = new DatabaseSync(":memory:");
for (const name of SCHEMA) {
    sqlite.exec(readFileSync(new URL(`../migrations/${name}`, import.meta.url), "utf8"));
}

// The member row the store checks for. It exists in production; this is the
// local stand-in so `saveProfile` gets past its own first statement, and it is
// never emitted below.
sqlite
    .prepare(
        "INSERT INTO members (id, provider, provider_id, handle, avatar_url, created_at) VALUES (?, 'discord', ?, ?, '', ?)",
    )
    .run(memberId, `seed-${memberId}`, handle, Date.now());

const now = Date.now();
// `cleanProfile` wants a Date, because the one field it compares against the
// clock is `flyingSince` and a year in the future is a typo. `saveProfile`
// wants milliseconds, for created_at and updated_at.
const cleaned = cleanProfile(profile, new Date(now));
if (!cleaned.ok) die(`${path}: ${cleaned.message}`);

const saved = await saveProfile(d1(sqlite), memberId, cleaned.profile, now);
if (!saved.ok) die(`${path}: ${saved.message}`);

/** SQLite string literal, single quotes doubled. Nothing else is emitted. */
const lit = (value) => {
    if (value === null || value === undefined) return "NULL";
    if (typeof value === "number") return String(value);
    return `'${String(value).replace(/'/g, "''")}'`;
};

const dump = (table, rows) => {
    if (rows.length === 0) return [];
    const columns = Object.keys(rows[0]);
    return rows.map(
        (row) =>
            `INSERT INTO ${table} (${columns.join(", ")}) VALUES (${columns
                .map((c) => lit(row[c]))
                .join(", ")});`,
    );
};

const rows = (sql) => sqlite.prepare(sql).all(memberId);

const out = [
    `-- Pilot profile for ${handle || memberId}, generated by scripts/seed-profile.mjs`,
    `-- from ${path}. Applied with:`,
    `--   npx wrangler d1 execute propculture-clips --remote --file=<this file>`,
    "--",
    "-- The deletes are what make this safe to run twice: a profile is one row",
    "-- per member and the aircraft and links are replaced wholesale, which is",
    "-- exactly what saveProfile does in the app.",
    "",
    `DELETE FROM pilot_aircraft WHERE member_id = ${lit(memberId)};`,
    `DELETE FROM pilot_links WHERE member_id = ${lit(memberId)};`,
    `DELETE FROM pilot_profiles WHERE member_id = ${lit(memberId)};`,
    "",
    ...dump("pilot_profiles", rows("SELECT * FROM pilot_profiles WHERE member_id = ?")),
    ...dump(
        "pilot_aircraft",
        rows("SELECT * FROM pilot_aircraft WHERE member_id = ? ORDER BY position"),
    ),
    ...dump("pilot_links", rows("SELECT * FROM pilot_links WHERE member_id = ? ORDER BY kind, position")),
];

console.log(out.join("\n"));

const aircraft = rows("SELECT name FROM pilot_aircraft WHERE member_id = ? ORDER BY position");
console.error(
    `wrote ${aircraft.length} aircraft (${aircraft.map((a) => a.name).join(", ")}) ` +
        `for ${handle || memberId} at /pilots/${saved.profile.slug || memberId}`,
);
