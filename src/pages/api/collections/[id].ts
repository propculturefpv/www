import type { APIRoute } from "astro";
import { authEnv, forgetClip } from "../../../lib/auth/store";
import { MAX_DAY_CLIPS, type CollectionView } from "../../../lib/clips/collection";
import {
  deleteCollectionTree,
  getCollection,
  isVisibility,
  listChildren,
  listClipIds,
  listTreeClipIds,
  updateCollection,
  type Visibility,
} from "../../../lib/clips/collections";
import { posterKey, videoKey } from "../../../lib/clips/config";
import { isClipId } from "../../../lib/clips/id";
import { cleanTitle } from "../../../lib/clips/meta";
import { ownsCollection } from "../../../lib/clips/mine";
import { clipEnv, fail, json, loadClip, noBackend } from "../../../lib/clips/store";

export const prerender = false;

/** The 503 every route here gives on a checkout with no database bound. */
const noCollections = () =>
  fail(
    503,
    "Collections are not configured on this server. Run it with `npm run preview`, which starts the Workers runtime with the database bound.",
  );

async function readBody(request: Request): Promise<Record<string, unknown> | null> {
  try {
    return (await request.json()) as Record<string, unknown> | null;
  } catch {
    return null;
  }
}

/**
 * Reads a collection.
 *
 * Public, exactly like a clip: the link is the whole access control, and
 * someone handed a collection link can watch what is in it without an account.
 * Uploading into it needs a session; looking at it does not.
 *
 * The database is only asked which clip ids belong here. Every field the caller
 * gets back about a clip is read from that clip's own R2 object, so a title
 * edited or a clip deleted after it was added is reflected without a second
 * copy of the record needing to be kept in step.
 *
 * A top-level collection is a day and comes back with its aircraft in `groups`,
 * each with its own clips, plus whatever loose clips were dropped straight into
 * the day in `clips`. A sub-collection comes back with `parentId` set, its own
 * clips, and no groups: a child never has children, so this never recurses.
 */
export const GET: APIRoute = async ({ params }) => {
  const clips = clipEnv();
  if (!clips) return noBackend();

  const auth = authEnv();
  if (!auth) return noCollections();

  const id = params.id;
  // A collection id is minted by `newClipId()`, so it validates identically.
  // Refusing anything off-shape here keeps unvalidated text out of the query
  // and out of the response.
  if (!isClipId(id)) return fail(404, "No such collection.");

  const row = await getCollection(auth.db, id);
  if (!row) return fail(404, "No such collection.");
  // Checked against the row's own recorded expiry rather than trusting a sweep
  // to have run, the same way a clip's three days are enforced on every read.
  if (Date.now() >= row.expiresAt) return fail(410, "That collection has expired.");

  // Only a day has aircraft. Asking a sub-collection for children would always
  // come back empty (nothing may be a child of a child), so the query is not
  // even sent, and the shape of the answer says out loud that the tree stops
  // here.
  const children = row.parentId === null ? await listChildren(auth.db, row.id) : [];

  // The day's own loose clips first, then each aircraft's, all in flight at
  // once. Asking each group in turn would cost a round trip to D1 per aircraft
  // before a single object had been headed.
  const idLists = await Promise.all([
    listClipIds(auth.db, row.id),
    ...children.map((child) => listClipIds(auth.db, child.id)),
  ]);

  // Every clip in the day headed in ONE fan-out, day and aircraft together.
  // Doing a Promise.all per group instead would serialise the groups: six
  // aircraft would be six waves of latency one after another for no reason,
  // and forty clips spread over them would still be forty heads either way.
  // Flattened here and cut back apart by offset below, which is safe because
  // `Promise.all` preserves order.
  // Bound the fan-out. The per-collection cap does not bound a day: six
  // aircraft at forty clips each would head 280 objects in this one request.
  // Cutting here rather than per group means the cut lands at the end of the
  // day, so the aircraft that survive are whole.
  const everything = idLists.flat();
  const flat = everything.slice(0, MAX_DAY_CLIPS);
  const truncated = everything.length > flat.length;
  const loaded = await Promise.all(flat.map((clipId) => loadClip(clips, clipId)));

  const sections: CollectionView["clips"][] = [];
  let missing = 0;
  let cursor = 0;

  for (const ids of idLists) {
    const entries: CollectionView["clips"] = [];
    for (const clipId of ids) {
      const found = loaded[cursor++];
      // A clip that has expired or been deleted is skipped and counted, never
      // an error, inside a group exactly as at the top level. Clips age out on
      // their own schedule and can be taken down early by their owner, so a
      // collection routinely outlives some of its members. This is the reason
      // membership is a join table of ids rather than a copy of the clip
      // records: the collection heals itself on read instead of needing its
      // rows swept in step with the bucket.
      if (found.state !== "ok") {
        missing++;
        continue;
      }
      const { meta, size } = found.clip;
      entries.push({
        id: clipId,
        title: meta.title,
        filename: meta.filename,
        size,
        duration: meta.duration,
        width: meta.width,
        height: meta.height,
        expiresAt: meta.expiresAt,
      });
    }
    sections.push(entries);
  }

  const view: CollectionView = {
    id: row.id,
    title: row.title,
    createdAt: row.createdAt,
    expiresAt: row.expiresAt,
    // `idLists` was built with the collection's own clips first, so the rest of
    // `sections` lines up with `children` index for index.
    clips: sections[0],
    missing,
    truncated,
    parentId: row.parentId,
    groups: children.map((child, i) => ({
      id: child.id,
      title: child.title,
      clipCount: sections[i + 1].length,
      clips: sections[i + 1],
    })),
  };

  // `json` already sends no-store. It matters more here than on most routes: a
  // collection changes while its uploads are still finishing, and a cached
  // response would show a pilot a link that is permanently missing the clips
  // that landed a second later.
  return json(view);
};

/**
 * Renames a collection, or changes whether it shows on the pilot's profile.
 *
 * `visibility` is the one field here that is not cosmetic. It decides whether
 * this evening is reachable only by the link the pilot handed out or listed on
 * a page anyone in the club can browse, so an unrecognised value is a 400 and
 * never a default. Guessing wrong in either direction is a privacy bug: pick
 * 'unlisted' and a pilot who asked to be listed silently is not, pick 'listed'
 * and a typo publishes footage. See `profiles.ts`, which filters on the literal
 * string.
 *
 * Both fields are optional and a PATCH with neither is a no-op that returns the
 * current row, because the client sends whatever the pilot touched.
 */
export const PATCH: APIRoute = async ({ request, params }) => {
  const auth = authEnv();
  if (!auth) return noCollections();

  const id = params.id;
  if (!isClipId(id)) return fail(404, "No such collection.");

  const row = await getCollection(auth.db, id);
  if (!row) return fail(404, "No such collection.");
  if (Date.now() >= row.expiresAt) return fail(410, "That collection has expired.");

  if (!(await ownsCollection(request, row))) {
    return fail(403, "That collection is not yours to edit.");
  }

  const body = await readBody(request);

  const changes: { title?: string; visibility?: Visibility } = {};

  // `undefined` is "the client did not send this field". An explicit null is
  // not treated as absent, so `{"visibility": null}` is refused rather than
  // quietly leaving the setting alone; a client that meant to change it would
  // otherwise get a 200 and no change.
  if (body?.title !== undefined) {
    // Same cleaner as a clip title and as create: control characters out,
    // length capped. It is rendered on the collection page and on the profile.
    changes.title = cleanTitle(body.title);
  }

  if (body?.visibility !== undefined) {
    if (!isVisibility(body.visibility)) {
      return fail(400, "Visibility must be either 'listed' or 'unlisted'.");
    }
    changes.visibility = body.visibility;
  }

  // Ownership was checked above against the row this reads back, and nothing
  // between the two can change who owns it: `member_id` is written once at
  // insert and no route updates it.
  const updated = await updateCollection(auth.db, id, changes);
  if (!updated) return fail(404, "No such collection.");

  return json({
    id: updated.id,
    title: updated.title,
    visibility: updated.visibility,
    createdAt: updated.createdAt,
    expiresAt: updated.expiresAt,
    parentId: updated.parentId,
  });
};

/**
 * How many clips go into one R2 delete call.
 *
 * R2 takes up to 1000 keys per call and each clip is two keys (the video and
 * its poster), so 250 clips is 500 keys, comfortably inside the limit with room
 * for the pair count to grow.
 */
const DELETE_CHUNK = 250;

/**
 * Deletes a collection and the footage in it.
 *
 * This takes the clips as well as the rows, which is not what deleting a
 * grouping usually means. It is right here because of how these get made: the
 * client opens a collection and every clip in it is uploaded into it, so the
 * day is the only thing that references them and a rows-only delete would leave
 * a pile of orphaned objects with no link, no page and no way to reach them,
 * sitting in the bucket until their three days ran out. If clips ever become
 * addable to a second collection, this is the code that has to learn to check.
 *
 * Deleting an aircraft deletes that aircraft and its clips and nothing else.
 * The day it belongs to stays, along with every other aircraft under it; see
 * `deleteCollectionTree`, which only ever looks downward.
 */
export const DELETE: APIRoute = async ({ request, params }) => {
  const clips = clipEnv();
  if (!clips) return noBackend();

  const auth = authEnv();
  if (!auth) return noCollections();

  const id = params.id;
  if (!isClipId(id)) return fail(404, "No such collection.");

  const row = await getCollection(auth.db, id);
  if (!row) return fail(404, "No such collection.");
  if (Date.now() >= row.expiresAt) return fail(410, "That collection has expired.");

  if (!(await ownsCollection(request, row))) {
    return fail(403, "That collection is not yours to delete.");
  }

  // Every clip under this collection, deduplicated, and deliberately not capped
  // by `MAX_DAY_CLIPS`: that cap bounds a render, and a truncated delete would
  // strand the clips it skipped.
  const clipIds = await listTreeClipIds(auth.db, id);

  // The bucket first, the rows last. Ordered that way so a failure part-way
  // through leaves the collection still pointing at whatever survived: the
  // reader skips clips that have gone and counts them as missing, so a retry of
  // this request finishes the job. Dropping the rows first and then failing
  // would leave objects nothing references at all.
  for (let i = 0; i < clipIds.length; i += DELETE_CHUNK) {
    const chunk = clipIds.slice(i, i + DELETE_CHUNK);
    // One R2 call per chunk, not per clip. A day of 120 clips called through
    // `deleteClip` would be 120 subrequests against a 1000 budget that this
    // request also spends on D1; batched it is one. These are the same two keys
    // `deleteClip` removes, so the two have to stay in step if the key layout
    // ever changes.
    await clips.bucket.delete(chunk.flatMap((clipId) => [videoKey(clipId), posterKey(clipId)]));
  }

  // The download ledger, so a deleted clip does not leave rows keyed to an id
  // that will never resolve again. One statement per clip, run together rather
  // than in series; if a day ever gets big enough for that to matter, this
  // wants a single `DELETE ... WHERE clip_id IN (...)` instead.
  await Promise.all(clipIds.map((clipId) => forgetClip(auth, clipId)));

  await deleteCollectionTree(auth.db, id);

  return json({ deleted: true, clips: clipIds.length });
};
