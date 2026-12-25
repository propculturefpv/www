import { env } from "cloudflare:workers";
import { listedLinks, type LinkRecord } from "./store.ts";

/**
 * The links page's own list, for a page that just wants to render it.
 *
 * The same shape as `src/lib/events/load.ts` and for the same reason: a
 * checkout with no D1 bound should render the site with an empty links page
 * rather than fail to boot, exactly as `clipEnv()` and `authEnv()` let the
 * rest of the site do. `npm run dev` has no database, and /links opening to
 * its empty state there is correct rather than a bug.
 *
 * It calls `listedLinks` and not `listLinks`, which is the whole reason this
 * is a function and not two lines in a frontmatter: the public page has no
 * business being able to ask for the drafts.
 */
export async function loadListedLinks(): Promise<LinkRecord[]> {
  if (!env?.DB) return [];
  return listedLinks(env.DB);
}
