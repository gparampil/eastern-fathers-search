import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const path = require.resolve("../../site/analytics.js");

function load({ token = "", beacon, fetchImpl } = {}) {
  const calls = { created: 0, beacons: [], fetches: [] };
  globalThis.window = { EFS_CONFIG: { cfBeaconToken: token, issuesUrl: "https://example.test/issues/new" } };
  globalThis.document = { head: { appendChild() {} }, createElement() { calls.created++; return { setAttribute() {} }; } };
  globalThis.location = { pathname: "/" };
  globalThis.Blob = Blob;
  Object.defineProperty(globalThis, "navigator", { configurable: true, value: beacon === undefined ? {} : { sendBeacon: (u, b) => { calls.beacons.push([u, b]); return beacon; } } });
  globalThis.fetch = (u, o) => { calls.fetches.push([u, o]); return fetchImpl ? fetchImpl(u, o) : Promise.resolve(new Response(null, { status: 204 })); };
  delete require.cache[path];
  return { m: require(path), calls };
}

test("no beacon script is created while cfBeaconToken is empty", () => {
  const { calls } = load({ token: "" });
  assert.equal(calls.created, 0);
});

test("beacon script is created when a token is set", () => {
  const { calls } = load({ token: "0123456789abcdef0123456789abcdef" });
  assert.equal(calls.created, 1);
});

test("send uses sendBeacon, and falls back to fetch keepalive", () => {
  let { m, calls } = load({ beacon: true });
  assert.ok(m.trackSearch("Fasting", 3));
  assert.equal(calls.beacons.length, 1);
  assert.equal(calls.beacons[0][0], "/api/event");
  assert.equal(calls.fetches.length, 0);
  ({ m, calls } = load({ beacon: false }));
  assert.ok(m.trackOpen("a:b"));
  assert.equal(calls.fetches.length, 1);
  assert.equal(calls.fetches[0][0], "/api/event");
  assert.equal(calls.fetches[0][1].keepalive, true);
});

test("sendRequest resolves true only on 2xx", async () => {
  assert.equal(await load({ fetchImpl: () => Promise.resolve(new Response("{}", { status: 201 })) }).m.sendRequest("gregory", "box"), true);
  assert.equal(await load({ fetchImpl: () => Promise.resolve(new Response("x", { status: 500 })) }).m.sendRequest("gregory", "box"), false);
  assert.equal(await load({ fetchImpl: () => Promise.reject(new Error("offline")) }).m.sendRequest("gregory", "box"), false);
});

test("sendFeedback and sendReport carry the chunk and score only when valid", async () => {
  const { m, calls } = load({});
  m.sendFeedback("Humility", "p1", "up", "c42", 0.8346);
  m.sendFeedback("humility", "p1", "down");
  m.sendFeedback("humility", "p1", "down", "42; DROP", 7);
  const bodies = calls.fetches.map((f) => JSON.parse(f[1].body));
  assert.deepEqual(bodies[0], { q: "humility", passage_id: "p1", vote: "up", chunk: "c42", score: 0.8346 });
  assert.deepEqual(bodies[1], { q: "humility", passage_id: "p1", vote: "down" });
  assert.deepEqual(bodies[2], { q: "humility", passage_id: "p1", vote: "down" });
  await m.sendReport("p1", "garbled", "", "humility", "", "c42");
  await m.sendReport("p1", "garbled", "", "", "", "oops");
  assert.deepEqual(JSON.parse(calls.fetches[3][1].body), { passage_id: "p1", reason: "garbled", q: "humility", chunk: "c42" });
  assert.deepEqual(JSON.parse(calls.fetches[4][1].body), { passage_id: "p1", reason: "garbled" });
});

test("trackOpen sends the topic only when one is given; trackFilter keeps the page path", () => {
  const { m, calls } = load({ beacon: false });
  m.trackOpen("a:b");
  m.trackOpen("a:b", "prayer");
  m.trackOpen("a:b", "");
  m.trackFilter("topic", "prayer");
  const bodies = calls.fetches.map((f) => JSON.parse(f[1].body));
  assert.deepEqual(bodies[0], { kind: "open", passage_id: "a:b", page: "/" });
  assert.deepEqual(bodies[1], { kind: "open", passage_id: "a:b", page: "/", filter_type: "topic", filter_value: "prayer" });
  assert.deepEqual(bodies[2], { kind: "open", passage_id: "a:b", page: "/" });
  assert.deepEqual(bodies[3], { kind: "filter", filter_type: "topic", filter_value: "prayer", page: "/" });
});
