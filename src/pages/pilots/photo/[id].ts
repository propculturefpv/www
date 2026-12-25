import type { APIRoute } from "astro";
import { requireSession } from "../../../lib/auth/viewer";
import { isClipId } from "../../../lib/clips/id";
import { clipEnv } from "../../../lib/clips/store";
import { photoKey } from "../../../lib/pilots/photo";

export const prerender = false;

/**
 * Serves a pilot's photo.
 *
 * Under `/pilots/` rather than `/api/` because it is part of the directory
 * and answers with an image, and because "photo" is on the reserved list in
 * `slug.ts`, so no member can ever take an address that would shadow it. That
 * reservation is load bearing: `/pilots/<slug>` and `/pilots/photo/<id>` share
 * a prefix, and a pilot called "photo" would otherwise be a routing accident
 * waiting to happen.
 *
 * Gated on a session, like every other page in the directory. A photo is the
 * most identifying thing on a profile and leaving it open would mean the one
 * part of a members-only page that a stranger could fetch is the pilot's face.
 *
 * The content type comes back off the object, which is the type `checkPhoto`
 * worked out from the bytes at upload, never from anything a client said then
 * or says now. That is the whole reason the sniff exists.
 */
export const GET: APIRoute = async ({ request, params }) => {
  const clips = clipEnv();
  if (!clips) return new Response("Not found", { status: 404 });

  const session = await requireSession(request);
  if (!session) return new Response("Not found", { status: 404 });

  const id = params.id;
  if (!isClipId(id)) return new Response("Not found", { status: 404 });

  const object = await clips.bucket.get(photoKey(id));
  if (!object) return new Response("Not found", { status: 404 });

  const headers = new Headers();
  object.writeHttpMetadata(headers);
  headers.set("etag", object.httpEtag);
  // Private, because this is a member's face behind a members-only gate, and a
  // shared cache holding it would serve it to whoever asked next. The long
  // max-age is safe because the page's URL carries `photo_at`: a replacement
  // is a different URL, so nothing has to expire for a new photo to show.
  headers.set("cache-control", "private, max-age=31536000, immutable");
  // The one thing a browser must not do with an image somebody uploaded is
  // decide for itself that it is a document.
  headers.set("x-content-type-options", "nosniff");

  return new Response(object.body, { headers });
};
