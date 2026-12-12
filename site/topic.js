/* Topic pages: "Read full passage" expands a card in place; "Copy citation" copies its citation text.
   Page text is only toggled and relabelled with textContent, never built from strings. */
document.addEventListener("click", function (e) {
  "use strict";
  var b = e.target.closest("[data-expand]");
  if (b) {
    var card = b.closest(".card"), full = card.querySelector(".fulltext"), brief = card.querySelector(".excerpt");
    var open = b.getAttribute("aria-expanded") === "true";
    b.setAttribute("aria-expanded", String(!open));
    full.hidden = open;
    brief.hidden = !open;
    b.querySelector(".lbl").textContent = open ? "Read full passage" : "Show less";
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
