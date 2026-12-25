import { newClipId } from "../clips/id.ts";
import {
  HISTORY_LIMIT,
  MAX_CRAFT_NAME,
  MAX_CRAFT_PER_MEMBER,
  MAX_DUMP_BYTES,
} from "./config.ts";
import { redactDump } from "./redact.ts";

/**
 * The hangar: a member's craft and the configurations stored against them.
 *
 * Everything in `src/pages/api/hangar/` is a thin wrapper over this file, and
 * two rules live here rather than in the routes, because a route is the thing
 * most likely to be copied and edited by somebody in a hurry:
 *
 *   1. Redaction runs on the way in. `storeConfig` is the only way text gets
 *      into `craft_configs`, and it redacts before the INSERT. There is no
 *      parameter to skip it. See `redact.ts` for what and why.
 *
 *   2. Every statement is scoped to one member, by a `member_id = ?` predicate
 *      on the row being touched. Not by a join to `craft`, which a later
 *      refactor could drop without any test noticing; by a column on the row
 *      itself. `craft_configs.member_id` exists for this and nothing else.
 *
 * This module takes the `D1Database` as an argument and never reaches for a
 * binding of its own, so `scripts/check-hangar-store.mjs` can run the real
 * statements against SQLite with no Workers runtime in sight.
 */

export interface Craft {
  id: string;
  memberId: string;
  /** The member's own name for it. Never parsed from the dump; see redact.ts. */
  name: string;
  /** Display only. Not unique: a fleet routinely holds several craft per board. */
  boardName: string;
  firmware: string;
  createdAt: number;
  updatedAt: number;
}

/** A craft as the account page lists it: no dump text, just how much there is. */
export interface CraftListing extends Craft {
  revisions: number;
  /** When the newest revision was stored, or null for a craft with none. */
  lastCapturedAt: number | null;
}

/** One stored configuration, without its text. */
export interface ConfigSummary {
  id: string;
  craftId: string;
  capturedAt: number;
  bytes: number;
  sha256: string;
  boardName: string;
  firmware: string;
  /** What redaction masked. Shown to the member, never a promise of what was there. */
  redacted: string[];
}

/** One stored configuration with its text, exactly as it was stored. */
export interface StoredConfig extends ConfigSummary {
  dump: string;
}

/**
 * The answer `storeConfig` gives.
 *
 * Refusals carry the status and the wording, so the rule and the message a
 * member reads sit next to each other instead of the rule being here and the
 * sentence being in a route.
 */
export type StoreResult =
  | {
      ok: true;
      craft: Craft;
      config: ConfigSummary;
      /** True when this upload made the craft, rather than adding to one. */
      created: boolean;
      /**
       * False when the dump was byte-identical to the newest one already held.
       * Nothing was inserted; `config` is the revision that was already there.
       */
      changed: boolean;
    }
  | { ok: false; status: number; message: string };

interface CraftRow {
  id: string;
  member_id: string;
  name: string;
  board_name: string;
  firmware: string;
  created_at: number;
  updated_at: number;
}

interface ConfigRow {
  id: string;
  craft_id: string;
  member_id: string;
  captured_at: number;
  bytes: number;
  sha256: string;
  board_name: string;
  firmware: string;
  redacted: string;
  dump?: string;
}

const CRAFT_COLUMNS = "id, member_id, name, board_name, firmware, created_at, updated_at";
const CONFIG_COLUMNS =
  "id, craft_id, member_id, captured_at, bytes, sha256, board_name, firmware, redacted";

const toCraft = (row: CraftRow): Craft => ({
  id: row.id,
  memberId: row.member_id,
  name: row.name,
  boardName: row.board_name ?? "",
  firmware: row.firmware ?? "",
  createdAt: row.created_at,
  updatedAt: row.updated_at,
});

const toSummary = (row: ConfigRow): ConfigSummary => ({
  id: row.id,
  craftId: row.craft_id,
  capturedAt: row.captured_at,
  bytes: row.bytes,
  sha256: row.sha256,
  boardName: row.board_name ?? "",
  firmware: row.firmware ?? "",
  // Stored comma separated. An empty column is an empty list, not [""].
  redacted: row.redacted ? row.redacted.split(",") : [],
});

/** Control characters, stripped out of anything a member typed. Same as meta.ts. */
const CONTROL = new RegExp("[\\u0000-\\u001F\\u007F]", "g");

/**
 * Cleans a craft name.
 *
 * The name is typed by the member, stored, and rendered back on the account
 * page, so control characters come out and the length is capped, the same
 * reflex `cleanTitle` applies to a clip title. Runs of whitespace collapse so
 * that "Halo" and "Halo " cannot become two craft that look identical in a
 * list; the UNIQUE on (member_id, name) is only as good as what reaches it.
 */
export function cleanCraftName(value: unknown): string {
  if (typeof value !== "string") return "";
  return value
    .replace(CONTROL, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, MAX_CRAFT_NAME);
}

/** The `board_name CRAZYBEEF4SX1280` line, or "" on a dump that has none. */
function readBoardName(dump: string): string {
  const match = /^\s*board_name\s+(\S+)/m.exec(dump);
  return match ? match[1].slice(0, 64) : "";
}

/** The `# Betaflight / STM32F411 ... MSP API: 1.48` line, trimmed for display. */
function readFirmware(dump: string): string {
  const match = /^#\s*(Betaflight\s*\/.*)$/m.exec(dump);
  return match ? match[1].trim().slice(0, 160) : "";
}

/**
 * Whether this text is plausibly a Betaflight dump.
 *
 * Deliberately loose. It exists to catch the member who pasted the wrong thing
 * entirely (a log, an empty clipboard, a screenshot's filename), not to
 * validate firmware output. `diff all` is accepted too, because a pilot asked
 * for "your config" hands over whichever the forum told them to run.
 */
function looksLikeDump(dump: string): boolean {
  return /^\s*(set\s+[A-Za-z0-9_]+\s*=|board_name\s+\S|#\s*Betaflight\s*\/)/m.test(dump);
}

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * Every craft this member has, most recently touched first.
 *
 * One statement, with the revision count and the newest capture time joined in,
 * rather than a query per craft. The dump text is never selected here: a member
 * with 32 craft would otherwise pull a megabyte of ASCII to render a list of
 * names.
 */
export async function listCraft(db: D1Database, memberId: string): Promise<CraftListing[]> {
  const result = await db
    .prepare(
      `SELECT c.id            AS id,
              c.member_id     AS member_id,
              c.name          AS name,
              c.board_name    AS board_name,
              c.firmware      AS firmware,
              c.created_at    AS created_at,
              c.updated_at    AS updated_at,
              COUNT(k.id)     AS revisions,
              MAX(k.captured_at) AS last_captured_at
         FROM craft c
         LEFT JOIN craft_configs k ON k.craft_id = c.id AND k.member_id = c.member_id
        WHERE c.member_id = ?
        GROUP BY c.id, c.member_id, c.name, c.board_name, c.firmware, c.created_at, c.updated_at
        ORDER BY c.updated_at DESC, c.id DESC`,
    )
    .bind(memberId)
    .all<CraftRow & { revisions: number; last_captured_at: number | null }>();

  return (result.results ?? []).map((row) => ({
    ...toCraft(row),
    revisions: row.revisions,
    lastCapturedAt: row.last_captured_at,
  }));
}

/** One craft, or null when it does not exist OR is not this member's. */
export async function getCraft(
  db: D1Database,
  memberId: string,
  craftId: string,
): Promise<Craft | null> {
  const row = await db
    .prepare(`SELECT ${CRAFT_COLUMNS} FROM craft WHERE id = ? AND member_id = ?`)
    .bind(craftId, memberId)
    .first<CraftRow>();
  return row ? toCraft(row) : null;
}

/**
 * A craft's revisions, newest first, without their text.
 *
 * Scoped by `member_id` on `craft_configs` itself, not by having checked the
 * craft first. Both is better than either: the caller checks the craft to get a
 * 404 right, and this refuses to hand over rows regardless of what the caller
 * did.
 */
export async function listConfigs(
  db: D1Database,
  memberId: string,
  craftId: string,
): Promise<ConfigSummary[]> {
  const result = await db
    .prepare(
      `SELECT ${CONFIG_COLUMNS} FROM craft_configs
        WHERE craft_id = ? AND member_id = ?
        ORDER BY captured_at DESC, id DESC`,
    )
    .bind(craftId, memberId)
    .all<ConfigRow>();
  return (result.results ?? []).map(toSummary);
}

/** One revision with its text, or null when it is not this member's. */
export async function getConfig(
  db: D1Database,
  memberId: string,
  configId: string,
): Promise<StoredConfig | null> {
  const row = await db
    .prepare(
      `SELECT ${CONFIG_COLUMNS}, dump FROM craft_configs WHERE id = ? AND member_id = ?`,
    )
    .bind(configId, memberId)
    .first<ConfigRow>();
  return row ? { ...toSummary(row), dump: row.dump ?? "" } : null;
}

/** The newest revision of a craft, with its text. This is what "get it back" means. */
export async function getLatestConfig(
  db: D1Database,
  memberId: string,
  craftId: string,
): Promise<StoredConfig | null> {
  const row = await db
    .prepare(
      `SELECT ${CONFIG_COLUMNS}, dump FROM craft_configs
        WHERE craft_id = ? AND member_id = ?
        ORDER BY captured_at DESC, id DESC
        LIMIT 1`,
    )
    .bind(craftId, memberId)
    .first<ConfigRow>();
  return row ? { ...toSummary(row), dump: row.dump ?? "" } : null;
}

/**
 * Stores a configuration against a craft, making the craft if it is new.
 *
 * The craft is found by the member's own name for it, which is why the name is
 * a parameter and not read out of the dump: the dump's `craft_name` has been
 * redacted to REDACTED by the time anything is written, and `board_name` is not
 * unique enough to name a craft by (three pairs of craft in a normal fleet
 * share a board type).
 */
export async function storeConfig(
  db: D1Database,
  memberId: string,
  input: { name: unknown; dump: unknown },
): Promise<StoreResult> {
  const name = cleanCraftName(input.name);
  if (!name) {
    return {
      ok: false,
      status: 400,
      message: "Give the craft a name, so you can tell it apart from the rest of your fleet.",
    };
  }

  if (typeof input.dump !== "string" || input.dump.trim() === "") {
    return { ok: false, status: 400, message: "Paste the output of `dump all` from the CLI." };
  }

  // Measured in bytes, not characters, because bytes are what is stored.
  const bytes = new TextEncoder().encode(input.dump).length;
  if (bytes > MAX_DUMP_BYTES) {
    return {
      ok: false,
      status: 413,
      message: `That is larger than ${Math.round(MAX_DUMP_BYTES / 1024)} KB. A whole \`dump all\` is around 40 KB, so this is probably not one.`,
    };
  }

  if (!looksLikeDump(input.dump)) {
    return {
      ok: false,
      status: 400,
      message:
        "That does not look like a Betaflight dump. Connect the craft, run `dump all` in the CLI tab, and paste all of it.",
    };
  }

  // THE REDACTION. Before the hash, before the insert, before anything is
  // written down. Everything below this line works on `text`, and the original
  // string is not stored anywhere, not even in a log.
  const { text, removed } = redactDump(input.dump);

  const boardName = readBoardName(text);
  const firmware = readFirmware(text);
  const now = Date.now();

  // The cap is checked before the upsert, and only bites a name that is not
  // already there: a member at the limit must still be able to update the craft
  // they have. Two uploads racing could both pass this and leave the member one
  // over, which is not worth a lock; the cap is here to stop the table becoming
  // a backup drive, not to be exact.
  const existing = await db
    .prepare("SELECT id FROM craft WHERE member_id = ? AND name = ?")
    .bind(memberId, name)
    .first<{ id: string }>();

  if (!existing) {
    const count = await db
      .prepare("SELECT COUNT(*) AS n FROM craft WHERE member_id = ?")
      .bind(memberId)
      .first<{ n: number }>();
    if ((count?.n ?? 0) >= MAX_CRAFT_PER_MEMBER) {
      return {
        ok: false,
        status: 409,
        message: `That is more than ${MAX_CRAFT_PER_MEMBER} craft. Delete one you no longer fly before adding another.`,
      };
    }
  }

  // Upsert and read back in one statement, the same shape `upsertMember` uses
  // and for the same reason: a second tab uploading at the same moment must
  // land on the same craft row rather than racing a select against an insert
  // and minting a second "Halo" that the UNIQUE would then refuse anyway.
  const craftRow = await db
    .prepare(
      `INSERT INTO craft (id, member_id, name, board_name, firmware, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (member_id, name)
       DO UPDATE SET board_name = excluded.board_name,
                     firmware   = excluded.firmware,
                     updated_at = excluded.updated_at
       RETURNING ${CRAFT_COLUMNS}`,
    )
    .bind(newClipId(), memberId, name, boardName, firmware, now, now)
    .first<CraftRow>();

  if (!craftRow) throw new Error("storeConfig: craft upsert did not return a row");
  const craft = toCraft(craftRow);

  const sha256 = await sha256Hex(text);

  // An unchanged dump does not become a revision. Without this, a member who
  // uploads after every flight night pushes ten identical copies through the
  // HISTORY_LIMIT window in a fortnight and evicts the one genuinely different
  // configuration they were keeping, which is the only thing the history is
  // for. `updated_at` on the craft has already moved, so the page still shows
  // that it was checked today.
  const newest = await db
    .prepare(
      `SELECT ${CONFIG_COLUMNS} FROM craft_configs
        WHERE craft_id = ? AND member_id = ?
        ORDER BY captured_at DESC, id DESC
        LIMIT 1`,
    )
    .bind(craft.id, memberId)
    .first<ConfigRow>();

  if (newest && newest.sha256 === sha256) {
    return {
      ok: true,
      craft,
      config: toSummary(newest),
      created: !existing,
      changed: false,
    };
  }

  const configId = newClipId();

  // Strictly after the newest revision, even when two uploads land in the same
  // millisecond. Everything that reads this table orders by `captured_at`, and
  // the tiebreak is a random id, so two revisions sharing a timestamp would
  // come back in an arbitrary order: the prune could drop the newer one and
  // "yesterday's config" could be tomorrow's. A clock that only ever moves
  // forward per craft costs one comparison and removes the whole class of it.
  const capturedAt = newest ? Math.max(now, newest.captured_at + 1) : now;

  // The insert and the prune go together, in one batch, which D1 runs inside a
  // single implicit transaction. Sending them separately would leave a window
  // where a crash between the two keeps HISTORY_LIMIT + 1 revisions; harmless,
  // but there is no reason to accept it when the batch is free.
  await db.batch([
    db
      .prepare(
        `INSERT INTO craft_configs
           (id, craft_id, member_id, dump, sha256, bytes, redacted, board_name, firmware, captured_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        configId,
        craft.id,
        memberId,
        text,
        sha256,
        new TextEncoder().encode(text).length,
        removed.join(","),
        boardName,
        firmware,
        capturedAt,
      ),
    // Oldest first out. The subquery names the keepers rather than the losers
    // so the window is defined by HISTORY_LIMIT alone and never by arithmetic
    // on a count that could be stale.
    db
      .prepare(
        `DELETE FROM craft_configs
          WHERE craft_id = ? AND member_id = ?
            AND id NOT IN (
              SELECT id FROM craft_configs
               WHERE craft_id = ? AND member_id = ?
               ORDER BY captured_at DESC, id DESC
               LIMIT ?
            )`,
      )
      .bind(craft.id, memberId, craft.id, memberId, HISTORY_LIMIT),
  ]);

  const stored = await getConfig(db, memberId, configId);
  if (!stored) throw new Error("storeConfig: stored configuration could not be read back");

  const { dump: _dump, ...summary } = stored;
  return { ok: true, craft, config: summary, created: !existing, changed: true };
}

/**
 * Deletes a craft and every configuration stored against it.
 *
 * Returns false when there was nothing of this member's under that id, which
 * covers both "no such craft" and "somebody else's craft" without the caller
 * being able to tell them apart. Both deletes carry the member predicate, so a
 * request for another member's craft removes nothing at all rather than
 * removing the configurations and failing on the craft row.
 */
export async function deleteCraft(
  db: D1Database,
  memberId: string,
  craftId: string,
): Promise<boolean> {
  const [, craftResult] = await db.batch([
    db
      .prepare("DELETE FROM craft_configs WHERE craft_id = ? AND member_id = ?")
      .bind(craftId, memberId),
    db.prepare("DELETE FROM craft WHERE id = ? AND member_id = ?").bind(craftId, memberId),
  ]);
  return craftResult.meta.changes > 0;
}

/**
 * Deletes one revision, leaving the craft and its other revisions alone.
 *
 * Returns false for a revision that is not this member's, same as above.
 */
export async function deleteConfig(
  db: D1Database,
  memberId: string,
  configId: string,
): Promise<boolean> {
  const result = await db
    .prepare("DELETE FROM craft_configs WHERE id = ? AND member_id = ?")
    .bind(configId, memberId)
    .run();
  return result.meta.changes > 0;
}
