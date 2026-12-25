#!/usr/bin/env node
/**
 * End to end checks on the clip drop, against a real Workers runtime.
 *
 * `check-clips.mjs` covers the pure decisions. This covers the parts that only
 * exist once R2 is in the picture: whether a multipart upload actually
 * assembles, whether a range request comes back as a range, and whether an
 * owner token is the only thing that can take a clip down. Those are the ones
 * that break silently, because a clip that fails to assemble still returns 200
 * from every endpoint along the way.
 *
 * Needs the site running under the Workers runtime, not `astro dev`, since
 * `astro dev` has no bucket bound:
 *
 *   npm run build && npx wrangler dev --port 8788
 *   node scripts/check-clip-drop.mjs
 *
 * State goes to the local miniflare bucket under .wrangler, never to R2.
 */

import fs from "node:fs";
import { sign } from "../src/lib/auth/session.ts";

const BASE = process.env.CLIP_DROP_BASE || "http://127.0.0.1:8788";

/**
 * The origin the Worker believes it is serving, which is not always the one you
 * connected to.
 *
 * Astro's CSRF check compares the Origin header against the request URL, and
 * `wrangler dev --remote` runs the Worker on Cloudflare's edge while proxying
 * from localhost, so the Worker sees its workers.dev hostname and refuses every
 * PUT and DELETE that claims to come from 127.0.0.1. Set CLIP_DROP_ORIGIN to
 * the value the Worker sees when running against remote bindings:
 *
 *   CLIP_DROP_ORIGIN=https://propculture.hi-a0f.workers.dev node scripts/check-clip-drop.mjs
 *
 * Running against remote bindings is worth the trouble: miniflare and R2 do not
 * agree about everything, and the divergence that matters here is that R2 does
 * not populate customMetadata on the object returned by completing a multipart
 * upload, while miniflare does. That shipped a 500 to production which every
 * local run called green.
 */
const ORIGIN = process.env.CLIP_DROP_ORIGIN || BASE;

/**
 * Signs in without Discord.
 *
 * Uploading and downloading now need a club member, and the real sign in is
 * Discord OAuth, which cannot run from a script and should not have a bypass
 * route sitting in the app waiting to be reachable in production. So this mints
 * a session cookie the same way the Worker does, with the same HMAC codec and
 * the same secret out of .dev.vars.
 *
 * That means these checks exercise the real cookie verification path rather
 * than a test-only one. What they deliberately do not cover is the OAuth
 * handshake itself, which needs Discord credentials and a browser.
 *
 * The member ids are made up. Nothing has a foreign key to `members`, because
 * the download ledger only ever needs to know that two requests came from the
 * same person, so a synthetic id is as good as a real one here.
 */
function devSecret() {
    const raw = fs.readFileSync(new URL("../.dev.vars", import.meta.url), "utf8");
    const line = raw.match(/^SESSION_SECRET\s*=\s*"?([^"\n]+)"?/m);
    if (!line) {
        console.error("\n  No SESSION_SECRET in .dev.vars. Copy .dev.vars.example across.\n");
        process.exit(2);
    }
    return line[1];
}

const memberCookie = async (memberId, handle) =>
    `pc_session=${encodeURIComponent(await sign(devSecret(), { memberId, handle }))}`;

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

const eq = (label, got, want) =>
    check(label, got === want, `got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);

/** A file that sniffs as an mp4 and is big enough to need several parts. */
function fakeClip(bytes) {
    const buf = new Uint8Array(bytes);
    buf.set([0, 0, 0, 32], 0);
    for (let i = 0; i < 4; i++) buf[4 + i] = "ftyp".charCodeAt(i);
    for (let i = 0; i < 4; i++) buf[8 + i] = "isom".charCodeAt(i);
    // A recognisable pattern, so a part landing in the wrong order shows up as
    // a content mismatch rather than as a file that is merely the right size.
    for (let i = 16; i < bytes; i++) buf[i] = i % 251;
    return buf;
}

const b64 = (bytes) => Buffer.from(bytes).toString("base64");

/**
 * Every request goes out with an Origin header, because Astro's CSRF check
 * refuses a PUT or a DELETE that arrives without one.
 *
 * That check is wanted and is left on. It is worth knowing about before
 * debugging these routes by hand, though: a browser sets Origin on every
 * same-origin fetch it makes, and curl sets it on none, so the same request
 * that works in the app comes back "Cross-site DELETE form submissions are
 * forbidden" from a terminal.
 */
let SESSION = "";

async function req(path, init = {}, attempt = 0) {
    const res = await fetch(`${BASE}${path}`, {
        ...init,
        headers: {
            origin: ORIGIN,
            ...(SESSION ? { cookie: SESSION } : {}),
            ...(init.headers || {}),
        },
    });

    // `wrangler dev` watches .wrangler/state and reloads the Worker when it
    // changes. The first KV write of a run recreates the directory if it was
    // cleared, which trips the watcher and kills whatever request was in
    // flight, and the suite then dies on "Your worker restarted mid-request"
    // instead of reporting a result. It is a dev server artifact and nothing to
    // do with the product, so absorb it here rather than letting it read as a
    // failure. One retry only; a second one means something real is wrong.
    if (res.status >= 500 && attempt === 0) {
        const text = await res.clone().text().catch(() => "");
        if (/worker restarted/i.test(text)) {
            await new Promise((r) => setTimeout(r, 2000));
            return req(path, init, 1);
        }
    }
    return res;
}

/** Deliberately signed out, for checking that a gate actually gates. */
const anon = (path, init = {}) =>
    fetch(`${BASE}${path}`, { ...init, headers: { origin: ORIGIN, ...(init.headers || {}) } });

async function main() {
    console.log(`\nagainst ${BASE}`);

    const reachable = await req(`/tools/drop/`).catch(() => null);
    if (!reachable || !reachable.ok) {
        console.error(
            `\nCould not reach ${BASE}. Start it first:\n  npm run build && npx wrangler dev --port 8788\n`,
        );
        process.exit(2);
    }
    check("the drop page serves", reachable.ok);

    /* ----------------------------------------------------------- the gate */

    console.log("\nupload needs a member");

    // Before signing in, every upload route must refuse. If any of these ever
    // starts returning 200 the whole membership requirement is decorative.
    const anonCreate = await anon("/api/clips/create", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ filename: "a.mp4", size: 1024, head: b64(fakeClip(64).slice(0, 64)) }),
    });
    eq("create refuses a stranger", anonCreate.status, 401);

    const anonPart = await anon("/api/clips/aaaaaaaaaaaaaaaaaaaa/part?upload=x&n=1", {
        method: "PUT",
        body: new Uint8Array([1, 2, 3]),
    });
    eq("part refuses a stranger", anonPart.status, 401);

    const anonComplete = await anon("/api/clips/aaaaaaaaaaaaaaaaaaaa/complete", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ uploadId: "x", parts: [] }),
    });
    eq("complete refuses a stranger", anonComplete.status, 401);

    SESSION = await memberCookie("mem0000000000000001", "nicholas");
    check("signed in as a member", SESSION.length > 40);

    /* ------------------------------------------------------- happy path */

    console.log("\nuploading");

    const SIZE = 20 * 1024 * 1024;
    const clip = fakeClip(SIZE);

    const createRes = await req(`/api/clips/create`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
            filename: "hdz_0168.mp4",
            size: SIZE,
            title: "Leawood, third gap",
            head: b64(clip.slice(0, 64)),
            duration: 47,
            width: 1920,
            height: 1080,
        }),
    });
    const created = await createRes.json();
    eq("create returns 200", createRes.status, 200);
    check("create returns an id", typeof created.id === "string" && created.id.length === 20);
    check("create returns an owner token", typeof created.ownerToken === "string");
    check("create returns an upload id", typeof created.uploadId === "string");
    eq("create sniffed the type from the bytes", created.contentType, "video/mp4");
    eq("create expects the right number of parts", created.partCount, Math.ceil(SIZE / created.partSize));

    const { id, ownerToken, uploadId, partSize, partCount } = created;

    const parts = [];
    for (let i = 0; i < partCount; i++) {
        const slice = clip.slice(i * partSize, Math.min((i + 1) * partSize, SIZE));
        const res = await req(
            `/api/clips/${id}/part?upload=${encodeURIComponent(uploadId)}&n=${i + 1}`,
            { method: "PUT", body: slice },
        );
        if (res.status !== 200) {
            check(`part ${i + 1} uploads`, false, `status ${res.status}`);
            break;
        }
        parts.push(await res.json());
    }
    eq("every part uploaded", parts.length, partCount);

    const completeRes = await req(`/api/clips/${id}/complete`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        // Deliberately out of order. The client uploads several at once and
        // reports them as they land, so the server has to sort them.
        body: JSON.stringify({ uploadId, parts: [...parts].reverse() }),
    });
    const clipInfo = await completeRes.json();
    eq("complete returns 200", completeRes.status, 200);
    eq("the assembled size is right", clipInfo.size, SIZE);
    eq("the title survived", clipInfo.title, "Leawood, third gap");
    check("the share url points at the clip", String(clipInfo.url).endsWith(`/c/${id}`));
    // Built from the host the request arrived on, so a link copied off a
    // preview deployment does not silently point at production.
    eq("the share url uses this host", String(clipInfo.url), `${ORIGIN}/c/${id}`);

    const threeDays = 3 * 24 * 60 * 60 * 1000;
    const ttl = clipInfo.expiresAt - clipInfo.createdAt;
    eq("it expires in three days", ttl, threeDays);

    /* ---------------------------------------------------------- serving */

    console.log("\nserving");

    const page = await req(`/c/${id}`);
    const html = await page.text();
    eq("the share page serves", page.status, 200);
    check("the page names the clip", html.includes("Leawood, third gap"));
    check("the page is not indexable", /noindex/.test(html));
    check("the page advertises the video for unfurls", html.includes(`/c/${id}/video`));

    const whole = await req(`/c/${id}/video`);
    const body = new Uint8Array(await whole.arrayBuffer());
    eq("the video serves", whole.status, 200);
    eq("the whole file comes back", body.length, SIZE);
    eq("the content type is right", whole.headers.get("content-type"), "video/mp4");
    eq("ranges are advertised", whole.headers.get("accept-ranges"), "bytes");
    check(
        "the bytes are the bytes we sent",
        body[16] === clip[16] && body[SIZE - 1] === clip[SIZE - 1] && body[9_000_001] === clip[9_000_001],
    );

    // A range that straddles a part boundary, which is where a multipart
    // assembly problem would actually show up.
    const boundary = partSize - 8;
    const ranged = await req(`/c/${id}/video`, {
        headers: { range: `bytes=${boundary}-${boundary + 15}` },
    });
    const rangedBody = new Uint8Array(await ranged.arrayBuffer());
    eq("a range request returns 206", ranged.status, 206);
    eq("content-range is right", ranged.headers.get("content-range"), `bytes ${boundary}-${boundary + 15}/${SIZE}`);
    eq("content-length matches the range", ranged.headers.get("content-length"), "16");
    eq("the range is 16 bytes", rangedBody.length, 16);
    check(
        "the range spans the part boundary correctly",
        rangedBody.every((byte, i) => byte === clip[boundary + i]),
    );

    const head = await req(`/c/${id}/video`, { method: "HEAD" });
    eq("HEAD works for unfurlers", head.status, 200);
    eq("HEAD reports the size", head.headers.get("content-length"), String(SIZE));

    const download = await req(`/c/${id}/video?download=1`);
    check(
        "the download link asks for a save",
        /attachment/.test(download.headers.get("content-disposition") || ""),
        download.headers.get("content-disposition"),
    );
    check(
        "and keeps the filename",
        /hdz_0168\.mp4/.test(download.headers.get("content-disposition") || ""),
    );
    await download.arrayBuffer();

    /* ----------------------------------------------------------- poster */

    console.log("\nposter");

    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, ...new Array(64).fill(7)]);
    const noToken = await req(`/api/clips/${id}/poster`, { method: "PUT", body: jpeg });
    eq("a poster with no token is refused", noToken.status, 401);

    const wrongToken = await req(`/api/clips/${id}/poster`, {
        method: "PUT",
        headers: { "x-clip-token": "not-the-token" },
        body: jpeg,
    });
    eq("a poster with the wrong token is refused", wrongToken.status, 403);

    const notJpeg = await req(`/api/clips/${id}/poster`, {
        method: "PUT",
        headers: { "x-clip-token": ownerToken },
        body: new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0]),
    });
    eq("a poster that is not a jpeg is refused", notJpeg.status, 415);

    const poster = await req(`/api/clips/${id}/poster`, {
        method: "PUT",
        headers: { "x-clip-token": ownerToken },
        body: jpeg,
    });
    eq("the owner can set a poster", poster.status, 200);

    const posterGet = await req(`/c/${id}/poster.jpg`);
    eq("the poster serves", posterGet.status, 200);
    eq("as a jpeg", posterGet.headers.get("content-type"), "image/jpeg");
    await posterGet.arrayBuffer();

    /* --------------------------------------------------- the download cap */

    console.log("\none download per member");

    // Watching must not cost anything. A <video> element fires several range
    // requests just to paint a first frame, so if playback spent the download
    // the cap would be gone before anyone pressed a button. Watch first, then
    // prove the download is still there.
    const watch = await anon(`/c/${id}/video`, { headers: { range: "bytes=0-1023" } });
    eq("a stranger can still watch", watch.status, 206);
    await watch.arrayBuffer();
    const watchAgain = await anon(`/c/${id}/video`);
    eq("and watch the whole thing", watchAgain.status, 200);
    await watchAgain.arrayBuffer();

    const anonDownload = await anon(`/c/${id}/download`);
    eq("but a stranger cannot download", anonDownload.status, 401);

    // The page asks with HEAD before handing the download to the browser. With
    // no HEAD handler Astro runs the GET one, which would spend the download on
    // the question, so ask twice and then prove the real one still works.
    const anonAsk = await anon(`/c/${id}/download`, { method: "HEAD" });
    eq("a stranger asking is told to sign in", anonAsk.status, 401);
    for (const nth of ["asking", "asking again"]) {
        const ask = await req(`/c/${id}/download`, { method: "HEAD" });
        eq(`${nth} whether a download is left says yes`, ask.status, 200);
    }

    const first = await req(`/c/${id}/download`);
    const firstBody = new Uint8Array(await first.arrayBuffer());
    eq("a member's first download works", first.status, 200);
    eq("and is the whole file", firstBody.length, SIZE);
    check(
        "with the bytes intact",
        firstBody[16] === clip[16] && firstBody[SIZE - 1] === clip[SIZE - 1],
    );
    check(
        "and arrives as a save, not a stream",
        /attachment/.test(first.headers.get("content-disposition") || ""),
    );
    // Ranges are refused on purpose. A resumed download would arrive as a
    // second request and be turned away as already spent, leaving a truncated
    // file and no way to retry.
    eq("ranges are refused on the download", first.headers.get("accept-ranges"), "none");

    // The clip object is stored with `public, max-age=86400, immutable`, which
    // writeHttpMetadata copies onto every response built from it. On the video
    // route that is wanted. Here it quietly defeats the whole limit: the
    // member's browser replays the file from cache without asking again, and a
    // shared cache can serve it to someone who never spent a claim. This is a
    // regression test for exactly that, found by clicking the button twice.
    const cacheControl = first.headers.get("cache-control") || "";
    check("the download is not cacheable", /no-store/.test(cacheControl), cacheControl);
    check("and not marked public", !/public/.test(cacheControl), cacheControl);
    check("and carries no validator to revalidate against", !first.headers.get("etag"));

    // The video route must keep its caching, because that is what makes
    // watching cheap for everyone holding the link.
    const cachedWatch = await anon(`/c/${id}/video`);
    check(
        "watching stays cacheable",
        /max-age/.test(cachedWatch.headers.get("cache-control") || ""),
        cachedWatch.headers.get("cache-control"),
    );
    await cachedWatch.arrayBuffer();

    const second = await req(`/c/${id}/download`);
    eq("the same member's second download is refused", second.status, 403);
    const secondBody = await second.json().catch(() => ({}));
    check("and says why", /already/i.test(secondBody.error || ""), secondBody.error);

    const askSpent = await req(`/c/${id}/download`, { method: "HEAD" });
    eq("and asking now says no", askSpent.status, 403);

    // The cap is per member, not per clip. If this comes back 403 the ledger is
    // keyed on the clip alone and one person has locked everyone else out.
    const otherMember = await memberCookie("mem0000000000000002", "someone else");
    const theirs = await fetch(`${BASE}/c/${id}/download`, {
        headers: { origin: ORIGIN, cookie: otherMember },
    });
    eq("a different member still gets their own download", theirs.status, 200);
    eq("and gets the whole file too", (await theirs.arrayBuffer()).byteLength, SIZE);

    const theirsAgain = await fetch(`${BASE}/c/${id}/download`, {
        headers: { origin: ORIGIN, cookie: otherMember },
    });
    eq("and only one", theirsAgain.status, 403);

    // Watching still works after both downloads are spent.
    const stillWatchable = await anon(`/c/${id}/video`, { headers: { range: "bytes=0-99" } });
    eq("watching survives a spent download", stillWatchable.status, 206);
    await stillWatchable.arrayBuffer();

    /* ------------------------------------------------------------ input */

    console.log("\nrefusing bad input");

    const zip = new Uint8Array([0x50, 0x4b, 3, 4, ...new Array(60).fill(0)]);
    const zipRes = await req(`/api/clips/create`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ filename: "clip.mp4", size: 1024, head: b64(zip) }),
    });
    eq("a zip pretending to be an mp4 is refused", zipRes.status, 415);

    const huge = await req(`/api/clips/create`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ filename: "big.mp4", size: 16 * 1024 ** 3, head: b64(clip.slice(0, 64)) }),
    });
    eq("an oversized clip is refused up front", huge.status, 413);

    const noHead = await req(`/api/clips/create`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ filename: "clip.mp4", size: 1024 }),
    });
    eq("a create with no header bytes is refused", noHead.status, 400);

    const badId = await req(`/c/../../etc/passwd/video`);
    check("a traversal in the id goes nowhere", badId.status === 404 || badId.status === 400, `status ${badId.status}`);

    const missing = await req(`/api/clips/aaaaaaaaaaaaaaaaaaaa`);
    eq("an id that was never minted is a 404", missing.status, 404);

    // The upload is still open on the server here, and a part that does not
    // sniff as video has to take the whole thing down rather than land.
    const decoy = await req(`/api/clips/create`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ filename: "decoy.mp4", size: 1024, head: b64(clip.slice(0, 64)) }),
    });
    const decoyInfo = await decoy.json();
    const badPart = await req(
        `/api/clips/${decoyInfo.id}/part?upload=${encodeURIComponent(decoyInfo.uploadId)}&n=1`,
        { method: "PUT", body: zip },
    );
    eq("a first part that is not video is refused", badPart.status, 415);
    const afterAbort = await req(`/api/clips/${decoyInfo.id}/complete`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ uploadId: decoyInfo.uploadId, parts: [{ partNumber: 1, etag: "x" }] }),
    });
    check("and the upload it belonged to is dead", afterAbort.status >= 400, `status ${afterAbort.status}`);

    const gap = await req(`/api/clips/${id}/complete`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ uploadId, parts: [{ partNumber: 2, etag: "x" }] }),
    });
    eq("a part list with a gap is refused", gap.status, 400);

    /* ---------------------------------------------------------- deleting */

    console.log("\ndeleting");

    // Two things prove ownership now: the token minted at upload, and being the
    // member who uploaded it. The token alone used to be it, which meant a
    // pilot who uploaded from a laptop could not delete from their phone.
    const delAnon = await anon(`/api/clips/${id}`, { method: "DELETE" });
    eq("a stranger with neither token nor session is refused", delAnon.status, 401);

    // A different member, holding a wrong token, must still be refused. This is
    // the check that would catch "any signed in member can delete anything".
    const stranger = await memberCookie("mem0000000000000003", "not the uploader");
    const delOtherMember = await fetch(`${BASE}/api/clips/${id}`, {
        method: "DELETE",
        headers: { origin: ORIGIN, cookie: stranger, "x-clip-token": "0".repeat(52) },
    });
    eq("another member is refused", delOtherMember.status, 403);

    const stillThere = await req(`/c/${id}/video`, { method: "HEAD" });
    eq("and the clip is still there afterwards", stillThere.status, 200);

    // No token at all, just the uploader's session. This is the new capability.
    const del = await req(`/api/clips/${id}`, { method: "DELETE" });
    eq("the member who uploaded it can delete it from anywhere", del.status, 200);

    eq("the video is gone", (await req(`/c/${id}/video`)).status, 404);
    eq("the poster went with it", (await req(`/c/${id}/poster.jpg`)).status, 404);
    eq("the metadata is gone", (await req(`/api/clips/${id}`)).status, 404);
    eq("and the share page is a 404", (await req(`/c/${id}`)).status, 404);

    console.log(`\n${checks - failures}/${checks} checks passed`);
    process.exit(failures > 0 ? 1 : 0);
}

await main();
