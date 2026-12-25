import { env } from "cloudflare:workers";
import { requireSession } from "../auth/viewer.ts";
import type { Session } from "../auth/types.ts";
import { signInRedirect } from "../tools-gate.mjs";
import { isAdmin, parseAdminIds } from "./gate.mjs";

/**
 * Reaching the bindings for the admin console, and the one question it asks
 * on every request: is this person an admin.
 *
 * Kept apart from `src/lib/invites/store.ts`, which also reads
 * ADMIN_MEMBER_IDS, because `inviteEnv()` returns null without a Discord bot
 * token and a channel id. The console has to work on a deployment with no bot
 * configured, so it cannot be gated behind the invite feature's requirements.
 * Both parse the secret with the same `parseAdminIds`, so the console and the
 * revoke endpoint cannot disagree about who is an admin.
 */

export interface AdminEnv {
  db: D1Database;
  /** Empty means this deployment has no admins. See `isAdmin`. */
  adminMemberIds: string[];
  /** The clip bucket, when one is bound. The console runs without it. */
  bucket: R2Bucket | null;
}

/**
 * The bindings, or null when the console cannot run here.
 *
 * Only `DB` is required: it holds the members, the invites, the profiles and
 * the quarantine log, which is six of the seven panels. The bucket is
 * optional and the clips panel says so rather than the whole page refusing.
 *
 * Note what is deliberately NOT here: a dev fallback. `authEnv()` has one for
 * the session secret, because a checkout with no secret should still render
 * the site signed out. There is no equivalent for an admin allowlist, because
 * the fallback would be a list, and any list anybody could guess is a list
 * that opens this page to them.
 */
export function adminEnv(): AdminEnv | null {
  if (!env?.DB) return null;
  const secrets = env as unknown as { ADMIN_MEMBER_IDS?: string };
  return {
    db: env.DB,
    adminMemberIds: parseAdminIds(secrets.ADMIN_MEMBER_IDS),
    bucket: env.CLIPS ?? null,
  };
}

/**
 * What a request is allowed to do in the console.
 *
 * Three answers rather than two, because the middleware has to tell a stranger
 * apart from a member who is simply not an admin: the first gets sent to sign
 * in, and the second must not be told the page exists.
 */
export type AdminCheck =
  | { state: "admin"; env: AdminEnv; session: Session }
  | { state: "signed-out" }
  | { state: "denied" };

/** The one call every admin page and admin route makes. */
export async function checkAdmin(request: Request): Promise<AdminCheck> {
  const cfg = adminEnv();
  // No database bound is the "runs without a backend" case the clip and auth
  // modules both tell, answered the other way round on purpose: those render a
  // signed-out page, this one does not exist. There is nothing for the console
  // to show without D1 and no safe way to guess who may see it.
  if (!cfg) return { state: "denied" };

  const session = await requireSession(request);
  if (!session) return { state: "signed-out" };

  if (!isAdmin(cfg.adminMemberIds, session.memberId)) return { state: "denied" };

  return { state: "admin", env: cfg, session };
}

/** Convenience for an API route: the admin's session, or null. */
export async function requireAdmin(request: Request): Promise<Session | null> {
  const check = await checkAdmin(request);
  return check.state === "admin" ? check.session : null;
}

/**
 * What to send back to someone the console will not open for.
 *
 * Lives here, not in the middleware, because every admin page calls
 * `checkAdmin` again in its own frontmatter and has to refuse identically. The
 * middleware is the gate; the per-page check is the thing that still holds if
 * somebody changes the gate. Two copies of "redirect or 404" would be two
 * chances for one of them to become a 403 that confirms the page exists.
 */
export function adminRefusal(check: AdminCheck, pathname: string): Response {
  if (check.state === "signed-out") {
    return new Response(null, {
      status: 302,
      headers: { location: signInRedirect(pathname), "cache-control": "no-store" },
    });
  }
  // 404 and not 403, matching the hangar routes and /api/invite-revoke: a
  // member who is not an admin learns nothing, including whether there is
  // anything here to be refused from.
  return new Response("Not found", {
    status: 404,
    headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" },
  });
}
