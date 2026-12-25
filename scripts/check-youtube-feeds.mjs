/**
 * Checks the saved-copy fallback behind Recent Flights (src/lib/youtube-feeds.ts).
 *
 * On 2026-12-13 YouTube's feed endpoint answered 503 to most requests and the
 * live front page showed 3, 6, 1, 3, 1 and 3 videos on six loads in a row. The
 * fallback exists so that cannot happen, and its failure mode is quiet: a
 * broken fallback looks exactly like YouTube having a bad day. So this drives
 * it with a fake YouTube and a fake KV, no server needed.
 *
 * The rule every case below comes back to: a bad answer from YouTube must
 * never replace a good saved copy.
 */

import {
  classifyShort,
  FEED_KEY_PREFIX,
  readFeed,
  REFRESH_AFTER_MS,
  SAVED_TTL_SECONDS,
  SHORT_KEY_PREFIX,
} from "../src/lib/youtube-feeds.ts";

let passed = 0;
let failed = 0;

function is(what, actual, expected) {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a === e) {
    passed += 1;
    console.log(`  ok   ${what}`);
  } else {
    failed += 1;
    console.log(` FAIL  ${what}  (got ${a}, wanted ${e})`);
  }
}

// The fallback logs every failure on purpose; keep the check output readable.
console.warn = () => {};

const FEED = "channel_id=TEST";
const KEY = FEED_KEY_PREFIX + FEED;
const GOOD = "<feed><entry><yt:videoId>new</yt:videoId></entry></feed>";
const OLD = "<feed><entry><yt:videoId>old</yt:videoId></entry></feed>";

function fakeStore(initial = {}) {
  const data = new Map(Object.entries(initial));
  const puts = [];
  return {
    data,
    puts,
    async get(key) {
      return data.has(key) ? data.get(key) : null;
    },
    async put(key, value, options) {
      puts.push({ key, options });
      data.set(key, value);
    },
  };
}

function deps({ answer, store, now = 10 * REFRESH_AFTER_MS }) {
  const deferred = [];
  return {
    deferred,
    deps: {
      fetchFeed: async () => {
        if (answer instanceof Error) throw answer;
        return answer;
      },
      store,
      defer: (work) => deferred.push(work),
      now: () => now,
    },
  };
}

const saved = (savedAt, xml) => JSON.stringify({ savedAt, xml });
const ok = (body) => new Response(body, { status: 200 });

async function run(answer, store, now) {
  const d = deps({ answer, store, now });
  const result = await readFeed(FEED, d.deps);
  await Promise.all(d.deferred);
  return result;
}

console.log("A feed that answers is served live and saved");
{
  const store = fakeStore();
  const r = await run(ok(GOOD), store);
  is("served live", r, { xml: GOOD, source: "live" });
  is("saved it", JSON.parse(store.data.get(KEY)).xml, GOOD);
  is("with the 30 day TTL", store.puts[0].options, { expirationTtl: SAVED_TTL_SECONDS });
}

console.log("\nA feed that fails is served from the saved copy");
for (const [what, answer] of [
  ["a 503", new Response("busy", { status: 503 })],
  ["a 404", new Response("gone", { status: 404 })],
  ["a thrown fetch", new Error("connection reset")],
  ["a 200 with no entries", ok("<html>error</html>")],
]) {
  const store = fakeStore({ [KEY]: saved(0, OLD) });
  const r = await run(answer, store);
  is(`${what}: served the saved copy`, r, { xml: OLD, source: "saved" });
  is(`${what}: did not overwrite it`, store.puts.length, 0);
}

console.log("\nWith nothing saved, a failed feed is empty, as before");
{
  const r = await run(new Response("busy", { status: 503 }), fakeStore());
  is("empty", r, { xml: "", source: "none" });
  const bare = await run(new Response("busy", { status: 503 }), null);
  is("and with no KV bound at all", bare, { xml: "", source: "none" });
  const live = await run(ok(GOOD), null);
  is("no KV bound still serves live", live, { xml: GOOD, source: "live" });
}

console.log("\nThe saved copy is rewritten at most once an hour");
{
  const now = 10 * REFRESH_AFTER_MS;
  const fresh = fakeStore({ [KEY]: saved(now - REFRESH_AFTER_MS + 1, OLD) });
  await run(ok(GOOD), fresh, now);
  is("a copy under an hour old is left alone", fresh.puts.length, 0);
  const stale = fakeStore({ [KEY]: saved(now - REFRESH_AFTER_MS, OLD) });
  await run(ok(GOOD), stale, now);
  is("an hour old copy is replaced", JSON.parse(stale.data.get(KEY)).xml, GOOD);
}

console.log("\nA broken store never breaks the feed");
{
  const broken = {
    get: async () => {
      throw new Error("kv down");
    },
    put: async () => {
      throw new Error("kv down");
    },
  };
  is("live still served", await run(ok(GOOD), broken), { xml: GOOD, source: "live" });
  is("a failure is still empty, not a throw", await run(new Error("x"), broken), {
    xml: "",
    source: "none",
  });
  const corrupt = fakeStore({ [KEY]: "not json" });
  is("a corrupt copy reads as no copy", await run(new Error("x"), corrupt), {
    xml: "",
    source: "none",
  });
}

console.log("\nThe Short check keeps its answer through an outage");
async function short(status, store) {
  const deferred = [];
  const result = await classifyShort("vid", {
    fetchShort: async () => {
      if (status === 0) throw new Error("reset");
      return new Response(null, { status });
    },
    store,
    defer: (work) => deferred.push(work),
  });
  await Promise.all(deferred);
  return result;
}
{
  const store = fakeStore();
  is("200 is a Short", await short(200, store), true);
  is("and is saved", store.data.get(SHORT_KEY_PREFIX + "vid"), "1");
  is("a 503 later still reads as a Short", await short(503, store), true);
  is("so does a thrown fetch", await short(0, store), true);
  is("the 503 did not overwrite the answer", store.data.get(SHORT_KEY_PREFIX + "vid"), "1");

  const longForm = fakeStore();
  is("303 is long form", await short(303, longForm), false);
  is("a 503 later still reads as long form", await short(503, longForm), false);

  is("no answer ever is long form, as before", await short(503, fakeStore()), false);
  is("and with no KV bound", await short(503, null), false);

  const steady = fakeStore({ [SHORT_KEY_PREFIX + "vid"]: "1" });
  await short(200, steady);
  is("an unchanged answer is not rewritten", steady.puts.length, 0);
}

console.log(`\n${passed} of ${passed + failed} checks passed.`);
if (failed) process.exit(1);
