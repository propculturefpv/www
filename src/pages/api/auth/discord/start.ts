import type { APIRoute } from "astro";
import { authEnv } from "../../../../lib/auth/store.ts";
import { isSecure } from "../../../../lib/auth/viewer.ts";

export const prerender = false;

/** Named separately from `pc_session` so a half-finished sign-in can never be mistaken for one. */
const STATE_COOKIE = "pc_oauth_state";

/** Ten minutes: long enough for someone to actually pick an account on Discord, short enough that a stale cookie is not worth guarding against. */
const STATE_TTL_SECONDS = 10 * 60;

const DEFAULT_NEXT = "/tools/drop/";

/**
 * Sends a member to Discord to sign in.
 *
 * The `state` value is the CSRF defence for the callback: it is minted here,
 * handed to Discord, and also set as an HttpOnly cookie, so the callback can
 * refuse any request that does not present the same value back. Without this
 * an attacker could start their own OAuth flow, capture the `code` Discord
 * sends them, and hand that URL to a victim; the victim's browser would
 * complete the exchange and the victim would end up signed in as the
 * attacker's Discord account (a session fixation).
 *
 * `next` rides along in the same cookie rather than in a second one or in the
 * OAuth `state` param itself, since Discord treats `state` as opaque but there
 * is no guarantee some proxy or log along the way does too, and packing two
 * cookies to keep in sync is one more place for the two to drift apart.
 */
export const GET: APIRoute = async ({ request }) => {
  const env = authEnv();
  if (!env || !env.discord) {
    return new Response(
      JSON.stringify({
        error:
          "Discord sign-in is not configured on this server. Set the DISCORD_CLIENT_ID, DISCORD_CLIENT_SECRET and DISCORD_GUILD_ID secrets.",
      }),
      {
        status: 503,
        headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
      },
    );
  }

  const url = new URL(request.url);

  // Only a same-site, single-leading-slash path is accepted. `//evil.com` is
  // a protocol-relative URL that a browser follows off this domain just as
  // happily as an absolute one, so it is rejected right alongside anything
  // that does not start with exactly one "/". This is the entire defence
  // against turning sign-in into an open redirect.
  const requested = url.searchParams.get("next");
  const next = requested && requested.startsWith("/") && !requested.startsWith("//") ? requested : DEFAULT_NEXT;

  const state = crypto.randomUUID();
  const redirectUri = `${url.origin}/api/auth/discord/callback`;

  const authorize = new URL("https://discord.com/api/oauth2/authorize");
  authorize.searchParams.set("client_id", env.discord.clientId);
  authorize.searchParams.set("redirect_uri", redirectUri);
  authorize.searchParams.set("response_type", "code");
  // "guilds" is what lets the callback list the member's servers to check
  // guild membership; "identify" is what gets an id, username and avatar.
  authorize.searchParams.set("scope", "identify guilds");
  authorize.searchParams.set("state", state);

  const headers = new Headers({ Location: authorize.toString() });
  // The uuid `state` can never contain a ".", so splitting the cookie value
  // on the first one unambiguously separates it from `next` on the way back.
  const cookieValue = `${state}.${next}`;
  headers.append(
    "Set-Cookie",
    `${STATE_COOKIE}=${encodeURIComponent(cookieValue)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${STATE_TTL_SECONDS}${isSecure(request) ? "; Secure" : ""}`,
  );

  return new Response(null, { status: 302, headers });
};
