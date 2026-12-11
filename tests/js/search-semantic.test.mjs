import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { rrf, combine, fetchSemantic, matchLabel } = require("../../site/search.js");

test("rrf: ranks from 1, k=60, ties by passage number", () => {
  assert.deepEqual(rrf([[5, 3, 9], [3, 5]]), [3, 5, 9]); // 3: 1/62+1/61, 5: 1/61+1/62 equal, tie -> 3 first
  assert.deepEqual(rrf([[7], [4]]), [4, 7]); // equal scores, lower number first
  assert.deepEqual(rrf([[1, 2, 3]]), [1, 2, 3]);
  assert.deepEqual(rrf([[], []]), []);
});

test("combine: fuses then filters, and keeps keyword hits the fusion dropped", () => {
  const allowed = { 1: true, 2: true, 8: true };
  assert.deepEqual(combine([1, 2], [1, 2, 3], [8, 2, 4], allowed), [2, 1, 8]);
  assert.deepEqual(combine([1, 2, 6], [1, 2], [], { 1: true, 2: true, 6: true }), [1, 2, 6]);
  assert.deepEqual(combine([], [], [4, 5], null), [4, 5]);
});

test("fetchSemantic: returns ids on success", async () => {
  const f = async (u) => { assert.match(u, /^\/api\/semantic\?q=how%20to%20pray$/); return new Response(JSON.stringify({ ids: ["a", "b"], scores: [1, 0.5] }), { status: 200 }); };
  assert.deepEqual(await fetchSemantic("how to pray", f, 500), ["a", "b"]);
});

test("fetchSemantic: falls back to null on 429, 503, 400, bad body, network error, throw", async () => {
  for (const f of [
    async () => new Response("slow down", { status: 429 }),
    async () => new Response("{}", { status: 503 }),
    async () => new Response("{}", { status: 400 }),
    async () => new Response("not json", { status: 200 }),
    async () => new Response(JSON.stringify({ ids: "x" }), { status: 200 }),
    async () => { throw new TypeError("network"); },
    () => { throw new Error("sync"); }
  ]) { assert.equal(await fetchSemantic("fasting", f, 500), null); }
});

test("fetchSemantic: gives up after the timeout and aborts the request", async () => {
  let aborted = false;
  const f = (u, o) => new Promise((_, reject) => { o.signal.addEventListener("abort", () => { aborted = true; reject(new Error("aborted")); }); });
  const t = Date.now();
  assert.equal(await fetchSemantic("fasting", f, 60), null);
  assert.ok(Date.now() - t < 400);
  assert.ok(aborted);
});

test("match labels are honest about how a result was found", () => {
  assert.equal(matchLabel("and", false, true, false), "matched words");
  assert.equal(matchLabel("and", true, false, true), "related in meaning");
  assert.equal(matchLabel("or", true, true, true), "matched words and meaning");
  assert.equal(matchLabel("topic", false, false, false), "");
  assert.equal(matchLabel("topic", true, false, true), "related in meaning");
});
