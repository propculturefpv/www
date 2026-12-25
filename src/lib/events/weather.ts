import { eventEnd } from "./format.ts";

/**
 * The forecast for a session, from the National Weather Service.
 *
 * Nothing from `cloudflare:workers` in this file and no binding, so
 * `scripts/check-weather.mjs` runs the real parsing and the real aggregation
 * against a captured NWS payload with no server and no network.
 *
 *
 * WHY api.weather.gov AND NOTHING ELSE
 *
 * It is the forecast of record, it is free, it needs no key, and it has no
 * terms that make putting it on a public page a question. Every commercial
 * weather API either wants a key in the Workers secrets, or rate limits per
 * request on a server rendered page, or licenses the display of its data. The
 * NWS does none of that. The one thing it asks for is a User-Agent that
 * identifies the caller, which is why `UA` below is the site rather than the
 * default fetch agent.
 *
 * It is also the right answer for the only question this is answering. The
 * club flies in Denver and Lakewood and Littleton, which is one NWS office
 * (BOU, Boulder) and a 2.5km grid. A global provider interpolating a model is
 * further from the truth here than the office whose forecasters are looking at
 * the Front Range.
 *
 *
 * WHAT IT DOES NOT DO
 *
 * It does not advise. There is no "good flying weather" anywhere in this file
 * and there should not be: 12 mph is nothing on a 5 inch and the end of the
 * morning on a 65mm whoop, and the person reading the page knows which they
 * are bringing. The page prints wind, temperature and chance of rain, and the
 * pilot decides.
 *
 * It also never guesses. Past the end of the hourly forecast, which is about
 * six and a half days, this returns null and the page shows nothing at all
 * rather than a number nobody should plan around.
 */

/** A single hour out of `/gridpoints/{office}/{x},{y}/forecast/hourly`. */
export interface NwsPeriod {
  startTime: string;
  endTime: string;
  temperature: number;
  temperatureUnit: string;
  windSpeed: string | null;
  windDirection: string | null;
  windGust?: string | null;
  probabilityOfPrecipitation?: { value: number | null } | null;
  shortForecast?: string | null;
}

/** What the page prints: one session, summarised over the hours it covers. */
export interface SessionWeather {
  tempLow: number;
  tempHigh: number;
  windLow: number;
  windHigh: number;
  /**
   * The direction at the windiest hour, not the average.
   *
   * An average of compass points is meaningless (north and south average to
   * east), and the hour that matters is the windiest one. So the number and
   * the direction come from the same period and describe the same moment.
   */
  windDirection: string;
  /** Null when the grid published no gust, which is common. */
  gustHigh: number | null;
  precipChance: number;
  /** "Sunny", from the hour the session starts. */
  shortForecast: string;
  /** How many hourly periods the session actually covered. */
  hours: number;
  /** When the NWS last ran it, for the "as of" line. */
  generatedAt: string;
}

/**
 * How far ahead the hourly forecast reaches, in days.
 *
 * The feed returns 156 periods, which is six and a half days. Seven is the
 * guard rather than six, because the horizon is a property of the response and
 * this constant only exists to skip a request that is certain to be useless:
 * whether a particular session is actually covered is decided by whether any
 * period overlaps it, down in `summariseSession`, which cannot be wrong about
 * it the way a constant can.
 */
export const FORECAST_REACH_DAYS = 7;
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Whether it is worth asking at all.
 *
 * Three cases get no request: a session that has already started (the forecast
 * is not the thing anybody wants then, and the hourly feed does not go
 * backwards), one further out than the feed reaches, and one with no
 * coordinates, which is checked by the caller because this does not take any.
 */
export function isForecastable(startMs: number, now: number): boolean {
  if (!Number.isFinite(startMs)) return false;
  if (startMs < now) return false;
  return startMs - now <= FORECAST_REACH_DAYS * DAY_MS;
}

/**
 * "12 mph" or "5 to 10 mph", as a pair of numbers.
 *
 * The hourly feed gives a single value for every period in the Boulder grid
 * today, but the field is documented as a string and the daily feed next door
 * routinely puts a range in it, so both are parsed. Anything that does not
 * look like either returns null rather than NaN, because a NaN reaches the
 * page as "NaN mph" while a null is simply not printed.
 */
export function parseWindMph(value: string | null | undefined): { low: number; high: number } | null {
  if (typeof value !== "string") return null;
  const numbers = value.match(/\d+/g);
  if (!numbers || numbers.length === 0) return null;
  const parsed = numbers.map(Number).filter((n) => Number.isFinite(n));
  if (parsed.length === 0) return null;
  return { low: Math.min(...parsed), high: Math.max(...parsed) };
}

/**
 * The hours a session actually covers.
 *
 * An hourly period is a span, so it counts when it overlaps the session rather
 * than when it starts inside it: a session from 10:00 to 11:30 is covered by
 * the 10:00 and the 11:00 periods, and a session that starts at 10:30 is still
 * covered by the 10:00 one.
 *
 * The end is `eventEnd`, the same two hour default the calendar links and the
 * .ics feed use for an event with no end time, so the forecast describes the
 * same window everything else on the site already assumes.
 */
export function sessionHours(
  periods: NwsPeriod[],
  startMs: number,
  endMs: number,
): NwsPeriod[] {
  return periods.filter((p) => {
    const from = Date.parse(p.startTime);
    const to = Date.parse(p.endTime);
    if (!Number.isFinite(from) || !Number.isFinite(to)) return false;
    return from < endMs && to > startMs;
  });
}

/**
 * One session's weather, or null when the forecast does not cover it.
 *
 * Null rather than a partial summary, in every case where the answer would be
 * a guess: no overlapping hours at all, or hours whose wind cannot be parsed.
 * The page renders nothing on null, which is the honest output for "the
 * forecast does not reach Sunday yet".
 */
export function summariseSession(
  periods: NwsPeriod[],
  startMs: number,
  endMs: number,
  generatedAt: string,
): SessionWeather | null {
  const hours = sessionHours(periods ?? [], startMs, endMs);
  if (hours.length === 0) return null;

  const winds = hours.map((h) => ({ hour: h, wind: parseWindMph(h.windSpeed) }));
  const usable = winds.filter((w): w is { hour: NwsPeriod; wind: { low: number; high: number } } =>
    w.wind !== null,
  );
  if (usable.length === 0) return null;

  // The windiest hour, which carries the direction with it.
  const windiest = usable.reduce((worst, next) => (next.wind.high > worst.wind.high ? next : worst));

  const temperatures = hours
    .map((h) => h.temperature)
    .filter((t): t is number => typeof t === "number" && Number.isFinite(t));

  const gusts = hours
    .map((h) => parseWindMph(h.windGust)?.high)
    .filter((g): g is number => typeof g === "number");

  // The worst hour of the session on each count, because a session is a plan
  // and the number worth knowing is the one that decides whether to bring the
  // small quad. Averaging a two hour window hides the gusty half of it.
  const precip = hours
    .map((h) => h.probabilityOfPrecipitation?.value)
    .filter((p): p is number => typeof p === "number" && Number.isFinite(p));

  return {
    tempLow: temperatures.length ? Math.min(...temperatures) : windiest.hour.temperature,
    tempHigh: temperatures.length ? Math.max(...temperatures) : windiest.hour.temperature,
    windLow: Math.min(...usable.map((w) => w.wind.low)),
    windHigh: windiest.wind.high,
    windDirection: (windiest.hour.windDirection ?? "").trim(),
    gustHigh: gusts.length ? Math.max(...gusts) : null,
    precipChance: precip.length ? Math.max(...precip) : 0,
    shortForecast: (hours[0].shortForecast ?? "").trim(),
    hours: hours.length,
    generatedAt,
  };
}

/* -------------------------------------------------------------- the fetch */

/**
 * The User-Agent the NWS asks for.
 *
 * Their docs ask automated clients to identify themselves and offer to take an
 * email address. This sends the site instead, which is the thing actually
 * making the request and is already public; no personal address of anybody's
 * goes out in a header to do it.
 */
const UA = "propculturefpv.com (+https://propculturefpv.com)";

/**
 * The timeout, which exists because of where this runs.
 *
 * `fetchRecentVideos` has no timeout and does not need one: it runs at build
 * time on a prerendered page, so a slow feed costs the build a few seconds and
 * nobody is waiting. This runs per request, on an event page that is already
 * doing a D1 read, so a slow NWS is a visitor watching a blank tab. Two and a
 * half seconds then no weather, rather than a page that hangs on it.
 */
const TIMEOUT_MS = 2500;

/**
 * `/points` answers with the grid a coordinate falls in, and more than four
 * decimal places gets a 301 rather than an answer.
 *
 * Our coordinates come out of a right click in Google Maps and have seven, so
 * they are rounded here. Four decimals is about eleven metres, which is
 * several hundred times finer than the 2.5km grid it is being looked up in.
 */
function gridPoint(lat: number, lng: number): string {
  return `${lat.toFixed(4)},${lng.toFixed(4)}`;
}

async function getJson(url: string): Promise<Record<string, unknown> | null> {
  try {
    const res = await fetch(url, {
      headers: { "User-Agent": UA, Accept: "application/geo+json" },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) {
      console.warn(`[weather] ${url} answered ${res.status}, no forecast this request`);
      return null;
    }
    return (await res.json()) as Record<string, unknown>;
  } catch (error) {
    // Includes the timeout. Every failure here is the same failure as far as
    // the page is concerned: there is no forecast, so there is no forecast
    // block, and the rest of the event page is unaffected.
    console.warn(`[weather] ${url} unreachable, no forecast this request`, error);
    return null;
  }
}

/**
 * The forecast for one session, or null.
 *
 * Two requests, because the NWS grid is not addressable by coordinate: the
 * first turns a point into an office and a grid square, the second asks that
 * square for its hourly forecast. Both are cached by Cloudflare on the way
 * through, which is the only reason two round trips on a server rendered page
 * is reasonable: `/points` for a given rounded coordinate never changes, and
 * the hourly forecast ships `s-maxage=3600` of its own, so the common case is
 * a cache hit and no round trip at all.
 *
 * Returns null on anything at all going wrong, including a session the
 * forecast does not reach. The caller renders nothing.
 */
export async function loadSessionWeather(
  coordinates: { lat: number; lng: number },
  date: Date,
  endDate?: Date,
): Promise<SessionWeather | null> {
  const point = await getJson(`https://api.weather.gov/points/${gridPoint(coordinates.lat, coordinates.lng)}`);
  const properties = point?.properties as { forecastHourly?: string } | undefined;
  const hourlyUrl = properties?.forecastHourly;
  if (typeof hourlyUrl !== "string" || !hourlyUrl.startsWith("https://api.weather.gov/")) {
    return null;
  }

  const forecast = await getJson(hourlyUrl);
  const forecastProperties = forecast?.properties as
    | { periods?: NwsPeriod[]; updateTime?: string; generatedAt?: string }
    | undefined;
  const periods = forecastProperties?.periods;
  if (!Array.isArray(periods)) return null;

  return summariseSession(
    periods,
    date.getTime(),
    eventEnd(date, endDate).getTime(),
    forecastProperties?.updateTime ?? forecastProperties?.generatedAt ?? "",
  );
}

/* --------------------------------------------------------- the readouts */

/**
 * The three readouts, as strings, here rather than in the component.
 *
 * In this file because they are rules and not markup: a gust is only printed
 * when it is meaningfully above the sustained wind, a direction is only
 * printed when the grid gave one, and both of those are the kind of thing that
 * quietly stops being true inside a template. `check:weather` asserts them.
 *
 * They are written for the `osd` utility, which is uppercase and mono and,
 * per its own note in global.css, is only ever allowed to carry real values.
 * These carry the National Weather Service's.
 */

/** "WSW 9 MPH", or "WSW 9 MPH G18" when the gust is worth saying. */
export function formatWind(weather: SessionWeather): string {
  const direction = weather.windDirection ? `${weather.windDirection} ` : "";
  const sustained = `${direction}${weather.windHigh} mph`;
  // A gust one or two mph over the sustained wind is noise in a forecast and
  // reads as precision the number does not have. Five is the threshold because
  // that is roughly where a gust starts changing what you would fly.
  if (weather.gustHigh !== null && weather.gustHigh >= weather.windHigh + 5) {
    return `${sustained} G${weather.gustHigh}`;
  }
  return sustained;
}

/** "21–30 °F", or "21 °F" when the session sits inside one degree. */
export function formatTemp(weather: SessionWeather): string {
  if (weather.tempLow === weather.tempHigh) return `${weather.tempHigh} °F`;
  return `${weather.tempLow}–${weather.tempHigh} °F`;
}

/** "4%". Zero is printed rather than hidden: it is the useful answer. */
export function formatPrecip(weather: SessionWeather): string {
  return `${weather.precipChance}%`;
}

/**
 * The NWS's own forecast page for a point.
 *
 * Linked rather than reproduced. The block on the page is three numbers for a
 * two hour window, and somebody deciding whether to drive out wants the hourly
 * graph, the discussion and any watches, all of which are on this page and
 * none of which belong on ours.
 */
export function nwsForecastUrl({ lat, lng }: { lat: number; lng: number }): string {
  return `https://forecast.weather.gov/MapClick.php?lat=${lat.toFixed(4)}&lon=${lng.toFixed(4)}`;
}
