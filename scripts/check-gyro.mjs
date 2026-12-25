/**
 * Checks the arithmetic behind /learn/gyro.
 *
 * The rates curve is the one claim on that page a pilot can check against
 * their own configurator, so it is held to Betaflight's own numbers: the
 * defaults give 670 deg/s at full stick and a 70 deg/s slope through the
 * middle, the curve is odd and never runs backwards, and expo only ever
 * softens the middle without moving either end. The Coriolis helpers are
 * held to the physics the prose states: the push scales with shake speed and
 * rotation rate, flips with either, and the rate comes back out.
 *
 * Run with `node scripts/check-gyro.mjs`. No server, no dependencies.
 */
import {
    DEFAULT_RATES,
    actualRate,
    chaseStep,
    coriolis,
    driveVelocity,
    recoverRate,
} from "../src/lib/learn/gyro.mjs";

let failures = 0;
const check = (name, ok, detail = "") => {
    if (ok) return;
    failures += 1;
    console.error(`FAIL ${name}${detail ? `: ${detail}` : ""}`);
};
const near = (a, b, tol = 1e-9) => Math.abs(a - b) <= tol;

// Rates: Betaflight defaults.
check("full stick is 670", near(actualRate(1), 670));
check("full stick back is -670", near(actualRate(-1), -670));
check("centre is 0", actualRate(0) === 0);
check("half stick is 185 (the figure on /learn/gyro says so)", near(actualRate(0.5), 185));
const h = 1e-6;
check("slope through centre is 70", near((actualRate(h) - actualRate(-h)) / (2 * h), 70, 1e-3));

for (const rates of [
    DEFAULT_RATES,
    { center: 200, max: 800, expo: 0.5 },
    { center: 300, max: 1000, expo: 0.8 },
    { center: 100, max: 100, expo: 0 },
]) {
    let last = -Infinity;
    for (let x = -1; x <= 1.000001; x += 0.01) {
        const r = actualRate(x, rates);
        check(`odd at ${x.toFixed(2)} ${JSON.stringify(rates)}`, near(r, -actualRate(-x, rates), 1e-9));
        check(`monotonic at ${x.toFixed(2)} ${JSON.stringify(rates)}`, r >= last - 1e-9);
        last = r;
    }
    check(`max reached ${JSON.stringify(rates)}`, near(actualRate(1, rates), Math.max(rates.center, rates.max), 1e-9));
}

// Expo softens the middle and leaves the ends alone.
const soft = { ...DEFAULT_RATES, expo: 0.6 };
check("expo keeps the end", near(actualRate(1, soft), actualRate(1)));
check("expo softens half stick", actualRate(0.5, soft) < actualRate(0.5));

// Coriolis.
check("coriolis zero with no rotation", coriolis(1, 0) === 0);
check("coriolis zero with no motion", coriolis(0, 300) === 0);
check("coriolis scales with rate", near(coriolis(0.5, 400), 2 * coriolis(0.5, 200)));
check("coriolis scales with speed", near(coriolis(1, 200), 2 * coriolis(0.5, 200)));
check("coriolis flips with rate", near(coriolis(0.5, -200), -coriolis(0.5, 200)));
check("coriolis flips with direction", near(coriolis(-0.5, 200), -coriolis(0.5, 200)));
for (const rate of [-670, -90, 1, 45, 670]) {
    const v = driveVelocity(1e-5, 25000, 0.1e-6);
    check(`rate recovered ${rate}`, near(recoverRate(coriolis(v, rate), v), rate, 1e-6));
}
check("no rate at the end of the swing", recoverRate(1, 0) === null);

// The chase converges on the setpoint.
let r = 0;
for (let i = 0; i < 2000; i++) r = chaseStep(r, 300, 0.001);
check("chase settles", near(r, 300, 1e-3), String(r));

if (failures) {
    console.error(`\n${failures} check(s) failed`);
    process.exit(1);
}
console.log("gyro: all checks passed");
