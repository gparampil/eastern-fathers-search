// /api/semantic with editorial rules: synonyms, hides and pins, with a mocked DB, AI and Vectorize.
import test from "node:test";
import assert from "node:assert/strict";
import { route } from "../../src/lib.js";
import { EMBEDDING, queryText } from "../../functions/_lib/embedding.js";
import corpus from "../../functions/_lib/corpus.json" with { type: "json" };
import { authorOf, QUARANTINED } from "../../functions/api/semantic.js";
import { resetRulesCache } from "../../functions/_lib/rules.js";

const DIMS = EMBEDDING.dimensions;
const vecWith = (c) => { const v = new Array(DIMS).fill(0); v[0] = c; v[1] = Math.sqrt(1 - c * c); return v; };
const e0 = () => { const v = new Array(DIMS).fill(0); v[0] = 1; return v; };
const rule = (o) => ({ id: 1, kind: "hide", scope: "everywhere", q: null, topic: null, chunk: null, term: null, expansion: null, ...o });

function makeEnv({ rules, db = true, approx, exact, dbThrows } = {}) {
  const calls = { ai: [], vec: [], get: [], db: 0 };
  approx = approx || [{ id: "c1", score: 0.9 }, { id: "c2", score: 0.85 }, { id: "c3", score: 0.83 }];
  exact = exact || { c1: 0.9, c2: 0.85, c3: 0.83 };
  const env = {
    calls, ASSETS: { fetch: async () => new Response("a") }, ACCESS_TEAM_DOMAIN: "", ACCESS_AUD: "",
    AI: { run: async (model, input) => { calls.ai.push(input.input[0]); return { data: [{ embedding: e0() }] }; } },
    VECTORIZE: {
      query: async (v, o) => { calls.vec.push(o); return { matches: approx }; },
      getByIds: async (ids) => { calls.get.push(ids); return ids.filter((id) => exact[id] !== undefined).map((id) => ({ id, values: vecWith(exact[id]) })); }
    }
  };
  if (db) { env.DB = { prepare: () => ({ all: async () => { calls.db++; if (dbThrows) { throw new Error("D1 down"); } return { results: rules || [] }; } }) }; }
  return env;
}
let n = 1;
const search = async (qs, env) => {
  resetRulesCache();
  const res = await route(new Request("https://site.test/api/semantic" + qs, { headers: { "cf-connecting-ip": "66.0.0." + (n++ % 250) } }), env, { waitUntil() {} });
  return { res, body: await res.json() };
};

test("a synonym widens the embedded text and AI.run is called once", async () => {
  const env = makeEnv({ rules: [rule({ kind: "synonym", term: "humility", expansion: "lowliness of mind" })] });
  const { res, body } = await search("?q=Humility", env);
  assert.equal(res.status, 200);
  assert.equal(env.calls.ai.length, 1);
  assert.equal(env.calls.ai[0], queryText("Humility lowliness of mind"));
  assert.deepEqual(body.ids, ["c1", "c2", "c3"]);
  assert.equal(env.calls.db, 1, "the rules are read once");
  const other = makeEnv({ rules: [rule({ kind: "synonym", term: "humility", expansion: "lowliness of mind" })] });
  await search("?q=humiliation", other);
  assert.equal(other.calls.ai[0], queryText("humiliation"), "no match inside a longer word");
});

test("a hide removes the chunk everywhere, for one search only, or for one topic only", async () => {
  let r = await search("?q=forgiving%20enemies", makeEnv({ rules: [rule({ scope: "everywhere", chunk: "c1" })] }));
  assert.deepEqual(r.body.ids, ["c2", "c3"]);
  assert.equal(r.body.scores.length, 2);
  r = await search("?q=forgiving%20enemies", makeEnv({ rules: [rule({ scope: "search", q: "forgiving enemies", chunk: "c2" })] }));
  assert.deepEqual(r.body.ids, ["c1", "c3"]);
  r = await search("?q=forgiving%20enemies%20now", makeEnv({ rules: [rule({ scope: "search", q: "forgiving enemies", chunk: "c2" })] }));
  assert.deepEqual(r.body.ids, ["c1", "c2", "c3"]);
  r = await search("?q=forgiving%20enemies", makeEnv({ rules: [rule({ scope: "topic", topic: Object.keys(corpus.topic_passages)[0], chunk: "c2" })] }));
  assert.deepEqual(r.body.ids, ["c1", "c2", "c3"], "a topic hide does not apply to a plain search");
});

test("a pin comes first even below the floor, with a real rescored score, and is added to the rescore list", async () => {
  const env = makeEnv({ rules: [rule({ kind: "pin", scope: "search", q: "prayer", chunk: "c7" })], exact: { c1: 0.9, c2: 0.85, c3: 0.83, c7: 0.5 } });
  const { body } = await search("?q=prayer", env);
  assert.deepEqual(body.ids, ["c7", "c1", "c2", "c3"]);
  assert.equal(body.scores[0], 0.5);
  assert.ok([].concat(...env.calls.get).includes("c7"));
  assert.equal(env.calls.ai.length, 1);
  const other = await search("?q=prayers", makeEnv({ rules: [rule({ kind: "pin", scope: "search", q: "prayer", chunk: "c7" })], exact: { c1: 0.9, c2: 0.85, c3: 0.83, c7: 0.5 } }));
  assert.deepEqual(other.body.ids, ["c1", "c2", "c3"], "another search is untouched");
});

test("a hidden pin stays hidden, and the floor still applies to everything else", async () => {
  const env = makeEnv({ rules: [rule({ id: 1, kind: "pin", scope: "search", q: "prayer", chunk: "c3" }), rule({ id: 2, scope: "everywhere", chunk: "c3" })], exact: { c1: 0.9, c2: 0.7, c3: 0.83 } });
  const { body } = await search("?q=prayer", env);
  assert.deepEqual(body.ids, ["c1"]);
});

test("with an author filter, a pin by another author is skipped", async () => {
  const a0 = authorOf(corpus.author_runs, 0);
  let other = 1;
  while (authorOf(corpus.author_runs, other) === a0) { other++; }
  const qs = "?q=prayer&author=" + encodeURIComponent(corpus.authors[a0]);
  const env = makeEnv({ rules: [rule({ kind: "pin", scope: "search", q: "prayer", chunk: "c" + other })], approx: [{ id: "c1", score: 0.9 }], exact: { c1: 0.9, ["c" + other]: 0.5 } });
  const { body } = await search(qs, env);
  assert.deepEqual(body.ids, ["c1"]);
  assert.ok(![].concat(...env.calls.get).includes("c" + other), "never rescored");
  const same = makeEnv({ rules: [rule({ kind: "pin", scope: "search", q: "prayer", chunk: "c0" })], approx: [{ id: "c1", score: 0.9 }], exact: { c0: 0.5, c1: 0.9 } });
  assert.deepEqual((await search(qs, same)).body.ids, ["c0", "c1"]);
});

test("topic ranking: a topic pin joins the set and goes first, a topic hide is dropped, no floor", async () => {
  const topic = Object.keys(corpus.topic_passages)[0], nums = corpus.topic_passages[topic];
  const exact = Object.fromEntries(nums.map((x, i) => ["c" + x, 0.7 - i * 0.001]));
  const outside = [0, 1, 2, 3, 4, 5].find((x) => !nums.includes(x));
  exact["c" + outside] = 0.1;
  const rules = [rule({ id: 1, kind: "pin", scope: "topic", topic, chunk: "c" + outside }), rule({ id: 2, scope: "topic", topic, chunk: "c" + nums[0] }),
    rule({ id: 3, kind: "pin", scope: "topic", topic: "other-topic", chunk: "c" + nums[2] })];
  const { res, body } = await search("?q=prayer&topic=" + encodeURIComponent(topic), makeEnv({ rules, exact }));
  assert.equal(res.status, 200);
  assert.equal(body.ids[0], "c" + outside);
  assert.ok(!body.ids.includes("c" + nums[0]));
  assert.equal(body.ids.length, nums.length);
  assert.equal(body.v, corpus.v);
});

test("with no DB binding or a failing one, search still works and nothing is hidden", async () => {
  let r = await search("?q=prayer", makeEnv({ db: false }));
  assert.equal(r.res.status, 200);
  assert.deepEqual(r.body.ids, ["c1", "c2", "c3"]);
  const logged = [], err = console.error; console.error = (m) => logged.push(m);
  try { r = await search("?q=prayer", makeEnv({ dbThrows: true })); } finally { console.error = err; }
  assert.deepEqual(r.body.ids, ["c1", "c2", "c3"]);
  assert.ok(logged.every((m) => !m.includes("prayer")), "the query is never logged");
});

// ---- quarantine: garbled OCR chunks (functions/_lib/quarantine.json) never reach a reader ----
const BAD = [...QUARANTINED][0], BAD_ID = "c" + BAD;

test("quarantine: a quarantined chunk is dropped before the rescore and the answer still fills up from good chunks", async () => {
  const good = Array.from({ length: 12 }, (_, i) => i + 1);
  const approx = [{ id: BAD_ID, score: 0.99 }, ...good.map((n, i) => ({ id: "c" + n, score: 0.95 - i * 0.01 }))];
  const exact = Object.fromEntries(approx.map((m) => [m.id, m.score]));
  const env = makeEnv({ approx, exact, rules: [] });
  const { res, body } = await search("?q=forgiving%20enemies", env);
  assert.equal(res.status, 200);
  assert.ok(!body.ids.includes(BAD_ID));
  assert.equal(body.ids.length, 12, "all the good chunks are kept, so the page can still show 10 and 30");
  assert.ok(![].concat(...env.calls.get).includes(BAD_ID), "no vector is even fetched for it");
});

test("quarantine: an editor pin cannot bring a quarantined chunk back (search pin and topic pin)", async () => {
  const exact = { c1: 0.9, c2: 0.85, c3: 0.83, [BAD_ID]: 0.99 };
  let r = await search("?q=prayer", makeEnv({ rules: [rule({ kind: "pin", scope: "search", q: "prayer", chunk: BAD_ID })], exact }));
  assert.deepEqual(r.body.ids, ["c1", "c2", "c3"]);
  const topic = Object.keys(corpus.topic_passages).find((t) => corpus.topic_passages[t].length === 40);
  const env = makeEnv({ rules: [rule({ kind: "pin", scope: "topic", topic, chunk: BAD_ID })], exact: Object.fromEntries(corpus.topic_passages[topic].map((x) => ["c" + x, 0.5]).concat([[BAD_ID, 0.99]])) });
  r = await search("?q=prayer&topic=" + topic, env);
  assert.equal(r.body.ids.length, 40);
  assert.ok(!r.body.ids.includes(BAD_ID));
  assert.ok(![].concat(...env.calls.get).includes(BAD_ID));
});

test("quarantine: the public rules never list a quarantined chunk, even one an editor pinned", async () => {
  const { publicRules } = await import("../../functions/_lib/rules.js");
  const rules = [rule({ id: 1, kind: "pin", scope: "topic", topic: "prayer", chunk: BAD_ID }), rule({ id: 2, kind: "pin", scope: "topic", topic: "prayer", chunk: "c5" })];
  assert.deepEqual(publicRules(rules, QUARANTINED).topic_pin, { prayer: [5] });
  assert.deepEqual(publicRules(rules).topic_pin, { prayer: [BAD, 5] }, "without a quarantine list nothing changes");
});
