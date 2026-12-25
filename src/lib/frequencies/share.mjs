/**
 * The roster as a share link, and the plan as text for Discord.
 *
 * The link is the whole roster in the URL fragment, so nothing is stored on
 * our side and the page stays one that anybody can open. A fragment is
 * never sent to the server, which is also why it is the right place for it.
 *
 * Decoding treats the fragment as hostile: it is text somebody pasted into a
 * chat. Every field is checked against what the page could have produced and
 * anything else is dropped or defaulted, so a bad link opens an empty or
 * partial roster rather than a broken page.
 */

import { systemById } from "./systems.mjs";
import { quadsOf } from "./planner.mjs";

/**
 * Version 2 carries several quads per pilot. Version 1 links (one system per
 * pilot) are still read, as a pilot with one quad, because they have been
 * pasted into Discord and will be opened again.
 */
const VERSION = 2;
const MAX_PILOTS = 40;
const MAX_QUADS = 6;
const MAX_NAME = 40;
const MAX_QUAD_NAME = 20;
const BAND_LETTERS = ["A", "B", "E", "F", "R"];

const toB64url = (s) => {
  const bytes = new TextEncoder().encode(s);
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};

const fromB64url = (s) => {
  const bin = atob(s.replace(/-/g, "+").replace(/_/g, "/"));
  return new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
};

const newKey = () => Math.random().toString(36).slice(2, 9);

/** One quad as a compact row: system, locked channel, width, bands, name. */
function quadRow(q) {
  const sys = systemById(q.system);
  const row = [q.system, q.channel && q.channel !== "auto" ? q.channel : "", sys && sys.bandwidths.length > 1 ? q.bandwidth : 0];
  // "" means every band (and holds the place when only a name follows); "-"
  // means none, which the page allows and the planner reports.
  const bands = sys?.analog && q.bands && q.bands.length !== BAND_LETTERS.length ? q.bands.join("") || "-" : "";
  if (bands || q.name) row.push(bands);
  if (q.name) row.push(q.name);
  return row;
}

/** A quad row back into a quad, every field checked against what the page could have made. */
function readQuad(row) {
  if (!Array.isArray(row)) return null;
  const [system, channel, bandwidth, bands, name] = row;
  const sys = systemById(system);
  if (!sys) return null;
  const bw = sys.bandwidths.includes(bandwidth) ? bandwidth : sys.defaultBandwidth;
  const picked =
    sys.analog && typeof bands === "string" && bands
      ? BAND_LETTERS.filter((b) => bands.includes(b))
      : sys.analog
        ? [...BAND_LETTERS]
        : undefined;
  const valid = sys.options({ bandwidth: bw, bands: picked }).some((o) => o.id === channel);
  const quad = { key: newKey(), system: sys.id, bandwidth: bw, bands: picked, channel: valid ? channel : "auto" };
  const clean = typeof name === "string" ? name.trim().slice(0, MAX_QUAD_NAME) : "";
  if (clean) quad.name = clean;
  return quad;
}

/** Roster and settings to a compact string. */
export function encodeRoster(state) {
  const pilots = (state?.pilots ?? []).map((p) => [p.name, (p.quads ?? []).map(quadRow)]);
  return toB64url(
    JSON.stringify({ v: VERSION, c: state?.minClear ?? 5, m: state?.maxPerGroup ?? 0, u: state?.usBand === false ? 0 : 1, p: pilots }),
  );
}

/** A string from encodeRoster (either version) back to state, or null if it is not one. */
export function decodeRoster(text) {
  if (!text || typeof text !== "string" || text.length > 16000) return null;
  let raw;
  try {
    raw = JSON.parse(fromB64url(text));
  } catch {
    return null;
  }
  if (!raw || (raw.v !== 1 && raw.v !== 2) || !Array.isArray(raw.p)) return null;

  const minClear = Number.isFinite(raw.c) ? Math.min(Math.max(Math.round(raw.c), 0), 30) : 5;
  const maxPerGroup = Number.isInteger(raw.m) && raw.m >= 2 && raw.m <= 8 ? raw.m : 0;
  const pilots = [];
  for (const row of raw.p.slice(0, MAX_PILOTS)) {
    if (!Array.isArray(row)) continue;
    const [name] = row;
    // v1: [name, system, channel, bandwidth, bands]. v2: [name, [quad rows]].
    const rows = raw.v === 1 ? [row.slice(1)] : Array.isArray(row[1]) ? row[1].slice(0, MAX_QUADS) : [];
    const quads = rows.map(readQuad).filter(Boolean);
    if (!quads.length) continue;
    pilots.push({
      key: newKey(),
      name: (typeof name === "string" ? name : "").trim().slice(0, MAX_NAME) || `Pilot ${pilots.length + 1}`,
      quads,
    });
  }
  return { pilots, minClear, maxPerGroup, usBand: raw.u !== 0 };
}

/** How a quad reads in text: its name if it has one, then the channel. */
export function quadText(quad, slot) {
  const sys = systemById(quad.system);
  const what = sys.analog ? slot.label : `${sys.short} ${slot.label}, ${slot.width} MHz`;
  return `${quad.name ? `${quad.name} ` : ""}${what} (${slot.mhz})`;
}

/**
 * The plan as plain text, one line per pilot, for pasting into a chat. A
 * pilot with several quads gets each on the same line. Channel and frequency
 * both, because half the field reads one and half the other.
 */
export function groupText(plan) {
  const lines = [];
  plan.groups.forEach((g, i) => {
    lines.push(plan.groups.length > 1 ? `**Group ${i + 1}**` : "**Channels**");
    for (const p of g.pilots) {
      const parts = quadsOf(p)
        .map((q) => ({ q, s: g.slots.find((s) => s.key === q.key) }))
        .filter(({ s }) => s)
        .map(({ q, s }) => quadText(q, s));
      // Two identical quads on one channel read once, with a count.
      const counts = new Map();
      for (const t of parts) counts.set(t, (counts.get(t) ?? 0) + 1);
      lines.push(`${p.name}: ${[...counts].map(([t, n]) => (n > 1 ? `${t} ×${n}` : t)).join(" · ")}`);
    }
    lines.push("");
  });
  if (plan.unplaceable.length)
    lines.push(`No channel: ${plan.unplaceable.map((u) => (u.quad.name ? `${u.name} (${u.quad.name})` : u.name)).join(", ")}`);
  return lines.join("\n").trim();
}
