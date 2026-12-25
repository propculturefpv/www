import type { APIRoute } from "astro";
import { requireSession } from "../../../../lib/auth/viewer";
import { MAX_PARTS, PART_SIZE, videoKey } from "../../../../lib/clips/config";
import { isClipId } from "../../../../lib/clips/id";
import { clipEnv, fail, json, noBackend } from "../../../../lib/clips/store";
import { sniffContainer } from "../../../../lib/clips/sniff";

export const prerender = false;

/**
 * Takes one part of an upload.
 *
 * Two things bound what can be pushed through here, and between them they are
 * the only limit on a clip's size: a part over `PART_SIZE` is refused, and a
 * part numbered above `MAX_PARTS` is refused. The size declared at create is
 * never checked against reality, so do not remove either of these on the
 * grounds that create already handled it.
 *
 * The body is buffered whole rather than streamed into R2. That is on purpose.
 * Part one has to be sniffed before it is committed, `uploadPart` wants a known
 * length, and at 8 MiB the buffer is a rounding error against the isolate's
 * 128 MB. Streaming here would save nothing and cost the content check.
 */
export const PUT: APIRoute = async ({ request, params }) => {
  const env = clipEnv();
  if (!env) return noBackend();

  const session = await requireSession(request);
  if (!session) return fail(401, "Sign in to upload clips.");

  const id = params.id;
  if (!isClipId(id)) return fail(404, "No such clip.");

  const url = new URL(request.url);
  const uploadId = url.searchParams.get("upload");
  const partNumber = Number(url.searchParams.get("n"));

  if (!uploadId) return fail(400, "Missing upload id.");
  if (!Number.isInteger(partNumber) || partNumber < 1 || partNumber > MAX_PARTS) {
    return fail(400, "Part number out of range.");
  }

  const body = await request.arrayBuffer();
  if (body.byteLength === 0) return fail(400, "Empty part.");
  if (body.byteLength > PART_SIZE) return fail(413, "Part too large.");

  if (partNumber === 1) {
    const head = new Uint8Array(body.slice(0, 64));
    // Checked again here because create only ever saw the 16 bytes the client
    // chose to show it. A client that lies in both places only manages to
    // mislabel its own clip's content type, which breaks nothing but its own
    // playback, so this is about keeping non-video out, not about consistency.
    if (!sniffContainer(head)) {
      const upload = env.bucket.resumeMultipartUpload(videoKey(id), uploadId);
      await upload.abort().catch(() => {});
      return fail(415, "That is not a video file.");
    }
  }

  const upload = env.bucket.resumeMultipartUpload(videoKey(id), uploadId);
  let part;
  try {
    part = await upload.uploadPart(partNumber, body);
  } catch {
    // A bad upload id, an aborted upload, or an expired one all land here and
    // are all the same thing from the client's side: start over.
    return fail(409, "That upload is no longer open. Start again.");
  }

  return json({ partNumber: part.partNumber, etag: part.etag });
};
