import { env } from "cloudflare:workers";
import { parseAdminIds } from "../admin/gate.mjs";

/**
 * Server-minted Discord invites.
 *
 * The problem this solves: a permanent, reusable invite link is a standing door
 * for ban evasion. Anyone who ever saw it, or made an alt, can walk back in.
 * Deleting it breaks the site's join button for everyone. So instead the button
 * asks this module for a fresh link each time, and every link it hands out is
 * single-use and expires in minutes. An alt that gets one link cannot reuse it,
 * and there is no durable link to leak.
 *
 * What this module deliberately does NOT do: it never records who asked. The
 * only thing standing between the mint endpoint and an abuse flood is a rate
 * limit, and that rate limit is keyed on a HASH of the address, never the
 * address itself. No table or log in this feature can be walked back to a
 * person. Discord does not
 * expose network information to servers regardless; moderation
 * lives in a separate bot that is not in this repository.
 */

const DISCORD_API = "https://discord.com/api/v10";

/** 15 minutes. Long enough to click through, short enough to be worthless later. */
export const INVITE_MAX_AGE_SECONDS = 15 * 60;
/** One join per link. The whole point. */
export const INVITE_MAX_USES = 1;

/** Mint attempts allowed per hashed address per window, before a 429. */
const RATE_LIMIT = 3;
const RATE_WINDOW_SECONDS = 60;
/** Two windows, so a key outlives its own window and then expires itself. */
const RATE_TTL = { expirationTtl: RATE_WINDOW_SECONDS * 2 };

export interface InviteEnv {
  db: D1Database;
  kv: KVNamespace;
  botToken: string;
  channelId: string;
  /**
   * Member ids allowed to revoke. Empty means revoke is off.
   *
   * Parsed by `parseAdminIds`, the same function the admin console uses, so
   * the two cannot drift into disagreeing about who is an admin. They read
   * the same secret but not the same env object: the console has to work on a
   * deployment with no bot token, which `inviteEnv()` refuses to return at
   * all, so it reads ADMIN_MEMBER_IDS for itself.
   */
  adminMemberIds: string[];
}

/**
 * The bindings and secrets this feature needs, or null when it is not
 * configured on this checkout, the same "run without a backend" story the
 * auth and clip modules tell. Minting needs D1 (the audit trail), KV (the rate
 * limit), a bot token and a channel to invite into; any one missing disables
 * the feature rather than failing the request in a confusing way.
 */
export function inviteEnv(): InviteEnv | null {
  const secrets = env as unknown as {
    DISCORD_BOT_TOKEN?: string;
    DISCORD_INVITE_CHANNEL_ID?: string;
    ADMIN_MEMBER_IDS?: string;
  };
  if (!env?.DB || !env?.CLIPS_KV) return null;
  if (!secrets.DISCORD_BOT_TOKEN || !secrets.DISCORD_INVITE_CHANNEL_ID) return null;

  return {
    db: env.DB,
    kv: env.CLIPS_KV,
    botToken: secrets.DISCORD_BOT_TOKEN,
    channelId: secrets.DISCORD_INVITE_CHANNEL_ID,
    adminMemberIds: parseAdminIds(secrets.ADMIN_MEMBER_IDS),
  };
}

/**
 * The rate-limit key for a request: a hash of the address, never the address.
 *
 * This is the only thing in the codebase that counts by address, and it
 * treats one as something you can count without keeping. The clip drop used to
 * do the same for its daily upload ceiling; that ceiling is gone, so the
 * prefix here no longer has anything to collide with in the shared namespace.
 */
async function rateKey(request: Request): Promise<string> {
  const address =
    request.headers.get("cf-connecting-ip") ??
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ??
    "unknown";
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(`propculture-invites:${address}`),
  );
  const hex = [...new Uint8Array(digest)]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
  const window = Math.floor(Date.now() / 1000 / RATE_WINDOW_SECONDS);
  return `inv:${window}:${hex.slice(0, 24)}`;
}

/** True when this request has already used up its mint allowance this window. */
async function overRateLimit(kv: KVNamespace, key: string): Promise<boolean> {
  const count = Number((await kv.get(key)) ?? 0);
  if (count >= RATE_LIMIT) return true;
  await kv.put(key, String(count + 1), RATE_TTL);
  return false;
}

export interface MintResult {
  url: string;
  code: string;
  expiresAt: number;
}

/**
 * Mints one single-use, short-lived invite and records it.
 *
 * Returns the join URL on success, a Response to send straight back on a rate
 * limit, or throws if Discord refuses (the route turns that into a 502). The
 * audit row is written only after Discord confirms the code, so a failed mint
 * never leaves a phantom invite in the table.
 */
export async function mintInvite(
  cfg: InviteEnv,
  request: Request,
): Promise<MintResult | Response> {
  const key = await rateKey(request);
  if (await overRateLimit(cfg.kv, key)) {
    return new Response("Too many invite requests. Wait a minute and try again.", {
      status: 429,
    });
  }

  const res = await fetch(`${DISCORD_API}/channels/${cfg.channelId}/invites`, {
    method: "POST",
    headers: {
      Authorization: `Bot ${cfg.botToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      max_age: INVITE_MAX_AGE_SECONDS,
      max_uses: INVITE_MAX_USES,
      unique: true,
    }),
  });
  if (!res.ok) {
    throw new Error(`Discord invite mint failed: ${res.status} ${await res.text()}`);
  }

  const { code } = (await res.json()) as { code: string };
  const now = Date.now();
  const expiresAt = now + INVITE_MAX_AGE_SECONDS * 1000;

  await cfg.db
    .prepare(
      `INSERT INTO issued_invites (code, created_at, expires_at, max_uses, gate_passed)
       VALUES (?, ?, ?, ?, ?)`,
    )
    .bind(code, now, expiresAt, INVITE_MAX_USES, "ratelimit")
    .run();

  return { url: `https://discord.gg/${code}`, code, expiresAt };
}

/**
 * Revokes an issued invite: deletes it at Discord so the link stops working,
 * and marks the audit row. Idempotent; a code Discord already expired returns
 * 404 there, which we treat as already-gone rather than an error.
 */
export async function revokeInvite(cfg: InviteEnv, code: string): Promise<void> {
  const res = await fetch(`${DISCORD_API}/invites/${encodeURIComponent(code)}`, {
    method: "DELETE",
    headers: { Authorization: `Bot ${cfg.botToken}` },
  });
  if (!res.ok && res.status !== 404) {
    throw new Error(`Discord invite revoke failed: ${res.status} ${await res.text()}`);
  }
  await cfg.db
    .prepare(`UPDATE issued_invites SET revoked = 1 WHERE code = ?`)
    .bind(code)
    .run();
}
