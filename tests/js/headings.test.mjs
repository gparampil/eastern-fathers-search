// Every public page must have exactly one <h1> tag (search engines flag more than one).
// site/sources.html and site/topics/*.html are git-ignored built files, so they are checked only when present.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const SITE = path.join(ROOT, "site");

export function h1Count(html) {
  return (html.match(/<h1\b/gi) || []).length;
}

const rel = (f) => path.relative(ROOT, f).split(path.sep).join("/");

function publicPages() {
  const files = [path.join(SITE, "index.html"), path.join(SITE, "privacy.html")];
  const optional = [path.join(SITE, "sources.html")];
  const topics = path.join(SITE, "topics");
  if (fs.existsSync(topics)) {
    for (const e of fs.readdirSync(topics, { withFileTypes: true })) {
      if (e.isFile() && e.name.endsWith(".html")) optional.push(path.join(topics, e.name));
    }
  }
  for (const f of optional) if (fs.existsSync(f)) files.push(f);
  return files;
}

test("the h1 counter counts opening tags only", () => {
  assert.equal(h1Count("<h1>a</h1>"), 1);
  assert.equal(h1Count("<h1 class=\"sr\">a</h1><H1>b</H1>"), 2);
  assert.equal(h1Count("<p class=\"sr\" role=\"heading\" aria-level=\"1\">a</p>"), 0);
});

test("index.html, privacy.html and 404.html each have exactly one <h1>", () => {
  for (const name of ["index.html", "privacy.html", "404.html"]) {
    const f = path.join(SITE, name);
    const n = h1Count(fs.readFileSync(f, "utf8"));
    assert.equal(n, 1, `${rel(f)} has ${n} <h1> tags, expected 1`);
  }
});

test("every built public page (sources, topics) has exactly one <h1> when present", () => {
  for (const f of publicPages()) {
    const n = h1Count(fs.readFileSync(f, "utf8"));
    assert.equal(n, 1, `${rel(f)} has ${n} <h1> tags, expected 1`);
  }
});
