/**
 * The OSD font, and the startup screen hiding inside it.
 *
 * Betaflight stores no boot logo image. `osdDrawLogo()` reads 96 *font
 * characters*, 160 through 255, and lays them out 24 across and 4 down. So the
 * startup screen is a block of glyphs inside the font, and putting the club
 * badge there means writing glyphs. No firmware is involved and none can be:
 * the firmware decides only where those 96 characters land.
 *
 * That settles the canvas. One analog character is 12x18 pixels, so the logo
 * is 288x72 and nothing else.
 *
 * A MAX7456 character stores two bits per pixel and one of the four values is
 * spare, so there are three inks and no grey: black, white, transparent. No
 * grey means no antialiasing, which is why the badge on this page is a
 * purpose-drawn mark rather than the round badge shrunk down.
 *
 * Pure functions. No DOM, no serial port, so `scripts/check-boot-logo.mjs`
 * runs the lot in node.
 */

/** Pixels across one character. */
export const CHAR_WIDTH = 12;
/** Pixels down one character. */
export const CHAR_HEIGHT = 18;
/** Bytes a character takes in a font file and on the wire. */
export const CHAR_BYTES = 64;
/** Of those, the ones that hold pixels: 12 * 18 at two bits each. */
export const VISIBLE_BYTES = (CHAR_WIDTH * CHAR_HEIGHT * 2) / 8;

/** The first character of the startup screen, from `osdDrawLogo()`. */
export const LOGO_START = 160;
/** Characters across the startup screen. */
export const LOGO_COLS = 24;
/** Characters down it. */
export const LOGO_ROWS = 4;
/** And so how many there are. */
export const LOGO_CHARS = LOGO_COLS * LOGO_ROWS;

/** The image size those characters imply, and the only size that is accepted. */
export const LOGO_WIDTH = LOGO_COLS * CHAR_WIDTH;
/** As above, downwards. */
export const LOGO_HEIGHT = LOGO_ROWS * CHAR_HEIGHT;

/**
 * The two-bit value of each ink.
 *
 * `11` also reads as transparent and does occur in fonts in the wild, but
 * nothing here ever writes it.
 */
export const INK = { black: 0b00, white: 0b10, clear: 0b01 };

/**
 * Which ink a colour is, or null if it is none of them.
 *
 * These three exact colours are Betaflight Configurator's rule, not ours
 * (`MCM_COLORMAP` in its `LogoManager.js`), and it refuses a whole image over
 * one pixel that is not among them. Matching the rule means a logo that works
 * here is one Configurator would also have taken, and the other way round.
 */
export function inkOf(r, g, b) {
  if (r === 0 && g === 0 && b === 0) return "black";
  if (r === 255 && g === 255 && b === 255) return "white";
  if (r === 0 && g === 255 && b === 0) return "clear";
  return null;
}

/**
 * Pack 216 inks into one character.
 *
 * The first pixel of a byte is the HIGH pair. Packing it into the low pair
 * instead still produces a complete, plausible font, which renders as noise.
 */
export function packCharacter(inks) {
  if (inks.length !== CHAR_WIDTH * CHAR_HEIGHT) {
    throw new Error(`a character is ${CHAR_WIDTH * CHAR_HEIGHT} pixels, got ${inks.length}`);
  }
  // 0x55 is four transparent pixels, which is what the padding bytes hold.
  const bytes = new Uint8Array(CHAR_BYTES).fill(0x55);
  inks.forEach((ink, i) => {
    const shift = 6 - 2 * (i % 4);
    bytes[i >> 2] = (bytes[i >> 2] & ~(0b11 << shift)) | (INK[ink] << shift);
  });
  return bytes;
}

/** The inks back out of a character, in reading order. */
export function unpackCharacter(bytes) {
  const inks = [];
  for (let i = 0; i < CHAR_WIDTH * CHAR_HEIGHT; i++) {
    const pair = (bytes[i >> 2] >> (6 - 2 * (i % 4))) & 0b11;
    inks.push(pair === INK.black ? "black" : pair === INK.white ? "white" : "clear");
  }
  return inks;
}

/**
 * Turn a logo image into the 96 characters the startup screen is drawn from.
 *
 * `rgba` is what a canvas gives you: four bytes per pixel in reading order.
 * Alpha is ignored rather than composited, because a logo has no partial
 * coverage to composite and a half-transparent pixel is a mistake, not a
 * value.
 *
 * Throws with the coordinates of the first pixel that is not one of the three
 * inks, because "somewhere in this picture is a grey pixel" is not something
 * anyone can act on.
 */
export function charactersFromImage(rgba, width, height) {
  if (width !== LOGO_WIDTH || height !== LOGO_HEIGHT) {
    throw new Error(
      `that image is ${width}x${height}. A boot logo has to be exactly ${LOGO_WIDTH}x${LOGO_HEIGHT}, ` +
        `which is ${LOGO_COLS} characters across and ${LOGO_ROWS} down.`,
    );
  }

  const characters = [];
  // Across then down, the order osdDrawLogo() reads them in.
  for (let row = 0; row < LOGO_ROWS; row++) {
    for (let col = 0; col < LOGO_COLS; col++) {
      const inks = [];
      for (let y = 0; y < CHAR_HEIGHT; y++) {
        for (let x = 0; x < CHAR_WIDTH; x++) {
          const px = ((row * CHAR_HEIGHT + y) * width + col * CHAR_WIDTH + x) * 4;
          const ink = inkOf(rgba[px], rgba[px + 1], rgba[px + 2]);
          if (ink === null) {
            const at = `${col * CHAR_WIDTH + x},${row * CHAR_HEIGHT + y}`;
            throw new Error(
              `the pixel at ${at} is rgb(${rgba[px]},${rgba[px + 1]},${rgba[px + 2]}). ` +
                `A boot logo may only use black, white and #00FF00 for the see-through parts. ` +
                `A soft edge from resizing is the usual cause.`,
            );
          }
          inks.push(ink);
        }
      }
      characters.push(packCharacter(inks));
    }
  }
  return characters;
}

/** How many pixels of each ink a set of characters holds. */
export function inkCensus(characters) {
  const census = { black: 0, white: 0, clear: 0 };
  for (const ch of characters) {
    for (const ink of unpackCharacter(ch)) census[ink] += 1;
  }
  return census;
}
