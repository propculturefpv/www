#!/usr/bin/env node
/**
 * Checks on the forecast: `src/lib/events/weather.ts`.
 *
 * No network. The fetch half of that file is four lines of error handling
 * around two GETs; what is worth checking is everything after the bytes
 * arrive, and that is all pure. The fixture below is the real shape, copied
 * from `api.weather.gov/gridpoints/BOU/59,60/forecast/hourly` (the grid
 * Kendrick Lakes falls in) on 2026-12-11, with the fields this site reads and
 * the values it actually returned.
 *
 * Two of these matter more than the rest.
 *
 * **An hour is a span, not an instant.** A session from 10:00 to 11:30 is
 * covered by the 10:00 period and the 11:00 period, and one that starts at
 * 10:30 is still covered by the 10:00 one. Filtering on "starts inside the
 * session" instead drops the hour the session begins in, which is the hour
 * somebody is driving there for.
 *
 * **Nothing is ever guessed.** Past the end of the hourly feed, about six and
 * a half days, there is no forecast and the page shows nothing. The failure
 * this prevents is a number on a page for a session nine days out, which
 * nobody can tell apart from a real one.
 *
 *   node scripts/check-weather.mjs
 */

import {
    FORECAST_REACH_DAYS,
    formatPrecip,
    formatTemp,
    formatWind,
    isForecastable,
    nwsForecastUrl,
    parseWindMph,
    sessionHours,
    summariseSession,
} from "../src/lib/events/weather.ts";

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

/** One hourly period, in the shape the NWS actually sends. */
const hour = (startTime, endTime, temperature, windSpeed, windDirection, pop, shortForecast, windGust = null) => ({
    startTime,
    endTime,
    temperature,
    temperatureUnit: "F",
    windSpeed,
    windDirection,
    windGust,
    probabilityOfPrecipitation: { unitCode: "wmoUnit:percent", value: pop },
    shortForecast,
});

// Sunday 13 December 2026, the morning the Kendrick Lakes session is on, as
// the Boulder office had it. Mountain standard time, so -07:00.
const sunday = [
    hour("2026-12-13T09:00:00-07:00", "2026-12-13T10:00:00-07:00", 16, "10 mph", "WSW", 7, "Sunny"),
    hour("2026-12-13T10:00:00-07:00", "2026-12-13T11:00:00-07:00", 21, "9 mph", "WSW", 4, "Sunny"),
    hour("2026-12-13T11:00:00-07:00", "2026-12-13T12:00:00-07:00", 26, "8 mph", "WSW", 0, "Sunny"),
    hour("2026-12-13T12:00:00-07:00", "2026-12-13T13:00:00-07:00", 30, "7 mph", "W", 0, "Sunny"),
];

const TEN_AM = Date.parse("2026-12-13T10:00:00-07:00");
const NOON = Date.parse("2026-12-13T12:00:00-07:00");

/* ------------------------------------------------------------- the wind */

console.log("\nthe wind string, which is a string and not a number");

same("a single speed", parseWindMph("12 mph"), { low: 12, high: 12 });
// The daily feed next door routinely puts a range in this field, and the
// hourly one is documented as the same type, so both are read.
same("a range", parseWindMph("5 to 10 mph"), { low: 5, high: 10 });
eq("no wind field at all", parseWindMph(null), null);
eq("an empty one", parseWindMph(""), null);
// A NaN would reach the page as "NaN mph"; a null is simply not printed.
eq("and one with no number in it", parseWindMph("calm"), null);

/* -------------------------------------------------- the hours of a session */

console.log("\nwhich hours a session covers, given an hour is a span");

{
    const covered = sessionHours(sunday, TEN_AM, NOON);
    same(
        "a ten to twelve session covers the ten and eleven o'clock hours",
        covered.map((h) => h.startTime.slice(11, 16)),
        ["10:00", "11:00"],
    );

    // The 09:00 period runs to 10:00 and the session starts at 10:00, so they
    // touch without overlapping. Including it would import the hour before
    // anybody arrives.
    check("and not the hour that ends as it starts", !covered.some((h) => h.startTime.includes("T09")));

    const halfPast = sessionHours(sunday, TEN_AM + 30 * 60_000, NOON);
    same(
        "a session starting at half past still covers the hour it starts in",
        halfPast.map((h) => h.startTime.slice(11, 16)),
        ["10:00", "11:00"],
    );

    same("a session the feed does not reach covers nothing", sessionHours(sunday, Date.parse("2026-12-20T10:00:00-07:00"), Date.parse("2026-12-20T12:00:00-07:00")), []);
}

/* ------------------------------------------------------------ the summary */

console.log("\nthe summary, which reports the worst hour and not the average");

{
    const w = summariseSession(sunday, TEN_AM, NOON, "2026-12-11T14:00:00+00:00");
    eq("it covered two hours", w.hours, 2);
    eq("the low is the coldest hour", w.tempLow, 21);
    eq("the high is the warmest", w.tempHigh, 26);
    // Averaging a two hour window hides the windy half of it, and the windy
    // half is the half that decides what you bring.
    eq("the wind is the windiest hour", w.windHigh, 9);
    eq("with the direction from that same hour", w.windDirection, "WSW");
    eq("the chance of rain is the worst hour", w.precipChance, 4);
    eq("the conditions come from the hour it starts", w.shortForecast, "Sunny");
    eq("no gust was published, so none is claimed", w.gustHigh, null);
    eq("and it carries when the NWS issued it", w.generatedAt, "2026-12-11T14:00:00+00:00");
}

{
    // The direction has to travel with the number. An average of compass
    // points is meaningless: north and south average to east.
    const veering = [
        hour("2026-12-13T10:00:00-07:00", "2026-12-13T11:00:00-07:00", 20, "6 mph", "N", 0, "Sunny"),
        hour("2026-12-13T11:00:00-07:00", "2026-12-13T12:00:00-07:00", 22, "18 mph", "S", 0, "Sunny"),
    ];
    const w = summariseSession(veering, TEN_AM, NOON, "");
    eq("the windiest hour wins", w.windHigh, 18);
    eq("and brings its own direction", w.windDirection, "S");
    eq("the quieter hour sets the low", w.windLow, 6);
}

{
    // Null, not a partial answer. This is the session nine days out.
    const beyond = summariseSession(
        sunday,
        Date.parse("2026-12-22T10:00:00-07:00"),
        Date.parse("2026-12-22T12:00:00-07:00"),
        "",
    );
    eq("a session past the end of the feed gets no forecast at all", beyond, null);
    eq("and so does an empty feed", summariseSession([], TEN_AM, NOON, ""), null);
    // A grid that published hours but no readable wind is the same situation:
    // better to show nothing than to print half a forecast.
    const unreadable = [
        hour("2026-12-13T10:00:00-07:00", "2026-12-13T11:00:00-07:00", 20, "calm", "", 0, "Sunny"),
    ];
    eq("as does an hour whose wind cannot be read", summariseSession(unreadable, TEN_AM, NOON, ""), null);
}

/* ------------------------------------------------------- whether to ask */

console.log("\nwhether it is worth asking the NWS at all");

{
    const now = Date.parse("2026-12-11T08:00:00-07:00");
    check("a session in two days, yes", isForecastable(now + 2 * 86_400_000, now));
    // The hourly feed does not go backwards, and a past session's forecast is
    // not a thing anybody wants.
    check("one that has already started, no", !isForecastable(now - 60_000, now));
    check("one further out than the feed reaches, no", !isForecastable(now + 9 * 86_400_000, now));
    eq("the reach is seven days", FORECAST_REACH_DAYS, 7);
    check("and a nonsense time, no", !isForecastable(Number.NaN, now));
}

/* ------------------------------------------------------------ the readouts */

console.log("\nthe readouts, which only ever carry real values");

{
    const base = summariseSession(sunday, TEN_AM, NOON, "");
    eq("the wind reads as a direction and a speed", formatWind(base), "WSW 9 mph");
    eq("the temperature as a range", formatTemp(base), "21–26 °F");
    // Zero is the useful answer here, so it is printed rather than hidden.
    eq("and a zero chance of rain is still printed", formatPrecip({ ...base, precipChance: 0 }), "0%");

    eq(
        "a session inside one degree reads as one number",
        formatTemp({ ...base, tempLow: 21, tempHigh: 21 }),
        "21 °F",
    );
    eq(
        "a grid that gave no direction does not invent one",
        formatWind({ ...base, windDirection: "" }),
        "9 mph",
    );

    // A gust a couple of mph over the sustained wind is noise in a forecast.
    eq(
        "a gust well over the wind is called out",
        formatWind({ ...base, windHigh: 12, gustHigh: 24 }),
        "WSW 12 mph G24",
    );
    eq(
        "a gust barely over it is not",
        formatWind({ ...base, windHigh: 12, gustHigh: 14 }),
        "WSW 12 mph",
    );
}

/* -------------------------------------------------------------- the link */

console.log("\nthe link back to the source");

// `/points` answers 301 rather than JSON for more than four decimal places,
// and our coordinates come out of a right click in Google Maps with seven.
eq(
    "the NWS page is linked at four decimal places",
    nwsForecastUrl({ lat: 39.6919638, lng: -105.10363 }),
    "https://forecast.weather.gov/MapClick.php?lat=39.6920&lon=-105.1036",
);
check(
    "and it is the NWS and not a third party",
    nwsForecastUrl({ lat: 39.69, lng: -105.1 }).startsWith("https://forecast.weather.gov/"),
);

/* ------------------------------------------------------------------ done */

console.log(
    failures === 0
        ? `\n${checks}/${checks} checks passed`
        : `\n${checks - failures}/${checks} checks passed, ${failures} failed`,
);
process.exit(failures === 0 ? 0 : 1);
