/**
 * The video systems a pilot can turn up with, as the planner sees them: the
 * channels each one can select and how much spectrum each occupies.
 *
 * Every number here has a source, named next to it, and the ones that only
 * have a secondary source say so. A planner that puts two pilots on channels
 * their gear cannot select, or treats a wide signal as a narrow one, is worse
 * than no planner, because people trust it on the day.
 */

import { BANDS, DJI_SCHEMES, djiChannels } from "./bands.mjs";

/**
 * Planning width of an analog 5.8 GHz video signal, in MHz.
 *
 * Oscar Liang's channel chart gives 30 MHz. No manufacturer publishes one,
 * and FM video has no hard edge, so this is an allowance rather than a mask.
 * It matches practice: 30 MHz on Raceband's 37 MHz grid leaves 7 MHz between
 * neighbours, and eight analog pilots on Raceband is how races are flown.
 */
export const ANALOG_WIDTH = 30;

/**
 * HDZero occupied width, in MHz.
 *
 * hdzero-vtx firmware, src/hardware.h: `enum { BW_27M, BW_17M }`. The narrow
 * 17 MHz mode is used only with the RunCam Nano 90 in 540p60 (src/camera.c),
 * and HDZero's goggle docs say the same, so it is offered as a choice rather
 * than assumed.
 */
const HDZERO_WIDTHS = [27, 17];

/**
 * HDZero channels, from hdzero-vtx src/common.h (`FREQ_*`) and the VTX manual:
 * "All VTXes support R1-R8, E1, F1, F2 and F4 channels." Lowband (L1-L8,
 * 5362-5621) needs a separate unlock firmware and sits below the 5.8 GHz band,
 * so it is left out.
 */
const HDZERO_CHANNELS = [
  ["R1", 5658], ["R2", 5695], ["R3", 5732], ["R4", 5769], ["R5", 5806], ["R6", 5843], ["R7", 5880], ["R8", 5917],
  ["E1", 5705], ["F1", 5740], ["F2", 5760], ["F4", 5800],
];

/**
 * Walksnail Avatar.
 *
 * Caddx publishes "5.725-5.850GHz, 8 channels" and no table. The channel
 * numbers and centres here are Oscar Liang's chart and the IntoFPV frequency
 * thread, which agree with each other and with DJI's original layout (channel
 * 8 is the public channel at 5839). 25 Mbps is 20 MHz; 50 Mbps is 40 MHz on
 * four channels.
 *
 * Race mode puts it on Raceband R1-R8. Nobody publishes its width; it is
 * planned as 20 MHz because race mode locks the link to its standard
 * bitrate, which is the 20 MHz one.
 */
const WALKSNAIL = {
  20: [[1, 5660], [2, 5695], [3, 5735], [4, 5770], [5, 5805], [8, 5839], [6, 5878], [7, 5914]],
  40: [[1, 5695], [2, 5770], [8, 5839], [3, 5878]],
};

/**
 * @typedef {{ id: string, label: string, mhz: number, width: number, analog: boolean, band?: string }} Option
 * @typedef {{ bandwidth?: number, bands?: string[] }} Choice
 * @typedef {{
 *   id: string,
 *   name: string,
 *   short: string,
 *   analog: boolean,
 *   bandwidths: number[],
 *   defaultBandwidth: number,
 *   note?: string,
 *   options: (choice: Choice) => Option[],
 * }} System
 */

/** Factory analog channels. `bands` limits them to what a VTX can select; an empty list means none. */
function analogOptions({ bands } = {}) {
  const allowed = bands ?? BANDS.map((b) => b.letter);
  const out = [];
  for (const b of BANDS) {
    if (!allowed.includes(b.letter)) continue;
    b.freqs.forEach((mhz, i) =>
      out.push({ id: `${b.letter}${i + 1}`, label: `${b.letter}${i + 1}`, mhz, width: ANALOG_WIDTH, analog: true, band: b.letter }),
    );
  }
  return out;
}

const digital = (id, label, mhz, width, band) => ({ id, label, mhz, width, analog: false, ...(band ? { band } : {}) });

function djiSystem(scheme, short) {
  return {
    id: `dji-${scheme.id}`,
    name: scheme.name,
    short,
    analog: false,
    bandwidths: scheme.bandwidths,
    defaultBandwidth: 20,
    note: scheme.note,
    options: ({ bandwidth = 20 } = {}) =>
      djiChannels(scheme, bandwidth).map(({ number, mhz }) => digital(`ch${number}`, `Ch ${number}`, mhz, bandwidth)),
  };
}

const SHORT = { "8ch": "DJI v1 / Vista", o3: "DJI O3", o4: "DJI O4" };

/** @type {System[]} */
export const SYSTEMS = [
  {
    id: "analog",
    name: "Analog",
    short: "Analog",
    analog: true,
    bandwidths: [ANALOG_WIDTH],
    defaultBandwidth: ANALOG_WIDTH,
    options: analogOptions,
  },
  {
    id: "hdzero",
    name: "HDZero",
    short: "HDZero",
    analog: false,
    bandwidths: HDZERO_WIDTHS,
    defaultBandwidth: 27,
    note: "17 MHz is narrow mode, Nano 90 camera at 540p60 only",
    options: ({ bandwidth = 27 } = {}) =>
      HDZERO_CHANNELS.map(([id, mhz]) => digital(id, id, mhz, HDZERO_WIDTHS.includes(bandwidth) ? bandwidth : 27, id[0])),
  },
  {
    id: "walksnail",
    name: "Walksnail Avatar",
    short: "Walksnail",
    analog: false,
    bandwidths: [20, 40],
    defaultBandwidth: 20,
    note: "25 Mbps is 20 MHz, 50 Mbps is 40 MHz",
    options: ({ bandwidth = 20 } = {}) =>
      (WALKSNAIL[bandwidth] ?? WALKSNAIL[20]).map(([n, mhz]) => digital(`ch${n}`, `Ch ${n}`, mhz, WALKSNAIL[bandwidth] ? bandwidth : 20)),
  },
  {
    id: "walksnail-race",
    name: "Walksnail Avatar, race mode",
    short: "Walksnail race",
    analog: false,
    bandwidths: [20],
    defaultBandwidth: 20,
    note: "Raceband. Width not published, planned as 20 MHz",
    options: () => BANDS.find((b) => b.letter === "R").freqs.map((mhz, i) => digital(`R${i + 1}`, `R${i + 1}`, mhz, 20, "R")),
  },
  ...DJI_SCHEMES.map((s) => djiSystem(s, SHORT[s.id])),
];

export const systemById = (id) => SYSTEMS.find((s) => s.id === id);
