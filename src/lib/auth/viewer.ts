import { authEnv } from "./store.ts";
import { readCookie, verify } from "./session.ts";
import { SESSION_COOKIE, type Session, type Viewer } from "./types.ts";

/**
 * The one place every route asks "who is this."
 *
 * Reading the cookie and checking its signature is cheap enough to do on
 * every request; session.ts encodes everything a session needs into the
 * cookie itself, so there is no session store to hit here. A route that
 * wants to gate on sign-in imports this, not session.ts directly, so the
 * "is auth even configured on this checkout" question lives in one place
 * instead of being re-derived in every handler.
 */

/** Reads the session cookie and tells a route whether someone is signed in. */
export async function readViewer(request: Request): Promise<Viewer> {
  const session = await requireSession(request);
  return session ? { signedIn: true, session } : { signedIn: false };
}

/** Convenience: the Session or null. */
export async function requireSession(request: Request): Promise<Session | null> {
  const env = authEnv();
  // No secret configured means auth is not set up on this checkout, the same
  // "run without a backend" story clips/store.ts tells for a missing R2
  // bucket. Every cookie fails to verify against a secret that does not
  // exist, so treating everyone as signed out here is just the fast path
  // that skips the HMAC call rather than a different behavior.
  if (!env) return null;

  const cookie = readCookie(request, SESSION_COOKIE);
  return verify(env.sessionSecret, cookie);
}

/** true when the request arrived over https, for the Secure cookie flag. */
export function isSecure(request: Request): boolean {
  // Cloudflare terminates TLS at the edge and forwards the original scheme
  // in the Request it hands to the Worker, so this is reliable in production
  // as well as under `npm run dev`, which serves plain http.
  return new URL(request.url).protocol === "https:";
}
