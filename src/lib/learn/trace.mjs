/**
 * Drawing helpers shared by the /learn figures, kept apart from the arithmetic
 * in `dshot.mjs` because they are about pixels and not about the protocol.
 *
 * Used both in a component's frontmatter (so the figure renders correctly with
 * no JavaScript) and in its client script (so it can redraw), which is why it
 * is a module and not a function pasted into each.
 */
import { DUTY_ONE, DUTY_ZERO } from "./dshot.mjs";

/**
 * SVG path for a run of DShot bits.
 *
 * `bitW` units per bit, `lead` units of idle line before and after, `high` and
 * `low` the two y positions. Inverted (bidirectional) idles high and pulls low
 * for each bit, which is the same frame upside down.
 */
export function tracePath(
    bits,
    { bitW = 100, lead = 40, high = 24, low = 112, inverted = false } = {},
) {
    const up = inverted ? low : high;
    const rest = inverted ? high : low;
    let d = `M0 ${rest} H${lead}`;
    bits.forEach((bit, i) => {
        const x0 = lead + i * bitW;
        const duty = bit ? DUTY_ONE : DUTY_ZERO;
        d += ` V${up} H${x0 + duty * bitW} V${rest} H${x0 + bitW}`;
    });
    return `${d} H${lead * 2 + bits.length * bitW}`;
}

/** Four bits as a string, for the checksum working. */
export const nibble = (n) => n.toString(2).padStart(4, "0");

/** Microseconds to the precision a scope would show them. */
export const micros = (us) => (us >= 10 ? us.toFixed(1) : us.toFixed(2));
