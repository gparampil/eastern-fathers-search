// Page views: validation, migration 0005 (run for real on node:sqlite, Node 22.5+) and retention. Generic content only.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { validateEvent } from "../../functions/_lib/validate.js";
import { cleanup } from "../../src/lib.js";

const NOW = new Date("2026-12-20T09:41:37.123Z");

test("a view keeps only the page; everything else is dropped", () => {
  const v = validateEvent({ kind: "view", page: "/topics/fasting", q: "secret", results: 3, passage_id: "a:b", filter_type: "topic", filter_value: "x", zero: 1 }, NOW);
  assert.ok(v.ok);
  assert.deepEqual(v.row, { ts: "2026-12-20T09:00Z", kind: "view", q: null, results: null, zero: null,
    passage_id: null, filter_type: null, filter_value: null, page: "/topics/fasting" });
});

test("a view of an admin page, or without a valid page, is rejected", () => {
  for (const o of [{ kind: "view", page: "/admin" }, { kind: "view", page: "/admin/" }, { kind: "view", page: "/admin/index.html" },
    { kind: "view" }, { kind: "view", page: "https://example.org/" }, { kind: "view", page: 5 }]) {
    assert.equal(validateEvent(o, NOW).ok, false, JSON.stringify(o));
  }
  assert.ok(validateEvent({ kind: "view", page: "/" }, NOW).ok);
});

let sqlite = null;
try { sqlite = await import("node:sqlite"); } catch (e) { sqlite = null; }
const skip = sqlite ? false : "node:sqlite is not available in this Node";
const mig = (f) => fs.readFileSync("migrations/" + f, "utf8");

test("migration 0005 keeps rows, ids and indexes, and accepts 'view'", { skip }, () => {
  const db = new sqlite.DatabaseSync(":memory:");
  for (const f of ["0001_init.sql", "0002_geo.sql", "0003_feedback.sql", "0004_rules.sql"]) { db.exec(mig(f)); }
  const ins = db.prepare("INSERT INTO events (id, ts, kind, q, results, zero, passage_id, filter_type, filter_value, page, country, region, city) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)");
  ins.run(7, "2026-12-01T10:00Z", "search", "fasting", 0, 1, null, null, null, "/", "IN", "KL", "Town A");
  ins.run(9, "2026-12-01T11:00Z", "open", null, null, null, "a:b", "topic", "fasting", "/topics/fasting", null, null, null);
  ins.run(12, "2026-12-02T11:00Z", "filter", null, null, null, null, "author", "basil", "/", "US", "", "Town B");
  const before = db.prepare("SELECT * FROM events ORDER BY id").all().map((o) => ({ ...o }));
  assert.throws(() => db.exec("INSERT INTO events (ts, kind) VALUES ('2026-12-01T10:00Z', 'view')"), /CHECK/);
  db.exec(mig("0005_views.sql"));
  assert.deepEqual(db.prepare("SELECT * FROM events ORDER BY id").all().map((o) => ({ ...o })), before);
  db.exec("INSERT INTO events (ts, kind, page, country, city) VALUES ('2026-12-02T12:00Z', 'view', '/', 'IN', 'Town A')");
  assert.equal(db.prepare("SELECT id FROM events WHERE kind = 'view'").get().id, 13, "ids continue after the copied rows");
  assert.throws(() => db.exec("INSERT INTO events (ts, kind) VALUES ('2026-12-01T10:00Z', 'nope')"), /CHECK/);
  const idx = db.prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'events' AND name NOT LIKE 'sqlite_%' ORDER BY name").all().map((o) => o.name);
  assert.deepEqual(idx, ["idx_events_kind_ts", "idx_events_q"]);
  assert.equal(db.prepare("SELECT name FROM sqlite_master WHERE name = 'events_new'").get(), undefined);
  const cols = db.prepare("PRAGMA table_info(events)").all().map((c) => c.name);
  assert.deepEqual(cols, ["id", "ts", "kind", "q", "results", "zero", "passage_id", "filter_type", "filter_value", "page", "country", "region", "city"]);
});

test("retention deletes old views like every other event", { skip }, async () => {
  const db = new sqlite.DatabaseSync(":memory:");
  for (const f of fs.readdirSync("migrations").sort()) { db.exec(mig(f)); }
  const ins = db.prepare("INSERT INTO events (ts, kind, page) VALUES (?, ?, '/')");
  ins.run("2025-01-01T00:00Z", "view"); ins.run("2025-01-01T00:00Z", "search"); ins.run("2026-12-19T00:00Z", "view");
  const env = { DB: { prepare: (sql) => ({ bind: (...a) => ({ run: async () => ({ meta: { changes: Number(db.prepare(sql).run(...a).changes) } }) }) }) } };
  const r = await cleanup(env, NOW);
  assert.equal(r.events, 2);
  assert.deepEqual(db.prepare("SELECT kind, ts FROM events").all().map((o) => ({ ...o })), [{ kind: "view", ts: "2026-12-19T00:00Z" }]);
});
