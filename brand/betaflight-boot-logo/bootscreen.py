#!/usr/bin/env python3
"""Draw a whole Betaflight startup screen from a finished font.

The other previews here show the logo on its own. This one shows what you will
actually be looking at: the logo in its place on the OSD canvas, with the
firmware version and the menu hints beside it, every one of those pixels read
back out of a merged .mcm rather than drawn from the artwork. If the font is
wrong, this is where you see it, and seeing it costs nothing compared to
flashing a board and plugging in a pack.

Positions are taken from osdCompleteInitialization() in src/main/osd/osd.c and
are not arbitrary: the logo goes 24 characters wide and 4 tall at
(midCol - 12, midRow - 5), the version string sits at (midCol + 12 - len,
midRow), and the three menu hints run below it. An analog canvas is 30
characters across and 13 down on NTSC, 16 down on PAL. The whole thing holds
for four seconds and then the normal OSD replaces it.

    python3 bootscreen.py --font propculture-default.mcm --out bootscreen.png

Give it --background with a still from your own footage to see the logo over
something other than a flat colour, which is the only honest way to judge
whether the black outline is doing its job.
"""

import argparse
import pathlib
import sys

from PIL import Image

CHAR_W, CHAR_H = 12, 18
BYTES_PER_CHAR = 64
BLACK, WHITE, CLEAR = 0, 1, 2

COLS = 30
ROWS = {"ntsc": 13, "pal": 16}

LOGO_START = 160
LOGO_COLS, LOGO_ROWS = 24, 4

# From src/main/cms/cms.h
HELP = ("MENU:THR MID", "+ YAW LEFT", "+ PITCH UP")


def read_mcm(path):
    """Unpack a font into one list of pixel values per character."""
    lines = [l.strip() for l in open(path) if l.strip()]
    if lines[0] != "MAX7456":
        sys.exit(f"{path} does not start with MAX7456")
    body = lines[1:]
    glyphs = []
    for c in range(256):
        bits = "".join(body[c * BYTES_PER_CHAR : (c + 1) * BYTES_PER_CHAR])
        glyphs.append(
            [
                BLACK if bits[i * 2 : i * 2 + 2] == "00" else WHITE if bits[i * 2 : i * 2 + 2] == "10" else CLEAR
                for i in range(CHAR_W * CHAR_H)
            ]
        )
    return glyphs


class Screen:
    """A grid of character codes, the way the firmware thinks about the OSD."""

    def __init__(self, cols, rows):
        self.cols, self.rows = cols, rows
        self.cells = [[None] * cols for _ in range(rows)]

    def put(self, x, y, code):
        if 0 <= x < self.cols and 0 <= y < self.rows:
            self.cells[y][x] = code

    def write(self, x, y, text):
        for i, ch in enumerate(text):
            self.put(x + i, y, ord(ch))

    def logo(self, x, y):
        code = LOGO_START
        for r in range(LOGO_ROWS):
            for c in range(LOGO_COLS):
                if code <= 255:
                    self.put(x + c, y + r, code)
                    code += 1

    def render(self, glyphs, background):
        """Paint the grid over a background. Transparent pixels are left alone,
        which is the whole point: on the craft they are the camera."""
        img = background.convert("RGB").copy()
        px = img.load()
        for ry in range(self.rows):
            for rx in range(self.cols):
                code = self.cells[ry][rx]
                if code is None:
                    continue
                glyph = glyphs[code]
                for y in range(CHAR_H):
                    for x in range(CHAR_W):
                        v = glyph[y * CHAR_W + x]
                        if v != CLEAR:
                            px[rx * CHAR_W + x, ry * CHAR_H + y] = (255, 255, 255) if v == WHITE else (0, 0, 0)
        return img


def boot_screen(rows, version):
    s = Screen(COLS, rows)
    mid_row, mid_col = rows // 2, COLS // 2
    s.logo(mid_col - LOGO_COLS // 2, mid_row - 5)
    v = f"V{version}".upper()
    s.write(mid_col + 12 - (len(v) + 1), mid_row, v)
    s.write(mid_col - 8, mid_row + 2, HELP[0])
    s.write(mid_col - 4, mid_row + 3, HELP[1])
    s.write(mid_col - 4, mid_row + 4, HELP[2])
    return s


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--font", required=True, help="a merged .mcm from make-mcm.mjs")
    ap.add_argument("--out", required=True)
    ap.add_argument("--background", help="a still to draw the OSD over")
    ap.add_argument("--video-system", choices=sorted(ROWS), default="ntsc")
    ap.add_argument("--version", default="4.5.0", help="firmware version to show")
    ap.add_argument("--scale", type=int, default=3, help="whole number zoom, nearest neighbour")
    args = ap.parse_args()

    rows = ROWS[args.video_system]
    size = (COLS * CHAR_W, rows * CHAR_H)

    if args.background:
        bg = Image.open(args.background).convert("RGB")
        # Fill the canvas without distorting it: crop to shape, then scale.
        want = size[0] / size[1]
        have = bg.width / bg.height
        if have > want:
            w = int(bg.height * want)
            bg = bg.crop(((bg.width - w) // 2, 0, (bg.width + w) // 2, bg.height))
        else:
            h = int(bg.width / want)
            bg = bg.crop((0, (bg.height - h) // 2, bg.width, (bg.height + h) // 2))
        bg = bg.resize(size, Image.LANCZOS)
    else:
        bg = Image.new("RGB", size, (24, 26, 28))

    shot = boot_screen(rows, args.version).render(read_mcm(args.font), bg)
    if args.scale > 1:
        # Nearest neighbour, because every pixel here is a real OSD pixel and
        # smoothing them would be a lie about how sharp this looks on goggles.
        shot = shot.resize((shot.width * args.scale, shot.height * args.scale), Image.NEAREST)
    shot.save(args.out)
    print(f"wrote {args.out} ({args.video_system.upper()}, {shot.width}x{shot.height})")


if __name__ == "__main__":
    main()
