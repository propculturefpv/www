/**
 * SVG paths for the /learn/esc figures, built from `esc.mjs`.
 *
 * Shared by each component's frontmatter (so the first frame is correct with
 * no JavaScript) and its client script (so it can redraw). Pixels only; the
 * physics stays in `esc.mjs`.
 */
import { PHASES, STEPS, crossingAngle, floating, phaseVoltage, rippleTrace, role } from "./esc.mjs";

/* --- Phase waves ---------------------------------------------------------- */

export const WAVE = {
    width: 1000,
    left: 64,
    right: 16,
    top: 18,
    row: 84, // height of one phase row including its gap
    swing: 52, // rail to rail inside a row
};
WAVE.plot = WAVE.width - WAVE.left - WAVE.right;
WAVE.height = WAVE.top + 4 * WAVE.row + 20;

export const angleX = (deg) => WAVE.left + (deg / 360) * WAVE.plot;

/** y of a voltage in row `r` (0 is the battery row, 1..3 are A..C). */
export const voltY = (r, volts, v) => WAVE.top + r * WAVE.row + WAVE.swing * (1 - volts / v);

/**
 * One path per step per phase, tagged with its role so the component can
 * colour driven and floating segments differently.
 */
export function phaseSegments(v = 16.8) {
    const out = [];
    PHASES.forEach((p, n) => {
        for (let i = 0; i < 6; i++) {
            let d = "";
            for (let a = i * 60; a <= i * 60 + 60; a += 2) {
                d += `${d ? "L" : "M"}${angleX(a).toFixed(1)} ${voltY(n + 1, phaseVoltage(p, a, v), v).toFixed(1)} `;
            }
            out.push({ phase: p, step: i, role: role(p, i), d });
        }
    });
    return out;
}

/** The zero crossing on the floating phase in each step. */
export function crossings(v = 16.8) {
    return STEPS.map((_, i) => {
        const p = floating(i);
        const n = PHASES.indexOf(p);
        return { step: i, phase: p, x: angleX(crossingAngle(i)), y: voltY(n + 1, v / 2, v) };
    });
}

/* --- PWM and current ripple ---------------------------------------------- */

export const RIPPLE = { width: 1000, left: 112, right: 16, vTop: 16, vH: 90, iTop: 150, iH: 120, iMax: 60 };
RIPPLE.plot = RIPPLE.width - RIPPLE.left - RIPPLE.right;
RIPPLE.height = RIPPLE.iTop + RIPPLE.iH + 30;

export function ripplePaths(duty, v = 16.8) {
    const { trace, average, ripple, period } = rippleTrace({ duty, v, periods: 4, samples: 800 });
    const total = trace[trace.length - 1].t;
    const x = (t) => RIPPLE.left + (t / total) * RIPPLE.plot;
    const vy = (volts) => RIPPLE.vTop + RIPPLE.vH * (1 - volts / v);
    const iy = (amps) => RIPPLE.iTop + RIPPLE.iH * (1 - Math.min(RIPPLE.iMax, Math.max(0, amps)) / RIPPLE.iMax);
    let volt = "";
    let amp = "";
    let prev = null;
    for (const p of trace) {
        const px = x(p.t).toFixed(1);
        if (prev === null) volt = `M${px} ${vy(p.applied).toFixed(1)}`;
        else if (p.applied !== prev) volt += ` H${px} V${vy(p.applied).toFixed(1)}`;
        prev = p.applied;
        amp += `${amp ? "L" : "M"}${px} ${iy(p.current).toFixed(1)} `;
    }
    volt += ` H${(RIPPLE.left + RIPPLE.plot).toFixed(1)}`;
    return {
        volt,
        amp,
        avgVoltY: vy(duty * v),
        avgAmpY: iy(average),
        average,
        ripple,
        periodMicros: period * 1e6,
    };
}
