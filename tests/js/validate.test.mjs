import test from "node:test";
import assert from "node:assert/strict";
import { validateEvent, validateRequest, validateStatusChange, hourStamp, readJsonCapped } from "../../functions/_lib/validate.js";
import { makeLimiter } from "../../functions/_lib/ratelimit.js";

const NOW = new Date("2026-12-11T09:41:37.123Z");

test("hour stamp", () => { assert.equal(hourStamp(NOW), "2026-12-11T09:00Z"); });

test("search event: normalised, capped, zero derived", () => {
  const v = validateEvent({ kind: "search", q: "  Fasting  ", results: 0, page: "/index.html" }, NOW);
  assert.ok(v.ok);
  assert.deepEqual(v.row, { ts: "2026-12-11T09:00Z", kind: "search", q: "fasting", results: 0, zero: 1,
    passage_id: null, filter_type: null, filter_value: null, page: "/index.html" });
  assert.equal(validateEvent({ kind: "search", q: "x".repeat(300), results: 4 }, NOW).row.q.length, 80);
  assert.equal(validateEvent({ kind: "search", q: "a", results: 4 }, NOW).row.zero, 0);
});

test("email in q is stored as [redacted]", () => {
  assert.equal(validateEvent({ kind: "search", q: "me@example.org", results: 0 }, NOW).row.q, "[redacted]");
});

test("bad events are rejected", () => {
  for (const o of [null, [], "x", {}, { kind: "nope" }, { kind: "search" }, { kind: "search", q: "a", results: -1 },
    { kind: "search", q: "a", results: 1.5 }, { kind: "search", q: "  ", results: 1 }, { kind: "open" },
    { kind: "open", passage_id: "a b" }, { kind: "filter", filter_type: "x", filter_value: "y" },
    { kind: "filter", filter_type: "topic", filter_value: "../x" }]) {
    assert.equal(validateEvent(o, NOW).ok, false, JSON.stringify(o));
  }
});

test("open and filter events", () => {
  assert.equal(validateEvent({ kind: "open", passage_id: "npnf2-08:holy-spirit:chapter-1:p1" }, NOW).row.passage_id, "npnf2-08:holy-spirit:chapter-1:p1");
  const f = validateEvent({ kind: "filter", filter_type: "author", filter_value: "Basil", page: "http://evil" }, NOW).row;
  assert.equal(f.filter_value, "basil");
  assert.equal(f.page, null);
});

test("requests", () => {
  assert.equal(validateRequest({ text: "Gregory of Nyssa", source: "box" }, NOW).row.text, "gregory of nyssa");
  assert.equal(validateRequest({ text: "x".repeat(500), source: "box" }, NOW).row.text.length, 120);
  assert.equal(validateRequest({ text: "ring 98765 43210", source: "box" }, NOW).row.text, "[redacted]");
  assert.equal(validateRequest({ text: "a", source: "other" }, NOW).ok, false);
  assert.equal(validateRequest({ text: " ", source: "box" }, NOW).ok, false);
});

test("status change", () => {
  assert.ok(validateStatusChange({ id: 3, status: "planned" }).ok);
  for (const o of [{ id: "3", status: "done" }, { id: 0, status: "done" }, { id: 1, status: "bogus" }, null]) {
    assert.equal(validateStatusChange(o).ok, false);
  }
});

test("body cap", async () => {
  const mk = (s) => new Request("https://x.test/", { method: "POST", body: s });
  assert.deepEqual((await readJsonCapped(mk('{"a":1}'))).value, { a: 1 });
  assert.ok((await readJsonCapped(mk(JSON.stringify({ q: "x".repeat(3000) })))).tooLarge);
  assert.ok((await readJsonCapped(mk("not json"))).invalid);
});

test("token bucket", () => {
  const l = makeLimiter({ capacity: 2, refillPerSec: 1 });
  assert.ok(l.take("a", 0)); assert.ok(l.take("a", 0)); assert.ok(!l.take("a", 0));
  assert.ok(l.take("a", 1500));
  assert.ok(l.take("b", 0));
});

test("every passage id in data/passages (so every chunk's first passage id) passes the open-event validator", async () => {
  const fs = await import("node:fs");
  const dir = new URL("../../data/passages/", import.meta.url);
  let n = 0, longest = 0;
  for (const f of fs.readdirSync(dir)) {
    if (!f.endsWith(".jsonl")) continue;
    for (const line of fs.readFileSync(new URL(f, dir), "utf8").split("\n")) {
      if (!line.trim()) continue;
      const id = JSON.parse(line).id;
      const r = validateEvent({ kind: "open", passage_id: id });
      assert.equal(r.ok, true, id);
      n++; longest = Math.max(longest, id.length);
    }
  }
  assert.equal(n, 37997);
  assert.ok(longest <= 120);
});
