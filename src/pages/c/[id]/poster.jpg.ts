import type { APIRoute } from "astro";
import { posterKey } from "../../../lib/clips/config";
import { isClipId } from "../../../lib/clips/id";
import { clipEnv, noBackend } from "../../../lib/clips/store";

export const prerender = false;

/**
 * The still for the share page and for link unfurls.
 *
 * A missing poster is a 404 and not an error: it is optional, the clip is
 * playable without it, and every caller here treats a 404 as "use the video's
 * own first frame instead".
 */
export const GET: APIRoute = async ({ request, params }) => {
  const env = clipEnv();
  if (!env) return noBackend();

  const id = params.id;
  if (!isClipId(id)) return new Response(null, { status: 404 });

  const object = await env.bucket.get(posterKey(id), { onlyIf: request.headers });
  if (!object) return new Response(null, { status: 404 });

  const expiresAt = Number(object.customMetadata?.ex);
  if (Number.isFinite(expiresAt) && Date.now() >= expiresAt) {
    return new Response(null, { status: 410 });
  }

  const headers = new Headers();
  object.writeHttpMetadata(headers);
  headers.set("etag", object.httpEtag);
  if (!("body" in object) || !object.body) {
    return new Response(null, { status: 304, headers });
  }
  return new Response(object.body, { status: 200, headers });
};
