import { SESSION_TTL_MS, type Session } from "./types.ts";

/**
 * Session cookies: minting, reading, and the signature that makes them mean
 * anything.
 *
 * A session is a signed value handed to the browser, not a row in a table.
 * There is no session store to read on every request and nothing to clean up,
 * which for a club site is the right trade. The cost is that a session cannot
 * be revoked before it expires; rotating `SESSION_SECRET` invalidates all of
 * them at once, which is the escape hatch if that is ever needed.
 *
 * The format is `v1.<payload>.<signature>`, both base64url. The payload is
 * readable by anyone holding the cookie, which is fine: it is their own member
 * id and handle. What they cannot do is change it, because the signature covers
 * the exact payload bytes and the secret never leaves the Worker.
 */

const PREFIX = "v1";

const encoder = new TextEncoder();

function base64url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function unbase64url(value: string): Uint8Array | null {
  try {
    const padded = value.replace(/-/g, "+").replace(/_/g, "/");
    const binary = atob(padded + "=".repeat((4 - (padded.length % 4)) % 4));
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
  } catch {
    return null;
  }
}

async function key(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"],
  );
}

/** Mints a cookie value for a member. */
export async function sign(
  secret: string,
  session: Omit<Session, "expiresAt"> & { expiresAt?: number },
): Promise<string> {
  const payload: Session = {
    memberId: session.memberId,
    handle: session.handle,
    expiresAt: session.expiresAt ?? Date.now() + SESSION_TTL_MS,
  };
  const body = base64url(encoder.encode(JSON.stringify(payload)));
  const mac = await crypto.subtle.sign("HMAC", await key(secret), encoder.encode(body));
  return `${PREFIX}.${body}.${base64url(new Uint8Array(mac))}`;
}

/**
 * Reads a cookie value back, or null if it is not one of ours.
 *
 * Null covers every failure the same way on purpose: wrong shape, bad
 * signature, expired, unparseable. A caller that could tell "expired" from
 * "forged" would be tempted to treat one of them as recoverable, and neither
 * is. Verification happens through `crypto.subtle.verify`, which compares in
 * constant time.
 */
export async function verify(secret: string, cookie: string | null): Promise<Session | null> {
  if (!cookie) return null;
  const parts = cookie.split(".");
  if (parts.length !== 3 || parts[0] !== PREFIX) return null;

  const [, body, mac] = parts;
  const signature = unbase64url(mac);
  if (!signature) return null;

  const ok = await crypto.subtle.verify(
    "HMAC",
    await key(secret),
    signature,
    encoder.encode(body),
  );
  if (!ok) return null;

  const raw = unbase64url(body);
  if (!raw) return null;

  try {
    const session = JSON.parse(new TextDecoder().decode(raw)) as Session;
    if (typeof session.memberId !== "string" || !session.memberId) return null;
    if (typeof session.handle !== "string") return null;
    if (!Number.isFinite(session.expiresAt) || Date.now() >= session.expiresAt) return null;
    return session;
  } catch {
    return null;
  }
}

/** Pulls one cookie out of a request's Cookie header. */
export function readCookie(request: Request, name: string): string | null {
  const header = request.headers.get("cookie");
  if (!header) return null;
  for (const part of header.split(";")) {
    const eq = part.indexOf("=");
    if (eq === -1) continue;
    if (part.slice(0, eq).trim() === name) return decodeURIComponent(part.slice(eq + 1).trim());
  }
  return null;
}

/**
 * Builds the Set-Cookie header.
 *
 * `SameSite=Lax` rather than Strict, because the Discord callback arrives as a
 * top level navigation from another site and a Strict cookie would not be sent
 * on it, leaving the member signed in but looking signed out. `Secure` is
 * dropped on plain http so that a local dev server can still hold a session.
 */
export function cookieHeader(
  value: string,
  { maxAge, secure }: { maxAge: number; secure: boolean },
): string {
  const bits = [
    `pc_session=${encodeURIComponent(value)}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    `Max-Age=${maxAge}`,
  ];
  if (secure) bits.push("Secure");
  return bits.join("; ");
}

export const clearCookie = (secure: boolean) => cookieHeader("", { maxAge: 0, secure });
