/**
 * The flight day planner: a roster of pilots in, groups of clean channels out.
 *
 * Plain .mjs with no DOM so scripts/check-frequencies.mjs can drive the same
 * code the page runs.
 *
 * The model is deliberately simple. Every signal is a block of spectrum,
 * `width` MHz wide around its centre (see systems.mjs for where each width
 * comes from). Two quads are clear of each other when the gap between the
 * edges of their blocks is at least the clearance the organiser asks for.
 * Everything else, IMD included, is a tiebreak between plans that already
 * meet that rule.
 *
 * A pilot can bring several quads but flies one at a time, swapping between
 * packs, never two in the same group. So a pilot takes one spot in the band:
 * every quad goes on the same channel, or the nearest one its system offers
 * (positionsFor). Their own quads are never tested against each other, only
 * against everybody else's, and the pilot, not the quad, is what goes into a
 * group.
 */

import { systemById } from "./systems.mjs";

/** Gap between the edges of two occupied blocks, in MHz. Negative means they overlap. */
export function clearance(a, b) {
  return Math.abs(a.mhz - b.mhz) - (a.width + b.width) / 2;
}

/**
 * Third order intermodulation between analog transmitters.
 *
 * Two carriers at f1 and f2 also put energy at 2f1 - f2 and 2f2 - f1. When
 * one of those lands on a third pilot's channel, that pilot sees lines through
 * the picture even though nobody is close to them. Only analog quads are
 * counted as victims and sources: a digital link's decoder is far less
 * troubled by a narrow product, and pretending to know by how much would be
 * inventing a number.
 *
 * The two sources and the victim must belong to three different pilots. Two
 * quads of one pilot are never in the air together, so they cannot mix, and a
 * pilot cannot be interfered with by their own spare.
 *
 * @param {{ key: string, owner?: string, mhz: number, analog: boolean }[]} slots
 * @param {number} window MHz either side of a victim's centre that counts as a hit
 */
export function imdHits(slots, window = IMD_WINDOW) {
  const analog = slots.filter((s) => s.analog);
  const who = (s) => s.owner ?? s.key;
  const hits = [];
  for (let i = 0; i < analog.length; i += 1)
    for (let j = 0; j < analog.length; j += 1) {
      if (i === j || who(analog[i]) === who(analog[j])) continue;
      const product = 2 * analog[i].mhz - analog[j].mhz;
      for (let k = 0; k < analog.length; k += 1) {
        if (who(analog[k]) === who(analog[i]) || who(analog[k]) === who(analog[j])) continue;
        const off = Math.abs(product - analog[k].mhz);
        if (off <= window) hits.push({ from: [analog[i].key, analog[j].key], product, victim: analog[k].key, off });
      }
    }
  return hits;
}

/** A product within this many MHz of a victim's centre is counted. */
export const IMD_WINDOW = 10;

/**
 * @typedef {{ key: string, name?: string, system: string, bandwidth?: number, bands?: string[], channel?: string }} Quad
 * @typedef {{ key: string, name: string, quads?: Quad[], system?: string, bandwidth?: number, bands?: string[], channel?: string }} Pilot
 * @typedef {{ id: string, label: string, mhz: number, width: number, analog: boolean, band?: string }} Option
 */

/**
 * A pilot's quads. A pilot written the older way, with one system on the
 * pilot itself, is one quad that shares the pilot's key, so old share links,
 * saved rosters and callers that know nothing about quads keep working.
 *
 * @param {Pilot} pilot
 * @returns {Quad[]}
 */
export function quadsOf(pilot) {
  if (Array.isArray(pilot.quads)) return pilot.quads;
  return [{ key: pilot.key, system: pilot.system, bandwidth: pilot.bandwidth, bands: pilot.bands, channel: pilot.channel }];
}

/**
 * The channels a quad could be put on, after its lock and band limits.
 *
 * @param {Quad} quad
 * @returns {Option[]}
 */
export function optionsFor(quad, limit = null) {
  const system = systemById(quad.system);
  if (!system) return [];
  const all = system.options({ bandwidth: quad.bandwidth, bands: quad.bands });
  // A locked channel is honoured even outside the limit: the pilot cannot
  // move, and the page says so beside their name rather than hiding them.
  if (quad.channel && quad.channel !== "auto") return all.filter((o) => o.id === quad.channel);
  return limit ? all.filter((o) => inLimit(o, limit)) : all;
}

/**
 * Whether a channel sits inside a band edge.
 *
 * The US amateur allocation is 5650 to 5925 MHz (47 CFR 97.301). Judged by
 * the channel's centre, strictly inside, for every system alike. Holding
 * signals to their edges would rule out R1 and R8 for everybody, which every
 * race in the country flies; a centre sitting on the edge itself (E7 at 5925)
 * has half its signal outside and is out.
 *
 * @param {{ mhz: number }} o
 * @param {{ low: number, high: number }} limit
 */
export function inLimit(o, limit) {
  return o.mhz > limit.low && o.mhz < limit.high;
}

/** 47 CFR 97.301: the 5.8 GHz amateur allocation in the United States. */
export const US_AMATEUR = { low: 5650, high: 5925 };

/** Candidate order: Raceband first (what everyone at a race expects), then by frequency. */
const preference = (o) => (o.band === "R" ? 0 : 1);

/**
 * Where a pilot can sit: one position in the band, with every one of their
 * quads on it.
 *
 * A pilot flies one quad at a time and swaps between packs, so they take one
 * spot, not one per quad. The quad with the fewest options (then the widest
 * signal) is the anchor, and each of its channels is a position; every other
 * quad goes on the channel nearest the anchor's, preferring the same channel
 * name (analog R4 with HDZero R4), then Raceband. Swapping quads then never
 * needs anyone else to move, and the pilot's footprint is the union of their
 * quads' blocks, which is one block when the systems share a channel.
 *
 * @returns {{ blocks: (Option & { key: string })[], mhz: number, anchor: Option, sig: string }[]}
 */
export function positionsFor(pilot, limit = null) {
  const quads = quadsOf(pilot);
  const opts = quads.map((q) =>
    optionsFor(q, limit)
      .slice()
      .sort((a, b) => preference(a) - preference(b) || a.mhz - b.mhz),
  );
  if (!quads.length || opts.some((o) => o.length === 0)) return [];
  let anchor = 0;
  for (let i = 1; i < quads.length; i += 1)
    if (opts[i].length < opts[anchor].length || (opts[i].length === opts[anchor].length && opts[i][0].width > opts[anchor][0].width))
      anchor = i;
  const nearest = (list, a) =>
    list.reduce((best, o) => {
      const d = Math.abs(o.mhz - a.mhz) - Math.abs(best.mhz - a.mhz);
      if (d !== 0) return d < 0 ? o : best;
      if ((o.id === a.id) !== (best.id === a.id)) return o.id === a.id ? o : best;
      return preference(o) < preference(best) ? o : best;
    });
  const seen = new Set();
  const out = [];
  for (const a of opts[anchor]) {
    const blocks = quads.map((q, i) => ({ ...(i === anchor ? a : nearest(opts[i], a)), key: q.key }));
    const sig = blocks.map((b) => `${b.id}:${b.width}`).join(",");
    if (seen.has(sig)) continue;
    seen.add(sig);
    out.push({ blocks, mhz: a.mhz, anchor: a, sig });
  }
  return out;
}

/** Smallest edge gap between two pilots' positions, over every pair of their quads. */
function positionGap(p, q) {
  let gap = Infinity;
  for (const a of p.blocks) for (const b of q.blocks) gap = Math.min(gap, clearance(a, b));
  return gap;
}

/** A position's analog frequencies, once each: two analog quads on one channel are one signal. */
const analogFreqs = (pos) => [...new Set(pos.blocks.filter((b) => b.analog).map((b) => b.mhz))];

/**
 * Best positions for one group, or null when it cannot be done.
 *
 * Search, not a heuristic: backtracking over each pilot's positions with the
 * clearance rule pruning as it goes, most constrained pilot first. Pilots whose
 * position lists are identical (six analog pilots with every band open, say)
 * are interchangeable, so they only ever take positions in ascending order;
 * without that the search visits every permutation of the same plan and a
 * group of eight takes forty thousand times longer.
 *
 * Among plans that meet the clearance, the winner has the fewest IMD hits,
 * then the widest smallest gap, then the most Raceband channels.
 *
 * `exhaustive` is false when the search ran out of budget. A null with a
 * budget left over is a proof the group cannot be done; a null without one
 * only means nothing turned up in time, and `searchGroup` says which.
 *
 * @param {Pilot[]} pilots
 * @param {number} minClear MHz
 * @param {{ nodeLimit?: number, limit?: { low: number, high: number } | null }} [opts]
 */
export function solveGroup(pilots, minClear, opts = {}) {
  return searchGroup(pilots, minClear, opts).plan;
}

/** solveGroup, plus whether a null is a proof or a timeout. */
export function searchGroup(pilots, minClear, { nodeLimit = 2_000_000, limit = null } = {}) {
  const entries = pilots.map((p) => {
    const positions = positionsFor(p, limit);
    return { pilot: p, positions, sig: positions.map((x) => x.sig).join("|") };
  });
  if (entries.length === 0) return { plan: { slots: [], minGap: null, imd: [], exhaustive: true }, exhaustive: true };
  if (entries.some((e) => e.positions.length === 0)) return { plan: null, exhaustive: true };
  entries.sort((a, b) => a.positions.length - b.positions.length || a.sig.localeCompare(b.sig));

  const n = entries.length;
  const chosen = new Array(n);
  const chosenIdx = new Array(n);
  let best = null;
  let nodes = 0;
  let exhaustive = true;

  const score = () => {
    let minGap = Infinity;
    for (let i = 0; i < n; i += 1) for (let j = i + 1; j < n; j += 1) minGap = Math.min(minGap, positionGap(chosen[i], chosen[j]));
    // One analog signal per pilot per frequency, owned by the pilot, so IMD
    // only ever mixes three different pilots.
    const signals = entries.flatMap((e, i) =>
      analogFreqs(chosen[i]).map((mhz) => ({ key: chosen[i].blocks.find((b) => b.analog && b.mhz === mhz).key, owner: e.pilot.key, mhz, analog: true })),
    );
    const imd = imdHits(signals);
    const race = chosen.filter((c) => c.anchor.band === "R").length;
    return { positions: chosen.slice(), minGap: minGap === Infinity ? null : minGap, imd, race };
  };
  const better = (a, b) =>
    !b ||
    a.imd.length < b.imd.length ||
    (a.imd.length === b.imd.length &&
      ((a.minGap ?? 0) > (b.minGap ?? 0) || ((a.minGap ?? 0) === (b.minGap ?? 0) && a.race > b.race)));

  // Both only get worse as more pilots are placed, so a partial plan already
  // behind the best complete one can be abandoned. Counts exactly what
  // imdHits counts for the triples that involve the new pilot.
  const near = (product, victim) => Math.abs(product - victim) <= IMD_WINDOW;
  const imdAdded = (pos, i) => {
    const mine = analogFreqs(pos);
    if (!mine.length) return 0;
    let hits = 0;
    for (let j = 0; j < i; j += 1) {
      const aj = analogFreqs(chosen[j]);
      if (!aj.length) continue;
      for (let k = 0; k < i; k += 1) {
        if (k === j) continue;
        const ak = analogFreqs(chosen[k]);
        for (const f of mine)
          for (const a of aj)
            for (const v of ak) {
              if (near(2 * f - a, v)) hits += 1;
              if (near(2 * a - f, v)) hits += 1;
              // The new pilot as the victim of a pair already placed.
              if (near(2 * a - v, f)) hits += 1;
            }
      }
    }
    return hits;
  };

  const place = (i, gapSoFar, imdSoFar) => {
    if (nodes >= nodeLimit) {
      exhaustive = false;
      return;
    }
    if (best && (imdSoFar > best.imd.length || (imdSoFar === best.imd.length && gapSoFar < (best.minGap ?? Infinity)))) return;
    if (i === n) {
      const s = score();
      if (better(s, best)) best = s;
      return;
    }
    const e = entries[i];
    const twin = i > 0 && entries[i - 1].sig === e.sig;
    // Same index or later: identical positions for two pilots always overlap,
    // so allowing the same one costs a single rejected step.
    for (let k = twin ? chosenIdx[i - 1] : 0; k < e.positions.length; k += 1) {
      nodes += 1;
      const pos = e.positions[k];
      let gap = gapSoFar;
      for (let j = 0; j < i && gap >= minClear; j += 1) gap = Math.min(gap, positionGap(pos, chosen[j]));
      if (gap < minClear) continue;
      chosen[i] = pos;
      chosenIdx[i] = k;
      place(i + 1, gap, imdSoFar + imdAdded(pos, i));
    }
  };
  place(0, Infinity, 0);
  if (!best) return { plan: null, exhaustive };

  // One slot per quad, back in roster order, pilot by pilot and quad by quad,
  // so the table reads the way the organiser typed it.
  const slots = entries.flatMap((e, i) => best.positions[i].blocks.map((b) => ({ ...b, owner: e.pilot.key })));
  const order = new Map();
  for (const p of pilots) for (const q of quadsOf(p)) order.set(q.key, order.size);
  slots.sort((a, b) => order.get(a.key) - order.get(b.key));
  return { plan: { slots, minGap: best.minGap, imd: best.imd, exhaustive }, exhaustive };
}

/**
 * Split a roster into as few groups as it takes for everyone to be clear.
 *
 * Tries one group, then two, and so on. For each count it deals pilots out,
 * most constrained first, to the smallest group that can still take them with
 * a clean plan, so groups come out even rather than one full and one with a
 * straggler. A quad with no usable channel at all is reported separately
 * (`unplaceable`, one entry per quad): no amount of splitting helps it, and
 * quietly dropping it would read as a plan for everyone. The pilot's other
 * quads are still planned.
 *
 * @param {Pilot[]} pilots
 * @param {{ minClear: number, maxPerGroup?: number, limit?: { low: number, high: number } | null }} opts
 */
export function planDay(pilots, { minClear, maxPerGroup = Infinity, limit = null }) {
  const unplaceable = [];
  const rest = [];
  for (const p of pilots) {
    const quads = quadsOf(p);
    const usable = quads.filter((q) => optionsFor(q, limit).length > 0);
    for (const q of quads) if (!usable.includes(q)) unplaceable.push({ pilot: p, quad: q, key: q.key, name: p.name });
    if (usable.length) rest.push(usable.length === quads.length ? p : { ...p, quads: usable });
  }
  if (rest.length === 0) return { groups: [], unplaceable };

  // A short search first, since most trials are easy. Running out of budget
  // is not a no: it only means nothing turned up yet, and treating it as one
  // pushed pilots into a second group that a longer look fits in the first.
  // So a timeout is retried with the full budget, and only a search that
  // finished (or a full one that still found nothing) closes a group.
  const quick = (group) => {
    const first = searchGroup(group, minClear, { nodeLimit: 60_000, limit });
    if (first.plan || first.exhaustive) return first.plan !== null;
    return searchGroup(group, minClear, { limit }).plan !== null;
  };
  // Most constrained first: the pilot with the fewest positions, and among
  // those, whoever brought the most quads.
  const tightness = (p) => positionsFor(p, limit).length;
  const ordered = rest.slice().sort((a, b) => tightness(a) - tightness(b) || quadsOf(b).length - quadsOf(a).length);
  const order = new Map(pilots.map((p, i) => [p.key, i]));

  for (let k = Math.ceil(rest.length / Math.min(maxPerGroup, rest.length)); k <= rest.length; k += 1) {
    const cap = Math.min(maxPerGroup, Math.ceil(rest.length / k));
    const buckets = Array.from({ length: k }, () => []);
    let ok = true;
    for (const p of ordered) {
      const home = buckets
        .map((g, i) => ({ g, i }))
        .filter(({ g }) => g.length < cap)
        .sort((a, b) => a.g.length - b.g.length || a.i - b.i)
        .find(({ g }) => quick([...g, p]));
      if (!home) {
        ok = false;
        break;
      }
      home.g.push(p);
    }
    if (!ok) continue;
    // Numbered in roster order: the group holding the first pilot listed is
    // Group 1, whatever order the dealing filled them in, so the organiser
    // (usually the first name typed) is not in "Group 2" for no reason.
    const groups = buckets
      .filter((g) => g.length)
      .map((g) => g.sort((a, b) => order.get(a.key) - order.get(b.key)))
      .sort((a, b) => order.get(a[0].key) - order.get(b[0].key))
      .map((g) => ({ pilots: g, ...solveGroup(g, minClear, { limit }) }));
    return { groups, unplaceable };
  }
  // Every pilot alone in a group always works, since a pilot's own quads are
  // never tested against each other, so this is unreachable while every pilot
  // has a usable quad. Kept so a future change cannot loop for ever.
  return { groups: rest.map((p) => ({ pilots: [p], ...solveGroup([p], minClear, { limit }) })), unplaceable };
}

/** The pilot and quad a slot belongs to. */
export function slotOwner(group, slot) {
  for (const p of group.pilots) for (const q of quadsOf(p)) if (q.key === slot.key) return { pilot: p, quad: q };
  return null;
}
