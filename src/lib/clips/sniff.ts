import type { AcceptedType } from "./config.ts";

/**
 * Works out what a file actually is from its first bytes.
 *
 * The browser's `File.type` is a guess made from the extension, and on the
 * upload path it is attacker controlled anyway, so it decides nothing. This
 * does. It runs on the first part, before that part is committed, which is why
 * `part.ts` buffers part one instead of streaming it straight through.
 *
 * The point is not to catch a malicious video. It is to stop the bucket from
 * quietly becoming free hosting for zip files, because a three day expiry is
 * plenty long enough to be useful for that.
 */

/**
 * ISO base media brands that are not video, listed rather than allowlisting the
 * ones that are.
 *
 * An allowlist would turn away the next goggle firmware that stamps its own
 * brand, which is a likelier event than an attacker forging a ftyp box. A
 * denylist only has to cover the formats that share this container and are not
 * video, and the ones that matter are HEIF stills and bare AAC: a phone hands
 * you `.heic` all day, and without this the bucket becomes photo hosting.
 */
const NOT_VIDEO_BRANDS = new Set([
  "heic", "heix", "heim", "heis", "hevm", "hevs", // HEIF stills
  "mif1", "msf1", "miaf", // HEIF generic
  "avif", "avis", // AVIF stills
  "M4A ", "M4B ", "M4P ", // audio only
]);

function ascii(bytes: Uint8Array, start: number, length: number): string {
  let out = "";
  for (let i = start; i < start + length; i++) out += String.fromCharCode(bytes[i]);
  return out;
}

/**
 * Returns the content type the bytes say it is, or null if they say nothing we
 * accept. `head` needs to be at least 16 bytes; anything shorter is a no.
 */
export function sniffContainer(head: Uint8Array): AcceptedType | null {
  if (head.length < 16) return null;

  // Matroska and WebM share an EBML header. They are told apart by the DocType
  // further in, which sits at a variable offset, so scan the first block for it
  // rather than trying to parse EBML properly for one string.
  if (head[0] === 0x1a && head[1] === 0x45 && head[2] === 0xdf && head[3] === 0xa3) {
    const window = ascii(head, 0, Math.min(head.length, 256));
    if (window.includes("webm")) return "video/webm";
    // A .mkv that is VP9 or AV1 plays fine, and browsers accept it under the
    // webm type. One that is HEVC does not, but that is caught on the share
    // page by the video element, not here.
    if (window.includes("matroska")) return "video/webm";
    return null;
  }

  // ISO base media: a `ftyp` box, whose size is the first four bytes and whose
  // major brand follows the type.
  //
  // Everything that gets past the denylist comes back as video/mp4, QuickTime's
  // `qt  ` brand included. Handing a .mov back as video/quicktime is the
  // obvious thing to do and it is wrong: `canPlayType("video/quicktime")`
  // returns the empty string in Chrome, so that label is a claim Chrome says it
  // cannot honour, while the same bytes under video/mp4 play. Safari sniffs the
  // container either way.
  if (ascii(head, 4, 4) === "ftyp") {
    if (NOT_VIDEO_BRANDS.has(ascii(head, 8, 4))) return null;
    return "video/mp4";
  }

  return null;
}

/** JPEG only, and only because the poster comes from our own canvas encode. */
export function isJpeg(head: Uint8Array): boolean {
  return head.length >= 3 && head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff;
}
