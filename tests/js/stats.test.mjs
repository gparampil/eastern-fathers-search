// /admin/api/stats: the topic and all-activity fields, run for real on node:sqlite with the real migrations (Node 22.5+).
// Skipped where node:sqlite is missing. Generic content only.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { onRequest } from "../../functions/admin/api/stats.js";
import { resetCertCache } from "../../functions/_lib/access.js";

const DOMAIN = "team.cloudflareaccess.com", AUD = "aud-tag-1";
const b64 = (b) => Buffer.from(b).toString("base64url");
const kp = await crypto.subtle.generateKey({ name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }, true, ["sign", "verify"]);
const jwk = { ...(await crypto.subtle.exportKey("jwk", kp.publicKey)), kid: "k1" };
async function token() {
  const h = b64(JSON.stringify({ alg: "RS256", kid: "k1" })), p = b64(JSON.stringify({ aud: [AUD], iss: "https://" + DOMAIN, exp: Math.floor(Date.now() / 1000) + 300 }));
  const sig = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", kp.privateKey, new TextEncoder().encode(h + "." + p));
  return h + "." + p + "." + b64(Buffer.from(sig));
}
const realFetch = globalThis.fetch;
test.before(() => { globalThis.fetch = async () => new Response(JSON.stringify({ keys: [jwk] })); resetCertCache(); });
test.after(() => { globalThis.fetch = realFetch; });

let sqlite = null;
try { sqlite = await import("node:sqlite"); } catch (e) { sqlite = null; }
const skip = sqlite ? false : "node:sqlite is not available in this Node";

function makeDb() {
  const db = new sqlite.DatabaseSync(":memory:");
  for (const f of fs.readdirSync("migrations").sort()) { db.exec(fs.readFileSync("migrations/" + f, "utf8")); }
  const wrap = (sql, args) => ({ sql, bind: (...a) => wrap(sql, a), all: async () => ({ results: db.prepare(sql).all(...args).map((o) => ({ ...o })) }) });
  return { raw: db, prepare: (sql) => wrap(sql, []), batch: async (stmts) => Promise.all(stmts.map((s) => s.all())) };
}

const hour = (daysAgo) => new Date(Date.now() - daysAgo * 86400000).toISOString().slice(0, 13) + ":00Z";
const ev = (db, ts, kind, o = {}) => db.raw.prepare("INSERT INTO events (ts, kind, q, results, zero, passage_id, filter_type, filter_value, page, country, region, city) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)")
  .run(ts, kind, o.q ?? null, o.results ?? null, o.zero ?? null, o.passage_id ?? null, o.ft ?? null, o.fv ?? null, o.page ?? null, o.country ?? null, o.region ?? null, o.city ?? null);

test("stats: topic_activity, daily_activity, all-activity geography and the new totals", { skip }, async () => {
  const db = makeDb();
  const t = hour(1);
  ev(db, t, "search", { q: "fasting", results: 3, zero: 0, page: "/", country: "IN", city: "Town A" });
  ev(db, t, "filter", { ft: "topic", fv: "fasting", page: "/", country: "IN", city: "Town A" });          // chosen
  ev(db, t, "filter", { ft: "topic", fv: "fasting", page: null, country: "IN", city: "Town A" });         // chosen (no page)
  ev(db, t, "filter", { ft: "topic", fv: "fasting", page: "/topics/fasting", country: "US", city: "Town B" }); // page visit
  ev(db, t, "filter", { ft: "topic", fv: "prayer", page: "/topics/prayer", country: "US", city: "Town B" });
  ev(db, t, "filter", { ft: "author", fv: "basil", page: "/", country: "US", city: "Town B" });           // not a topic
  ev(db, t, "open", { passage_id: "p1", ft: "topic", fv: "fasting", page: "/topics/fasting", country: "US", city: "Town B" });
  ev(db, t, "open", { passage_id: "p2", page: "/", country: "US", city: "Town B" });                       // no topic context
  ev(db, hour(45), "filter", { ft: "topic", fv: "old-topic", page: "/topics/old-topic" });                 // outside 30 days
  ev(db, hour(45), "open", { passage_id: "p3", ft: "topic", fv: "old-topic" });
  const env = { ACCESS_TEAM_DOMAIN: DOMAIN, ACCESS_AUD: AUD, DB: db };
  const res = await onRequest({ request: new Request("https://site.test/admin/api/stats", { headers: { "Cf-Access-Jwt-Assertion": await token() } }), env });
  assert.equal(res.status, 200);
  const d = await res.json();
  assert.deepEqual(d.topic_activity, [
    { topic: "fasting", chosen: 2, page_visits: 1, opened: 1 },
    { topic: "prayer", chosen: 0, page_visits: 1, opened: 0 }
  ]);
  assert.equal(d.daily_activity.length, 1);
  assert.deepEqual(d.daily_activity[0], { day: t.slice(0, 10), searches: 1, topic_views: 4, opens: 2 });
  const total = 8;
  assert.equal(d.activity_by_country.reduce((a, r) => a + r.n, 0), total);
  assert.deepEqual(d.activity_by_country[0], { country: "US", n: 5 });
  assert.equal(d.activity_by_place.reduce((a, r) => a + r.n, 0), total);
  assert.deepEqual(d.activity_by_place.find((r) => r.city === "Town A"), { country: "IN", region: "", city: "Town A", n: 3 });
  assert.equal(d.totals.topic_views_30d, 4);
  assert.equal(d.totals.opens_30d, 2);
  assert.equal(d.totals.events, 10, "existing totals kept");
  assert.deepEqual(d.searches_by_country, [{ country: "IN", n: 1 }], "existing search-only fields kept");
  assert.ok(Array.isArray(d.searches_by_place) && Array.isArray(d.daily_searches) && Array.isArray(d.top_opened) && Array.isArray(d.filter_use));
});

test("stats: an empty database gives empty lists and zero totals", { skip }, async () => {
  const env = { ACCESS_TEAM_DOMAIN: DOMAIN, ACCESS_AUD: AUD, DB: makeDb() };
  const res = await onRequest({ request: new Request("https://site.test/admin/api/stats", { headers: { "Cf-Access-Jwt-Assertion": await token() } }), env });
  const d = await res.json();
  assert.deepEqual([d.topic_activity, d.daily_activity, d.activity_by_country, d.activity_by_place], [[], [], [], []]);
  assert.equal(d.totals.topic_views_30d, 0);
  assert.equal(d.totals.opens_30d, 0);
});
