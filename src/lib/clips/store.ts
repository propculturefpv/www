import { env, waitUntil } from "cloudflare:workers";
import { posterKey, videoKey } from "./config.ts";
import { decodeMeta, isExpired, type ClipMeta } from "./meta.ts";

/**
 * The bits of the clip routes that would otherwise be copied into every one of
 * them: reaching the bindings, reading a clip, and the shape of an error.
 */

export interface ClipEnv {
  bucket: R2Bucket;
}

/**
 * The bindings.
 *
 * Astro 6 dropped `Astro.locals.runtime.env`, so this comes from
 * `cloudflare:workers` instead. That module resolves inside the Workers
 * runtime, which is what serves the site in dev as well as in production, so
 * there is no node-only path to worry about here.
 *
 * It can still legitimately come back null: a checkout with no bucket declared
 * in `wrangler.jsonc` should render the site and refuse uploads, not fail to
 * boot. Every caller has to handle that rather than assume.
 */
export function clipEnv(): ClipEnv | null {
  if (!env?.CLIPS) return null;
  return { bucket: env.CLIPS };
}

export const json = (body: unknown, status = 200, headers?: HeadersInit) =>
  new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      // None of these are cacheable, and a stale 404 for a clip that has since
      // finished uploading is a confusing thing to have to explain.
      "cache-control": "no-store",
      ...Object.fromEntries(new Headers(headers ?? {})),
    },
  });

export const fail = (status: number, message: string) => json({ error: message }, status);

/** Every route wants the same "there is no backend here" message. */
export const noBackend = () =>
  fail(
    503,
    "Clip storage is not configured on this server. Run it with `npm run preview`, which starts the Workers runtime with the bucket bound.",
  );

export interface LoadedClip {
  meta: ClipMeta;
  size: number;
  uploaded: Date;
}

export type ClipLookup =
  | { state: "ok"; clip: LoadedClip }
  | { state: "missing" }
  | { state: "expired" };

/**
 * Reads a clip's record without its bytes.
 *
 * This is where the three days is actually enforced. The bucket has a lifecycle
 * rule too, but R2 applies those on its own schedule and can leave an object
 * sitting for a good while past its date, so a clip that has aged out is
 * refused here first and the object is deleted behind the response. The
 * lifecycle rule is the backstop for clips nobody ever asks for again, which is
 * most of them.
 */
export async function loadClip(clips: ClipEnv, id: string): Promise<ClipLookup> {
  const object = await clips.bucket.head(videoKey(id));
  if (!object) return { state: "missing" };

  const meta = decodeMeta(object.customMetadata);
  if (!meta) return { state: "missing" };

  if (isExpired(meta)) {
    // Delete behind the response rather than making the caller wait on it. The
    // answer is the same either way and the caller is usually a video element.
    waitUntil(deleteClip(clips, id));
    return { state: "expired" };
  }

  return {
    state: "ok",
    clip: { meta, size: object.size, uploaded: object.uploaded },
  };
}

export async function deleteClip(clips: ClipEnv, id: string): Promise<void> {
  await clips.bucket.delete([videoKey(id), posterKey(id)]);
}

/** The public view of a clip. Never includes the owner hash. */
export const publicClip = (id: string, clip: LoadedClip) => ({
  id,
  title: clip.meta.title,
  filename: clip.meta.filename,
  contentType: clip.meta.contentType,
  size: clip.size,
  duration: clip.meta.duration,
  width: clip.meta.width,
  height: clip.meta.height,
  createdAt: clip.meta.createdAt,
  expiresAt: clip.meta.expiresAt,
});
