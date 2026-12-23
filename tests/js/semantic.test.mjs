import test from "node:test";
import assert from "node:assert/strict";
import { route } from "../../src/lib.js";
import { EMBEDDING, queryText } from "../../functions/_lib/embedding.js";
import corpus from "../../functions/_lib/corpus.json" with { type: "json" };
import { authorOf, cosine, GET_BY_IDS_MAX, MIN_SCORE, QUARANTINED } from "../../functions/api/semantic.js";

const DIMS = EMBEDDING.dimensions;
// unit vector with a given cosine to e0 = [1, 0, 0, ...]; the query embedding is e0, so its exact score is c
const vecWith = (c) => { const v = new Array(DIMS).fill(0); v[0] = c; v[1] = Math.sqrt(1 - c * c); return v; };
const e0 = (n) => { const v = new Array(n).fill(0); v[0] = 1; return v; };
// Plain path: Vectorize's approximate matches pick candidates; getByIds gives the exact vectors that decide the score.
const DEFAULT_APPROX = [{ id: "c1", score: 0.91234567 }, { id: "c2", score: 0.85 }];
const DEFAULT_EXACT = { c1: 0.91234567, c2: 0.85 };
function makeEnv(opts = {}) {
  const calls = { ai: [], vec: [], get: [] };
  const exact = opts.exact || DEFAULT_EXACT;
  return {
    calls,
    ASSETS: { fetch: async () => new Response("asset") },
    AI: opts.noAi ? undefined : { run: async (model, input) => { calls.ai.push({ model, input }); if (opts.aiThrows) { throw new Error("boom"); } return { data: [{ embedding: e0(opts.dims || DIMS) }], usage: { total_tokens: 5 } }; } },
    VECTORIZE: opts.noVec ? undefined : {
      query: async (v, o) => { calls.vec.push({ n: v.length, o }); if (opts.vecThrows) { throw new Error("down"); } if (opts.slow) { await new Promise((r) => setTimeout(r, opts.slow)); } return { matches: opts.approx || DEFAULT_APPROX }; },
      getByIds: async (ids) => { calls.get.push(ids); return ids.filter((id) => exact[id] !== undefined).map((id) => ({ id, values: vecWith(exact[id]) })); }
    },
    ACCESS_TEAM_DOMAIN: "", ACCESS_AUD: ""
  };
}
let n = 10;
const get = (qs, ip) => new Request("https://site.test/api/semantic" + qs, { headers: { "cf-connecting-ip": ip || "9.9.9." + (n++) } });
const call = (req, env) => route(req, env, { waitUntil() {} });
const sec = (res) => { assert.equal(res.headers.get("x-content-type-options"), "nosniff"); assert.equal(res.headers.get("referrer-policy"), "strict-origin-when-cross-origin"); assert.equal(res.headers.get("cache-control"), "no-store"); };

test("valid query returns ids and scores, embeds with the query prefix, asks for no values or metadata", async () => {
  const env = makeEnv();
  const res = await call(get("?q=how%20should%20parents%20raise%20children"), env);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.deepEqual(body.ids, ["c1", "c2"]);
  assert.deepEqual(body.scores, [0.9123, 0.85]);
  assert.equal(body.v, corpus.v);
  assert.equal(env.calls.ai[0].model, "@cf/google/embeddinggemma-2");
  assert.deepEqual(env.calls.ai[0].input.input, ["task: search result | query: how should parents raise children"]);
  assert.equal(env.calls.ai[0].input.dimensions, DIMS);
  assert.equal(env.calls.vec[0].n, DIMS);
  assert.equal(env.calls.vec[0].o.topK, 100);
  assert.equal(env.calls.vec[0].o.returnValues, false);
  assert.equal(env.calls.vec[0].o.returnMetadata, "none");
  sec(res);
});

// scores[i] is both the approximate and the exact score of chunk c<i>
function floorEnv(scores, extra = {}) {
  const env = makeEnv({
    approx: scores.map((s, i) => ({ id: "c" + i, score: s })),
    exact: Object.fromEntries(scores.map((s, i) => ["c" + i, s]))
  });
  return Object.assign(env, extra);
}

test("floor: matches below the default 0.80 are dropped, order kept", async () => {
  assert.equal(MIN_SCORE, 0.8);
  const res = await call(get("?q=how%20should%20parents%20raise%20children"), floorEnv([0.9, 0.85, 0.8, 0.7999, 0.5]));
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.deepEqual(body.ids, ["c0", "c1", "c2"]);
  assert.deepEqual(body.scores, [0.9, 0.85, 0.8]);
});

test("floor: SEMANTIC_MIN_SCORE overrides the default; a bad value falls back to it", async () => {
  const q = "?q=how%20should%20parents%20raise%20children";
  let body = await (await call(get(q), floorEnv([0.9, 0.7, 0.6], { SEMANTIC_MIN_SCORE: "0.75" }))).json();
  assert.deepEqual(body.ids, ["c0"]);
  body = await (await call(get(q), floorEnv([0.9, 0.7, 0.6], { SEMANTIC_MIN_SCORE: "0.5" }))).json();
  assert.deepEqual(body.ids, ["c0", "c1", "c2"]);
  body = await (await call(get(q), floorEnv([0.9, 0.7, 0.6], { SEMANTIC_MIN_SCORE: "junk" }))).json();
  assert.deepEqual(body.ids, ["c0"]);  // a bad value falls back to the 0.80 default
});

test("floor: all below it gives empty lists with status 200", async () => {
  const res = await call(get("?q=how%20should%20parents%20raise%20children"), floorEnv([0.768, 0.5]));
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { ids: [], scores: [], v: corpus.v });
});

test("query text is collapsed and trimmed before embedding", async () => {
  const env = makeEnv();
  await call(get("?q=%20%20fasting%20%20%20and%20%20prayer%20"), env);
  assert.equal(env.calls.ai[0].input.input[0], queryText("fasting and prayer"));
});

test("validation: missing, too short, too long, sensitive", async () => {
  const env = makeEnv();
  for (const qs of ["", "?q=", "?q=a", "?q=%20a%20", "?q=" + "x".repeat(201), "?q=mail%20me@example.com", "?q=call%20123456789", "?q=see%20www.example.org"]) {
    const res = await call(get(qs), env);
    assert.equal(res.status, 400, qs);
    sec(res);
  }
  assert.equal(env.calls.ai.length, 0, "nothing invalid reaches the model");
  assert.equal((await call(get("?q=" + "x".repeat(200)), env)).status, 200);
});

test("only GET is allowed", async () => {
  const res = await call(new Request("https://site.test/api/semantic?q=fasting", { method: "POST", body: "{}", headers: { "cf-connecting-ip": "8.8.8.8" } }), makeEnv());
  assert.equal(res.status, 405);
  assert.equal(res.headers.get("allow"), "GET");
  sec(res);
});

test("rate limit: 30 quick calls pass, then 429, and another visitor is unaffected", async () => {
  const env = makeEnv();
  const codes = [];
  for (let i = 0; i < 32; i++) { codes.push((await call(get("?q=fasting", "7.7.7.7"), env)).status); }
  assert.equal(codes.filter((c) => c === 200).length, 30);
  assert.deepEqual(codes.slice(30), [429, 429]);
  assert.equal((await call(get("?q=fasting", "7.7.7.8"), env)).status, 200);
});

test("503 when a binding is missing, throws, returns the wrong size, or is too slow", async () => {
  for (const opts of [{ noAi: true }, { noVec: true }, { aiThrows: true }, { vecThrows: true }, { dims: 12 }]) {
    const res = await call(get("?q=fasting"), makeEnv(opts));
    assert.equal(res.status, 503, JSON.stringify(opts));
    assert.match(res.headers.get("content-type"), /json/);
    sec(res);
  }
});

test("a slow Vectorize answers 503 after the timeout", async () => {
  const env = makeEnv({ slow: 600 });
  env.SEMANTIC_TIMEOUT_MS = "150";
  const t = Date.now();
  const res = await call(get("?q=fasting"), env);
  assert.equal(res.status, 503);
  assert.ok(Date.now() - t < 500);
});

test("the default server timeout is 5 seconds", async () => {
  const mod = await import("../../functions/api/semantic.js");
  assert.equal(mod.TIMEOUT_MS, 5000);
});

test("Server-Timing reports ai, vec and total in ms, and never the query", async () => {
  const env = makeEnv({ slow: 40 });
  const res = await call(get("?q=secretquerywords"), env);
  assert.equal(res.status, 200);
  const h = res.headers.get("server-timing");
  assert.match(h, /^ai;dur=\d+(\.\d+)?, vec;dur=\d+(\.\d+)?, total;dur=\d+(\.\d+)?$/);
  const d = Object.fromEntries(h.split(", ").map((x) => x.split(";dur=")));
  assert.ok(Number(d.vec) >= 30, "vec covers the slow Vectorize call");
  assert.ok(Number(d.total) >= Number(d.ai) + Number(d.vec) - 1);
  assert.ok(!h.includes("secret"));
});

test("a failed call still reports Server-Timing, with only the stages that finished", async () => {
  const res = await call(get("?q=fasting"), makeEnv({ vecThrows: true }));
  assert.equal(res.status, 503);
  const h = res.headers.get("server-timing");
  assert.match(h, /^ai;dur=[\d.]+, total;dur=[\d.]+$/);
});

test("the Worker itself never stores the query", async () => {
  const env = makeEnv();
  env.DB = { prepare() { throw new Error("DB must not be touched"); } };
  assert.equal((await call(get("?q=fasting"), env)).status, 200);
});

test("env.SEMANTIC_TIMEOUT_MS overrides the 5 second default", async () => {
  const env = makeEnv({ slow: 300 });
  env.SEMANTIC_TIMEOUT_MS = "50";
  assert.equal((await call(get("?q=fasting"), env)).status, 503);
  const ok = makeEnv({ slow: 100 });
  ok.SEMANTIC_TIMEOUT_MS = "2000";
  assert.equal((await call(get("?q=fasting"), ok)).status, 200);
});

// ---- author and topic filters ----
const A = corpus.authors[0], Q = "?q=how%20should%20parents%20raise%20children";

test("corpus.json: authors, author_runs and 68 topics of at most 40 chunks, consistent with each other", () => {
  assert.equal(corpus.authors.length, 43);
  assert.match(corpus.v, /^[0-9a-f]{12}$/);
  assert.equal(corpus.author_runs[0][0], 0);
  assert.ok(corpus.author_runs.every((r, i) => i === 0 || r[0] > corpus.author_runs[i - 1][0]));
  assert.ok(corpus.author_runs.every((r) => r[1] >= 0 && r[1] < corpus.authors.length));
  assert.equal(Object.keys(corpus.topic_passages).length, 68);
  for (const [t, nums] of Object.entries(corpus.topic_passages)) { assert.ok(nums.length <= 40 && nums.length >= 30, t); assert.equal(new Set(nums).size, nums.length, t); assert.ok(nums.every((n) => !QUARANTINED.has(n)), t + " holds no quarantined chunk"); }
  assert.ok(JSON.stringify(corpus).length < 40000, "small enough to bundle");
});

test("authorOf finds the author of a chunk from the runs", () => {
  const runs = [[0, 3], [10, 1], [25, 3]];
  assert.deepEqual([0, 9, 10, 24, 25, 99].map((n) => authorOf(runs, n)), [3, 3, 1, 1, 3, 3]);
  assert.equal(authorOf([[0, 7]], 5), 7);
});

test("author filter: passed to Vectorize as a metadata filter, floor still applies, v returned", async () => {
  const env = makeEnv();
  env.VECTORIZE = {
    query: async (v, o) => { env.calls.vec.push({ o }); return { matches: [{ id: "c5", score: 0.9 }, { id: "c6", score: 0.7 }] }; },
    getByIds: async (ids) => ids.map((id) => ({ id, values: vecWith(id === "c5" ? 0.9 : 0.7) }))
  };
  const res = await call(get(Q + "&author=" + encodeURIComponent(A)), env);
  assert.equal(res.status, 200);
  assert.deepEqual(env.calls.vec[0].o, { topK: 100, returnValues: false, returnMetadata: "none", filter: { author: A } });
  assert.deepEqual(await res.json(), { ids: ["c5"], scores: [0.9], v: corpus.v });
  const plain = makeEnv();
  await call(get(Q), plain);
  assert.equal(plain.calls.vec[0].o.filter, undefined, "no filter without an author");
});

test("an unknown author or topic is a 400 and nothing is sent to the model", async () => {
  for (const qs of ["&author=Nobody", "&author=", "&topic=nope", "&topic=", "&topic=__proto__", "&topic=constructor", "&author=" + encodeURIComponent(A.toLowerCase() === A ? A + "x" : A.toLowerCase())]) {
    const env = makeEnv();
    const res = await call(get(Q + qs), env);
    assert.equal(res.status, 400, qs);
    assert.match((await res.json()).error, /unknown (author|topic)/);
    assert.equal(env.calls.ai.length, 0);
    sec(res);
  }
});

const TOPIC = Object.keys(corpus.topic_passages).find((t) => corpus.topic_passages[t].length === 40);  // a topic with no quarantined chunk
const NUMS = corpus.topic_passages[TOPIC];
function topicEnv(scoreOf, opts = {}) {
  const env = makeEnv();
  env.AI.run = async (model, input) => { env.calls.ai.push({ model, input }); return { data: [{ embedding: [1, ...new Array(DIMS - 1).fill(0)] }], usage: { total_tokens: 5 } }; };
  env.calls.getByIds = [];
  env.VECTORIZE = {
    query: async () => { throw new Error("a topic ranking must not run a similarity query"); },
    getByIds: async (ids) => { env.calls.getByIds.push(ids); if (opts.fails) { throw new Error("down"); } return ids.map((id) => ({ id, values: vecWith(scoreOf(id)) })); }
  };
  return env;
}

test("topic: the topic's chunks are fetched 20 at a time (two calls for 40) and ranked best first by cosine, no floor", async () => {
  const score = (id) => 0.10 + 0.0001 * (Number(id.slice(1)) % 1000);  // all far below the 0.80 floor
  const env = topicEnv(score);
  const res = await call(get(Q + "&topic=" + TOPIC), env);
  assert.equal(res.status, 200);
  assert.deepEqual(env.calls.getByIds.map((c) => c.length), [20, 20]);
  assert.ok(GET_BY_IDS_MAX === 20);
  assert.deepEqual(env.calls.getByIds.flat(), NUMS.map((n) => "c" + n));
  const body = await res.json();
  assert.equal(body.ids.length, 40, "nothing is dropped by the floor");
  assert.ok(body.scores.every((s, i) => i === 0 || body.scores[i - 1] >= s), "best first");
  assert.ok(body.scores[0] < 0.8);
  assert.deepEqual([...body.ids].sort(), NUMS.map((n) => "c" + n).sort());
  assert.equal(body.v, corpus.v);
  assert.equal(env.calls.ai.length, 1);
});

test("topic: scores are cosines, so scale does not matter and the order follows them", async () => {
  const want = ["c" + NUMS[7], "c" + NUMS[2]];
  const env = topicEnv((id) => (id === want[0] ? 0.9 : id === want[1] ? 0.5 : 0.1));
  const body = await (await call(get(Q + "&topic=" + TOPIC), env)).json();
  assert.deepEqual(body.ids.slice(0, 2), want);
  assert.deepEqual(body.scores.slice(0, 2), [0.9, 0.5]);
  assert.equal(Math.abs(cosine([3, 4], [6, 8]) - 1) < 1e-12, true);
});

test("topic with author: the topic's chunks are cut to that author first, so fewer ids are fetched", async () => {
  const counts = {};
  for (const n of NUMS) { const a = authorOf(corpus.author_runs, n); counts[a] = (counts[a] || 0) + 1; }
  const [ai, k] = Object.entries(counts).sort((x, y) => y[1] - x[1])[0];
  const env = topicEnv(() => 0.4);
  const body = await (await call(get(Q + "&topic=" + TOPIC + "&author=" + encodeURIComponent(corpus.authors[ai])), env)).json();
  assert.equal(body.ids.length, k);
  assert.deepEqual(env.calls.getByIds.flat(), NUMS.filter((n) => authorOf(corpus.author_runs, n) === Number(ai)).map((n) => "c" + n));
  assert.ok(env.calls.getByIds.every((c) => c.length <= 20));
});

test("topic with an author who has none of its chunks: empty answer, no Vectorize call", async () => {
  const have = new Set(NUMS.map((n) => authorOf(corpus.author_runs, n)));
  const missing = corpus.authors.findIndex((_, i) => !have.has(i));
  assert.ok(missing !== -1);
  const env = topicEnv(() => 0.4);
  const res = await call(get(Q + "&topic=" + TOPIC + "&author=" + encodeURIComponent(corpus.authors[missing])), env);
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { ids: [], scores: [], v: corpus.v });
  assert.equal(env.calls.getByIds.length, 0);
});

test("topic: a failing getByIds is a 503, a vector that is not returned is skipped", async () => {
  assert.equal((await call(get(Q + "&topic=" + TOPIC), topicEnv(() => 0.4, { fails: true }))).status, 503);
  const env = topicEnv(() => 0.4);
  const orig = env.VECTORIZE.getByIds;
  env.VECTORIZE.getByIds = async (ids) => (await orig(ids)).slice(1);  // one vector per call not returned
  const body = await (await call(get(Q + "&topic=" + TOPIC), env)).json();
  assert.equal(body.ids.length, 38);
});

// ---- two-step scoring: the approximate score only picks candidates; the exact cosine decides ----
test("plain: an approximate 0.5 with an exact 0.9 is returned at about 0.9", async () => {
  const body = await (await call(get(Q), makeEnv({ approx: [{ id: "c7", score: 0.5 }], exact: { c7: 0.9 } }))).json();
  assert.deepEqual(body.ids, ["c7"]);
  assert.ok(Math.abs(body.scores[0] - 0.9) < 1e-3, String(body.scores[0]));
});

test("plain: an approximate 0.9 with an exact 0.5 is dropped by the floor", async () => {
  const env = makeEnv({ approx: [{ id: "c1", score: 0.9 }, { id: "c2", score: 0.85 }], exact: { c1: 0.5, c2: 0.9 } });
  const body = await (await call(get(Q), env)).json();
  assert.deepEqual(body.ids, ["c2"]);
  assert.deepEqual(body.scores, [0.9]);
});

test("plain: order follows the exact scores, not the approximate ones", async () => {
  const env = makeEnv({ approx: [{ id: "c1", score: 0.9 }, { id: "c2", score: 0.85 }, { id: "c3", score: 0.8 }], exact: { c1: 0.84, c2: 0.95, c3: 0.9 } });
  const body = await (await call(get(Q), env)).json();
  assert.deepEqual(body.ids, ["c2", "c3", "c1"]);
  assert.deepEqual(body.scores, [0.95, 0.9, 0.84]);
});

test("plain: 100 candidates are fetched 20 at a time (five getByIds calls), best first", async () => {
  const approx = Array.from({ length: 100 }, (_, i) => ({ id: "c" + i, score: 0.5 }));
  const exact = Object.fromEntries(approx.map((m, i) => [m.id, 0.9 - i * 0.001]));
  const env = makeEnv({ approx, exact });
  const res = await call(get(Q), env);
  assert.equal(res.status, 200);
  assert.deepEqual(env.calls.get.map((c) => c.length), [20, 20, 20, 20, 20]);
  assert.deepEqual(env.calls.get.flat(), approx.map((m) => m.id));
  const body = await res.json();
  assert.deepEqual(body.ids, approx.map((m) => m.id));
});

test("plain: ids come back from Vectorize but no vector does is a 503", async () => {
  const res = await call(get(Q), makeEnv({ exact: {} }));
  assert.equal(res.status, 503);
  sec(res);
});

test("plain: no candidates from Vectorize is an empty answer with no getByIds call", async () => {
  const env = makeEnv({ approx: [] });
  const res = await call(get(Q), env);
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { ids: [], scores: [], v: corpus.v });
  assert.equal(env.calls.get.length, 0);
});
