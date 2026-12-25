#!/usr/bin/env node
/**
 * Checks on the session codec in `src/lib/auth/session.ts`, which is the
 * whole trust boundary between a browser and "this request is member X".
 * There is no server-side session store, so a bug here is not a bug in one
 * feature; it is the difference between "signed in as yourself" and "signed
 * in as whoever you can forge a cookie for."
 *
 * Everything here is pure (HMAC over strings, no network, no D1, no R2), so
 * it needs no server and no other agent's code to have landed yet.
 *
 *   node scripts/check-auth.mjs
 */

import { readFileSync } from "node:fs";
import { sign, verify, readCookie, cookieHeader, clearCookie } from "../src/lib/auth/session.ts";
import { SESSION_TTL_MS } from "../src/lib/auth/types.ts";

let checks = 0;
let failures = 0;

function check(label, cond, detail = "") {
    checks++;
    if (cond) {
        console.log(`  ok    ${label}`);
    } else {
        failures++;
        console.error(`  FAIL  ${label}${detail ? `  (${detail})` : ""}`);
    }
}

function eq(label, got, want) {
    check(label, got === want, `got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);
}

/** Flips one character in a string so the result is guaranteed different. */
function flipCharAt(str, index) {
    const chars = str.split("");
    chars[index] = chars[index] === "A" ? "B" : "A";
    return chars.join("");
}

const SECRET = "this-is-not-the-real-secret-just-a-test-one";
const OTHER_SECRET = "a-different-secret-same-length-ish";

/* --------------------------------------------------------------- round trip */

console.log("\nround trip");

const token = await sign(SECRET, { memberId: "m_abcdefghij0123456789", handle: "Leawood" });
const session = await verify(SECRET, token);
check("a signed token verifies", session !== null);
eq("memberId survives the round trip", session?.memberId, "m_abcdefghij0123456789");
eq("handle survives the round trip", session?.handle, "Leawood");

// sign() defaults expiresAt to now + SESSION_TTL_MS when the caller does not
// pass one, which is the path every real sign in takes.
const before = Date.now();
const defaultToken = await sign(SECRET, { memberId: "m_default", handle: "Default" });
const defaultSession = await verify(SECRET, defaultToken);
check(
    "a session with no explicit expiry defaults to SESSION_TTL_MS out",
    defaultSession !== null &&
        defaultSession.expiresAt >= before + SESSION_TTL_MS &&
        defaultSession.expiresAt <= Date.now() + SESSION_TTL_MS + 1000,
);

/* ------------------------------------------------------------- tampering */

console.log("\ntampering");

// The single most important check in this file. The payload segment carries
// the memberId, so if an edited payload can still verify, anyone can rewrite
// their own cookie and act as another member: take that member's one download
// of every clip, and upload as them.
//
// The tampered payload here is deliberately still VALID: it is a well formed,
// correctly encoded session naming a different member. An earlier version of
// this check flipped a random character, which usually corrupts the base64 or
// the JSON, so `verify` rejected it while parsing and never reached the
// signature at all. That version passed even with HMAC checking disabled
// entirely, which is the worst kind of security test: green for a reason that
// has nothing to do with the thing it claims to prove. Verified by disabling
// the signature check and watching this fail.
{
    const [prefix, , mac] = token.split(".");
    const forged = Buffer.from(
        JSON.stringify({ memberId: "someone-elses-id", handle: "impostor", expiresAt: Date.now() + 60_000 }),
    ).toString("base64url");
    const tampered = `${prefix}.${forged}.${mac}`;
    // Prove the forged payload really is well formed, so a rejection can only
    // have come from the signature.
    const decoded = JSON.parse(Buffer.from(forged, "base64url").toString("utf8"));
    eq("the forged payload is itself valid", decoded.memberId, "someone-elses-id");
    check("a re-written payload fails verification", (await verify(SECRET, tampered)) === null);
}

// Same idea, but the attacker edits the signature instead of the payload
// (for instance, replays an old mac against a payload they altered by other
// means). Either half moving alone has to fail.
{
    const [prefix, body, mac] = token.split(".");
    const tamperedMac = flipCharAt(mac, Math.floor(mac.length / 2));
    const tampered = `${prefix}.${body}.${tamperedMac}`;
    check("a flipped character in the signature fails verification", (await verify(SECRET, tampered)) === null);
}

// This is what makes secret rotation work at all: a token signed under the
// old secret must not verify under the new one, or rotation would not
// actually invalidate anything.
check(
    "a token signed with a different secret fails",
    (await verify(OTHER_SECRET, token)) === null,
);

/* --------------------------------------------------------------- expiry */

console.log("\nexpiry");

const expired = await sign(SECRET, {
    memberId: "m_expired",
    handle: "Old",
    expiresAt: Date.now() - 1000,
});
check("an expired session fails to verify", (await verify(SECRET, expired)) === null);

const notYetExpired = await sign(SECRET, {
    memberId: "m_fresh",
    handle: "New",
    expiresAt: Date.now() + 1000,
});
check("a session expiring in the future still verifies", (await verify(SECRET, notYetExpired)) !== null);

/* ---------------------------------------------------------------- garbage */

console.log("\ngarbage input");

// verify() has to return null for anything malformed and never throw, since
// it runs on every request against a cookie header an attacker fully
// controls. A thrown exception here would be a 500 on every page for anyone
// carrying a bad cookie, which is worse than just treating them as signed out.
const validBody = token.split(".")[1];
const validMac = token.split(".")[2];

const garbageInputs = [
    "",
    null,
    "v1",
    "v1.a",
    "a.b.c",
    // Right shape, wrong version. A future format change must not be
    // silently accepted by today's verifier.
    `v2.${validBody}.${validMac}`,
    // An extra segment. The split-on-"." parse has to reject this rather
    // than just reading the first three parts and ignoring the rest.
    `v1.${validBody}.${validMac}.extra`,
    // Segments that are not valid base64url at all.
    "v1.!!!not-base64!!!.???also-not???",
    "v1..",
    "v1. . ",
];

for (const bad of garbageInputs) {
    let result;
    let threw = false;
    try {
        result = await verify(SECRET, bad);
    } catch {
        threw = true;
    }
    check(`verify(${JSON.stringify(bad)}) returns null and does not throw`, !threw && result === null);
}

/* --------------------------------------------------------- payload is not secret */

console.log("\npayload confidentiality");

// The payload segment is base64, not encryption, so anyone holding the
// cookie can read it. That is expected and fine: it only ever contains the
// member's own id and handle, which they already know. What matters is
// integrity (they cannot change it and have it still verify), not
// confidentiality, and the tampering checks above cover that.
{
    const [, body] = token.split(".");
    const padded = body.replace(/-/g, "+").replace(/_/g, "/");
    const decoded = JSON.parse(Buffer.from(padded, "base64").toString("utf8"));
    eq("the payload is plain, readable JSON containing the memberId", decoded.memberId, "m_abcdefghij0123456789");
}

/* -------------------------------------------------------------- readCookie */

console.log("\nreadCookie");

function reqWithCookie(header) {
    return new Request("https://propculturefpv.com/", header ? { headers: { cookie: header } } : {});
}

eq(
    "finds the named cookie among several",
    readCookie(reqWithCookie("a=1; pc_session=abc123; b=2"), "pc_session"),
    "abc123",
);
eq(
    "handles surrounding whitespace around the pair",
    readCookie(reqWithCookie("a=1;  pc_session=abc123 ; b=2"), "pc_session"),
    "abc123",
);
eq("returns null when the cookie is absent", readCookie(reqWithCookie("a=1; b=2"), "pc_session"), null);
eq("returns null with no Cookie header at all", readCookie(reqWithCookie(null), "pc_session"), null);

// A cookie named "xpc_session" is a different cookie, not "pc_session" with
// noise in front. A suffix match here would let an unrelated cookie (or one
// an attacker sets on a shared domain) be read as the session.
eq(
    "is not confused by a cookie whose name merely ends the same",
    readCookie(reqWithCookie("xpc_session=bogus; pc_session=real"), "pc_session"),
    "real",
);
eq(
    "and the reverse order does not confuse it either",
    readCookie(reqWithCookie("pc_session=real; xpc_session=bogus"), "pc_session"),
    "real",
);

/* ------------------------------------------------------------- cookieHeader */

console.log("\ncookieHeader");

const secureHeader = cookieHeader("thevalue", { maxAge: 1209600, secure: true });
check("includes HttpOnly", /(^|; )HttpOnly(;|$)/.test(secureHeader));
check("includes SameSite=Lax", /SameSite=Lax/.test(secureHeader));
// Lax rather than Strict on purpose: the Discord OAuth callback lands as a
// top level cross-site navigation (Discord redirects the browser back to
// our /api/auth/callback), and a Strict cookie is not sent on that first
// request. That would leave the member's session minted and stored, but the
// callback page would not see it, and they would land back on the site
// still looking signed out. Lax still refuses the cookie on cross-site
// subrequests and form posts, which is the case that actually matters for CSRF.
check("includes Path=/", /Path=\//.test(secureHeader));
check("includes Max-Age", /Max-Age=1209600/.test(secureHeader));
check("includes Secure when secure=true", /(^|; )Secure(;|$)/.test(secureHeader));

const insecureHeader = cookieHeader("thevalue", { maxAge: 1209600, secure: false });
check("omits Secure when secure=false", !/Secure/.test(insecureHeader));
// A local dev server over plain http never sends Secure, or the cookie is
// dropped by the browser and nobody can stay signed in locally at all.
check("still includes HttpOnly and SameSite=Lax without Secure", /HttpOnly/.test(insecureHeader) && /SameSite=Lax/.test(insecureHeader));

/* -------------------------------------------------------------- clearCookie */

console.log("\nclearCookie");

const cleared = clearCookie(true);
check("clearCookie sets Max-Age=0", /Max-Age=0(;|$)/.test(cleared));
check("clearCookie still marks HttpOnly", /HttpOnly/.test(cleared));
check("clearCookie(false) omits Secure", !/Secure/.test(clearCookie(false)));

/* ---------------------------------------------------------------- migration */

console.log("\nmigration invariants");

// These two constraints are the entire safety net for "one download per
// member" and "one member per Discord account." Neither is enforced in
// application code, so if either is ever dropped from a future migration
// (a rewrite, a squash, a careless ALTER TABLE) these checks are the only
// thing that notices before it ships.
const migrationPath = new URL("../migrations/0001_members_and_downloads.sql", import.meta.url);
const migration = readFileSync(migrationPath, "utf8");

// A primary key on (clip_id, member_id) is what makes "one download per
// member" atomic: INSERT OR IGNORE either inserts the row or is silently
// ignored because it already exists, and `meta.changes` tells the caller
// which one happened, all in a single statement with no read-then-write
// race. Lose this and the limit degrades into a suggestion: two concurrent
// requests can both read "no download yet" and both write, handing the
// member a second download of a clip meant to allow exactly one.
check(
    "downloads has a PRIMARY KEY on (clip_id, member_id)",
    /downloads\s*\(([^;]*?)\)\s*;/is.test(migration) &&
        /PRIMARY KEY\s*\(\s*clip_id\s*,\s*member_id\s*\)/i.test(migration),
);

// A UNIQUE constraint on (provider, provider_id) is what makes signing in
// twice find the same member instead of minting a new one. Without it, a
// member who signs out and back in (or hits the callback twice, which
// OAuth redirects make easy) gets a second row with a fresh id, and their
// whole download history is silently invisible from the new id going
// forward, since it is keyed to the old one.
check(
    "members has a UNIQUE constraint on (provider, provider_id)",
    /UNIQUE\s*\(\s*provider\s*,\s*provider_id\s*\)/i.test(migration),
);

/* ----------------------------------------------------------------- result */

console.log(`\n${checks - failures}/${checks} checks passed`);
process.exit(failures > 0 ? 1 : 0);
