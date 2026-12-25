#!/usr/bin/env node
/**
 * Checks on the calendar: `src/lib/events/event.ts`, which decides what an
 * event may be and when it actually happens, and `src/lib/events/store.ts`,
 * which writes it.
 *
 * One of these matters far more than the rest.
 *
 * **The offset.** When events were markdown files, the frontmatter carried the
 * UTC offset by hand: `-07:00` in winter, `-06:00` in summer. Writing the
 * wrong one did not fail the build and did not look wrong in review. It moved
 * the event by an hour on everybody's phone, and the only way anybody found
 * out was turning up at the wrong time. The panel now takes a date and a wall
 * clock and works the offset out, so this file drives that conversion across
 * both sides of both clock changes in 2026, at the hour that does not exist in
 * spring and the hour that happens twice in autumn, and checks that every
 * event seeded out of the old files still reads at the time it was written to
 * happen.
 *
 * The store takes its `D1Database` as an argument and never reaches for a
 * binding, so everything below runs against a real SQLite database
 * (node:sqlite) with the real migrations applied and the real statements
 * executed. No server, no Workers runtime, no wrangler.
 *
 *   node scripts/check-events.mjs
 */

import { readFileSync, readdirSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";

import { buildIcsFeed, googleCalendarUrl, icsSequence } from "../src/lib/events/format.ts";
import { plainText, renderInline } from "../src/lib/markdown.ts";
import {
    cleanEvent,
    cleanEventSlug,
    epochToZoned,
    eventSlug,
    isSkippedTime,
    MAX_DESCRIPTION,
    MAX_GUESTS,
    MAX_TITLE,
    RESERVED_EVENT_SLUGS,
    zonedToEpoch,
} from "../src/lib/events/event.ts";
import {
    deleteEvent,
    getEvent,
    getEventBySlug,
    listEventGuests,
    listEvents,
    listMemberChoices,
    saveEvent,
    splitEvents,
} from "../src/lib/events/store.ts";
import {
    asLocationVisibility,
    asVisibility,
    canSeeEvent,
    canSeeLocation,
    forAudience,
    isPublishable,
    PUBLIC,
    redactLocation,
} from "../src/lib/events/audience.ts";

/** The console's audience, which is every event. */
const ADMIN = { kind: "admin" };
/** One member, for the reads that are a signed-in visitor. */
const member = (memberId) => ({ kind: "member", memberId });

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

const sql = (name) => readFileSync(new URL(`../migrations/${name}`, import.meta.url), "utf8");

const migration = sql("0009_events.sql");
const cancelledMigration = sql("0012_event_cancelled.sql");
// 0013 adds `visibility` and the guest list. Its `event_guests` table is the
// first thing in this file that joins anywhere: a guest is a member id, and
// `saveEvent` refuses a list naming somebody who is not in `members`. So 0001
// comes along now, which is also what makes that refusal testable rather than
// a branch nothing reaches.
const membersMigration = sql("0001_members_and_downloads.sql");
const guestsMigration = sql("0013_event_guests.sql");
// 0014 separates "may you see the event" from "may you see where it is".
const locationMigration = sql("0014_event_location_privacy.sql");

function freshDb({ seeded = true } = {}) {
    const sqlite = new DatabaseSync(":memory:");
    sqlite.exec(membersMigration);
    sqlite.exec(seeded ? migration : migration.split("INSERT INTO events")[0]);
    // Applied as the real migration files rather than as columns in the table
    // above, so the seeded rows go through the same ALTERs the live database
    // did and inherit the same defaults. That is the whole point for 0013: the
    // seven events that predate it have to come out `listed`, because the
    // alternative is seven events that quietly left the calendar on deploy.
    sqlite.exec(cancelledMigration);
    sqlite.exec(guestsMigration);
    sqlite.exec(locationMigration);
    return { db: d1(sqlite), sqlite };
}

/** Puts a member in the roster and hands back their id. */
let memberSeq = 0;
function addMember(sqlite, handle) {
    memberSeq += 1;
    // 20 characters from the clip id alphabet, which is what `isClipId` wants.
    const id = `m${String(memberSeq).padStart(4, "0")}`.padEnd(20, "x");
    sqlite
        .prepare(
            `INSERT INTO members (id, provider, provider_id, handle, avatar_url, created_at)
             VALUES (?, 'discord', ?, ?, '', ?)`,
        )
        .run(id, `snowflake-${memberSeq}`, handle, Date.now());
    return id;
}

/* ----------------------------------------------------------- the offset */

console.log("\nthe offset, which is the whole reason this file exists");

// Denver is -07:00 on mountain standard time and -06:00 on mountain daylight
// time. These two are the ordinary cases and they are the ones that used to be
// typed by hand into frontmatter.
eq(
    "a winter 10am is 17:00 UTC",
    new Date(zonedToEpoch("2026-12-05", "10:00")).toISOString(),
    "2026-12-05T17:00:00.000Z",
);
eq(
    "a summer 10am is 16:00 UTC",
    new Date(zonedToEpoch("2026-08-15", "10:00")).toISOString(),
    "2026-08-15T16:00:00.000Z",
);

// 8 March 2026 is the morning the clocks go forward, and 1 November 2026 is
// the morning they go back. A conversion that looked the offset up once, at
// the naive time, gets these wrong.
eq(
    "an hour before the spring change is still standard time",
    new Date(zonedToEpoch("2026-03-08", "01:00")).toISOString(),
    "2026-03-08T08:00:00.000Z",
);
eq(
    "an hour after it is daylight time",
    new Date(zonedToEpoch("2026-03-08", "03:00")).toISOString(),
    "2026-03-08T09:00:00.000Z",
);
// 02:30 does not happen in Denver that morning. An event cannot be held at a
// time that is not on the clock, and silently moving it to 01:30 or 03:30
// would be the same class of bug the offset field was.
eq("and the hour that does not exist is refused", zonedToEpoch("2026-03-08", "02:30"), null);
// Refusing it is only half the job. Somebody who filled both fields in
// correctly and got "an event needs a date and a start time" would read that
// as the form being broken, so the one morning a year this happens says so.
check("a skipped hour is named as one", isSkippedTime("2026-03-08", "02:30"));
check("an ordinary time is not", !isSkippedTime("2026-03-08", "03:30"));
check("and neither is an empty field", !isSkippedTime("", ""));

eq(
    "an hour before the autumn change is daylight time",
    new Date(zonedToEpoch("2026-11-01", "01:00")).toISOString(),
    "2026-11-01T07:00:00.000Z",
);
eq(
    "an hour after it is standard time",
    new Date(zonedToEpoch("2026-11-01", "03:00")).toISOString(),
    "2026-11-01T10:00:00.000Z",
);
// 01:30 happens twice that morning. Either answer is defensible; what is not
// defensible is returning something that reads back as a different time.
const ambiguous = zonedToEpoch("2026-11-01", "01:30");
check("the hour that happens twice still resolves", typeof ambiguous === "number");
eq("and reads back as the time asked for", epochToZoned(ambiguous).time, "01:30");

// Round trips, which is what the edit form depends on: an event opened for
// editing has to show the time it was entered as.
let roundTrips = true;
for (const date of ["2026-01-15", "2026-03-07", "2026-03-09", "2026-06-21", "2026-11-02", "2026-12-31"]) {
    for (const time of ["00:00", "07:30", "13:00", "23:59"]) {
        const back = epochToZoned(zonedToEpoch(date, time));
        if (back.date !== date || back.time !== time) {
            roundTrips = false;
            console.error(`        ${date} ${time} -> ${back.date} ${back.time}`);
        }
    }
}
check("every ordinary date and time round trips", roundTrips);

eq("a date that does not exist is refused", zonedToEpoch("2026-02-30", "10:00"), null);
eq("and so is a month that does not", zonedToEpoch("2026-13-01", "10:00"), null);
eq("a 25th hour is refused", zonedToEpoch("2026-05-01", "25:00"), null);
eq("nonsense is refused", zonedToEpoch("next tuesday", "morning"), null);
eq("and so is a missing time", zonedToEpoch("2026-05-01", ""), null);

/* -------------------------------------------------------- the seeded rows */

console.log("\nthe seven events that moved out of markdown");

{
    const { db } = freshDb();
    const events = await listEvents(db, ADMIN);
    eq("all seven are there", events.length, 7);

    // Every one of them was written as a morning or an early afternoon. If the
    // offsets had been resolved wrongly when they were seeded, they would read
    // an hour out here, and nothing else in the system would ever notice.
    const times = events.map((e) => epochToZoned(e.date.getTime()).time);
    // These are the times the markdown actually carried, checked against the
    // files rather than assumed: six Saturday mornings and a Sunday afternoon,
    // with the Northside session at eleven rather than ten. An offset resolved
    // wrongly during the seed would show up here as an hour's drift on one row
    // and nothing else in the system would ever notice.
    same("and each reads at the hour its file said", times, [
        "10:00", "10:00", "10:00", "11:00", "10:00", "10:00", "13:00",
    ]);

    const slugs = events.map((e) => e.slug);
    check(
        "every slug is the filename it used to have",
        slugs.every((s) => /^\d{4}-\d{2}-\d{2}-[a-z0-9-]+$/.test(s)),
        slugs.join(", "),
    );
    check(
        "so an old link still resolves",
        (await getEventBySlug(db, "2026-08-15-columbine-fly-in")) !== null,
    );
    eq("an unknown slug resolves to nothing", await getEventBySlug(db, "nope"), null);

    const columbine = await getEventBySlug(db, "2026-08-15-columbine-fly-in");
    check("the prose came with them", columbine.body.includes("## What to expect"));
    check("and so did the coordinates", columbine.coordinates?.lat === 39.6042071);
    check("and the address", columbine.address.startsWith("6201 S Pierce"));
    check("none of them claims an end time nobody gave", events.every((e) => !e.endDate));

    // The feed is the other half of the calendar and it has to keep building.
    const feed = buildIcsFeed(
        events.map((e) => ({
            uid: `${e.id}@propculturefpv.com`,
            url: `https://propculturefpv.com/events/${e.slug}`,
            title: e.title,
            date: e.date,
            endDate: e.endDate,
            description: e.description,
            location: e.location,
            address: e.address,
            coordinates: e.coordinates,
        })),
        new Date(0),
    );
    eq("the feed has seven entries", (feed.match(/BEGIN:VEVENT/g) ?? []).length, 7);
    check("and ends properly", feed.endsWith("END:VCALENDAR\r\n"));
    eq(
        "every one of them is published as going ahead",
        (feed.match(/STATUS:CONFIRMED/g) ?? []).length,
        7,
    );
    check("and none of them as cancelled", !feed.includes("STATUS:CANCELLED"));
}

/* ----------------------------------------------- the description, markdown */

/**
 * A description is markdown on the page and words everywhere else.
 *
 * It is one line by construction, so what it can carry is the inline part of
 * the subset: bold, italic, code, a link. The page renders that. A calendar
 * entry and a search result cannot hold a tag at all, so those two get the
 * same sentence with the markers taken off, which is the half that was
 * actually wrong: a live event had `**Street parking is free downtown on
 * Sunday**` in its description and the asterisks were on the page, in the meta
 * description, and in everybody's calendar app.
 */
console.log("\na description, which is markdown on the page and words in a feed");

{
    const description = "Street parking is **free** on [Sunday](https://example.com).";

    eq(
        "the page gets it rendered, with no paragraph wrapped around one line",
        renderInline(description),
        'Street parking is <strong>free</strong> on <a href="https://example.com/" rel="noopener noreferrer" target="_blank">Sunday</a>.',
    );
    eq(
        "a meta description gets the words",
        plainText(description),
        "Street parking is free on Sunday.",
    );

    const feed = buildIcsFeed(
        [
            {
                uid: "x@propculturefpv.com",
                url: "https://propculturefpv.com/events/x",
                title: "Guerilla Sunday",
                date: new Date("2026-11-22T17:00:00Z"),
                description,
                location: "Sam's No. 3",
            },
        ],
        new Date(0),
    );
    check("the feed carries no asterisks", !feed.includes("**"));
    check("and no markdown link syntax", !feed.includes("]("));
    check(
        "and says what it means",
        feed.includes("DESCRIPTION:Street parking is free on Sunday."),
    );

    const link = googleCalendarUrl({
        title: "Guerilla Sunday",
        date: new Date("2026-11-22T17:00:00Z"),
        description,
        location: "Sam's No. 3",
    });
    check("a Google calendar entry carries no asterisks either", !link.includes("**"));
    check(
        "and no escaped ones",
        !decodeURIComponent(link.split("details=")[1].split("&")[0]).includes("**"),
    );
}

/* ------------------------------------------------------------- the rules */

console.log("\nwhat an event may be");

const good = {
    title: "Saturday Morning Fly-In",
    date: "2026-12-05",
    startTime: "10:00",
    endTime: "13:00",
    location: "Columbine High School, South Parking Lot",
    address: "6201 S Pierce St, Littleton, CO 80123",
    lat: "39.6042071",
    lng: "-105.0754877",
    description: "Open flying session in the south lot.",
    body: "## What to expect\n\nAn open session.",
};

check("a complete event is accepted", cleanEvent(good).ok === true);
eq(
    "and its end is three hours after its start",
    cleanEvent(good).event.endsAt - cleanEvent(good).event.startsAt,
    3 * 60 * 60 * 1000,
);

check("no title is refused", cleanEvent({ ...good, title: "  " }).ok === false);
check("no date is refused", cleanEvent({ ...good, date: "" }).ok === false);
// A time on the one morning a year Denver does not have it. Refusing is half
// the job; somebody who filled both fields in correctly and read "an event
// needs a date and a start time" would think the form was broken.
check(
    "the clocks-forward hour is refused with its own reason",
    cleanEvent({ ...good, date: "2026-03-08", startTime: "02:30" }).message.includes(
        "clocks go forward",
    ),
);
check("no location is refused", cleanEvent({ ...good, location: "" }).ok === false);
check("no description is refused", cleanEvent({ ...good, description: "" }).ok === false);

// Coordinates are the one piece of an event that is genuinely optional, and
// that is a decision: an event with no map still renders, and refusing it
// would mean a session nobody can see rather than a session with no pin.
check("no coordinates is fine", cleanEvent({ ...good, lat: "", lng: "" }).ok === true);
check("half a pair is not", cleanEvent({ ...good, lng: "" }).ok === false);
check("and says so", cleanEvent({ ...good, lng: "" }).message.includes("both"));
check("a latitude off the planet is refused", cleanEvent({ ...good, lat: "91" }).ok === false);
check("and a longitude", cleanEvent({ ...good, lng: "-181" }).ok === false);
check("a latitude that is not a number is refused", cleanEvent({ ...good, lat: "north" }).ok === false);

// An end before the start is a night session, not a mistake.
const night = cleanEvent({ ...good, startTime: "22:00", endTime: "01:00" });
check("a session past midnight ends the next day", night.ok === true);
eq(
    "three hours later",
    night.event.endsAt - night.event.startsAt,
    3 * 60 * 60 * 1000,
);
eq("and reads as one in the morning", epochToZoned(night.event.endsAt).time, "01:00");

check("no end time is allowed", cleanEvent({ ...good, endTime: "" }).event.endsAt === null);

// The one string that becomes an href.
check(
    "a javascript RSVP link is refused",
    cleanEvent({ ...good, rsvpUrl: "javascript:alert(1)" }).ok === false,
);
check(
    "and so is a data one",
    cleanEvent({ ...good, rsvpUrl: "data:text/html,<script>" }).ok === false,
);
check("an https one is kept", cleanEvent({ ...good, rsvpUrl: "https://e.test/x" }).ok === true);

check(
    "a long title is cut rather than refused",
    cleanEvent({ ...good, title: "x".repeat(200) }).event.title.length === MAX_TITLE,
);
check(
    "and a long description",
    cleanEvent({ ...good, description: "x".repeat(900) }).event.description.length ===
        MAX_DESCRIPTION,
);
check(
    "a title with a newline in it becomes one line",
    !cleanEvent({ ...good, title: "One\nTwo" }).event.title.includes("\n"),
);
check(
    "but the prose keeps its paragraphs",
    cleanEvent({ ...good, body: "One.\n\nTwo." }).event.body === "One.\n\nTwo.",
);

/* ------------------------------------------------------------ the address */

console.log("\nthe address of an event page");

eq(
    "a slug is the day and then the name",
    eventSlug("2026-12-05", "Saturday Morning Fly-In"),
    "2026-12-05-saturday-morning-fly-in",
);
eq(
    "punctuation folds away",
    eventSlug("2026-12-05", "Dani's Night Rip!! (again)"),
    "2026-12-05-dani-s-night-rip-again",
);
eq("a nameless event is still dated", eventSlug("2026-12-05", "日本語"), "2026-12-05");

for (const word of RESERVED_EVENT_SLUGS) {
    check(`"${word}" is kept for the site`, cleanEventSlug(word).ok === false);
}
check("a leading hyphen is refused", cleanEventSlug("-x-y").ok === false);
check("a space is refused", cleanEventSlug("a b").ok === false);
check("an empty one means work it out", cleanEventSlug("").ok === true);
eq("and comes back empty", cleanEventSlug("").slug, "");

/* ------------------------------------------------------------- the store */

console.log("\nwriting the calendar");

{
    const { db, sqlite } = freshDb({ seeded: false });
    eq("an unseeded calendar is empty", (await listEvents(db, ADMIN)).length, 0);

    const first = await saveEvent(db, null, cleanEvent(good).event, 1000);
    check("an event is created", first.ok === true && first.created === true);
    eq(
        "and gets an address from its date and title",
        first.event.slug,
        "2026-12-05-saturday-morning-fly-in",
    );

    // Two sessions with the same name on the same day is the only way to
    // collide, since the date is already in the slug.
    const second = await saveEvent(db, null, cleanEvent(good).event, 1100);
    eq("a second of the same name on the same day is numbered", second.event.slug,
        "2026-12-05-saturday-morning-fly-in-2");

    // The property that protects a link somebody already shared.
    const renamed = await saveEvent(
        db,
        first.event.id,
        cleanEvent({ ...good, title: "Totally Different Name" }).event,
        1200,
    );
    eq(
        "renaming an event does not move its page",
        renamed.event.slug,
        "2026-12-05-saturday-morning-fly-in",
    );
    eq("but the title did change", renamed.event.title, "Totally Different Name");
    check("and it is not a second event", (await listEvents(db, ADMIN)).length === 2);

    const taken = await saveEvent(
        db,
        second.event.id,
        cleanEvent({ ...good, slug: "2026-12-05-saturday-morning-fly-in" }).event,
        1300,
    );
    check("asking for a taken address is refused", taken.ok === false);
    eq("with a conflict", taken.status, 409);

    const moved = await saveEvent(
        db,
        first.event.id,
        cleanEvent({ ...good, slug: "december-rip" }).event,
        1400,
    );
    eq("a chosen address is taken as given", moved.event.slug, "december-rip");
    check("and resolves", (await getEventBySlug(db, "december-rip")) !== null);
    eq("while the old one stops", await getEventBySlug(db, "2026-12-05-saturday-morning-fly-in"), null);

    // A stale edit form must not resurrect something somebody deleted.
    const ghost = await saveEvent(db, "aaaaaaaaaaaaaaaaaaaa", cleanEvent(good).event, 1500);
    check("editing an event that is gone is a 404", ghost.ok === false && ghost.status === 404);
    eq("and nothing was inserted", (await listEvents(db, ADMIN)).length, 2);

    check("deleting works", (await deleteEvent(db, first.event.id)) === true);
    check("deleting twice does not", (await deleteEvent(db, first.event.id)) === false);
    eq("and one is left", (await listEvents(db, ADMIN)).length, 1);
    eq("gone from the store", await getEvent(db, first.event.id), null);

    sqlite.close();
}

/* ----------------------------------------------------- upcoming and past */

console.log("\nwhat counts as coming up");

{
    const now = 1_000_000_000_000;
    const hour = 60 * 60 * 1000;
    const make = (id, startsAt, endsAt) => ({
        id,
        slug: id,
        title: id,
        date: new Date(startsAt),
        endDate: endsAt === null ? undefined : new Date(endsAt),
        location: "",
        description: "",
        body: "",
        updatedAt: 0,
    });

    // The one that matters: an event does not drop off "upcoming" the moment
    // it starts, because people are standing in a car park at it.
    const split = splitEvents(
        [
            make("long-done", now - 100 * hour, now - 98 * hour),
            make("running-now", now - hour, now + hour),
            make("later", now + 50 * hour, null),
        ],
        now,
    );
    same("an event in progress is still coming up", split.upcoming.map((e) => e.id), [
        "running-now",
        "later",
    ]);
    same("and a finished one has been", split.past.map((e) => e.id), ["long-done"]);

    // An event with no end is judged on its start, which is the only thing it
    // has. Two hours is what the calendar links assume, but assuming it here
    // would keep an event "upcoming" for two hours after a one hour session.
    const noEnd = splitEvents([make("just-started", now - hour, null)], now);
    same("one with no end goes by its start", noEnd.past.map((e) => e.id), ["just-started"]);

    // Past events read newest first: the last session is the one anybody wants.
    const ordered = splitEvents(
        [
            make("older", now - 200 * hour, null),
            make("newer", now - 10 * hour, null),
        ],
        now,
    );
    same("past events are newest first", ordered.past.map((e) => e.id), ["newer", "older"]);
}

/* --------------------------------------------------------- a cancellation */

/**
 * Calling a session off (0012).
 *
 * One assertion here is worth more than the rest: **a cancelled event is still
 * in the .ics feed, marked.** That is the only part of a cancellation that
 * reaches somebody who is not looking at the website, and it is the thing that
 * deleting the row could never do, because a calendar client keeps an entry it
 * simply stops being sent. If a future change ever filters cancelled events
 * out of the feed, the site goes back to having no way to tell a subscriber
 * that Sunday is off, and nothing anywhere goes red. This is what stands in
 * the way of that.
 */
console.log("\na cancellation, which has to reach a phone that is not looking");

{
    // The flag off the wire. A checkbox can arrive as a boolean from the
    // form's fetch, and the string "on" from anything that submits a real
    // form, and neither may be read by a bare Boolean() that would take the
    // string "false" for yes.
    check("a new event is going ahead by default", cleanEvent(good).event.cancelled === false);
    check("a ticked box cancels it", cleanEvent({ ...good, cancelled: true }).event.cancelled === true);
    check('and so does "on" from a form post', cleanEvent({ ...good, cancelled: "on" }).event.cancelled === true);
    check('but "false" does not', cleanEvent({ ...good, cancelled: "false" }).event.cancelled === false);
    check("nor does an empty string", cleanEvent({ ...good, cancelled: "" }).event.cancelled === false);
    // A cancelled event still has to be a complete one: its page is what
    // somebody reads to find out the session is off.
    check(
        "a cancelled event still needs a date",
        cleanEvent({ ...good, cancelled: true, date: "" }).ok === false,
    );

    const { db } = freshDb({ seeded: false });

    const created = await saveEvent(db, null, cleanEvent(good).event);
    check("an event saves as going ahead", created.event.cancelled === false);

    const off = await saveEvent(db, created.event.id, {
        ...cleanEvent(good).event,
        cancelled: true,
    });
    check("and can be cancelled in place", off.event.cancelled === true);
    eq("without moving its page", off.event.slug, created.event.slug);
    eq("or its id, which the feed keys off", off.event.id, created.event.id);

    const reread = await getEvent(db, created.event.id);
    check("the column round trips", reread.cancelled === true);

    // Back on again, because a flag that only goes one way is a trap.
    const backOn = await saveEvent(db, created.event.id, cleanEvent(good).event);
    check("and it can go back on", backOn.event.cancelled === false);

    // Where it sits on /events. Upcoming, labelled, NOT hidden: an event that
    // vanishes the moment it is cancelled looks exactly like one that was
    // never on the calendar, and the person reading the page is the one
    // deciding whether to drive there.
    const cancelledUpcoming = await saveEvent(db, created.event.id, {
        ...cleanEvent(good).event,
        cancelled: true,
    });
    const at = cancelledUpcoming.event.date.getTime();
    const split = splitEvents(await listEvents(db, ADMIN), at - 60_000);
    eq("a cancelled session stays in Upcoming", split.upcoming.length, 1);
    eq("and is not quietly moved to Past", split.past.length, 0);

    // The feed, which is the whole point.
    const asIcs = (event) => ({
        uid: `${event.id}@propculturefpv.com`,
        url: `https://propculturefpv.com/events/${event.slug}`,
        title: event.title,
        date: event.date,
        endDate: event.endDate,
        description: event.description,
        location: event.location,
        address: event.address,
        coordinates: event.coordinates,
        cancelled: event.cancelled,
    });

    const feed = buildIcsFeed([asIcs(cancelledUpcoming.event)], new Date(0));
    eq("the cancelled event is still in the feed", (feed.match(/BEGIN:VEVENT/g) ?? []).length, 1);
    check("marked cancelled", feed.includes("STATUS:CANCELLED"));
    check("and not as going ahead", !feed.includes("STATUS:CONFIRMED"));
    check("it keeps its UID, so it is an update and not a second entry", feed.includes(`UID:${created.event.id}@`));
    check("and it keeps its start, so clients match it to what they hold", feed.includes("DTSTART:"));

    const live = buildIcsFeed([asIcs(backOn.event)], new Date(0));
    check("an event that is on says so", live.includes("STATUS:CONFIRMED"));
}

/* ----------------------------------------------------------- the revision */

/**
 * SEQUENCE, which is what permits a client to accept an edit at all.
 *
 * This is here because of a bug that shipped and was found within the hour.
 * SEQUENCE was `cancelled ? 1 : 0`, a flag rather than a revision number, so
 * it read correctly for a cancellation and silently failed for every other
 * edit: a session moved from 10am to 3pm republished a new DTSTART at the same
 * SEQUENCE:0, and RFC 5545 3.8.7.4 entitles a client to keep the copy it
 * already holds in that case. Somebody who subscribed before the change could
 * sit in a car park at ten.
 *
 * The rule now is simply that **any** edit moves it, which is what the field
 * means. These checks are written against that rule rather than against the
 * numbers it happens to produce.
 */
console.log("\nthe revision, which has to move on every edit and not just the interesting ones");

{
    const created = 1_797_001_656_508;

    eq("an event nobody has edited is revision zero", icsSequence(created, created), 0);
    eq("an edit a minute later is 60", icsSequence(created, created + 60_000), 60);
    // Monotonic, because updated_at only ever moves forward.
    check(
        "a later edit always outranks an earlier one",
        icsSequence(created, created + 120_000) > icsSequence(created, created + 60_000),
    );
    // A clock that went backwards must not emit a negative sequence, which is
    // not a valid SEQUENCE and which some clients refuse outright.
    eq("a clock that went backwards is still zero", icsSequence(created, created - 5_000), 0);
    eq("and so is nonsense", icsSequence(Number.NaN, created), 0);
    // Most clients parse this into a signed 32-bit integer.
    check(
        "an absurdly old row is clamped to something parseable",
        icsSequence(0, 9_000_000_000_000) <= 2_147_483_647,
    );

    // The regression itself, end to end: the same event at the same id, moved
    // to a later hour, has to leave the feed with a higher revision than the
    // copy a subscriber is holding.
    const asIcs = (overrides) => ({
        uid: "awc0eswy8000zk435txg@propculturefpv.com",
        url: "https://propculturefpv.com/events/2026-12-13-kendrick-lakes-fly-in",
        title: "Sunday Morning Fly-In",
        date: new Date("2026-12-13T17:00:00Z"),
        description: "Open flying session.",
        location: "Kendrick Lakes Elementary School, Lakewood",
        ...overrides,
    });

    const before = buildIcsFeed([asIcs({ sequence: icsSequence(created, created) })], new Date(0));
    const after = buildIcsFeed(
        [
            asIcs({
                title: "Sunday Afternoon Fly-In",
                date: new Date("2026-12-13T22:00:00Z"),
                sequence: icsSequence(created, created + 30_229_000),
            }),
        ],
        new Date(0),
    );

    check("the ten o'clock copy went out at SEQUENCE:0", before.includes("SEQUENCE:0"));
    check("the three o'clock copy does not", !after.includes("SEQUENCE:0"));
    check("it carries the new start", after.includes("DTSTART:20261213T220000Z"));
    check("under the same UID, so it is an update", after.includes("UID:awc0eswy8000zk435txg@"));
    check(
        "and a higher revision, so a client may not keep the old time",
        Number(/SEQUENCE:(\d+)/.exec(after)[1]) > Number(/SEQUENCE:(\d+)/.exec(before)[1]),
    );

    // A cancellation is now just another edit as far as this field goes. It is
    // STATUS that says it is off, and SEQUENCE that gets the news accepted.
    const cancelled = buildIcsFeed(
        [asIcs({ cancelled: true, sequence: icsSequence(created, created + 90_000) })],
        new Date(0),
    );
    check("a cancellation says so in STATUS", cancelled.includes("STATUS:CANCELLED"));
    check("and still carries a revision of its own", cancelled.includes("SEQUENCE:90"));
    // An event with no sequence passed at all must still be valid.
    check(
        "an entry built without a revision defaults to zero rather than undefined",
        buildIcsFeed([asIcs({})], new Date(0)).includes("SEQUENCE:0"),
    );
}

/* ---------------------------------------------------------- the migration */

console.log("\nthe migration itself");

check(
    "the slug is unique, so two events cannot share a URL",
    /slug\s+TEXT\s+NOT NULL\s+UNIQUE/i.test(migration),
);
check(
    "times are integers rather than strings",
    /starts_at\s+INTEGER\s+NOT NULL/i.test(migration) && /ends_at\s+INTEGER\b/i.test(migration),
);
check(
    "and the end is nullable, because no end is not the same as two hours",
    !/ends_at\s+INTEGER\s+NOT NULL/i.test(migration),
);
check(
    "coordinates are nullable, because an event without a map still renders",
    /lat\s+REAL,/i.test(migration) && /lng\s+REAL,/i.test(migration),
);
check("the calendar is indexed in time order", /CREATE INDEX IF NOT EXISTS events_by_start/i.test(migration));
check(
    "all seven old events are seeded",
    (migration.match(/INSERT INTO events/g) ?? []).length === 7,
);
// The migration is where the reasoning is written down for whoever reads this
// next and wonders why the prose is not in git any more.
check(
    "it says what moving off disk cost",
    /prose on an event page is no longer in git/i.test(migration) &&
        /server rendered/i.test(migration),
);
check("and why it was worth it", /timezone footgun is gone/i.test(migration));

// 0012, which is the smallest migration in the repo and the one whose
// reasoning is easiest to lose: the column is pointless unless the row stays
// in the feed, so the file says so.
check(
    "the cancelled column defaults to going ahead",
    /cancelled\s+INTEGER\s+NOT NULL\s+DEFAULT\s+0/i.test(cancelledMigration),
);
check(
    "and it is added rather than replacing the table",
    /ALTER TABLE events ADD COLUMN/i.test(cancelledMigration),
);
check(
    "it says why a cancelled event stays in the feed",
    /STATUS:CANCELLED/i.test(cancelledMigration) && /SEQUENCE/i.test(cancelledMigration),
);
check(
    "and that delete still means delete",
    // The sentence is wrapped, so it has a newline and a leading "--" in the
    // middle of it. Collapse the comment markers before looking for it.
    /should never have been added/i.test(cancelledMigration.replace(/\s*--\s*/g, " ")),
);

/* ------------------------------------------------- who may see an event */

/**
 * The guest list (0013).
 *
 * This section is the gate, and the thing it is guarding is not a feature flag:
 * an invite event is how somebody puts their own house on the calendar, so the
 * cost of the rule being wrong in the permissive direction is a home address on
 * a public page, in the subscribed .ics feed, and in the structured data a
 * search engine reads and republishes. There is no setting that makes that
 * smaller afterwards.
 *
 * So the rule is checked from both ends. `canSeeEvent` is driven directly
 * across every combination of visibility and audience, and then the store's
 * real statements are driven against SQLite to prove the filter is actually
 * applied by the function the pages call, with the wrong member as the control
 * so a green run cannot be green because nothing is visible to anybody.
 */
console.log("\nwho may see an event");

// The parser first, because every other answer in this section depends on it
// and its default is the one deliberately paranoid line in `audience.ts`.
eq("a listed event is listed", asVisibility("listed"), "listed");
eq("an invite event is invite", asVisibility("invite"), "invite");
eq("a value nobody meant to write reads as invite", asVisibility("Listed"), "invite");
eq("and so does an empty column", asVisibility(""), "invite");
eq("and so does a null", asVisibility(null), "invite");
eq("and so does a number", asVisibility(1), "invite");

const listed = { visibility: "listed", guests: [] };
const invite = { visibility: "invite", guests: ["guest0000000000000x"] };

check("a stranger sees a listed event", canSeeEvent(listed, PUBLIC));
check("so does a member", canSeeEvent(listed, member("someone0000000000x")));
check("so does an admin", canSeeEvent(listed, ADMIN));

check("a stranger does not see an invite event", !canSeeEvent(invite, PUBLIC));
check("a guest does", canSeeEvent(invite, member("guest0000000000000x")));
check(
    "a member who is not a guest does not",
    !canSeeEvent(invite, member("other0000000000000x")),
);
check("an admin does, because the console has to edit it", canSeeEvent(invite, ADMIN));

// The half-made event. Visible to an admin and to nobody else, which is the
// state an event is in between being created and having its guests ticked.
const empty = { visibility: "invite", guests: [] };
check("an invite event with no guests is visible to an admin", canSeeEvent(empty, ADMIN));
check("and to no member", !canSeeEvent(empty, member("anyone000000000000x")));
check("and to no stranger", !canSeeEvent(empty, PUBLIC));

// The three surfaces that have no reader at all. This is the assertion that
// stands between a house address and the public .ics feed.
check("a listed event is publishable", isPublishable(listed));
check("an invite event is not, not even for its own guests", !isPublishable(invite));

/* ------------------------------------------- the store, with real statements */

{
    const { db, sqlite } = freshDb({ seeded: false });
    const dani = addMember(sqlite, "Dani");
    const vex = addMember(sqlite, "Vex");
    const matt = addMember(sqlite, "Matt");
    const nosy = addMember(sqlite, "Nosy");

    const base = {
        title: "Fly-in",
        date: "2026-07-11",
        startTime: "10:00",
        location: "The school car park",
        description: "An open session.",
    };

    const club = await saveEvent(db, null, cleanEvent({ ...base, slug: "club-night" }).event);
    const house = await saveEvent(
        db,
        null,
        cleanEvent({
            ...base,
            title: "Session at mine",
            slug: "session-at-mine",
            location: "My house",
            address: "1 Example Street, Littleton, CO",
            visibility: "invite",
            guests: [dani, vex, matt],
        }).event,
    );

    check("an invite event saves", house.ok === true);
    eq("with its guests", house.ok ? house.event.guests.length : -1, 3);
    eq("and its visibility", house.ok ? house.event.visibility : "", "invite");
    eq("a club event defaults to listed", club.ok ? club.event.visibility : "", "listed");

    // The filter, which is the part the pages depend on.
    const publicList = await listEvents(db, PUBLIC);
    same(
        "a stranger's calendar holds the club night and nothing else",
        publicList.map((e) => e.slug),
        ["club-night"],
    );

    const daniList = await listEvents(db, member(dani));
    same(
        "a guest sees both, in time order",
        daniList.map((e) => e.slug).sort(),
        ["club-night", "session-at-mine"],
    );

    const nosyList = await listEvents(db, member(nosy));
    same(
        "a member who is not a guest sees only the club night",
        nosyList.map((e) => e.slug),
        ["club-night"],
    );

    same(
        "the console sees everything",
        (await listEvents(db, ADMIN)).map((e) => e.slug).sort(),
        ["club-night", "session-at-mine"],
    );

    // The address is the thing being protected, so assert on the address itself
    // rather than only on the slug: a filter that dropped the row but left the
    // location in some other field would pass the checks above.
    check(
        "no stranger-visible event carries the house address",
        publicList.every((e) => !(e.address ?? "").includes("Example Street")),
    );
    check(
        "and no feed entry does either",
        (await listEvents(db, PUBLIC)).filter(isPublishable).every(
            (e) => !(e.address ?? "").includes("Example Street"),
        ),
    );

    /**
     * The single-event read does NOT filter, and that is on purpose.
     *
     * `/events/<slug>` has to tell "no such event" apart from "not for you":
     * the first is a 404 and the second sends a signed-out guest to sign in. A
     * read that returned null for both could not answer the second usefully,
     * so the page applies `canSeeEvent` itself and this check pins the
     * contract that lets it.
     */
    const bySlug = await getEventBySlug(db, "session-at-mine");
    check("getEventBySlug returns an invite event to be judged", bySlug !== null);
    check(
        "and it carries the guest list the judgement needs",
        bySlug !== null && bySlug.guests.includes(dani),
    );
    check(
        "so the page can refuse it",
        bySlug !== null && !canSeeEvent(bySlug, member(nosy)),
    );
    eq("while a slug that is nothing is still nothing", await getEventBySlug(db, "nope"), null);

    // A listed event skips the guest query, so its list reads empty on the
    // public path. Pinned because it is a deliberate optimisation and it would
    // otherwise look like a bug the first time somebody noticed it.
    const clubBySlug = await getEventBySlug(db, "club-night");
    same("a listed event needs no guest list on the public path", clubBySlug.guests, []);

    /* ------------------------------------------------- guests that are wrong */

    const unknown = await saveEvent(
        db,
        null,
        cleanEvent({
            ...base,
            slug: "ghost-guests",
            visibility: "invite",
            // A real id shape, from the clip id alphabet, naming nobody. The
            // shape check in `cleanEvent` lets it through on purpose: this is
            // the case only the database can catch.
            guests: [dani, "zzzzzzzzzzzzzzzzzzzz"],
        }).event,
    );
    check("a guest who is not a member is refused", unknown.ok === false);
    eq("with a 400", unknown.ok === false ? unknown.status : 0, 400);
    eq(
        "and nothing is written",
        (await listEvents(db, ADMIN)).filter((e) => e.slug === "ghost-guests").length,
        0,
    );

    // Shape, before the database is even asked.
    const notIds = cleanEvent({ ...base, visibility: "invite", guests: ["Dani"] });
    check("a handle is not a guest list entry", notIds.ok === false);
    const notList = cleanEvent({ ...base, visibility: "invite", guests: "Dani" });
    check("and neither is a bare string", notList.ok === false);
    const tooMany = cleanEvent({
        ...base,
        visibility: "invite",
        guests: Array.from({ length: MAX_GUESTS + 1 }, (_, i) =>
            `g${String(i).padStart(4, "0")}`.padEnd(20, "x"),
        ),
    });
    check(`more than ${MAX_GUESTS} guests is refused`, tooMany.ok === false);
    const twice = cleanEvent({ ...base, visibility: "invite", guests: [dani, dani] });
    same(
        "inviting somebody twice invites them once",
        twice.ok ? twice.event.guests : null,
        [dani],
    );
    const noField = cleanEvent({ ...base });
    eq("an event with no visibility field is listed", noField.event.visibility, "listed");
    same("and has no guests", noField.event.guests, []);
    const typo = cleanEvent({ ...base, visibility: "listedd" });
    eq("but a typo in the field is not listed", typo.event.visibility, "invite");

    /* ----------------------------------------------- editing the guest list */

    const houseId = house.ok ? house.event.id : "";
    const dropped = await saveEvent(
        db,
        houseId,
        cleanEvent({
            ...base,
            title: "Session at mine",
            slug: "session-at-mine",
            visibility: "invite",
            guests: [dani, vex],
        }).event,
    );
    same(
        "taking somebody off the list takes them off",
        dropped.ok ? dropped.event.guests.sort() : null,
        [dani, vex].sort(),
    );
    check(
        "and they cannot see it any more",
        dropped.ok && !canSeeEvent(dropped.event, member(matt)),
    );
    eq(
        "the row is gone rather than orphaned",
        sqlite
            .prepare("SELECT COUNT(*) AS n FROM event_guests WHERE event_id = ? AND member_id = ?")
            .get(houseId, matt).n,
        0,
    );

    // The guest list survives the tick coming off, because an admin who unticks
    // "by invitation" to see how the page reads should not lose three names.
    const unticked = await saveEvent(
        db,
        houseId,
        cleanEvent({
            ...base,
            title: "Session at mine",
            slug: "session-at-mine",
            visibility: "listed",
            guests: [dani, vex],
        }).event,
    );
    eq("unticking invite-only lists the event", unticked.ok ? unticked.event.visibility : "", "listed");
    eq("and keeps the guest list", unticked.ok ? unticked.event.guests.length : -1, 2);
    check(
        "which grants nobody anything while it is listed",
        unticked.ok && canSeeEvent(unticked.event, PUBLIC),
    );

    /* ------------------------------------------------------- the panel reads */

    const choices = await listMemberChoices(db);
    same(
        "the picker lists members by handle, case-insensitively",
        choices.map((m) => m.handle),
        ["Dani", "Matt", "Nosy", "Vex"],
    );

    const resolved = await listEventGuests(db, [dani, vex]);
    same(
        "a guest list resolves to handles for the console",
        resolved.map((g) => g.handle),
        ["Dani", "Vex"],
    );
    sqlite.prepare("DELETE FROM members WHERE id = ?").run(vex);
    const departed = await listEventGuests(db, [dani, vex]);
    eq("somebody who has left is still on the list", departed.length, 2);
    eq("with no handle to show, rather than being dropped", departed[1].handle, "");

    /* ----------------------------------------------------------- deleting it */

    await saveEvent(
        db,
        houseId,
        cleanEvent({
            ...base,
            title: "Session at mine",
            slug: "session-at-mine",
            visibility: "invite",
            guests: [dani],
        }).event,
    );
    check("the event deletes", (await deleteEvent(db, houseId)) === true);
    eq(
        "and takes its guest list with it",
        sqlite.prepare("SELECT COUNT(*) AS n FROM event_guests WHERE event_id = ?").get(houseId).n,
        0,
    );
}

/* ------------------------------------------------------- the migration again */

// The seven events that predate 0013. The default on the column is the only
// thing standing between this feature and seven events quietly leaving the
// calendar on deploy, so it is asserted on the seeded rows rather than on the
// file.
{
    const { db } = freshDb();
    const seeded = await listEvents(db, PUBLIC);
    eq("all seven events that predate the guest list stay public", seeded.length, 7);
    check("and every one of them is listed", seeded.every((e) => e.visibility === "listed"));
}

check(
    "the visibility column defaults to listed",
    /visibility\s+TEXT\s+NOT NULL\s+DEFAULT\s+'listed'/i.test(guestsMigration),
);
check(
    "and it is added rather than replacing the table",
    /ALTER TABLE events ADD COLUMN/i.test(guestsMigration),
);
check(
    "the guest list is keyed on the pair, so inviting twice is inviting",
    /PRIMARY KEY \(event_id, member_id\)/i.test(guestsMigration),
);
check(
    "it says why a guest list and not a members-only level",
    /home address/i.test(guestsMigration.replace(/\s*--\s*/g, " ")),
);
check(
    "and it says the feed cannot carry one",
    /no cookie and no sign-in/i.test(guestsMigration.replace(/\s*--\s*/g, " ")),
);

/* --------------------------------------------- who may see where it is */

/**
 * The location axis (0014).
 *
 * The combination this exists for is a LISTED event with a withheld location,
 * and it is the one worth being careful about: the event is on the public
 * calendar, so every public surface renders it, and the only thing standing
 * between a street address and the open internet is that the record those
 * surfaces were handed had the address taken out of it. That is why redaction
 * happens in the store and not in the pages, and why the checks below assert on
 * the *rendered output* of the feed rather than only on the rule.
 */
console.log("\nwho may see where it is");

eq("a listed location is listed", asLocationVisibility("listed"), "listed");
eq("guests-only is guests", asLocationVisibility("guests"), "guests");
eq("and anything else withholds", asLocationVisibility("public"), "guests");
eq("including an empty column", asLocationVisibility(""), "guests");

const atHome = {
    visibility: "listed",
    locationVisibility: "guests",
    guests: ["guest0000000000000x"],
    location: "Nicholas' place",
    address: "1 Example Street",
    coordinates: { lat: 39.6, lng: -105.07 },
};

// The event is public. Only the address is not. Both halves asserted, because
// the bug in each direction is a different kind of bad.
check("a stranger can see the event itself", canSeeEvent(atHome, PUBLIC));
check("but not where it is", !canSeeLocation(atHome, PUBLIC));
check("a guest can see where it is", canSeeLocation(atHome, member("guest0000000000000x")));
check(
    "a signed-in member who is not a guest cannot",
    !canSeeLocation(atHome, member("other0000000000000x")),
);
check("an admin can", canSeeLocation(atHome, ADMIN));

// A listed location is visible to everybody who can see the event, which is
// every event that predates 0014.
const normal = { visibility: "listed", locationVisibility: "listed", guests: [], location: "A car park" };
check("an ordinary event's location is public", canSeeLocation(normal, PUBLIC));
// And the field is optional on the type, so a record from before the column
// existed still reads as public rather than disappearing.
check(
    "a record with no locationVisibility at all reads as public",
    canSeeLocation({ visibility: "listed", guests: [], location: "A car park" }, PUBLIC),
);

/* ------------------------------------------------------ the redactor */

const hidden = redactLocation(atHome);
eq("redacting empties the venue name", hidden.location, "");
eq("and drops the address", hidden.address, undefined);
eq("and drops the coordinates, so there is no pin and no forecast", hidden.coordinates, undefined);
eq("and says it did", hidden.locationRedacted, true);
check(
    "while leaving everything else alone",
    hidden.visibility === "listed" && hidden.guests.length === 1,
);
// The flag is what lets a page tell "withheld" from "never entered", which
// render differently and must not be confused.
eq(
    "an event with no address entered is not marked redacted",
    forAudience(normal, PUBLIC).locationRedacted,
    undefined,
);

eq("forAudience hands a stranger the blanked copy", forAudience(atHome, PUBLIC).address, undefined);
eq(
    "and hands a guest the real one",
    forAudience(atHome, member("guest0000000000000x")).address,
    "1 Example Street",
);

/* ----------------------------------- the store redacts before it returns */

{
    const { db, sqlite } = freshDb({ seeded: false });
    const dani = addMember(sqlite, "Dani");
    const nosy = addMember(sqlite, "Nosy");

    const saved = await saveEvent(
        db,
        null,
        cleanEvent({
            title: "Screening",
            date: "2026-12-13",
            startTime: "17:00",
            location: "Nicholas' place",
            address: "1 Example Street, Littleton, CO",
            lat: "39.6042071",
            lng: "-105.0754877",
            description: "A film at my place.",
            slug: "screening",
            visibility: "listed",
            locationVisibility: "guests",
            guests: [dani],
        }).event,
    );
    check("a listed event with a private location saves", saved.ok === true);
    eq("as listed", saved.ok ? saved.event.visibility : "", "listed");
    eq("with the location withheld", saved.ok ? saved.event.locationVisibility : "", "guests");

    // The whole point: the public list contains the event and not the address.
    const [strangerCopy] = await listEvents(db, PUBLIC);
    eq("a stranger's copy still has the event", strangerCopy.slug, "screening");
    eq("with no venue name", strangerCopy.location, "");
    eq("no address", strangerCopy.address, undefined);
    eq("no coordinates", strangerCopy.coordinates, undefined);
    eq("and marked redacted", strangerCopy.locationRedacted, true);

    const [memberCopy] = await listEvents(db, member(nosy));
    eq("a member who is not a guest gets the same blanked copy", memberCopy.address, undefined);

    const [guestCopy] = await listEvents(db, member(dani));
    eq("a guest gets the address", guestCopy.address, "1 Example Street, Littleton, CO");
    check("and the coordinates, so the map and forecast render", !!guestCopy.coordinates);
    eq("and is not marked redacted", guestCopy.locationRedacted, false);

    const [adminCopy] = await listEvents(db, ADMIN);
    eq("the console gets the address", adminCopy.address, "1 Example Street, Littleton, CO");

    // The event page reads by slug, not through `listEvents`. That read skips
    // the guest query for an open event, and it once skipped it here too, so
    // every guest was told the address was for somebody else.
    const page = await getEventBySlug(db, "screening");
    check("a guest's event page has the address", Boolean(forAudience(page, member(dani)).address));
    check("and a stranger's does not", !forAudience(page, PUBLIC).address);

    // Editing by id must NOT redact, or the form would blank the address on
    // every save of an event whose location is withheld.
    const reopened = await getEvent(db, saved.ok ? saved.event.id : "");
    eq("reopening it in the console keeps the address", reopened.address, "1 Example Street, Littleton, CO");
    eq("and the coordinates", reopened.coordinates.lat, 39.6042071);

    /* ------------------------------------------- the feed, which is public */

    // This is the assertion that matters most in the file. The public feed is a
    // flat text document fetched with no cookie, so the address either is in
    // those bytes or it is not.
    const publicFeed = buildIcsFeed(
        (await listEvents(db, PUBLIC)).filter(isPublishable).map((e) => ({
            uid: `${e.id}@propculturefpv.com`,
            url: `https://propculturefpv.com/events/${e.slug}`,
            title: e.title,
            date: e.date,
            endDate: e.endDate,
            description: e.description,
            location: e.location,
            address: e.address,
            coordinates: e.coordinates,
            cancelled: e.cancelled,
            sequence: icsSequence(e.createdAt, e.updatedAt),
        })),
        new Date(),
    );
    check("the public feed carries the event", /SUMMARY:Screening/.test(publicFeed));
    check("and not the street", !/Example Street/.test(publicFeed));
    check("and not the venue name", !/Nicholas/.test(publicFeed));
    check("and no LOCATION line at all, rather than an empty one", !/LOCATION:/.test(publicFeed));
    check("and no GEO line", !/GEO:/.test(publicFeed));
    check("and no coordinates in any form", !/39\.60|105\.07/.test(publicFeed));

    // The guest's feed is the counter-control: the same builder, the same
    // event, and the address present. Without this, every check above would
    // pass on a feed that had simply lost the event.
    const guestFeed = buildIcsFeed(
        (await listEvents(db, member(dani))).map((e) => ({
            uid: `${e.id}@propculturefpv.com`,
            url: `https://propculturefpv.com/events/${e.slug}`,
            title: e.title,
            date: e.date,
            description: e.description,
            location: e.location,
            address: e.address,
            coordinates: e.coordinates,
        })),
        new Date(),
    );
    check("a guest's feed does carry the street", /Example Street/.test(guestFeed));
    check("and a GEO line", /GEO:39\.6042071;-105\.0754877/.test(guestFeed));

    /* --------------------------------- the add-to-calendar link is public too */

    const strangerLink = googleCalendarUrl(strangerCopy);
    check("the calendar link for a stranger carries no venue", !/location=/.test(strangerLink));
    check("and no street", !/Example/.test(strangerLink));
    check("but still the event", /text=Screening/.test(strangerLink));
    const guestLink = googleCalendarUrl(guestCopy);
    check("a guest's link does carry the venue", /location=/.test(guestLink));
    check("including the street", /Example\+Street/.test(guestLink));
}

/* ------------------------- both axes at once, and the events that predate it */

{
    const { db, sqlite } = freshDb({ seeded: false });
    const dani = addMember(sqlite, "Dani");
    const base = {
        title: "House session",
        date: "2026-07-11",
        startTime: "10:00",
        location: "Mine",
        address: "2 Example Street",
        description: "At my place.",
    };

    // Invite + withheld location. The second is redundant rather than wrong,
    // and the two must not interfere: everyone who can see the event is a guest
    // already, so the address renders for them.
    const both = await saveEvent(
        db,
        null,
        cleanEvent({ ...base, slug: "both", visibility: "invite", locationVisibility: "guests", guests: [dani] }).event,
    );
    eq("an invite event with a withheld location is invisible to strangers", (await listEvents(db, PUBLIC)).length, 0);
    const [daniSees] = await listEvents(db, member(dani));
    eq("and its guest sees the address anyway", daniSees.address, "2 Example Street");

    // The nastiest misconfiguration: a public event whose address nobody can
    // read, because the guest list is empty. Allowed, and warned about in the
    // console rather than refused, since an event is made before its guests are
    // picked. Asserted so the behaviour is deliberate.
    const nobody = await saveEvent(
        db,
        null,
        cleanEvent({ ...base, slug: "nobody", visibility: "listed", locationVisibility: "guests", guests: [] }).event,
    );
    check("a public event may have an address nobody can read", nobody.ok === true);
    const [publicNobody] = (await listEvents(db, PUBLIC)).filter((e) => e.slug === "nobody");
    eq("the event is public", publicNobody.slug, "nobody");
    eq("and its address reaches nobody", publicNobody.address, undefined);
    const [memberNobody] = (await listEvents(db, member(dani))).filter((e) => e.slug === "nobody");
    eq("not even a signed-in member", memberNobody.address, undefined);
}

{
    const { db } = freshDb();
    const seeded = await listEvents(db, PUBLIC);
    eq("all seven events that predate 0014 keep their locations", seeded.length, 7);
    check(
        "none of them is redacted",
        seeded.every((e) => e.locationRedacted === false && e.location.length > 0),
    );
    check(
        "and every one reads as a public location",
        seeded.every((e) => e.locationVisibility === "listed"),
    );
}

const flat = locationMigration.replace(/\s*--\s*/g, " ");
check(
    "the location column defaults to listed",
    /location_visibility\s+TEXT\s+NOT NULL\s+DEFAULT\s+'listed'/i.test(locationMigration),
);
check(
    "0014 says the two questions are separate",
    /who may see that the event exists/i.test(flat) && /who may see where it is/i.test(flat),
);
check("and that it reuses the same guest list", /SAME guest list/i.test(flat));
check("and that redaction happens in the store", /Redaction happens in the store/i.test(flat));
check("and why the forecast goes with the address", /grid square/i.test(flat));

/* ------------------------------------------------------------------ done */

console.log(
    failures === 0
        ? `\n${checks}/${checks} checks passed`
        : `\n${checks - failures}/${checks} checks passed, ${failures} failed`,
);
process.exit(failures === 0 ? 0 : 1);
