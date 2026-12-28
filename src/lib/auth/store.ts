import { env } from "cloudflare:workers";
import { newClipId } from "../clips/id.ts";
import type { DownloadClaim, Member, Provider } from "./types.ts";

/**
 * The bits of the auth routes that would otherwise be copied into every one of
 * them: reaching the bindings, minting and reading members, and the one
 * atomic write that a download claim actually is.
 */

export interface AuthEnv {
  db: D1Database;
  sessionSecret: string;
  discord: { clientId: string; clientSecret: string; guildId: string } | null;
}

/**
 * Clearly-marked dev fallback. A session signed with this is worthless to
 * forge (nobody outside this checkout knows the string), but it is also the
 * same string in every checkout that has not set a real one, so production
 * must set `SESSION_SECRET` via `wrangler secret put` or every deploy shares
 * a signing key with every other unconfigured one.
 */
const DEV_ONLY_SESSION_SECRET = "dev-only-session-secret-do-not-deploy-with-this";

/**
 * The bindings.
 *
 * Astro 6 dropped `Astro.locals.runtime.env`, so this comes from
 * `cloudflare:workers` instead, same as `src/lib/clips/store.ts`.
 *
 * Only `DB` gates whether this returns null: a checkout with no D1 declared in
 * `wrangler.jsonc` should render the site and simply have sign-in disabled,
 * not fail to boot. Discord being unconfigured is a narrower case, handled by
 * `discord` coming back null, so the dev path can still exercise everything
 * that does not need a real OAuth round trip.
 */
export function authEnv(): AuthEnv | null {
  if (!env?.DB) return null;

  const { DISCORD_CLIENT_ID, DISCORD_CLIENT_SECRET, DISCORD_GUILD_ID } = env;
  const discord =
    DISCORD_CLIENT_ID && DISCORD_CLIENT_SECRET && DISCORD_GUILD_ID
      ? { clientId: DISCORD_CLIENT_ID, clientSecret: DISCORD_CLIENT_SECRET, guildId: DISCORD_GUILD_ID }
      : null;

  return {
    db: env.DB,
    sessionSecret: env.SESSION_SECRET || DEV_ONLY_SESSION_SECRET,
    discord,
  };
}

function toMember(row: {
  id: string;
  provider: string;
  provider_id: string;
  handle: string;
  avatar_url: string;
  created_at: number;
}): Member {
  return {
    id: row.id,
    provider: row.provider as Provider,
    providerId: row.provider_id,
    handle: row.handle,
    avatarUrl: row.avatar_url,
    createdAt: row.created_at,
  };
}

/**
 * Finds or creates the member for a provider account, and always returns the
 * same row for the same (provider, providerId) pair.
 *
 * Signing in a second time has to land on the original member id, or the
 * member's download history resets to empty from their point of view even
 * though the ledger rows are still there under the old id. The upsert and the
 * read-back happen as one statement via `RETURNING`, so there is no window
 * where a second concurrent sign-in could race between an insert and a select
 * and mint a duplicate row.
 */
export async function upsertMember(
  env: AuthEnv,
  input: { provider: Provider; providerId: string; handle: string; avatarUrl?: string },
): Promise<Member> {
  const id = newClipId();
  const row = await env.db
    .prepare(
      `INSERT INTO members (id, provider, provider_id, handle, avatar_url, created_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT (provider, provider_id)
       DO UPDATE SET handle = excluded.handle, avatar_url = excluded.avatar_url
       RETURNING id, provider, provider_id, handle, avatar_url, created_at`,
    )
    .bind(id, input.provider, input.providerId, input.handle, input.avatarUrl ?? "", Date.now())
    .first();

  if (!row) throw new Error("upsertMember: insert did not return a row");
  return toMember(row as never);
}

export async function getMember(env: AuthEnv, id: string): Promise<Member | null> {
  const row = await env.db
    .prepare(
      "SELECT id, provider, provider_id, handle, avatar_url, created_at FROM members WHERE id = ?",
    )
    .bind(id)
    .first();
  return row ? toMember(row as never) : null;
}

/**
 * Spends a member's one download of a clip, atomically.
 *
 * This is a single `INSERT OR IGNORE` against the `(clip_id, member_id)`
 * primary key, and the answer comes from `meta.changes` on that one
 * statement: 1 means this call's insert is the row, 0 means a row was already
 * there. This is the entire reason the ledger is D1 and not KV. A
 * SELECT-then-INSERT would let two rapid clicks (a double tap on the button,
 * or a retried fetch) both pass the SELECT before either INSERT lands, and
 * both would then hand out a download. There must be no read in between the
 * check and the write.
 */
export async function claimDownload(
  env: AuthEnv,
  clipId: string,
  memberId: string,
): Promise<DownloadClaim> {
  const result = await env.db
    .prepare("INSERT OR IGNORE INTO downloads (clip_id, member_id, downloaded_at) VALUES (?, ?, ?)")
    .bind(clipId, memberId, Date.now())
    .run();
  return result.meta.changes > 0 ? "claimed" : "already";
}

export async function hasDownloaded(env: AuthEnv, clipId: string, memberId: string): Promise<boolean> {
  const row = await env.db
    .prepare("SELECT 1 FROM downloads WHERE clip_id = ? AND member_id = ?")
    .bind(clipId, memberId)
    .first();
  return row !== null;
}

/**
 * Which of these clips the member has already taken.
 *
 * The ids go over as one JSON value because D1 allows 100 bound parameters and
 * a collection page renders more clips than that.
 */
export async function downloadedAmong(
  env: AuthEnv,
  clipIds: string[],
  memberId: string,
): Promise<Set<string>> {
  if (clipIds.length === 0) return new Set();
  const { results } = await env.db
    .prepare(
      "SELECT clip_id FROM downloads WHERE member_id = ? AND clip_id IN (SELECT value FROM json_each(?))",
    )
    .bind(memberId, JSON.stringify(clipIds))
    .all<{ clip_id: string }>();
  return new Set(results.map((row) => row.clip_id));
}

/** How many distinct members have taken this clip. For the share page. */
export async function countDownloads(env: AuthEnv, clipId: string): Promise<number> {
  const row = await env.db
    .prepare("SELECT COUNT(*) AS n FROM downloads WHERE clip_id = ?")
    .bind(clipId)
    .first<{ n: number }>();
  return row?.n ?? 0;
}

/**
 * Deletes ledger rows for a clip, called when a clip is deleted early (before
 * its three days are up). Rows for clips that expire on schedule are left in
 * place on purpose: the id is never reused, so a stale row only ever points at
 * a clip that no longer exists, and `downloads_by_age` is there to sweep those
 * later without needing this call on every expiry.
 */
export async function forgetClip(env: AuthEnv, clipId: string): Promise<void> {
  await env.db.prepare("DELETE FROM downloads WHERE clip_id = ?").bind(clipId).run();
}
