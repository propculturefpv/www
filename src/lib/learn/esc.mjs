/**
 * The electromechanics behind /learn/esc: how six switches and a steady
 * battery voltage turn a motor.
 *
 * Every figure on that page draws from here, and `scripts/check-esc.mjs`
 * tests it, so a step table that is wrong in one place is wrong everywhere and
 * caught once. Plain JavaScript with no DOM, for the same reason as
 * `dshot.mjs`: it runs in a component's frontmatter, in the browser, and in
 * Node for the check.
 *
 * The model is the one BLHeli_S, Bluejay and AM32 run in flight: six step
 * ("trapezoidal") commutation, sensorless, with the step timed from back EMF
 * on the floating phase. Simplifications are named where they happen.
 */

export const PHASES = ["A", "B", "C"];

/**
 * The six steps of one electrical cycle, as [high, low]. The third phase
 * floats. Each step keeps one phase from the step before, which is what keeps
 * the field moving in 60 degree increments instead of jumping.
 */
export const STEPS = [
    ["A", "B"],
    ["A", "C"],
    ["B", "C"],
    ["B", "A"],
    ["C", "A"],
    ["C", "B"],
];

/** Which phase is left floating in step `i`. */
export function floating(i) {
    const [hi, lo] = STEPS[i];
    return PHASES.find((p) => p !== hi && p !== lo);
}

/** "hi", "lo" or "float" for one phase in step `i`. */
export function role(phase, i) {
    const [hi, lo] = STEPS[i];
    return phase === hi ? "hi" : phase === lo ? "lo" : "float";
}

/**
 * Where each coil group sits around the stator in the drawing, in degrees
 * (SVG convention: 0 is right, angles grow clockwise). A on top, B and C a
 * third of a turn either side.
 */
export const COIL_ANGLE = { A: -90, B: 30, C: 150 };

const rad = (d) => (d * Math.PI) / 180;
export const wrap = (d) => ((d % 360) + 360) % 360;

/**
 * Direction of the stator field in step `i`: current in at the high phase
 * makes that coil push one way, current out at the low phase makes that coil
 * push the other, and the field is the sum of the two.
 */
export function fieldAngle(i) {
    const [hi, lo] = STEPS[i];
    const x = Math.cos(rad(COIL_ANGLE[hi])) - Math.cos(rad(COIL_ANGLE[lo]));
    const y = Math.sin(rad(COIL_ANGLE[hi])) - Math.sin(rad(COIL_ANGLE[lo]));
    return Math.round(wrap((Math.atan2(y, x) * 180) / Math.PI) * 1000) / 1000;
}

/**
 * The step a well timed ESC is on for a given magnet position: the one whose
 * field is nearest a quarter turn ahead, so the pull is always forward. A real
 * ESC gets there by listening rather than by knowing the angle; this is the
 * answer it converges on.
 */
export function stepForRotor(theta) {
    const want = wrap(theta + 90);
    let best = 0;
    let bestErr = Infinity;
    for (let i = 0; i < 6; i++) {
        const err = Math.abs(((fieldAngle(i) - want + 540) % 360) - 180);
        if (err < bestErr) {
            bestErr = err;
            best = i;
        }
    }
    return best;
}

/* --- Phase voltages over one electrical cycle ----------------------------- */

/**
 * Voltage on one phase at electrical angle `deg` (0..360), with the pack at
 * `v` volts. Driven phases sit on a rail. A floating phase is pulled by the
 * passing magnets from the rail it just left toward the rail it is about to
 * be driven to, which is the back EMF ramp, and it crosses the midpoint
 * halfway through its step.
 *
 * Simplified to a straight ramp; a real one is close to that at speed. PWM
 * chopping is left out here because the next figure is about it.
 */
export function phaseVoltage(phase, deg, v) {
    const a = wrap(deg);
    const i = Math.min(5, Math.floor(a / 60));
    const r = role(phase, i);
    if (r === "hi") return v;
    if (r === "lo") return 0;
    const before = role(phase, (i + 5) % 6) === "hi" ? v : 0;
    const after = role(phase, (i + 1) % 6) === "hi" ? v : 0;
    const t = (a - i * 60) / 60;
    return before + (after - before) * t;
}

/**
 * Where the zero crossing lands in step `i`, and where the ESC switches. The
 * crossing is halfway through the step, 30 electrical degrees from either
 * end, so an ESC that hears it and waits 30 degrees switches exactly on
 * time. Timing advance in the ESC settings is how much earlier than that it
 * goes, to make up for the current taking a moment to build in the winding.
 */
export const crossingAngle = (i) => i * 60 + 30;
export const commutationAngle = (i, advance = 0) => i * 60 + 60 - advance;

/* --- Magnets, cycles and speed ------------------------------------------- */

/** 14 magnets is 7 pole pairs, and 7 electrical cycles per turn. */
export function polePairs(magnets) {
    if (magnets % 2 !== 0) throw new Error("magnets come in pairs");
    return magnets / 2;
}

export const erpm = (rpm, magnets) => rpm * polePairs(magnets);
export const commutationsPerSecond = (rpm, magnets) => (erpm(rpm, magnets) / 60) * 6;

/* --- How hard it pulls ---------------------------------------------------- */

/** Average voltage the winding sees at a duty cycle (0..1). */
export const effectiveVoltage = (duty, v) => Math.min(1, Math.max(0, duty)) * v;

/**
 * Current in a winding under PWM, stepped through time.
 *
 * The winding is a resistor and an inductor with the motor's back EMF
 * against them. While the switch is on the winding sees the pack, and current
 * climbs; while it's off the current keeps flowing through the other switch's
 * diode and falls. The inductance is what turns a square wave of voltage into
 * a gently rippling current. Starts at the steady state average so the
 * figure doesn't open on a ramp.
 *
 * Defaults are in the range of a 5 inch motor on 4S at a 24 kHz switching
 * rate. `emf` defaults to 85% of the effective voltage: a motor that has
 * almost caught up with what it's being given, which is where one spends most
 * of a flight.
 */
export function rippleTrace({
    duty,
    v = 16.8,
    r = 0.05,
    l = 15e-6,
    fsw = 24000,
    periods = 4,
    samples = 400,
    emf,
}) {
    const d = Math.min(1, Math.max(0, duty));
    const e = emf ?? 0.85 * d * v;
    const period = 1 / fsw;
    const total = periods * period;
    const dt = total / samples;
    const avg = (d * v - e) / r;
    // Start at the bottom of the ripple so the trace settles at once.
    const swing = ((v - d * v) * d * period) / l;
    let i = avg - swing / 2;
    const out = [];
    for (let n = 0; n <= samples; n++) {
        const t = n * dt;
        const on = (t % period) / period < d;
        const applied = on ? v : 0;
        out.push({ t, applied, current: i });
        i += ((applied - e - i * r) / l) * dt;
    }
    return { trace: out, average: avg, ripple: swing, period };
}
