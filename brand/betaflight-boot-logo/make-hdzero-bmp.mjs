#!/usr/bin/env node
/**
 * Merge the Prop Culture boot logo into an HDZero goggle OSD font.
 *
 * HDZero fonts live on the goggles, not on the craft, so this is the half of
 * the job the flight controller never sees. The goggles draw the startup screen
 * from the same characters 160 to 255 that analog uses, but their font is a
 * plain 24 bit BMP sheet, 16 characters across and 32 down, and it is in full
 * colour. So the HD logo is not the analog one in white; it is the identity's
 * own colours, which is what boot-logo-hd.png already is.
 *
 * Two sizes, because the goggles pick a font by the video mode:
 *
 *   720p   characters 24x36   sheet 384x1152    boot-logo-hd.png      576x144
 *   1080p  characters 36x54   sheet 576x1728    boot-logo-hd-fhd.png  864x216
 *
 * The base font is yours to supply. Take the one already on the goggles so the
 * other 416 characters stay the ones you are used to reading. Only the 96
 * characters of the logo are touched, and the file is edited in place rather
 * than re-encoded, so every byte outside those characters survives exactly,
 * header and all.
 *
 *   node make-hdzero-bmp.mjs --base BTFL_000.bmp     --out BTFL_000.bmp
 *   node make-hdzero-bmp.mjs --base BTFL_FHD_000.bmp --out BTFL_FHD_000.bmp
 *
 * The logo image is chosen from the base font's character size, so there is
 * nothing to get the wrong way round. Pass --preview out.png to read the
 * finished font back and draw its startup screen from it.
 *
 * Grey is not a colour here. HDZero keys its OSD out on #7F7F7F, which is what
 * their own fonts use as background and what the goggles clear the OSD layer
 * to, so every pixel of that grey is a hole you see video through.
 */

import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const HERE = path.dirname(fileURLToPath(import.meta.url));

const TILES_H = 24;
const TILES_V = 4;
const SHEET_COLS = 16; // OSD_HNUM
const SHEET_ROWS = 32; // OSD_VNUM
const LOGO_START = 160;

/** Character sizes the goggles know about, and the logo art for each. */
const MODES = [
    { name: "720p", cw: 24, ch: 36, logo: "boot-logo-hd.png" },
    { name: "1080p", cw: 36, ch: 54, logo: "boot-logo-hd-fhd.png" },
];

function parseArgs(argv) {
    const args = {};
    for (let i = 2; i < argv.length; i += 2) {
        if (!argv[i].startsWith("--") || argv[i + 1] === undefined) {
            throw new Error(`bad argument: ${argv[i]}`);
        }
        args[argv[i].replace(/^--/, "")] = argv[i + 1];
    }
    return args;
}

/**
 * Just enough BMP to edit one in place.
 *
 * The goggles read these with their own loader, which assumes 24 bits per
 * pixel and no compression and would quietly render nonsense given anything
 * else, so both are checked rather than converted.
 */
function openBmp(buf) {
    if (buf.toString("latin1", 0, 2) !== "BM") {
        throw new Error("not a BMP");
    }
    const offset = buf.readUInt32LE(10);
    const width = buf.readInt32LE(18);
    const height = buf.readInt32LE(22);
    const bits = buf.readUInt16LE(28);
    const compression = buf.readUInt32LE(30);
    if (bits !== 24 || compression !== 0) {
        throw new Error(`need an uncompressed 24 bit BMP, got ${bits} bit, compression ${compression}`);
    }
    // Rows are padded to four bytes, and a positive height means the first row
    // in the file is the bottom one.
    const stride = (width * 3 + 3) & ~3;
    const bottomUp = height > 0;
    const rows = Math.abs(height);

    const at = (x, y) => offset + (bottomUp ? rows - 1 - y : y) * stride + x * 3;
    return {
        width,
        height: rows,
        get(x, y) {
            const i = at(x, y);
            return [buf[i + 2], buf[i + 1], buf[i]]; // stored BGR
        },
        set(x, y, [r, g, b]) {
            const i = at(x, y);
            buf[i] = b;
            buf[i + 1] = g;
            buf[i + 2] = r;
        },
    };
}

/**
 * Where a character sits on the sheet, in ordinary top-left coordinates.
 *
 * Most sheets pack the characters edge to edge. Some are drawn with a six pixel
 * gutter around and between them (the goggles' OSD_BOUNDRY_1), and the two are
 * told apart by the width, which is the same test the goggles make.
 */
function sheetLayout(bmp, cw, ch) {
    for (const gutter of [0, 6]) {
        if (bmp.width === (cw + gutter) * SHEET_COLS + gutter) {
            if (bmp.height !== (ch + gutter) * SHEET_ROWS + gutter) break;
            return (index) => {
                const col = index % SHEET_COLS;
                const row = Math.floor(index / SHEET_COLS);
                return [gutter + col * (cw + gutter), gutter + row * (ch + gutter)];
            };
        }
    }
    throw new Error(`${bmp.width}x${bmp.height} is not a ${cw}x${ch} character sheet`);
}

/** Work out which video mode a base font is, from its size alone. */
function detectMode(bmp) {
    for (const mode of MODES) {
        for (const gutter of [0, 6]) {
            if (
                bmp.width === (mode.cw + gutter) * SHEET_COLS + gutter &&
                bmp.height === (mode.ch + gutter) * SHEET_ROWS + gutter
            ) {
                return mode;
            }
        }
    }
    throw new Error(`${bmp.width}x${bmp.height} matches no known HDZero font size`);
}

async function readLogo(file, cw, ch) {
    const { data, info } = await sharp(file).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    const wantW = cw * TILES_H;
    const wantH = ch * TILES_V;
    if (info.width !== wantW || info.height !== wantH) {
        throw new Error(`${path.basename(file)} is ${info.width}x${info.height}, expected ${wantW}x${wantH}`);
    }
    return {
        get(x, y) {
            const i = (y * info.width + x) * info.channels;
            return [data[i], data[i + 1], data[i + 2]];
        },
    };
}

async function drawPreview(bmp, mode, file) {
    const place = sheetLayout(bmp, mode.cw, mode.ch);
    const w = mode.cw * TILES_H;
    const h = mode.ch * TILES_V;
    const px = Buffer.alloc(w * h * 3);
    for (let n = 0; n < TILES_H * TILES_V; n++) {
        const [sx, sy] = place(LOGO_START + n);
        const dx = (n % TILES_H) * mode.cw;
        const dy = Math.floor(n / TILES_H) * mode.ch;
        for (let y = 0; y < mode.ch; y++) {
            for (let x = 0; x < mode.cw; x++) {
                const [r, g, b] = bmp.get(sx + x, sy + y);
                const i = ((dy + y) * w + dx + x) * 3;
                px[i] = r;
                px[i + 1] = g;
                px[i + 2] = b;
            }
        }
    }
    await sharp(px, { raw: { width: w, height: h, channels: 3 } }).png().toFile(file);
}

async function main() {
    const args = parseArgs(process.argv);
    if (!args.base || !args.out) {
        console.error("usage: node make-hdzero-bmp.mjs --base <font.bmp> --out <font.bmp> [--logo x.png] [--preview x.png]");
        process.exit(2);
    }

    const buf = await readFile(args.base);
    const bmp = openBmp(buf);
    const mode = detectMode(bmp);
    const logo = await readLogo(args.logo ?? path.join(HERE, mode.logo), mode.cw, mode.ch);
    const place = sheetLayout(bmp, mode.cw, mode.ch);

    for (let n = 0; n < TILES_H * TILES_V; n++) {
        const [sx, sy] = place(LOGO_START + n);
        const lx = (n % TILES_H) * mode.cw;
        const ly = Math.floor(n / TILES_H) * mode.ch;
        for (let y = 0; y < mode.ch; y++) {
            for (let x = 0; x < mode.cw; x++) {
                bmp.set(sx + x, sy + y, logo.get(lx + x, ly + y));
            }
        }
    }

    await writeFile(args.out, buf);
    console.log(`wrote ${args.out} (${mode.name}, characters ${LOGO_START}-${LOGO_START + 95} replaced)`);

    if (args.preview) {
        await drawPreview(openBmp(await readFile(args.out)), mode, args.preview);
        console.log(`wrote ${args.preview}`);
    }
}

main().catch((err) => {
    console.error(err.message);
    process.exit(1);
});
