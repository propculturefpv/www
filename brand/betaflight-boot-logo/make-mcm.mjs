#!/usr/bin/env node
/**
 * Merge the Prop Culture boot logo into a Betaflight analog OSD font.
 *
 * You do not need this to use the logo. Betaflight Configurator can take
 * boot-logo-analog.png directly, under OSD, Font Manager, Upload Custom Logo,
 * and it does the same merge in the browser. This is here for when you want the
 * merged font as a file: to keep a copy of exactly what you flashed, to flash
 * several craft without repeating the upload, or to diff two fonts.
 *
 * It only ever touches characters 160 to 255, which is the block Betaflight
 * draws its startup screen from. Every other character in the base font is
 * copied through byte for byte, so the font keeps whatever shapes it came with.
 *
 * The base font is yours to supply, and nothing in this repository ships one.
 * Betaflight Configurator keeps its fonts in resources/osd/, and the one you
 * want is the one you already run on the craft. Pick the wrong one and the logo
 * will be right while every other glyph changes.
 *
 *   node make-mcm.mjs --base ~/.../resources/osd/1/default.mcm \
 *                     --out  propculture-default.mcm
 *
 * Pass --preview out.png to read the finished font back and draw its startup
 * screen, which is the only check that covers the whole round trip.
 *
 * On the MCM format, taken from the MAX7456 and confirmed against the stock
 * fonts: a file is the line MAX7456 followed by 16384 lines of eight ones and
 * zeroes, one line per byte, 64 bytes per character, 256 characters. A
 * character is 12 by 18 pixels at two bits each, so 54 of its 64 bytes carry
 * pixels and the last 10 are padding. The two bit values are 00 black, 10
 * white, 01 and 11 transparent, read most significant pair first, four pixels
 * to a byte.
 */

import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const HERE = path.dirname(fileURLToPath(import.meta.url));

const TILES_H = 24;
const TILES_V = 4;
const CHAR_W = 12;
const CHAR_H = 18;
const BYTES_PER_CHAR = 64;
const NCHARS = 256;
const LOGO_START = 160; // osdDrawLogo() starts here; see osd.c

const BLACK = "00";
const WHITE = "10";
const CLEAR = "01";

/** The colours Configurator accepts, and what each becomes in the font. */
const COLOURS = new Map([
    ["0-0-0", BLACK],
    ["255-255-255", WHITE],
    ["0-255-0", CLEAR],
]);

function parseArgs(argv) {
    const args = { logo: path.join(HERE, "boot-logo-analog.png") };
    for (let i = 2; i < argv.length; i += 2) {
        const key = argv[i].replace(/^--/, "");
        if (!argv[i].startsWith("--") || argv[i + 1] === undefined) {
            throw new Error(`bad argument: ${argv[i]}`);
        }
        args[key] = argv[i + 1];
    }
    return args;
}

/** Read the logo image as one tile per character, each a flat array of pixels. */
async function readLogo(file) {
    const { data, info } = await sharp(file)
        .removeAlpha()
        .raw()
        .toBuffer({ resolveWithObject: true });

    const wantW = CHAR_W * TILES_H;
    const wantH = CHAR_H * TILES_V;
    if (info.width !== wantW || info.height !== wantH) {
        throw new Error(`logo is ${info.width}x${info.height}, expected ${wantW}x${wantH}`);
    }

    const at = (x, y) => {
        const i = (y * info.width + x) * info.channels;
        const key = `${data[i]}-${data[i + 1]}-${data[i + 2]}`;
        const bits = COLOURS.get(key);
        if (!bits) {
            throw new Error(
                `pixel ${x},${y} is rgb(${key.replace(/-/g, ",")}); ` +
                    `only black, white and #00FF00 are allowed`,
            );
        }
        return bits;
    };

    // Characters run left to right then top to bottom, the order osdDrawLogo reads.
    const tiles = [];
    for (let row = 0; row < TILES_V; row++) {
        for (let col = 0; col < TILES_H; col++) {
            let bits = "";
            for (let y = 0; y < CHAR_H; y++) {
                for (let x = 0; x < CHAR_W; x++) {
                    bits += at(col * CHAR_W + x, row * CHAR_H + y);
                }
            }
            tiles.push(bits);
        }
    }
    return tiles;
}

/** One character's worth of bits as its 64 lines of eight. */
function toLines(bits) {
    const padded = bits + CLEAR.repeat((BYTES_PER_CHAR * 8 - bits.length) / 2);
    const lines = [];
    for (let i = 0; i < padded.length; i += 8) {
        lines.push(padded.slice(i, i + 8));
    }
    return lines;
}

async function readBase(file) {
    const lines = (await readFile(file, "utf8")).split(/\r?\n/).filter((l) => l.length > 0);
    if (lines[0] !== "MAX7456") {
        throw new Error(`${file} does not start with MAX7456`);
    }
    const body = lines.slice(1);
    if (body.length !== NCHARS * BYTES_PER_CHAR) {
        throw new Error(`${file} has ${body.length} byte lines, expected ${NCHARS * BYTES_PER_CHAR}`);
    }
    return body;
}

/** Draw a font's startup screen, so the result can be looked at. */
async function drawPreview(body, file) {
    const w = CHAR_W * TILES_H;
    const h = CHAR_H * TILES_V;
    const px = Buffer.alloc(w * h * 3);
    for (let i = 0; i < px.length; i += 3) {
        px[i] = 110;
        px[i + 1] = 110;
        px[i + 2] = 110; // stand-in for video behind the OSD
    }
    for (let n = 0; n < TILES_H * TILES_V; n++) {
        const addr = LOGO_START + n;
        const bits = body.slice(addr * BYTES_PER_CHAR, (addr + 1) * BYTES_PER_CHAR).join("");
        const col = n % TILES_H;
        const row = Math.floor(n / TILES_H);
        for (let y = 0; y < CHAR_H; y++) {
            for (let x = 0; x < CHAR_W; x++) {
                const pair = bits.slice((y * CHAR_W + x) * 2, (y * CHAR_W + x) * 2 + 2);
                if (pair !== BLACK && pair !== WHITE) continue;
                const v = pair === WHITE ? 255 : 0;
                const i = ((row * CHAR_H + y) * w + col * CHAR_W + x) * 3;
                px[i] = px[i + 1] = px[i + 2] = v;
            }
        }
    }
    await sharp(px, { raw: { width: w, height: h, channels: 3 } }).png().toFile(file);
}

async function main() {
    const args = parseArgs(process.argv);
    if (!args.base || !args.out) {
        console.error("usage: node make-mcm.mjs --base <font.mcm> --out <font.mcm> [--logo x.png] [--preview x.png]");
        process.exit(2);
    }

    const tiles = await readLogo(args.logo);
    const body = await readBase(args.base);

    tiles.forEach((bits, n) => {
        const addr = LOGO_START + n;
        toLines(bits).forEach((line, i) => {
            body[addr * BYTES_PER_CHAR + i] = line;
        });
    });

    await writeFile(args.out, ["MAX7456", ...body].join("\n") + "\n");
    console.log(`wrote ${args.out} (characters ${LOGO_START}-${LOGO_START + tiles.length - 1} replaced)`);

    if (args.preview) {
        await drawPreview(await readBase(args.out), args.preview);
        console.log(`wrote ${args.preview}`);
    }
}

main().catch((err) => {
    console.error(err.message);
    process.exit(1);
});
