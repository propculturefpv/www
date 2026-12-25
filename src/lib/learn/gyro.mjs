/**
 * The arithmetic behind /learn/gyro: what a MEMS gyro measures, and how a
 * stick position becomes a setpoint.
 *
 * Every figure on that page draws from here, and `scripts/check-gyro.mjs`
 * tests it. Plain JavaScript with no DOM, like `esc.mjs` and `dshot.mjs`.
 */

/* --- The gyro ------------------------------------------------------------- */

/**
 * Coriolis acceleration on a mass moving at velocity `v` (m/s) in a frame
 * rotating at `omegaDegS` degrees per second: a = 2 v Ω, at right angles to
 * the motion. This is the whole trick a MEMS gyro uses. It keeps a tiny mass
 * shaking back and forth on purpose, and when the chip rotates, the mass is
 * pushed sideways in proportion to how fast. Measure the sideways push and
 * you have the rotation rate.
 *
 * Sign convention for the figure: positive rotation pushes a mass moving in
 * +x toward +y. What matters, and what the check holds, is that the push
 * scales with both the speed of the shake and the rate of rotation, and
 * flips with either.
 */
export function coriolis(v, omegaDegS) {
    return 2 * v * ((omegaDegS * Math.PI) / 180);
}

/**
 * The drive motion of the proof mass: x = A sin(2πft). Its velocity is the
 * derivative, which is largest as the mass passes the middle and zero at the
 * ends, so the sideways push pulses twice per shake and is strongest
 * mid-swing. That is why the figure's sideways deflection is drawn following
 * the velocity, not the position.
 */
export const drivePosition = (amplitude, freq, t) => amplitude * Math.sin(2 * Math.PI * freq * t);
export const driveVelocity = (amplitude, freq, t) =>
    amplitude * 2 * Math.PI * freq * Math.cos(2 * Math.PI * freq * t);

/**
 * What the gyro reports, recovered from the sense signal: the sideways
 * acceleration divided by twice the drive velocity. Undefined at the ends of
 * the swing where the velocity is zero, which is why a real gyro demodulates
 * against the drive signal over many cycles instead of reading one instant.
 */
export function recoverRate(senseAccel, v) {
    if (Math.abs(v) < 1e-12) return null;
    return ((senseAccel / (2 * v)) * 180) / Math.PI;
}

/* --- Setpoint ------------------------------------------------------------- */

/**
 * Betaflight's "Actual" rates, the default since 4.3, for one axis.
 *
 * `stick` is -1..1 after deadband. `center` is the rate in degrees per second
 * per unit of stick right around the middle (center sensitivity), `max` is the
 * rate at full deflection, and `expo` (0..1) bends the curve so more of the
 * stick's travel stays soft before it climbs to max.
 *
 * Written from `applyActualRates` in Betaflight's `rc.c`:
 *   expof = |x| * (x^5 * expo + x * (1 - expo))
 *   rate  = x * center + max(0, max - center) * expof
 */
export function actualRate(stick, { center = 70, max = 670, expo = 0 } = {}) {
    const x = Math.min(1, Math.max(-1, stick));
    const ax = Math.abs(x);
    const expof = ax * (x ** 5 * expo + x * (1 - expo));
    const stickMovement = Math.max(0, max - center);
    return x * center + stickMovement * expof;
}

/** Betaflight's defaults for roll and pitch. */
export const DEFAULT_RATES = { center: 70, max: 670, expo: 0 };

/* --- The chase ------------------------------------------------------------ */

/**
 * A deliberately simple quad for the setpoint figure: its rotation rate
 * follows whatever it's asked for with a lag, as a first-order system with
 * time constant `tau` seconds, plus a disturbance (a gust, a prop wash bump)
 * the figure can add. It is not a model of PID; it is a stand-in for "a
 * flight controller doing a reasonable job", so the page can show the gap
 * between setpoint and gyro before it explains how the gap gets closed.
 *
 * Steps the state forward by `dt` and returns the new rate.
 */
export function chaseStep(rate, setpoint, dt, { tau = 0.04, disturbance = 0 } = {}) {
    const alpha = 1 - Math.exp(-dt / tau);
    return rate + (setpoint - rate) * alpha + disturbance * dt;
}
