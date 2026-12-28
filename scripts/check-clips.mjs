#!/usr/bin/env node
/**
 * Checks on the pieces of the clip drop that decide whether a clip is safe to
 * serve or safe to delete.
 *
 * The upload path itself needs R2, so it is exercised by `npm run preview` and
 * a real file rather than from here. What is checked here is everything that
 * runs on untrusted input and has no second chance: what counts as a video,
 * what counts as an id, and whether a clip's record survives the round trip
 * into R2's metadata and back with its expiry intact. Get the last one wrong
 * and clips stop expiring, which is the only promise this tool makes.
 *
 *   node scripts/check-clips.mjs
 */

import {
    TTL_MS,
    MAX_PARTS,
    PART_SIZE,
    MAX_CLIP_BYTES,
    R2_MAX_PUT_BYTES,
} from "../src/lib/clips/config.ts";
import { isClipId, newClipId, newOwnerToken, hashToken, safeEqual } from "../src/lib/clips/id.ts";
import { sniffContainer, isJpeg } from "../src/lib/clips/sniff.ts";
import {
    buildMeta,
    encodeMeta,
    decodeMeta,
    cleanFilename,
    cleanTitle,
    isExpired,
    humanRemaining,
} from "../src/lib/clips/meta.ts";
import { downloadEach } from "../src/lib/clips/download-all.js";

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

/* --------------------------------------------------------------- helpers */

/** An ISO base media header: size, "ftyp", then the brand. */
function ftyp(brand) {
    const bytes = new Uint8Array(32);
    bytes.set([0, 0, 0, 32], 0);
    for (let i = 0; i < 4; i++) bytes[4 + i] = "ftyp".charCodeAt(i);
    for (let i = 0; i < 4; i++) bytes[8 + i] = brand.charCodeAt(i);
    return bytes;
}

/** An EBML header with the DocType string sitting where a real one puts it. */
function ebml(docType) {
    const bytes = new Uint8Array(64);
    bytes.set([0x1a, 0x45, 0xdf, 0xa3], 0);
    for (let i = 0; i < docType.length; i++) bytes[24 + i] = docType.charCodeAt(i);
    return bytes;
}

/* ------------------------------------------------------------- container */

console.log("\ncontainer sniffing");

eq("mp4 by isom brand", sniffContainer(ftyp("isom")), "video/mp4");
eq("mp4 by avc1 brand", sniffContainer(ftyp("avc1")), "video/mp4");
// Deliberately not video/quicktime: Chrome's canPlayType refuses that string,
// so a .mov labelled honestly is a .mov that will not play.
eq("quicktime is served as mp4", sniffContainer(ftyp("qt  ")), "video/mp4");
eq("unknown brand is still ISO media", sniffContainer(ftyp("zzzz")), "video/mp4");

// These share the ISO container with video and are not video. A phone hands
// you .heic constantly, so this is the difference between a clip drop and free
// photo hosting.
eq("a heic still is refused", sniffContainer(ftyp("heic")), null);
eq("a heif still is refused", sniffContainer(ftyp("mif1")), null);
eq("an avif still is refused", sniffContainer(ftyp("avif")), null);
eq("bare aac audio is refused", sniffContainer(ftyp("M4A ")), null);
eq("webm by doctype", sniffContainer(ebml("webm")), "video/webm");
eq("matroska passes as webm", sniffContainer(ebml("matroska")), "video/webm");
eq("EBML with no doctype is refused", sniffContainer(ebml("")), null);

// The things this exists to keep out of the bucket.
eq("zip is refused", sniffContainer(new Uint8Array([0x50, 0x4b, 3, 4, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0])), null);
eq("elf is refused", sniffContainer(new Uint8Array([0x7f, 0x45, 0x4c, 0x46, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0])), null);
eq("html is refused", sniffContainer(new TextEncoder().encode("<!doctype html><html>")), null);
eq("a short read is refused", sniffContainer(new Uint8Array([0, 0, 0, 32, 102, 116, 121, 112])), null);

// A file whose extension lies. Only the bytes are consulted, so this is a zip
// no matter what it is called, which is the whole point of sniffing.
eq(
    "a zip named .mp4 is still a zip",
    sniffContainer(new Uint8Array([0x50, 0x4b, 3, 4, ...new Array(12).fill(0)])),
    null,
);

check("jpeg magic", isJpeg(new Uint8Array([0xff, 0xd8, 0xff, 0xe0])));
check("png is not a jpeg", !isJpeg(new Uint8Array([0x89, 0x50, 0x4e, 0x47])));

/* ------------------------------------------------------------------- ids */

console.log("\nids and tokens");

const id = newClipId();
eq("a fresh id is 20 characters", id.length, 20);
check("a fresh id validates", isClipId(id));
check("ids are unique across a thousand draws", new Set(Array.from({ length: 1000 }, newClipId)).size === 1000);
check("owner tokens are long", newOwnerToken().length >= 50);

// Everything that must not be accepted as an id, since ids are concatenated
// straight into an R2 key and echoed into a page.
for (const bad of [
    "",
    "short",
    "0123456789012345678901234567890",
    "../../../etc/passwd",
    "0123456789012345678i",
    "0123456789012345678L",
    "0123456789012345678/",
    "0123456789012345678 ",
    null,
    undefined,
    12345,
    {},
]) {
    check(`rejects id ${JSON.stringify(bad)}`, !isClipId(bad));
}

const token = newOwnerToken();
const digest = await hashToken(token);
eq("hash is sha-256 hex", digest.length, 64);
check("the same token hashes the same way", (await hashToken(token)) === digest);
check("a different token does not", (await hashToken(newOwnerToken())) !== digest);
check("safeEqual matches", safeEqual(digest, digest));
// Flip the first character to something it definitely is not. Building the
// near miss as "0" + rest looked fine and failed about one run in sixteen,
// because a digest starting with 0 made the "different" string identical.
const nearMiss = (digest[0] === "0" ? "1" : "0") + digest.slice(1);
check("the near miss really differs", nearMiss !== digest);
check("safeEqual rejects a near miss", !safeEqual(digest, nearMiss));
check("safeEqual rejects a length mismatch", !safeEqual(digest, digest.slice(0, 60)));

/* -------------------------------------------------------------- metadata */

console.log("\nmetadata round trip");

const now = Date.UTC(2026, 7, 22, 12, 0, 0);
const meta = buildMeta({
    filename: "DJI_0042.MP4",
    contentType: "video/mp4",
    title: "Leawood, third gap",
    ownerHash: digest,
    duration: 42.6,
    width: 3840,
    height: 2160,
    now,
});

eq("expiry is three days out", meta.expiresAt - meta.createdAt, TTL_MS);

const round = decodeMeta(encodeMeta(meta));
eq("filename survives", round.filename, "DJI_0042.MP4");
eq("title survives", round.title, "Leawood, third gap");
eq("content type survives", round.contentType, "video/mp4");
eq("owner hash survives", round.ownerHash, digest);
eq("expiry survives exactly", round.expiresAt, meta.expiresAt);
eq("duration is rounded to seconds", round.duration, 43);
eq("width survives", round.width, 3840);

// Unicode has to make it through the header encoding intact, because plenty of
// pilots name files in something other than ASCII.
const unicode = decodeMeta(
    encodeMeta(buildMeta({ filename: "ドローン.mp4", contentType: "video/mp4", title: "Café, gap dos", ownerHash: digest, now })),
);
eq("unicode filename survives", unicode.filename, "ドローン.mp4");
eq("unicode title survives", unicode.title, "Café, gap dos");

// A record we cannot read an expiry or an owner out of is one we cannot police,
// so it has to come back as "not a clip" rather than as a clip with defaults.
eq("a record with no expiry is not a clip", decodeMeta({ cr: "1", oh: "x", ct: "video/mp4" }), null);
eq("a record with no owner is not a clip", decodeMeta({ cr: "1", ex: "2", ct: "video/mp4" }), null);
eq("a record with no type is not a clip", decodeMeta({ cr: "1", ex: "2", oh: "x" }), null);
eq("an empty record is not a clip", decodeMeta({}), null);
eq("no record at all is not a clip", decodeMeta(undefined), null);
eq("a non-numeric expiry is not a clip", decodeMeta({ cr: "1", ex: "soon", oh: "x", ct: "video/mp4" }), null);

// The metadata budget is 2 KiB and the title is the only field a user controls
// the length of, so a hostile title must not be able to blow it.
const huge = buildMeta({
    filename: "x".repeat(500),
    contentType: "video/mp4",
    title: "ü".repeat(500),
    ownerHash: digest,
    now,
});
const encodedSize = Object.entries(encodeMeta(huge)).reduce((n, [k, v]) => n + k.length + v.length, 0);
check(`an oversized title still fits the record (${encodedSize} bytes)`, encodedSize < 2048, `${encodedSize} bytes`);

/* ------------------------------------------------------------- sanitising */

console.log("\nsanitising");

eq("a path is reduced to its filename", cleanFilename("/Volumes/DVR/../DJI_0042.MP4"), "DJI_0042.MP4");
eq("a windows path too", cleanFilename("C:\\DCIM\\hdz_0168.mp4"), "hdz_0168.mp4");
// A newline in a filename reaches a Content-Disposition header, so it has to
// die here or it is a response splitting bug.
eq("newlines are stripped", cleanFilename("a\r\nb.mp4"), "ab.mp4");
eq("quotes are stripped", cleanFilename('e"vil.mp4'), "evil.mp4");
eq("an empty name gets a default", cleanFilename(""), "clip.mp4");
eq("a non-string gets a default", cleanFilename(null), "clip.mp4");
check("a long name is truncated", cleanFilename("y".repeat(400)).length <= 100);
eq("whitespace in a title collapses", cleanTitle("  a\t\t b \n c  "), "a b c");
eq("a non-string title is empty", cleanTitle(undefined), "");
check("a long title is truncated", cleanTitle("z".repeat(400)).length <= 120);

/* ----------------------------------------------------------------- expiry */

console.log("\nexpiry");

check("a fresh clip is not expired", !isExpired(meta, meta.createdAt));
check("one second before the date it is not expired", !isExpired(meta, meta.expiresAt - 1000));
check("on the date it is expired", isExpired(meta, meta.expiresAt));
check("after the date it is expired", isExpired(meta, meta.expiresAt + 1));

eq("three days reads as 3 days", humanRemaining(meta, meta.createdAt), "3 days");
// The one that made this round instead of floor. A pilot who has just watched
// the upload finish must not be told it goes in two days.
eq("a second after upload still reads as 3 days", humanRemaining(meta, meta.createdAt + 1000), "3 days");
eq("a day and a half rounds up", humanRemaining(meta, meta.expiresAt - 36 * 3600000), "2 days");
eq("one day reads as 1 day", humanRemaining(meta, meta.expiresAt - 86400000), "1 day");
eq("two hours reads as hours", humanRemaining(meta, meta.expiresAt - 2 * 3600000), "2 hours");
eq("five minutes reads as minutes", humanRemaining(meta, meta.expiresAt - 5 * 60000), "5 minutes");
eq("the last stretch has its own wording", humanRemaining(meta, meta.expiresAt - 5000), "under a minute");
eq("past the date it is gone", humanRemaining(meta, meta.expiresAt + 5000), "gone");

/* ------------------------------------------------------------------ sizes */

console.log("\nsize limits");

// This is the only thing bounding a real upload, since the size declared at
// create is never checked against what actually arrives.
eq("parts times part size is the clip limit", MAX_PARTS * PART_SIZE, MAX_CLIP_BYTES);
check("a part fits well inside the Workers body limit", PART_SIZE <= 90 * 1024 * 1024);
check("R2 minimum part size is respected", PART_SIZE >= 5 * 1024 * 1024);
check("part count stays under R2's ceiling", MAX_PARTS <= 10000);
check("a clip can be at least 15 GB", MAX_CLIP_BYTES >= 15e9);
check("the retitle guard sits below the clip limit", R2_MAX_PUT_BYTES < MAX_CLIP_BYTES);

/* ---------------------------------------------------------- download all */

console.log("\ndownloading a whole collection");

/**
 * A server that keeps the ledger and a browser that obeys `blocks`. Records
 * whether any download was started while the one before it was still unspent.
 */
async function runAll(ids, { statuses = {}, blocks = [], slow = 0 } = {}) {
    const spent = new Set();
    const started = [];
    const done = [];
    let pending = null;
    let overlapped = false;
    const ended = await downloadEach(ids, {
        ask: async (id) => (spent.has(id) ? 403 : (statuses[id] ?? 200)),
        start: (id) => {
            if (pending) overlapped = true;
            started.push(id);
            pending = { id, waits: slow };
        },
        wait: async () => {
            if (!pending || blocks.includes(pending.id)) return;
            if (pending.waits-- > 0) return;
            spent.add(pending.id);
            pending = null;
        },
        onDone: (id, status) => done.push(`${id}:${status}`),
        tries: 5,
    });
    return { ended, started: started.join(), done: done.join(), overlapped };
}

const all = await runAll(["a", "b", "c"], { slow: 2 });
eq("every clip is started", all.started, "a,b,c");
eq("and the run says so", all.ended, "done");
check("none starts before the last one reached the server", !all.overlapped);

const some = await runAll(["a", "b", "c", "d"], { statuses: { a: 403, b: 410, c: 404 } });
eq("a taken, expired or deleted clip is skipped, not started", some.started, "d");
eq("and reported with its reason", some.done, "a:403,b:410,c:404,d:200");

const blocked = await runAll(["a", "b", "c"], { blocks: ["b"] });
eq("a blocked download stops the run", blocked.ended, "blocked");
eq("and nothing after it is started", blocked.started, "a,b");
eq("and it is not counted as taken", blocked.done, "a:200");

const out = await runAll(["a", "b"], { statuses: { a: 401 } });
eq("a lost session stops before starting anything", `${out.ended}:${out.started}`, "signed-out:");
const down = await runAll(["a", "b"], { statuses: { a: 0 } });
eq("so does an unreachable server", `${down.ended}:${down.started}`, "error:");

/* ----------------------------------------------------------------- result */

console.log(`\n${checks - failures}/${checks} checks passed`);
process.exit(failures > 0 ? 1 : 0);
