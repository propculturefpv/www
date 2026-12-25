import { MAX_TITLE_LENGTH, TTL_MS } from "./config.ts";
import { humanRemaining as remaining } from "./countdown.js";

/**
 * What we know about a clip, and how it rides along on the R2 object.
 *
 * There is no database. Everything a clip needs lives in that object's custom
 * metadata, which means a clip cannot outlive its bytes and cannot be orphaned
 * by them either: delete the object and the record is gone with it. That is
 * worth more here than query-ability, since nothing ever lists clips.
 *
 * The cost is the format. Custom metadata goes over the wire as `x-amz-meta-*`
 * headers, so keys are short and lowercase and values are percent encoded
 * ASCII. Total budget is 2 KiB, which the title is the only real threat to.
 */

export interface ClipMeta {
  filename: string;
  contentType: string;
  title: string;
  createdAt: number;
  expiresAt: number;
  ownerHash: string;
  /**
   * The member who uploaded it, when there was one.
   *
   * The owner token predates accounts and lives only in the uploader's browser,
   * which means a pilot cannot touch their own clip from their phone if they
   * uploaded it from a laptop. Recording the member alongside it fixes that:
   * either proof of ownership is enough. Empty for clips uploaded before this
   * existed, which keep working through the token exactly as before.
   */
  memberId: string;
  /** Seconds, as the browser measured it. Zero when it could not. */
  duration: number;
  width: number;
  height: number;
}

export interface ClipMetaInput {
  filename: string;
  contentType: string;
  title?: string;
  ownerHash: string;
  memberId?: string;
  duration?: number;
  width?: number;
  height?: number;
  now?: number;
}

/**
 * Control characters, written through the constructor so the class stays
 * readable ASCII in this file rather than a run of invisible bytes.
 *
 * A filename carrying one of these ends up in a Content-Disposition header, and
 * a bare CR or LF there is a response splitting bug, so this is load bearing.
 */
const CONTROL = new RegExp("[\\u0000-\\u001F\\u007F]", "g");

export function cleanFilename(raw: unknown): string {
  const name = typeof raw === "string" ? raw : "";
  const base = name.split(/[\\/]/).pop() ?? "";
  const stripped = base.replace(CONTROL, "").replace(/["]/g, "").trim();
  return stripped.slice(0, 100) || "clip.mp4";
}

export function cleanTitle(raw: unknown): string {
  const title = typeof raw === "string" ? raw : "";
  return title
    .replace(CONTROL, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, MAX_TITLE_LENGTH);
}

function num(raw: unknown, max: number): number {
  const value = typeof raw === "number" ? raw : Number(raw);
  if (!Number.isFinite(value) || value <= 0) return 0;
  return Math.min(Math.round(value), max);
}

export function buildMeta(input: ClipMetaInput): ClipMeta {
  const createdAt = input.now ?? Date.now();
  return {
    filename: cleanFilename(input.filename),
    contentType: input.contentType,
    title: cleanTitle(input.title),
    createdAt,
    expiresAt: createdAt + TTL_MS,
    ownerHash: input.ownerHash,
    memberId: typeof input.memberId === "string" ? input.memberId : "",
    // Six hours is longer than any DVR pack and short enough that a bogus
    // number cannot render as a nonsense runtime on the share page.
    duration: num(input.duration, 6 * 60 * 60),
    width: num(input.width, 8192),
    height: num(input.height, 8192),
  };
}

/** ClipMeta to the flat ASCII record R2 stores. */
export function encodeMeta(meta: ClipMeta): Record<string, string> {
  const record: Record<string, string> = {
    n: encodeURIComponent(meta.filename),
    ct: meta.contentType,
    cr: String(meta.createdAt),
    ex: String(meta.expiresAt),
    oh: meta.ownerHash,
  };
  if (meta.memberId) record.mb = meta.memberId;
  if (meta.title) record.t = encodeURIComponent(meta.title);
  if (meta.duration) record.du = String(meta.duration);
  if (meta.width) record.w = String(meta.width);
  if (meta.height) record.h = String(meta.height);
  return record;
}

/**
 * The record back to a ClipMeta, or null if it is not one of ours.
 *
 * Anything reaching this has already been through R2, so it is not hostile, but
 * it can be from an older shape of this file. Missing required fields mean we
 * cannot reason about ownership or expiry, and a clip we cannot expire is worse
 * than a clip we refuse to serve.
 */
export function decodeMeta(
  record: Record<string, string> | undefined,
): ClipMeta | null {
  if (!record) return null;
  const createdAt = Number(record.cr);
  const expiresAt = Number(record.ex);
  if (!Number.isFinite(createdAt) || !Number.isFinite(expiresAt)) return null;
  if (!record.oh || !record.ct) return null;
  return {
    filename: safeDecode(record.n) || "clip.mp4",
    contentType: record.ct,
    title: safeDecode(record.t),
    createdAt,
    expiresAt,
    ownerHash: record.oh,
    memberId: record.mb || "",
    duration: Number(record.du) || 0,
    width: Number(record.w) || 0,
    height: Number(record.h) || 0,
  };
}

function safeDecode(value: string | undefined): string {
  if (!value) return "";
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

export const isExpired = (meta: ClipMeta, now = Date.now()) =>
  now >= meta.expiresAt;

/** Whole seconds left, floored at zero, for the countdown on the share page. */
export const secondsRemaining = (meta: ClipMeta, now = Date.now()) =>
  Math.max(0, Math.floor((meta.expiresAt - now) / 1000));

/**
 * "3 days", "7 hours", "12 minutes". Deliberately coarse.
 *
 * The wording lives in `countdown.js` because the browser needs the same rule
 * to keep an open page current, and the two copies drifted the first time they
 * were written separately. Do not reimplement it here.
 */
export const humanRemaining = (meta: ClipMeta, now = Date.now()) =>
  remaining(meta.expiresAt, now);
