import type { APIRoute } from "astro";
import { waitUntil } from "cloudflare:workers";
import { videoKey } from "../../../lib/clips/config";
import { isClipId } from "../../../lib/clips/id";
import { decodeMeta, isExpired } from "../../../lib/clips/meta";
import { clipEnv, deleteClip, fail, noBackend } from "../../../lib/clips/store";

export const prerender = false;

/**
 * Serves the clip itself.
 *
 * Range requests are the whole job here. A `<video>` element does not fetch a
 * file, it seeks around inside one, and Discord and iMessage both probe with a
 * range before they will inline a link. Hand any of them a flat 200 with the
 * whole body and seeking stops working and the unfurl gives up.
 *
 * R2 parses the Range header itself if you pass the request's headers straight
 * through, so the work is in reflecting the result back accurately.
 */
export const GET: APIRoute = async ({ request, params }) => {
  const env = clipEnv();
  if (!env) return noBackend();

  const id = params.id;
  if (!isClipId(id)) return fail(404, "No such clip.");

  const object = await env.bucket.get(videoKey(id), {
    range: request.headers,
    onlyIf: request.headers,
  });
  if (!object) return fail(404, "No such clip.");

  const meta = decodeMeta(object.customMetadata);
  if (!meta) return fail(404, "No such clip.");
  if (isExpired(meta)) {
    waitUntil(deleteClip(env, id));
    return fail(410, "That clip has expired.");
  }

  const headers = new Headers();
  object.writeHttpMetadata(headers);
  headers.set("etag", object.httpEtag);
  headers.set("accept-ranges", "bytes");

  const wantsDownload = new URL(request.url).searchParams.has("download");
  headers.set(
    "content-disposition",
    wantsDownload
      ? `attachment; filename*=UTF-8''${encodeURIComponent(meta.filename)}`
      : "inline",
  );

  // `onlyIf` matched, so R2 gave back the record with no body to send.
  if (!("body" in object) || !object.body) {
    return new Response(null, { status: 304, headers });
  }

  if (request.headers.has("range") && object.range) {
    const { start, end } = resolveRange(object.range, object.size);
    headers.set("content-range", `bytes ${start}-${end}/${object.size}`);
    headers.set("content-length", String(end - start + 1));
    return new Response(object.body, { status: 206, headers });
  }

  headers.set("content-length", String(object.size));
  return new Response(object.body, { status: 200, headers });
};

/** Unfurlers probe with HEAD before they commit to downloading anything. */
export const HEAD: APIRoute = async ({ params }) => {
  const env = clipEnv();
  if (!env) return noBackend();

  const id = params.id;
  if (!isClipId(id)) return new Response(null, { status: 404 });

  const object = await env.bucket.head(videoKey(id));
  if (!object) return new Response(null, { status: 404 });

  const meta = decodeMeta(object.customMetadata);
  if (!meta || isExpired(meta)) return new Response(null, { status: 410 });

  const headers = new Headers();
  object.writeHttpMetadata(headers);
  headers.set("etag", object.httpEtag);
  headers.set("accept-ranges", "bytes");
  headers.set("content-length", String(object.size));
  return new Response(null, { status: 200, headers });
};

/**
 * R2 reports the range it served in one of three shapes depending on how the
 * header was written. Normalise them to an inclusive pair, which is what
 * Content-Range wants.
 */
function resolveRange(range: R2Range, size: number): { start: number; end: number } {
  if ("suffix" in range && range.suffix !== undefined) {
    return { start: Math.max(0, size - range.suffix), end: size - 1 };
  }
  const start = "offset" in range && range.offset !== undefined ? range.offset : 0;
  const end =
    "length" in range && range.length !== undefined
      ? Math.min(size - 1, start + range.length - 1)
      : size - 1;
  return { start, end };
}
