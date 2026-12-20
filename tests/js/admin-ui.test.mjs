// Runs the real site/admin/admin.js against the real admin page in jsdom, with fetch mocked. No network.
// Needs jsdom (npm install --no-save jsdom); skipped without it, like dom-render.test.mjs.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
let JSDOM = null;
try { ({ JSDOM } = await import("jsdom")); } catch (e) { /* skipped */ }
const skip = JSDOM ? false : "jsdom is not installed";
const HTML = fs.readFileSync(path.join(ROOT, "site/admin/index.html"), "utf8").replace(/<script[^>]*><\/script>/g, "");
const JS = fs.readFileSync(path.join(ROOT, "site/admin/admin.js"), "utf8");

const DIGEST = {
  generated: "2026-12-19T10:00:00.000Z", v: "v1",
  down_voted: [{ q: "humility", passage_id: "pA", chunk: "c1", down_days: 2, up_days: 0, down: 3, up: 0 }],
  up_voted: [{ q: "prayer", passage_id: "pB", chunk: "c2", down_days: 0, up_days: 2, down: 0, up: 2 }],
  weak_searches: [{ q: "forgiving enemies", n: 4, zero: 3, avg_results: 1 }],
  reports_by_reason: [{ reason: "garbled", n: 1 }],
  new_reports: [{ id: 5, ts: "t", passage_id: "pC", chunk: "c3", reason: "garbled", note: "<b>x</b>", q: "q", topic: null }],
  floor_check: { bands: [{ from: 0.8, to: 0.82, up: 1, down: 2 }, { from: 0.82, to: 0.84, up: 0, down: 0 }, { from: 0.84, to: 0.86, up: 0, down: 0 }, { from: 0.86, to: 1, up: 0, down: 0 }], suggestion: "Not enough votes yet near the cut-off (3 of 10)" },
  frequent_searches: [{ q: "frequent", days: 3, n: 4 }],
  rules: [{ id: 9, ts: "2026-12-18T09:00Z", kind: "hide", scope: "everywhere", chunk: "c1", active: 1, stale: true, v: "old", q: null, topic: null, note: null },
    { id: 8, ts: "2026-12-18T09:00Z", kind: "synonym", scope: "everywhere", term: "humility", expansion: "lowliness", active: 0, stale: false, v: "v1" }]
};
const STATS = { generated: "2026-12-19T10:00:00.000Z", totals: { events: 5, requests: 1, new_requests: 1 }, daily_searches: [], requests: [], top_searches: { d7: [], d30: [] }, top_zero_searches: { d7: [], d30: [] }, top_opened: [], filter_use: [], searches_by_country: [], searches_by_place: [] };
const SITE = { shard: 16, v: "v1", authors: ["Author A"], topics: [{ id: "prayer", name: "Prayer" }] };
const STATS2 = { ...STATS, totals: { events: 9, requests: 1, new_requests: 1, topic_views_30d: 7, opens_30d: 4, views_30d: 21 },
  topic_activity: [{ topic: "prayer", chosen: 3, page_visits: 2, opened: 1 }, { topic: "gone-topic", chosen: 0, page_visits: 1, opened: 0 }, { topic: "<b>x</b>", chosen: 1, page_visits: 0, opened: 0 }],
  top_opened: [{ passage_id: "pZ", n: 1 }],
  daily_activity: [{ day: "2026-12-18", searches: 2, topic_views: 5, opens: 3, views: 9 }],
  top_pages: [{ page: "/", views: 12 }, { page: "/topics/<b>x</b>", views: 9 }],
  activity_by_country: [{ country: "IN", views: 4, actions: 2, n: 6 }], activity_by_place: [{ country: "IN", region: "Region A", city: "Town A", views: 4, actions: 2, n: 6 }] };
const SHARD = { v: "v1", k: 0, chunks: Array.from({ length: 16 }, (_, i) => ({ id: "x" + i, author: 0, text: ["Passage text " + i + " " + "word ".repeat(80)] })) };

async function boot(stats = STATS) {
  const posts = [], gets = [];
  const dom = new JSDOM(HTML, { url: "https://site.test/admin/", runScripts: "outside-only", pretendToBeVisual: true });
  const w = dom.window;
  w.fetch = async (u, init) => {
    const url = String(u);
    if (init && init.method === "POST") { posts.push({ url, body: JSON.parse(init.body) }); return new Response(JSON.stringify({ ok: true }), { status: 201 }); }
    gets.push(url);
    const json = (o) => new Response(JSON.stringify(o), { status: 200 });
    if (url.endsWith("api/digest")) { return json(DIGEST); }
    if (url.endsWith("api/stats")) { return json(stats); }
    if (url.endsWith("api/feedback")) { return json({ votes: [], reports: [{ id: 5, ts: "t", passage_id: "pC", chunk: "c3", reason: "garbled", note: null, q: null, topic: null, status: "new" }] }); }
    if (url.endsWith("data/site.json")) { return json(SITE); }
    if (/data\/p\/0\.json\?v=v1$/.test(url)) { return json(SHARD); }
    return new Response("nope", { status: 404 });
  };
  w.eval(JS);
  await new Promise((r) => w.setTimeout(r, 80));
  return { w, posts, gets, $: (s) => w.document.querySelector(s), $$: (s) => Array.from(w.document.querySelectorAll(s)) };
}
const btn = (h, text) => h.$$("button").filter((b) => b.textContent === text);

test("admin page: Suggestions render with previews, the dashboard still renders, data goes in as text", { skip }, async () => {
  const h = await boot();
  const body = h.$("#suggest-body");
  assert.match(h.$("#suggest-status").textContent, /^Generated /);
  assert.match(body.textContent, /Passages voted not helpful/);
  assert.match(body.textContent, /Author A: Passage text 1 word word/);
  assert.ok(body.textContent.includes("\u2026"), "a long preview is cut");
  assert.match(body.textContent, /Not enough votes yet near the cut-off \(3 of 10\)/);
  assert.match(body.textContent, /made for an older build: check/);
  assert.equal(body.querySelector("b"), null, "report text is not parsed as HTML");
  assert.match(h.$("#admin-root").textContent, /Searches, last 7 days/, "the existing dashboard still renders");
  assert.ok(h.$("#admin-root").textContent.includes("Problem reports"));
  assert.match(h.$("#suggest-root").textContent, /Changes reach the live search within about a minute\. New topics need a rebuild\./);
  h.w.close();
});

test("admin page: buttons send the expected bodies and reload the digest; the synonym form", { skip }, async () => {
  const h = await boot();
  const click = (b) => b.dispatchEvent(new h.w.Event("click", { bubbles: true }));
  click(btn(h, "Hide for this search")[0]);
  click(btn(h, "Pin for this search")[0]);
  click(btn(h, "Suggest as topic")[0]);
  click(btn(h, "Undo")[0]);
  click(btn(h, "Restore")[0]);
  await new Promise((r) => h.w.setTimeout(r, 60));
  assert.deepEqual(h.posts.map((p) => p.body), [
    { action: "create", kind: "hide", scope: "search", q: "humility", chunk: "c1", passage_id: "pA" },
    { action: "create", kind: "pin", scope: "search", q: "prayer", chunk: "c2", passage_id: "pB" },
    { action: "topic-request", q: "frequent" },
    { action: "deactivate", id: 9 },
    { action: "activate", id: 8 }
  ]);
  assert.ok(h.posts.every((p) => p.url === "api/rules"));
  assert.ok(h.gets.filter((u) => u.endsWith("api/digest")).length > 1, "the digest is reloaded after an action");
  click(btn(h, "Add synonym")[0]);
  const form = h.$$("form").find((f) => /Save synonym/.test(f.textContent));
  const [term, exp] = form.querySelectorAll("input");
  assert.equal(term.value, "forgiving enemies", "the term is prefilled from the search");
  exp.value = "love your enemies";
  form.dispatchEvent(new h.w.Event("submit", { cancelable: true, bubbles: true }));
  await new Promise((r) => h.w.setTimeout(r, 40));
  assert.deepEqual(h.posts.at(-1).body, { action: "create", kind: "synonym", scope: "everywhere", term: "forgiving enemies", expansion: "love your enemies" });
  h.w.close();
});

test("admin page: a refused action shows the server's reason next to the button", { skip }, async () => {
  const h = await boot();
  const real = h.w.fetch;
  h.w.fetch = async (u, init) => (init && init.method === "POST" ? new Response(JSON.stringify({ ok: false, error: "that rule already exists" }), { status: 409 }) : real(u, init));
  btn(h, "Hide everywhere")[0].dispatchEvent(new h.w.Event("click", { bubbles: true }));
  await new Promise((r) => h.w.setTimeout(r, 40));
  assert.ok(h.$("#suggest-body").textContent.includes("that rule already exists"));
  h.w.close();
});

test("admin page: topic tiles and table, activity per day and all-activity geography; ids fall back; text only", { skip }, async () => {
  const h = await boot(STATS2);
  const root = h.$("#admin-root");
  const tiles = h.$$(".tile").map((t) => t.textContent);
  assert.ok(tiles.includes("7Topic views, last 30 days"), tiles.join("|"));
  assert.ok(tiles.includes("4Passages opened, last 30 days"), tiles.join("|"));
  const tableOf = (title) => h.$$("caption").find((c) => c.textContent === title).parentNode;
  const topic = tableOf("Topic activity, 30 days");
  assert.deepEqual(Array.from(topic.querySelectorAll("th")).map((c) => c.textContent), ["Topic", "Chosen on search page", "Topic page visits", "Passages opened"]);
  const rows = Array.from(topic.querySelectorAll("tbody tr")).map((r) => Array.from(r.children).map((c) => c.textContent));
  assert.deepEqual(rows, [["Prayer", "3", "2", "1"], ["gone-topic", "0", "1", "0"], ["<b>x</b>", "1", "0", "0"]]);
  assert.equal(topic.querySelector("b"), null, "no HTML from data");
  const day = tableOf("Activity per day, 30 days");
  assert.deepEqual(Array.from(day.querySelectorAll("th")).map((c) => c.textContent), ["Day", "Views", "Searches", "Topic views", "Opens"]);
  assert.deepEqual(Array.from(day.querySelectorAll("tbody td")).map((c) => c.textContent), ["2026-12-18", "9", "2", "5", "3"]);
  assert.ok(tiles.includes("21Page views, 30 days"), tiles.join("|"));
  const pages = tableOf("Most viewed pages, 30 days");
  assert.deepEqual(Array.from(pages.querySelectorAll("th")).map((c) => c.textContent), ["Page", "Views"]);
  assert.deepEqual(Array.from(pages.querySelectorAll("tbody td")).map((c) => c.textContent), ["/", "12", "/topics/<b>x</b>", "9"]);
  assert.equal(pages.querySelector("b"), null, "no HTML from data");
  assert.deepEqual(Array.from(tableOf("Activity by country").querySelectorAll("th")).map((c) => c.textContent), ["Country", "Views", "Actions", "Events"]);
  assert.deepEqual(Array.from(tableOf("Activity by region and city").querySelectorAll("th")).map((c) => c.textContent), ["Country", "Region", "City", "Views", "Actions", "Events"]);
  const captions = h.$$("caption").map((c) => c.textContent);
  assert.ok(!captions.includes("Searches per day, 30 days") && !captions.includes("Searches by country, 30 days"));
  assert.ok(captions.indexOf("Topic activity, 30 days") < captions.indexOf("Passages opened, 30 days"), "the topic table sits with the search tables");
  assert.match(root.textContent, /Searches, last 7 days/);
  h.w.close();
});

test("admin page: an older stats answer without the new fields still renders", { skip }, async () => {
  const h = await boot();
  assert.match(h.$("#admin-root").textContent, /Topic activity, 30 days/);
  assert.match(h.$("#admin-root").textContent, /No topic activity yet\./);
  h.w.close();
});
