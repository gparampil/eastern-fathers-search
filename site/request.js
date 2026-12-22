/* Shared wiring for every request form on a page (home, results, zero-result, Sources). A form is any
   <form data-request-form> holding [data-request-text] and [data-request-status]; it sends source "box" through
   EFS.sendRequest (analytics.js does the redaction and validation). One counter covers all forms on the page:
   at most 5 requests per page load. search.js calls EFS_REQUEST.send for the zero-result button too. */
(function () {
  "use strict";
  var MAX_REQUESTS = 5, requestsSent = 0;

  function efs() { return (typeof window !== "undefined" && window.EFS) || null; }

  function clear(node) { while (node.firstChild) { node.removeChild(node.firstChild); } }

  /* Reports the outcome in `status`; "noted" is shown only after the server answers 2xx. */
  function send(raw, status, input, source) {
    var E = efs(), text = String(raw || "").replace(/\s+/g, " ").trim();
    clear(status);
    if (!text) { return; }
    if (text.length > 120) { text = text.slice(0, 120).trim(); }
    if (requestsSent >= MAX_REQUESTS) {
      status.textContent = "That is enough requests for one visit. Thank you.";
      return;
    }
    requestsSent++;
    var sent = E && E.sendRequest ? E.sendRequest(raw, source) : Promise.resolve(false);
    sent.then(function (ok) {
      clear(status);
      if (ok) {
        status.textContent = "Thanks, request noted.";
        if (input) { input.value = ""; }
      } else {
        status.appendChild(document.createTextNode("Couldn’t send the request. "));
        var a = document.createElement("a");
        a.textContent = "Open a pre-filled request on GitHub";
        a.href = E && E.issueLink ? E.issueLink(text) : "#";
        a.target = "_blank";
        a.rel = "noopener";
        status.appendChild(a);
      }
    });
  }

  function wire(root) {
    var forms = (root || document).querySelectorAll("form[data-request-form]");
    Array.prototype.forEach.call(forms, function (f) {
      if (f.getAttribute("data-wired")) { return; }
      f.setAttribute("data-wired", "1");
      f.addEventListener("submit", function (e) {
        e.preventDefault();
        var input = f.querySelector("[data-request-text]"), status = f.querySelector("[data-request-status]");
        if (input && status) { send(input.value, status, input, "box"); }
      });
    });
  }

  /* Opening a "Suggest it" disclosure moves focus to its text box. */
  function wireToggles(root) {
    var ds = (root || document).querySelectorAll("details.suggest");
    Array.prototype.forEach.call(ds, function (d) {
      if (d.getAttribute("data-toggle-wired")) { return; }
      d.setAttribute("data-toggle-wired", "1");
      d.addEventListener("toggle", function () {
        var input = d.open ? d.querySelector("[data-request-text]") : null;
        if (input) { input.focus(); }
      });
    });
  }

  if (typeof window !== "undefined") {
    window.EFS_REQUEST = { send: send, wire: wire, MAX_REQUESTS: MAX_REQUESTS };
    var start = function () { wire(); wireToggles(); };
    if (document.readyState === "loading") { document.addEventListener("DOMContentLoaded", start); } else { start(); }
  }
})();
