#!/usr/bin/env python3
"""Write the boot logo straight to a flight controller over USB.

This is the alternative to Betaflight Configurator's Font Manager, and it does
less than Configurator does on purpose. Configurator uploads all 256 characters,
so it needs you to pick the right base font first or the whole OSD changes. This
writes only the 96 characters the startup screen is made of, 160 through 255, so
whatever font is already on the board stays exactly as it is and there is no
base font to get wrong.

    python3 flash-mcm.py --port /dev/cu.usbmodemXXXX --expect-craft ION

How it works. MSP command 87, MSP_OSD_CHAR_WRITE, takes a 16 bit character
address followed by 64 bytes of character data, and the firmware hands it to
displayWriteFontCharacter(). On an analog board that reaches max7456WriteNvm(),
which takes the first 54 bytes (the 10 metadata bytes are not stored), pushes
them into the chip's shadow RAM and then burns them to NVM, busy waiting about
12 milliseconds for the chip to finish. So the board stalls briefly on every
character and the write is paced one at a time, waiting for each reply.

Two things follow from that, and both are normal:

  The OSD goes away mid write. max7456WriteNvm() sets fontIsLoading and turns
  the display off, and nothing clears that flag except a reset. So the board
  reboots at the end, which is what Configurator does too.

  There is no reading it back. MSP_OSD_CHAR_READ has a number, 86, but no
  implementation in the firmware, so nothing can read a font off a board.
  The only real check is plugging in a pack and looking through goggles.

Only analog boards have a font to write. On HDZero or DJI the font lives in the
goggles and the flight controller has nothing to do with it, so this will
refuse rather than write somewhere pointless.

Requires pyserial. Pass --dry-run to do everything except the writing.
"""

import argparse
import pathlib
import struct
import sys
import time

try:
    import serial
except ImportError:
    sys.exit("pyserial not installed:  pip install pyserial")

MSP_API_VERSION = 1
MSP_FC_VARIANT = 2
MSP_FC_VERSION = 3
MSP_BOARD_INFO = 4
MSP_NAME = 10
MSP_REBOOT = 68
MSP_OSD_CONFIG = 84
MSP_OSD_CHAR_WRITE = 87
MSP_UID = 160

LOGO_START = 160
LOGO_COUNT = 96
CHAR_BYTES = 64
VISIBLE_BYTES = 54
GW, GH = 12, 18

# Flags from the MSP_OSD_CONFIG reply, defined in src/main/msp/msp.c. Note that
# DEVICE_DETECTED is set for an MSP displayport too, so it is not enough on its
# own: a HDZero craft reports a detected OSD device and still has no font here.
OSD_FLAGS_OSD_FEATURE = 1 << 0
OSD_FLAGS_OSD_HARDWARE_FRSKYOSD = 1 << 3
OSD_FLAGS_OSD_HARDWARE_MAX_7456 = 1 << 4
OSD_FLAGS_OSD_DEVICE_DETECTED = 1 << 5
OSD_FLAGS_OSD_MSP_DEVICE = 1 << 6


class Msp:
    """MSP v1. Big enough for a 66 byte payload and nothing more."""

    def __init__(self, port, timeout=3.0, wait=0):
        # Betaflight Configurator holds the port through the browser's Web
        # Serial, and so does anything else that talked to the board recently.
        # Rather than fail, wait for it to be let go.
        deadline = time.time() + wait
        announced = False
        while True:
            try:
                self.ser = serial.Serial(port, 115200, timeout=timeout)
                break
            except serial.SerialException:
                if time.time() >= deadline:
                    raise
                if not announced:
                    print(f"{port} is busy, waiting for whatever holds it to let go")
                    announced = True
                time.sleep(1.0)
        time.sleep(0.2)
        self.ser.reset_input_buffer()

    def close(self):
        self.ser.close()

    def send(self, cmd, payload=b""):
        frame = bytes([len(payload), cmd]) + payload
        crc = 0
        for b in frame:
            crc ^= b
        self.ser.write(b"$M<" + frame + bytes([crc]))
        self.ser.flush()

    def read(self):
        """Return (cmd, payload), or raise. '!' in the header means the
        firmware rejected the command outright."""
        head = self._exact(3)
        if head[:2] != b"$M":
            raise IOError(f"not an MSP reply: {head!r}")
        if head[2:3] == b"!":
            size, cmd = self._exact(2)
            self._exact(size + 1)
            raise IOError(f"firmware rejected command {cmd}")
        size, cmd = self._exact(2)
        payload = self._exact(size) if size else b""
        self._exact(1)
        return cmd, payload

    def request(self, cmd, payload=b""):
        self.send(cmd, payload)
        got, data = self.read()
        if got != cmd:
            raise IOError(f"asked for {cmd}, got {got}")
        return data

    def _exact(self, n):
        buf = b""
        while len(buf) < n:
            chunk = self.ser.read(n - len(buf))
            if not chunk:
                raise IOError("timed out waiting for the board")
            buf += chunk
        return buf


def read_logo_chars(path):
    """The 96 logo characters out of a .mcm, each already 64 bytes."""
    lines = [l.strip() for l in open(path) if l.strip()]
    if lines[0] != "MAX7456":
        sys.exit(f"{path} does not start with MAX7456")
    body = lines[1:]
    if len(body) != 256 * CHAR_BYTES:
        sys.exit(f"{path} has {len(body)} byte lines, expected {256 * CHAR_BYTES}")
    chars = []
    for n in range(LOGO_COUNT):
        addr = LOGO_START + n
        rows = body[addr * CHAR_BYTES : (addr + 1) * CHAR_BYTES]
        chars.append(bytes(int(r, 2) for r in rows))
    return chars


def identify(msp):
    """Everything needed to be sure this is the board you meant."""
    api = msp.request(MSP_API_VERSION)
    variant = msp.request(MSP_FC_VARIANT).decode("ascii", "replace")
    ver = msp.request(MSP_FC_VERSION)
    board = msp.request(MSP_BOARD_INFO)
    name = msp.request(MSP_NAME).decode("ascii", "replace").strip("\x00").strip()
    uid = msp.request(MSP_UID)

    ident = {
        "msp_api": f"{api[1]}.{api[2]}" if len(api) >= 3 else "?",
        "fc": variant,
        "version": f"{ver[0]}.{ver[1]}.{ver[2]}" if len(ver) >= 3 else "?",
        "board": board[:4].decode("ascii", "replace") if len(board) >= 4 else "?",
        "craft_name": name,
        "mcu_id": "".join(f"{x:02x}" for x in struct.unpack("<12B", uid[:12])) if len(uid) >= 12 else "?",
    }
    return ident


def osd_is_analog(msp):
    """True if this board has an OSD chip of its own to write a font into."""
    try:
        cfg = msp.request(MSP_OSD_CONFIG)
    except IOError:
        return False, "the board did not answer MSP_OSD_CONFIG"
    if not cfg:
        return False, "empty OSD config"
    flags = cfg[0]
    if not flags & OSD_FLAGS_OSD_FEATURE:
        return False, f"the OSD feature is off (flags 0x{flags:02x})"
    if flags & OSD_FLAGS_OSD_MSP_DEVICE and not flags & OSD_FLAGS_OSD_HARDWARE_MAX_7456:
        return False, (
            f"this is an MSP displayport board (flags 0x{flags:02x}); "
            "on HDZero or DJI the font lives in the goggles, not here"
        )
    if not flags & (OSD_FLAGS_OSD_HARDWARE_MAX_7456 | OSD_FLAGS_OSD_HARDWARE_FRSKYOSD):
        return False, f"no OSD chip of its own (flags 0x{flags:02x})"
    if not flags & OSD_FLAGS_OSD_DEVICE_DETECTED:
        return False, (
            f"an OSD chip is configured but not responding (flags 0x{flags:02x}); "
            "check the board before writing to it"
        )
    chip = "MAX7456" if flags & OSD_FLAGS_OSD_HARDWARE_MAX_7456 else "FrSky OSD"
    return True, f"{chip} detected and responding (flags 0x{flags:02x})"


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--port", required=True)
    ap.add_argument("--font", default=None, help="a merged .mcm; only its logo characters are used")
    ap.add_argument("--expect-craft", help="refuse unless craft_name matches, case insensitive")
    ap.add_argument("--dry-run", action="store_true", help="identify and check, write nothing")
    ap.add_argument("--no-reboot", action="store_true")
    ap.add_argument("--wait", type=float, default=0,
                    help="seconds to wait for the port if something else holds it")
    args = ap.parse_args()

    if not args.font:
        sys.exit("--font is required: a .mcm built by make-mcm.mjs")
    chars = read_logo_chars(args.font)

    msp = Msp(args.port, wait=args.wait)
    try:
        ident = identify(msp)
        print("board:")
        for k, v in ident.items():
            print(f"  {k:<11} {v}")

        if args.expect_craft:
            if ident["craft_name"].upper() != args.expect_craft.upper():
                sys.exit(
                    f"\nrefusing: craft_name is {ident['craft_name']!r}, "
                    f"expected {args.expect_craft!r}"
                )
            print(f"\ncraft_name matches {args.expect_craft}")

        ok, why = osd_is_analog(msp)
        print(f"osd: {why}")
        if not ok:
            sys.exit("refusing: nothing here to write a font to")

        if args.dry_run:
            print("\ndry run, nothing written")
            return

        print(f"\nwriting characters {LOGO_START}-{LOGO_START + LOGO_COUNT - 1} "
              f"from {pathlib.Path(args.font).name}")
        print("the OSD will go blank while this runs; that is the chip, not a fault")
        started = time.time()
        for n, data in enumerate(chars):
            addr = LOGO_START + n
            msp.send(MSP_OSD_CHAR_WRITE, struct.pack("<H", addr) + data)
            try:
                msp.read()
            except IOError as e:
                sys.exit(f"\ncharacter {addr} failed: {e}")
            if (n + 1) % 24 == 0:
                print(f"  {n + 1}/{LOGO_COUNT}")
        print(f"done in {time.time() - started:.1f}s")

        if not args.no_reboot:
            # Nothing clears fontIsLoading but a reset, so the OSD stays off
            # until the board restarts.
            print("rebooting the board to bring the OSD back")
            msp.send(MSP_REBOOT)
            time.sleep(0.5)
    finally:
        msp.close()

    print("\nflashed. Plug in a pack with the camera and VTX and watch the first few seconds.")


if __name__ == "__main__":
    main()
