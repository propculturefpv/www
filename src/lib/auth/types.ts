/**
 * The shape of a member and a session.
 *
 * Everything in `src/lib/auth` and `src/pages/api/auth` builds against this
 * file. It is the contract, so changing a field here means changing the D1
 * schema in `migrations/` and the session codec in `session.ts` together.
 */

/** Identity providers. Discord is the club's front door, so it is the only one. */
export type Provider = "discord" | "dev";

export interface Member {
  /** Ours, not the provider's. 20 characters, same alphabet as a clip id. */
  id: string;
  provider: Provider;
  /** The provider's own id. A Discord snowflake, stored as text. */
  providerId: string;
  /** What to call them on screen. Not unique and not an identifier. */
  handle: string;
  /** Absolute URL, or "" when the provider has no avatar for them. */
  avatarUrl: string;
  createdAt: number;
}

/** What a session cookie carries. Deliberately tiny: it rides on every request. */
export interface Session {
  memberId: string;
  handle: string;
  expiresAt: number;
}

/** A member is signed in, or is not. Routes branch on exactly this. */
export type Viewer = { signedIn: true; session: Session } | { signedIn: false };

export const SESSION_COOKIE = "pc_session";

/** Two weeks. Long enough that a club night does not need a second sign in. */
export const SESSION_TTL_MS = 14 * 24 * 60 * 60 * 1000;

/**
 * Result of trying to spend a member's one download of a clip.
 *
 * "claimed" means this call is the one that took it, and only this call may
 * serve bytes. "already" means the member has spent it. The distinction has to
 * come from the database atomically, never from a read followed by a write.
 */
export type DownloadClaim = "claimed" | "already";
