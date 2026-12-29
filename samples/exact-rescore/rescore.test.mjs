// Tests for the exact rescore, run against a small fake index with made-up vectors.
// The sample is an excerpt trimmed from the site's code. Left out here, as there: editorial rules,
// quarantine, topic and author filters, timeouts and the HTTP handler.
import { test } from "node:test";
import assert from "node:assert/strict";
import { MIN_SCORE, cosine, search } from "./rescore.mjs";

const DIMS = 3;
const QUERY = [1, 2, 3];

/** vectors: {id: values}; approx: {id: the index's own score}. An id with no vector is not returned by getByIds. */
function fakeIndex(vectors, approx) {
  const batches = [];
  return {
    batches,
    async query() { return { matches: Object.entries(approx).map(([id, score]) => ({ id, score })) }; },
    async getByIds(ids) {
      assert.ok(ids.length <= 20, "getByIds takes at most 20 ids");
      batches.push(ids.length);
      return ids.filter((id) => id in vectors).map((id) => ({ id, values: vectors[id] })).reverse();
    },
  };
}
const run = (index) => search(index, QUERY, { dimensions: DIMS });

test("filtering on the index's score loses an identical vector; the rescore finds it", async () => {
  const index = fakeIndex({ c1: [1, 2, 3] }, { c1: 0.72 });
  const approximate = (await index.query(QUERY)).matches.filter((m) => m.score >= MIN_SCORE);
  assert.deepEqual(approximate, []);
  const exact = await run(index);
  assert.deepEqual(exact.map((m) => m.id), ["c1"]);
  assert.ok(Math.abs(exact[0].score - 1) < 1e-12);
});

test("the floor applies to the exact score, not the index's score", async () => {
  const index = fakeIndex({ c1: [3, -2, 1], c2: [1, 2, 3] }, { c1: 0.99, c2: 0.5 });
  assert.ok(cosine(QUERY, [3, -2, 1]) < MIN_SCORE);
  assert.deepEqual((await run(index)).map((m) => m.id), ["c2"]);
});

test("vectors are fetched in batches of 20", async () => {
  const ids = Array.from({ length: 45 }, (_, i) => "c" + i);
  const index = fakeIndex(Object.fromEntries(ids.map((id) => [id, QUERY])), Object.fromEntries(ids.map((id) => [id, 0.7])));
  assert.equal((await run(index)).length, 45);
  assert.deepEqual(index.batches, [20, 20, 5]);
});

test("missing and wrong-length vectors are skipped", async () => {
  const index = fakeIndex({ c1: [1, 2, 3], c3: [1, 2, 3, 9] }, { c1: 0.7, c2: 0.9, c3: 0.9 });
  assert.deepEqual((await run(index)).map((m) => m.id), ["c1"]);
});

test("ties are ordered by chunk number", async () => {
  const index = fakeIndex({ c10: QUERY, c2: QUERY }, { c2: 0.9, c10: 0.8 });
  assert.deepEqual((await run(index)).map((m) => m.id), ["c2", "c10"]);
});

test("ids with no usable vectors are an error, not an empty result", async () => {
  await assert.rejects(run(fakeIndex({}, { c1: 0.9, c2: 0.9 })), /no vectors returned for 2 ids/);
});

test("vectors that are all below the floor give an empty result", async () => {
  assert.deepEqual(await run(fakeIndex({ c1: [3, -2, 1] }, { c1: 0.9 })), []);
});

test("no candidates: empty result and no getByIds call", async () => {
  const index = fakeIndex({}, {});
  assert.deepEqual(await run(index), []);
  assert.deepEqual(index.batches, []);
});
