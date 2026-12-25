import type { APIRoute } from "astro";
import { authEnv, upsertMember } from "../../../../lib/auth/store.ts";
import { cookieHeader, readCookie, sign } from "../../../../lib/auth/session.ts";
import { isSecure } from "../../../../lib/auth/viewer.ts";
import { SESSION_TTL_MS } from "../../../../lib/auth/types.ts";

export const prerender = false;

const STATE_COOKIE = "pc_oauth_state";
const DEFAULT_NEXT = "/tools/drop/";

function redirect(location: string, extraSetCookie: string): Response {
  const headers = new Headers({ Location: location });
  headers.append("Set-Cookie", extraSetCookie);
  return new Response(null, { status: 302, headers });
}

/** Splits the `state.next` cookie value written by `start.ts` back apart. */
function parseStateCookie(raw: string | null): { state: string; next: string } | null {
  if (!raw) return null;
  const dot = raw.indexOf(".");
  if (dot === -1) return null;
  return { state: raw.slice(0, dot), next: raw.slice(dot + 1) };
}

export const GET: APIRoute = async ({ request }) => {
  const env = authEnv();
  const secure = isSecure(request);
  // Every exit path clears the state cookie: it is single-use, and leaving a
  // stale one behind is only ever a source of confusing bugs, never a benefit.
  const clearState = `${STATE_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure ? "; Secure" : ""}`;

  if (!env || !env.discord) return redirect("/account?error=signin-failed", clearState);
  const discord = env.discord;

  const url = new URL(request.url);
  const code = url.searchParams.get("code");
  const stateParam = url.searchParams.get("state");
  const stateCookie = parseStateCookie(readCookie(request, STATE_COOKIE));

  // Compares the state Discord echoed back against the one minted and set as
  // an HttpOnly cookie in start.ts before the redirect. A request that skips
  // that redirect (a forged callback URL hit directly, or a captured
  // authorization code replayed from elsewhere) has no way to know or send
  // the matching cookie, which is what stops it from signing a victim into an
  // attacker-controlled Discord account. See start.ts for the fuller version.
  if (!code || !stateParam || !stateCookie || stateCookie.state !== stateParam) {
    return redirect("/account?error=signin-failed", clearState);
  }

  const next = stateCookie.next || DEFAULT_NEXT;

  try {
    const redirectUri = `${url.origin}/api/auth/discord/callback`;

    const tokenRes = await fetch("https://discord.com/api/oauth2/token", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: discord.clientId,
        client_secret: discord.clientSecret,
        grant_type: "authorization_code",
        code,
        redirect_uri: redirectUri,
      }),
    });
    if (!tokenRes.ok) throw new Error(`token exchange failed: ${tokenRes.status}`);
    const token = (await tokenRes.json()) as { access_token: string };
    const authHeaders = { authorization: `Bearer ${token.access_token}` };

    const meRes = await fetch("https://discord.com/api/users/@me", { headers: authHeaders });
    if (!meRes.ok) throw new Error(`users/@me failed: ${meRes.status}`);
    const me = (await meRes.json()) as {
      id: string;
      username: string;
      global_name: string | null;
      avatar: string | null;
    };

    const guildsRes = await fetch("https://discord.com/api/users/@me/guilds", { headers: authHeaders });
    if (!guildsRes.ok) throw new Error(`users/@me/guilds failed: ${guildsRes.status}`);
    const guilds = (await guildsRes.json()) as Array<{ id: string }>;

    // This check is the actual point of the feature. Discord OAuth by itself
    // only proves who someone is, not that they belong here; the club's guild
    // is the membership list, so a successful OAuth round trip that does not
    // include our guild id belongs to a stranger, not a member, and must not
    // mint a session no matter how clean the token exchange was.
    const isMember = guilds.some((guild) => guild.id === discord.guildId);
    if (!isMember) return redirect("/account?error=not-a-member", clearState);

    const avatarUrl = me.avatar ? `https://cdn.discordapp.com/avatars/${me.id}/${me.avatar}.png` : "";

    const member = await upsertMember(env, {
      provider: "discord",
      providerId: me.id,
      // global_name is the display name Discord shows in the UI now; older
      // accounts (or ones that never set one) fall back to the handle.
      handle: me.global_name || me.username,
      avatarUrl,
    });

    const cookieValue = await sign(env.sessionSecret, { memberId: member.id, handle: member.handle });
    const headers = new Headers({ Location: next });
    headers.append(
      "Set-Cookie",
      cookieHeader(cookieValue, { maxAge: Math.floor(SESSION_TTL_MS / 1000), secure }),
    );
    headers.append("Set-Cookie", clearState);
    return new Response(null, { status: 302, headers });
  } catch {
    // Anything between here and a minted session (Discord having a bad
    // moment, a malformed response, a network blip) is not something a member
    // can act on, so they land on a normal page instead of a stack trace.
    return redirect("/account?error=signin-failed", clearState);
  }
};
