/* Topic pages: "Read full passage" expands a card in place; "Copy citation" copies its citation text.
   Page text is only toggled and relabelled with textContent, never built from strings. */
(function () {
"use strict";
/* Usage counts go to the site's own /api/event through window.EFS (analytics.js). The page works the same when it is missing or blocked. */
function efs() { return typeof window !== "undefined" && window.EFS ? window.EFS : null; }
function topicId() { return (document.body && document.body.getAttribute("data-topic")) || ""; }
function safe(fn) { try { fn(); } catch (err) { /* analytics must never break the page */ } }
var seen = Object.create(null);

function visit() {
  var t = topicId();
  if (t) { safe(function () { var a = efs(); if (a && a.trackFilter) { a.trackFilter("topic", t); } }); }
}
if (document.readyState === "loading") { document.addEventListener("DOMContentLoaded", visit); } else { visit(); }

document.addEventListener("click", function (e) {
  var b = e.target.closest("[data-expand]");
  if (b) {
    var card = b.closest(".card"), full = card.querySelector(".fulltext"), brief = card.querySelector(".excerpt");
    var open = b.getAttribute("aria-expanded") === "true";
    b.setAttribute("aria-expanded", String(!open));
    full.hidden = open;
    brief.hidden = !open;
    b.querySelector(".lbl").textContent = open ? "Read full passage" : "Show less";
    var pid = b.getAttribute("data-pid");
    if (!open && pid && !seen[pid]) {
      seen[pid] = true;
      safe(function () { var a = efs(); if (a && a.trackOpen) { a.trackOpen(pid, topicId() || undefined); } });
    }
    return;
  }
  var k = e.target.closest("[data-copy]");
  if (k) {
    var old = "Copy citation";
    function flash(t) { k.textContent = t; setTimeout(function () { k.textContent = old; }, 1800); }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(k.getAttribute("data-copy")).then(function () { flash("Copied"); }, function () { flash("Could not copy"); });
    } else { flash("Could not copy"); }
  }
});
})();
