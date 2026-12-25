/**
 * The DShot arithmetic behind the animations on /learn/dshot.
 *
 * Every number those figures draw comes out of this file, so the page cannot
 * show a frame a real ESC would reject. It is plain JavaScript with no DOM in
 * it for the same reason `src/lib/frequencies/` is: `scripts/check-dshot.mjs`
 * runs it against vectors whose right answer is known, and a figure that
 * computed its own bits inline would be one nobody could check.
 *
 * Sources for the constants are the Betaflight DShot docs and its driver
 * (`src/main/drivers/dshot.c`). If one of these disagrees with Betaflight,
 * Betaflight is right and this file is the bug.
 */

/** Values 0 to 47 are commands, not throttle. 0 is motor stop. */
export const COMMAND_CEILING = 48;
export const VALUE_MAX = 2047;

/** Bit rates in kbit/s. DShot1200 exists but nothing we fly runs it. */
export const SPEEDS = [150, 300, 600];

/**
 * A one is high for three quarters of the bit period, a zero for three
 * eighths. Which of the two the ESC saw is decided by the ratio, so the ESC's
 * clock does not have to agree with the flight controller's, which is the
 * whole reason calibration went away.
 */
export const DUTY_ONE = 0.75;
export const DUTY_ZERO = 0.375;

/** Microseconds for one bit at a given speed (kbit/s). */
export const bitMicros = (speedK) => 1000 / speedK;

/** Microseconds for a whole 16 bit frame. */
export const frameMicros = (speedK) => 16 * bitMicros(speedK);

/**
 * Throttle as a fraction 0..1 to the value on the wire, 48..2047.
 *
 * 2000 steps, because the 48 values below the floor are spent on commands.
 */
export function throttleToValue(fraction) {
    const f = Math.min(1, Math.max(0, fraction));
    return COMMAND_CEILING + Math.round(f * (VALUE_MAX - COMMAND_CEILING));
}

/**
 * The 4 bit checksum: the 12 bits of value and telemetry flag, folded into
 * three nibbles and XORed together. Bidirectional DShot sends it inverted,
 * which is how the ESC knows to answer.
 */
export function checksum(value, telemetry = false, bidirectional = false) {
    const v = ((value & 0x7ff) << 1) | (telemetry ? 1 : 0);
    let crc = (v ^ (v >> 4) ^ (v >> 8)) & 0x0f;
    if (bidirectional) crc = ~crc & 0x0f;
    return crc;
}

/** The three nibbles the checksum is folded from, most significant first. */
export function nibbles(value, telemetry = false) {
    const v = ((value & 0x7ff) << 1) | (telemetry ? 1 : 0);
    return [(v >> 8) & 0x0f, (v >> 4) & 0x0f, v & 0x0f];
}

/** The 16 bit frame as a number. */
export function frame(value, telemetry = false, bidirectional = false) {
    const v = ((value & 0x7ff) << 1) | (telemetry ? 1 : 0);
    return (v << 4) | checksum(value, telemetry, bidirectional);
}

/** A 16 bit frame as an array of 0/1, most significant bit first, the order
    it goes down the wire. */
export function bits(word, width = 16) {
    const out = [];
    for (let i = width - 1; i >= 0; i--) out.push((word >> i) & 1);
    return out;
}

/** Does a received 16 bit frame pass its checksum? */
export function frameIsValid(word, bidirectional = false) {
    const value = (word >> 5) & 0x7ff;
    const telemetry = ((word >> 4) & 1) === 1;
    return (word & 0x0f) === checksum(value, telemetry, bidirectional);
}

/* --- Bidirectional DShot: what the ESC sends back ------------------------- */

/**
 * The ESC answers with the period of one electrical revolution in
 * microseconds, not with RPM: a period is what it measures, and dividing is
 * the flight controller's job. It packs that into 12 bits as a 3 bit shift and
 * a 9 bit mantissa, period = mantissa << shift, choosing the smallest shift
 * that fits. Long periods (a motor barely turning) lose the low bits, which is
 * fine, because nobody filters at 20 Hz.
 */
export function erpmPeriodMicros(rpm, polePairs) {
    const erpm = rpm * polePairs;
    if (erpm <= 0) return 0;
    return Math.round(60_000_000 / erpm);
}

export function encodePeriod(periodMicros) {
    let shift = 0;
    let mantissa = Math.max(0, Math.round(periodMicros));
    while (mantissa > 0x1ff && shift < 7) {
        mantissa >>= 1;
        shift += 1;
    }
    if (mantissa > 0x1ff) mantissa = 0x1ff; // slower than the format can say
    return { shift, mantissa, word12: (shift << 9) | mantissa };
}

/** The period the flight controller reads back out of the 12 bits. */
export const decodePeriod = (word12) =>
    (word12 & 0x1ff) << ((word12 >> 9) & 0x07);

/**
 * The reply's checksum is inverted too: Betaflight accepts a reply when the
 * three nibbles and the checksum XOR to 0xF.
 */
export function replyWord(word12) {
    const crc = ~(word12 ^ (word12 >> 4) ^ (word12 >> 8)) & 0x0f;
    return ((word12 & 0xfff) << 4) | crc;
}

/** RPM the flight controller recovers from a period, for the readout. */
export function rpmFromPeriod(periodMicros, polePairs) {
    if (periodMicros <= 0) return 0;
    return 60_000_000 / periodMicros / polePairs;
}

/**
 * Timing of one full bidirectional exchange.
 *
 * The reply goes out 5/4 faster than the command and is 21 bits long: 16 bits
 * of payload grow to 20 under GCR (every nibble becomes 5 bits so the line
 * never sits still long enough for the receiver to lose count), plus a start
 * bit. The gap between the two is the ESC switching its pin from listening to
 * talking, which Betaflight budgets at about 30 microseconds.
 */
export const TURNAROUND_MICROS = 30;
export function exchangeMicros(speedK) {
    const command = frameMicros(speedK);
    const reply = 21 * (1000 / (speedK * 1.25));
    return {
        command,
        turnaround: TURNAROUND_MICROS,
        reply,
        total: command + TURNAROUND_MICROS + reply,
    };
}
