/**
 * Writing the startup screen to a board.
 *
 * Generic over the transport, which is an object with `write(bytes)` and
 * `read(timeoutMs)`. The browser hands it a Web Serial port; the check hands
 * it a fake board. So the sequence that runs against a pilot's quad is the
 * same code the check exercises, rather than a cousin of it.
 *
 * Four facts shape this, all of them read out of Betaflight rather than
 * guessed:
 *
 *   Only characters 160 to 255 are written. MSP_OSD_CHAR_WRITE carries one
 *   character and its address, so every other glyph on the quad is left alone.
 *   Betaflight Configurator uploads all 256 and so has to be told which base
 *   font you meant; get that wrong and your whole OSD changes at once. Here
 *   there is no base font to get wrong.
 *
 *   The board stalls on every character. max7456WriteNvm() pushes 54 bytes at
 *   the chip and then waits about 12ms for the burn, inside the MSP handler.
 *   So characters go one at a time, each waiting for its reply.
 *
 *   The OSD goes blank partway and stays blank. That same function disables
 *   the display, and nothing clears the flag but a reset. The reboot at the
 *   end is part of the write, not a courtesy.
 *
 *   Nothing can be read back. MSP_OSD_CHAR_READ has a number, 86, and no
 *   implementation, so no tool on earth can read a font off a board. There is
 *   no verification step to write and claiming one would be a lie.
 */

import { CHAR_BYTES, LOGO_CHARS, LOGO_START } from "./font.mjs";
import { Decoder, MSP_NAME, MSP_OSD_CHAR_WRITE, MSP_OSD_CONFIG, MSP_REBOOT, encode, osdKind } from "./msp.mjs";

/** How long one character gets. The NVM burn is ~12ms; the rest is slack. */
const CHAR_TIMEOUT_MS = 2000;
/** Questions answer fast or not at all. */
const ASK_TIMEOUT_MS = 1500;

/**
 * The payload of one character write: a 16 bit address, then all 64 bytes.
 *
 * That shape is the only unambiguous one. Betaflight picks the address width
 * from the payload length, and 54 bytes behind a 16 bit address is the same
 * length as 64 behind an 8 bit one. The chip stores the first 54 either way.
 *
 * The address is little endian. Backwards, 160 becomes 40960, which the
 * firmware accepts without complaint and which no read back can catch.
 */
export function charPayload(address, character) {
  if (character.length !== CHAR_BYTES) {
    throw new Error(`a character is ${CHAR_BYTES} bytes, got ${character.length}`);
  }
  const payload = new Uint8Array(2 + CHAR_BYTES);
  payload[0] = address & 0xff;
  payload[1] = (address >> 8) & 0xff;
  payload.set(character, 2);
  return payload;
}

/** Send one command and wait for the one frame it answers with. */
async function ask(transport, cmd, payload, timeoutMs) {
  await transport.write(encode(cmd, payload));
  const decoder = new Decoder();
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const left = deadline - Date.now();
    if (left <= 0) return null;
    const chunk = await transport.read(left);
    if (chunk && chunk.length) {
      const frames = decoder.push(chunk);
      const match = frames.find((f) => f.cmd === cmd);
      if (match) return match;
    }
  }
}

/** Craft name, or null if the board does not say. */
export async function readCraftName(transport) {
  const frame = await ask(transport, MSP_NAME, undefined, ASK_TIMEOUT_MS);
  if (!frame || frame.error) return null;
  const name = new TextDecoder().decode(frame.payload).replace(/\0/g, "").trim();
  return name || null;
}

/** What kind of OSD this board has, which decides whether to write at all. */
export async function readOsdKind(transport) {
  const frame = await ask(transport, MSP_OSD_CONFIG, undefined, ASK_TIMEOUT_MS);
  if (!frame || frame.error || frame.payload.length === 0) return null;
  return osdKind(frame.payload[0]);
}

/**
 * Write the startup screen, one character at a time.
 *
 * Stops at the first character the board does not acknowledge rather than
 * pressing on, because a half written logo with a confident "done" is worse
 * than a clear failure partway.
 */
export async function writeLogo(transport, characters, onProgress = () => {}) {
  if (characters.length !== LOGO_CHARS) {
    throw new Error(`a startup screen is ${LOGO_CHARS} characters, got ${characters.length}`);
  }
  for (let i = 0; i < characters.length; i++) {
    const address = LOGO_START + i;
    const frame = await ask(
      transport,
      MSP_OSD_CHAR_WRITE,
      charPayload(address, characters[i]),
      CHAR_TIMEOUT_MS,
    );
    if (!frame) throw new Error(`the board stopped answering at character ${address}`);
    if (frame.error) throw new Error(`the board refused character ${address}`);
    onProgress(i + 1, characters.length);
  }
}

/** Restart the board, which is the only thing that brings the display back. */
export async function reboot(transport) {
  await transport.write(encode(MSP_REBOOT));
}

/**
 * The whole job: look at the board, refuse if it has no font, write, restart.
 *
 * Returns what happened so the page can say it, rather than printing.
 */
export async function applyBootLogo(transport, characters, { onProgress = () => {}, onStep = () => {} } = {}) {
  onStep("Asking the board what it is");
  const craft = await readCraftName(transport);
  const kind = await readOsdKind(transport);
  if (kind === null) {
    throw new Error(
      "The board did not answer. If Betaflight Configurator is open in another tab it is holding " +
        "the port; close the tab and try again.",
    );
  }
  if (kind !== "max7456" && kind !== "frsky") {
    const err = new Error("nothing here to write");
    err.kind = kind;
    throw err;
  }

  onStep("Writing the logo");
  await writeLogo(transport, characters, onProgress);

  onStep("Restarting the board");
  await reboot(transport);
  return { craft, kind };
}
