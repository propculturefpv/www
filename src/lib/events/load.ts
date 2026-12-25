import { env } from "cloudflare:workers";
import { requireSession } from "../auth/viewer.ts";
import { PUBLIC, type Audience } from "./audience.ts";
import { getEventBySlug, listEvents, type EventRecord } from "./store.ts";

/**
 * The calendar, for a page that just wants to render it.
 *
 * Five pages ask the same question ("what is on") and none of them has an
 * interesting answer to "what if there is no database": a checkout with no D1
 * bound should render the site with an empty calendar rather than fail to
 * boot, exactly as `clipEnv()` and `authEnv()` let the rest of the site do.
 * So the binding check and the empty fallback live here once instead of in
 * five frontmatters.
 *
 * Note what moving the calendar into D1 cost, since this function is where it
 * is paid: `/`, `/join`, `/events`, `/events/<slug>` and `/events.ics` were
 * all prerendered and are now server rendered, because each of them calls
 * this. That is a D1 query on the front page of the site. It is the price of
 * a calendar that can be edited without a deploy, and it was asked for with
 * that trade understood.
 *
 *
 * WHY THE AUDIENCE IS AN ARGUMENT AND NOT A DEFAULT
 *
 * Since 0013 an event can be for named guests, so "what is on" has a different
 * answer per reader and these five callers do not agree about who is reading.
 * The feed and the front page have no reader at all; `/events` has whoever is
 * signed in. There is no default that is right for both, and the way a wrong
 * default would show up is a house address on a page nobody checked, so the
 * argument is required and every call site says what it is.
 */
export async function loadEvents(audience: Audience): Promise<EventRecord[]> {
  if (!env?.DB) return [];
  return listEvents(env.DB, audience);
}

/**
 * One event by its address, with no filter applied.
 *
 * `/events/<slug>` used to find its event in the list `loadEvents` returned,
 * which was one query for the whole calendar to render one page. It cannot do
 * that any more, and not only for the obvious reason: a filtered list cannot
 * tell the page whether the slug it was asked for is an event somebody is not
 * invited to or an event that never existed, and those get different answers.
 *
 * So this returns the row and the caller applies `canSeeEvent`. It is also one
 * query instead of all of them, which is how it should have been written in the
 * first place.
 */
export async function loadEvent(slug: string): Promise<EventRecord | null> {
  if (!env?.DB) return null;
  return getEventBySlug(env.DB, slug);
}

/**
 * Who a request is, for the pages that have a reader.
 *
 * Never an admin, even when the request is one. The console reads the calendar
 * through `listEvents(db, { kind: "admin" })` directly, and keeping that out of
 * here means the public pages cannot accidentally be the surface that shows an
 * admin somebody's private event as though it were on the calendar: on
 * `/events` an admin sees what any other member sees, which is what makes the
 * page worth looking at to check what a member sees.
 *
 * A session is only as good as the signature on it, which `requireSession`
 * checks; on a checkout with no auth configured it answers null and every
 * reader here is the public, so an invite event is visible to nobody but the
 * console. That is the right way round for a dev checkout.
 */
export async function eventAudience(request: Request): Promise<Audience> {
  const session = await requireSession(request);
  return session ? { kind: "member", memberId: session.memberId } : PUBLIC;
}
