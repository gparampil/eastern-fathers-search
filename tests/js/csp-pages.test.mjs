// Every HTML page must work under the strict CSP: no inline script, no style attribute or block, no inline event handler.
// Generated pages are rebuilt into a temp dir (so the test does not depend on the committed output); the committed
// site/**/*.html files are scanned too.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

function walk(dir, ext, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name === "data") continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, ext, out); else if (e.name.endsWith(ext)) out.push(p);
  }
  return out;
}

export function problems(html) {
  const found = [];
  for (const m of html.matchAll(/<script\b([^>]*)>/gi)) {
    const attrs = m[1];
    if (/\bsrc\s*=/i.test(attrs)) continue;
    if (/type\s*=\s*["']application\/ld\+json["']/i.test(attrs)) continue;
    found.push("inline <script" + attrs + ">");
  }
  if (/<style\b/i.test(html)) found.push("<style> block");
  if (/\sstyle\s*=/i.test(html)) found.push('style="" attribute');
  if (/\son[a-z]+\s*=/i.test(html)) found.push("inline event handler");
  if (/(?:href|src|action)\s*=\s*["']\s*javascript:/i.test(html)) found.push("javascript: URL");
  return found;
}

test("the checker catches each violation", () => {
  assert.equal(problems('<script>x()</script>').length, 1);
  assert.equal(problems('<script src="a.js"></script><script type="application/ld+json">{}</script>').length, 0);
  assert.equal(problems('<p style="color:red">').length, 1);
  assert.equal(problems("<style>p{}</style>").length, 1);
  assert.equal(problems('<a onclick="x()">').length, 1);
  assert.equal(problems('<a href="javascript:x()">').length, 1);
  assert.equal(problems('<p data-x="a on b=c">').length, 0);
});

test("committed site pages have no inline script, style or handler", () => {
  const files = walk(path.join(ROOT, "site"), ".html");
  assert.ok(files.length > 50);
  for (const f of files) assert.deepEqual(problems(fs.readFileSync(f, "utf8")), [], f);
});

test("freshly generated pages have no inline script, style or handler", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "efs-pages-"));
  try {
    execFileSync(process.env.PYTHON || "python", ["-m", "fsearch.build_pages", "--data", path.join(ROOT, "site", "data"), "--out", path.join(tmp, "topics")],
      { cwd: ROOT, stdio: "pipe" });
    const files = walk(tmp, ".html");
    assert.ok(files.length > 50);
    for (const f of files) assert.deepEqual(problems(fs.readFileSync(f, "utf8")), [], f);
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});

test("site scripts do not set inline styles from strings or evaluate code", () => {
  for (const f of walk(path.join(ROOT, "site"), ".js")) {
    const src = fs.readFileSync(f, "utf8");
    assert.ok(!/cssText|setAttribute\(\s*["']style["']/.test(src), f + " sets style from a string");
    assert.ok(!/\beval\s*\(|new\s+Function\s*\(/.test(src), f + " evaluates code");
  }
});
