/**
 * The five factory 5.8 GHz bands, verbatim from Betaflight's `vtxTableFrequency`
 * in src/main/drivers/vtx_table.c at commit e92c10887. Band letters come from
 * `vtxTableBandLetters`, "-ABEFR".
 *
 * Taken from source rather than typed from a chart on purpose: these are the
 * numbers the flight controller actually programmes into the VTX, so they are
 * the ones a pilot's gear will land on.
 *
 * Custom tables (LowRace and the rest) are deliberately absent. They are not
 * factory bands, they vary between setups, and a frequency chart that is wrong
 * is worse than no chart.
 */

/** @typedef {{ letter: string, name: string, freqs: number[] }} Band */

/** @type {Band[]} */
export const BANDS = [
  { letter: "A", name: "Boscam A", freqs: [5865, 5845, 5825, 5805, 5785, 5765, 5745, 5725] },
  { letter: "B", name: "Boscam B", freqs: [5733, 5752, 5771, 5790, 5809, 5828, 5847, 5866] },
  { letter: "E", name: "Boscam E", freqs: [5705, 5685, 5665, 5645, 5885, 5905, 5925, 5945] },
  { letter: "F", name: "FatShark", freqs: [5740, 5760, 5780, 5800, 5820, 5840, 5860, 5880] },
  { letter: "R", name: "Raceband", freqs: [5658, 5695, 5732, 5769, 5806, 5843, 5880, 5917] },
];

/** Every channel as a flat list. */
export function allChannels() {
  const out = [];
  for (const b of BANDS)
    b.freqs.forEach((mhz, i) =>
      out.push({ band: b.letter, bandName: b.name, channel: i + 1, mhz, id: `${b.letter}${i + 1}` }),
    );
  return out;
}

/**
 * Channels within `separation` MHz of the given one, excluding itself.
 *
 * There is no single correct threshold, so it is a parameter rather than a
 * constant. Raceband spaces its own channels 37 MHz apart, which is why it is
 * the usual choice for flying several pilots at once.
 */
export function neighbours(target, separation) {
  return allChannels()
    .filter((c) => c.id !== target.id)
    .map((c) => ({ ...c, delta: Math.abs(c.mhz - target.mhz) }))
    .filter((c) => c.delta <= separation)
    .sort((a, b) => a.delta - b.delta);
}

/** Channels that share an exact frequency with at least one other. */
export function exactDuplicates() {
  const byFreq = {};
  for (const c of allChannels()) (byFreq[c.mhz] ||= []).push(c.id);
  return Object.entries(byFreq)
    .filter(([, ids]) => ids.length > 1)
    .map(([mhz, ids]) => ({ mhz: Number(mhz), ids }))
    .sort((a, b) => a.mhz - b.mhz);
}

/** Widest gap achievable picking `n` channels, for a clean multi-pilot set. */
export function spacingOf(ids) {
  const chans = allChannels().filter((c) => ids.includes(c.id)).sort((a, b) => a.mhz - b.mhz);
  let min = Infinity;
  for (let i = 1; i < chans.length; i += 1) min = Math.min(min, chans[i].mhz - chans[i - 1].mhz);
  return chans.length < 2 ? null : min;
}

/**
 * Analog channels swallowed by a digital transmission.
 *
 * A digital link occupies a contiguous block centred on its channel, so a 20 MHz
 * carrier covers ±10 MHz and a 40 MHz one covers ±20. Analog is narrow enough by
 * comparison to treat as a point, which is why one digital pilot can sit on top
 * of several analog channels at once and none of them can do anything about it.
 *
 * @param {number} centre MHz
 * @param {number} bandwidth MHz occupied, 20 or 40 for DJI
 */
export function channelsInWindow(centre, bandwidth) {
  const half = bandwidth / 2;
  return allChannels()
    .filter((c) => Math.abs(c.mhz - centre) <= half)
    .map((c) => ({ ...c, delta: c.mhz - centre }))
    .sort((a, b) => a.mhz - b.mhz);
}

/** The occupied edges of a digital channel. */
export const windowEdges = (centre, bandwidth) => ({
  low: centre - bandwidth / 2,
  high: centre + bandwidth / 2,
});

/**
 * DJI digital channel schemes.
 *
 * Close to the race grid but not on it. The eight channel scheme sits within a
 * few megahertz of Raceband, which is why "channel 4" on each lands in roughly
 * the same place, but the offsets are real: 5770 against Raceband's 5769, 5735
 * against 5732, 5878 against 5880.
 *
 * Channels are listed in frequency order with their numbers alongside, because
 * DJI does not number them in frequency order: on the original system channel
 * 8 is the public channel at 5839, between 5 and 6.
 *
 * The O3 and O4 are restricted to 5.725-5.850 GHz, with three narrow channels
 * or a single wide one, and their centres fall on half megahertz. The 10 MHz
 * mode uses the same centres as 20 MHz.
 *
 * Sources:
 * - DJI FPV System: user manual p.12 (20 MHz channels and numbering, "the
 *   public channel is 8"). The 50 Mbps / 40 MHz channels are not in any DJI
 *   document; they are from Oscar Liang's channel chart.
 * - O3: DJI O3 Air Unit user manual v1.0 p.9.
 * - O4: DJI O4 Air Unit Series user manual v1.0 pp.17-18.
 */
export const DJI_SCHEMES = [
  {
    id: "8ch",
    name: "DJI FPV System / Vista, 8 channel",
    note: "25 Mbps is 20 MHz on eight channels, 50 Mbps is 40 MHz on four. Channel 8 is the public channel",
    bandwidths: [20, 40],
    channels: [5660, 5695, 5735, 5770, 5805, 5839, 5878, 5914],
    numbers: [1, 2, 3, 4, 5, 8, 6, 7],
    wideChannels: [5695, 5770, 5839, 5878],
    wideNumbers: [1, 2, 8, 3],
  },
  {
    id: "o3",
    name: "DJI O3 Air Unit",
    note: "Manual channel mode. 5.725 to 5.850 GHz",
    bandwidths: [10, 20, 40],
    channels: [5768.5, 5804.5, 5839.5],
    wideChannels: [5794.5],
  },
  {
    id: "o4",
    name: "DJI O4 Air Unit",
    note: "Manual channel mode. 60 MHz needs Goggles 3 or N3",
    bandwidths: [10, 20, 40, 60],
    channels: [5768.5, 5789.5, 5814.5],
    wideChannels: [5794.5],
  },
];

export const djiScheme = (id) => DJI_SCHEMES.find((s) => s.id === id);

/** The channels a scheme offers at a given bandwidth, with DJI's own numbers. */
export function djiChannels(scheme, bandwidth) {
  const wide = bandwidth >= 40 && scheme.wideChannels;
  const centres = wide ? scheme.wideChannels : scheme.channels;
  const numbers = (wide ? scheme.wideNumbers : scheme.numbers) ?? centres.map((_, i) => i + 1);
  return centres.map((mhz, i) => ({ number: numbers[i], mhz }));
}

/** Every channel of a scheme with the analog channels it covers. */
export function djiCoverage(scheme, bandwidth) {
  return djiChannels(scheme, bandwidth).map(({ number, mhz }) => ({
    channel: number,
    mhz,
    ...windowEdges(mhz, bandwidth),
    covers: channelsInWindow(mhz, bandwidth),
  }));
}
