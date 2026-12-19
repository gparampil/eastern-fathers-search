import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { fetchSemantic, browseIds } = require("../../site/search.js");

test("fetchSemantic: returns the ids and the corpus version on success", async () => {
  const f = async (u) => { assert.match(u, /^\/api\/semantic\?q=how%20to%20pray$/); return new Response(JSON.stringify({ ids: ["c1", "c2"], scores: [1, 0.5], v: "abc" }), { status: 200 }); };
  assert.deepEqual(await fetchSemantic("how to pray", f, 500), { ids: ["c1", "c2"], scores: [1, 0.5], v: "abc" });
});

test("fetchSemantic: sends the author and topic filters, encoded, only when chosen", async () => {
  const urls = [];
  const f = async (u) => { urls.push(u); return new Response(JSON.stringify({ ids: [], scores: [], v: "x" }), { status: 200 }); };
  await fetchSemantic("fasting", f, 500, { author: "Isaac of Nineveh (Isaac the Syrian)", topic: "prayer" });
  await fetchSemantic("fasting", f, 500, { author: "", topic: "" });
  await fetchSemantic("fasting", f, 500);
  assert.equal(urls[0], "/api/semantic?q=fasting&author=Isaac%20of%20Nineveh%20(Isaac%20the%20Syrian)&topic=prayer");
  assert.equal(urls[1], "/api/semantic?q=fasting");
  assert.equal(urls[2], "/api/semantic?q=fasting");
});

test("chunkNumber reads c<n> ids and rejects anything else or past the last chunk", () => {
  assert.equal(chunkNumber("c0"), 0);
  assert.equal(chunkNumber("c26380", 26381), 26380);
  assert.equal(chunkNumber("c26381", 26381), -1);
  for (const bad of ["26", "p:1", "c", "c-1", "c1.5", "C3", "c12345678", "", null, undefined]) { assert.equal(chunkNumber(bad), -1, String(bad)); }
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

// ---- the decisions the page makes ----
const { queryProblem, resultState, countLine, pagerState, QUERY_LIMITS, ERROR_TEXT, PROBLEM_TEXT, makeSearchFlow, chunkNumber, makeShardLoader, authorOf, bestText, tokenizeWith } = require("../../site/search.js");
const { isSensitive } = require("../../site/analytics.js");
import fs from "node:fs";

test("queryProblem: too short, too long (counted in code points) and sensitive queries are not sent", () => {
  assert.equal(queryProblem("a", isSensitive), "short");
  assert.equal(queryProblem("   a  ", isSensitive), "short", "whitespace is trimmed like the server does");
  assert.equal(queryProblem("", isSensitive), "short");
  assert.equal(queryProblem("ab", isSensitive), null);
  assert.equal(queryProblem("x".repeat(200), isSensitive), null);
  assert.equal(queryProblem("x".repeat(201), isSensitive), "long");
  assert.equal(queryProblem("\u{1F600}".repeat(200), isSensitive), null, "200 emoji are 200 characters, though 400 UTF-16 units");
  for (const q of ["write to me@example.com", "call +91 98765 43210", "order 123456789", "see https://example.org/x", "www.example.com", "visit example.com"]) {
    assert.equal(queryProblem(q, isSensitive), "sensitive", q);
  }
  for (const q of ["forgiving enemies", "the soul after death", "1 Timothy 3:2", "Psalm 51"]) {
    assert.equal(queryProblem(q, isSensitive), null, q);
  }
  assert.ok(PROBLEM_TEXT.short && PROBLEM_TEXT.long && PROBLEM_TEXT.sensitive);
});

test("client query bounds equal the server's (embedding.json)", () => {
  const cfg = JSON.parse(fs.readFileSync(new URL("../../embedding.json", import.meta.url), "utf8"));
  assert.equal(QUERY_LIMITS.min, cfg.min_query_chars);
  assert.equal(QUERY_LIMITS.max, cfg.max_query_chars);
});

test("resultState: a failed call is an error, never an empty result", () => {
  assert.equal(resultState(null), "error");
  assert.equal(resultState(undefined), "error");
  assert.equal(resultState([]), "empty");
  assert.equal(resultState([4, 9]), "ok");
  assert.match(ERROR_TEXT, /^Search is unavailable right now\. Please try again in a moment\.$/);
});

test("countLine: no count in either form", () => {
  assert.equal(countLine(12, "forgiving enemies", ""), "Closest passages to \u201cforgiving enemies\u201d");
  assert.equal(countLine(1, "fasting", ""), "Closest passages to \u201cfasting\u201d");
  assert.equal(countLine(3, "fasting", "Repentance"), "Closest passages to \u201cfasting\u201d in Repentance");
  assert.equal(countLine(7, "", "Baptism"), "Passages on Baptism, closest first");
  assert.equal(countLine(2, "x".repeat(90), ""), "Closest passages to \u201c" + "x".repeat(80) + "\u2026\u201d");
  for (const n of [0, 1, 5, 40]) { assert.doesNotMatch(countLine(n, "q", ""), /\d/); assert.doesNotMatch(countLine(n, "", "T"), /\d/); }
});

test("pagerState: 10 at first, 10 more per click, never above 30, button gone at the end", () => {
  assert.equal(pagerState(100, 0).cap, 30);
  let st = pagerState(100, 10), steps = [st.shown];
  assert.equal(st.hasMore, true);
  while (st.hasMore) { st = pagerState(100, st.nextShown); steps.push(st.shown); }
  assert.deepEqual(steps, [10, 20, 30]);
  assert.equal(st.hasMore, false);
  assert.equal(pagerState(100, 500).shown, 30, "never more than 30");
  const few = pagerState(7, 10);
  assert.equal(few.shown, 7); assert.equal(few.hasMore, false);
  assert.equal(pagerState(10, 10).hasMore, false, "exactly one page: no button");
  assert.equal(pagerState(15, 10).nextShown, 15);
  assert.equal(pagerState(0, 0).hasMore, false);
});

test("drawCards: shows 10, the button reveals more up to 30 and then hides", () => {
  const made = [];
  function node(tag) {
    const n = { tag, children: [], hidden: false, attrs: {}, listeners: {}, textContent: "", className: "",
      setAttribute(k, v) { this.attrs[k] = v; }, appendChild(c) { this.children.push(c); return c; },
      addEventListener(t, f) { this.listeners[t] = f; }, classList: { add() {} } };
    made.push(n); return n;
  }
  globalThis.document = { createElement: node, createTextNode: (t) => ({ textContent: t }) };
  const box = node("div");
  const ids = Array.from({ length: 80 }, (_, i) => i);
  const { drawCardsForTest } = require("../../site/search.js");
  const cardsShown = () => box.children[0].children.length;
  drawCardsForTest(box, ids, {}, [], () => node("article"));
  const more = box.children[1], btn = more.children[0];
  assert.equal(cardsShown(), 10);
  assert.equal(more.hidden, false);
  btn.listeners.click(); assert.equal(cardsShown(), 20);
  btn.listeners.click(); assert.equal(cardsShown(), 30);
  assert.equal(more.hidden, true);
  btn.listeners.click(); assert.equal(cardsShown(), 30, "a stray click cannot go past 30");
  delete globalThis.document;
});

// ---- when a search counts: once per settled query and answer, never for errors, rejections or stale answers ----
function flowHarness() {
  const log = [];
  const timers = [];
  const answers = [];
  let state = { q: "", topic: "", author: "" };
  const flow = makeSearchFlow({
    current: () => state,
    write: () => {},
    run: () => new Promise((resolve) => { log.push(["run", state.q]); answers.push(resolve); }),
    recordable: () => true,
    track: (q, n) => log.push(["event", q, n]),
    setTimer: (f, ms) => { const t = { f, ms, live: true }; timers.push(t); return t; },
    clearTimer: (t) => { t.live = false; },
    delay: 1500
  });
  const type = (q) => { state = { ...state, q }; flow.input(); };
  const fire = () => { for (const t of timers) { if (t.live) { t.live = false; t.f(); } } };
  const events = () => log.filter((e) => e[0] === "event");
  const runs = () => log.filter((e) => e[0] === "run");
  const answer = async (out, i = answers.length - 1) => { answers[i](out); await new Promise((r) => setTimeout(r, 0)); };
  return { flow, log, type, fire, events, runs, answer, timers, set: (s) => { state = { ...state, ...s }; } };
}
const OK = { status: "ok", total: 4 };

test("flow: typing sends no event and makes no call; only the last idle timer is armed", () => {
  const h = flowHarness();
  ["humility", "humility before", "humility before god"].forEach(h.type);
  assert.equal(h.events().length, 0);
  assert.equal(h.runs().length, 0);
  assert.equal(h.timers.filter((t) => t.live).length, 1);
  assert.equal(h.timers[0].ms, 1500);
});

test("flow: one call after the input settles, the event follows the answer, not repeated for the same query", async () => {
  const h = flowHarness();
  ["humility", "humility before god"].forEach(h.type);
  h.fire();
  assert.equal(h.runs().length, 1);
  assert.equal(h.events().length, 0, "nothing is recorded before the answer arrives");
  await h.answer(OK);
  assert.deepEqual(h.events(), [["event", "humility before god", 4]]);
  h.type("humility before god"); h.fire(); await h.answer(OK);
  assert.equal(h.events().length, 1, "same query is not recorded twice");
  h.type("fasting"); h.fire(); await h.answer({ status: "empty", total: 0 });
  assert.deepEqual(h.events().slice(-1), [["event", "fasting", 0]], "a real zero-result search is recorded");
});

test("flow: Enter searches at once and the trailing idle timer adds no duplicate", async () => {
  const h = flowHarness();
  h.type("baptism");
  h.flow.submit();
  await h.answer(OK);
  assert.equal(h.events().length, 1);
  assert.equal(h.timers.filter((t) => t.live).length, 0, "timer cancelled");
  h.fire();
  assert.equal(h.runs().length, 1);
});

test("flow: an error, a rejected query and a stale answer record nothing; Retry after an error is recorded", async () => {
  const h = flowHarness();
  h.set({ q: "fasting" });
  h.flow.submit();
  await h.answer({ status: "error", total: -1 });
  assert.equal(h.events().length, 0, "an outage is not a zero-result search");
  h.flow.retry();
  assert.equal(h.runs().length, 2);
  await h.answer(OK);
  assert.deepEqual(h.events(), [["event", "fasting", 4]]);
  h.set({ q: "me@example.com" });
  h.flow.submit();
  await h.answer({ status: "rejected", total: -1 });
  assert.equal(h.events().length, 1);
  h.set({ q: "prayer" });
  h.flow.submit();               // first answer for "prayer" ...
  h.set({ q: "baptism" });
  h.flow.submit();               // ... is overtaken by a newer search
  await h.answer(OK, 3);
  await h.answer(OK, 4);
  assert.deepEqual(h.events().map((e) => e[1]), ["fasting", "baptism"]);
});

test("flow: short input arms no timer; a filter click and page load count a search; no query, no event", async () => {
  const h = flowHarness();
  h.type("ab");
  assert.equal(h.timers.length, 0);
  h.set({ q: "fasting" });
  h.flow.load();
  await h.answer(OK);
  assert.equal(h.events().length, 1);
  h.set({ topic: "repentance" });
  h.flow.filter();
  await h.answer(OK);
  assert.equal(h.events().length, 2, "a changed filter is a new search");
  h.flow.filter();
  await h.answer(OK);
  assert.equal(h.events().length, 2);
  h.set({ q: "", topic: "" });
  h.flow.filter();
  await h.answer({ status: "prompt", total: 0 });
  assert.equal(h.events().length, 2);
});

test("flow: clearing the box redraws at once without waiting for the idle timer; back/forward records nothing", async () => {
  const h = flowHarness();
  h.set({ q: "prayer" });
  h.flow.input();
  h.set({ q: "" });
  h.flow.input();
  assert.equal(h.runs().length, 1);
  assert.equal(h.timers.filter((t) => t.live).length, 0);
  h.set({ q: "prayer" });
  h.flow.restore();
  await h.answer(OK);
  assert.equal(h.events().length, 0);
});

const { excerptWindow, citeParts, copyText, homeTopics } = require("../../site/search.js");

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

test("homeTopics: wanted ids first, then the biggest topics, skipping empty ones", () => {
  const topics = [{ id: "a", count: 5 }, { id: "b", count: 50 }, { id: "c", count: 0 }, { id: "d", count: 9 }, { id: "e", count: 9 }];
  assert.deepEqual(homeTopics(topics, ["d", "c", "zzz", "a"], 4).map((t) => t.id), ["d", "a", "b", "e"]);
  assert.deepEqual(homeTopics(topics, ["a"], 2).map((t) => t.id), ["a", "b"]);
});

test("citeParts: a range citation still splits into the work and the whole range", () => {
  assert.deepEqual(citeParts("Chrysostom, Homilies on Eutropius, Homily 2, para 18 to para 22", "Homilies on Eutropius"),
    { work: "Homilies on Eutropius", loc: "Homily 2, para 18 to para 22" });
  assert.deepEqual(citeParts("A, W, Chapter 1, para 9 to A, W, Chapter 2, para 1", "W"), { work: "W", loc: "Chapter 1, para 9 to A, W, Chapter 2, para 1" });
});

test("authorOf: the author of chunk n from author_runs", () => {
  const runs = [[0, 3], [10, 1], [25, 3]];
  assert.deepEqual([0, 9, 10, 24, 25, 99].map((n) => authorOf(runs, n)), [3, 3, 1, 1, 3, 3]);
});

test("bestText: the passage with the most query words, else the first", () => {
  tokenizeWith("x", ["the"]);
  const texts = ["Of fasting and prayer in the morning.", "Almsgiving frees from sin; fasting without almsgiving is empty. Almsgiving again.", "Nothing here."];
  assert.equal(bestText(texts, ["almsgiv", "fast"]), 1);   // two words beat one
  assert.equal(bestText(texts, ["fast"]), 0);              // one occurrence each: the earlier text wins
  assert.equal(bestText(texts, ["noth"]), 2);
  assert.equal(bestText(texts, ["absent"]), 0);
  assert.equal(bestText(texts, []), 0);
});

// ---- shard loading ----
function shardFetch(opts = {}) {
  const calls = [];
  const f = async (u) => {
    calls.push(u);
    const k = Number(/p\/(\d+)\.json/.exec(u)[1]);
    if (opts.fail && opts.fail(k, calls.length)) { return new Response("no", { status: 404 }); }
    if (opts.delay) { await new Promise((r) => setTimeout(r, opts.delay)); }
    const chunks = Array.from({ length: 16 }, (_, i) => ({ id: "p" + (k * 16 + i), author: 0, work: "W", citation: "C", text: ["t" + (k * 16 + i)] }));
    return new Response(JSON.stringify({ v: opts.v || "V1", k, chunks }), { status: 200 });
  };
  return { f, calls };
}

test("shard loader: fetches only the shards the cards need, in parallel, each once", async () => {
  const { f, calls } = shardFetch({ delay: 30 });
  const ld = makeShardLoader(f, 16, "V1");
  const t = Date.now();
  await ld.ensure([0, 1, 17, 17, 40, 300]);  // shards 0, 1, 2, 18
  assert.ok(Date.now() - t < 100, "parallel, not one after another");
  assert.deepEqual(calls.map((u) => u.split("?")[0]).sort(), ["data/p/0.json", "data/p/1.json", "data/p/18.json", "data/p/2.json"]);
  assert.match(calls[0], /\?v=V1$/);
  assert.equal(ld.get(17).id, "p17");
  assert.equal(ld.get(300).id, "p300");
  await ld.ensure([2, 3, 18]);
  assert.equal(calls.length, 4, "cached in memory");
  assert.equal(ld.get(999), null, "a chunk whose shard is not loaded reads as null");
});

test("shard loader: a request while the same shard is in flight shares it", async () => {
  const { f, calls } = shardFetch({ delay: 20 });
  const ld = makeShardLoader(f, 16, "V1");
  await Promise.all([ld.ensure([1]), ld.ensure([2]), ld.ensure([3])]);
  assert.equal(calls.length, 1);
});

test("shard loader: a failed shard rejects, is not cached, and loads on the next try", async () => {
  const { f, calls } = shardFetch({ fail: (k, n) => n === 1 });
  const ld = makeShardLoader(f, 16, "V1");
  await assert.rejects(ld.ensure([0]), /HTTP 404/);
  await ld.ensure([0]);
  assert.equal(calls.length, 2);
  assert.equal(ld.get(0).id, "p0");
});

test("shard loader: a shard from another deploy is an 'updated' error, never a passage", async () => {
  const { f } = shardFetch({ v: "V2" });
  const ld = makeShardLoader(f, 16, "V1");
  await assert.rejects(ld.ensure([0]), (e) => e.updated === true);
  assert.equal(ld.get(0), null);
});

test("browseIds: hides dropped, topic pins first (author filter applied), stored order otherwise; no rules changes nothing", () => {
  const tp = { prayer: [1, 2, 3, 4, 5], fasting: [9] };
  const rules = { hide: [1], topic_hide: { prayer: [2], fasting: [9] }, topic_pin: { prayer: [5, 3, 1, 3, 77], fasting: [9] }, v: "x" };
  assert.deepEqual(browseIds(tp, "prayer", null, null), [1, 2, 3, 4, 5]);
  assert.deepEqual(browseIds(tp, "prayer", null, {}), [1, 2, 3, 4, 5]);
  assert.deepEqual(browseIds(tp, "prayer", null, rules), [5, 3, 77, 4], "a pin outside the topic list is added, a hidden pin is not");
  assert.deepEqual(browseIds(tp, "prayer", (n) => n % 2 === 1, rules), [5, 3, 77], "the author filter applies to pins and the rest");
  assert.deepEqual(browseIds(tp, "fasting", null, rules), []);
  assert.deepEqual(browseIds(tp, "unknown", null, rules), []);
  const bad = { hide: [], topic_hide: {}, topic_pin: { prayer: [500, -1, 2.5, "3", 4] } };
  assert.deepEqual(browseIds(tp, "prayer", null, bad, 100), [4, 1, 2, 3, 5], "a pin that is not a real chunk (out of range, negative, fractional, not a number) is dropped");
  assert.deepEqual(browseIds(tp, "prayer", null, { hide: "no", topic_hide: [], topic_pin: null }), [1, 2, 3, 4, 5], "a malformed answer is ignored");
});
