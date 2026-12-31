import { newClipId } from "../clips/id.ts";
import { cleanLine, cleanUrl } from "../text.ts";
import {
  MAX_SHORT_NOTE,
  MAX_SHORT_SLUG,
  MAX_SHORT_URL,
  MIN_SHORT_SLUG,
  RANDOM_SLUG_LENGTH,
  SHORT_DAYS,
  SHORT_ROOT,
} from "./config.ts";

/**
 * What a short link may be. No database and nothing from `cloudflare:workers`,
 * so `scripts/check-short.mjs` runs the real rules.
 *
 * `cleanShort` is the only constructor for a `ShortInput`, and the store takes
 * nothing else.
 */

const DAY = 24 * 60 * 60 * 1000;

export interface ShortInput {
  /** Empty means make one up. Ignored on an edit: a sent address is fixed. */
  slug: string;
  url: string;
  note: string;
  /** null is no date; undefined is "leave the date it has". */
  expiresAt: number | null | undefined;
}

export type CleanShortResult =
  | { ok: true; short: ShortInput }
  | { ok: false; status: number; message: string };

const refuse = (message: string): CleanShortResult => ({ ok: false, status: 400, message });

export function isShortSlug(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length >= MIN_SHORT_SLUG &&
    value.length <= MAX_SHORT_SLUG &&
    /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value)
  );
}

export const randomSlug = () => newClipId().slice(0, RANDOM_SLUG_LENGTH);

/**
 * When a signed S3 or R2 link stops working, or null for any other address.
 * Both halves are in the query: the moment it was signed and for how long.
 */
export function signedUntil(url: string): number | null {
  let query: URLSearchParams;
  try {
    query = new URL(url).searchParams;
  } catch {
    return null;
  }
  const at = /^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)Z$/.exec(query.get("X-Amz-Date") ?? "");
  const seconds = Number(query.get("X-Amz-Expires"));
  if (!at || !Number.isInteger(seconds) || seconds <= 0) return null;
  const [year, month, day, hour, minute, second] = at.slice(1).map(Number);
  return Date.UTC(year, month - 1, day, hour, minute, second) + seconds * 1000;
}

/** The earlier of the date somebody chose and the one the address carries. */
export function endsAt(short: { url: string; expiresAt: number | null }): number | null {
  const dates = [short.expiresAt, signedUntil(short.url)].filter((d) => d !== null);
  return dates.length ? Math.min(...dates) : null;
}

export function isOver(short: { url: string; expiresAt: number | null }, now: number): boolean {
  const end = endsAt(short);
  return end !== null && now >= end;
}

export function cleanShort(input: unknown, now = Date.now()): CleanShortResult {
  if (!input || typeof input !== "object") return refuse("Send a JSON body with the link in it.");
  const body = input as Record<string, unknown>;

  // Refused rather than tidied up: somebody is about to send this address, so
  // it has to be the one they typed.
  const slug = typeof body.slug === "string" ? body.slug.trim().toLowerCase() : "";
  if (slug && !isShortSlug(slug)) {
    return refuse(
      `A short name is ${MIN_SHORT_SLUG} to ${MAX_SHORT_SLUG} letters and numbers, with single hyphens between them.`,
    );
  }

  const link = cleanUrl(body.url, "address", MAX_SHORT_URL);
  if (!link.ok) return refuse(link.message);
  if (!link.url) return refuse("It has to point somewhere. Paste an address that starts with https://.");

  const target = new URL(link.url);
  if (/(^|\.)propculturefpv\.com$/.test(target.hostname) && target.pathname.startsWith(`${SHORT_ROOT}/`)) {
    return refuse("That is already a short link. Point this one at the real address.");
  }
  const signed = signedUntil(link.url);
  if (signed !== null && signed <= now) {
    return refuse("That signed link has already expired. Make a fresh one and paste that.");
  }

  let expiresAt: number | null | undefined = null;
  if (body.days === "keep") {
    expiresAt = undefined;
  } else if (body.days !== undefined && body.days !== "") {
    const days = Number(body.days);
    if (!SHORT_DAYS.includes(days)) return refuse("Pick how long it should last from the list.");
    expiresAt = now + days * DAY;
  }

  return { ok: true, short: { slug, url: link.url, note: cleanLine(body.note, MAX_SHORT_NOTE), expiresAt } };
}
