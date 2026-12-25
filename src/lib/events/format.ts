import { plainText } from "../markdown.ts";

export type Coordinates = { lat: number; lng: number };

// Pages render on Workers, where the runtime timezone is UTC. Pin the club's
// timezone so a 10am Mountain event doesn't print as 4pm, and so an evening
// event doesn't land on the wrong calendar day.
export const TIME_ZONE = "America/Denver";

export const dateFmt = new Intl.DateTimeFormat("en-US", {
  weekday: "short",
  month: "short",
  day: "numeric",
  year: "numeric",
  timeZone: TIME_ZONE,
});

export const longDateFmt = new Intl.DateTimeFormat("en-US", {
  weekday: "long",
  month: "long",
  day: "numeric",
  year: "numeric",
  timeZone: TIME_ZONE,
});

export const timeFmt = new Intl.DateTimeFormat("en-US", {
  hour: "numeric",
  minute: "2-digit",
  timeZoneName: "short",
  timeZone: TIME_ZONE,
});

const timeNoZoneFmt = new Intl.DateTimeFormat("en-US", {
  hour: "numeric",
  minute: "2-digit",
  timeZone: TIME_ZONE,
});

/**
 * The word the pages put in front of a cancelled event.
 *
 * One constant rather than the string typed into three templates, so the
 * badge on /events, the banner on the event page and the row in the admin
 * table cannot drift into saying three slightly different things.
 */
export const CANCELLED_LABEL = "Cancelled";

/**
 * What an invite event is called on screen, in one place for the same reason.
 *
 * "By invitation" rather than "Private". A guest who can see the page is being
 * told why nobody else can, and that it is not on the club calendar, which is
 * worth saying plainly: it is the only signal that stops somebody helpfully
 * pasting the link into the Discord. "Private" reads as a setting on the page
 * rather than as a fact about who is coming.
 */
export const INVITE_LABEL = "By invitation";

/**
 * What a withheld location is called on screen (0014).
 *
 * "Shared with guests" rather than "Private" or "Hidden". It tells a reader
 * two true things at once: there is an address, and the way to get it is to be
 * coming. "Hidden" invites somebody to go looking for it.
 */
export const LOCATION_HIDDEN_LABEL = "Shared with guests";

/** "10:00 AM MDT", or "10:00 AM – 1:00 PM MDT" when the event has an end. */
export function formatTimeRange(date: Date, endDate?: Date): string {
  if (!endDate) return timeFmt.format(date);
  return `${timeNoZoneFmt.format(date)} – ${timeFmt.format(endDate)}`;
}

// OSM's embed endpoint takes a bounding box rather than a center plus zoom.
// ~0.004 degrees is roughly a quarter mile here, close enough to show which
// lot is meant without losing the surrounding streets.
const BBOX_DELTA = 0.004;

export function osmEmbedUrl({ lat, lng }: Coordinates): string {
  const bbox = [lng - BBOX_DELTA, lat - BBOX_DELTA, lng + BBOX_DELTA, lat + BBOX_DELTA];
  const params = new URLSearchParams({
    bbox: bbox.join(","),
    layer: "mapnik",
    marker: `${lat},${lng}`,
  });
  return `https://www.openstreetmap.org/export/embed.html?${params}`;
}

export function osmLinkUrl({ lat, lng }: Coordinates): string {
  return `https://www.openstreetmap.org/?mlat=${lat}&mlon=${lng}#map=17/${lat}/${lng}`;
}

export function googleDirectionsUrl({ lat, lng }: Coordinates): string {
  return `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}`;
}

export function appleDirectionsUrl({ lat, lng }: Coordinates): string {
  return `https://maps.apple.com/?daddr=${lat},${lng}`;
}

// Google Calendar wants a UTC basic-format stamp: 20260815T160000Z.
function calendarStamp(date: Date): string {
  return date.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
}

// Events without an explicit end still need a duration on a calendar entry.
// Two hours matches a typical flying session; set endDate in frontmatter to
// override it.
const DEFAULT_DURATION_MS = 2 * 60 * 60 * 1000;

export function eventEnd(date: Date, endDate?: Date): Date {
  return endDate ?? new Date(date.getTime() + DEFAULT_DURATION_MS);
}

export function googleCalendarUrl(event: {
  title: string;
  date: Date;
  endDate?: Date;
  description: string;
  location: string;
  address?: string;
}): string {
  const end = eventEnd(event.date, event.endDate);
  const params = new URLSearchParams({
    action: "TEMPLATE",
    text: event.title,
    // A calendar entry is plain text, and the description is markdown, so the
    // markers come off rather than travelling to somebody's phone as `**`.
    details: plainText(event.description),
  });
  // Omitted entirely when there is no location to give, rather than sent as an
  // empty parameter. This is the redacted case (0014): the record handed to a
  // non-guest has no location in it, and `location=` in the URL would be a
  // Google Calendar entry whose venue field is blank rather than absent.
  const where = event.address ? `${event.location}, ${event.address}` : event.location;
  if (where) params.set("location", where);
  // `dates` is appended raw: URLSearchParams would percent-encode the "/"
  // separator, and Google documents it unencoded. The stamps are alphanumeric,
  // so nothing else here needs escaping.
  const dates = `${calendarStamp(event.date)}/${calendarStamp(end)}`;
  return `https://calendar.google.com/calendar/render?${params}&dates=${dates}`;
}

export type IcsEvent = {
  uid: string;
  url: string;
  title: string;
  date: Date;
  endDate?: Date;
  description: string;
  location: string;
  address?: string;
  coordinates?: Coordinates;
  /** Called off. See `STATUS` in `buildIcsFeed`. */
  cancelled?: boolean;
  /** The entry's revision. See `icsSequence` and `SEQUENCE` in `buildIcsFeed`. */
  sequence?: number;
};

/**
 * An entry's revision number, as seconds since the event was created.
 *
 * RFC 5545 3.8.7.4 makes SEQUENCE the revision of a VEVENT, and a client
 * comparing a new copy against a stored one at the same SEQUENCE is entitled
 * to keep what it already has. So this has to go up on EVERY edit, not just on
 * the interesting ones.
 *
 * It did not, and the bug is worth writing down because it was shipped and
 * found within the hour. SEQUENCE was `cancelled ? 1 : 0`, a flag rather than a
 * revision, which read correctly for a cancellation and silently failed for
 * everything else: moving a session from 10am to 3pm republished a new DTSTART
 * at the same SEQUENCE:0, so a strict client could keep the old time. That is
 * the same class of failure the cancellation work existed to fix, which is
 * exactly why a flag was the wrong shape for this field.
 *
 * Seconds since `created_at` rather than a column, because it needs no
 * migration and the row already carries both timestamps: `updated_at` only
 * ever moves forward, so the difference is monotonic per event, and it is 0 for
 * an event nobody has touched. Milliseconds would overflow the 32-bit integer
 * most clients parse this into after 25 days.
 *
 * The one case this cannot tell apart is two saves inside the same second,
 * which is a double-clicked save button submitting the same form twice.
 */
export function icsSequence(createdAt: number, updatedAt: number): number {
  const seconds = Math.floor((updatedAt - createdAt) / 1000);
  if (!Number.isFinite(seconds) || seconds <= 0) return 0;
  // A clock that went backwards, or a row edited for 68 years, must not emit
  // something a client will refuse to parse.
  return Math.min(seconds, 2_147_483_647);
}

// RFC 5545 3.3.11: backslash, semicolon, comma and newlines are the only
// characters with meaning inside a TEXT value.
function escapeIcsText(value: string): string {
  return value
    .replace(/\\/g, "\\\\")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,")
    .replace(/\r?\n/g, "\\n");
}

// RFC 5545 3.1 caps a content line at 75 octets, with continuations marked by a
// leading space. Measure in octets rather than characters, and step by code
// point, so a multi-byte character can never be split across the fold.
function foldIcsLine(line: string): string {
  const encoder = new TextEncoder();
  if (encoder.encode(line).length <= 75) return line;

  const parts: string[] = [];
  let current = "";
  let bytes = 0;
  let limit = 75;

  for (const char of line) {
    const size = encoder.encode(char).length;
    if (bytes + size > limit) {
      parts.push(current);
      current = "";
      bytes = 0;
      // Continuation lines spend one of their 75 octets on the leading space.
      limit = 74;
    }
    current += char;
    bytes += size;
  }
  if (current) parts.push(current);

  return parts.join("\r\n ");
}

export function buildIcsFeed(events: IcsEvent[], generatedAt: Date): string {
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Prop Culture Flight Club//Events//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    `NAME:${escapeIcsText("Prop Culture Flight Club")}`,
    `X-WR-CALNAME:${escapeIcsText("Prop Culture Flight Club")}`,
    // Times below are absolute UTC stamps, so no VTIMEZONE is needed. This hint
    // only tells clients which zone to show the calendar in by default.
    `X-WR-TIMEZONE:${TIME_ZONE}`,
  ];

  for (const event of events) {
    const location = event.address
      ? `${event.location}, ${event.address}`
      : event.location;

    lines.push(
      "BEGIN:VEVENT",
      `UID:${event.uid}`,
      `DTSTAMP:${calendarStamp(generatedAt)}`,
      `DTSTART:${calendarStamp(event.date)}`,
      `DTEND:${calendarStamp(eventEnd(event.date, event.endDate))}`,
      `SUMMARY:${escapeIcsText(event.title)}`,
      // Same as the Google link: RFC 5545 TEXT is plain text, so the markdown
      // markers come off before the ICS escaping goes on.
      `DESCRIPTION:${escapeIcsText(plainText(event.description))}`,
      `URL:${event.url}`,
      /**
       * STATUS, which is the only part of a cancellation that reaches somebody
       * who is not looking at the website.
       *
       * A cancelled event stays in this feed. Dropping the VEVENT is what the
       * site used to do by deleting the row, and it is the one thing
       * guaranteed not to work: a subscriber's client keeps an entry it stops
       * being sent, and some clients never reconcile a removal at all. The
       * entry has to still be here, saying it is off, for anybody's phone to
       * find out.
       */
      `STATUS:${event.cancelled ? "CANCELLED" : "CONFIRMED"}`,
      // The revision, which is what permits a client to accept any of this.
      // See `icsSequence`: it counts every edit, not just a cancellation.
      `SEQUENCE:${Math.max(0, Math.trunc(event.sequence ?? 0))}`,
    );
    // LOCATION only when there is one. An event whose location is withheld
    // from this reader arrives here already blanked (0014), and `LOCATION:`
    // with nothing after it is a property RFC 5545 has no use for: a client
    // shows an empty venue field instead of none.
    if (location) {
      lines.push(`LOCATION:${escapeIcsText(location)}`);
    }
    if (event.coordinates) {
      // GEO is a structured value, semicolon-separated floats rather than TEXT,
      // so it is deliberately not escaped.
      lines.push(`GEO:${event.coordinates.lat};${event.coordinates.lng}`);
    }
    lines.push("END:VEVENT");
  }

  lines.push("END:VCALENDAR");

  // RFC 5545 requires CRLF, including one after the final line.
  return lines.map(foldIcsLine).join("\r\n") + "\r\n";
}
