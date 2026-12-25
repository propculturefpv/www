import type { APIRoute } from "astro";
import { requireSession } from "../../lib/auth/viewer.ts";
import { inviteEnv, revokeInvite } from "../../lib/invites/store.ts";

export const prerender = false;

/**
 * Kills an issued invite link. Admin only.
 *
 * Gated twice: a valid member session, and that member's id being in the
 * ADMIN_MEMBER_IDS allowlist. If the allowlist is unset, revoke fails closed
 * (503) rather than letting any signed-in member burn invites, since there is
 * no other admin concept in this codebase to lean on yet.
 */
export const POST: APIRoute = async ({ request }) => {
  const cfg = inviteEnv();
  if (!cfg) {
    return json(503, { error: "Invites are not configured on this server." });
  }
  if (cfg.adminMemberIds.length === 0) {
    return json(503, { error: "Revoke is not configured (no admin allowlist)." });
  }

  const session = await requireSession(request);
  if (!session) return json(401, { error: "Sign in." });
  if (!cfg.adminMemberIds.includes(session.memberId)) {
    // Deliberately the same 403 whether the member exists or simply is not an
    // admin: this endpoint should not confirm who the admins are.
    return json(403, { error: "Not allowed." });
  }

  let code: unknown;
  try {
    ({ code } = (await request.json()) as { code?: unknown });
  } catch {
    return json(400, { error: "Expected JSON." });
  }
  if (typeof code !== "string" || code.length === 0 || code.length > 32) {
    return json(400, { error: "Missing invite code." });
  }

  try {
    await revokeInvite(cfg, code);
  } catch (err) {
    console.error("invite revoke failed", err);
    return json(502, { error: "Could not revoke that invite." });
  }

  return json(200, { revoked: true });
};

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
    },
  });
}
