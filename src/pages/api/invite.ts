import type { APIRoute } from "astro";
import { inviteEnv, mintInvite } from "../../lib/invites/store.ts";

export const prerender = false;

/**
 * Hands the join button a fresh, single-use, short-lived Discord invite.
 *
 * Public on purpose: the point is that a prospective member never sees a
 * durable link, not that this endpoint is secret. Abuse is bounded by the rate
 * limit in the store, which counts a hashed address and keeps nothing that
 * identifies the caller. What actually keeps a banned user out is the gateway
 * bot's account-age gate and ban tooling, not this route; this route only
 * removes the standing reusable link that made evasion trivial.
 */
export const POST: APIRoute = async ({ request }) => {
  const cfg = inviteEnv();
  if (!cfg) {
    return new Response(
      JSON.stringify({ error: "Invites are not configured on this server." }),
      { status: 503, headers: { "content-type": "application/json; charset=utf-8" } },
    );
  }

  let result;
  try {
    result = await mintInvite(cfg, request);
  } catch (err) {
    console.error("invite mint failed", err);
    return new Response(
      JSON.stringify({ error: "Invite service is unavailable right now." }),
      { status: 502, headers: { "content-type": "application/json; charset=utf-8" } },
    );
  }

  // A rate-limited request comes back as a ready-made Response.
  if (result instanceof Response) return result;

  return new Response(
    JSON.stringify({ url: result.url, expiresAt: result.expiresAt }),
    {
      status: 200,
      headers: {
        "content-type": "application/json; charset=utf-8",
        // Each response is a distinct one-shot link; an edge must never serve
        // one twice.
        "cache-control": "no-store",
      },
    },
  );
};
