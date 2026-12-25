/**
 * Drawing a link, which is one question: what do you call where it goes.
 *
 * Its own file rather than a helper in each page, because both the public page
 * and the admin panel print it and two copies would be two answers the first
 * time one of them learned about a new case. The same split `events/format.ts`
 * makes between what a thing is and how it is written down.
 */

/**
 * The host, for the line under the name on a card.
 *
 * `www.` comes off because it is noise on every card that has it and tells a
 * reader nothing, and the rest of the host is left exactly as it is: a
 * subdomain is often the whole point of the address.
 *
 * A string that will not parse comes back as itself rather than throwing.
 * Nothing stored can be in that state, since `cleanUrl` parsed it before the
 * INSERT, but this runs on every card on a public page and a row edited by
 * hand in the Cloudflare console should render as a slightly ugly card rather
 * than a 500.
 */
export function linkHost(url: string): string {
  try {
    return new URL(url).host.replace(/^www\./, "");
  } catch {
    return url;
  }
}
