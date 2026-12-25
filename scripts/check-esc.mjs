/**
 * Checks the electromechanics behind /learn/esc.
 *
 * The figures on that page draw whatever `src/lib/learn/esc.mjs` returns, so
 * a step table that skipped a phase or a field that jumped 120 degrees would
 * render perfectly and teach the wrong thing. This holds the facts the prose
 * leans on: six steps, each phase high twice, low twice and floating twice,
 * one phase carried over between neighbouring steps, a field that advances 60
 * degrees a step in one direction, a floating phase that crosses the midpoint
 * halfway through its step, 7 electrical cycles a turn for 14 magnets, and a
 * PWM trace whose average is the duty cycle.
 *
 * Run with `node scripts/check-esc.mjs`. No server, no dependencies.
 */
import {
    PHASES,
    STEPS,
    commutationsPerSecond,
    crossingAngle,
    effectiveVoltage,
    erpm,
    fieldAngle,
    floating,
    phaseVoltage,
    polePairs,
    rippleTrace,
    role,
    stepForRotor,
    wrap,
} from "../src/lib/learn/esc.mjs";

let failures = 0;
const check = (name, ok, detail = "") => {
    if (ok) return;
    failures += 1;
    console.error(`FAIL ${name}${detail ? `: ${detail}` : ""}`);
};
const near = (a, b, tol = 1e-6) => Math.abs(a - b) <= tol;

// The step table.
check("six steps", STEPS.length === 6);
for (const p of PHASES) {
    const roles = STEPS.map((_, i) => role(p, i));
    for (const r of ["hi", "lo", "float"]) {
        check(`${p} is ${r} twice`, roles.filter((x) => x === r).length === 2, roles.join(","));
    }
}
for (let i = 0; i < 6; i++) {
    const [hi, lo] = STEPS[i];
    check(`step ${i} drives two different phases`, hi !== lo);
    check(`step ${i} floats the third`, floating(i) !== hi && floating(i) !== lo);
    const next = STEPS[(i + 1) % 6];
    const shared = [hi, lo].filter((p) => next.includes(p));
    check(`step ${i} keeps one phase into the next`, shared.length === 1, `${STEPS[i]} -> ${next}`);
}

// The field: six directions, 60 degrees apart, always advancing the same way.
for (let i = 0; i < 6; i++) {
    const step = wrap(fieldAngle((i + 1) % 6) - fieldAngle(i));
    check(`field advances 60 from step ${i}`, near(step, 60, 1e-3), String(step));
}

// The ESC's choice keeps the field 60 to 120 degrees ahead of the magnet.
for (let theta = 0; theta < 360; theta += 0.5) {
    const lead = wrap(fieldAngle(stepForRotor(theta)) - theta);
    check(`lead at ${theta}`, lead >= 60 - 1e-6 && lead <= 120 + 1e-6, String(lead));
}

// Phase voltages: driven phases sit on a rail, floating ones cross the
// midpoint at the middle of their step.
const V = 16.8;
for (let i = 0; i < 6; i++) {
    const f = floating(i);
    check(`floating ${f} crosses midpoint in step ${i}`, near(phaseVoltage(f, crossingAngle(i), V), V / 2, 1e-9));
    const [hi, lo] = STEPS[i];
    check(`step ${i} high rail`, phaseVoltage(hi, i * 60 + 10, V) === V);
    check(`step ${i} low rail`, phaseVoltage(lo, i * 60 + 10, V) === 0);
}
// And the ramps join up: no jump at any step boundary.
for (const p of PHASES) {
    for (let i = 0; i < 6; i++) {
        const edge = i * 60;
        const a = phaseVoltage(p, edge - 1e-6, V);
        const b = phaseVoltage(p, edge + 1e-6, V);
        check(`${p} continuous at ${edge}`, near(a, b, 1e-3), `${a} vs ${b}`);
    }
}

// Magnets and cycles.
check("14 magnets is 7 pairs", polePairs(14) === 7);
check("12 magnets is 6 pairs", polePairs(12) === 6);
check("30k rpm on 14 magnets", erpm(30000, 14) === 210000);
check("commutations at 30k rpm", near(commutationsPerSecond(30000, 14), 21000));
let threw = false;
try {
    polePairs(13);
} catch {
    threw = true;
}
check("odd magnet count refused", threw);

// Duty to voltage, and the PWM trace averaging to it.
check("45% of 16.8 V", near(effectiveVoltage(0.45, 16.8), 7.56, 1e-9));
for (const duty of [0.1, 0.3, 0.5, 0.8, 0.95]) {
    const { trace, average } = rippleTrace({ duty, periods: 20, samples: 20000 });
    const meanV = trace.reduce((s, p) => s + p.applied, 0) / trace.length;
    check(`average applied at ${duty}`, near(meanV, duty * 16.8, 0.05), meanV.toFixed(3));
    const tail = trace.slice(trace.length / 2);
    const meanI = tail.reduce((s, p) => s + p.current, 0) / tail.length;
    check(`average current at ${duty}`, Math.abs(meanI - average) / average < 0.05, `${meanI.toFixed(2)} vs ${average.toFixed(2)}`);
}

if (failures) {
    console.error(`\n${failures} check(s) failed`);
    process.exit(1);
}
console.log("esc: all checks passed");
