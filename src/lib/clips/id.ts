/**
 * Identifiers and the owner token.
 *
 * A clip is unlisted, not private: the only thing standing between a stranger
 * and someone's footage is that the id cannot be guessed. So the id comes from
 * the CSPRNG at 96 bits and never from anything about the file, the uploader or
 * the clock. Do not shorten it and do not make it sequential.
 */

/**
 * Crockford's base32, which drops i, l, o and u. Nobody reads these aloud, but
 * pilots do retype them off a phone screen, and 1/l and 0/o are where that goes
 * wrong.
 */
const ALPHABET = "0123456789abcdefghjkmnpqrstvwxyz";

function encode(bytes: Uint8Array): string {
  let out = "";
  let acc = 0;
  let bits = 0;
  for (const byte of bytes) {
    acc = (acc << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      out += ALPHABET[(acc >>> bits) & 31];
    }
  }
  if (bits > 0) out += ALPHABET[(acc << (5 - bits)) & 31];
  return out;
}

function random(byteLength: number): string {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  return encode(bytes);
}

/** 96 bits, 20 characters. */
export const newClipId = () => random(12);

/** 256 bits. This is the only thing that authorises a delete, so it is longer. */
export const newOwnerToken = () => random(32);

/**
 * Ids arrive in a URL, get concatenated into an R2 key, and are echoed back
 * into HTML. Rather than escape at each of those, refuse anything that is not
 * exactly the shape we mint.
 */
export function isClipId(value: unknown): value is string {
  if (typeof value !== "string" || value.length !== 20) return false;
  for (const ch of value) if (!ALPHABET.includes(ch)) return false;
  return true;
}

export async function hashToken(token: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(token),
  );
  return [...new Uint8Array(digest)]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

/**
 * Constant time compare, because the owner hash is checked on a route anyone
 * can call as often as they like.
 */
export function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
