# Betaflight Boot Logo

The screen your quad shows for the first few seconds after you plug in a pack,
with the Prop Culture badge on it instead of the Betaflight bee.

![The startup screen over live video](preview-bootscreen.png)

That's the real thing, not a mockup: every OSD pixel in it was read back out of
a finished font file and drawn where `osd.c` puts it. The crosshair and the side
bars belong to the clip underneath, which is a still out of `public/ripping.mp4`.

And the same screen with nothing behind it, which is what you get on the bench
with no camera signal:

![The startup screen on its own](preview-bootscreen-plain.png)

Up close, the logo on its own over dark, mid and bright video:

![The analog logo over dark, mid and bright video](preview-analog.png)

## How Betaflight Actually Does This

There's no image file for the startup screen anywhere in the firmware. Betaflight
builds it out of the OSD font itself: it reads characters 160 through 255 and
lays them out 24 across and 4 down, which you can see for yourself in
`osdDrawLogo()` in `src/main/osd/osd.c`. So the logo is 96 font characters, and
installing it means writing new shapes into those 96 slots.

That's why the canvas size is what it is. An analog character is 12x18 pixels,
so the whole logo is 288x72. HDZero characters are bigger, 24x36 at 720p and
36x54 at 1080p, so the same 96 characters give you 576x144 or 864x216.

## Analog, Which Is The Easy One

Open Betaflight Configurator, go to the OSD tab, open Font Manager, and use
Upload Custom Logo. Point it at `boot-logo-analog.png`, pick the font you
normally run, and flash. That's the whole job, and it's the path worth taking
unless you've got a reason not to.

Configurator is strict about that PNG and it won't tell you kindly. It walks
every one of the 20,736 pixels and rejects the entire file if it finds a single
colour that isn't pure black, pure white, or `#00FF00` for transparent. One soft
grey pixel on an edge, the kind any normal resize leaves behind, and you get an
error naming the pixel. The file here is generated with no antialiasing and
checked against that rule before it's written, so it'll go in clean.

If you'd rather have the merged font as a file, so you can keep a copy of
exactly what you flashed or do several craft without repeating the upload:

```
node make-mcm.mjs --base ~/path/to/resources/osd/1/default.mcm \
                  --out  propculture-default.mcm \
                  --preview check.png
```

Use whichever base font you already run, because this only rewrites characters
160 to 255 and copies the other 160 through untouched. Get the base wrong and
you'll have a correct logo sitting above an OSD whose every other glyph just
changed. The `--preview` flag reads the finished font back and draws the startup
screen from it, so you can look at what you built rather than trust it.

For the whole screen rather than just the logo, including the version line and
the menu hints exactly where the firmware puts them:

```
python3 bootscreen.py --font propculture-default.mcm \
                      --background some-still-from-your-footage.jpg \
                      --out bootscreen.png
```

That's where the two images at the top came from. Add `--video-system pal` if
you're on PAL, which gives you 16 rows instead of 13 and moves everything down.

## HDZero

The goggles hold the font, not the craft, so this half never touches the flight
controller. Take the font off your goggles' SD card, run it through, and put it
back:

```
node make-hdzero-bmp.mjs --base BTFL_000.bmp     --out BTFL_000.bmp
node make-hdzero-bmp.mjs --base BTFL_FHD_000.bmp --out BTFL_FHD_000.bmp
```

They live in `resource/OSD/FC/` on the card. The script works out which video
mode a font is from its size and picks the matching artwork itself, so there's
nothing to get backwards, and it edits the file in place rather than
re-encoding it, which means every byte outside those 96 characters survives
exactly as it was.

HDZero characters are full colour, so the HD version isn't the analog one in
white. The ring is the badge's `#B84018` and the prop and lettering are bone,
the same two inks the real badge uses. One thing that'll bite you if you edit
the art by hand: grey isn't a colour in these fonts. HDZero keys its OSD out on
`#7F7F7F`, so every pixel of that grey is a hole you see video through.

There's nothing here for DJI yet. Those goggles keep their font to themselves
and don't hand it over the way HDZero does, so the same trick doesn't apply.

## Why The Mark Looks Like That

The analog version isn't the badge shrunk down, and it can't be. A MAX7456
character stores two bits per pixel and only three of the four values mean
anything: black, white, and transparent. No grey at all, which means no
antialiasing, which means every curve in the mark has to land on a whole pixel.
Put the round badge through that at 72 pixels tall and the lettering around the
ring turns to porridge.

So the mark keeps the parts that survive: the prop and its inner ring, with the
name set beside it in Space Grotesk, which is already the display face on the
site. The prop is lifted out of `public/logo-round.svg` rather than redrawn, by
taking the bone coloured ink inside the inner ring and centring it on the hub,
so the blade shapes are still the ones in the identity even though no vector
makes it to the end.

The name is stacked on two lines because one line of "PROP CULTURE" across 216
pixels leaves a cap height around 20 pixels, and stacking it gets you to 30.
Every white pixel carries a one pixel black outline, which matters more than it
sounds: the startup screen is drawn over whatever your camera is looking at, and
white on its own vanishes against bright sky.

## Redrawing It

The PNGs are the source of truth and you shouldn't need this often. When you do:

```
python3 design.py --font /path/to/SpaceGrotesk.ttf
```

It needs Pillow, `rsvg-convert` (`brew install librsvg`), and Space Grotesk,
which is on Google Fonts under the Open Font License and isn't vendored here.
It renders the badge, cuts out the prop, sets the type, reduces everything from
8x oversized in one step, and writes all four images. Change the badge and run
it again rather than touching the pixels, the same way `logo.svg` works.

If you want a different shape entirely, the thing to hold onto is the 24x4
character grid and the three colour rule. Everything else is yours.
