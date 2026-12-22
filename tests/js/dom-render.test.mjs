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
const REQUEST_JS = fs.readFileSync(path.join(ROOT, "site", "request.js"), "utf8");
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
        let nums = log.empty ? [] : SPREAD;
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
  const log = { api: [], shards: [], vec: [], getByIds: [], opens: [], openTopics: [], tracked: [], feedback: [], reports: [], extra: [], requests: [], empty: false, rulesCalls: 0 };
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
    if (href.pathname === "/api/rules" && opts.rules) { log.rulesCalls++; return new Response(JSON.stringify(opts.rules), { status: 200 }); }
    if (href.pathname === "/data/site.json") { return new Response(JSON.stringify(SITE), { status: 200 }); }
    return new Response("not found", { status: 404 });
  };
  w.EFS = {
    isSensitive: () => false, analyticsText: (q) => q, MAX_QUERY: 200,
    trackSearch: (q, n) => log.tracked.push(["search", q, n]), trackFilter: (t, v) => log.tracked.push(["filter", t, v]),
    trackOpen: (id, topic) => { log.opens.push(id); log.openTopics.push(topic); }, sendRequest: async (text, source) => { log.requests.push([text, source]); return true; }, issueLink: () => "#",
    sendFeedback: (q, id, vote, chunk, score) => { log.feedback.push([q, id, vote]); log.extra.push({ kind: "vote", chunk, score }); return true; },
    sendReport: async (id, reason, note, q, topic, chunk) => { log.reports.push([id, reason, note, q, topic]); log.extra.push({ kind: "report", chunk }); return opts.reportOk !== false; }
  };
  w.eval(REQUEST_JS);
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

const btn = (card, text) => Array.from(card.querySelectorAll("button")).find((b) => b.textContent === text || b.getAttribute("aria-label") === text);
const firstIdOf = (n) => JSON.parse(fs.readFileSync(path.join(DATA, "p", Math.floor(n / 16) + ".json"), "utf8")).chunks[n % 16].id;

test("thumbs: shown on every card after a query search, not on a topic-only view", { skip }, async () => {
  const h = await boot();
  await h.search("forgiving enemies");
  const cards = cardsOf(h);
  assert.equal(cards.length, 10);
  for (const c of cards) {
    assert.equal(c.querySelectorAll(".helpful button").length, 2);
    assert.ok(btn(c, "Helpful") && btn(c, "Not helpful"));
    assert.equal(btn(c, "Helpful").title, "Helpful"); assert.ok(btn(c, "Not helpful").querySelector("svg"), "icon button");
    assert.match(c.querySelector(".helpful").textContent, /^Helpful\?/);
    assert.ok(c.querySelector(".actions .helpful"), "in the actions row");
  }
  h.w.close();
  const t = await boot("https://site.test/?topic=prayer");
  assert.ok(cardsOf(t).length > 0);
  assert.equal(t.$$(".helpful").length, 0);
  assert.equal(t.$$("#results [data-key=report]").length, cardsOf(t).length, "Report a problem is on topic cards too");
  t.w.close();
});

test("thumbs: a vote disables both buttons, marks the choice, posts once with the first passage id, and survives Show more", { skip }, async () => {
  const h = await boot();
  await h.search("forgiving enemies");
  const multi = 2, card = cardsOf(h)[multi];
  const id = firstIdOf(SPREAD[multi]);
  const yes = btn(card, "Helpful"), no = btn(card, "Not helpful");
  click(h, no);
  assert.equal(yes.disabled, true); assert.equal(no.disabled, true);
  assert.equal(no.getAttribute("aria-pressed"), "true");
  assert.equal(yes.getAttribute("aria-pressed"), "false");
  const status = card.querySelector(".helpful [role=status]");
  assert.equal(status.textContent, "Thanks");
  click(h, yes); click(h, no);
  assert.deepEqual(h.log.feedback, [["forgiving enemies", id, "down"]]);
  click(h, h.$("[data-key=showmore]")); await settle(h.w);
  assert.equal(cardsOf(h).length, 20);
  assert.equal(h.log.feedback.length, 1);
  assert.equal(cardsOf(h)[1].querySelector(".helpful [role=status]").textContent, "", "other cards are not voted");
  h.w.close();
});

test("thumbs: a vote is remembered when the same results are drawn again", { skip }, async () => {
  const h = await boot();
  await h.search("forgiving enemies");
  click(h, btn(cardsOf(h)[0], "Helpful"));
  await h.search("forgiving enemies  ");  // same trimmed query, drawn again
  const again = cardsOf(h)[0];
  assert.equal(btn(again, "Helpful").disabled, true);
  assert.equal(btn(again, "Helpful").getAttribute("aria-pressed"), "true");
  assert.equal(again.querySelector(".helpful [role=status]").textContent, "Thanks");
  h.w.close();
});

test("report: the form opens and closes, needs a reason, posts, and shows Thanks, sent.", { skip }, async () => {
  const h = await boot();
  await h.search("forgiving enemies");
  const card = cardsOf(h)[0], id = firstIdOf(SPREAD[0]);
  const open = card.querySelector("[data-key=report]");
  const form = card.querySelector(".report-form");
  assert.equal(open.textContent, "Report a problem");
  assert.equal(form.hidden, true);
  assert.equal(open.getAttribute("aria-expanded"), "false");
  click(h, open);
  assert.equal(form.hidden, false);
  assert.equal(open.getAttribute("aria-expanded"), "true");
  assert.equal(form.querySelector("legend").textContent, "What’s wrong?");
  assert.deepEqual(Array.from(form.querySelectorAll("input[type=radio]")).map((r) => r.value), ["garbled", "citation", "off-topic", "other"]);
  assert.equal(form.querySelector("textarea").maxLength, 300);
  assert.match(form.textContent, /Details \(optional, no names or contact details\)/);
  form.dispatchEvent(new h.w.Event("submit", { cancelable: true, bubbles: true }));
  await settle(h.w);
  assert.equal(form.querySelector(".report-error").textContent, "Choose what’s wrong");
  assert.equal(h.log.reports.length, 0);
  form.querySelector("input[value=citation]").checked = true;
  form.querySelector("textarea").value = "wrong book";
  form.dispatchEvent(new h.w.Event("submit", { cancelable: true, bubbles: true }));
  await settle(h.w);
  assert.deepEqual(h.log.reports, [[id, "citation", "wrong book", "forgiving enemies", ""]]);
  const done = card.querySelector("[role=status].request-status");
  assert.equal(done.textContent, "Thanks, sent.");
  assert.equal(card.querySelector(".report-form"), null);
  h.w.close();
});

test("report: Cancel closes the form; a failed send keeps it with an error; topic view sends the topic and no query", { skip }, async () => {
  const h = await boot("https://site.test/?topic=prayer", { reportOk: false });
  const card = cardsOf(h)[0], form = card.querySelector(".report-form");
  click(h, card.querySelector("[data-key=report]"));
  click(h, btn(card, "Cancel"));
  assert.equal(form.hidden, true);
  assert.equal(card.querySelector("[data-key=report]").getAttribute("aria-expanded"), "false");
  click(h, card.querySelector("[data-key=report]"));
  form.querySelector("input[value=other]").checked = true;
  form.dispatchEvent(new h.w.Event("submit", { cancelable: true, bubbles: true }));
  await settle(h.w);
  assert.equal(form.querySelector(".report-error").textContent, "Couldn’t send. Try again.");
  assert.equal(form.hidden, false);
  assert.equal(h.log.reports.length, 1);
  assert.equal(h.log.reports[0][1], "other");
  assert.equal(h.log.reports[0][3], "");
  assert.equal(h.log.reports[0][4], "prayer");
  h.w.close();
});

const chunkOfCard = (card) => parseInt(card.querySelector("[data-key$=':more']").getAttribute("data-key"), 10);

test("a vote and a report carry the chunk, and a vote the match score the search returned", { skip }, async () => {
  const h = await boot();
  await h.search("forgiving enemies");
  const card = cardsOf(h)[3], n = SPREAD[3];
  assert.equal(chunkOfCard(card), n);
  click(h, btn(card, "Helpful"));
  assert.deepEqual(h.log.extra, [{ kind: "vote", chunk: "c" + n, score: Math.round(scoreOf(n) * 10000) / 10000 }]);
  const rep = cardsOf(h)[4];
  click(h, rep.querySelector("[data-key=report]"));
  const form = rep.querySelector(".report-form");
  form.querySelector("input[value=other]").checked = true;
  form.dispatchEvent(new h.w.Event("submit", { cancelable: true, bubbles: true }));
  await settle(h.w);
  assert.deepEqual(h.log.extra[1], { kind: "report", chunk: "c" + SPREAD[4] });
  h.w.close();
});

test("topic browse applies /api/rules: hides dropped, topic pins first, author filter respected; the page fetches rules once", { skip }, async () => {
  const topic = "prayer", nums = SITE.topic_passages[topic];
  const outside = [7, 8, 9].find((x) => !nums.includes(x));
  const rules = { hide: [nums[0]], topic_hide: { [topic]: [nums[1]] }, topic_pin: { [topic]: [nums[5], nums[0], outside] }, v: SITE.v };
  const h = await boot("https://site.test/?topic=" + topic, { rules });
  const got = cardsOf(h).map(chunkOfCard);
  assert.equal(h.log.rulesCalls, 1);
  assert.equal(got[0], nums[5], "a topic pin comes first");
  assert.equal(got[1], outside, "pins keep their order");
  assert.ok(!got.includes(nums[0]) && !got.includes(nums[1]), "hidden chunks are not drawn");
  assert.equal(got.length, 10);
  assert.equal(h.$("#results").textContent.includes("Helpful?"), false);
  h.w.close();
  const author = corpus.authors[authorOf(corpus.author_runs, nums[5])];
  const f = await boot("https://site.test/?topic=" + topic + "&author=" + encodeURIComponent(author), { rules });
  const gotA = cardsOf(f).map(chunkOfCard);
  assert.equal(gotA[0], nums[5]);
  assert.ok(!gotA.includes(outside) || authorOf(corpus.author_runs, outside) === authorOf(corpus.author_runs, nums[5]));
  f.w.close();
});

test("a failing /api/rules never blocks the page", { skip }, async () => {
  const h = await boot("https://site.test/?topic=prayer");
  assert.ok(cardsOf(h).length > 0);
  h.w.close();
});

test("a topic in the address counts once as a topic choice; a click on a topic button is counted once; an open carries the topic", { skip }, async () => {
  const h = await boot("https://site.test/?topic=prayer");
  assert.deepEqual(h.log.tracked, [["filter", "topic", "prayer"]], "one filter event for the shared link, no search");
  click(h, cardsOf(h)[0].querySelector("[data-key$=':more']"));
  assert.equal(h.log.opens.length, 1);
  assert.deepEqual(h.log.openTopics, ["prayer"], "the open says which topic it was read under");
  assert.equal(h.log.tracked.length, 1, "opening a card sends no extra filter event");
  h.w.close();
});

test("no topic in the address: nothing is tracked on load, and a click on a topic button sends one filter event; an unknown topic sends none", { skip }, async () => {
  const h = await boot();
  assert.deepEqual(h.log.tracked, []);
  click(h, h.$("#topic-list button[data-topic]"));
  await settle(h.w);
  assert.equal(h.log.tracked.filter((t) => t[0] === "filter").length, 1);
  h.w.close();
  const u = await boot("https://site.test/?topic=not-a-topic");
  assert.deepEqual(u.log.tracked, []);
  u.w.close();
  const s = await boot();
  await s.search("forgiving enemies");
  click(s, cardsOf(s)[2].querySelector("[data-key$=':more']"));
  assert.deepEqual(s.log.openTopics, [undefined], "an open under no topic carries none");
  s.w.close();
});

const submitForm = (h, form, text) => { form.querySelector("[data-request-text]").value = text; form.dispatchEvent(new h.w.Event("submit", { cancelable: true, bubbles: true })); };

test("request forms: home, results and zero-result forms are all wired, with unique ids and matching labels", { skip }, async () => {
  const h = await boot();
  const forms = h.$$("form[data-request-form]");
  assert.equal(forms.length, 3, "zero-result, home and results-end");
  const ids = forms.map((f) => f.querySelector("[data-request-text]").id);
  assert.equal(new Set(ids).size, 3);
  for (const f of forms) {
    const input = f.querySelector("[data-request-text]");
    assert.equal(f.querySelector("label").getAttribute("for"), input.id);
    assert.equal(input.getAttribute("maxlength"), "120");
    assert.equal(f.querySelector("[data-request-status]").getAttribute("role"), "status");
  }
  const block = h.$(".suggest-block[data-home]"), home = block.querySelector("details.suggest");
  assert.equal(block.querySelector(".suggest-lead").textContent, "Missing something?");
  assert.equal(home.querySelector(".s-closed").textContent, "Suggest a Father, text or topic");
  assert.equal(home.querySelector(".s-open").textContent, "Close");
  assert.equal(block.previousElementSibling.id, "source-note", "directly under the source note");
  home.open = true;
  home.dispatchEvent(new h.w.Event("toggle"));
  assert.equal(h.w.document.activeElement, home.querySelector("[data-request-text]"), "opening moves focus to the text box");
  submitForm(h, home.querySelector("form"), "Aphrahat on prayer");
  await settle(h.w);
  assert.deepEqual(h.log.requests, [["Aphrahat on prayer", "box"]]);
  assert.equal(home.querySelector("[data-request-status]").textContent, "Thanks, request noted.");
  assert.equal(home.querySelector("[data-request-text]").value, "");
  h.w.close();
});

test("request forms: one limit of 5 per page load across all forms, including the zero-result button", { skip }, async () => {
  const h = await boot();
  const forms = h.$$("form[data-request-form]");
  for (let i = 0; i < 5; i++) { submitForm(h, forms[i % 3], "topic " + i); }
  await settle(h.w);
  assert.equal(h.log.requests.length, 5);
  submitForm(h, forms[1], "one too many");
  await settle(h.w);
  assert.equal(h.log.requests.length, 5);
  assert.match(forms[1].querySelector("[data-request-status]").textContent, /enough requests/);
  h.log.empty = true;
  await h.search("zzz nothing");
  click(h, h.$("#results .state-box button.btn"));
  await settle(h.w);
  assert.equal(h.log.requests.length, 5, "the zero-result button shares the same count");
  h.w.close();
});

test("request forms: the results-end form shows only when there is at least one result", { skip }, async () => {
  const h = await boot();
  const box = h.$("#results-suggest");
  assert.equal(box.querySelector(".suggest-lead").textContent, "Didn\u2019t find what you were looking for?");
  assert.equal(box.hidden, true, "not on the home view");
  assert.equal(box.querySelector(".s-closed").textContent, "Can\u2019t find it? Suggest a source or topic");
  await h.search("forgiving enemies");
  assert.equal(box.hidden, false);
  h.log.empty = true;
  await h.search("zzz nothing");
  assert.equal(box.hidden, true, "hidden on zero results");
  assert.equal(h.$("#zero-extra").hidden, false, "the zero-result form still appears");
  h.w.close();
});
