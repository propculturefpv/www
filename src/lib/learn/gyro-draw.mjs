/**
 * SVG paths for the /learn/gyro figures, shared by each component's
 * frontmatter (so the first frame is correct with no JavaScript) and its
 * client script (so it can redraw). Pixels only; the physics is `gyro.mjs`.
 */
import { actualRate, chaseStep, coriolis, driveVelocity } from "./gyro.mjs";

/* --- The MEMS figure ------------------------------------------------------ */

export const MEMS = {
    cx: 230,
    cy: 210,
    shakeHz: 1 / 1.4,
    swing: 70,
    traceW: 500,
    traceSeconds: 4.2,
    samples: 240,
    maxDeflect: 36,
    maxRate: 670,
};
const vPeak = MEMS.swing * 2 * Math.PI * MEMS.shakeHz;
export const A_PEAK = Math.abs(coriolis(vPeak, MEMS.maxRate));

/** Zigzag spring between two points. */
function zig(x1, y1, x2, y2, n = 7, amp = 9) {
    let d = `M${x1} ${y1}`;
    for (let i = 1; i < n; i++) {
        const f = i / n;
        const x = x1 + (x2 - x1) * f;
        const y = y1 + (y2 - y1) * f;
        const nx = -(y2 - y1);
        const ny = x2 - x1;
        const len = Math.hypot(nx, ny) || 1;
        const s = i % 2 ? amp : -amp;
        d += ` L${(x + (nx / len) * s).toFixed(1)} ${(y + (ny / len) * s).toFixed(1)}`;
    }
    return `${d} L${x2.toFixed(1)} ${y2.toFixed(1)}`;
}

/** The four springs from the chip's corners to the mass at (mx, my). */
export function springPath(mx, my) {
    const { cx, cy } = MEMS;
    return [
        zig(cx - 140, cy - 140, mx - 45, my - 45),
        zig(cx + 140, cy - 140, mx + 45, my - 45),
        zig(cx - 140, cy + 140, mx - 45, my + 45),
        zig(cx + 140, cy + 140, mx + 45, my + 45),
    ].join(" ");
}

/** Where the mass is at time t for a rotation rate, in figure pixels. */
export function massOffset(t, rate) {
    const x = MEMS.swing * Math.sin(2 * Math.PI * MEMS.shakeHz * t);
    const v = driveVelocity(MEMS.swing, MEMS.shakeHz, t);
    const a = coriolis(v, rate);
    return { x, y: -(a / A_PEAK) * MEMS.maxDeflect, v, a };
}

/**
 * The arc around the chip showing the turn: its length grows with the rate
 * and it points the way the chip is turning. Empty at zero.
 */
export function turnArc(rate) {
    if (!rate) return "";
    const { cx, cy } = MEMS;
    const r = 188;
    const sweep = 25 + (Math.abs(rate) / MEMS.maxRate) * 110; // degrees of arc
    const start = -90 - sweep / 2;
    const end = start + sweep;
    const p = (a) => [cx + Math.cos((a * Math.PI) / 180) * r, cy + Math.sin((a * Math.PI) / 180) * r];
    const [x0, y0] = rate > 0 ? p(start) : p(end);
    const [x1, y1] = rate > 0 ? p(end) : p(start);
    return `M${x0.toFixed(1)} ${y0.toFixed(1)} A${r} ${r} 0 0 ${rate > 0 ? 1 : 0} ${x1.toFixed(1)} ${y1.toFixed(1)}`;
}

/** A trace from values in -1..1, around a midline. */
export function tracePath(values, mid, scale, width = MEMS.traceW) {
    return values
        .map((v, i) => `${i ? "L" : "M"}${((i / (values.length - 1 || 1)) * width).toFixed(1)} ${(mid - v * scale).toFixed(1)}`)
        .join(" ");
}

/** The two traces for a steady rotation, ending at time t. */
export function memsTraces(t, rate) {
    const raw = [];
    const demod = [];
    const dt = MEMS.traceSeconds / MEMS.samples;
    for (let i = 0; i < MEMS.samples; i++) {
        const ti = t - MEMS.traceSeconds + i * dt;
        const { a } = massOffset(ti, rate);
        raw.push(a / A_PEAK);
        demod.push(rate / MEMS.maxRate);
    }
    return { raw, demod };
}

/* --- The setpoint figure -------------------------------------------------- */

export const CURVE = { x: 60, y: 20, w: 300, h: 300 };

/** The rates curve inside its box, with y scaled to the larger of max or 1000. */
export function curvePath(rates, yMax = 1000) {
    let d = "";
    for (let i = 0; i <= 100; i++) {
        const s = -1 + (2 * i) / 100;
        const r = actualRate(s, rates);
        const px = CURVE.x + ((s + 1) / 2) * CURVE.w;
        const py = CURVE.y + CURVE.h / 2 - (r / yMax) * (CURVE.h / 2);
        d += `${i ? "L" : "M"}${px.toFixed(1)} ${py.toFixed(1)} `;
    }
    return d;
}

export function curvePoint(stick, rates, yMax = 1000) {
    const r = actualRate(stick, rates);
    return {
        x: CURVE.x + ((stick + 1) / 2) * CURVE.w,
        y: CURVE.y + CURVE.h / 2 - (r / yMax) * (CURVE.h / 2),
        rate: r,
    };
}

export const CHASE = { x: 440, y: 20, w: 520, h: 300, seconds: 3, samples: 300 };

/**
 * A rolling window of setpoint and gyro. `history` is an array of
 * { setpoint, gyro } oldest first; returns the two lines and the shaded gap.
 */
export function chasePaths(history, yMax = 1000) {
    const n = history.length;
    const px = (i) => CHASE.x + (i / (CHASE.samples - 1)) * CHASE.w;
    const py = (r) => CHASE.y + CHASE.h / 2 - (r / yMax) * (CHASE.h / 2);
    let sp = "";
    let gy = "";
    history.forEach((p, i) => {
        sp += `${i ? "L" : "M"}${px(i + CHASE.samples - n).toFixed(1)} ${py(p.setpoint).toFixed(1)} `;
        gy += `${i ? "L" : "M"}${px(i + CHASE.samples - n).toFixed(1)} ${py(p.gyro).toFixed(1)} `;
    });
    // The gap: the setpoint line out, the gyro line back.
    let gap = sp;
    for (let i = n - 1; i >= 0; i--) {
        gap += `L${px(i + CHASE.samples - n).toFixed(1)} ${py(history[i].gyro).toFixed(1)} `;
    }
    return { sp, gy, gap: n ? `${gap}Z` : "" };
}

/**
 * A short scripted roll flick, for the first frame and for the Flick button:
 * centre, full stick for a quarter second, centre again.
 */
export function flickHistory(rates, { at = 0.8, hold = 0.25 } = {}) {
    const out = [];
    const dt = CHASE.seconds / CHASE.samples;
    let g = 0;
    for (let i = 0; i < CHASE.samples; i++) {
        const t = i * dt;
        const stick = t >= at && t < at + hold ? 1 : 0;
        const sp = actualRate(stick, rates);
        g = chaseStep(g, sp, dt);
        out.push({ setpoint: sp, gyro: g });
    }
    return out;
}
