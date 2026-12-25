#!/usr/bin/env node
/**
 * Checks on the boot logo tool: `src/lib/bootlogo/`.
 *
 * Four of these matter more than the rest.
 *
 *   1. The badge still matches the artwork. The characters the page writes are
 *      generated from the PNG, so the two can drift apart the day somebody
 *      redraws the badge and regenerates only one. The ink census ties them
 *      together: 2493 black, 5016 white, 13227 transparent is the picture
 *      counted a different way, and nothing else counts the same.
 *
 *   2. The page can only send four MSP commands, one of which writes. This
 *      talks to a stranger's flight controller, so the set of things it can
 *      say is held down by a test rather than by good intentions.
 *
 *   3. An HDZero or DJI quad is refused before a byte is written. Those boards
 *      report a detected OSD device, because the goggles are one, and the
 *      naive check writes 96 characters into a board that holds no font.
 *
 *   4. The address is little endian and the write stops at the first refusal.
 *      Backwards, character 160 becomes 40960, which the firmware takes
 *      without complaint and which nothing can read back to catch.
 *
 * Pure functions and a fake board. No DOM, no serial port, no server.
 *
 *   node scripts/check-boot-logo.mjs
 */

import assert from "node:assert/strict";

import {
  CHAR_BYTES,
  CHAR_HEIGHT,
  CHAR_WIDTH,
  LOGO_CHARS,
  LOGO_HEIGHT,
  LOGO_START,
  LOGO_WIDTH,
  charactersFromImage,
  inkCensus,
  inkOf,
  packCharacter,
  unpackCharacter,
} from "../src/lib/bootlogo/font.mjs";
import { CENSUS, badgeCharacters } from "../src/lib/bootlogo/badge.mjs";
import {
  ALLOWED_COMMANDS,
  Decoder,
  MSP_NAME,
  MSP_OSD_CHAR_WRITE,
  MSP_OSD_CONFIG,
  MSP_REBOOT,
  OSD_FLAGS,
  encode,
  osdKind,
} from "../src/lib/bootlogo/msp.mjs";
import { applyBootLogo, charPayload, writeLogo } from "../src/lib/bootlogo/apply.mjs";

let checks = 0;
function check(name, fn) {
  try {
    const out = fn();
    if (out instanceof Promise) return out.then(() => void checks++).catch(fail(name));
    checks++;
  } catch (err) {
    fail(name)(err);
  }
  return Promise.resolve();
}
function fail(name) {
  return (err) => {
    console.error(`FAIL  ${name}\n      ${err.message}`);
    process.exitCode = 1;
  };
}

/** A board that answers everything, and remembers what it was told. */
function fakeBoard({ flags = OSD_FLAGS.feature | OSD_FLAGS.max7456 | OSD_FLAGS.detected, name = "Budgerigar", refuseAt = null, silentAt = null } = {}) {
  const writes = [];
  let pending = [];
  let charWrites = 0;

  const reply = (cmd, payload = []) => {
    const out = [0x24, 0x4d, 0x3e, payload.length, cmd, ...payload];
    let crc = payload.length ^ cmd;
    for (const b of payload) crc ^= b;
    out.push(crc);
    return out;
  };
  const refusal = (cmd) => {
    const out = [0x24, 0x4d, 0x21, 0, cmd, cmd];
    return out;
  };

  return {
    writes,
    get charWrites() {
      return charWrites;
    },
    async write(bytes) {
      writes.push(Uint8Array.from(bytes));
      const cmd = bytes[4];
      if (cmd === MSP_NAME) pending.push(...reply(cmd, [...Buffer.from(name)]));
      else if (cmd === MSP_OSD_CONFIG) pending.push(...reply(cmd, [flags]));
      else if (cmd === MSP_OSD_CHAR_WRITE) {
        charWrites++;
        if (refuseAt !== null && charWrites === refuseAt) pending.push(...refusal(cmd));
        else if (silentAt !== null && charWrites === silentAt) {
          /* say nothing */
        } else pending.push(...reply(cmd));
      }
      // REBOOT never answers.
    },
    async read() {
      const out = Uint8Array.from(pending);
      pending = [];
      return out;
    },
  };
}

const blank = () => new Array(CHAR_WIDTH * CHAR_HEIGHT).fill("clear");

// --- the artwork ----------------------------------------------------------

await check("the badge is 96 characters of 64 bytes", () => {
  const chars = badgeCharacters();
  assert.equal(chars.length, LOGO_CHARS);
  for (const ch of chars) assert.equal(ch.length, CHAR_BYTES);
});

await check("the badge still matches the artwork it was generated from", () => {
  // If this fails, the PNG and badge.mjs have drifted. Regenerate badge.mjs.
  assert.deepEqual(inkCensus(badgeCharacters()), CENSUS);
  assert.equal(CENSUS.black + CENSUS.white + CENSUS.clear, LOGO_WIDTH * LOGO_HEIGHT);
});

await check("the badge actually draws something", () => {
  // A blank logo would satisfy every structural check above.
  assert.ok(CENSUS.white > 1000, "the badge should be mostly legible ink");
});

// --- the three inks -------------------------------------------------------

await check("only the three colours Configurator allows are inks", () => {
  assert.equal(inkOf(0, 0, 0), "black");
  assert.equal(inkOf(255, 255, 255), "white");
  assert.equal(inkOf(0, 255, 0), "clear");
  assert.equal(inkOf(128, 128, 128), null);
  assert.equal(inkOf(0, 254, 0), null, "nearly green is not green");
});

await check("the first pixel of a byte is the high pair", () => {
  // Low pair instead gives 0x56 and a font that renders as noise.
  const inks = blank();
  inks[0] = "white";
  assert.equal(packCharacter(inks)[0], 0b10_01_01_01);
});

await check("pixels round trip through a character", () => {
  const inks = blank();
  inks[0] = "white";
  inks[1] = "black";
  inks[inks.length - 1] = "white";
  assert.deepEqual(unpackCharacter(packCharacter(inks)), inks);
});

await check("padding bytes stay transparent", () => {
  const bytes = packCharacter(new Array(CHAR_WIDTH * CHAR_HEIGHT).fill("black"));
  for (let i = 54; i < CHAR_BYTES; i++) assert.equal(bytes[i], 0x55, `byte ${i}`);
});

// --- reading an image -----------------------------------------------------

function greenImage(w = LOGO_WIDTH, h = LOGO_HEIGHT) {
  const rgba = new Uint8Array(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    rgba[i * 4 + 1] = 255;
    rgba[i * 4 + 3] = 255;
  }
  return rgba;
}

await check("a correct image yields 96 characters", () => {
  assert.equal(charactersFromImage(greenImage(), LOGO_WIDTH, LOGO_HEIGHT).length, LOGO_CHARS);
});

await check("a wrongly sized image is refused by size", () => {
  assert.throws(() => charactersFromImage(greenImage(10, 10), 10, 10), /288x72/);
});

await check("a stray pixel is refused, and named", () => {
  const rgba = greenImage();
  const px = (1 * LOGO_WIDTH + 5) * 4; // x=5, y=1
  rgba[px] = 128;
  rgba[px + 1] = 128;
  rgba[px + 2] = 128;
  assert.throws(() => charactersFromImage(rgba, LOGO_WIDTH, LOGO_HEIGHT), /at 5,1/);
});

// --- what this page is allowed to say -------------------------------------

await check("the page can send only four commands, one of which writes", () => {
  assert.deepEqual([...ALLOWED_COMMANDS].sort((a, b) => a - b), [MSP_NAME, MSP_REBOOT, MSP_OSD_CONFIG, MSP_OSD_CHAR_WRITE].sort((a, b) => a - b));
  assert.equal(ALLOWED_COMMANDS.length, 4);
  // Anything that writes settings, erases or flashes must not be reachable.
  for (const forbidden of [208 /* MSP_SET_RAW_RC */, 214 /* MSP_SET_MOTOR */, 72 /* MSP_SET_PID */, 250 /* MSP_EEPROM_WRITE */]) {
    assert.ok(!ALLOWED_COMMANDS.includes(forbidden), `command ${forbidden} must not be allowed`);
    assert.throws(() => encode(forbidden), /refusing to send/);
  }
});

await check("a frame is checksummed the way the board expects", () => {
  const frame = encode(MSP_NAME);
  assert.deepEqual([...frame], [0x24, 0x4d, 0x3c, 0, 10, 10]);
});

// --- the write ------------------------------------------------------------

await check("the character address is little endian", () => {
  const payload = charPayload(LOGO_START, new Uint8Array(CHAR_BYTES));
  assert.deepEqual([payload[0], payload[1]], [0xa0, 0x00]);
});

await check("a character payload is two address bytes and sixty four of data", () => {
  // The length is what the firmware picks the address width from, so it is
  // the payload's meaning and not merely its size.
  assert.equal(charPayload(LOGO_START, new Uint8Array(CHAR_BYTES)).length, 66);
});

await check("every character is written, to its own address, in order", async () => {
  const board = fakeBoard();
  const seen = [];
  await writeLogo(board, badgeCharacters(), (done) => seen.push(done));
  assert.equal(board.charWrites, LOGO_CHARS);
  assert.deepEqual(seen, Array.from({ length: LOGO_CHARS }, (_, i) => i + 1));
  const addresses = board.writes
    .filter((w) => w[4] === MSP_OSD_CHAR_WRITE)
    .map((w) => w[5] | (w[6] << 8));
  assert.deepEqual(addresses, Array.from({ length: LOGO_CHARS }, (_, i) => LOGO_START + i));
  assert.equal(addresses.at(-1), 255, "the block ends at the last character");
});

await check("a refused character stops the write", async () => {
  const board = fakeBoard({ refuseAt: 3 });
  await assert.rejects(() => writeLogo(board, badgeCharacters(), () => {}), /refused character 162/);
  assert.equal(board.charWrites, 3, "it must not press on");
});

await check("a board that goes quiet fails rather than reporting success", async () => {
  const board = fakeBoard({ silentAt: 2 });
  await assert.rejects(() => writeLogo(board, badgeCharacters(), () => {}), /stopped answering at character 161/);
});

// --- which quads have a font here at all ----------------------------------

await check("a MAX7456 board is writable", () => {
  // 0x31 is what a real board reported: feature, MAX7456, detected.
  assert.equal(osdKind(0x31), "max7456");
});

await check("an HDZero or DJI quad is not writable, though it reports a detected device", () => {
  const flags = OSD_FLAGS.feature | OSD_FLAGS.mspDevice | OSD_FLAGS.detected;
  assert.ok(flags & OSD_FLAGS.detected, "the trap: detected is set here too");
  assert.equal(osdKind(flags), "goggles");
});

await check("the OSD feature being off beats every other bit", () => {
  assert.equal(osdKind(OSD_FLAGS.max7456 | OSD_FLAGS.detected), "none");
});

await check("a configured but silent chip is not written to", () => {
  assert.equal(osdKind(OSD_FLAGS.feature | OSD_FLAGS.max7456), "silent");
});

await check("a goggle quad is refused before a single byte is written", async () => {
  const board = fakeBoard({ flags: OSD_FLAGS.feature | OSD_FLAGS.mspDevice | OSD_FLAGS.detected });
  await assert.rejects(() => applyBootLogo(board, badgeCharacters()), /nothing here to write/);
  assert.equal(board.charWrites, 0);
});

await check("a whole apply writes, then restarts the board", async () => {
  const board = fakeBoard();
  const steps = [];
  const result = await applyBootLogo(board, badgeCharacters(), { onStep: (s) => steps.push(s) });
  assert.equal(result.kind, "max7456");
  assert.equal(result.craft, "Budgerigar");
  assert.equal(board.charWrites, LOGO_CHARS);
  // The reboot is part of the write: the display stays off without it.
  assert.ok(board.writes.some((w) => w[4] === MSP_REBOOT), "it must restart the board");
  assert.equal(steps.length, 3);
});

// --- the decoder ----------------------------------------------------------

await check("a payload containing frame magic is not mistaken for a header", () => {
  const payload = [...Buffer.from("a$M>bcd")];
  const frame = [0x24, 0x4d, 0x3e, payload.length, MSP_NAME, ...payload];
  let crc = payload.length ^ MSP_NAME;
  for (const b of payload) crc ^= b;
  frame.push(crc);
  const [got] = new Decoder().push(Uint8Array.from(frame));
  assert.deepEqual([...got.payload], payload);
});

await check("a bad checksum is not a frame", () => {
  const frame = [0x24, 0x4d, 0x3e, 0, MSP_NAME, MSP_NAME ^ 0xff];
  assert.deepEqual(new Decoder().push(Uint8Array.from(frame)), []);
});

await check("a frame split across reads still arrives", () => {
  const decoder = new Decoder();
  const frame = [0x24, 0x4d, 0x3e, 1, MSP_NAME, 65, 1 ^ MSP_NAME ^ 65];
  assert.deepEqual(decoder.push(Uint8Array.from(frame.slice(0, 3))), []);
  const got = decoder.push(Uint8Array.from(frame.slice(3)));
  assert.equal(got.length, 1);
  assert.equal(got[0].payload[0], 65);
});

if (process.exitCode) {
  console.error(`\nboot logo: ${checks} checks passed before the failure above`);
} else {
  console.log(`boot logo: ${checks} checks passed`);
}
