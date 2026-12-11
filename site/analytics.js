/* Opt-in analytics and the privacy filter. Mirrors fsearch/redact.py (tests run both).
   Nothing is loaded or sent unless EFS_CONFIG.goatcounter is set in config.js. */
(function () {
  "use strict";
  var MAX_QUERY = 80, MAX_REQUEST = 120, REDACTED = "[redacted]";
  var WS = /[ \t\n\r\f\v ]+/g;
  var DIGITS = /[0-9]{6,}/;
  var URLISH = /(?:[a-z][a-z0-9+.\-]*:\/\/|\bwww\.|\b[a-z0-9\-]+\.(?:com|org|net|edu|gov|io|in|co|info|me|ly|app|dev|uk|us|xyz|ru|cn|de)\b)/i;

  function isSensitive(text) { return text.indexOf("@") !== -1 || DIGITS.test(text) || URLISH.test(text); }
  function normalise(text, limit) {
    text = text.toLowerCase().replace(WS, " ").replace(/^ +| +$/g, "");
    return Array.from(text).slice(0, limit).join("").replace(/^ +| +$/g, "");
  }
  function analyticsText(text, limit) { return isSensitive(text) ? REDACTED : normalise(text, limit); }

  var cfg = (typeof window !== "undefined" && window.EFS_CONFIG) || {};
  var code = typeof cfg.goatcounter === "string" ? cfg.goatcounter.trim() : "";

  function load() {
    if (!code || !/^[a-z0-9][a-z0-9-]*$/i.test(code) || typeof document === "undefined") { return; }
    var s = document.createElement("script");
    s.async = true;
    s.src = "https://gc.zgo.at/count.js";
    s.setAttribute("data-goatcounter", "https://" + code + ".goatcounter.com/count");
    s.setAttribute("data-goatcounter-settings", JSON.stringify({ no_onload: false }));
    document.head.appendChild(s);
  }

  /* Returns true if the event was handed to GoatCounter, false if analytics is off,
     blocked or not yet loaded. The browser gives no delivery receipt. */
  function track(path, title) {
    if (!code || typeof window === "undefined") { return false; }
    var g = window.goatcounter;
    if (!g || typeof g.count !== "function") { return false; }
    try { g.count({ path: path, title: title || "", event: true }); return true; } catch (e) { return false; }
  }

  function issueLink(text) {
    var base = cfg.issuesUrl || "";
    var body = "Requested from the site. Add anything that would help: a book, an author, a link to the public-domain text.";
    return base + (base.indexOf("?") === -1 ? "?" : "&") + "title=" + encodeURIComponent("Topic request: " + text) +
      "&labels=topic-request&body=" + encodeURIComponent(body);
  }

  var api = {
    MAX_QUERY: MAX_QUERY, MAX_REQUEST: MAX_REQUEST, REDACTED: REDACTED,
    isSensitive: isSensitive, normalise: normalise, analyticsText: analyticsText,
    enabled: !!code, track: track, issueLink: issueLink
  };
  if (typeof window !== "undefined") { window.EFS = api; load(); }
  if (typeof module !== "undefined") { module.exports = api; }
})();
