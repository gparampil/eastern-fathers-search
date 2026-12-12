import test from "node:test";
import assert from "node:assert/strict";
import { route } from "../../src/worker.js";
import { EMBEDDING, queryText } from "../../functions/_lib/embedding.js";

const DIMS = EMBEDDING.dimensions;
function makeEnv(opts = {}) {
  const calls = { ai: [], vec: [] };
  return {
    calls,
    ASSETS: { fetch: async () => new Response("asset") },
    AI: opts.noAi ? undefined : { run: async (model, input) => { calls.ai.push({ model, input }); if (opts.aiThrows) { throw new Error("boom"); } return { data: [{ embedding: new Array(opts.dims || DIMS).fill(0.01) }], usage: { total_tokens: 5 } }; } },
    VECTORIZE: opts.noVec ? undefined : { query: async (v, o) => { calls.vec.push({ n: v.length, o }); if (opts.vecThrows) { throw new Error("down"); } if (opts.slow) { await new Promise((r) => setTimeout(r, opts.slow)); } return { matches: [{ id: "p:1", score: 0.81234567 }, { id: "p:2", score: 0.7 }] }; } },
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
  assert.deepEqual(body.ids, ["p:1", "p:2"]);
  assert.deepEqual(body.scores, [0.8123, 0.7]);
  assert.equal(env.calls.ai[0].model, "@cf/google/embeddinggemma-2");
  assert.deepEqual(env.calls.ai[0].input.input, ["task: search result | query: how should parents raise children"]);
  assert.equal(env.calls.ai[0].input.dimensions, DIMS);
  assert.equal(env.calls.vec[0].n, DIMS);
  assert.equal(env.calls.vec[0].o.topK, 100);
  assert.equal(env.calls.vec[0].o.returnValues, false);
  assert.equal(env.calls.vec[0].o.returnMetadata, "none");
  sec(res);
});

function floorEnv(scores, extra = {}) {
  const env = makeEnv();
  env.VECTORIZE = { query: async () => ({ matches: scores.map((s, i) => ({ id: "p:" + i, score: s })) }) };
  return Object.assign(env, extra);
}

test("floor: matches below the default 0.64 are dropped, order kept", async () => {
  const res = await call(get("?q=how%20should%20parents%20raise%20children"), floorEnv([0.8, 0.7, 0.64, 0.6399, 0.5]));
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.deepEqual(body.ids, ["p:0", "p:1", "p:2"]);
  assert.deepEqual(body.scores, [0.8, 0.7, 0.64]);
});

test("floor: SEMANTIC_MIN_SCORE overrides the default; a bad value falls back to it", async () => {
  const q = "?q=how%20should%20parents%20raise%20children";
  let body = await (await call(get(q), floorEnv([0.8, 0.7, 0.6], { SEMANTIC_MIN_SCORE: "0.75" }))).json();
  assert.deepEqual(body.ids, ["p:0"]);
  body = await (await call(get(q), floorEnv([0.8, 0.7, 0.6], { SEMANTIC_MIN_SCORE: "0.5" }))).json();
  assert.deepEqual(body.ids, ["p:0", "p:1", "p:2"]);
  body = await (await call(get(q), floorEnv([0.8, 0.7, 0.6], { SEMANTIC_MIN_SCORE: "junk" }))).json();
  assert.deepEqual(body.ids, ["p:0", "p:1"]);
});

test("floor: all below it gives empty lists with status 200", async () => {
  const res = await call(get("?q=how%20should%20parents%20raise%20children"), floorEnv([0.619, 0.5]));
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { ids: [], scores: [] });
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
