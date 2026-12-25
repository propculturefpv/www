/**
 * Checks the DShot arithmetic behind /learn/dshot.
 *
 * The figures on that page draw whatever `src/lib/learn/dshot.mjs` returns, so
 * a wrong checksum there is a wrong diagram that renders perfectly. These are
 * the vectors that would catch it: the worked example from the Betaflight DShot
 * docs, the inverted checksum bidirectional mode uses, the rule that any single
 * flipped bit fails the check (the claim the noise figure is built on), and a
 * round trip of the eRPM period encoding across the range a quad actually runs.
 *
 * Run with `node scripts/check-dshot.mjs`. No server, no dependencies.
 */
import {
    bits,
    checksum,
    decodePeriod,
    encodePeriod,
    erpmPeriodMicros,
    exchangeMicros,
    frame,
    frameIsValid,
    frameMicros,
    replyWord,
    throttleToValue,
} from "../src/lib/learn/dshot.mjs";

let failures = 0;
const check = (name, ok, detail = "") => {
    if (ok) return;
    failures += 1;
    console.error(`FAIL ${name}${detail ? `: ${detail}` : ""}`);
};

// Betaflight's own example: 1046, no telemetry, checksum 0110.
check("1046 checksum", checksum(1046) === 0b0110, checksum(1046).toString(2));
check(
    "1046 frame",
    bits(frame(1046)).join("") === "1000001011000110",
    bits(frame(1046)).join(""),
);

// Bidirectional inverts the checksum and nothing else.
for (const v of [48, 1046, 2047]) {
    check(
        `bidir inverts ${v}`,
        checksum(v, false, true) === (~checksum(v) & 0xf),
    );
    check(`bidir frame valid ${v}`, frameIsValid(frame(v, true, true), true));
    check(`bidir frame not valid as normal ${v}`, !frameIsValid(frame(v, true, true), false));
}

// Throttle mapping hits both ends of the 48..2047 range.
check("throttle 0", throttleToValue(0) === 48);
check("throttle 1", throttleToValue(1) === 2047);

// Every single bit flip of every frame is caught. The page says so.
let missed = 0;
for (let v = 48; v <= 2047; v++) {
    for (const t of [false, true]) {
        const word = frame(v, t);
        if (!frameIsValid(word)) missed += 1;
        for (let b = 0; b < 16; b++) {
            if (frameIsValid(word ^ (1 << b))) missed += 1;
        }
    }
}
check("every single bit flip is rejected", missed === 0, `${missed} slipped through`);

// Timing the page prints.
check("DShot600 frame ~26.7us", Math.abs(frameMicros(600) - 26.67) < 0.01);
check("DShot300 frame ~53.3us", Math.abs(frameMicros(300) - 53.33) < 0.01);
check("bidir DShot600 fits an 8k loop", exchangeMicros(600).total < 125);
check("bidir DShot300 does not fit an 8k loop", exchangeMicros(300).total > 125);

// eRPM period round trip: within one mantissa step of the real period.
for (let rpm = 1000; rpm <= 60000; rpm += 250) {
    const period = erpmPeriodMicros(rpm, 7);
    const { word12, mantissa } = encodePeriod(period);
    const back = decodePeriod(word12);
    check(`mantissa fits ${rpm}`, mantissa <= 0x1ff);
    const step = 1 << ((word12 >> 9) & 7);
    check(`period round trip ${rpm}rpm`, Math.abs(back - period) < step, `${period} -> ${back}`);
    const reply = replyWord(word12);
    const fold = (reply ^ (reply >> 4) ^ (reply >> 8) ^ (reply >> 12)) & 0xf;
    check(`reply checksum folds to 0xF ${rpm}`, fold === 0xf);
}

if (failures) {
    console.error(`\n${failures} check(s) failed`);
    process.exit(1);
}
console.log("dshot: all checks passed");
