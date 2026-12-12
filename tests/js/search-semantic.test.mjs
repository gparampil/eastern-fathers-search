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

// ---- painter: keyword list first, related passages merged in when they arrive ----
const { makePainter } = require("../../site/search.js");

function harness(opts = {}) {
  const log = [];
  const cache = {};
  const waiting = [];
  let state = { q: "fasting", topic: "", author: "" };
  const deps = {
    current: () => state,
    render: (s, sem) => { log.push(["render", s.q, sem ? sem.slice() : null]); return 3; },
    cached: (q) => cache[q],
    semanticFor: (q) => new Promise((resolve, reject) => { waiting.push({ q, resolve: (v) => { if (v) { cache[q] = v; } resolve(v); }, reject }); }),
    pending: (on) => log.push(["pending", on]),
    keep: (fn) => { log.push(["keep"]); fn(); }
  };
  return { log, waiting, deps, painter: makePainter(deps), setState: (s) => { state = s; }, cache };
}
const tick = () => new Promise((r) => setTimeout(r, 0));

test("painter: keyword results render at once, the note shows, and a late response is merged in place", async () => {
  const h = harness();
  const total = h.painter();
  assert.equal(total, 3);
  assert.deepEqual(h.log, [["pending", false], ["render", "fasting", null], ["pending", true]]);
  h.waiting[0].resolve([4, 5]);
  await tick();
  assert.deepEqual(h.log.slice(3), [["pending", false], ["keep"], ["render", "fasting", [4, 5]]]);
});

test("painter: a stale response is discarded when the user has searched again", async () => {
  const h = harness();
  h.painter();
  h.setState({ q: "baptism", topic: "", author: "" });
  h.painter();
  h.waiting[0].resolve([1, 2]); // answer for "fasting" arrives after the new search began
  await tick();
  assert.ok(!h.log.some((e) => e[0] === "render" && e[2] && e[1] === "fasting"), "no fused render for the old query");
  assert.deepEqual(h.log.filter((e) => e[0] === "pending").slice(-1), [["pending", true]], "note still on for the new search");
  h.waiting[1].resolve([9]);
  await tick();
  assert.deepEqual(h.log.slice(-1), [["render", "baptism", [9]]]);
});

test("painter: a new search that needs no semantic call clears the note and ignores the old answer", async () => {
  const h = harness();
  h.painter();
  h.cache["prayer"] = [7];
  h.setState({ q: "prayer", topic: "", author: "" });
  h.painter();
  assert.deepEqual(h.log.slice(-2), [["pending", false], ["render", "prayer", [7]]]);
  const before = h.log.length;
  h.waiting[0].resolve([1]);
  await tick();
  assert.equal(h.log.length, before);
});

test("painter: failure or empty answer keeps the keyword list and clears the note", async () => {
  for (const settle of [(w) => w.resolve(null), (w) => w.resolve([]), (w) => w.reject(new Error("x"))]) {
    const h = harness();
    h.painter();
    settle(h.waiting[0]);
    await tick();
    assert.equal(h.log.filter((e) => e[0] === "render").length, 1, "only the keyword render happened");
    assert.deepEqual(h.log.slice(-1), [["pending", false]]);
  }
});

test("painter: an empty query asks for nothing", () => {
  const h = harness();
  h.setState({ q: "", topic: "baptism", author: "" });
  h.painter();
  assert.equal(h.waiting.length, 0);
  assert.deepEqual(h.log, [["pending", false], ["render", "", null]]);
});

// ---- when a search counts: once per settled query, not per keystroke ----
const { makeSearchFlow } = require("../../site/search.js");

function flowHarness() {
  const log = [];
  const timers = [];
  let state = { q: "", topic: "", author: "" };
  const flow = makeSearchFlow({
    current: () => state,
    write: () => {},
    paint: (o) => { log.push(["paint", state.q, o.semantic]); return 4; },
    recordable: () => true,
    track: (q, n) => log.push(["event", q, n]),
    setTimer: (f, ms) => { const t = { f, ms, live: true }; timers.push(t); return t; },
    clearTimer: (t) => { t.live = false; },
    delay: 1500
  });
  const type = (q) => { state = { ...state, q }; flow.input(); };
  const fire = () => { for (const t of timers) { if (t.live) { t.live = false; t.f(); } } };
  const events = () => log.filter((e) => e[0] === "event");
  const semantic = () => log.filter((e) => e[0] === "paint" && e[2] === true);
  return { flow, log, type, fire, events, semantic, timers, set: (s) => { state = { ...state, ...s }; } };
}

test("flow: typing sends no event and makes no semantic call, though results repaint live", () => {
  const h = flowHarness();
  ["inerrancy", "inerrancy of", "inerrancy of the bible"].forEach(h.type);
  assert.equal(h.events().length, 0);
  assert.equal(h.semantic().length, 0);
  assert.equal(h.log.filter((e) => e[0] === "paint").length, 3);
  assert.equal(h.timers.filter((t) => t.live).length, 1, "only the last idle timer is armed");
  assert.equal(h.timers[0].ms, 1500);
});

test("flow: one event and one semantic call after the input settles, none repeated for the same query", () => {
  const h = flowHarness();
  ["inerrancy", "inerrancy of the bible"].forEach(h.type);
  h.fire();
  assert.deepEqual(h.events(), [["event", "inerrancy of the bible", 4]]);
  assert.equal(h.semantic().length, 1);
  h.type("inerrancy of the bible"); h.fire();
  assert.equal(h.events().length, 1, "same query is not recorded twice");
  h.type("fasting"); h.fire();
  assert.equal(h.events().length, 2);
});

test("flow: Enter sends at once and the trailing idle timer adds no duplicate", () => {
  const h = flowHarness();
  h.type("baptism");
  h.flow.submit();
  assert.equal(h.events().length, 1);
  assert.equal(h.semantic().length, 1);
  assert.equal(h.timers.filter((t) => t.live).length, 0, "timer cancelled");
  h.fire();
  assert.equal(h.events().length, 1);
  assert.equal(h.semantic().length, 1);
});

test("flow: short input arms no timer; a filter click and page load count a search", () => {
  const h = flowHarness();
  h.type("ab");
  assert.equal(h.timers.length, 0);
  h.set({ q: "fasting" });
  h.flow.load();
  assert.equal(h.events().length, 1);
  h.set({ topic: "repentance" });
  h.flow.filter();
  assert.equal(h.events().length, 2, "a changed filter is a new search");
  h.flow.filter();
  assert.equal(h.events().length, 2);
  h.set({ q: "", topic: "" });
  h.flow.filter();
  assert.equal(h.events().length, 2, "no query, no search event");
});

test("flow: back/forward repaints with semantic but sends no event", () => {
  const h = flowHarness();
  h.set({ q: "prayer" });
  h.flow.restore();
  assert.equal(h.events().length, 0);
  assert.equal(h.semantic().length, 1);
});

test("painter: paint({semantic:false}) makes no semantic call and clears the note", () => {
  const h = harness();
  h.painter({ semantic: false });
  assert.equal(h.waiting.length, 0);
  assert.deepEqual(h.log, [["pending", false], ["render", "fasting", null]]);
});

const { excerptWindow, citeParts, copyText, volumeCount, joinNames, homeTopics } = require("../../site/search.js");

test("excerptWindow: whole text when short, word-boundary cuts and flags when long", () => {
  assert.deepEqual(excerptWindow("short text", 6, 110, 230), { from: 0, to: 10, head: false, tail: false });
  const words = Array.from({ length: 200 }, (_, i) => "w" + i).join(" ");
  const start = words.indexOf("w100");
  const w = excerptWindow(words, start, 50, 80);
  assert.ok(w.head && w.tail);
  assert.ok(w.from > 0 && w.from >= start - 50 && words[w.from - 1] === " ", "starts after a space");
  assert.ok(w.to <= start + 80 && words[w.to] === " ", "ends before a space");
  assert.ok(words.slice(w.from, w.to).includes("w100"));
  const near = excerptWindow(words, 3, 50, 80);
  assert.equal(near.from, 0);
  assert.equal(near.head, false);
});

test("citeParts: splits the citation into work and location, with a safe fallback", () => {
  assert.deepEqual(citeParts("Chrysostom, Homilies on Eutropius, Homily 2, sec 11 (part 4)", "Homilies on Eutropius"),
    { work: "Homilies on Eutropius", loc: "Homily 2, sec 11 (part 4)" });
  assert.deepEqual(citeParts("Basil, Letters, Letter 50, para 1", "Letters"), { work: "Letters", loc: "Letter 50, para 1" });
  assert.deepEqual(citeParts("Basil, Letters", "Letters"), { work: "Letters", loc: "" });
  assert.deepEqual(citeParts("Odd citation", "Missing work"), { work: "", loc: "Odd citation" });
  assert.deepEqual(citeParts("Odd citation", ""), { work: "", loc: "Odd citation" });
});

test("copyText: the stored citation with tidy whitespace", () => {
  assert.equal(copyText("Chrysostom, On the Priesthood, Book 1, sec 1"), "Chrysostom, On the Priesthood, Book 1, sec 1");
  assert.equal(copyText("  Basil,  Letters,\nLetter 50  "), "Basil, Letters, Letter 50");
  assert.equal(copyText(undefined), "");
});

test("volumeCount and joinNames", () => {
  assert.equal(volumeCount(["npnf1-09:a:1", "npnf1-09:b:2", "npnf2-08:c:1"]), 2);
  assert.equal(volumeCount([]), 0);
  assert.equal(joinNames(["A"]), "A");
  assert.equal(joinNames(["A", "B"]), "A and B");
  assert.equal(joinNames(["A", "B", "C"]), "A, B and C");
});

test("homeTopics: wanted ids first, then the biggest topics, skipping empty ones", () => {
  const topics = [{ id: "a", count: 5 }, { id: "b", count: 50 }, { id: "c", count: 0 }, { id: "d", count: 9 }, { id: "e", count: 9 }];
  assert.deepEqual(homeTopics(topics, ["d", "c", "zzz", "a"], 4).map((t) => t.id), ["d", "a", "b", "e"]);
  assert.deepEqual(homeTopics(topics, ["a"], 2).map((t) => t.id), ["a", "b"]);
});
