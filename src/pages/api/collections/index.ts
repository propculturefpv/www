import type { APIRoute } from "astro";
import { authEnv } from "../../../lib/auth/store";
import { requireSession } from "../../../lib/auth/viewer";
import { collectionUrl, type CollectionRow } from "../../../lib/clips/collection";
import { createCollection, createSubCollection } from "../../../lib/clips/collections";
import { isClipId } from "../../../lib/clips/id";
import { cleanTitle } from "../../../lib/clips/meta";
import { fail, json } from "../../../lib/clips/store";

export const prerender = false;

/**
 * Opens a collection.
 *
 * Nothing goes in it here. The client creates the collection first, gets its
 * link back immediately, and then sends each clip's create call with the id, so
 * a pilot can hand the link round while the uploads are still running. That
 * ordering is why this route takes no clips and why an empty collection is a
 * normal thing to have rather than an error.
 *
 * With a `parentId` it opens a sub-collection instead: one aircraft inside a
 * day. The same route, because a sub-collection is a collection, and the
 * response is the same shape. A sub-collection gets its own /k/ link, which is
 * wanted: a pilot who only wants to share one aircraft's footage can send that
 * link on its own.
 */
export const POST: APIRoute = async ({ request }) => {
  // Collections need D1. A checkout with no database bound should still render
  // the site and simply refuse this, the same story clips/store.ts tells for a
  // missing bucket, so this is a configuration answer and not a crash.
  const auth = authEnv();
  if (!auth) {
    return fail(
      503,
      "Collections are not configured on this server. Run it with `npm run preview`, which starts the Workers runtime with the database bound.",
    );
  }

  // Same gate as uploading a clip, and the same wording, because from the
  // pilot's side this is step one of an upload.
  const session = await requireSession(request);
  if (!session) return fail(401, "Sign in to upload clips.");

  // A body is optional: an untitled collection is fine, and the schema
  // defaults the column to the empty string. Refusing a bodyless POST would
  // only push the client into sending `{}` to say the same thing.
  let body: Record<string, unknown> | null = null;
  try {
    body = (await request.json()) as Record<string, unknown> | null;
  } catch {
    body = null;
  }

  // Through the same cleaner a clip title uses: strips control characters and
  // caps the length. The title is echoed into the collection page, so it does
  // not go in raw.
  const title = cleanTitle(body?.title);

  const row = await openCollection(auth.db, session.memberId, title, body?.parentId);
  if (row instanceof Response) return row;

  return json({
    id: row.id,
    // Built from the origin this request actually arrived on, never a constant.
    // The site runs on localhost, on a wrangler preview and on the real domain,
    // and a hardcoded host hands a pilot in dev a link to production.
    url: collectionUrl(new URL(request.url).origin, row.id),
    expiresAt: row.expiresAt,
  });
};

/**
 * Creates the collection the body asked for: a day, or an aircraft inside one.
 *
 * Every refusal of a parent is the same 403 with the same wording: a malformed
 * id, a parent that does not exist, one that has expired, one belonging to
 * another member, and one that is already a child are deliberately
 * indistinguishable. This is the discipline `clips/create.ts` uses for the same
 * reason. Collection ids are unguessable, and telling a signed-in member "no
 * such collection" apart from "not yours" turns this route into an oracle for
 * which ids exist; anyone with a session could then walk the id space and learn
 * whose evenings are live. The "already a child" case is folded into the same
 * answer for the same reason, since distinguishing it would confirm the id.
 *
 * The ownership check is the load-bearing one. Without it, any member handed a
 * day's link could hang their own folders off someone else's evening.
 */
async function openCollection(
  db: D1Database,
  memberId: string,
  title: string,
  rawParent: unknown,
): Promise<CollectionRow | Response> {
  // No parent asked for is the ordinary case, and the behavior this route had
  // before sub-collections existed.
  if (rawParent === undefined || rawParent === null || rawParent === "") {
    return createCollection(db, memberId, title);
  }

  const refused = fail(403, "That collection is not yours to add to.");
  // Off-shape ids never reach the query. Same validator as a clip id, because
  // a collection id is minted by the same generator.
  if (!isClipId(rawParent)) return refused;

  // `createSubCollection` checks existence, ownership, expiry and the one-level
  // rule in its single statement, and reports all four as null. That is what
  // keeps them indistinguishable here: this route could not tell them apart
  // even if it wanted to.
  const child = await createSubCollection(db, memberId, rawParent, title);
  return child ?? refused;
}
