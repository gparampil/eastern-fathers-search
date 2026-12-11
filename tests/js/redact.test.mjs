import test from "node:test";
import assert from "node:assert/strict";
import { isSensitive, analyticsText, normalise, REDACTED, MAX_QUERY, MAX_REQUEST } from "../../functions/_lib/redact.js";

test("at sign, long digit runs, urls are redacted whole", () => {
  for (const t of ["write to me@home", "tel 0123456789", "https://x.test/a", "www.example", "my.site.org page", "ab@"]) {
    assert.equal(analyticsText(t, MAX_QUERY), REDACTED, t);
  }
});

test("phone numbers with separators are redacted", () => {
  for (const t of ["call 98765 43210", "+91 98765 43210", "98765-43210", "(044) 2345-6789", "98 76 54 32"]) {
    assert.ok(isSensitive(t), t);
  }
});

test("ordinary queries pass", () => {
  for (const t of ["repentance", "Psalm 118, 119", "john 3:16", "St. Ephrem on the cross", "12345", "Homily 15.5", "1234 567", "3.16 4.12 5.1"]) {
    assert.ok(!isSensitive(t), t);
  }
});

test("normalise and caps", () => {
  assert.equal(normalise("  Humbleness   of\tMind ", 80), "humbleness of mind");
  assert.equal(normalise("a".repeat(200), MAX_QUERY).length, 80);
  assert.equal(normalise("b".repeat(200), MAX_REQUEST).length, 120);
  assert.equal(analyticsText("   ", 80), "");
  assert.equal(analyticsText("a".repeat(100) + " me@x.org", MAX_QUERY), REDACTED);
});
