/* First-party analytics and the privacy filter. Mirrors fsearch/redact.py and
   functions/_lib/redact.js (tests run all three). Events go to this site's own
   /api/event and requests to /api/request; no third-party script is loaded. An optional Cloudflare Web
   Analytics beacon exists but is off (cfBeaconToken is empty in config.js) and is blocked by the CSP. */
(function () {
  "use strict";
  var MAX_QUERY = 80, MAX_REQUEST = 120, MAX_NOTE = 300, REDACTED = "[redacted]";
  var WS = /[ \t\n\r\f\v ]+/g;
  var DIGITS = /[0-9]{6,}/;
  var PHONE = /\+?[0-9](?:[ \t()\-]{0,2}[0-9]){7,}/;
  var URLISH = /(?:[a-z][a-z0-9+.\-]*:\/\/|\bwww\.|\b[a-z0-9\-]+\.(?:com|org|net|edu|gov|io|in|co|info|me|ly|app|dev|uk|us|xyz|ru|cn|de)\b)/i;

  function isSensitive(text) { return text.indexOf("@") !== -1 || DIGITS.test(text) || PHONE.test(text) || URLISH.test(text); }
  function normalise(text, limit) {
    text = text.toLowerCase().replace(WS, " ").replace(/^ +| +$/g, "");
    return Array.from(text).slice(0, limit).join("").replace(/^ +| +$/g, "");
  }
  function analyticsText(text, limit) { return isSensitive(text) ? REDACTED : normalise(text, limit); }

  var cfg = (typeof window !== "undefined" && window.EFS_CONFIG) || {};
  var token = typeof cfg.cfBeaconToken === "string" ? cfg.cfBeaconToken.trim() : "";

  /* Optional page views through Cloudflare Web Analytics (cookieless). Off while the token is empty.
     Do not enable it without first (1) allowing https://static.cloudflareinsights.com in script-src and
     https://cloudflareinsights.com in connect-src of the CSP (src/lib.js SITE_CSP and site/_headers) and
     (2) updating the "About & privacy" page, which says no third-party analytics are enabled. */
  function loadBeacon() {
    if (!token || !/^[a-f0-9]{16,64}$/i.test(token) || typeof document === "undefined") { return; }
    var s = document.createElement("script");
    s.defer = true;
    s.src = "https://static.cloudflareinsights.com/beacon.min.js";
    s.setAttribute("data-cf-beacon", JSON.stringify({ token: token }));
    document.head.appendChild(s);
  }

  var EVENT_URL = "/api/event", REQUEST_URL = "/api/request", FEEDBACK_URL = "/api/feedback", REPORT_URL = "/api/report";

  /* Fire and forget. Returns true if the browser accepted the event for sending (no delivery receipt). */
  function send(ev) {
    if (typeof window === "undefined" || typeof navigator === "undefined") { return false; }
    var body = JSON.stringify(ev);
    try {
      if (typeof navigator.sendBeacon === "function" && typeof Blob !== "undefined") {
        if (navigator.sendBeacon(EVENT_URL, new Blob([body], { type: "application/json" }))) { return true; }
      }
    } catch (e) { /* fall through to fetch */ }
    try {
      if (typeof fetch === "function") {
        fetch(EVENT_URL, { method: "POST", headers: { "content-type": "application/json" }, body: body, keepalive: true })
          .catch(function () {});
        return true;
      }
    } catch (e2) { /* ignore */ }
    return false;
  }

  /* Event builders. The query is redacted here first (defence in depth); the server redacts again. */
  function page() { return typeof location !== "undefined" ? location.pathname.slice(0, 60) : ""; }
  function trackSearch(q, results) {
    var t = analyticsText(q, MAX_QUERY);
    if (!t) { return false; }
    return send({ kind: "search", q: t, results: results, page: page() });
  }
  /* topic (optional): the topic id the passage was read under; sent as filter_type "topic" and filter_value. */
  function trackOpen(passageId, topic) {
    var ev = { kind: "open", passage_id: passageId, page: page() };
    if (typeof topic === "string" && topic) { ev.filter_type = "topic"; ev.filter_value = topic; }
    return send(ev);
  }
  function trackFilter(type, value) { return send({ kind: "filter", filter_type: type, filter_value: value, page: page() }); }

  /* Resolves true only after a 2xx response. */
  function sendRequest(text, source) {
    var t = analyticsText(text, MAX_REQUEST);
    if (!t || typeof fetch !== "function") { return Promise.resolve(false); }
    return fetch(REQUEST_URL, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: t, source: source })
    }).then(function (r) { return r.status >= 200 && r.status < 300; }, function () { return false; });
  }

  /* "Was this helpful?" vote: fire and forget (keepalive); a failure is silent. */
  function sendFeedback(q, passageId, vote, chunk, score) {
    var t = analyticsText(q, MAX_QUERY);
    if (!t || typeof fetch !== "function") { return false; }
    var body = { q: t, passage_id: passageId, vote: vote };
    if (typeof chunk === "string" && /^c\d{1,6}$/.test(chunk)) { body.chunk = chunk; }
    if (typeof score === "number" && isFinite(score) && score >= 0 && score <= 1) { body.score = score; }
    try {
      fetch(FEEDBACK_URL, { method: "POST", headers: { "content-type": "application/json" }, keepalive: true,
        body: JSON.stringify(body) }).catch(function () {});
      return true;
    } catch (e) { return false; }
  }

  /* Problem report. Query and note are redacted here first; the server redacts again. Resolves true only after a 2xx. */
  function sendReport(passageId, reason, note, q, topic, chunk) {
    if (typeof fetch !== "function") { return Promise.resolve(false); }
    var body = { passage_id: passageId, reason: reason };
    var n = note ? analyticsText(note, MAX_NOTE) : "", t = q ? analyticsText(q, MAX_QUERY) : "";
    if (n) { body.note = n; }
    if (t) { body.q = t; }
    if (topic) { body.topic = topic; }
    if (typeof chunk === "string" && /^c\d{1,6}$/.test(chunk)) { body.chunk = chunk; }
    return fetch(REPORT_URL, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })
      .then(function (r) { return r.status >= 200 && r.status < 300; }, function () { return false; });
  }

  function issueLink(text) {
    var base = cfg.issuesUrl || "";
    var body = "Requested from the site. Add anything that would help: a book, an author, a link to the public-domain text.";
    return base + (base.indexOf("?") === -1 ? "?" : "&") + "title=" + encodeURIComponent("Topic request: " + text) +
      "&labels=topic-request&body=" + encodeURIComponent(body);
  }

  var api = {
    MAX_QUERY: MAX_QUERY, MAX_REQUEST: MAX_REQUEST, MAX_NOTE: MAX_NOTE, REDACTED: REDACTED,
    isSensitive: isSensitive, normalise: normalise, analyticsText: analyticsText,
    send: send, trackSearch: trackSearch, trackOpen: trackOpen, trackFilter: trackFilter,
    sendRequest: sendRequest, sendFeedback: sendFeedback, sendReport: sendReport, issueLink: issueLink
  };
  /* One page view per page load: the path only (the server adds the coarse geography). Never on the admin pages. Must not break the page. */
  function trackView() {
    try {
      if (typeof location === "undefined" || location.pathname.indexOf("/admin") === 0) { return false; }
      return send({ kind: "view", page: page() });
    } catch (e) { return false; }
  }
  api.trackView = trackView;
  if (typeof window !== "undefined") { window.EFS = api; loadBeacon(); trackView(); }
  if (typeof module !== "undefined") { module.exports = api; }
})();
