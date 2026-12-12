/* Browser search: by meaning only. A query goes to /api/semantic (Workers AI + Vectorize), which returns passage
   ids ranked by similarity. This file looks those ids up in data/passages.json, applies the author and topic
   filters, and draws the cards. There is no word-matching engine here: the fold/stem/stopword code below only
   decides which query words to highlight inside an excerpt. Stopwords, authors and topics come from
   data/site.json (written by fsearch/index.py). All page text is inserted with textContent / createTextNode,
   never as HTML strings. */
(function () {
  "use strict";
  var PAGE_SIZE = 10, EXCERPT_BEFORE = 110, EXCERPT_AFTER = 230;
  var SEMANTIC_TIMEOUT_MS = 6000;
  /* The server rejects queries outside these bounds (embedding.json, checked by a test). */
  var MIN_QUERY_CHARS = 2, MAX_QUERY_CHARS = 200;
  var idx = null, store = null, stop = null;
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
  /* The line above the results. topicName is the selected topic's name or "". */
  function countLine(total, q, topicName) {
    var line = total + (total === 1 ? " passage" : " passages");
    if (q) { line += " related to “" + (q.length > 80 ? q.slice(0, 80) + "…" : q) + "”"; }
    if (topicName) { line += q ? " in " + topicName : " on " + topicName; }
    return line;
  }

  /* Ask /api/semantic. Resolves to an array of passage ids, or null on any failure (network, 4xx/5xx incl. 429, timeout, bad body). */
  function fetchSemantic(q, fetchFn, timeoutMs) {
    return new Promise(function (resolve) {
      var ctl = typeof AbortController !== "undefined" ? new AbortController() : null;
      var timer = setTimeout(function () { if (ctl) { ctl.abort(); } resolve(null); }, timeoutMs);
      function finish(v) { clearTimeout(timer); resolve(v); }
      try {
        fetchFn("/api/semantic?q=" + encodeURIComponent(q), ctl ? { signal: ctl.signal } : {})
          .then(function (r) { return r.ok ? r.json() : null; })
          .then(function (b) { finish(b && Array.isArray(b.ids) ? b.ids : null); })
          .catch(function () { finish(null); });
      } catch (e) { finish(null); }
    });
  }

  /* Passages allowed by the topic filter (union of keyword and meaning tags) and the author filter, or null for none. */
  function allowedSet(topic, authorIdx) {
    var allowed = null, i;
    if (topic) {
      allowed = Object.create(null);
      (Object.prototype.hasOwnProperty.call(idx.topic_passages, topic) ? idx.topic_passages[topic] : []).forEach(function (n) { allowed[n] = true; });
    }
    if (authorIdx !== null) {
      var byAuthor = Object.create(null);
      for (i = 0; i < store.author.length; i++) { if (store.author[i] === authorIdx) { byAuthor[i] = true; } }
      if (allowed) { Object.keys(allowed).forEach(function (k) { if (!byAuthor[k]) { delete allowed[k]; } }); }
      else { allowed = byAuthor; }
    }
    return allowed;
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

  /* Number of distinct volumes in the passage store (the passage id starts with the volume code before ":"). */
  function volumeCount(ids) {
    var seen = Object.create(null), n = 0;
    ids.forEach(function (id) { var v = String(id).split(":")[0]; if (!seen[v]) { seen[v] = 1; n++; } });
    return n;
  }

  /* "A", "A and B", "A, B and C". */
  function joinNames(list) {
    if (list.length < 2) { return list.join(""); }
    return list.slice(0, -1).join(", ") + " and " + list[list.length - 1];
  }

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

  /* Excerpt paragraph around the first query word found in the passage (or the start), query words in <mark>. */
  function snippet(n, terms) {
    var text = store.text[n], termSet = Object.create(null), start = 0;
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

  var EFS = (typeof window !== "undefined" && window.EFS) || null;
  var opened = Object.create(null), requestsSent = 0, MAX_REQUESTS = 5;

  function slug(s) { return fold(s).replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, ""); }

  /* Send a topic or source request to /api/request. Reports the outcome in `status`;
     "noted" is shown only after the server answers 2xx. */
  function sendRequest(raw, status, input, source) {
    var text = raw.replace(/\s+/g, " ").trim();
    while (status.firstChild) { status.removeChild(status.firstChild); }
    if (!text) { return; }
    if (text.length > 120) { text = text.slice(0, 120).trim(); }
    if (requestsSent >= MAX_REQUESTS) {
      status.textContent = "That is enough requests for one visit. Thank you.";
      return;
    }
    requestsSent++;
    var sent = EFS ? EFS.sendRequest(raw, source) : Promise.resolve(false);
    sent.then(function (ok) {
      while (status.firstChild) { status.removeChild(status.firstChild); }
      if (ok) {
        status.textContent = "Thanks, request noted.";
        if (input) { input.value = ""; }
      } else {
        status.appendChild(document.createTextNode("Couldn’t send the request. "));
        var a = el("a", null, "Open a pre-filled request on GitHub");
        a.href = EFS ? EFS.issueLink(text) : "#";
        a.target = "_blank";
        a.rel = "noopener";
        status.appendChild(a);
      }
    });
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

  /* Where the topic tag on a passage came from: keyword cues, meaning (embedding), or both. */
  var tagSets = Object.create(null);
  function tagSource(topic, n) {
    if (!tagSets[topic]) {
      var k = Object.create(null), m = Object.create(null);
      (idx.topic_keyword && idx.topic_keyword[topic] || []).forEach(function (x) { k[x] = true; });
      (idx.topic_semantic && idx.topic_semantic[topic] || []).forEach(function (x) { m[x] = true; });
      tagSets[topic] = { k: k, m: m };
    }
    var t = tagSets[topic];
    return t.k[n] && t.m[n] ? "topic tag: keywords and meaning" : t.m[n] ? "topic tag: by meaning" : t.k[n] ? "topic tag: keywords" : "";
  }

  /* One passage card. `terms` are the query words to highlight, `tagSrc` the topic-tag source (may be empty). */
  function card(n, terms, tagSrc) {
    var art = el("article", "card"), body = snippet(n, terms), expanded = false, parts = citeParts(store.citation[n], store.work[n]);
    var cite = el("p", "cite"), nameB = el("b", null, idx.authors[store.author[n]]);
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
        var ts = Object.create(null);
        terms.forEach(function (t) { ts[t] = true; });
        next = el("p", "fulltext");
        next.appendChild(highlight(store.text[n], ts));
        if (!opened[n]) { opened[n] = true; if (EFS) { EFS.trackOpen(store.id[n]); } }
      } else {
        next = snippet(n, terms);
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
        navigator.clipboard.writeText(copyText(store.citation[n])).then(function () { flash("Copied"); }, function () { flash("Could not copy"); });
      } else { flash("Could not copy"); }
    });
    actions.appendChild(cp);
    if (tagSrc) {
      var badges = el("span", "badges");
      badges.appendChild(el("span", "badge", tagSrc.charAt(0).toUpperCase() + tagSrc.slice(1)));
      actions.appendChild(badges);
    }
    art.appendChild(actions);
    return art;
  }

  function clearResults() {
    var box = els.results;
    while (box.firstChild) { box.removeChild(box.firstChild); }
    if (els.zeroExtra) { els.zeroExtra.hidden = true; }
    els.count.textContent = "";
    return box;
  }

  /* Draw a list of passage numbers (already filtered) as cards with show-more paging. terms: words to highlight. */
  function drawCards(box, ids, state, terms) {
    var cards = el("div", "cards"), shown = 0, more = el("p", "show-more"), moreBtn = el("button", "btn quiet", ""), moreNote = el("span", "muted sans small");
    moreBtn.type = "button";
    moreBtn.setAttribute("data-key", "showmore");
    more.appendChild(moreBtn); more.appendChild(moreNote);
    function draw(upto) {
      ids.slice(shown, upto).forEach(function (n) {
        cards.appendChild(card(n, terms, state.topic ? tagSource(state.topic, n) : ""));
      });
      shown = Math.min(upto, ids.length);
      if (shown < ids.length) {
        moreBtn.textContent = "Show " + Math.min(PAGE_SIZE, ids.length - shown) + " more";
        moreNote.textContent = "Showing " + shown + " of " + ids.length;
        more.hidden = false;
      } else { more.hidden = true; }
    }
    moreBtn.addEventListener("click", function () { draw(shown + PAGE_SIZE); });
    if (ids.length) { box.appendChild(cards); box.appendChild(more); draw(PAGE_SIZE); }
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

  /* No query: a topic alone lists the passages filed under it (tag order, not a search); nothing selected shows a prompt.
     Returns the number listed, or -1 for the prompt. */
  function renderBrowse(state) {
    var box = clearResults(), info = topicInfo(state.topic);
    if (!info) {
      box.appendChild(el("p", "muted sans", "Type a question or a phrase, or pick a topic in Filters."));
      return -1;
    }
    var allowed = allowedSet(state.topic, authorIndex(state));
    var ids = (Object.prototype.hasOwnProperty.call(idx.topic_passages, state.topic) ? idx.topic_passages[state.topic] : [])
      .filter(function (n) { return !allowed || allowed[n]; });
    els.count.textContent = ids.length ? countLine(ids.length, "", info.name) + "." : "";
    topicNote(box, info);
    if (ids.length) { drawCards(box, ids, state, []); }
    else { box.appendChild(el("p", "muted sans", "No passages in this topic by that author. Try another author or topic.")); }
    return ids.length;
  }

  /* Draw the semantic answer: nums are passage numbers best first (live volumes only), null on failure.
     Returns { status: "ok" | "empty" | "error", total }. */
  function renderSemantic(state, nums, onRetry) {
    var box = clearResults();
    if (resultState(nums) === "error") { errorBox(box, onRetry); return { status: "error", total: -1 }; }
    var allowed = allowedSet(state.topic, authorIndex(state));
    var ids = nums.filter(function (n) { return !allowed || allowed[n]; });
    var info = topicInfo(state.topic);
    if (info) { topicNote(box, info); }
    if (!ids.length) {
      if (nums.length) { noteBox(box, "None of the passages related to this search are in the author or topic you chose. Clear a filter to see them."); }
      else { zeroResult(box, state.q); }
      return { status: "empty", total: 0 };
    }
    els.count.textContent = countLine(ids.length, state.q, info ? info.name : "");
    drawCards(box, ids, state, unique(tokenize(state.q)));
    return { status: "ok", total: ids.length };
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

  var semCache = Object.create(null), semPending = Object.create(null), runSeq = 0, idIndex = null;
  /* Passage numbers for a query from /api/semantic, cached per query for the visit (successes only, so a failed
     query is asked again on Retry or the next search). Null on any failure. A second call for the same query
     while one is in flight (a filter click) reuses it. */
  function semanticFor(q) {
    if (semCache[q]) { return Promise.resolve(semCache[q]); }
    if (semPending[q]) { return semPending[q]; }
    semPending[q] = fetchSemantic(q, function (u, o) { return fetch(u, o); }, SEMANTIC_TIMEOUT_MS).then(function (ids) {
      delete semPending[q];
      if (!ids) { return null; }
      if (!idIndex) { idIndex = Object.create(null); store.id.forEach(function (id, n) { idIndex[id] = n; }); }
      var nums = [];  /* only passages that exist in the live volumes; the server's order (best first) is kept */
      ids.forEach(function (id) { if (Object.prototype.hasOwnProperty.call(idIndex, id)) { nums.push(idIndex[id]); } });
      semCache[q] = nums;
      return nums;
    });
    return semPending[q];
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
     count after filters), "error" (the service failed: not a search result), "rejected" (the query was not sent),
     "browse" or "prompt" (no query), or "stale" (a newer run took over; nothing was drawn). */
  function run() {
    var s = current(), mine = ++runSeq, problem;
    showPending(false);
    drawTopics();
    setView(s);
    if (!s.q) { return Promise.resolve({ status: renderBrowse(s) < 0 ? "prompt" : "browse", total: 0 }); }
    problem = queryProblem(s.q, EFS && EFS.isSensitive);
    if (problem) {
      noteBox(clearResults(), PROBLEM_TEXT[problem]);
      return Promise.resolve({ status: "rejected", total: -1 });
    }
    function retry() { if (flow) { flow.retry(); } }
    if (semCache[s.q]) { return Promise.resolve(renderSemantic(s, semCache[s.q], retry)); }
    clearResults();
    showPending(true);
    return semanticFor(s.q).then(function (nums) {
      if (mine !== runSeq) { return { status: "stale", total: -1 }; }
      showPending(false);
      return renderSemantic(s, nums, retry);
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
  /* Topic filter in the rail: the selected topic and the largest topics, or all of them (A to Z) when expanded. */
  function drawTopics() {
    var ul = els.topicList, all = idx.topics.filter(function (t) { return t.count; }), list;
    while (ul.firstChild) { ul.removeChild(ul.firstChild); }
    if (els.topicsOpen) {
      list = all.slice().sort(function (a, b) { return a.name < b.name ? -1 : a.name > b.name ? 1 : 0; });
    } else {
      list = all.slice().sort(function (a, b) { return (b.count - a.count) || (a.id < b.id ? -1 : 1); }).slice(0, TOPICS_SHOWN);
      var sel = all.filter(function (t) { return t.id === els.topicSel; })[0];
      if (sel && list.indexOf(sel) === -1) { list.unshift(sel); }
    }
    ul.className = "topic-list" + (els.topicsOpen ? " all" : "");
    list.forEach(function (t) {
      var li = document.createElement("li"), b = el("button", null, t.name + " ");
      b.type = "button";
      b.setAttribute("aria-pressed", String(els.topicSel === t.id));
      b.setAttribute("data-topic", t.id);
      b.appendChild(el("span", "ct", String(t.count)));
      b.addEventListener("click", function () {
        els.topicSel = els.topicSel === t.id ? "" : t.id;
        if (els.topicSel) { if (EFS) { EFS.trackFilter("topic", t.id); } }
        flow.filter();
        var again = ul.querySelector('[data-topic="' + t.id + '"]');
        if (again) { again.focus({ preventScroll: true }); }
      });
      li.appendChild(b);
      ul.appendChild(li);
    });
    els.topicToggle.hidden = all.length <= TOPICS_SHOWN;
    els.topicToggle.textContent = els.topicsOpen ? "Show fewer topics" : "Show all " + all.length + " topics";
    els.topicToggle.setAttribute("aria-expanded", String(!!els.topicsOpen));
    var n = (els.topicSel ? 1 : 0) + (els.author.value ? 1 : 0);
    els.filterN.textContent = String(n);
    els.filterN.hidden = !n;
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
    var vols = volumeCount(store.id), note = document.getElementById("source-note");
    while (note.firstChild) { note.removeChild(note.firstChild); }
    note.appendChild(document.createTextNode("Searches " + vols + (vols === 1 ? " volume" : " volumes") + " of public-domain translations (" +
      store.id.length.toLocaleString("en-US") + " passages; " + joinNames(idx.authors) + "). "));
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
    els.topicToggle = document.getElementById("topic-toggle");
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
    Promise.all([fetch("data/site.json").then(function (r) { return r.json(); }),
                 fetch("data/passages.json").then(function (r) { return r.json(); })])
      .then(function (both) {
        idx = both[0]; store = both[1];
        stop = Object.create(null);
        idx.stopwords.forEach(function (w) { stop[w] = true; });
        document.getElementById("site-name").textContent = idx.name;
        drawHome();
        idx.authors.forEach(function (a) {
          var o = document.createElement("option"); o.value = a; o.textContent = a; els.author.appendChild(o);
        });
        applyState(readState());
        els.topicToggle.addEventListener("click", function () { els.topicsOpen = !els.topicsOpen; drawTopics(); });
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
        var rf = document.getElementById("request-form");
        if (rf) {
          rf.addEventListener("submit", function (e) {
            e.preventDefault();
            sendRequest(document.getElementById("request-text").value, document.getElementById("request-status"), document.getElementById("request-text"), "box");
          });
        }
        window.addEventListener("popstate", function () {
          applyState(readState());
          flow.restore();
        });
        flow.load();
      })
      .catch(function () {
        document.body.setAttribute("data-view", "results");
        els.results.textContent = "Could not load the passage data. Serve this folder over HTTP (python -m http.server -d site).";
      });
  }
  if (typeof document !== "undefined") { document.addEventListener("DOMContentLoaded", init); }
  if (typeof module !== "undefined") {
    module.exports = {
      makeSearchFlow: makeSearchFlow, fold: fold, stem: stem, fetchSemantic: fetchSemantic,
      queryProblem: queryProblem, resultState: resultState, countLine: countLine, cleanQuery: cleanQuery,
      QUERY_LIMITS: { min: MIN_QUERY_CHARS, max: MAX_QUERY_CHARS }, PROBLEM_TEXT: PROBLEM_TEXT, ERROR_TEXT: ERROR_TEXT,
      excerptWindow: excerptWindow, citeParts: citeParts, copyText: copyText, volumeCount: volumeCount, joinNames: joinNames, homeTopics: homeTopics,
      tokenizeWith: function (t, s) { stop = Object.create(null); s.forEach(function (w) { stop[w] = true; }); return tokenize(t); }
    };
  }
})();
