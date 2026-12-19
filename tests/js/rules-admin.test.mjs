// Validation of votes, reports and rules; the admin digest and rules endpoints (with and without Access); the floor
// suggestion; the router; retention. The digest SQL runs for real on node:sqlite when this Node has it (Node 22.5 or newer).
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { route, cleanup } from "../../src/lib.js";
import { resetCertCache } from "../../functions/_lib/access.js";
import { validateFeedback, validateReport, validateRule, validateRuleAction } from "../../functions/_lib/validate.js";
import { floorSuggestion } from "../../functions/admin/api/digest.js";
import corpus from "../../functions/_lib/corpus.json" with { type: "json" };

const NOW = new Date("2026-12-11T09:41:37.123Z");
const TOPIC = Object.keys(corpus.topic_passages)[0];

// ---- validation
test("feedback and report: chunk and score are optional, checked, and rounded", () => {
  const ok = validateFeedback({ q: "humility", passage_id: "p1", vote: "up", chunk: "c42", score: 0.83456789 }, NOW);
  assert.deepEqual(ok.row, { ts: "2026-12-11T09:00Z", q: "humility", passage_id: "p1", vote: 1, chunk: "c42", score: 0.8346 });
  assert.deepEqual(validateFeedback({ q: "humility", passage_id: "p1", vote: "down" }, NOW).row, { ts: "2026-12-11T09:00Z", q: "humility", passage_id: "p1", vote: -1, chunk: null, score: null });
  for (const chunk of ["42", "c", "c1234567", "C1", "c1;DROP", 5, {}]) { assert.deepEqual(validateFeedback({ q: "a", passage_id: "p", vote: "up", chunk }, NOW), { ok: false, error: "bad chunk" }, String(chunk)); }
  for (const score of [-0.1, 1.1, NaN, Infinity, "0.8", {}]) { assert.deepEqual(validateFeedback({ q: "a", passage_id: "p", vote: "up", score }, NOW), { ok: false, error: "bad score" }, String(score)); }
  assert.equal(validateFeedback({ q: "a", passage_id: "p", vote: "up", score: 0 }, NOW).row.score, 0);
  assert.equal(validateFeedback({ q: "a", passage_id: "p", vote: "up", score: 1 }, NOW).row.score, 1);
  assert.equal(validateReport({ passage_id: "p", reason: "garbled", chunk: "c9" }, NOW).row.chunk, "c9");
  assert.equal(validateReport({ passage_id: "p", reason: "garbled" }, NOW).row.chunk, null);
  assert.deepEqual(validateReport({ passage_id: "p", reason: "garbled", chunk: "nine" }, NOW), { ok: false, error: "bad chunk" });
});

test("rule validation: the valid combinations", () => {
  const v = (o) => validateRule(o, NOW);
  assert.deepEqual(v({ kind: "hide", scope: "everywhere", chunk: "c5", passage_id: "p-5" }).row,
    { ts: "2026-12-11T09:00Z", kind: "hide", scope: "everywhere", q: null, topic: null, chunk: "c5", passage_id: "p-5", term: null, expansion: null, v: corpus.v, note: null });
  assert.equal(v({ kind: "hide", scope: "search", q: "  Forgiving   Enemies ", chunk: "c5" }).row.q, "forgiving enemies");
  assert.equal(v({ kind: "hide", scope: "topic", topic: TOPIC, chunk: "c5" }).row.topic, TOPIC);
  assert.ok(v({ kind: "pin", scope: "search", q: "humility", chunk: "c5" }).ok);
  assert.ok(v({ kind: "pin", scope: "topic", topic: TOPIC, chunk: "c5" }).ok);
  const syn = v({ kind: "synonym", scope: "everywhere", term: "  Humil-ity  ", expansion: "lowliness  of mind", note: "  From a vote " });
  assert.equal(syn.row.term, "humil-ity");
  assert.equal(syn.row.expansion, "lowliness of mind");
  assert.equal(syn.row.note, "from a vote");
  assert.equal(syn.row.chunk, null);
  assert.ok(v({ kind: "synonym", scope: "everywhere", term: "o\u2019brien's", expansion: "xx" }).ok);
  assert.equal(v({ kind: "hide", scope: "everywhere", chunk: "c5", v: "from the client" }).row.v, corpus.v, "v never comes from the client");
});

test("rule validation: rejected combinations and values", () => {
  const bad = (o, error) => assert.deepEqual(validateRule(o, NOW), { ok: false, error }, JSON.stringify(o));
  bad(null, "body must be an object");
  bad({ kind: "ban", scope: "everywhere", chunk: "c1" }, "bad kind");
  bad({ kind: "hide", scope: "world", chunk: "c1" }, "bad scope");
  bad({ kind: "pin", scope: "everywhere", chunk: "c1" }, "bad scope");
  bad({ kind: "synonym", scope: "search", term: "ab", expansion: "cd" }, "bad scope");
  bad({ kind: "hide", scope: "everywhere" }, "bad chunk");
  bad({ kind: "hide", scope: "everywhere", chunk: "c1;x" }, "bad chunk");
  bad({ kind: "synonym", scope: "everywhere", term: "ab", expansion: "cd", chunk: "c1" }, "bad chunk");
  bad({ kind: "hide", scope: "search", chunk: "c1" }, "bad q");
  bad({ kind: "hide", scope: "search", chunk: "c1", q: "[redacted]" }, "bad q");
  bad({ kind: "hide", scope: "search", chunk: "c1", q: "me@example.org" }, "bad q");
  bad({ kind: "hide", scope: "search", chunk: "c1", q: "x".repeat(81) }, "bad q");
  bad({ kind: "hide", scope: "topic", chunk: "c1", topic: "not-a-topic" }, "bad topic");
  bad({ kind: "hide", scope: "topic", chunk: "c1" }, "bad topic");
  bad({ kind: "hide", scope: "topic", chunk: "c1", topic: "__proto__" }, "bad topic");
  bad({ kind: "hide", scope: "everywhere", chunk: "c1", passage_id: "a b" }, "bad passage_id");
  for (const term of ["a", "x".repeat(41), "has1digit", "a@b", "semi;colon", "", 5]) { bad({ kind: "synonym", scope: "everywhere", term, expansion: "okay" }, "bad term"); }
  for (const expansion of ["a", "x".repeat(81), "see www.example.com", "mail me@example.org", "call 123456789", "", 5]) { bad({ kind: "synonym", scope: "everywhere", term: "humility", expansion }, "bad expansion"); }
  bad({ kind: "hide", scope: "everywhere", chunk: "c1", note: 5 }, "bad note");
  assert.equal(validateRule({ kind: "hide", scope: "everywhere", chunk: "c1", note: "mail me@example.org" }, NOW).row.note, "[redacted]");
  assert.equal(validateRule({ kind: "hide", scope: "everywhere", chunk: "c1", note: "x".repeat(300) }, NOW).row.note.length, 120);
});

test("rule actions: create, deactivate, activate, topic-request", () => {
  assert.equal(validateRuleAction({ action: "create", kind: "hide", scope: "everywhere", chunk: "c1" }, NOW).action, "create");
  assert.deepEqual(validateRuleAction({ action: "deactivate", id: 3 }), { ok: true, action: "deactivate", id: 3 });
  assert.deepEqual(validateRuleAction({ action: "activate", id: 3 }), { ok: true, action: "activate", id: 3 });
  assert.deepEqual(validateRuleAction({ action: "topic-request", q: " Forgiving  Enemies " }, NOW).row, { ts: "2026-12-11T09:00Z", text: "forgiving enemies", source: "box", status: "new" });
  for (const o of [{ action: "delete", id: 1 }, { action: "deactivate", id: "1" }, { action: "activate", id: 0 }, { action: "topic-request", q: "[redacted]" }, { action: "topic-request", q: "a@b.org" }, { action: "topic-request" }, {}, null]) {
    assert.equal(validateRuleAction(o, NOW).ok, false, JSON.stringify(o));
  }
});

test("floorSuggestion: the three outcomes", () => {
  const band = (up, down) => [{ up, down }, { up: 0, down: 0 }, { up: 0, down: 0 }, { up: 0, down: 0 }];
  assert.equal(floorSuggestion(band(3, 6)), "Not enough votes yet near the cut-off (9 of 10)");
  assert.equal(floorSuggestion(band(0, 0)), "Not enough votes yet near the cut-off (0 of 10)");
  assert.equal(floorSuggestion(band(3, 7)), "Consider raising the cut-off to 0.82");
  assert.equal(floorSuggestion(band(2, 20)), "Consider raising the cut-off to 0.82");
  assert.equal(floorSuggestion(band(4, 6)), "No change suggested");
  assert.equal(floorSuggestion(band(30, 69)), "No change suggested", "a down share of 0.697 is under 0.7");
  assert.equal(floorSuggestion([]), "Not enough votes yet near the cut-off (0 of 10)");
});

test("router: the new public and admin endpoints exist; unknown ones still 404", async () => {
  const env = { ASSETS: { fetch: async () => new Response("a") } };
  assert.equal((await route(new Request("https://site.test/api/rules", { headers: { "cf-connecting-ip": "70.0.0.1" } }), env, { waitUntil() {} })).status, 200);
  assert.equal((await route(new Request("https://site.test/api/rules/x"), env, { waitUntil() {} })).status, 404);
  for (const p of ["/admin/api/digest", "/admin/api/rules"]) {
    const res = await route(new Request("https://site.test" + p, { method: p.endsWith("rules") ? "POST" : "GET" }), env, { waitUntil() {} });
    assert.ok([401, 403, 503].includes(res.status), p + " " + res.status);
  }
});

// ---- retention
test("cleanup never touches the rules table", async () => {
  const sqls = [];
  const env = { DB: { prepare: (sql) => { sqls.push(sql); return { bind: () => ({ run: async () => ({ meta: { changes: 0 } }) }) }; } } };
  await cleanup(env, NOW);
  assert.equal(sqls.length, 4);
  assert.ok(sqls.every((s) => !/rules/i.test(s)));
});

// ---- admin endpoints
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

/** A D1-shaped wrapper over an in-memory SQLite with the real migrations applied. */
function makeDb() {
  const db = new sqlite.DatabaseSync(":memory:");
  for (const f of fs.readdirSync("migrations").sort()) { db.exec(fs.readFileSync("migrations/" + f, "utf8")); }
  const wrap = (sql, args) => ({
    sql, bind: (...a) => wrap(sql, a),
    run: async () => { const r = db.prepare(sql).run(...args); return { meta: { changes: Number(r.changes), last_row_id: Number(r.lastInsertRowid) } }; },
    all: async () => ({ results: db.prepare(sql).all(...args).map((o) => ({ ...o })) }),
    first: async () => { const r = db.prepare(sql).get(...args); return r ? { ...r } : null; }
  });
  return { raw: db, prepare: (sql) => wrap(sql, []), batch: async (stmts) => Promise.all(stmts.map((s) => s.all())) };
}
const mkEnv = (DB) => ({ ACCESS_TEAM_DOMAIN: DOMAIN, ACCESS_AUD: AUD, DB, ASSETS: { fetch: async () => new Response("a") } });
const call = (req, env) => route(req, env, { waitUntil() {} });
const authed = async (path, init = {}) => new Request("https://site.test" + path, { ...init, headers: { "Cf-Access-Jwt-Assertion": await token(), ...(init.headers || {}) } });
const postRule = async (env, body, extra = {}) => call(await authed("/admin/api/rules", { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json", ...extra } }), env);

test("admin digest and rules are refused without an Access token and never touch the database", async () => {
  const env = { ...mkEnv({ prepare() { throw new Error("must not touch the database"); } }) };
  for (const [p, m] of [["/admin/api/digest", "GET"], ["/admin/api/rules", "POST"]]) {
    const res = await call(new Request("https://site.test" + p, { method: m, ...(m === "POST" ? { body: JSON.stringify({ action: "deactivate", id: 1 }), headers: { "content-type": "application/json" } } : {}) }), env);
    assert.ok(res.status === 401 || res.status === 403, p + " " + res.status);
  }
});

test("admin rules: method, origin, content-type and body checks", { skip }, async () => {
  const env = mkEnv(makeDb());
  assert.equal((await call(await authed("/admin/api/rules"), env)).status, 405);
  assert.equal((await call(await authed("/admin/api/digest", { method: "POST" }), env)).status, 405);
  assert.equal((await postRule(env, { action: "deactivate", id: 1 }, { "content-type": "text/plain" })).status, 415);
  assert.equal((await postRule(env, { action: "deactivate", id: 1 }, { origin: "https://evil.example" })).status, 403);
  assert.equal((await postRule(env, { action: "nope" })).status, 400);
  assert.equal((await postRule(env, { action: "create", kind: "hide", scope: "everywhere", chunk: "bad" })).status, 400);
  assert.equal((await postRule(env, { action: "deactivate", id: 99 })).status, 404);
  assert.equal(env.DB.raw.prepare("SELECT COUNT(*) AS n FROM rules").get().n, 0);
  const noDb = mkEnv(undefined);
  assert.equal((await postRule(noDb, { action: "deactivate", id: 1 })).status, 503);
});

test("admin rules: create, duplicate 409, undo, restore, topic request; the rule is kept, never deleted", { skip }, async () => {
  const env = mkEnv(makeDb());
  const hide = { action: "create", kind: "hide", scope: "search", q: "Forgiving Enemies", chunk: "c10", passage_id: "p10" };
  let res = await postRule(env, hide);
  assert.equal(res.status, 201);
  const id = (await res.json()).id;
  assert.ok(id > 0);
  const row = env.DB.raw.prepare("SELECT * FROM rules WHERE id = ?").get(id);
  assert.deepEqual({ ...row }, { id, ts: row.ts, kind: "hide", scope: "search", q: "forgiving enemies", topic: null, chunk: "c10", passage_id: "p10", term: null, expansion: null, v: corpus.v, note: null, active: 1 });
  assert.equal((await postRule(env, hide)).status, 409, "an identical active rule is a duplicate");
  assert.equal((await postRule(env, { ...hide, scope: "everywhere", q: undefined })).status, 201, "another scope is not a duplicate");
  assert.equal((await postRule(env, { action: "deactivate", id })).status, 200);
  assert.equal(env.DB.raw.prepare("SELECT active FROM rules WHERE id = ?").get(id).active, 0);
  assert.equal((await postRule(env, hide)).status, 201, "a rule that was undone can be made again");
  assert.equal((await postRule(env, { action: "activate", id })).status, 409, "restoring would duplicate the active one");
  const syn = { action: "create", kind: "synonym", scope: "everywhere", term: "Humility", expansion: "lowliness of mind" };
  assert.equal((await postRule(env, syn)).status, 201);
  assert.equal((await postRule(env, syn)).status, 409);
  assert.equal((await postRule(env, { action: "topic-request", q: "Forgiving  Enemies" })).status, 201);
  const req = env.DB.raw.prepare("SELECT text, source, status FROM requests").get();
  assert.deepEqual({ ...req }, { text: "forgiving enemies", source: "box", status: "new" });
  assert.equal(env.DB.raw.prepare("SELECT COUNT(*) AS n FROM rules").get().n, 4);
  await cleanup(env, new Date("2030-01-01T00:00:00Z"));
  assert.equal(env.DB.raw.prepare("SELECT COUNT(*) AS n FROM rules").get().n, 4, "retention leaves rules alone");
});

test("admin digest: every section, counted by distinct day, with the floor check and the rules list", { skip }, async () => {
  const env = mkEnv(makeDb()), raw = env.DB.raw;
  const now = Date.now(), at = (daysAgo, hour = 9) => new Date(now - daysAgo * 86400000).toISOString().slice(0, 11) + String(hour).padStart(2, "0") + ":00Z";
  const fb = raw.prepare("INSERT INTO feedback (ts, q, passage_id, vote, chunk, score) VALUES (?, ?, ?, ?, ?, ?)");
  // pA: five down clicks on one day, one down on another, one up -> down-days 2, up-days 1
  for (let h = 0; h < 5; h++) { fb.run(at(1, h), "humility", "pA", -1, "c1", 0.81); }
  fb.run(at(2), "humility", "pA", -1, "c1", 0.81); fb.run(at(3), "humility", "pA", 1, "c1", 0.9);
  // pB: ten down clicks on one day only -> down-days 1, up-days 0 (counts as one)
  for (let h = 0; h < 10; h++) { fb.run(at(1, h), "prayer", "pB", -1, "c2", 0.83); }
  // pC: up on two days, an old vote without chunk
  fb.run(at(1), "prayer", "pC", 1, "c3", 0.9); fb.run(at(4), "prayer", "pC", 1, "c3", 0.9); fb.run(at(5), "prayer", "pOld", -1, null, null);
  // vote older than 30 days: counts for pins (all time) and the floor, not for down-voted
  fb.run(at(45), "humility", "pD", -1, "c4", 0.85);
  const ev = raw.prepare("INSERT INTO events (ts, kind, q, results, zero) VALUES (?, 'search', ?, ?, ?)");
  for (const d of [1, 2, 3, 4]) { ev.run(at(d), "forgiving enemies", 0, 1); }
  ev.run(at(1), "forgiving enemies", 5, 0); ev.run(at(1), "plenty", 20, 0); ev.run(at(1), "[redacted]", 0, 1); ev.run(at(40), "ancient", 0, 1);
  ev.run(at(1), "twice", 2, 0);
  for (const d of [1, 2]) { ev.run(at(d), "frequent", 9, 0); }
  ev.run(at(3), "frequent", 9, 0); ev.run(at(3, 11), "frequent", 9, 0);
  const rp = raw.prepare("INSERT INTO reports (ts, passage_id, chunk, reason, note, q, topic, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?)");
  rp.run(at(1), "pA", "c1", "garbled", "cut off", "humility", null, "new"); rp.run(at(2), "pB", null, "garbled", null, null, null, "new"); rp.run(at(2), "pC", "c3", "citation", null, null, null, "done");
  raw.prepare("INSERT INTO rules (ts, kind, scope, chunk, v, active) VALUES (?, 'hide', 'everywhere', 'c1', ?, 1)").run(at(1), "oldbuild");
  raw.prepare("INSERT INTO rules (ts, kind, scope, term, expansion, v, active) VALUES (?, 'synonym', 'everywhere', 'humility', 'lowliness', ?, 0)").run(at(1), "oldbuild");

  const res = await call(await authed("/admin/api/digest"), env);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("cache-control"), "no-store");
  const d = await res.json();
  assert.equal(d.v, corpus.v);
  // a. down-voted, 30 days, by distinct day
  assert.deepEqual(d.down_voted.map((r) => [r.passage_id, r.chunk, r.down_days, r.up_days, r.down, r.up]),
    [["pA", "c1", 2, 1, 6, 1], ["pB", "c2", 1, 0, 10, 0], ["pOld", null, 1, 0, 1, 0]]);
  // b. up-voted, all time
  assert.deepEqual(d.up_voted.map((r) => [r.passage_id, r.up_days]), [["pC", 2]]);
  // c. weak searches: zero or fewer than 3 results, 30 days, redacted left out
  assert.deepEqual(d.weak_searches.map((r) => [r.q, r.n]), [["forgiving enemies", 4], ["twice", 1]]);
  // d. reports
  assert.deepEqual(d.reports_by_reason, [{ reason: "garbled", n: 2 }]);
  assert.deepEqual(d.new_reports.map((r) => [r.passage_id, r.chunk, r.reason, r.note, r.q, r.topic]).sort(), [["pA", "c1", "garbled", "cut off", "humility", null], ["pB", null, "garbled", null, null, null]]);
  // e. floor check: bands by score, raw counts, all time
  assert.deepEqual(d.floor_check.bands.map((b) => [b.from, b.to, b.up, b.down]), [[0.8, 0.82, 0, 6], [0.82, 0.84, 0, 10], [0.84, 0.86, 0, 1], [0.86, 1, 3, 0]]);
  assert.equal(d.floor_check.suggestion, "Not enough votes yet near the cut-off (6 of 10)");
  // f. frequent searches: three or more distinct days
  assert.deepEqual(d.frequent_searches.map((r) => [r.q, r.days, r.n]), [["forgiving enemies", 4, 5], ["frequent", 3, 4]]);
  // g. rules, newest first, stale flag
  assert.deepEqual(d.rules.map((r) => [r.kind, r.active, r.stale]), [["synonym", 0, false], ["hide", 1, true]]);
  assert.equal(d.rules[0].stale, false, "a synonym has no chunk to go stale");
  // nothing a visitor typed leaves through the PUBLIC endpoint
  const pub = await (await call(new Request("https://site.test/api/rules", { headers: { "cf-connecting-ip": "71.0.0.1" } }), env)).text();
  assert.ok(!/humility|prayer|forgiving|lowliness/.test(pub));
});

test("admin digest: an empty database gives empty sections and the not-enough-votes sentence", { skip }, async () => {
  const d = await (await call(await authed("/admin/api/digest"), mkEnv(makeDb()))).json();
  for (const k of ["down_voted", "up_voted", "weak_searches", "reports_by_reason", "new_reports", "frequent_searches", "rules"]) { assert.deepEqual(d[k], [], k); }
  assert.equal(d.floor_check.bands.length, 4);
  assert.equal(d.floor_check.suggestion, "Not enough votes yet near the cut-off (0 of 10)");
});

test("the migration applies on top of 0001 to 0003 and old rows keep NULL chunk and score", { skip }, () => {
  const db = new sqlite.DatabaseSync(":memory:");
  const files = fs.readdirSync("migrations").sort();
  for (const f of files.slice(0, 3)) { db.exec(fs.readFileSync("migrations/" + f, "utf8")); }
  db.exec("INSERT INTO feedback (ts, q, passage_id, vote) VALUES ('2026-12-01T09:00Z', 'x', 'p', 1); INSERT INTO reports (ts, passage_id, reason) VALUES ('2026-12-01T09:00Z', 'p', 'other')");
  db.exec(fs.readFileSync("migrations/0004_rules.sql", "utf8"));
  assert.deepEqual({ ...db.prepare("SELECT chunk, score FROM feedback").get() }, { chunk: null, score: null });
  assert.equal(db.prepare("SELECT chunk FROM reports").get().chunk, null);
  assert.throws(() => db.exec("INSERT INTO rules (ts, kind, scope) VALUES ('t', 'delete', 'everywhere')"));
  assert.throws(() => db.exec("INSERT INTO rules (ts, kind, scope) VALUES ('t', 'hide', 'world')"));
  db.exec("INSERT INTO rules (ts, kind, scope) VALUES ('t', 'hide', 'everywhere')");
  assert.equal(db.prepare("SELECT active FROM rules").get().active, 1);
});

// ---- the same endpoints on a hand-made DB mock (runs on every Node, including CI's Node 20 without node:sqlite)
function mockDb({ firstRow = null } = {}) {
  const log = [];
  const stmt = (sql, args = []) => ({
    sql, args, bind: (...a) => stmt(sql, a),
    run: async () => { log.push({ sql, args }); return { meta: { changes: 1, last_row_id: 7 } }; },
    first: async () => { log.push({ sql, args }); return /FROM rules WHERE id/.test(sql) ? { kind: "hide", scope: "everywhere", q: null, topic: null, chunk: "c1", term: null, expansion: null } : firstRow; },
    all: async () => ({ results: [] })
  });
  return { log, prepare: (sql) => stmt(sql), batch: async (stmts) => stmts.map(() => ({ results: [] })) };
}

test("mocked DB: digest with Access answers 200 with every section", async () => {
  const res = await call(await authed("/admin/api/digest"), mkEnv(mockDb()));
  assert.equal(res.status, 200);
  const d = await res.json();
  for (const k of ["generated", "v", "down_voted", "up_voted", "weak_searches", "reports_by_reason", "new_reports", "floor_check", "frequent_searches", "rules"]) { assert.ok(k in d, k); }
  assert.equal(d.floor_check.bands.length, 4);
  assert.match(d.floor_check.suggestion, /^Not enough votes yet/);
});

test("mocked DB: rules create 201, duplicate 409, deactivate 200, activate 200 or 409, topic-request 201", async () => {
  let db = mockDb(), env = mkEnv(db);
  let res = await postRule(env, { action: "create", kind: "pin", scope: "topic", topic: TOPIC, chunk: "c9" });
  assert.equal(res.status, 201);
  assert.deepEqual(await res.json(), { ok: true, id: 7 });
  const ins = db.log.find((l) => /^INSERT INTO rules/.test(l.sql));
  assert.deepEqual(ins.args.slice(1, 7), ["pin", "topic", null, TOPIC, "c9", null]);
  assert.equal(ins.args[9], corpus.v);
  env = mkEnv(mockDb({ firstRow: { id: 3 } }));
  assert.equal((await postRule(env, { action: "create", kind: "pin", scope: "topic", topic: TOPIC, chunk: "c9" })).status, 409);
  db = mockDb(); env = mkEnv(db);
  assert.equal((await postRule(env, { action: "deactivate", id: 2 })).status, 200);
  assert.deepEqual(db.log.at(-1).args, [0, 2]);
  assert.equal((await postRule(env, { action: "activate", id: 2 })).status, 200);
  assert.deepEqual(db.log.at(-1).args, [1, 2]);
  assert.equal((await postRule(mkEnv(mockDb({ firstRow: { id: 3 } })), { action: "activate", id: 2 })).status, 409);
  assert.equal((await postRule(env, { action: "topic-request", q: "Prayer" })).status, 201);
  assert.match(db.log.at(-1).sql, /^INSERT INTO requests/);
  assert.equal((await postRule(env, { action: "create", kind: "hide", scope: "everywhere", chunk: "bad" })).status, 400);
});
