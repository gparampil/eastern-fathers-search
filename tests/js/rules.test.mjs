// Editorial rules: the pure helpers, the cache, and the public /api/rules endpoint.
import test from "node:test";
import assert from "node:assert/strict";
import { route } from "../../src/lib.js";
import corpus from "../../functions/_lib/corpus.json" with { type: "json" };
import { EMBEDDING } from "../../functions/_lib/embedding.js";
import { normQ, expandQuery, applyRules, publicRules, pinnedChunks, loadRules, resetRulesCache, chunkNo } from "../../functions/_lib/rules.js";

const R = (o) => ({ id: 1, kind: "hide", scope: "everywhere", q: null, topic: null, chunk: null, term: null, expansion: null, ...o });
const M = (...ns) => ns.map((n, i) => ({ id: "c" + n, score: 0.9 - i * 0.01 }));
const ids = (ms) => ms.map((m) => m.id);

test("normQ: lower-case, collapsed, 80 characters at most, empty for sensitive or long text", () => {
  assert.equal(normQ("  Forgiving   ENEMIES "), "forgiving enemies");
  assert.equal(normQ("x".repeat(80)), "x".repeat(80));
  assert.equal(normQ("x".repeat(81)), "", "a long query never matches a search rule");
  assert.equal(normQ("write to me@example.org"), "");
  assert.equal(normQ("see www.example.com"), "");
  assert.equal(normQ(42), "");
});

test("chunkNo reads c<n> only", () => {
  assert.equal(chunkNo("c12"), 12);
  for (const bad of ["12", "c", "c-1", "c1234567", "x1", null]) { assert.equal(chunkNo(bad), -1, String(bad)); }
});

test("expandQuery: whole words and phrases, any case, once each", () => {
  const syn = [R({ id: 1, kind: "synonym", term: "humility", expansion: "lowliness of mind" })];
  assert.equal(expandQuery("humility", syn), "humility lowliness of mind");
  assert.equal(expandQuery("On HUMILITY and pride", syn), "On HUMILITY and pride lowliness of mind");
  assert.equal(expandQuery("humility, humility", syn), "humility, humility lowliness of mind");
  assert.equal(expandQuery("humility.", syn), "humility. lowliness of mind");
  assert.equal(expandQuery("(humility)", syn), "(humility) lowliness of mind");
});

test("expandQuery: no match inside a longer word, either side", () => {
  const syn = [R({ kind: "synonym", term: "humility", expansion: "lowliness" })];
  for (const q of ["humiliation", "humilityless", "inhumility", "super-humility".replace("-", ""), "humilitys", "humility2"]) {
    assert.equal(expandQuery(q, syn), q, q);
  }
  assert.equal(expandQuery("a-humility", syn), "a-humility lowliness", "a hyphen is a word boundary");
});

test("expandQuery: phrases, accented letters, regex characters in the term are literal, cap at max_query_chars", () => {
  assert.equal(expandQuery("forgiving enemies today", [R({ kind: "synonym", term: "forgiving enemies", expansion: "love your enemies" })]), "forgiving enemies today love your enemies");
  assert.equal(expandQuery("Élan vital", [R({ kind: "synonym", term: "élan", expansion: "zeal" })]), "Élan vital zeal");
  assert.equal(expandQuery("a.b", [R({ kind: "synonym", term: "a.b", expansion: "x" })]), "a.b x");
  assert.equal(expandQuery("axb", [R({ kind: "synonym", term: "a.b", expansion: "x" })]), "axb");
  const long = expandQuery("prayer", [R({ kind: "synonym", term: "prayer", expansion: "y".repeat(80) }), R({ id: 2, kind: "synonym", term: "prayer", expansion: "z".repeat(80) }), R({ id: 3, kind: "synonym", term: "prayer", expansion: "w".repeat(80) })]);
  assert.ok(Array.from(long).length <= EMBEDDING.max_query_chars);
  assert.equal(expandQuery("prayer", [R({ kind: "synonym", term: "prayer", expansion: "same" }), R({ id: 2, kind: "synonym", term: "prayer", expansion: "same" })]), "prayer same", "the same expansion is added once");
  assert.equal(expandQuery("prayer", [R({ kind: "hide", chunk: "c1", term: "prayer", expansion: "no" })]), "prayer", "only synonyms expand");
});

test("applyRules: hide everywhere, for one search, for one topic", () => {
  const ctx = (o) => ({ q: "humility", topic: null, authorIdx: -1, ...o });
  const rules = [R({ id: 1, scope: "everywhere", chunk: "c1" }), R({ id: 2, scope: "search", q: "humility", chunk: "c2" }), R({ id: 3, scope: "topic", topic: "prayer", chunk: "c3" })];
  assert.deepEqual(ids(applyRules(M(1, 2, 3, 4), ctx(), rules)), ["c3", "c4"]);
  assert.deepEqual(ids(applyRules(M(1, 2, 3, 4), ctx({ q: "Humility " }), rules)), ["c3", "c4"], "the search is normalised before matching");
  assert.deepEqual(ids(applyRules(M(1, 2, 3, 4), ctx({ q: "humility and pride" }), rules)), ["c2", "c3", "c4"], "another search keeps the search-scoped chunk");
  assert.deepEqual(ids(applyRules(M(1, 2, 3, 4), ctx({ topic: "prayer" }), rules)), ["c4"]);
  assert.deepEqual(ids(applyRules(M(1, 2, 3, 4), ctx({ topic: "fasting" }), rules)), ["c3", "c4"]);
});

test("applyRules: a long query never matches a search rule", () => {
  const q = "humility " + "x".repeat(90);
  assert.deepEqual(ids(applyRules(M(1, 2), { q, topic: null, authorIdx: -1 }, [R({ scope: "search", q: q.slice(0, 80), chunk: "c1" })])), ["c1", "c2"]);
});

test("applyRules: pins go first in rule id order, only for their search or topic; a hidden pin stays hidden", () => {
  const rules = [R({ id: 9, kind: "pin", scope: "search", q: "prayer", chunk: "c4" }), R({ id: 5, kind: "pin", scope: "search", q: "prayer", chunk: "c3" }),
    R({ id: 6, kind: "pin", scope: "topic", topic: "fasting", chunk: "c2" }), R({ id: 7, kind: "hide", scope: "everywhere", chunk: "c3" })];
  assert.deepEqual(ids(applyRules(M(1, 2, 3, 4), { q: "prayer", topic: null, authorIdx: -1 }, rules)), ["c4", "c1", "c2"]);
  assert.deepEqual(ids(applyRules(M(1, 2, 3, 4), { q: "other", topic: "fasting", authorIdx: -1 }, rules)), ["c2", "c1", "c4"]);
  assert.deepEqual(ids(applyRules(M(1, 2), { q: "prayer", topic: null, authorIdx: -1 }, [R({ kind: "pin", scope: "search", q: "prayer", chunk: "c8" })])), ["c1", "c2"], "a pin that is not among the matches only reorders");
  const both = [R({ id: 1, kind: "pin", scope: "search", q: "prayer", chunk: "c2" }), R({ id: 2, kind: "pin", scope: "search", q: "prayer", chunk: "c1" })];
  assert.deepEqual(ids(applyRules(M(1, 2, 3), { q: "prayer", topic: null, authorIdx: -1 }, both)), ["c2", "c1", "c3"]);
});

test("pinnedChunks: with an author filter a pin by another author is skipped", () => {
  const rules = [R({ id: 1, kind: "pin", scope: "search", q: "prayer", chunk: "c1" }), R({ id: 2, kind: "pin", scope: "search", q: "prayer", chunk: "c2" })];
  const authorOf = (n) => (n === 1 ? 0 : 1);
  assert.deepEqual(pinnedChunks(rules, { q: "prayer", topic: null, authorIdx: -1, authorOf }), [1, 2]);
  assert.deepEqual(pinnedChunks(rules, { q: "prayer", topic: null, authorIdx: 1, authorOf }), [2]);
  assert.deepEqual(applyRules(M(2, 1), { q: "prayer", topic: null, authorIdx: 1, authorOf }, rules).map((m) => m.id), ["c2", "c1"], "present matches are not removed by the author rule");
});

test("publicRules: chunk numbers only, never a search wording, term, expansion or note", () => {
  const rules = [R({ id: 1, scope: "everywhere", chunk: "c1", note: "secret note" }), R({ id: 2, scope: "search", q: "forgiving enemies", chunk: "c2" }),
    R({ id: 3, scope: "topic", topic: "prayer", chunk: "c3" }), R({ id: 4, kind: "pin", scope: "topic", topic: "prayer", chunk: "c4" }),
    R({ id: 5, kind: "pin", scope: "search", q: "forgiving enemies", chunk: "c5" }), R({ id: 6, kind: "synonym", term: "humility", expansion: "lowliness" })];
  const out = publicRules(rules);
  assert.deepEqual(out, { hide: [1], topic_hide: { prayer: [3] }, topic_pin: { prayer: [4] } });
  const text = JSON.stringify(out);
  for (const s of ["forgiving", "enemies", "humility", "lowliness", "secret"]) { assert.ok(!text.includes(s), s); }
  assert.deepEqual(publicRules([]), { hide: [], topic_hide: {}, topic_pin: {} });
});

test("loadRules: cached for 60 s, last good set kept on an error, empty without a database", async () => {
  resetRulesCache();
  let reads = 0, fail = false;
  const rows = [{ id: 1, kind: "hide", scope: "everywhere", chunk: "c1" }];
  const env = { DB: { prepare: (sql) => { assert.match(sql, /FROM rules WHERE active = 1/); return { all: async () => { reads++; if (fail) { throw new Error("D1 down"); } return { results: rows }; } }; } } };
  assert.deepEqual(await loadRules({}, 0), []);
  assert.deepEqual(await loadRules(env, 1000), rows);
  assert.deepEqual(await loadRules(env, 30000), rows);
  assert.equal(reads, 1);
  fail = true;
  const logged = [], err = console.error; console.error = (m) => logged.push(m);
  try {
    assert.deepEqual(await loadRules(env, 62000), rows, "the last good set survives an error");
    assert.equal(reads, 2);
    assert.deepEqual(await loadRules(env, 63000), rows);
    assert.equal(reads, 2, "no retry storm right after an error");
  } finally { console.error = err; }
  assert.deepEqual(logged, ["rules not loaded: D1 down"]);
  assert.deepEqual(await loadRules({}, 64000), rows, "no database: the last good set");
  resetRulesCache();
  assert.deepEqual(await loadRules({}, 0), []);
  resetRulesCache();
});

// ---- GET /api/rules
let ipn = 1;
const get = (method = "GET") => route(new Request("https://site.test/api/rules", { method, headers: { "cf-connecting-ip": "44.0.0." + (ipn++ % 250) } }), globalThis.__env, { waitUntil() {} });

test("GET /api/rules: public chunk numbers, v, cache header, no wording", async () => {
  resetRulesCache();
  const rows = [{ id: 1, kind: "hide", scope: "everywhere", q: null, topic: null, chunk: "c11", term: null, expansion: null },
    { id: 2, kind: "hide", scope: "search", q: "forgiving enemies", topic: null, chunk: "c12", term: null, expansion: null },
    { id: 3, kind: "pin", scope: "topic", q: null, topic: Object.keys(corpus.topic_passages)[0], chunk: "c13", term: null, expansion: null },
    { id: 4, kind: "synonym", scope: "everywhere", q: null, topic: null, chunk: null, term: "humility", expansion: "lowliness" }];
  globalThis.__env = { ASSETS: { fetch: async () => new Response("a") }, DB: { prepare: () => ({ all: async () => ({ results: rows }) }) } };
  const res = await get();
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("cache-control"), "public, max-age=60");
  assert.match(res.headers.get("content-type"), /json/);
  assert.equal(res.headers.get("x-content-type-options"), "nosniff");
  const body = await res.json();
  assert.deepEqual(body, { hide: [11], topic_hide: {}, topic_pin: { [rows[2].topic]: [13] }, v: corpus.v });
  const text = JSON.stringify(body);
  for (const s of ["forgiving", "enemies", "humility", "lowliness"]) { assert.ok(!text.includes(s), s); }
  resetRulesCache();
});

test("GET /api/rules: no database gives empty rules; other methods are 405; the limiter answers 429", async () => {
  resetRulesCache();
  globalThis.__env = { ASSETS: { fetch: async () => new Response("a") } };
  assert.deepEqual(await (await get()).json(), { hide: [], topic_hide: {}, topic_pin: {}, v: corpus.v });
  const post = await get("POST");
  assert.equal(post.status, 405);
  assert.equal(post.headers.get("allow"), "GET");
  const codes = [];
  for (let i = 0; i < 62; i++) { codes.push((await route(new Request("https://site.test/api/rules", { headers: { "cf-connecting-ip": "45.0.0.1" } }), globalThis.__env, { waitUntil() {} })).status); }
  assert.equal(codes.filter((c) => c === 200).length, 60);
  assert.equal(codes[61], 429);
  resetRulesCache();
});
