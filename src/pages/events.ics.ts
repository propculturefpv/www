import type { APIRoute } from "astro";
import { isPublishable, PUBLIC } from "../lib/events/audience";
import { buildIcsFeed, icsSequence, type IcsEvent } from "../lib/events/format";
import { loadEvents } from "../lib/events/load";

// The calendar is a table now (0009), so the feed is built per request. A
// prerendered feed would hand subscribers whatever was on the calendar the day
// of the last deploy, and a subscription that goes stale silently is worse
// than one that does not exist.
export const prerender = false;

const FALLBACK_SITE = "https://propculturefpv.com";

export const GET: APIRoute = async ({ site }) => {
  const base = site ?? new URL(FALLBACK_SITE);

  // A feed has no reader. It is fetched by a calendar app on its own schedule
  // with no cookie, so there is no session to check and no way to serve one
  // subscriber a different set from another. That makes it public by
  // construction, which is why an invite event is never in it, not even for the
  // guests who can see its page: 0013 carries the argument and what it costs.
  //
  // Asked twice on purpose, and the two questions are not the same one. PUBLIC
  // says "this reader is a stranger"; `isPublishable` says "this has no reader
  // at all". They return the same set today and stop doing so the moment there
  // is a per-member feed, and the line that would then be wrong is the one that
  // described a stranger.
  const events = (await loadEvents(PUBLIC)).filter(isPublishable);

  const feed = buildIcsFeed(
    events.map<IcsEvent>((event) => ({
      // UIDs must be stable for ever or subscribers get a duplicate entry
      // instead of an update. The row id is the right source for that and the
      // slug is not: a slug can be edited from the console, and an event that
      // changed its address would arrive in everybody's calendar as a second
      // event rather than as a change to the first.
      uid: `${event.id}@propculturefpv.com`,
      url: new URL(`/events/${event.slug}`, base).toString(),
      title: event.title,
      date: event.date,
      endDate: event.endDate,
      description: event.description,
      location: event.location,
      address: event.address,
      coordinates: event.coordinates,
      // A cancelled event is still published, marked. Filtering it out here
      // would leave every existing subscriber holding an entry for a session
      // nobody is running, which is the bug 0012 exists to fix.
      cancelled: event.cancelled,
      // Every edit bumps this, not just a cancellation. Without it a client is
      // entitled to keep the copy it holds, so a session moved from 10am to
      // 3pm would stay at 10am in somebody's calendar.
      sequence: icsSequence(event.createdAt, event.updatedAt),
    })),
    new Date(),
  );

  return new Response(feed, {
    headers: {
      "Content-Type": "text/calendar; charset=utf-8",
      // Inline so a browser hitting the URL directly hands it to the calendar
      // app rather than dropping an anonymous download.
      "Content-Disposition": 'inline; filename="propculture-events.ics"',
    },
  });
};
