import { fail } from "../clips/store.ts";

/**
 * The two things every hangar route needs and neither of which belongs in the
 * store, which stays free of anything Workers-shaped so the check script can
 * import it.
 */

/**
 * The 503 a checkout with no database bound gives.
 *
 * Same shape and same reasoning as the collection routes': a checkout with no
 * D1 declared in `wrangler.jsonc` should render the site and refuse this, which
 * is a configuration answer rather than a crash.
 */
export const noHangar = () =>
  fail(
    503,
    "The hangar is not configured on this server. Run it with `npm run preview`, which starts the Workers runtime with the database bound.",
  );

/** A JSON body, or null when there was not one. A bad body is never a throw. */
export async function readBody(request: Request): Promise<Record<string, unknown> | null> {
  try {
    return (await request.json()) as Record<string, unknown> | null;
  } catch {
    return null;
  }
}
