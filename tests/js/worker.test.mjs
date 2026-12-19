import test from "node:test";
import assert from "node:assert/strict";
import { route } from "../../src/lib.js";

const assetCalls = [];
function makeEnv(extra = {}) {
  const inserts = [];
  return {
    inserts,
    ASSETS: { fetch: async (req) => { assetCalls.push(new URL(req.url).pathname); return new Response("<html>asset</html>", { headers: { "content-type": "text/html" } }); } },
    DB: { prepare: (sql) => ({ bind: (...args) => ({ run: async () => { inserts.push({ sql, args }); return { meta: { changes: 1 } }; } }) }) },
    ACCESS_TEAM_DOMAIN: "", ACCESS_AUD: "",
    ...extra
  };
}
const post = (path, body, ip) => new Request("https://site.test" + path, { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json", "cf-connecting-ip": ip || "1.1.1.1" } });
const call = (req, env = makeEnv()) => route(req, env, { waitUntil() {} });
const hasSecHeaders = (res) => { assert.equal(res.headers.get("x-content-type-options"), "nosniff"); assert.equal(res.headers.get("referrer-policy"), "strict-origin-when-cross-origin"); };

test("POST /api/event valid returns 204 and inserts a row", async () => {
  const env = makeEnv();
  const res = await call(post("/api/event", { kind: "search", q: "fasting", results: 3, page: "/" }, "2.2.2.2"), env);
  assert.equal(res.status, 204);
  assert.equal(env.inserts.length, 1);
  hasSecHeaders(res);
});

test("GET /api/event and /api/request return 405 with security headers", async () => {
  for (const p of ["/api/event", "/api/request"]) {
    const res = await call(new Request("https://site.test" + p));
    assert.equal(res.status, 405);
    assert.equal(res.headers.get("allow"), "POST");
    hasSecHeaders(res);
  }
});

test("POST /api/request returns 201 and stores status new", async () => {
  const env = makeEnv();
  const res = await call(post("/api/request", { text: "a topic on icons", source: "box" }, "3.3.3.3"), env);
  assert.equal(res.status, 201);
  assert.equal(env.inserts[0].args[3], "new");
  hasSecHeaders(res);
});

test("/api/request rate limit answers 429 on the sixth rapid request", async () => {
  const env = makeEnv();
  const codes = [];
  for (let i = 0; i < 7; i++) { codes.push((await call(post("/api/request", { text: "topic " + i, source: "box" }, "4.4.4.4"), env)).status); }
  assert.equal(codes[0], 201);
  assert.ok(codes.includes(429), codes.join());
});

// --- feedback and report endpoints ---
test("POST /api/feedback: 204 and a row without geography; cf is ignored", async () => {
  const env = makeEnv();
  const req = post("/api/feedback", { q: "Forgiving Enemies", passage_id: "p-1", vote: "down", country: "XX" }, "30.0.0.1");
  Object.defineProperty(req, "cf", { value: { country: "IN", city: "Kochi" } });
  const res = await call(req, env);
  assert.equal(res.status, 204);
  hasSecHeaders(res);
  assert.equal(env.inserts.length, 1);
  assert.match(env.inserts[0].sql, /^INSERT INTO feedback \(ts, q, passage_id, vote, chunk, score\) VALUES/);
  assert.deepEqual(env.inserts[0].args.slice(1), ["forgiving enemies", "p-1", -1, null, null]);
  assert.ok(!/country|region|city/.test(env.inserts[0].sql));
  assert.ok(!env.inserts[0].args.some((a) => ["IN", "Kochi", "XX"].includes(a)));
});

test("POST /api/report: 201 and a row with status new", async () => {
  const env = makeEnv();
  const res = await call(post("/api/report", { passage_id: "p-1", reason: "citation", note: "mail me@example.org", q: "Fasting", topic: "prayer" }, "31.0.0.1"), env);
  assert.equal(res.status, 201);
  assert.deepEqual(await res.json(), { ok: true });
  assert.match(env.inserts[0].sql, /^INSERT INTO reports \(ts, passage_id, reason, note, q, topic, chunk, status\) VALUES/);
  assert.deepEqual(env.inserts[0].args.slice(1), ["p-1", "citation", "[redacted]", "fasting", "prayer", null, "new"]);
  assert.ok(!/country|region|city/.test(env.inserts[0].sql));
});

test("feedback and report: 405 on GET, 415 on a wrong type, 400 on bad input, nothing inserted", async () => {
  let n = 0;
  for (const p of ["/api/feedback", "/api/report"]) {
    const g = await call(new Request("https://site.test" + p));
    assert.equal(g.status, 405); assert.equal(g.headers.get("allow"), "POST");
    const env = makeEnv();
    const t = await call(new Request("https://site.test" + p, { method: "POST", body: "{}", headers: { "content-type": "text/plain", "cf-connecting-ip": "32.0.0." + (n++) } }), env);
    assert.equal(t.status, 415);
    const bad = await call(post(p, { q: "a", passage_id: "a b", vote: "up", reason: "garbled" }, "32.0.0." + (n++)), env);
    assert.equal(bad.status, 400);
    const junk = await call(new Request("https://site.test" + p, { method: "POST", body: "{nope", headers: { "content-type": "application/json", "cf-connecting-ip": "32.0.0." + (n++) } }), env);
    assert.equal(junk.status, 400);
    assert.equal(env.inserts.length, 0);
  }
  const big = await call(post("/api/feedback", { q: "a".repeat(5000), passage_id: "a", vote: "up" }, "32.0.1.1"));
  assert.equal(big.status, 204, "too large is ignored on purpose, like events");
  const bigReport = await call(post("/api/report", { passage_id: "a", reason: "other", note: "a".repeat(5000) }, "32.0.1.2"));
  assert.equal(bigReport.status, 413);
});

test("feedback and report: 503 without a database", async () => {
  assert.equal((await call(post("/api/feedback", { q: "a", passage_id: "a", vote: "up" }, "33.0.0.1"), makeEnv({ DB: undefined }))).status, 503);
  assert.equal((await call(post("/api/report", { passage_id: "a", reason: "other" }, "33.0.0.2"), makeEnv({ DB: undefined }))).status, 503);
});

test("/api/report limit answers 429 after five rapid reports; /api/feedback after 30", async () => {
  const env = makeEnv();
  const codes = [];
  for (let i = 0; i < 7; i++) { codes.push((await call(post("/api/report", { passage_id: "p" + i, reason: "other" }, "34.0.0.1"), env)).status); }
  assert.equal(codes[0], 201);
  assert.ok(codes.includes(429), codes.join());
  const f = [];
  for (let i = 0; i < 32; i++) { f.push((await call(post("/api/feedback", { q: "a" + i, passage_id: "p", vote: "up" }, "34.0.0.2"), env)).status); }
  assert.equal(f[0], 204); assert.equal(f[29], 204);
  assert.equal(f[31], 429);
});

test("unknown /api path is a 404 JSON answer", async () => {
  const res = await call(new Request("https://site.test/api/nope"));
  assert.equal(res.status, 404);
  assert.match(res.headers.get("content-type"), /json/);
  hasSecHeaders(res);
});

test("admin paths answer 503 when Access is not configured and never reach the assets", async () => {
  assetCalls.length = 0;
  for (const p of ["/admin", "/admin/", "/admin/index.html", "/admin/admin.js", "/admin/api/stats", "/admin/api/request-status", "/admin/api/feedback", "/admin/api/report-status", "/admin//admin.js", "/admin/nope"]) {
    const res = await call(new Request("https://site.test" + p));
    assert.equal(res.status, 503, p);
    assert.equal(res.headers.get("cache-control"), "no-store");
    assert.equal(res.headers.get("x-robots-tag"), "noindex, nofollow");
    hasSecHeaders(res);
  }
  assert.deepEqual(assetCalls, []);
});

test("admin with Access configured but no token is refused, assets untouched", async () => {
  assetCalls.length = 0;
  const env = makeEnv({ ACCESS_TEAM_DOMAIN: "team.cloudflareaccess.com", ACCESS_AUD: "aud" });
  const res = await call(new Request("https://site.test/admin/admin.js"), env);
  assert.ok(res.status === 401 || res.status === 403, String(res.status));
  assert.deepEqual(assetCalls, []);
});

test("everything else is served from the static assets", async () => {
  assetCalls.length = 0;
  for (const p of ["/", "/topics/fasting.html", "/data/index.json", "/robots.txt"]) {
    const res = await call(new Request("https://site.test" + p));
    assert.equal(res.status, 200);
    assert.equal(await res.text(), "<html>asset</html>");
  }
  assert.deepEqual(assetCalls, ["/", "/topics/fasting.html", "/data/index.json", "/robots.txt"]);
});

const withCf = (req, cf) => { Object.defineProperty(req, "cf", { value: cf }); return req; };

test("geo: event and request rows take country, region, city from request.cf only", async () => {
  const env = makeEnv();
  const cf = { country: "IN", region: "Kerala", city: " Kochi ", postalCode: "682001", latitude: "9.9", timezone: "Asia/Kolkata", asn: 55836 };
  await call(withCf(post("/api/event", { kind: "search", q: "fasting", results: 3, country: "XX", region: "Evil", city: "Faketown" }, "7.7.7.7"), cf), env);
  await call(withCf(post("/api/request", { text: "icons", source: "box", country: "XX", city: "Faketown" }, "8.8.8.8"), cf), env);
  const [ev, rq] = env.inserts;
  assert.deepEqual(ev.args.slice(-3), ["IN", "Kerala", "Kochi"]);
  assert.deepEqual(rq.args.slice(-3), ["IN", "Kerala", "Kochi"]);
  assert.match(ev.sql, /country, region, city\)/);
  for (const i of [ev, rq]) { assert.ok(!i.args.some((a) => ["682001", "9.9", "Asia/Kolkata", 55836, "XX", "Faketown"].includes(a))); }
});

test("geo: nulls when request.cf is absent or empty, values capped at 64 characters", async () => {
  const env = makeEnv();
  await call(post("/api/event", { kind: "search", q: "fasting", results: 3, country: "XX" }, "9.9.9.9"), env);
  await call(withCf(post("/api/event", { kind: "search", q: "fasting", results: 3 }, "9.9.9.8"), { country: "", region: 5, city: "x".repeat(200) }), env);
  assert.deepEqual(env.inserts[0].args.slice(-3), [null, null, null]);
  assert.deepEqual(env.inserts[1].args.slice(-3).slice(0, 2), [null, null]);
  assert.equal(env.inserts[1].args.at(-1).length, 64);
});

// --- content-type, security headers, retention ---
import worker from "../../src/worker.js";
import { cleanup, retentionCutoff, API_CSP } from "../../src/lib.js";
import * as workerModule from "../../src/worker.js";

test("src/worker.js exports only the default handler (the runtime rejects other named exports)", async () => {
  assert.deepEqual(Object.keys(workerModule), ["default"]);
  assert.equal(typeof worker.fetch, "function");
});

const postType = (path, ct, ip) => new Request("https://site.test" + path, { method: "POST", body: JSON.stringify({ kind: "search", q: "x", results: 1, text: "t", source: "box", passage_id: "p", vote: "up", reason: "other" }), headers: { ...(ct ? { "content-type": ct } : {}), "cf-connecting-ip": ip } });

test("POST endpoints answer 415 unless content-type is application/json", async () => {
  let n = 0;
  for (const p of ["/api/event", "/api/request", "/api/feedback", "/api/report"]) {
    for (const ct of [null, "text/plain", "application/x-www-form-urlencoded", "application/jsonx", "multipart/form-data"]) {
      const env = makeEnv();
      const res = await call(postType(p, ct, "20.0.0." + (n++)), env);
      assert.equal(res.status, 415, p + " " + ct);
      assert.equal(env.inserts.length, 0);
    }
    for (const ct of ["application/json", "Application/JSON", "application/json; charset=utf-8"]) {
      const res = await call(postType(p, ct, "21.0.0." + (n++)), makeEnv());
      assert.ok(res.status === 204 || res.status === 201, p + " " + ct + " " + res.status);
    }
  }
});

test("Worker responses carry the full security header set", async () => {
  const expected = {
    "x-content-type-options": "nosniff",
    "referrer-policy": "strict-origin-when-cross-origin",
    "x-frame-options": "DENY",
    "strict-transport-security": "max-age=31536000; includeSubDomains",
    "permissions-policy": "geolocation=(), camera=(), microphone=(), payment=(), usb=(), interest-cohort=()",
    "cross-origin-opener-policy": "same-origin"
  };
  const responses = [await call(new Request("https://site.test/api/nope")), await call(new Request("https://site.test/admin/api/stats"))];
  for (const res of responses) {
    for (const [k, v] of Object.entries(expected)) { assert.equal(res.headers.get(k), v, k); }
    assert.equal(res.headers.get("content-security-policy"), API_CSP);
  }
});

test("retentionCutoff is 365 days back, cut to the hour, comparable with stored ts", () => {
  const c = retentionCutoff(new Date("2026-12-12T03:17:45Z"));
  assert.equal(c, "2025-12-12T03:00Z");
  assert.equal(c.length, "2026-12-11T09:00Z".length);
  assert.ok("2025-12-12T02:00Z" < c && "2025-12-12T03:00Z" >= c && "2026-01-01T00:00Z" > c);
});

function fakeDb(changes = 3) {
  const calls = [];
  return { calls, prepare: (sql) => ({ bind: (...args) => ({ run: async () => { calls.push({ sql, args }); return { meta: { changes } }; } }) }) };
}

test("cleanup deletes old events and votes, and finished requests and reports only", async () => {
  const DB = fakeDb();
  const r = await cleanup({ DB }, new Date("2026-12-12T03:17:00Z"));
  assert.equal(DB.calls.length, 4);
  assert.match(DB.calls[2].sql, /^DELETE FROM feedback WHERE ts < \?$/);
  assert.match(DB.calls[3].sql, /^DELETE FROM reports WHERE status IN \('done', 'declined'\) AND ts < \?$/);
  assert.ok(!/new/.test(DB.calls[3].sql));
  assert.match(DB.calls[0].sql, /^DELETE FROM events WHERE ts < \?$/);
  assert.match(DB.calls[1].sql, /^DELETE FROM requests WHERE status IN \('done', 'declined'\) AND ts < \?$/);
  assert.ok(!/new|planned/.test(DB.calls[1].sql));
  assert.deepEqual(DB.calls.map((c) => c.args), [["2025-12-12T03:00Z"], ["2025-12-12T03:00Z"], ["2025-12-12T03:00Z"], ["2025-12-12T03:00Z"]]);
  assert.deepEqual(r, { cutoff: "2025-12-12T03:00Z", events: 3, requests: 3, feedback: 3, reports: 3 });
});

test("scheduled handler runs the cleanup via waitUntil; no DB is a quiet skip", async () => {
  const DB = fakeDb(0);
  const waits = [];
  await worker.scheduled({}, { DB }, { waitUntil: (p) => waits.push(p) });
  assert.equal(waits.length, 1);
  assert.equal(DB.calls.length, 4);
  assert.deepEqual(await cleanup({}), { skipped: true });
});
