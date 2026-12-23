import test from "node:test";
import assert from "node:assert/strict";
import { validateEvent, validateRequest, validateStatusChange, validateFeedback, validateReport, validateReportStatus, hourStamp, readJsonCapped } from "../../functions/_lib/validate.js";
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
  assert.equal(n, 36227);
  assert.ok(longest <= 120);
});

test("feedback: normalised row, vote mapped to 1 / -1, no geography", () => {
  const v = validateFeedback({ q: "  Forgiving Enemies ", passage_id: "pg:abc.12-3", vote: "up" }, NOW);
  assert.deepEqual(v, { ok: true, row: { ts: "2026-12-11T09:00Z", q: "forgiving enemies", passage_id: "pg:abc.12-3", vote: 1, chunk: null, score: null } });
  assert.equal(validateFeedback({ q: "x y", passage_id: "a", vote: "down" }, NOW).row.vote, -1);
  assert.equal(validateFeedback({ q: "me@example.org", passage_id: "a", vote: "up" }, NOW).row.q, "[redacted]");
  assert.equal(validateFeedback({ q: "x".repeat(300), passage_id: "a", vote: "up" }, NOW).row.q.length, 80);
});

test("bad feedback is rejected: q required, bad passage_id, bad vote", () => {
  for (const o of [null, [], "x", {}, { passage_id: "a", vote: "up" }, { q: "  ", passage_id: "a", vote: "up" }, { q: 5, passage_id: "a", vote: "up" },
    { q: "a", vote: "up" }, { q: "a", passage_id: "a b", vote: "up" }, { q: "a", passage_id: "x".repeat(121), vote: "up" }, { q: "a", passage_id: 7, vote: "up" },
    { q: "a", passage_id: "a" }, { q: "a", passage_id: "a", vote: 1 }, { q: "a", passage_id: "a", vote: "sideways" }, { q: "a", passage_id: "a", vote: "toString" }]) {
    assert.equal(validateFeedback(o, NOW).ok, false, JSON.stringify(o));
  }
});

test("report: minimal and full rows", () => {
  assert.deepEqual(validateReport({ passage_id: "p1", reason: "garbled" }, NOW),
    { ok: true, row: { ts: "2026-12-11T09:00Z", passage_id: "p1", reason: "garbled", note: null, q: null, topic: null, chunk: null, status: "new" } });
  const v = validateReport({ passage_id: "p1", reason: "off-topic", note: "  Not About Prayer ", q: " Fasting ", topic: "Prayer" }, NOW);
  assert.deepEqual(v.row, { ts: "2026-12-11T09:00Z", passage_id: "p1", reason: "off-topic", note: "not about prayer", q: "fasting", topic: "prayer", chunk: null, status: "new" });
  for (const reason of ["garbled", "citation", "off-topic", "other"]) { assert.ok(validateReport({ passage_id: "p", reason }, NOW).ok, reason); }
});

test("report: note redacted when it has an email, capped at 300, empty becomes null; q and topic degrade to null", () => {
  assert.equal(validateReport({ passage_id: "p", reason: "other", note: "write to me@example.org" }, NOW).row.note, "[redacted]");
  assert.equal(validateReport({ passage_id: "p", reason: "other", note: "see www.example.com" }, NOW).row.note, "[redacted]");
  assert.equal(validateReport({ passage_id: "p", reason: "other", note: "n".repeat(500) }, NOW).row.note.length, 300);
  assert.equal(validateReport({ passage_id: "p", reason: "other", note: "   " }, NOW).row.note, null);
  assert.equal(validateReport({ passage_id: "p", reason: "other", note: "" }, NOW).row.note, null);
  assert.equal(validateReport({ passage_id: "p", reason: "other", q: "   " }, NOW).row.q, null);
  assert.equal(validateReport({ passage_id: "p", reason: "other", q: "a@b.co" }, NOW).row.q, "[redacted]");
  for (const topic of ["../x", "a b", "", 5, "x".repeat(70)]) { assert.equal(validateReport({ passage_id: "p", reason: "other", topic }, NOW).row.topic, null, String(topic)); }
});

test("bad reports are rejected", () => {
  for (const o of [null, [], "x", {}, { reason: "garbled" }, { passage_id: "a b", reason: "garbled" }, { passage_id: "p" }, { passage_id: "p", reason: "spam" },
    { passage_id: "p", reason: "toString" }, { passage_id: "p", reason: "other", note: 5 }, { passage_id: "p", reason: "other", note: {} }]) {
    assert.equal(validateReport(o, NOW).ok, false, JSON.stringify(o));
  }
});

test("report status change: new, done, declined only", () => {
  assert.deepEqual(validateReportStatus({ id: 3, status: "done" }), { ok: true, row: { id: 3, status: "done" } });
  for (const o of [null, {}, { id: 0, status: "done" }, { id: 1.5, status: "done" }, { id: 1, status: "planned" }, { id: 1, status: 5 }]) {
    assert.equal(validateReportStatus(o).ok, false, JSON.stringify(o));
  }
});

test("open event: an optional topic is kept, lower-cased; junk in those fields is ignored, not rejected", () => {
  const base = { kind: "open", passage_id: "p1", page: "/topics/prayer" };
  const withTopic = validateEvent({ ...base, filter_type: "topic", filter_value: "Prayer" }, NOW);
  assert.ok(withTopic.ok);
  assert.equal(withTopic.row.filter_type, "topic");
  assert.equal(withTopic.row.filter_value, "prayer");
  const plain = validateEvent(base, NOW);
  assert.ok(plain.ok);
  assert.equal(plain.row.filter_type, null);
  assert.equal(plain.row.filter_value, null);
  for (const extra of [{ filter_type: "author", filter_value: "basil" }, { filter_type: "topic", filter_value: "../x" },
    { filter_type: "topic", filter_value: 5 }, { filter_type: "topic" }, { filter_value: "prayer" }, { filter_type: "x", filter_value: "y" }]) {
    const v = validateEvent({ ...base, ...extra }, NOW);
    assert.ok(v.ok, JSON.stringify(extra));
    assert.equal(v.row.passage_id, "p1");
    assert.equal(v.row.filter_type, null, JSON.stringify(extra));
    assert.equal(v.row.filter_value, null, JSON.stringify(extra));
  }
});
