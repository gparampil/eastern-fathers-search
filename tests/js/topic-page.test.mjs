// Runs the real site/topic.js on a small topic page shaped like the one fsearch/build_pages.py writes (data-topic on
// <body>, data-pid on each expand button), in jsdom. No network. Needs jsdom; skipped without it.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
let JSDOM = null;
try { ({ JSDOM } = await import("jsdom")); } catch (e) { /* skipped */ }
const skip = JSDOM ? false : "jsdom is not installed";
const JS = fs.readFileSync(path.join(ROOT, "site/topic.js"), "utf8");

const card = (n) => '<article class="card"><p class="excerpt">Short ' + n + '</p><div class="fulltext" id="f' + n + '" hidden><p>Full ' + n + '</p></div>' +
  '<div class="actions"><button class="linkbtn" type="button" data-expand data-pid="vol:work:p' + n + '" aria-expanded="false" aria-controls="f' + n + '"><span class="lbl">Read full passage</span></button></div></article>';
const PAGE = '<!doctype html><html><body data-topic="prayer"><main>' + card(1) + card(2) + "</main></body></html>";

function boot(efs, html = PAGE) {
  const dom = new JSDOM(html, { url: "https://site.test/topics/prayer", runScripts: "outside-only" });
  if (efs) { dom.window.EFS = efs; }
  dom.window.eval(JS);
  return dom.window;
}
const spy = () => { const log = []; return { log, trackFilter: (t, v) => log.push(["filter", t, v]), trackOpen: (id, topic) => log.push(["open", id, topic]) }; };
const click = (w, el) => el.dispatchEvent(new w.Event("click", { bubbles: true }));

test("topic page: one topic filter event on load, one open per card on its first expansion only", { skip }, () => {
  const efs = spy();
  const w = boot(efs);
  assert.deepEqual(efs.log, [["filter", "topic", "prayer"]]);
  const [b1, b2] = Array.from(w.document.querySelectorAll("[data-expand]"));
  click(w, b1);
  click(w, b1);  // Show less
  click(w, b1);  // expand again: not a second open
  click(w, b2);
  assert.deepEqual(efs.log.slice(1), [["open", "vol:work:p1", "prayer"], ["open", "vol:work:p2", "prayer"]]);
  assert.equal(b2.getAttribute("aria-expanded"), "true");
  assert.equal(w.document.getElementById("f2").hidden, false);
  w.close();
});

test("topic page works without window.EFS and when analytics throws", { skip }, () => {
  const w = boot(null);
  const b = w.document.querySelector("[data-expand]");
  click(w, b);
  assert.equal(b.getAttribute("aria-expanded"), "true");
  assert.equal(b.querySelector(".lbl").textContent, "Show less");
  w.close();
  const boom = () => { throw new Error("blocked"); };
  const w2 = boot({ trackFilter: boom, trackOpen: boom });
  const b2 = w2.document.querySelector("[data-expand]");
  click(w2, b2);
  assert.equal(b2.getAttribute("aria-expanded"), "true");
  w2.close();
});

test("a page without data-topic or data-pid sends nothing", { skip }, () => {
  const efs = spy();
  const w = boot(efs, PAGE.replace(' data-topic="prayer"', "").replace(/ data-pid="[^"]*"/g, ""));
  click(w, w.document.querySelector("[data-expand]"));
  assert.deepEqual(efs.log, []);
  w.close();
});

test("the built topic pages carry data-topic and data-pid when a build exists", { skip: !fs.existsSync(path.join(ROOT, "site/topics/prayer.html")) }, () => {
  const html = fs.readFileSync(path.join(ROOT, "site/topics/prayer.html"), "utf8");
  assert.match(html, /<body data-topic="prayer">/);
  const expand = html.match(/<button[^>]*data-expand[^>]*>/g) || [];
  assert.ok(expand.length > 0);
  assert.ok(expand.every((b) => /data-pid="[^"]+"/.test(b)));
});
