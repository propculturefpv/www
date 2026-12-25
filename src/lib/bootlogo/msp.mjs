/**
 * Just enough MSP to write a font, and nothing else.
 *
 * MSP v1 is `$M<`, a length byte, a command byte, the payload, then an XOR
 * checksum over everything after the `<`. The board answers with the same
 * shape and `>`, or with `!` when it understood the framing and refused the
 * command.
 *
 * Deliberately small. This page sends exactly one command that writes
 * (`OSD_CHAR_WRITE`), one that restarts the board, and two that only ask
 * questions. Anything else belongs somewhere else.
 */

/** Craft name. */
export const MSP_NAME = 10;
/** Restart the board. No reply comes back. */
export const MSP_REBOOT = 68;
/** What the board has to draw an OSD with. */
export const MSP_OSD_CONFIG = 84;
/** Write one font character. The only write on this page. */
export const MSP_OSD_CHAR_WRITE = 87;

/** The commands this module will send, and nothing outside it. */
export const ALLOWED_COMMANDS = [MSP_NAME, MSP_REBOOT, MSP_OSD_CONFIG, MSP_OSD_CHAR_WRITE];

/** Frame a request. */
export function encode(cmd, payload = new Uint8Array(0)) {
  if (!ALLOWED_COMMANDS.includes(cmd)) {
    throw new Error(`refusing to send MSP command ${cmd}: not one this page is allowed to send`);
  }
  if (payload.length > 255) {
    throw new Error("MSP v1 carries at most 255 payload bytes");
  }
  const out = new Uint8Array(6 + payload.length);
  out[0] = 0x24; // $
  out[1] = 0x4d; // M
  out[2] = 0x3c; // <
  out[3] = payload.length;
  out[4] = cmd;
  out.set(payload, 5);
  let crc = out[3] ^ out[4];
  for (const b of payload) crc ^= b;
  out[out.length - 1] = crc;
  return out;
}

/**
 * Pull whole frames out of a byte stream.
 *
 * A scanner that hunted for `$M` from the left would lock onto one that
 * happened to fall inside a payload and return a short, wrong frame. This
 * walks the length field instead.
 */
export class Decoder {
  constructor() {
    this.buf = [];
  }

  push(bytes) {
    for (const b of bytes) this.buf.push(b);
    const frames = [];
    for (;;) {
      while (this.buf.length >= 3 && !(this.buf[0] === 0x24 && this.buf[1] === 0x4d)) {
        this.buf.shift();
      }
      if (this.buf.length < 6) break;
      const size = this.buf[3];
      if (this.buf.length < 6 + size) break;
      const direction = this.buf[2];
      const cmd = this.buf[4];
      const payload = Uint8Array.from(this.buf.slice(5, 5 + size));
      const crc = this.buf[5 + size];
      let want = size ^ cmd;
      for (const b of payload) want ^= b;
      this.buf.splice(0, 6 + size);
      if (crc !== want) continue;
      frames.push({ cmd, payload, error: direction === 0x21 /* ! */ });
    }
    return frames;
  }
}

/**
 * Flags in the MSP_OSD_CONFIG reply, from Betaflight's `src/main/msp/msp.c`.
 */
export const OSD_FLAGS = {
  feature: 1 << 0,
  frskyOsd: 1 << 3,
  max7456: 1 << 4,
  detected: 1 << 5,
  mspDevice: 1 << 6,
};

/**
 * What kind of OSD a board has, from its flag byte.
 *
 * The trap worth naming: `detected` is set for an MSP displayport too. A check
 * that looked only for it would cheerfully write 96 characters into an HDZero
 * or DJI craft, which holds no font on the flight controller at all. So the
 * chip bits decide, and `detected` only says whether the chip answered.
 */
export function osdKind(flags) {
  if (!(flags & OSD_FLAGS.feature)) return "none";
  if (flags & OSD_FLAGS.max7456) return flags & OSD_FLAGS.detected ? "max7456" : "silent";
  if (flags & OSD_FLAGS.frskyOsd) return flags & OSD_FLAGS.detected ? "frsky" : "silent";
  if (flags & OSD_FLAGS.mspDevice) return "goggles";
  return "none";
}

/** Something a pilot can act on, for each kind. */
export function osdExplanation(kind) {
  switch (kind) {
    case "max7456":
      return "MAX7456 found and answering.";
    case "frsky":
      return "FrSky OSD found and answering.";
    case "goggles":
      return (
        "This quad draws its OSD in the goggles (HDZero, Walksnail or DJI), so there is no font " +
        "on the flight controller to write. Download the goggle files below instead."
      );
    case "silent":
      return "There is an OSD chip configured but it is not answering. Worth checking before writing to it.";
    default:
      return "This board reports no OSD at all.";
  }
}
