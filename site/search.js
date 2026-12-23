/* Browser search: by meaning only. The unit is the chunk: consecutive passages of one author, work and unit (up to
   2,000 characters); one result is one card. A query goes to /api/semantic (Workers AI + Vectorize), which returns
   chunk ids ("c123") ranked by similarity, already filtered by author and topic when those are chosen. This file
   fetches only the small static shards (data/p/<k>.json, 16 chunks each) that hold the cards it is about to draw,
   in parallel and cached in memory; the whole corpus is never loaded. There is no word-matching engine here: the
   fold/stem/stopword code below only decides which query words to highlight inside an excerpt. Stopwords, authors,
   topics, author_runs and the version v come from data/site.json (written by fsearch/index.py). All page text is
   inserted with textContent / createTextNode, never as HTML strings. */
(function () {
  "use strict";
  var PAGE_SIZE = 10, MAX_RESULTS = 30, EXCERPT_BEFORE = 110, EXCERPT_AFTER = 230;
  var SEMANTIC_TIMEOUT_MS = 6000;
  /* The server rejects queries outside these bounds (embedding.json, checked by a test). */
  var MIN_QUERY_CHARS = 2, MAX_QUERY_CHARS = 200;
  var idx = null, stop = null, loader = null;
  var els = {};

  /* ---- highlighting helpers (cosmetic: mark query words that literally appear in a passage) ---- */
  function fold(text) {
    text = text.replace(/æ/g, "ae").replace(/œ/g, "oe").replace(/Æ/g, "ae");
    return text.normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase();
  }
  function stem(w) {
    if (w.length > 4 && w.slice(-3) === "ies") {
      w = w.slice(0, -3) + "y";
    } else if (w.length > 3 && w.slice(-1) === "s" && !/(ss|us|is)$/.test(w)) {
      w = w.slice(0, -1);
    }
    if (w.length > 5 && w.slice(-3) === "ing") {
      w = w.slice(0, -3);
    } else if (w.length > 4 && w.slice(-2) === "ed") {
      w = w.slice(0, -2);
    }
    if (w.length > 4 && w.slice(-1) === "e") { w = w.slice(0, -1); }
    return w;
  }
  function tokenize(text) {
    var out = [], m = fold(text).match(/[a-z0-9]+/g) || [];
    for (var i = 0; i < m.length; i++) {
      if (m[i].length < 2 || stop[m[i]]) { continue; }
      out.push(stem(m[i]));
    }
    return out;
  }
  function unique(a) {
    var seen = Object.create(null), out = [];
    a.forEach(function (x) { if (!seen[x]) { seen[x] = 1; out.push(x); } });
    return out;
  }

  /* ---- decisions (pure, tested) ---- */

  /* Same rule as functions/api/semantic.js: collapse whitespace, then count code points (not UTF-16 units). */
  function cleanQuery(q) { return String(q).replace(/[ \t\n\r\f\v ]+/g, " ").replace(/^ +| +$/g, ""); }
  /* Why a query will not be sent: "short", "long", "sensitive" (email, long number, phone, web address), or null
     when it can be sent. isSensitive is the shared redaction test (EFS.isSensitive). */
  function queryProblem(q, isSensitive) {
    var c = cleanQuery(q), n = Array.from(c).length;
    if (n < MIN_QUERY_CHARS) { return "short"; }
    if (n > MAX_QUERY_CHARS) { return "long"; }
    if (isSensitive && isSensitive(c)) { return "sensitive"; }
    return null;
  }
  var PROBLEM_TEXT = {
    short: "Type a little more to search. A word or a short phrase is enough.",
    long: "That is too long to search. Please keep it under " + MAX_QUERY_CHARS + " characters.",
    sensitive: "That looks like an email address, a phone number, a long number or a web address, so it was not searched. Please search for a topic or a phrase instead."
  };
  /* What the page shows once the semantic answer is known: ids is the list of passage numbers, or null when the call
     failed (network, timeout, 429, 503, a rejected query or a bad body). A failure is never an empty result. */
  function resultState(ids) { return ids === null || ids === undefined ? "error" : ids.length ? "ok" : "empty"; }
  var ERROR_TEXT = "Search is unavailable right now. Please try again in a moment.";
  /* The line above the results. topicName is the selected topic's name or "". Neither form states a count
     (quality over quantity): a search names the closest passages, a topic listing says it is closest first. */
  function countLine(total, q, topicName) {
    if (q) { return "Closest passages to “" + (q.length > 80 ? q.slice(0, 80) + "…" : q) + "”" + (topicName ? " in " + topicName : ""); }
    return "Passages on " + (topicName || "this topic") + ", closest first";
  }
  /* The pager: how many cards are visible once `shown` are, out of `total` candidates. Never more than MAX_RESULTS;
     each step adds PAGE_SIZE. Pure, so the cap is testable without a DOM. */
  function pagerState(total, shown) {
    var cap = Math.min(total, MAX_RESULTS), next = Math.min(Math.max(shown, 0), cap);
    return { shown: next, cap: cap, hasMore: next < cap, nextShown: Math.min(next + PAGE_SIZE, cap) };
  }

  /* The URL of a search. author is the author's name and topic a topic id, or "" for none; the server filters by them. */
  function semanticUrl(q, author, topic) {
    return "/api/semantic?q=" + encodeURIComponent(q) + (author ? "&author=" + encodeURIComponent(author) : "") + (topic ? "&topic=" + encodeURIComponent(topic) : "");
  }
  /* "c123" -> 123; anything else (or a number past the last chunk when `chunks` is given) -> -1. */
  function chunkNumber(id, chunks) {
    var m = /^c(\d{1,7})$/.exec(String(id)), n = m ? Number(m[1]) : -1;
    return n >= 0 && (chunks === undefined || n < chunks) ? n : -1;
  }
  /* Ask /api/semantic. Resolves to { ids: ["c12", ...], v: "<corpus version>" }, or null on any failure (network, 4xx/5xx
     incl. 429, timeout, bad body). */
  function fetchSemantic(q, fetchFn, timeoutMs, filters) {
    filters = filters || {};
    return new Promise(function (resolve) {
      var ctl = typeof AbortController !== "undefined" ? new AbortController() : null;
      var timer = setTimeout(function () { if (ctl) { ctl.abort(); } resolve(null); }, timeoutMs);
      function finish(v) { clearTimeout(timer); resolve(v); }
      try {
        fetchFn(semanticUrl(q, filters.author, filters.topic), ctl ? { signal: ctl.signal } : {})
          .then(function (r) { return r.ok ? r.json() : null; })
          .then(function (b) { finish(b && Array.isArray(b.ids) ? { ids: b.ids, scores: Array.isArray(b.scores) ? b.scores : [], v: typeof b.v === "string" ? b.v : "" } : null); })
          .catch(function () { finish(null); });
      } catch (e) { finish(null); }
    });
  }

  /* Author index of chunk n from author_runs ([[first chunk, author index], ...]): the last run starting at or before n. */
  function authorOf(runs, n) {
    var lo = 0, hi = runs.length - 1;
    while (lo < hi) { var mid = (lo + hi + 1) >> 1; if (runs[mid][0] <= n) { lo = mid; } else { hi = mid - 1; } }
    return runs[lo][1];
  }

  /* Loads the shards (data/p/<k>.json) that hold the chunks asked for: all the missing ones in parallel, each at most once
     (a shard in flight or loaded is reused; a failed one is forgotten so Retry asks again). A shard whose version differs
     from the page's was deployed after the page loaded: that is an "updated" error, never a wrong passage. */
  function makeShardLoader(fetchFn, size, version) {
    var pending = Object.create(null), loaded = Object.create(null);
    function shard(k) {
      if (loaded[k]) { return Promise.resolve(loaded[k]); }
      if (pending[k]) { return pending[k]; }
      var p = fetchFn("data/p/" + k + ".json?v=" + encodeURIComponent(version)).then(function (r) {
        if (!r.ok) { throw new Error("shard " + k + ": HTTP " + r.status); }
        return r.json();
      }).then(function (sh) {
        if (!sh || !Array.isArray(sh.chunks)) { throw new Error("shard " + k + ": bad body"); }
        if (sh.v !== version) { var e = new Error("site updated"); e.updated = true; throw e; }
        loaded[k] = sh.chunks;
        delete pending[k];
        return sh.chunks;
      });
      p.catch(function () { delete pending[k]; });
      pending[k] = p;
      return p;
    }
    return {
      /* Resolves when every chunk number in nums can be read with get(n). */
      ensure: function (nums) {
        var ks = [], seen = Object.create(null);
        nums.forEach(function (n) { var k = Math.floor(n / size); if (!seen[k]) { seen[k] = 1; ks.push(k); } });
        return Promise.all(ks.map(shard)).then(function () { return nums.length; });
      },
      get: function (n) { var sh = loaded[Math.floor(n / size)]; return sh ? sh[n % size] : null; }
    };
  }

  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) { e.className = cls; }
    if (text !== undefined) { e.textContent = text; }
    return e;
  }

  /* Split text into plain and highlighted pieces; returns DOM nodes. */
  function highlight(text, termSet) {
    var frag = document.createDocumentFragment(), last = 0, m, re = /[^\W_]+/g;
    while ((m = re.exec(text)) !== null) {
      var pieces = fold(m[0]).match(/[a-z0-9]+/g) || [];
      var hit = pieces.some(function (p) { return p.length > 1 && !stop[p] && termSet[stem(p)]; });
      if (hit) {
        if (m.index > last) { frag.appendChild(document.createTextNode(text.slice(last, m.index))); }
        frag.appendChild(el("mark", null, m[0]));
        last = m.index + m[0].length;
      }
    }
    if (last < text.length) { frag.appendChild(document.createTextNode(text.slice(last))); }
    return frag;
  }

  /* Window of `text` around index `start`: `before` characters back and `after` forward, moved to word
     boundaries. Returns the slice bounds and whether text was cut at either end. Pure: no DOM. */
  function excerptWindow(text, start, before, after) {
    var from = Math.max(0, start - before), to = Math.min(text.length, start + after);
    if (from > 0) { var sp = text.indexOf(" ", from); from = sp === -1 ? from : sp + 1; }
    if (to < text.length) { var sp2 = text.lastIndexOf(" ", to); to = sp2 > from ? sp2 : to; }
    return { from: from, to: to, head: from > 0, tail: to < text.length };
  }

  /* Split a stored citation ("Chrysostom, On the Priesthood, Book 1, sec 1") into the work and the location
     inside it, given the work name from the passage store. Falls back to the whole citation as location. */
  function citeParts(citation, work) {
    var c = String(citation || ""), w = String(work || "");
    if (w) {
      var mid = c.indexOf(", " + w + ", ");
      if (mid !== -1) { return { work: w, loc: c.slice(mid + w.length + 4) }; }
      var end = ", " + w;
      if (c.length > end.length && c.slice(-end.length) === end) { return { work: w, loc: "" }; }
    }
    return { work: "", loc: c };
  }

  /* Text placed on the clipboard by "Copy citation": the stored citation, whitespace tidied. */
  function copyText(citation) { return String(citation || "").replace(/\s+/g, " ").trim(); }

  /* Topics for the home grid: the wanted ids that exist and have passages, then the largest remaining topics, up to n. */
  function homeTopics(topics, wanted, n) {
    var byId = Object.create(null), out = [];
    topics.forEach(function (t) { if (t.count) { byId[t.id] = t; } });
    wanted.forEach(function (id) { if (byId[id] && out.indexOf(byId[id]) === -1) { out.push(byId[id]); } });
    topics.filter(function (t) { return t.count && out.indexOf(t) === -1; })
      .sort(function (a, b) { return (b.count - a.count) || (a.id < b.id ? -1 : 1); })
      .forEach(function (t) { if (out.length < n) { out.push(t); } });
    return out.slice(0, n);
  }
  var HOME_TOPICS = ["prayer", "fasting", "almsgiving", "repentance", "forgiveness", "baptism", "eucharist", "priesthood", "humility", "death", "resurrection", "scripture"];

  /* Index of the text (one passage of a chunk) that best matches the query words: most distinct words, then most
     occurrences, then the earlier text; 0 when none match. Pure. */
  function bestText(texts, terms) {
    var best = 0, bestScore = [0, 0];
    if (!terms.length) { return 0; }
    texts.forEach(function (t, i) {
      var toks = tokenize(t), distinct = 0, total = 0;
      terms.forEach(function (w) { var c = toks.filter(function (x) { return x === w; }).length; if (c) { distinct++; total += c; } });
      if (distinct > bestScore[0] || (distinct === bestScore[0] && total > bestScore[1])) { bestScore = [distinct, total]; best = i; }
    });
    return best;
  }

  /* Excerpt paragraph from the chunk's best-matching text, around the first query word found in it (or its start), query words in <mark>. */
  function snippet(rec, terms) {
    var text = rec.text[bestText(rec.text, terms)], termSet = Object.create(null), start = 0;
    terms.forEach(function (t) { termSet[t] = true; });
    if (terms.length) {
      var re = /[^\W_]+/g, m;
      while ((m = re.exec(text)) !== null) {
        var pieces = fold(m[0]).match(/[a-z0-9]+/g) || [];
        if (pieces.some(function (p) { return p.length > 1 && !stop[p] && termSet[stem(p)]; })) { start = m.index; break; }
      }
    }
    var w = excerptWindow(text, start, EXCERPT_BEFORE, EXCERPT_AFTER);
    var p = el("p", "excerpt");
    if (w.head) { p.appendChild(document.createTextNode("… ")); }
    p.appendChild(highlight(text.slice(w.from, w.to), termSet));
    if (w.tail) { p.appendChild(document.createTextNode(" …")); }
    return p;
  }

  /* The whole chunk: one paragraph per passage, query words in <mark>. */
  function fullText(rec, terms) {
    var ts = Object.create(null), box = el("div", "fulltext");
    terms.forEach(function (t) { ts[t] = true; });
    rec.text.forEach(function (t) { var p = document.createElement("p"); p.appendChild(highlight(t, ts)); box.appendChild(p); });
    return box;
  }

  var EFS = (typeof window !== "undefined" && window.EFS) || null;
  var opened = Object.create(null);

  function slug(s) { return fold(s).replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, ""); }

  /* Send a topic or source request: the shared code in request.js (one limit of 5 for every form on the page). */
  function sendRequest(raw, status, input, source) {
    if (typeof window !== "undefined" && window.EFS_REQUEST) { window.EFS_REQUEST.send(raw, status, input, source); return; }
    status.textContent = "Couldn’t send the request.";
  }

  function zeroResult(box, query) {
    var d = el("div", "state-box");
    var shown = query.length > 60 ? query.slice(0, 60) + "…" : query;
    d.appendChild(el("h2", null, "No passages found for “" + shown + "”"));
    d.appendChild(el("p", null, "No passage in the searchable volumes seems related to this. The topic may be missing, or its sources may not be in yet."));
    var p = el("p"), b = el("button", "btn", "Request this topic");
    b.type = "button";
    var st = el("span", "request-status");
    st.setAttribute("role", "status");
    b.addEventListener("click", function () { sendRequest(query, st, null, "zero-result"); });
    p.appendChild(b);
    d.appendChild(p);
    d.appendChild(st);
    box.appendChild(d);
    if (els.zeroExtra) { els.zeroExtra.hidden = false; }
  }

  /* A plain explanation box (rejected query, or filters that leave nothing). */
  function noteBox(box, text) {
    var d = el("div", "state-box");
    d.appendChild(el("p", null, text));
    box.appendChild(d);
  }

  /* The search service failed or timed out. Not a zero-result search: nothing is recorded. */
  function errorBox(box, onRetry) {
    var d = el("div", "state-box");
    d.setAttribute("role", "alert");
    d.appendChild(el("p", null, ERROR_TEXT));
    var p = el("p"), b = el("button", "btn", "Retry");
    b.type = "button";
    b.setAttribute("data-key", "retry");
    b.addEventListener("click", onRetry);
    p.appendChild(b);
    d.appendChild(p);
    box.appendChild(d);
  }

  /* One card (one chunk, already loaded). `terms` are the query words to highlight. */
  function card(n, terms, state) {
    var rec = loader.get(n), art = el("article", "card"), body = snippet(rec, terms), expanded = false, parts = citeParts(rec.citation, rec.work);
    var cite = el("p", "cite"), nameB = el("b", null, idx.authors[rec.author]);
    cite.appendChild(nameB);
    if (parts.work) { cite.appendChild(document.createTextNode(" ")); cite.appendChild(el("span", "sep", parts.work)); }
    if (parts.loc) { cite.appendChild(document.createTextNode(" ")); cite.appendChild(el("span", "sep", parts.loc)); }
    art.appendChild(cite);
    art.appendChild(body);
    var actions = el("div", "actions"), tg = el("button", "linkbtn"), lbl;
    tg.type = "button";
    tg.setAttribute("data-key", n + ":more");
    tg.setAttribute("aria-expanded", "false");
    lbl = el("span", null, "Read full passage");
    tg.appendChild(lbl);
    var chev = el("span", "chev", "▾");
    chev.setAttribute("aria-hidden", "true");
    tg.appendChild(chev);
    tg.addEventListener("click", function () {
      expanded = !expanded;
      var next;
      if (expanded) {
        next = fullText(rec, terms);
        if (!opened[n]) { opened[n] = true; if (EFS) { EFS.trackOpen(rec.id, state && topicInfo(state.topic) ? state.topic : undefined); } }
      } else {
        next = snippet(rec, terms);
      }
      art.replaceChild(next, body);
      body = next;
      lbl.textContent = expanded ? "Show less" : "Read full passage";
      tg.setAttribute("aria-expanded", String(expanded));
    });
    actions.appendChild(tg);
    var cp = el("button", "linkbtn", "Copy citation"), cpTimer = null;
    cp.type = "button";
    cp.setAttribute("aria-live", "polite");
    cp.addEventListener("click", function () {
      function flash(t) { cp.textContent = t; clearTimeout(cpTimer); cpTimer = setTimeout(function () { cp.textContent = "Copy citation"; }, 1800); }
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(copyText(rec.citation)).then(function () { flash("Copied"); }, function () { flash("Could not copy"); });
      } else { flash("Could not copy"); }
    });
    actions.appendChild(cp);
    var firstId = rec.id;
    if (state && state.q) { actions.appendChild(helpfulGroup(state.q, firstId, n)); }
    var rep = reportControl(art, firstId, state, n);
    actions.appendChild(rep.button);
    art.appendChild(actions);
    art.appendChild(rep.form);
    return art;
  }

  /* "Helpful?" with thumbs-up and thumbs-down buttons for one passage in one search. One vote per (query, passage) per page view, remembered in memory
     only, so Show more and re-renders keep the voted state. Fire and forget: "Thanks" shows even if the send fails. */
  var votes = Object.create(null);
  var shownScores = Object.create(null);  /* chunk number -> match score of the search on screen */
  var THUMB_PATHS = {
    up: ["M14 9V5a3 3 0 0 0-3-3l-4 9v11h11.28a2 2 0 0 0 2-1.7l1.38-9a2 2 0 0 0-2-2.3z", "M7 22H4a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2h3"],
    down: ["M10 15v4a3 3 0 0 0 3 3l4-9V2H5.72a2 2 0 0 0-2 1.7l-1.38 9a2 2 0 0 0 2 2.3z", "M17 2h2.67A2.31 2.31 0 0 1 22 4v7a2.31 2.31 0 0 1-2.33 2H17"]
  };
  /* Thumb icon as an inline SVG built with DOM methods only (nothing the CSP would block). */
  function thumbIcon(dir) {
    var ns = "http://www.w3.org/2000/svg", svg = document.createElementNS(ns, "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("width", "20");
    svg.setAttribute("height", "20");
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("focusable", "false");
    THUMB_PATHS[dir].forEach(function (d) {
      var path = document.createElementNS(ns, "path");
      path.setAttribute("d", d);
      svg.appendChild(path);
    });
    return svg;
  }
  function helpfulGroup(q, passageId, n) {
    var key = q + "\u0000" + passageId, g = el("span", "helpful"), note = el("span", "muted sans small");
    g.appendChild(el("span", "helpful-q", "Helpful?"));
    note.setAttribute("role", "status");
    var btns = {};
    function mark(v) {
      votes[key] = v;
      ["up", "down"].forEach(function (k) {
        btns[k].disabled = true;
        btns[k].setAttribute("aria-pressed", String(k === v));
      });
      note.textContent = "Thanks";
    }
    [["up", "Helpful"], ["down", "Not helpful"]].forEach(function (p) {
      var b = el("button", "thumb");
      b.type = "button";
      b.setAttribute("aria-label", p[1]);
      b.title = p[1];
      b.appendChild(thumbIcon(p[0]));
      b.setAttribute("data-key", "vote-" + p[0]);
      b.setAttribute("aria-pressed", "false");
      b.addEventListener("click", function () {
        if (votes[key]) { return; }
        mark(p[0]);
        if (EFS && EFS.sendFeedback) { EFS.sendFeedback(q, passageId, p[0], "c" + n, shownScores[n]); }
      });
      btns[p[0]] = b;
      g.appendChild(b);
    });
    g.appendChild(note);
    if (votes[key]) { mark(votes[key]); }
    return g;
  }

  var REPORT_REASONS = [["garbled", "Text is garbled or cut off"], ["citation", "Citation is wrong"],
    ["off-topic", "Doesn’t fit this search or topic"], ["other", "Something else"]];
  /* "Report a problem": a button that toggles a small inline form in the card (one form per card). Returns { button, form }. */
  function reportControl(art, passageId, state, n) {
    var btn = el("button", "linkbtn", "Report a problem"), form = el("form", "report-form");
    btn.type = "button";
    btn.setAttribute("data-key", "report");
    btn.setAttribute("aria-expanded", "false");
    form.hidden = true;
    form.noValidate = true;
    var fs = el("fieldset"), name = "reason-" + passageId, err = el("p", "report-error");
    fs.appendChild(el("legend", null, "What’s wrong?"));
    REPORT_REASONS.forEach(function (r) {
      var lab = el("label", "report-opt"), inp = el("input");
      inp.type = "radio"; inp.name = name; inp.value = r[0];
      lab.appendChild(inp);
      lab.appendChild(document.createTextNode(" " + r[1]));
      fs.appendChild(lab);
    });
    var dl = el("label", "report-details"), ta = el("textarea");
    ta.maxLength = 300; ta.rows = 3;
    dl.appendChild(document.createTextNode("Details (optional, no names or contact details)"));
    dl.appendChild(ta);
    err.setAttribute("role", "alert");
    var row = el("p", "report-buttons"), send = el("button", "btn", "Send"), cancel = el("button", "btn quiet", "Cancel");
    send.type = "submit"; cancel.type = "button";
    row.appendChild(send); row.appendChild(cancel);
    form.appendChild(fs); form.appendChild(dl); form.appendChild(err); form.appendChild(row);
    function setOpen(on) {
      form.hidden = !on;
      btn.setAttribute("aria-expanded", String(on));
      if (on) { var first = form.querySelector("input"); if (first) { first.focus(); } } else { err.textContent = ""; }
    }
    btn.addEventListener("click", function () { setOpen(form.hidden); });
    cancel.addEventListener("click", function () { setOpen(false); btn.focus(); });
    form.addEventListener("submit", function (ev) {
      ev.preventDefault();
      var chosen = form.querySelector("input:checked");
      if (!chosen) { err.textContent = "Choose what’s wrong"; return; }
      err.textContent = "";
      if (!EFS || !EFS.sendReport) { err.textContent = "Couldn’t send. Try again."; return; }
      send.disabled = true;
      var topic = state && topicInfo(state.topic) ? state.topic : "";
      EFS.sendReport(passageId, chosen.value, ta.value, state ? state.q : "", topic, "c" + n).then(function (ok) {
        send.disabled = false;
        if (ok) {
          var done = el("p", "request-status", "Thanks, sent.");
          done.setAttribute("role", "status");
          art.replaceChild(done, form);
          btn.disabled = true;
          btn.setAttribute("aria-expanded", "false");
        } else { err.textContent = "Couldn’t send. Try again."; }
      });
    });
    return { button: btn, form: form };
  }

  function clearResults() {
    var box = els.results;
    while (box.firstChild) { box.removeChild(box.firstChild); }
    if (els.zeroExtra) { els.zeroExtra.hidden = true; }
    if (els.suggest) { els.suggest.hidden = true; var sd = els.suggest.querySelector("details"); if (sd) { sd.open = false; } }
    els.count.textContent = "";
    return box;
  }

  var UPDATED_TEXT = "The site has been updated. Please reload.";

  /* Draw a list of chunk numbers as cards: PAGE_SIZE first, then "Show more" up to MAX_RESULTS. The button disappears when
     nothing more is left. terms: words to highlight. prepare(nums) -> Promise loads what the next cards need (the shards);
     it is optional so the pager can be tested without a network. guard() says whether this result set is still the one on
     the page: a batch that arrives after the page moved on is dropped, never drawn. firstRetry is what Retry does when the
     first batch fails. A failed batch shows the error box with Retry (an "updated" failure shows the reload note instead).
     Returns a Promise of "ok", "error", "updated" or "stale" for the first batch. */
  function drawCards(box, ids, state, terms, makeCard, prepare, guard, firstRetry) {
    makeCard = makeCard || card;
    var cards = el("div", "cards"), shown = 0, busy = false, host = null;
    var more = el("p", "show-more"), moreBtn = el("button", "btn quiet", ""), moreNote = el("span", "muted sans small");
    moreBtn.type = "button";
    moreBtn.setAttribute("data-key", "showmore");
    more.appendChild(moreBtn); more.appendChild(moreNote);
    function current() { return !guard || guard(); }
    function paint(st) {
      ids.slice(shown, st.shown).forEach(function (n) { cards.appendChild(makeCard(n, terms, state)); });
      shown = st.shown;
      if (shown && els.suggest) { els.suggest.hidden = false; }  /* at least one result: offer the request form at the end */
      if (st.hasMore) {
        moreBtn.textContent = "Show more";
        moreNote.textContent = "Showing " + shown + " of " + st.cap;
        more.hidden = false;
      } else { more.hidden = true; }
    }
    function clearHost() { if (host) { while (host.firstChild) { host.removeChild(host.firstChild); } } }
    function fail(err, upto, retry) {
      if (!host) { host = el("div"); box.appendChild(host); }
      clearHost();
      if (err && err.updated) { noteBox(host, UPDATED_TEXT); return "updated"; }
      errorBox(host, retry || function () { clearHost(); draw(upto); });
      return "error";
    }
    function draw(upto, retry) {
      var st = pagerState(ids.length, upto);
      if (!prepare) { paint(st); return Promise.resolve("ok"); }
      if (busy) { return Promise.resolve("stale"); }
      busy = true; moreBtn.disabled = true;
      return prepare(ids.slice(shown, st.shown)).then(function () {
        busy = false; moreBtn.disabled = false;
        if (!current()) { return "stale"; }
        clearHost();
        paint(st);
        return "ok";
      }, function (err) {
        busy = false; moreBtn.disabled = false;
        if (!current()) { return "stale"; }
        return fail(err, upto, retry);
      });
    }
    moreBtn.addEventListener("click", function () { draw(pagerState(ids.length, shown).nextShown); });
    if (!ids.length) { return Promise.resolve("ok"); }
    box.appendChild(cards); box.appendChild(more);
    return draw(PAGE_SIZE, firstRetry); /* if the first batch fails, Retry runs the whole search again (it counts once it succeeds) */
  }

  function topicInfo(topic) { return topic ? idx.topics.filter(function (t) { return t.id === topic; })[0] || null : null; }
  function topicNote(box, info) {
    var note = el("p", "notice");
    note.appendChild(document.createTextNode("Topic: " + info.name + ". " + info.definition + " "));
    var a = el("a", null, "Side-by-side view");
    a.href = "topics/" + encodeURIComponent(info.id);
    note.appendChild(a);
    box.appendChild(note);
  }
  function authorIndex(state) {
    var i = state.author === "" ? null : idx.authors.indexOf(state.author);
    return i === -1 ? null : i;
  }

  /* The shared tail of both views: draw `nums` as cards, loading the shards they need. Resolves to the first batch's status. */
  function showCards(box, nums, state, terms, mine, retry) {
    return drawCards(box, nums, state, terms, null, function (batch) { return loader.ensure(batch); }, function () { return mine === runSeq; }, retry);
  }

  /* The editorial rules from /api/rules ({hide, topic_hide, topic_pin}, chunk numbers), fetched once per page load. Any failure
     leaves none, and the page never waits on it for more than the fetch itself. */
  var RULES_URL = "/api/rules", siteRules = null;
  function loadSiteRules() {
    return new Promise(function (resolve) {
      var timer = setTimeout(resolve, 1500);  /* a slow answer never holds the page back; it applies from the next render on */
      try {
        fetch(RULES_URL).then(function (r) { return r.ok ? r.json() : null; })
          .then(function (b) { siteRules = b && typeof b === "object" ? b : null; }, function () { siteRules = null; })
          .then(function () { clearTimeout(timer); resolve(); });
      } catch (e) { clearTimeout(timer); resolve(); }
    });
  }
  /* The chunk numbers of a topic for browsing (no query): everywhere-hides and this topic's hides dropped, this topic's pins
     first (those that pass the author filter and name a real chunk, 0 to chunks - 1), the rest in the stored order. keep(n) is the author filter or null. */
  function browseIds(topicPassages, topic, keep, rules, chunks) {
    var base = Object.prototype.hasOwnProperty.call(topicPassages, topic) ? topicPassages[topic] : [];
    var r = rules || {}, hide = {}, pins = [];
    (Array.isArray(r.hide) ? r.hide : []).forEach(function (n) { hide[n] = true; });
    ((r.topic_hide && Array.isArray(r.topic_hide[topic])) ? r.topic_hide[topic] : []).forEach(function (n) { hide[n] = true; });
    ((r.topic_pin && Array.isArray(r.topic_pin[topic])) ? r.topic_pin[topic] : []).forEach(function (n) {
      if (typeof n === "number" && n % 1 === 0 && n >= 0 && (chunks === undefined || n < chunks) && !hide[n] && pins.indexOf(n) === -1 && (!keep || keep(n))) { pins.push(n); }
    });
    var rest = base.filter(function (n) { return !hide[n] && pins.indexOf(n) === -1 && (!keep || keep(n)); });
    return pins.concat(rest);
  }

  /* No query: a topic alone lists the chunks filed under it (best first, not a search); the author filter uses author_runs.
     Nothing selected shows a prompt. Resolves to { status: "browse" | "prompt" | "error" | "updated" | "stale", total }. */
  function renderBrowse(state, mine, retry) {
    var box = clearResults(), info = topicInfo(state.topic);
    shownScores = Object.create(null);
    drawTopics(null);
    if (!info) {
      box.appendChild(el("p", "muted sans", "Type a question or a phrase, or pick a topic from the topics on the home page."));
      return Promise.resolve({ status: "prompt", total: 0 });
    }
    var a = authorIndex(state);
    var ids = browseIds(idx.topic_passages, state.topic, a === null ? null : function (n) { return authorOf(idx.author_runs, n) === a; }, siteRules, idx.chunks);
    els.count.textContent = ids.length ? countLine(ids.length, "", info.name) : "";
    topicNote(box, info);
    if (!ids.length) {
      box.appendChild(el("p", "muted sans", "No passages in this topic by that author. Try another author or topic."));
      return Promise.resolve({ status: "browse", total: 0 });
    }
    return showCards(box, ids, state, [], mine, retry).then(function (st) { return { status: st === "ok" ? "browse" : st, total: ids.length }; });
  }

  /* Draw the semantic answer. res: { nums } (chunk numbers best first, already filtered by the server), { updated: true } when
     the server's corpus version is not the page's, or null on failure. Resolves to { status: "ok" | "empty" | "error" |
     "updated" | "stale", total }. */
  function renderSemantic(state, res, mine, onRetry) {
    var box = clearResults();
    if (resultState(res && !res.updated ? res.nums : null) === "error") {
      drawTopics(null);
      if (res && res.updated) { noteBox(box, UPDATED_TEXT); return Promise.resolve({ status: "updated", total: -1 }); }
      errorBox(box, onRetry);
      return Promise.resolve({ status: "error", total: -1 });
    }
    var ids = res.nums, info = topicInfo(state.topic);
    shownScores = res.scores || Object.create(null);
    if (info) { topicNote(box, info); }
    drawTopics(ids.length ? facetNums(state, res) : null);
    if (!ids.length) {
      if (info || authorIndex(state) !== null) { noteBox(box, "No passages related to this search are in the author or topic you chose. Clear a filter to see more."); }
      else { zeroResult(box, state.q); }
      return Promise.resolve({ status: "empty", total: 0 });
    }
    els.count.textContent = countLine(ids.length, state.q, info ? info.name : "");
    return showCards(box, ids, state, unique(tokenize(state.q)), mine, onRetry).then(function (st) {
      return { status: st === "ok" ? "ok" : st, total: st === "ok" ? ids.length : -1 };
    });
  }

  function readState() {
    var p = new URLSearchParams(location.search);
    if (!location.search && location.hash.length > 1) { p = new URLSearchParams(location.hash.replace(/^#/, "")); }  /* old links */
    return { q: p.get("q") || "", topic: p.get("topic") || "", author: p.get("author") || "" };
  }
  function stateUrl(s) {
    var p = new URLSearchParams();
    if (s.q) { p.set("q", s.q); }
    if (s.topic) { p.set("topic", s.topic); }
    if (s.author) { p.set("author", s.author); }
    var qs = p.toString();
    return location.pathname + (qs ? "?" + qs : "");
  }
  /* Idle settles replace the entry; an explicit submit or filter click adds one. */
  function writeState(s, push) {
    var url = stateUrl(s);
    if (url === location.pathname + location.search && !location.hash) { return; }
    history[push ? "pushState" : "replaceState"](null, "", url);
  }
  function current() {
    return { q: els.q.value.trim(), topic: els.topicSel, author: els.author.value };
  }

  var semCache = Object.create(null), semPending = Object.create(null), runSeq = 0;
  /* The filters sent with a query: the author's name and the topic id, "" when not chosen or not known. */
  function filtersOf(s) { return { author: authorIndex(s) === null ? "" : s.author, topic: topicInfo(s.topic) ? s.topic : "" }; }
  function semKey(s) { var f = filtersOf(s); return s.q + "|" + f.author + "|" + f.topic; }
  /* The answer for a query and its filters from /api/semantic, cached per query|author|topic for the visit (successes only,
     so a failed search is asked again on Retry or the next search). Resolves to { nums } (chunk numbers, the server's order
     kept), { updated: true } when the server's corpus version v is not the page's (a deploy happened while it was open), or
     null on any failure. A second call for the same key while one is in flight reuses it. */
  function semanticFor(s) {
    var key = semKey(s);
    if (semCache[key]) { return Promise.resolve(semCache[key]); }
    if (semPending[key]) { return semPending[key]; }
    semPending[key] = fetchSemantic(s.q, function (u, o) { return fetch(u, o); }, SEMANTIC_TIMEOUT_MS, filtersOf(s)).then(function (res) {
      delete semPending[key];
      if (!res) { return null; }
      if (res.v !== idx.v) { return { updated: true }; }  /* not cached: a reload fixes it */
      var nums = [], scores = Object.create(null);
      res.ids.forEach(function (id, i) {
        var n = chunkNumber(id, idx.chunks);
        if (n === -1) { return; }
        nums.push(n);
        if (typeof res.scores[i] === "number") { scores[n] = res.scores[i]; }  /* the match score kept beside the chunk, sent with a vote */
      });
      semCache[key] = { nums: nums, scores: scores };
      return semCache[key];
    });
    return semPending[key];
  }

  function showPending(on) {
    var p = els.pending;
    if (!p) { return; }
    while (p.firstChild) { p.removeChild(p.firstChild); }
    if (!on) { return; }
    var spin = el("span", "spin"), line = el("div", "status-line");
    spin.setAttribute("aria-hidden", "true");
    line.appendChild(spin);
    line.appendChild(el("span", null, "Finding passages…"));
    p.appendChild(line);
    for (var i = 0; i < 3; i++) {
      var sk = el("div", "skeleton");
      sk.setAttribute("aria-hidden", "true");
      for (var j = 0; j < 4; j++) { sk.appendChild(document.createElement("i")); }
      p.appendChild(sk);
    }
  }

  var flow = null;
  /* Show the page for the current state. Resolves to { status, total }: "ok" or "empty" (a real answer, total is the
     count), "error" (the service or a shard failed: not a search result), "updated" (the site was deployed while the page
     was open), "rejected" (the query was not sent), "browse" or "prompt" (no query), or "stale" (a newer run took over;
     nothing was drawn). Every await is followed by a check that this run is still the newest. */
  function run() {
    var s = current(), mine = ++runSeq, problem;
    showPending(false);
    updateFilterCount();
    setView(s);
    function retry() { if (flow) { flow.retry(); } }
    if (!s.q) { return renderBrowse(s, mine, retry); }
    problem = queryProblem(s.q, EFS && EFS.isSensitive);
    if (problem) {
      drawTopics(null);
      noteBox(clearResults(), PROBLEM_TEXT[problem]);
      return Promise.resolve({ status: "rejected", total: -1 });
    }
    if (semCache[semKey(s)]) { return renderSemantic(s, semCache[semKey(s)], mine, retry); }
    clearResults();
    showPending(true);
    return semanticFor(s).then(function (res) {
      if (mine !== runSeq) { return { status: "stale", total: -1 }; }
      showPending(false);
      return renderSemantic(s, res, mine, retry);
    });
  }

  /* Decides when a search counts. Typing sends nothing. A search (the /api/semantic call and one analytics event)
     happens once per settled query: on Enter, on a filter click, on page load with a query, or after the input has
     been idle `delay` ms (3+ characters). The event is sent only when the answer arrives, is current, and is a real
     result (ok or empty), never for an error, a rejected query or a stale answer, and not twice for the same
     query and filters. deps: current(), write(state, push), run() -> Promise<{status, total}>,
     track(q, total), recordable(q) -> bool, setTimer/clearTimer (injectable for tests), delay. */
  function makeSearchFlow(deps) {
    var last = "", timer = null, seq = 0, delay = deps.delay || 1500;
    var setT = deps.setTimer || function (f, ms) { return setTimeout(f, ms); };
    var clearT = deps.clearTimer || function (t) { clearTimeout(t); };
    function cancel() { if (timer !== null) { clearT(timer); timer = null; } }
    function settle(push) {
      var s = deps.current(), mine = ++seq;
      deps.write(s, !!push);
      return deps.run().then(function (out) {
        if (mine !== seq || !out || (out.status !== "ok" && out.status !== "empty")) { return out; }
        if (s.q && deps.recordable(s.q)) {
          var key = s.q + "|" + s.topic + "|" + s.author;
          if (key !== last) { last = key; deps.track(s.q, out.total); }
        }
        return out;
      });
    }
    return {
      input: function () {
        cancel();
        var s = deps.current();
        if (!s.q) { settle(false); return; }  /* cleared box: back to the prompt or topic list, no API call */
        if (s.q.length >= 3) { timer = setT(function () { timer = null; settle(false); }, delay); }
      },
      submit: function () { cancel(); return settle(true); },
      filter: function () { cancel(); return settle(true); },
      load: function () { cancel(); return settle(false); },
      retry: function () { cancel(); return settle(false); },
      /* back/forward: redraw without recording a search */
      restore: function () { cancel(); ++seq; return deps.run(); },
      cancel: cancel
    };
  }

  function applyState(s) {
    els.q.value = s.q; els.topicSel = s.topic; els.author.value = s.author;
    if (els.author.value !== s.author) { els.author.value = ""; }
  }

  var TOPICS_SHOWN = 8;
  /* chunk number -> topic ids, inverted once from site.json's topic_passages (the same lists the topic pages and the topic filter use). */
  var topicsByChunk = null;
  function chunkTopics() {
    if (!topicsByChunk) {
      topicsByChunk = Object.create(null);
      Object.keys(idx.topic_passages).forEach(function (t) {
        idx.topic_passages[t].forEach(function (n) { (topicsByChunk[n] = topicsByChunk[n] || []).push(t); });
      });
    }
    return topicsByChunk;
  }
  /* The topics of a result set: [{ id, name, count }] where count is how many of the chunks `nums` are filed under the topic,
     most first, then by name. byChunk is chunk number -> topic ids; topics is the site's topic list (id, name). */
  function facetTopics(nums, byChunk, topics) {
    var counts = Object.create(null), names = Object.create(null), out = [];
    topics.forEach(function (t) { names[t.id] = t.name; });
    nums.forEach(function (n) { (byChunk[n] || []).forEach(function (t) { counts[t] = (counts[t] || 0) + 1; }); });
    Object.keys(counts).forEach(function (t) { out.push({ id: t, name: names[t] || t, count: counts[t] }); });
    return out.sort(function (a, b) { return (b.count - a.count) || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0); });
  }
  /* The chunks whose topics the rail counts: the unfiltered answer to this query (and author) when a topic is chosen and that
     answer is cached, so the other topics stay offered; otherwise the answer on screen. */
  function facetNums(state, res) {
    if (state.topic) {
      var base = semCache[semKey({ q: state.q, topic: "", author: state.author })];
      if (base && base.nums) { return base.nums.slice(0, MAX_RESULTS); }
    }
    return res && res.nums ? res.nums.slice(0, MAX_RESULTS) : null;
  }
  function updateFilterCount() {
    var n = (els.topicSel ? 1 : 0) + (els.author.value ? 1 : 0);
    els.filterN.textContent = String(n);
    els.filterN.hidden = !n;
  }
  /* "Topics in these results": the topics of the chunks `nums` (null: no result set, so only a chosen topic is shown), with
     counts. The chosen topic is always listed and can be cleared; the section is hidden when there is nothing to show. */
  function drawTopics(nums) {
    var ul = els.topicList, facets = nums ? facetTopics(nums, chunkTopics(), idx.topics) : [], list, sel = null;
    els.facetNums = nums;
    while (ul.firstChild) { ul.removeChild(ul.firstChild); }
    var info = topicInfo(els.topicSel);
    if (info) {
      sel = facets.filter(function (t) { return t.id === info.id; })[0] || { id: info.id, name: info.name, count: null };
      if (facets.indexOf(sel) === -1) { facets.unshift(sel); }
    }
    els.topicFieldset.hidden = !facets.length;
    list = els.topicsOpen ? facets : facets.slice(0, TOPICS_SHOWN);
    if (sel && list.indexOf(sel) === -1) { list.unshift(sel); }
    ul.className = "topic-list" + (els.topicsOpen ? " all" : "");
    list.forEach(function (t) {
      var li = document.createElement("li"), b = el("button", null, t.name + (t.count === null ? "" : " (" + t.count + ")"));
      b.type = "button";
      b.setAttribute("aria-pressed", String(els.topicSel === t.id));
      b.setAttribute("data-topic", t.id);
      b.addEventListener("click", function () {
        els.topicSel = els.topicSel === t.id ? "" : t.id;
        if (els.topicSel) { if (EFS) { EFS.trackFilter("topic", t.id); } }
        els.refocus = t.id;
        flow.filter();
      });
      li.appendChild(b);
      ul.appendChild(li);
    });
    els.topicToggle.hidden = facets.length <= TOPICS_SHOWN;
    els.topicToggle.textContent = els.topicsOpen ? "Show fewer" : "Show " + (facets.length - TOPICS_SHOWN) + " more";
    els.topicToggle.setAttribute("aria-expanded", String(!!els.topicsOpen));
    els.topicClear.hidden = !sel;
    if (els.refocus) {
      var again = ul.querySelector('[data-topic="' + els.refocus + '"]');
      els.refocus = "";
      if (again) { again.focus({ preventScroll: true }); }
    }
    updateFilterCount();
  }

  /* Home layout (hero, topic grid) when there is neither a query nor a topic; the results layout otherwise. */
  function setView(s) {
    document.body.setAttribute("data-view", s.q || s.topic ? "results" : "home");
  }

  /* Fill the home page from the loaded data: the topic grid, the all-topics link and the sources note. */
  function drawHome() {
    var grid = document.getElementById("topic-grid"), shown = homeTopics(idx.topics, HOME_TOPICS, 12);
    shown.forEach(function (t) {
      var li = document.createElement("li"), a = el("a");
      a.href = "topics/" + encodeURIComponent(t.id);
      a.appendChild(el("span", "t-name", t.name));
      a.appendChild(el("span", "t-def", t.definition));
      li.appendChild(a);
      grid.appendChild(li);
    });
    var linked = idx.topics.filter(function (t) { return t.count; }).length;
    document.getElementById("all-topics").textContent = "All " + linked + " topics →";
    var note = document.getElementById("source-note");
    while (note.firstChild) { note.removeChild(note.firstChild); }
    note.appendChild(document.createTextNode("Searches " + idx.volumes + (idx.volumes === 1 ? " volume" : " volumes") + " of public-domain translations (" +
      idx.count.toLocaleString("en-US") + " passages by " + idx.authors.length + " authors). "));
    var a2 = el("a", null, "See Sources");
    a2.href = "sources";
    note.appendChild(a2);
    note.appendChild(document.createTextNode("."));
  }

  function init() {
    els.q = document.getElementById("q");
    els.author = document.getElementById("author");
    els.results = document.getElementById("results");
    els.topicList = document.getElementById("topic-list");
    els.topicSel = "";
    els.count = document.getElementById("count");
    els.zeroExtra = document.getElementById("zero-extra");
    els.suggest = document.getElementById("results-suggest");
    els.topicToggle = document.getElementById("topic-toggle");
    els.topicFieldset = document.getElementById("topic-fieldset");
    els.topicClear = document.getElementById("topic-clear");
    els.filterN = document.getElementById("filter-n");
    els.filters = document.getElementById("filters");
    els.pending = el("div", "sem-pending");
    els.pending.setAttribute("role", "status");
    els.results.parentNode.insertBefore(els.pending, els.results.nextSibling);
    flow = makeSearchFlow({
      current: current, write: writeState, run: run,
      recordable: function (q) { return !!(EFS && EFS.analyticsText(q, EFS.MAX_QUERY)); },
      track: function (q, total) { EFS.trackSearch(q, total); }
    });
    fetch("data/site.json").then(function (r) { return r.json(); })
      .then(function (site) {
        idx = site;
        loader = makeShardLoader(function (u) { return fetch(u); }, idx.shard, idx.v);
        stop = Object.create(null);
        idx.stopwords.forEach(function (w) { stop[w] = true; });
        document.getElementById("site-name").textContent = idx.name;
        drawHome();
        idx.authors.forEach(function (a) {
          var o = document.createElement("option"); o.value = a; o.textContent = a; els.author.appendChild(o);
        });
        applyState(readState());
        els.topicToggle.addEventListener("click", function () { els.topicsOpen = !els.topicsOpen; drawTopics(els.facetNums || null); });
        els.topicClear.addEventListener("click", function () {
          els.topicSel = "";
          els.refocus = "";
          flow.filter();
        });
        var mq = window.matchMedia ? window.matchMedia("(min-width: 54rem)") : null;
        if (mq) {
          els.filters.open = mq.matches || !!(els.topicSel || els.author.value);
          mq.addEventListener("change", function () { if (mq.matches) { els.filters.open = true; } });
        }
        document.getElementById("search-form").addEventListener("submit", function (e) {
          e.preventDefault();
          flow.submit();
        });
        els.q.addEventListener("input", function () {
          flow.input();
        });
        els.author.addEventListener("change", function () {
          if (els.author.value) { if (EFS) { EFS.trackFilter("author", slug(els.author.value)); } }
          flow.filter();
        });
        window.addEventListener("popstate", function () {
          applyState(readState());
          flow.restore();
        });
        var first = readState(), rulesP = loadSiteRules();
        /* A topic that arrives in the address (a shared link) counts once as a topic choice; a click is counted in drawTopics. */
        if (first.topic && topicInfo(first.topic) && EFS) { EFS.trackFilter("topic", first.topic); }
        /* Only a topic opened without a query needs the rules for its first draw; everything else starts at once. */
        if (!first.q && first.topic) { rulesP.then(function () { flow.load(); }); } else { flow.load(); }
      })
      .catch(function () {
        document.body.setAttribute("data-view", "results");
        els.results.textContent = "Could not load the site data. Serve this folder over HTTP (python -m http.server -d site).";
      });
  }
  if (typeof document !== "undefined") { document.addEventListener("DOMContentLoaded", init); }
  if (typeof module !== "undefined") {
    module.exports = {
      makeSearchFlow: makeSearchFlow, facetTopics: facetTopics, fold: fold, stem: stem, fetchSemantic: fetchSemantic,
      queryProblem: queryProblem, resultState: resultState, countLine: countLine, pagerState: pagerState, drawCardsForTest: drawCards, cleanQuery: cleanQuery,
      makeShardLoader: makeShardLoader, browseIds: browseIds, semanticUrl: semanticUrl, chunkNumber: chunkNumber, authorOf: authorOf, bestText: bestText,
      QUERY_LIMITS: { min: MIN_QUERY_CHARS, max: MAX_QUERY_CHARS }, PROBLEM_TEXT: PROBLEM_TEXT, ERROR_TEXT: ERROR_TEXT,
      excerptWindow: excerptWindow, citeParts: citeParts, copyText: copyText, homeTopics: homeTopics,
      tokenizeWith: function (t, s) { stop = Object.create(null); s.forEach(function (w) { stop[w] = true; }); return tokenize(t); }
    };
  }
})();
