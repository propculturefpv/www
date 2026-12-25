import type { APIRoute } from "astro";
import { authEnv, claimDownload, hasDownloaded } from "../../../lib/auth/store";
import { requireSession } from "../../../lib/auth/viewer";
import { videoKey } from "../../../lib/clips/config";
import { isClipId } from "../../../lib/clips/id";
import { clipEnv, fail, loadClip, noBackend } from "../../../lib/clips/store";

export const prerender = false;

/**
 * Spends a member's one download of a clip.
 *
 * This is the only route that counts. `video.ts` stays open and uncounted,
 * because it is what the `<video>` element on the share page fetches to play
 * the clip, and a single element issues several range requests just to show
 * the first frame. Counting those would burn a member's allowance before they
 * ever clicked a download button. Only a GET here, after a claim succeeds,
 * spends it.
 *
 * The order below is deliberate: confirm a session, confirm the clip is still
 * there, then claim, then stream. Claiming has to happen before the bytes go
 * out, not after, because there is no reliable way to learn a transfer
 * finished from this side. Claiming after a successful stream would also let
 * someone fire several parallel requests and walk away with several copies
 * before any of them resolved. The trade this makes instead: if the transfer
 * dies halfway, the download is still spent and the member is out of luck
 * until the clip ages out. That is worse for that one unlucky case and safer
 * for everyone else, which is the right side to be wrong on here.
 */
export const GET: APIRoute = async ({ request, params }) => {
  const checked = await admit(request, params.id);
  if (checked instanceof Response) return checked;
  const { env, auth, id, memberId, filename } = checked;

  const claim = await claimDownload(auth, id, memberId);
  if (claim === "already") {
    return fail(403, "You have already used your one download of this clip.");
  }

  // Only "claimed" reaches here. `loadClip` only ever heads the object, so
  // the bytes still have to be fetched now.
  const object = await env.bucket.get(videoKey(id));
  if (!object || !object.body) {
    // The object vanished between the head above and this get, which should
    // only happen if the clip expired in that same instant. The member has
    // already spent their download on a clip that turned out not to be
    // there; there is nothing to refund it to, so this is reported as a
    // plain miss rather than invented as a special case.
    return fail(404, "No such clip.");
  }

  const headers = new Headers();
  object.writeHttpMetadata(headers);
  headers.set("content-length", String(object.size));

  // Undo the caching that writeHttpMetadata just copied off the object, and do
  // not skip this. Clips are stored with `public, max-age=86400, immutable`,
  // which is right for `video.ts`, where anyone with the link may watch and an
  // edge cache serving the bytes is exactly what you want. It is very wrong
  // here. Left alone it breaks the download limit twice over: the member's own
  // browser replays the file from its cache without ever asking again, and a
  // shared cache in front of the Worker can hand the same response to a
  // different member who never spent a claim.
  //
  // Found by clicking the button and watching two more downloads succeed
  // against a ledger that only ever recorded one.
  headers.set("cache-control", "private, no-store, max-age=0");
  // The ETag goes with it. A cached copy plus a validator is an invitation to
  // revalidate and reuse rather than re-request, which is the thing being
  // prevented here.
  headers.delete("etag");
  headers.set(
    "content-disposition",
    `attachment; filename*=UTF-8''${encodeURIComponent(filename)}`,
  );

  // No Range support on purpose, and this is the subtle part. A resumed or
  // ranged download arrives as more than one request: the first would claim
  // the download, and the second (the resume) would be refused as
  // "already", leaving the member with a truncated file and no way to ever
  // finish it. Serving only a flat 200 for the whole object, and telling the
  // client up front that ranges are not accepted, keeps a download to
  // exactly the one request that the claim above already accounted for.
  headers.set("accept-ranges", "none");

  return new Response(object.body, { status: 200, headers });
};

/**
 * Says whether a GET would be allowed, without spending anything.
 *
 * The share page asks this first, because the download itself is handed to the
 * browser and the page cannot read the status of a request it did not make.
 *
 * It also has to exist for its own sake. Astro answers HEAD with the GET
 * handler when a route does not define one, so without this any HEAD from a
 * signed-in member would claim their one download and send them nothing.
 *
 * The answer is advisory. The GET still claims atomically, so two tabs that
 * both hear "yes" here still get one download between them.
 */
export const HEAD: APIRoute = async ({ request, params }) => {
  const checked = await admit(request, params.id);
  if (checked instanceof Response) {
    return new Response(null, { status: checked.status, headers: checked.headers });
  }
  const used = await hasDownloaded(checked.auth, checked.id, checked.memberId);
  return new Response(null, {
    status: used ? 403 : 200,
    headers: { "cache-control": "private, no-store, max-age=0" },
  });
};

/** Everything that must hold before a claim, shared so HEAD and GET agree. */
async function admit(request: Request, id: string | undefined) {
  const env = clipEnv();
  if (!env) return noBackend();

  if (!isClipId(id)) return fail(404, "No such clip.");

  // Sign-in gates the whole route before any of the clip-specific checks run,
  // so a stranger cannot use this endpoint to learn whether a clip exists.
  const auth = authEnv();
  if (!auth) return noBackend();

  const session = await requireSession(request);
  if (!session) return fail(401, "Sign in to download this clip.");

  const found = await loadClip(env, id);
  if (found.state === "expired") return fail(410, "That clip has expired.");
  if (found.state === "missing") return fail(404, "No such clip.");

  return { env, auth, id, memberId: session.memberId, filename: found.clip.meta.filename };
}
