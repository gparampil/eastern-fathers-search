// Renders the real site/index.html with the real site/search.js in jsdom, against the real built data (site/data) and the
// real Worker handler (src/worker.js) with MOCKED Workers AI and Vectorize. No network, no Cloudflare call of any kind.
// Needs jsdom (not a dependency of the project: `npm install --no-save jsdom` locally) and a built site (python run_all.py
// verify, or python -m fsearch.index); skipped when either is missing, so CI without jsdom is unaffected.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { route } from "../../src/lib.js";
import corpus from "../../functions/_lib/corpus.json" with { type: "json" };
import { authorOf } from "../../functions/api/semantic.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const DATA = path.join(ROOT, "site", "data");
let JSDOM = null;
try { ({ JSDOM } = await import("jsdom")); } catch (e) { /* skipped below */ }
const built = fs.existsSync(path.join(DATA, "site.json")) && fs.existsSync(path.join(DATA, "p", "0.json"));
const skip = !JSDOM ? "jsdom is not installed" : !built ? "site/data is not built" : false;

const SITE = built ? JSON.parse(fs.readFileSync(path.join(DATA, "site.json"), "utf8")) : null;
const HTML = fs.readFileSync(path.join(ROOT, "site", "index.html"), "utf8");
const SEARCH_JS = fs.readFileSync(path.join(ROOT, "site", "search.js"), "utf8");
const DIMS = 128;
// The mocked index: a query's matches are 40 chunks spread over the corpus, scores falling from 0.95; chunk n has vector score(n).
function readShard(k) { return JSON.parse(fs.readFileSync(path.join(DATA, "p", k + ".json"), "utf8")); }
function firstMultiAfter(n) { for (let m = n; m < SITE.chunks; m++) { if (readShard(Math.floor(m / 16)).chunks[m % 16].text.length > 1) { return m; } } return -1; }
const SPREAD = SITE ? Array.from({ length: 40 }, (_, i) => (i * 641 + 7) % SITE.chunks) : [];
if (SITE) { SPREAD[2] = firstMultiAfter(9000); }  // one of the first ten cards is a chunk of several passages
const scoreOf = (n) => { const i = SPREAD.indexOf(n); return i === -1 ? 0.3 : 0.95 - i * 0.002; };
const unit = (c) => { const v = new Array(DIMS).fill(0); v[0] = c; v[1] = Math.sqrt(1 - c * c); return v; };

function makeEnv(log) {
  return {
    ASSETS: { fetch: async () => new Response("asset") },
    AI: { run: async () => ({ data: [{ embedding: unit(1) }], usage: { total_tokens: 3 } }) },
    VECTORIZE: {
      query: async (v, o) => {
        log.vec.push(o);
        let nums = SPREAD;
        if (o.filter && o.filter.author) { nums = nums.filter((n) => corpus.authors[authorOf(corpus.author_runs, n)] === o.filter.author); }
        return { matches: nums.map((n) => ({ id: "c" + n, score: scoreOf(n) })) };
      },
      getByIds: async (ids) => { log.getByIds.push(ids); return ids.map((id) => ({ id, values: unit(scoreOf(Number(id.slice(1)))) })); }
    },
    ACCESS_TEAM_DOMAIN: "", ACCESS_AUD: ""
  };
}

let ipn = 1;
async function boot(url = "https://site.test/", opts = {}) {
  const log = { api: [], shards: [], vec: [], getByIds: [], opens: [], tracked: [] };
  const env = makeEnv(log);
  const dom = new JSDOM(HTML.replace(/<script[^>]*><\/script>/g, ""), { url, runScripts: "outside-only", pretendToBeVisual: true });
  const w = dom.window;
  await new Promise((r) => (w.document.readyState === "complete" ? r() : w.addEventListener("load", r)));
  const pending = [];
  w.fetch = async (u, init) => {
    const href = new URL(u, w.location.href);
    if (href.pathname.startsWith("/api/semantic")) {
      log.api.push(href.pathname + href.search);
      const call = async () => {
        const res = await route(new Request("https://site.test" + href.pathname + href.search, { headers: { "cf-connecting-ip": "10.1.1." + (ipn++ % 250) } }), env, { waitUntil() {} });
        if (opts.version && res.ok) { const b = await res.json(); return new Response(JSON.stringify({ ...b, v: opts.version }), { status: 200 }); }
        return res;
      };
      if (opts.apiGate) { return new Promise((resolve) => pending.push(() => call().then(resolve))); }
      return call();
    }
    if (href.pathname.startsWith("/data/p/")) {
      log.shards.push(href.pathname.replace("/data/", ""));
      if (opts.failShard && opts.failShard(href.pathname)) { return new Response("nope", { status: 404 }); }
      const body = JSON.parse(fs.readFileSync(path.join(DATA, href.pathname.replace("/data/", "")), "utf8"));
      if (opts.shardVersion) { body.v = opts.shardVersion; }
      return new Response(JSON.stringify(body), { status: 200 });
    }
    if (href.pathname === "/data/site.json") { return new Response(JSON.stringify(SITE), { status: 200 }); }
    return new Response("not found", { status: 404 });
  };
  w.EFS = {
    isSensitive: () => false, analyticsText: (q) => q, MAX_QUERY: 200,
    trackSearch: (q, n) => log.tracked.push(["search", q, n]), trackFilter: (t, v) => log.tracked.push(["filter", t, v]),
    trackOpen: (id) => log.opens.push(id), sendRequest: async () => true, issueLink: () => "#"
  };
  w.eval(SEARCH_JS);
  w.document.dispatchEvent(new w.Event("DOMContentLoaded"));
  await settle(w);
  const $ = (sel) => w.document.querySelector(sel);
  const $$ = (sel) => Array.from(w.document.querySelectorAll(sel));
  async function search(q) {
    $("#q").value = q;
    $("#search-form").dispatchEvent(new w.Event("submit", { cancelable: true, bubbles: true }));
    await settle(w);
  }
  return { w, log, env, $, $$, search, release: async (reverse) => { if (reverse) { pending.reverse(); } while (pending.length) { pending.shift()(); await settle(w); } } };
}
const settle = (w) => new Promise((r) => w.setTimeout(r, 40));
const cardsOf = (h) => h.$$("#results article.card");
const click = (h, el) => el.dispatchEvent(new h.w.Event("click", { bubbles: true }));
const view = (h) => h.w.document.body.getAttribute("data-view");

test("home: the source note states the real corpus size", { skip }, async () => {
  const h = await boot();
  assert.equal(view(h), "home");
  assert.match(h.$("#source-note").textContent, /^Searches 28 volumes of public-domain translations \(37,997 passages by 43 authors\)\. See Sources\.$/);
  assert.equal(h.$$("#topic-grid li").length, 12);
  assert.equal(h.log.shards.length, 0, "the home page loads no shard");
  h.w.close();
});

test("topic filter buttons show the topic name only, no passage count", { skip }, async () => {
  const h = await boot();
  const buttons = h.$$("#topic-list button[data-topic]");
  assert.ok(buttons.length > 0, "the topic rail has topic buttons");
  for (const b of buttons) {
    assert.doesNotMatch(b.textContent, /\d/, "no digits in: " + b.textContent);
  }
  h.w.close();
});

test("a search draws 10 cards, loading only the shards those cards need; Show more adds 10, then 10, then stops at 30", { skip }, async () => {
  const h = await boot();
  await h.search("forgiving enemies");
  assert.equal(view(h), "results");
  assert.deepEqual(h.log.api, ["/api/semantic?q=forgiving%20enemies"]);
  assert.equal(cardsOf(h).length, 10);
  const firstShards = [...new Set(SPREAD.slice(0, 10).map((n) => "p/" + Math.floor(n / 16) + ".json"))].sort();
  assert.deepEqual([...new Set(h.log.shards.map((s) => s.split("?")[0]))].sort(), firstShards, "only the shards of the 10 cards drawn");
  assert.match(h.$("#count").textContent, /^Closest passages to “forgiving enemies”$/);
  const first = cardsOf(h)[0];
  assert.ok(first.querySelector(".cite b").textContent.length > 2);
  assert.ok(first.querySelector(".excerpt").textContent.length > 20);
  const more = h.$("[data-key=showmore]");
  assert.equal(more.parentNode.hidden, false);
  assert.match(more.nextSibling.textContent, /Showing 10 of 30/);
  click(h, more); await settle(h.w);
  assert.equal(cardsOf(h).length, 20);
  click(h, more); await settle(h.w);
  assert.equal(cardsOf(h).length, 30);
  assert.equal(more.parentNode.hidden, true, "the button is gone at 30 though the server sent 40");
  const allShards = [...new Set(SPREAD.slice(0, 30).map((n) => "p/" + Math.floor(n / 16) + ".json"))].sort();
  assert.deepEqual([...new Set(h.log.shards.map((s) => s.split("?")[0]))].sort(), allShards);
  assert.equal(h.log.shards.length, new Set(h.log.shards).size, "no shard is fetched twice");
  assert.deepEqual(h.log.tracked.filter((t) => t[0] === "search"), [["search", "forgiving enemies", 40]]);
  h.w.close();
});

test("Read full passage shows every paragraph of the chunk and tracks the first passage id once; Copy citation copies the range citation", { skip }, async () => {
  const h = await boot();
  await h.search("forgiving enemies");
  const multi = 2;
  const n = SPREAD[multi];
  const rec = JSON.parse(fs.readFileSync(path.join(DATA, "p", Math.floor(n / 16) + ".json"), "utf8")).chunks[n % 16];
  const card = cardsOf(h)[multi];
  click(h, card.querySelector("[data-key$=':more']"));
  const paras = card.querySelectorAll(".fulltext p");
  assert.equal(paras.length, rec.text.length);
  assert.deepEqual(Array.from(paras).map((p) => p.textContent), rec.text);
  assert.equal(card.querySelector("[data-key$=':more']").getAttribute("aria-expanded"), "true");
  click(h, card.querySelector("[data-key$=':more']"));
  assert.equal(card.querySelectorAll(".fulltext").length, 0, "Show less restores the snippet");
  click(h, card.querySelector("[data-key$=':more']"));
  assert.deepEqual(h.log.opens, [rec.id], "tracked once, with the first passage id");
  let copied = null;
  Object.defineProperty(h.w.navigator, "clipboard", { value: { writeText: async (t) => { copied = t; } }, configurable: true });
  click(h, Array.from(card.querySelectorAll("button")).find((b) => b.textContent === "Copy citation"));
  assert.equal(copied, rec.citation);
  assert.match(rec.citation, / to /, "a multi-passage chunk's citation states the range");
  h.w.close();
});

test("topic-only view: no API call, best first, 30 at most with Show more, author filter by author_runs", { skip }, async () => {
  const topic = "prayer";
  const nums = SITE.topic_passages[topic];
  const h = await boot("https://site.test/?topic=" + topic);
  assert.equal(view(h), "results");
  assert.equal(h.log.api.length, 0);
  assert.equal(cardsOf(h).length, 10);
  assert.match(h.$("#count").textContent, /^Passages on Prayer, closest first$/);
  const want = [...new Set(nums.slice(0, 10).map((n) => "p/" + Math.floor(n / 16) + ".json"))].sort();
  assert.deepEqual([...new Set(h.log.shards.map((s) => s.split("?")[0]))].sort(), want);
  for (let i = 0; i < 3; i++) { const b = h.$("[data-key=showmore]"); if (b && !b.parentNode.hidden) { click(h, b); await settle(h.w); } }
  assert.equal(cardsOf(h).length, 30);
  // author filter
  const counts = {};
  nums.forEach((n) => { const a = authorOf(corpus.author_runs, n); counts[a] = (counts[a] || 0) + 1; });
  const ai = Number(Object.keys(counts).sort((x, y) => counts[y] - counts[x])[0]);
  const sel = h.$("#author");
  sel.value = corpus.authors[ai];
  sel.dispatchEvent(new h.w.Event("change", { bubbles: true }));
  await settle(h.w);
  assert.equal(h.log.api.length, 0, "still no API call");
  assert.equal(cardsOf(h).length, Math.min(10, counts[ai]));
  assert.ok(cardsOf(h).every((c) => c.querySelector(".cite b").textContent === corpus.authors[ai]));
  assert.ok(h.w.location.search.includes("author="));
  h.w.close();
});

test("changing the author or the topic with a query asks the server again, with the filter; the same key is not asked twice", { skip }, async () => {
  const h = await boot();
  await h.search("forgiving enemies");
  const ai = authorOf(corpus.author_runs, SPREAD[0]);
  const sel = h.$("#author");
  sel.value = corpus.authors[ai];
  sel.dispatchEvent(new h.w.Event("change", { bubbles: true }));
  await settle(h.w);
  assert.equal(h.log.api[1], "/api/semantic?q=forgiving%20enemies&author=" + encodeURIComponent(corpus.authors[ai]));
  assert.deepEqual(h.log.vec[1].filter, { author: corpus.authors[ai] });
  assert.ok(cardsOf(h).length >= 1 && cardsOf(h).every((c) => c.querySelector(".cite b").textContent === corpus.authors[ai]));
  const topic = Object.keys(SITE.topic_passages).find((t) => SITE.topic_passages[t].some((n) => authorOf(corpus.author_runs, n) === ai));
  assert.ok(topic, "some topic has chunks by this author");
  click(h, h.$("#topic-toggle"));  // the rail shows the 8 biggest topics until expanded
  click(h, h.$("[data-topic=" + topic + "]"));
  await settle(h.w);
  assert.equal(h.log.api[2], "/api/semantic?q=forgiving%20enemies&author=" + encodeURIComponent(corpus.authors[ai]) + "&topic=" + topic);
  assert.ok(h.log.getByIds.length >= 1, "the topic ranking went through getByIds");
  click(h, h.$("[data-topic=" + topic + "]"));  // topic off again: back to the cached author-only answer
  await settle(h.w);
  assert.equal(h.log.api.length, 3, "cache key query|author|topic: the author-only answer is reused");
  h.w.close();
});

test("a server answer from another deploy shows the reload note and no passages", { skip }, async () => {
  const h = await boot("https://site.test/", { version: "000000000000" });
  await h.search("forgiving enemies");
  assert.equal(cardsOf(h).length, 0);
  assert.equal(h.$("#results").textContent, "The site has been updated. Please reload.");
  assert.deepEqual(h.log.tracked, [], "not recorded as a search");
  h.w.close();
});

test("a shard from another deploy shows the reload note", { skip }, async () => {
  const h = await boot("https://site.test/", { shardVersion: "000000000000" });
  await h.search("forgiving enemies");
  assert.equal(cardsOf(h).length, 0);
  assert.match(h.$("#results").textContent, /The site has been updated\. Please reload\./);
  h.w.close();
});

test("a failed shard shows the error box; Retry runs the search again and then draws the cards", { skip }, async () => {
  let fail = true;
  const h = await boot("https://site.test/", { failShard: () => fail });
  await h.search("forgiving enemies");
  assert.equal(cardsOf(h).length, 0);
  assert.match(h.$("#results .state-box[role=alert]").textContent, /Search is unavailable right now/);
  assert.deepEqual(h.log.tracked, [], "an outage is not recorded");
  fail = false;
  click(h, h.$("[data-key=retry]"));
  await settle(h.w);
  assert.equal(cardsOf(h).length, 10);
  assert.equal(h.log.api.length, 1, "the answer was cached; only the shards were asked again");
  assert.deepEqual(h.log.tracked, [["search", "forgiving enemies", 40]]);
  h.w.close();
});

test("a failed shard on Show more keeps the cards and offers Retry for that batch", { skip }, async () => {
  const bad = "/data/p/" + Math.floor(SPREAD[15] / 16) + ".json";
  let fail = false;
  const h = await boot("https://site.test/", { failShard: (p) => fail && p === bad && !SPREAD.slice(0, 10).some((n) => "/data/p/" + Math.floor(n / 16) + ".json" === bad) });
  await h.search("forgiving enemies");
  assert.equal(cardsOf(h).length, 10);
  fail = true;
  click(h, h.$("[data-key=showmore]")); await settle(h.w);
  assert.equal(cardsOf(h).length, 10);
  assert.ok(h.$("[data-key=retry]"), "Retry is offered");
  fail = false;
  click(h, h.$("[data-key=retry]")); await settle(h.w);
  assert.equal(cardsOf(h).length, 20);
  assert.equal(h.$$("#results .state-box[role=alert]").length, 0);
  h.w.close();
});

test("a stale answer never draws: the first search answers last and is dropped, not drawn over the newer one", { skip }, async () => {
  const h = await boot("https://site.test/", { apiGate: true });
  await h.search("first question");
  await h.search("second question");
  assert.equal(h.log.api.length, 2);
  await h.release(true);  // the newest answer arrives first, the old one last: the old one must not draw over it
  assert.equal(cardsOf(h).length, 10);
  assert.match(h.$("#count").textContent, /second question/);
  assert.deepEqual(h.log.tracked.map((t) => t[1]), ["second question"]);
  h.w.close();
});

test("Show more from an old result set does not draw into the new one", { skip }, async () => {
  const h = await boot();
  await h.search("forgiving enemies");
  const oldMore = h.$("[data-key=showmore]");
  await h.search("almsgiving");
  assert.equal(cardsOf(h).length, 10);
  click(h, oldMore); await settle(h.w);
  assert.equal(cardsOf(h).length, 10, "the old button is detached and its batch is dropped");
  h.w.close();
});

test("the topic filter ranks the topic's chunks: 40 of them, none dropped by the floor", { skip }, async () => {
  const h = await boot("https://site.test/?q=forgiving%20enemies&topic=prayer");
  assert.equal(h.log.api[0], "/api/semantic?q=forgiving%20enemies&topic=prayer");
  assert.deepEqual(h.log.getByIds.map((c) => c.length), [20, 20]);
  assert.equal(cardsOf(h).length, 10);
  assert.match(h.$("#count").textContent, /in Prayer$/);
  h.w.close();
});
