import type { APIRoute } from "astro";
import { authEnv } from "../../../../lib/auth/store";
import { requireSession } from "../../../../lib/auth/viewer";
import { fail, json } from "../../../../lib/clips/store";
import { MAX_CRAFT_PER_MEMBER, MAX_DUMP_BYTES } from "../../../../lib/hangar/config";
import { REDACTIONS } from "../../../../lib/hangar/redact";
import { noHangar, readBody } from "../../../../lib/hangar/api";
import { listCraft, storeConfig } from "../../../../lib/hangar/store";

export const prerender = false;

/**
 * The hangar: the signed-in member's craft, and where a new configuration is
 * stored.
 *
 * Every route under /api/hangar is the member's own and nothing here is ever
 * public, which is why these do not live under /api/me/ next to the collections
 * listing. A collection is a public thing with a private view; a craft has no
 * public side at all. Saying that once, here, is better than repeating a
 * visibility rule on each route.
 *
 * The member scope is not enforced in this file. It is enforced by every
 * statement in `src/lib/hangar/store.ts` carrying a `member_id = ?` predicate,
 * so a route that forgot to pass the session would fail to compile rather than
 * quietly hand over the whole table.
 */

/** What the account page lists. No dump text: see `listCraft`. */
export const GET: APIRoute = async ({ request }) => {
  const auth = authEnv();
  if (!auth) return noHangar();

  const session = await requireSession(request);
  if (!session) return fail(401, "Sign in to see your hangar.");

  const craft = await listCraft(auth.db, session.memberId);

  // Never cached. This is a member's private list and it changes the moment
  // they store or delete anything.
  return json({ craft, limits: { maxCraft: MAX_CRAFT_PER_MEMBER, maxDumpBytes: MAX_DUMP_BYTES } });
};

/**
 * Stores a configuration.
 *
 * Body: `{ "name": "Halo", "dump": "<the whole `dump all` output>" }`.
 *
 * The name is the member's own name for the craft and it is required, because
 * the stored text cannot supply one: `craft_name` is redacted to REDACTED
 * before anything is written, and `board_name` names a board type rather than
 * an aircraft (a normal fleet has several craft on the same board). Uploading
 * again under a name that already exists extends that craft's history rather
 * than making a second one.
 *
 * The dump is redacted server-side inside `storeConfig`, before the insert.
 * There is no flag here to turn that off and there must never be one. The
 * response repeats what was masked in `config.redacted` so the member is told
 * rather than asked to take it on trust; `REDACTIONS` is echoed so the page can
 * say what the rule is without keeping its own copy of the list.
 */
export const POST: APIRoute = async ({ request }) => {
  const auth = authEnv();
  if (!auth) return noHangar();

  const session = await requireSession(request);
  if (!session) return fail(401, "Sign in to keep a configuration here.");

  const body = await readBody(request);
  if (!body) return fail(400, "Send a JSON body with a craft name and a dump.");

  // Every refusal's status and wording comes back from the store, so the rule
  // and the sentence a member reads are written in the same place.
  const result = await storeConfig(auth.db, session.memberId, {
    name: body.name,
    dump: body.dump,
  });
  if (!result.ok) return fail(result.status, result.message);

  return json(
    {
      craft: result.craft,
      config: result.config,
      created: result.created,
      // False means the dump was identical to the one already held, so no
      // revision was made. The client says "no change since last time" rather
      // than claiming a save that did not happen.
      changed: result.changed,
      redactions: REDACTIONS,
    },
    result.changed ? 201 : 200,
  );
};
