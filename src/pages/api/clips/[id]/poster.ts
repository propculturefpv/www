import type { APIRoute } from "astro";
import { requireSession } from "../../../../lib/auth/viewer";
import { MAX_POSTER_BYTES, TTL_SECONDS, posterKey } from "../../../../lib/clips/config";
import { hashToken, isClipId, safeEqual } from "../../../../lib/clips/id";
import { isJpeg } from "../../../../lib/clips/sniff";
import { clipEnv, fail, json, loadClip, noBackend } from "../../../../lib/clips/store";

export const prerender = false;

/**
 * Stores the still that the share page and every link unfurl use.
 *
 * The frame is grabbed and encoded in the browser, because there is no ffmpeg
 * and no Sharp in a Worker, and Cloudflare Images would be a bill and a
 * dependency for something a canvas does for free. It arrives after the clip
 * itself and is entirely optional: a clip with no poster shows the video
 * element's own first frame, which is fine, just slower to appear.
 */
export const PUT: APIRoute = async ({ request, params }) => {
  const env = clipEnv();
  if (!env) return noBackend();

  const session = await requireSession(request);
  if (!session) return fail(401, "Sign in to upload clips.");

  const id = params.id;
  if (!isClipId(id)) return fail(404, "No such clip.");

  const token = request.headers.get("x-clip-token");
  if (!token) return fail(401, "Missing the owner token for that clip.");

  const found = await loadClip(env, id);
  if (found.state !== "ok") return fail(404, "No such clip.");

  if (!safeEqual(await hashToken(token), found.clip.meta.ownerHash)) {
    return fail(403, "That is not the owner token for this clip.");
  }

  const body = await request.arrayBuffer();
  if (body.byteLength === 0) return fail(400, "Empty poster.");
  if (body.byteLength > MAX_POSTER_BYTES) return fail(413, "Poster too large.");
  if (!isJpeg(new Uint8Array(body.slice(0, 4)))) return fail(415, "Poster must be a JPEG.");

  await env.bucket.put(posterKey(id), body, {
    httpMetadata: {
      contentType: "image/jpeg",
      cacheControl: `public, max-age=${TTL_SECONDS}, immutable`,
    },
    // The poster carries the clip's expiry too, so the lifecycle rule and the
    // route's own expiry check treat the two objects the same way.
    customMetadata: { ex: String(found.clip.meta.expiresAt) },
  });

  return json({ ok: true });
};
