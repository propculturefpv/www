#!/usr/bin/env python3
"""Draw the Prop Culture boot logo for Betaflight's startup screen.

Betaflight draws its startup screen out of the OSD font itself. It reads 96
characters, 160 through 255, and lays them out 24 wide by 4 tall (see
osdDrawLogo() in src/main/osd/osd.c). So the logo is not an image the firmware
stores; it is a block of font characters, and "install the logo" means "put
these shapes into the font".

That fixes the canvas. One analog character is 12x18 pixels, so the analog
canvas is 288x72. One HDZero character is 24x36 at 720p and 36x54 at 1080p, so
those canvases are 576x144 and 864x216.

Analog is the hard one and it is the reason this is a script rather than a
drawing. A MAX7456 character stores two bits per pixel and only three of the
four values mean anything: black, white, and transparent. There is no grey, so
there is no antialiasing, so every edge in the mark lands on a whole pixel and
nothing can be softened. Shrinking the round badge to 72 pixels tall under that
rule turns the ring lettering to mush. So the analog mark is not the badge
shrunk; it is the badge's prop and inner ring, with the name set beside it in
Space Grotesk, which is the face the site already uses for display type.

The prop is lifted from the real badge rather than redrawn: public/logo-round.svg
is rendered large, the bone coloured ink inside the inner ring is taken as a
mask, and that mask is centred on the hub and scaled down. So the blade shapes
stay the ones in the identity even though nothing vector survives to the end.

Everything is drawn 8x oversized and then reduced in one step, which is the only
place the shapes get to be smooth. The reduction thresholds at 50 percent, and
every white pixel then grows a one pixel black halo, because the startup screen
is drawn over live camera video and white alone disappears against sky.

Outputs, into this directory:

    boot-logo-analog.png   288x72,  three colours, for analog MAX7456
    boot-logo-hd.png       576x144, full colour,   for HDZero 720p
    boot-logo-hd-fhd.png   864x216, full colour,   for HDZero 1080p
    preview-analog.png     the analog logo over dark, mid and bright video

The analog file has to satisfy Betaflight Configurator exactly. Configurator
reads the image pixel by pixel and refuses the whole file if it finds any colour
other than these three (see MCM_COLORMAP in src/js/LogoManager.js):

    #00FF00  transparent     #000000  black     #FFFFFF  white

which is why the file is written with no alpha channel and no antialiasing, and
why check_three_colours() runs before it is saved. A PNG that looks right and
has one stray grey pixel on an edge is rejected with a message naming that
pixel, so the check here is the same test Configurator runs.

Requires: Pillow, rsvg-convert (brew install librsvg), and Space Grotesk.
Space Grotesk is not vendored; pass --font, or put SpaceGrotesk.ttf beside this
file. It is on Google Fonts under the Open Font License.

    python3 design.py --font /path/to/SpaceGrotesk.ttf
"""

import argparse
import math
import pathlib
import shutil
import subprocess
import sys

from PIL import Image, ImageDraw, ImageFont, ImageFilter

HERE = pathlib.Path(__file__).resolve().parent
BADGE = HERE.parent.parent / "public" / "logo-round.svg"

# Betaflight reads 96 characters and lays them out 24 across, 4 down.
TILES_H, TILES_V = 24, 4

# Character sizes per video system, and so the canvas each one needs.
ANALOG_CHAR = (12, 18)  # MAX7456
HD_CHAR = (24, 36)  # HDZero 720p
FHD_CHAR = (36, 54)  # HDZero 1080p

# The three colours Configurator will accept in a custom logo image.
CLEAR = (0, 255, 0)
BLACK = (0, 0, 0)
WHITE = (255, 255, 255)

# HDZero keys its OSD out on this grey, not on green: it is the colour the
# goggles' own OSD layer is cleared to (style_osd in src/ui/ui_style.c) and the
# background of every stock font they ship.
HD_CLEAR = (127, 127, 127)

# Identity colours, from src/styles/global.css and the badge itself.
RING = (184, 64, 24)  # #B84018
BONE = (232, 224, 208)  # #E8E0D0
FIELD = (21, 22, 21)  # #151615

SS = 8  # supersample factor; everything is drawn this many times too big
BADGE_PX = 1024  # how large the badge is rendered before the prop is cut out
BADGE_INNER_R = 258  # inner ring radius at that size, measured off the render


def render_badge(px=BADGE_PX):
    """Rasterise the round badge. rsvg-convert keeps the traced paths honest."""
    if not shutil.which("rsvg-convert"):
        sys.exit("rsvg-convert not found. brew install librsvg")
    if not BADGE.exists():
        sys.exit(f"badge not found at {BADGE}")
    out = HERE / ".badge-render.png"
    subprocess.run(
        ["rsvg-convert", "-w", str(px), "-h", str(px), str(BADGE), "-o", str(out)],
        check=True,
    )
    return Image.open(out).convert("RGBA")


_prop_cache = {}


def prop_mask(size, pad_frac=0.0, badge=None):
    """The prop, as a mask, centred on its hub.

    Takes the bone coloured ink that sits inside the badge's inner ring, which
    is the prop and nothing else: the ring lettering and the two quad icons are
    all outside that radius. The crop is a square centred on the badge centre
    rather than on the ink's own bounding box, because the prop has one blade up
    and two down, so its bounding box is not centred on the hub and cropping to
    it would hang the mark off its axis.
    """
    key = (size, pad_frac)
    if key in _prop_cache:
        return _prop_cache[key]

    im = badge if badge is not None else render_badge()
    px = im.load()
    w, h = im.size
    cx = cy = w / 2
    scale = w / BADGE_PX
    limit = BADGE_INNER_R * scale

    mask = Image.new("L", im.size, 0)
    mp = mask.load()
    reach = 0.0
    for y in range(h):
        for x in range(w):
            r, g, b, a = px[x, y]
            if a > 128 and r > 150 and g > 140 and b > 120:
                d = math.hypot(x - cx, y - cy)
                if d < limit:
                    mp[x, y] = 255
                    reach = max(reach, d)

    r = int(math.ceil(reach)) + 1
    square = mask.crop((int(cx - r), int(cy - r), int(cx + r), int(cy + r)))

    inner = max(1, int(round(size * (1.0 - pad_frac))))
    out = Image.new("L", (size, size), 0)
    off = (size - inner) // 2
    out.paste(square.resize((inner, inner), Image.LANCZOS), (off, off))
    _prop_cache[key] = out
    return out


def fit_stack(lines, font_path, avail_w, avail_h, gap_frac=0.10):
    """Largest single size at which every line fits the width and the stack fits
    the height. Both lines share one size so the wordmark reads as one block."""
    probe = ImageDraw.Draw(Image.new("L", (1, 1)))
    lo, hi, best = 8, 900, None
    while lo <= hi:
        mid = (lo + hi) // 2
        f = ImageFont.truetype(font_path, mid)
        f.set_variation_by_name("Bold")
        boxes = [probe.textbbox((0, 0), t, font=f) for t in lines]
        widest = max(b[2] - b[0] for b in boxes)
        heights = [b[3] - b[1] for b in boxes]
        gap = int(mid * gap_frac)
        total = sum(heights) + gap * (len(lines) - 1)
        if widest <= avail_w and total <= avail_h:
            best = (f, boxes, heights, gap, total)
            lo = mid + 1
        else:
            hi = mid - 1
    if best is None:
        sys.exit("wordmark will not fit the canvas")
    return best


def draw_parts(canvas_w, canvas_h, font_path, badge, ring_w=2, prop_pad=0.10):
    """Draw the mark oversized by SS, as two masks: the ring, and everything
    else. Analog merges them, because analog has no colour to tell them apart.
    HDZero keeps them separate so the ring can carry the identity's orange.

    Layout is the one Betaflight's own startup screen uses, because it is the
    one that works in a 4:1 strip: a round mark hard left, the name filling the
    rest. The name is stacked on two lines rather than set on one, because on
    one line twelve characters across 216 pixels leaves a cap height of about
    20 pixels, and stacked it is nearer 30.
    """
    fw, fh = canvas_w * SS, canvas_h * SS
    ring = Image.new("L", (fw, fh), 0)
    body = Image.new("L", (fw, fh), 0)
    dr, db = ImageDraw.Draw(ring), ImageDraw.Draw(body)

    pad = 2 * SS
    dia = fh - 2 * pad
    cx, cy = pad + dia / 2, fh / 2

    rw = int(ring_w * SS)
    dr.ellipse([cx - dia / 2, cy - dia / 2, cx + dia / 2, cy + dia / 2], outline=255, width=rw)
    box = int(dia - 2 * rw - 4 * SS)
    body.paste(255, (int(cx - box / 2), int(cy - box / 2)), prop_mask(box, prop_pad, badge))

    x0 = int(cx + dia / 2 + 6 * SS)
    avail_w = fw - x0 - 2 * SS
    avail_h = fh - 3 * SS
    lines = ("PROP", "CULTURE")
    f, boxes, heights, gap, total = fit_stack(list(lines), font_path, avail_w, avail_h)

    y = (fh - total) / 2
    for text, bb, ht in zip(lines, boxes, heights):
        wd = bb[2] - bb[0]
        db.text((x0 + (avail_w - wd) / 2 - bb[0], y - bb[1]), text, font=f, fill=255)
        y += ht + gap
    return ring, body


def _reduce(mask, w, h):
    """One step from oversized to final size, thresholded at half. This is the
    only place an edge is allowed to be soft, and it does not survive it."""
    return mask.resize((w, h), Image.LANCZOS).point(lambda v: 255 if v >= 128 else 0)


def _subtract(mask, taken):
    """mask with taken removed, so two masks can be painted without overlapping."""
    out = mask.copy()
    op, tp = out.load(), taken.load()
    for y in range(out.size[1]):
        for x in range(out.size[0]):
            if tp[x, y]:
                op[x, y] = 0
    return out


def reduce_to_masks(ring, body, w, h, outline_px=1):
    """Reduce both parts to final size and work out the outline.

    The outline is the whole mark grown by outline_px with the mark itself taken
    back out, so it never eats into the shapes it is protecting. It is grown
    from ring and body together, not from each, or the ring would get an outline
    where it meets the prop.
    """
    ring = _reduce(ring, w, h)
    body = _reduce(body, w, h)
    both = Image.new("L", (w, h), 0)
    both.paste(255, (0, 0), ring)
    both.paste(255, (0, 0), body)
    grown = both.filter(ImageFilter.MaxFilter(1 + 2 * outline_px))
    return ring, body, both, _subtract(grown, both)


def check_three_colours(img):
    """The same test Configurator runs. Fail here rather than at the goggles."""
    allowed = {CLEAR, BLACK, WHITE}
    px = img.load()
    for y in range(img.size[1]):
        for x in range(img.size[0]):
            if px[x, y] not in allowed:
                sys.exit(f"pixel {x},{y} is {px[x, y]}, which Configurator will reject")


def build_analog(font_path, badge):
    """Analog has three values and no colour, so ring and body are the same
    white and the whole mark leans on the black outline to hold its edges."""
    w, h = ANALOG_CHAR[0] * TILES_H, ANALOG_CHAR[1] * TILES_V
    ring, body = draw_parts(w, h, font_path, badge, ring_w=2, prop_pad=0.10)
    _, _, both, outline = reduce_to_masks(ring, body, w, h, outline_px=1)
    img = Image.new("RGB", (w, h), CLEAR)
    img.paste(BLACK, (0, 0), outline)
    img.paste(WHITE, (0, 0), both)
    check_three_colours(img)
    return img, both, outline


def build_hd(font_path, badge, char):
    """HDZero characters are full colour, so the mark is drawn in the identity
    colours over the goggles' transparent key rather than in white: the ring in
    the badge's #B84018, the prop and the name in bone, outlined in the badge's
    near black so they still read against bright sky."""
    w, h = char[0] * TILES_H, char[1] * TILES_V
    ring, body = draw_parts(w, h, font_path, badge, ring_w=3, prop_pad=0.10)
    ring, body, _, outline = reduce_to_masks(ring, body, w, h, outline_px=max(1, char[0] // 12))
    img = Image.new("RGB", (w, h), HD_CLEAR)
    img.paste(FIELD, (0, 0), outline)
    img.paste(BONE, (0, 0), body)
    img.paste(RING, (0, 0), ring)
    return img


def preview(white, black, path):
    """The analog logo over dark, mid and bright video, at three times size.
    Mid grey is only a stand-in here; on the craft those pixels are the camera."""
    w, h = white.size
    rows = []
    for bg in ((26, 28, 30), (110, 110, 110), (214, 218, 222)):
        im = Image.new("RGB", (w, h), bg)
        im.paste(BLACK, (0, 0), black)
        im.paste(WHITE, (0, 0), white)
        rows.append(im)
    sheet = Image.new("RGB", (w, len(rows) * (h + 4) - 4), (0, 0, 0))
    for i, r in enumerate(rows):
        sheet.paste(r, (0, i * (h + 4)))
    sheet.resize((w * 3, sheet.size[1] * 3), Image.NEAREST).save(path)


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--font", default=str(HERE / "SpaceGrotesk.ttf"),
                    help="Space Grotesk variable TTF")
    args = ap.parse_args()
    if not pathlib.Path(args.font).exists():
        sys.exit(f"font not found: {args.font}\nGet Space Grotesk from Google Fonts.")

    badge = render_badge()

    analog, white, black = build_analog(args.font, badge)
    analog.save(HERE / "boot-logo-analog.png")
    preview(white, black, HERE / "preview-analog.png")

    build_hd(args.font, badge, HD_CHAR).save(HERE / "boot-logo-hd.png")
    build_hd(args.font, badge, FHD_CHAR).save(HERE / "boot-logo-hd-fhd.png")

    (HERE / ".badge-render.png").unlink(missing_ok=True)
    print("wrote boot-logo-analog.png, boot-logo-hd.png, boot-logo-hd-fhd.png, preview-analog.png")


if __name__ == "__main__":
    main()
