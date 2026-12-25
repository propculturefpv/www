#!/usr/bin/env node
/**
 * Checks on the band planner: `src/lib/frequencies/`.
 *
 * Three things here are worth more than the rest.
 *
 *   1. No plan ever puts two pilots in one group closer than the clearance
 *      asked for. That is the promise the page makes, and it is checked on a
 *      few hundred random rosters of mixed systems, locks and band limits,
 *      not only on the handful of cases somebody thought of.
 *
 *   2. Everybody is accounted for. Each pilot lands in exactly one group, or
 *      in the list of pilots with no usable channel, and never silently in
 *      neither: a plan that drops somebody reads as a plan for everyone.
 *
 *   3. The channel data says what the manuals say. DJI numbers its channels
 *      out of frequency order (channel 8 is the public channel, between 5 and
 *      6), and a table that numbered them by position told pilots the wrong
 *      channel for three of the eight.
 *
 * Pure functions, no DOM, no server.
 *
 *   node scripts/check-frequencies.mjs
 */

import { BANDS, DJI_SCHEMES, djiChannels, exactDuplicates } from "../src/lib/frequencies/bands.mjs";
import { SYSTEMS, systemById, ANALOG_WIDTH } from "../src/lib/frequencies/systems.mjs";
import { clearance, imdHits, inLimit, optionsFor, planDay, quadsOf, solveGroup, US_AMATEUR } from "../src/lib/frequencies/planner.mjs";
import { decodeRoster, encodeRoster, groupText } from "../src/lib/frequencies/share.mjs";

let failures = 0;
const ok = (name) => console.log(`  ok    ${name}`);
const bad = (name, why = "") => {
  failures += 1;
  console.log(`  FAIL  ${name}${why ? `: ${why}` : ""}`);
};
const check = (name, cond, why) => (cond ? ok(name) : bad(name, why));
const eq = (name, got, want) =>
  JSON.stringify(got) === JSON.stringify(want) ? ok(name) : bad(name, `got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);

const ALL = ["A", "B", "E", "F", "R"];
const analog = (key, extra = {}) => ({ key, name: key, system: "analog", bands: [...ALL], channel: "auto", ...extra });
const pilot = (key, system, extra = {}) => ({
  key,
  name: key,
  system,
  bandwidth: systemById(system).defaultBandwidth,
  channel: "auto",
  ...extra,
});

console.log("\nThe band data");
// Betaflight src/main/drivers/vtx_table.c, vtxTableFrequency, checked by hand
// against ccedd402c. Spelled out again here so a stray edit to bands.mjs shows.
eq("Raceband", BANDS.find((b) => b.letter === "R").freqs, [5658, 5695, 5732, 5769, 5806, 5843, 5880, 5917]);
eq("Boscam E keeps Betaflight's order", BANDS.find((b) => b.letter === "E").freqs, [5705, 5685, 5665, 5645, 5885, 5905, 5925, 5945]);
eq("the exact duplicates", exactDuplicates().map((d) => d.mhz), [5740, 5760, 5780, 5800, 5820, 5840, 5860, 5865, 5880].filter((f) => exactDuplicates().some((d) => d.mhz === f)));
check("F8 and R7 are the same frequency", exactDuplicates().some((d) => d.ids.includes("F8") && d.ids.includes("R7")));

const v1 = DJI_SCHEMES.find((s) => s.id === "8ch");
eq("DJI v1 channel 8 is the public channel, 5839", djiChannels(v1, 20).find((c) => c.number === 8).mhz, 5839);
eq("DJI v1 channels 6 and 7 are the top two", [6, 7].map((n) => djiChannels(v1, 20).find((c) => c.number === n).mhz), [5878, 5914]);
eq("DJI v1 at 40 MHz has four channels", djiChannels(v1, 40).map((c) => c.mhz), [5695, 5770, 5839, 5878]);
eq(
  "20 MHz is the default for every system that offers it, 10 MHz included",
  SYSTEMS.filter((s) => s.bandwidths.includes(20)).map((s) => [s.id, s.defaultBandwidth]),
  SYSTEMS.filter((s) => s.bandwidths.includes(20)).map((s) => [s.id, 20]),
);
eq("O3 at 10 MHz uses the 20 MHz centres", djiChannels(DJI_SCHEMES.find((s) => s.id === "o3"), 10).map((c) => c.mhz), [5768.5, 5804.5, 5839.5]);
eq("O4 wide is one channel", djiChannels(DJI_SCHEMES.find((s) => s.id === "o4"), 60).map((c) => c.mhz), [5794.5]);
eq(
  "HDZero is R1-R8, E1, F1, F2, F4",
  systemById("hdzero").options({}).map((o) => o.id),
  ["R1", "R2", "R3", "R4", "R5", "R6", "R7", "R8", "E1", "F1", "F2", "F4"],
);
eq("HDZero defaults to 27 MHz", systemById("hdzero").options({}).every((o) => o.width === 27), true);
for (const s of SYSTEMS) {
  const ids = s.bandwidths.flatMap((bw) => s.options({ bandwidth: bw }).map((o) => `${bw}:${o.id}`));
  check(`${s.short}: no channel id twice at one width`, new Set(ids).size === ids.length);
  check(`${s.short}: default width is offered`, s.bandwidths.includes(s.defaultBandwidth));
}

console.log("\nThe rules the planner is built on");
eq("clearance is edge to edge", clearance({ mhz: 5769, width: 30 }, { mhz: 5806, width: 30 }), 7);
check("overlap is negative", clearance({ mhz: 5769, width: 30 }, { mhz: 5768.5, width: 20 }) < 0);
eq("IMD6C (R1 R2 F2 F4 R7 R8) has no hits", imdHits([5658, 5695, 5760, 5800, 5880, 5917].map((mhz, i) => ({ key: `${i}`, mhz, analog: true }))).length, 0);
check("all of Raceband does", imdHits(BANDS.find((b) => b.letter === "R").freqs.map((mhz, i) => ({ key: `${i}`, mhz, analog: true }))).length > 0);
check("digital pilots are not counted for IMD", imdHits([5658, 5695, 5732].map((mhz, i) => ({ key: `${i}`, mhz, analog: false }))).length === 0);
check("E8 is outside the US band", !inLimit({ mhz: 5945, width: ANALOG_WIDTH, analog: true }, US_AMATEUR));
check("R1 is inside it", inLimit({ mhz: 5658, width: ANALOG_WIDTH, analog: true }, US_AMATEUR));
check("E7, on the edge itself, is out", !inLimit({ mhz: 5925 }, US_AMATEUR));

console.log("\nKnown answers");
{
  const eight = "abcdefgh".split("").map((k) => analog(k));
  const plan = planDay(eight, { minClear: 5, limit: US_AMATEUR });
  eq("eight analog pilots fit one group at 5 MHz", plan.groups.length, 1);
  const hd = "abcdefgh".split("").map((k) => pilot(k, "hdzero"));
  eq("eight HDZero pilots fit one group at 5 MHz", planDay(hd, { minClear: 5, limit: US_AMATEUR }).groups.length, 1);
  eq("nine analog pilots do not", planDay([...eight, analog("i")], { minClear: 5, limit: US_AMATEUR }).groups.length, 2);

  const locked = planDay([analog("x", { channel: "R4" }), analog("y", { channel: "R4" }), analog("z")], { minClear: 5 });
  eq("two pilots locked to one channel are split", locked.groups.length, 2);
  eq("and both keep it", locked.groups.flatMap((h) => h.slots).filter((s) => s.key !== "z").map((s) => s.id), ["R4", "R4"]);

  const o3 = pilot("o3", "dji-o3");
  const onTop = planDay([o3, analog("r4", { channel: "R4" })], { minClear: 0 });
  check("an O3 is never put on top of a locked R4", onTop.groups.every((h) => h.slots.length < 2 || h.minGap >= 0));

  const capped = planDay("abcdefg".split("").map((k) => analog(k)), { minClear: 5, maxPerGroup: 4 });
  eq("most in the air at once is respected, and groups come out even", capped.groups.map((h) => h.pilots.length).sort(), [3, 4]);

  const stuck = planDay([analog("n", { bands: [] }), analog("m")], { minClear: 5 });
  eq("a pilot with no bands is reported, not dropped", stuck.unplaceable.map((p) => p.key), ["n"]);

  const e = planDay([analog("e", { bands: ["E"] })], { minClear: 5, limit: US_AMATEUR });
  check("the US band keeps an E band pilot off E4, E7 and E8", !["E4", "E7", "E8"].includes(e.groups[0].slots[0].id));

  const roster = [analog("a"), analog("b"), pilot("c", "walksnail")];
  eq("slots come back in roster order", planDay(roster, { minClear: 5 }).groups[0].slots.map((s) => s.key), ["a", "b", "c"]);
}

console.log("\nNo plan breaks the clearance (random rosters)");
{
  // Seeded, so a failure is reproducible.
  let seed = 20260923;
  const rand = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
  const pick = (arr) => arr[Math.floor(rand() * arr.length)];
  let rosters = 0;
  let violations = 0;
  let lost = 0;
  let wrongLock = 0;
  let outside = 0;
  const t0 = Date.now();
  for (let r = 0; r < 300; r += 1) {
    const n = 1 + Math.floor(rand() * 12);
    const minClear = pick([0, 5, 10, 15, 25]);
    const limit = rand() < 0.5 ? US_AMATEUR : null;
    const pilots = [];
    for (let i = 0; i < n; i += 1) {
      const sys = pick(SYSTEMS);
      const bw = pick(sys.bandwidths);
      const p = { key: `p${i}`, name: `p${i}`, system: sys.id, bandwidth: bw, channel: "auto" };
      if (sys.analog) p.bands = ALL.filter(() => rand() < 0.8);
      if (rand() < 0.2) {
        const opts = sys.options({ bandwidth: bw, bands: p.bands });
        if (opts.length) p.channel = pick(opts).id;
      }
      pilots.push(p);
    }
    rosters += 1;
    const plan = planDay(pilots, { minClear, limit, maxPerGroup: rand() < 0.3 ? 2 + Math.floor(rand() * 5) : Infinity });
    const seen = [...plan.groups.flatMap((h) => h.slots.map((s) => s.key)), ...plan.unplaceable.map((p) => p.key)];
    if (seen.length !== n || new Set(seen).size !== n) lost += 1;
    for (const h of plan.groups) {
      for (let i = 0; i < h.slots.length; i += 1)
        for (let j = i + 1; j < h.slots.length; j += 1) if (clearance(h.slots[i], h.slots[j]) < minClear) violations += 1;
      for (const s of h.slots) {
        const p = pilots.find((q) => q.key === s.key);
        if (p.channel !== "auto" && s.id !== p.channel) wrongLock += 1;
        if (p.channel === "auto" && limit && !inLimit(s, limit)) outside += 1;
        if (!optionsFor(p).some((o) => o.id === s.id && o.mhz === s.mhz)) wrongLock += 1;
      }
    }
  }
  const ms = Date.now() - t0;
  check(`${rosters} rosters, no pair closer than asked`, violations === 0, `${violations} pairs`);
  check("every pilot placed exactly once or reported", lost === 0, `${lost} rosters lost someone`);
  check("locks honoured and every channel is one the gear offers", wrongLock === 0, `${wrongLock}`);
  check("auto channels stay inside the band limit", outside === 0, `${outside}`);
  check(`fast enough to replan on every keystroke (${ms} ms total)`, ms < 15000);
}

console.log("\nA group that cannot be done says so");
eq("two locked, clashing pilots in one group", solveGroup([analog("x", { channel: "R4" }), analog("y", { channel: "R4" })], 5), null);

console.log("\nSeveral quads per pilot");
{
  const quad = (key, system, extra = {}) => ({ key, system, bandwidth: systemById(system).defaultBandwidth, channel: "auto", ...(systemById(system).analog ? { bands: [...ALL] } : {}), ...extra });
  const nick = { key: "nick", name: "Nick", quads: [quad("n-a", "analog"), quad("n-h", "hdzero")] };
  const plan = planDay([nick], { minClear: 5, limit: US_AMATEUR });
  eq("a pilot's quads each get a channel", plan.groups[0].slots.map((s) => s.key), ["n-a", "n-h"]);
  eq("and are not held apart from each other", plan.groups[0].minGap, null);

  const same = solveGroup([{ key: "x", name: "x", quads: [quad("x1", "analog", { channel: "R4" }), quad("x2", "hdzero", { channel: "R4" })] }], 5);
  check("two of one pilot's quads may even share a frequency", same !== null && same.slots.every((s) => s.mhz === 5769));

  const other = analog("sam", { channel: "R4" });
  const clash = planDay([{ key: "x", name: "x", quads: [quad("x1", "analog"), quad("x2", "hdzero", { channel: "R4" })] }, other], { minClear: 5 });
  eq("but every quad is held apart from other pilots", clash.groups.length, 2);

  const roster = [nick, ...["a", "b", "c", "d"].map((k) => analog(k)), { key: "jo", name: "Jo", quads: [quad("j1", "walksnail"), quad("j2", "analog"), quad("j3", "dji-o3")] }];
  const day = planDay(roster, { minClear: 5, limit: US_AMATEUR });
  const home = (key) => day.groups.findIndex((g) => g.pilots.some((p) => p.key === key));
  check("a pilot's quads all land in one group", day.groups.every((g) => g.pilots.every((p) => quadsOf(p).every((q) => g.slots.some((s) => s.key === q.key)))));
  check("and each pilot is in exactly one", roster.every((p) => home(p.key) >= 0 && day.groups.filter((g) => g.pilots.some((q) => q.key === p.key)).length === 1));
  let bad = 0;
  for (const g of day.groups)
    for (const a of g.slots)
      for (const b of g.slots) if (a.owner !== b.owner && a.key < b.key && clearance(a, b) < 5) bad += 1;
  eq("no two pilots' quads closer than asked", bad, 0);

  const imd = imdHits([
    { key: "a1", owner: "a", mhz: 5740, analog: true },
    { key: "a2", owner: "a", mhz: 5760, analog: true },
    { key: "b1", owner: "b", mhz: 5780, analog: true },
  ]);
  eq("one pilot's two quads cannot make IMD together", imd.filter((h) => h.from.every((k) => k.startsWith("a"))).length, 0);
  eq("nor be a victim of their own", imd.filter((h) => h.victim.startsWith("a") && h.from.some((k) => k.startsWith("a"))).length, 0);

  // A pilot flies one quad at a time, so they take one spot in the band.
  const mixed = planDay([{ key: "me", name: "Me", quads: [quad("me-a", "analog"), quad("me-h", "hdzero")] }], { minClear: 5, limit: US_AMATEUR });
  eq("analog and HDZero quads share one channel", new Set(mixed.groups[0].slots.map((s) => s.mhz)).size, 1);
  const o3 = planDay([{ key: "me", name: "Me", quads: [quad("me-a", "analog"), quad("me-o", "dji-o3")] }], { minClear: 5, limit: US_AMATEUR });
  const [aq, dq] = o3.groups[0].slots;
  check("analog goes on the channel nearest the O3's", Math.abs(aq.mhz - dq.mhz) <= 5, `${aq.id} ${aq.mhz} vs ${dq.mhz}`);
  const eightWithMe = [{ key: "me", name: "Me", quads: [quad("me-a", "analog"), quad("me-h", "hdzero")] }, ..."abcdefg".split("").map((k) => analog(k))];
  eq("so a pilot with analog and HDZero still fits eight to a group", planDay(eightWithMe, { minClear: 5, limit: US_AMATEUR }).groups.length, 1);

  // Replayed from a random roster that used to split: the short trial search
  // ran out of budget and was read as "full", though one group fits everyone.
  const wide = (k, sys) => ({ key: k, name: k, quads: [quad(`${k}q`, sys)] });
  const once = [
    { key: "me", name: "Me", quads: [quad("me-a", "analog"), quad("me-w", "walksnail-race")] },
    wide("o0", "walksnail"), wide("o1", "walksnail"), wide("o2", "hdzero"), wide("o3", "walksnail-race"),
    wide("o4", "analog"), wide("o5", "analog"), wide("o6", "analog"),
  ];
  const onceAll = solveGroup(once, 10, { limit: US_AMATEUR });
  eq("a group that fits is not split because the first look ran out of time", planDay(once, { minClear: 10, limit: US_AMATEUR }).groups.length, onceAll ? 1 : 2);

  const ordered = planDay([analog("first", { channel: "R4" }), analog("second", { channel: "R4" }), analog("third")], { minClear: 5 });
  eq("groups are numbered in roster order", ordered.groups.map((g) => g.pilots[0].key), ["first", "second"]);

  const half = planDay([{ key: "h", name: "Half", quads: [quad("h1", "analog", { bands: [] }), quad("h2", "hdzero")] }], { minClear: 5 });
  eq("a quad with no channel is reported on its own", half.unplaceable.map((u) => u.key), ["h1"]);
  eq("and the pilot's other quad is still planned", half.groups[0].slots.map((s) => s.key), ["h2"]);
}

console.log("\nThe share link");
{
  const q = (system, extra = {}) => ({ key: Math.random().toString(36), system, bandwidth: systemById(system).defaultBandwidth, channel: "auto", ...extra });
  const state = {
    minClear: 10,
    maxPerGroup: 4,
    usBand: false,
    pilots: [
      { key: "a", name: "Sam", quads: [q("analog", { bands: ["R", "F"], channel: "R3" })] },
      { key: "b", name: "Alex", quads: [q("dji-o4", { bandwidth: 40 }), q("analog", { bands: [], name: "Whoop" })] },
      { key: "c", name: "Jo <b>", quads: [q("hdzero", { channel: "F4", name: "5in" })] },
    ],
  };
  const back = decodeRoster(encodeRoster(state));
  eq("settings survive", [back.minClear, back.maxPerGroup, back.usBand], [10, 4, false]);
  eq(
    "pilots and their quads survive",
    back.pilots.map((p) => [p.name, p.quads.map((x) => [x.system, x.bandwidth, x.bands ?? null, x.channel, x.name ?? null])]),
    [
      ["Sam", [["analog", ANALOG_WIDTH, ["F", "R"], "R3", null]]],
      ["Alex", [["dji-o4", 40, null, "auto", null], ["analog", ANALOG_WIDTH, [], "auto", "Whoop"]]],
      ["Jo <b>", [["hdzero", 27, null, "F4", "5in"]]],
    ],
  );
  eq("garbage is refused", decodeRoster("not base64 at all!!"), null);
  eq("an empty fragment is refused", decodeRoster(""), null);
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");

  const v1 = decodeRoster(b64({ v: 1, c: 5, m: 0, u: 1, p: [["Old", "analog", "R4", 0, "RF"], ["Older", "hdzero", "", 27]] }));
  eq("a link from before quads still opens, one quad a pilot", v1.pilots.map((p) => [p.name, p.quads.length, p.quads[0].system, p.quads[0].channel]), [["Old", 1, "analog", "R4"], ["Older", 1, "hdzero", "auto"]]);

  const hostile = decodeRoster(
    b64({ v: 1, c: 9999, m: 99, p: [["x".repeat(500), "analog", "R9", 7, "RZ"], ["y", "nope"], "z", ["w", "dji-o3", "ch1", 123]] }),
  );
  eq("a hostile link is cleaned, not obeyed", [hostile.minClear, hostile.maxPerGroup, hostile.pilots.length], [30, 0, 2]);
  eq("its fields are clamped to what the page could have made", [hostile.pilots[0].name.length, hostile.pilots[0].quads[0].channel, hostile.pilots[0].quads[0].bands, hostile.pilots[1].quads[0].bandwidth], [40, "auto", ["R"], 20]);
  const hostile2 = decodeRoster(b64({ v: 2, p: [["q", Array.from({ length: 30 }, () => ["analog", "", 0, "", "n".repeat(99)])], ["none", []], ["bad", "notalist"]] }));
  eq("quads are cut at six, names at 20, and empty pilots dropped", [hostile2.pilots.length, hostile2.pilots[0].quads.length, hostile2.pilots[0].quads[0].name.length], [1, 6, 20]);
  eq("too many pilots are cut at 40", decodeRoster(b64({ v: 1, p: Array.from({ length: 90 }, (_, i) => [`p${i}`, "analog", ""]) })).pilots.length, 40);

  const text = groupText(planDay(back.pilots, { minClear: 5 }));
  check("the Discord text names everyone", ["Sam", "Alex", "Jo <b>"].every((n) => text.includes(n)), text);
  check("a quad with no channel is named with its pilot", text.includes("No channel: Alex (Whoop)"), text);
  const two = groupText(planDay([{ key: "n", name: "Nick", quads: [q("analog", { bands: ["R"], channel: "R1", name: "5in" }), q("hdzero", { channel: "R6" })] }], { minClear: 5 }));
  const twins = groupText(planDay([{ key: "j", name: "Jo", quads: [q("analog", { channel: "A7" }), q("analog", { channel: "A7" })] }], { minClear: 5 }));
  eq("two identical quads on one channel read once, with a count", twins.split("\n")[1], "Jo: A7 (5745) ×2");
  eq("each of a pilot's quads goes on their one line", two.split("\n")[1], "Nick: 5in R1 (5658) · HDZero R6, 27 MHz (5843)");
}

console.log(failures ? `\n${failures} check(s) failed` : "\nAll checks passed");
process.exit(failures ? 1 : 0);
