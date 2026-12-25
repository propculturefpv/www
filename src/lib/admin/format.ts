import { TIME_ZONE } from "../events/format.ts";

/**
 * How the console prints numbers and times.
 *
 * One module because every panel prints the same four things and a table where
 * one column says "2 days ago" and the next says "in 48 hours" is harder to
 * read than either on its own.
 *
 * Times are printed in the club's timezone, not the viewer's and not UTC.
 * Pages render on Workers, where the runtime zone is UTC, so a 10am Mountain
 * stamp would otherwise print as 4pm. `src/lib/events.ts` pins the same zone
 * for the same reason, and this imports its constant rather than repeating it.
 */

const stampFmt = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  year: "numeric",
  hour: "numeric",
  minute: "2-digit",
  timeZone: TIME_ZONE,
});

const dayFmt = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  year: "numeric",
  timeZone: TIME_ZONE,
});

/** "Nov 16, 2026, 7:04 PM". The club's clock. */
export const stamp = (ms: number): string => (ms ? stampFmt.format(new Date(ms)) : "–");

/** "Nov 16, 2026". For anything where the hour is noise. */
export const day = (ms: number): string => (ms ? dayFmt.format(new Date(ms)) : "–");

const UNITS: Array<[label: string, ms: number]> = [
  ["year", 365 * 24 * 60 * 60 * 1000],
  ["month", 30 * 24 * 60 * 60 * 1000],
  ["day", 24 * 60 * 60 * 1000],
  ["hour", 60 * 60 * 1000],
  ["minute", 60 * 1000],
];

/**
 * "3 days ago", "in 12 minutes", "just now".
 *
 * Coarse on purpose, the same way the clip countdown is: nobody reading an
 * admin table needs seconds, and a number that ticks is a number somebody
 * watches instead of working.
 */
export function ago(ms: number, now = Date.now()): string {
  if (!ms) return "–";
  const delta = ms - now;
  const abs = Math.abs(delta);
  if (abs < 60 * 1000) return "just now";

  for (const [label, size] of UNITS) {
    if (abs < size) continue;
    const n = Math.floor(abs / size);
    const unit = n === 1 ? label : `${label}s`;
    return delta < 0 ? `${n} ${unit} ago` : `in ${n} ${unit}`;
  }
  return "just now";
}

/** "1.4 GB", "812 KB", "0 B". Decimal units, the ones a bucket bill is in. */
export function bytes(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let value = n;
  let unit = 0;
  while (value >= 1000 && unit < units.length - 1) {
    value /= 1000;
    unit += 1;
  }
  return `${value < 10 && unit > 0 ? value.toFixed(1) : Math.round(value)} ${units[unit]}`;
}

/** "2:14" or "1:03:20", from whole seconds. Zero prints as a dash, not "0:00". */
export function duration(seconds: number): string {
  if (!seconds) return "–";
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = Math.floor(seconds % 60);
  const pad = (n: number) => String(n).padStart(2, "0");
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
}
