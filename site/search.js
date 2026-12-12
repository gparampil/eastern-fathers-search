/* Browser search. Mirrors fsearch/textutil.py and fsearch/search.py: the
   stopword list comes from data/index.json so there is one definition.
   All page text is inserted with textContent / createTextNode, never as HTML strings. */
(function () {
  "use strict";
  var MAX_RESULTS = 200, PAGE_SIZE = 10, EXCERPT_BEFORE = 110, EXCERPT_AFTER = 230;
  var idx = null, store = null, stop = null, postingsCache = Object.create(null);
  var els = {};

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
  function postings(term) {
    if (postingsCache[term]) { return postingsCache[term]; }
    var d = Object.prototype.hasOwnProperty.call(idx.terms, term) ? idx.terms[term] : [];
    var out = [], acc = 0;
    for (var i = 0; i < d.length; i++) { acc += d[i]; out.push(acc); }
    postingsCache[term] = out;
    return out;
  }
  function unique(a) {
    var seen = Object.create(null), out = [];
    a.forEach(function (x) { if (!seen[x]) { seen[x] = 1; out.push(x); } });
    return out;
  }
  function count(arr, x) { var c = 0; for (var i = 0; i < arr.length; i++) { if (arr[i] === x) { c++; } } return c; }

  /* Passages allowed by the topic filter (union of keyword and semantic tags) and the author filter, or null for no filter. */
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

  /* Reciprocal Rank Fusion, same as fsearch/fuse.py: score = sum of 1/(k + rank), rank from 1,
     ties by passage number. Rankings are arrays of passage numbers. */
  var RRF_K = 60, SEMANTIC_TIMEOUT_MS = 6000;
  function rrf(rankings, k) {
    k = k || RRF_K;
    var score = Object.create(null), items = [];
    rankings.forEach(function (r) {
      r.forEach(function (item, i) {
        if (score[item] === undefined) { score[item] = 0; items.push(item); }
        score[item] += 1 / (k + i + 1);
      });
    });
    return items.sort(function (a, b) { return (score[b] - score[a]) || (a - b); });
  }
  /* Fuse the keyword ranking and the semantic ranking, then apply the filters. Keyword hits the fusion
     dropped (the filtered keyword search can fall back to OR when the unfiltered one did not) are kept at the end. */
  function combine(kwShown, kwAll, sem, allowed) {
    var fused = rrf([kwAll, sem]).filter(function (n) { return !allowed || allowed[n]; });
    var seen = Object.create(null);
    fused.forEach(function (n) { seen[n] = true; });
    kwShown.forEach(function (n) { if (!seen[n]) { fused.push(n); } });
    return fused;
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

  function search(query, topic, authorIdx) {
    var terms = unique(tokenize(query)), i;
    var allowed = allowedSet(topic, authorIdx);
    if (!terms.length) {
      if (!topic) { return { ids: [], mode: "none", terms: terms } }
      var ordered = (Object.prototype.hasOwnProperty.call(idx.topic_passages, topic) ? idx.topic_passages[topic] : []).filter(function (n) { return !allowed || allowed[n]; });
      return { ids: ordered, mode: "topic", terms: terms };
    }
    var sets = terms.map(function (t) { return postings(t); });
    var hit = sets[0].filter(function (n) { return sets.every(function (s) { return s.indexOf(n) !== -1; }); });
    var mode = "and";
    if (!hit.length) {
      mode = "or";
      var u = Object.create(null);
      sets.forEach(function (s) { s.forEach(function (n) { u[n] = true; }); });
      hit = Object.keys(u).map(Number);
    }
    if (allowed) { hit = hit.filter(function (n) { return allowed[n]; }); }
    var scored = hit.map(function (n) {
      var toks = tokenize(store.text[n]);
      var counts = terms.map(function (t) { return count(toks, t); });
      var distinct = counts.filter(function (c) { return c > 0; }).length;
      var total = counts.reduce(function (a, b) { return a + b; }, 0);
      return [mode === "or" ? -distinct : 0, -total, n];
    });
    scored.sort(function (a, b) { return a[0] - b[0] || a[1] - b[1] || a[2] - b[2]; });
    return { ids: scored.map(function (s) { return s[2]; }), mode: mode, terms: terms };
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

  /* Excerpt paragraph around the first matched word, matched words in <mark>. */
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
    if (w.head) { p.appendChild(document.createTextNode("\u2026 ")); }
    p.appendChild(highlight(text.slice(w.from, w.to), termSet));
    if (w.tail) { p.appendChild(document.createTextNode(" \u2026")); }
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
        status.appendChild(document.createTextNode("Couldn\u2019t send the request. "));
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
    var shown = query.length > 60 ? query.slice(0, 60) + "\u2026" : query;
    d.appendChild(el("h2", "No passages found for \u201c" + shown + "\u201d"));
    d.appendChild(el("p", "No passage in the searchable volumes contains these words. The topic may be missing, or its sources may not be in yet."));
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

  /* How a result was found. In topic-only mode there is no word match to report. */
  function matchLabel(mode, useSem, words, meaning) {
    if (mode === "topic") { return useSem && meaning ? "related in meaning" : ""; }
    return words && meaning ? "matched words and meaning" : meaning ? "related in meaning" : "matched words";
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

  var BADGE_TEXT = { "matched words": "Matched words", "related in meaning": "Related in meaning", "matched words and meaning": "Words and meaning" };

  /* One passage card. `how` is the matchLabel text, `tagSrc` the topic-tag source; both may be empty. */
  function card(n, res, how, tagSrc) {
    var art = el("article", "card"), body = snippet(n, res.terms), expanded = false, parts = citeParts(store.citation[n], store.work[n]);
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
        res.terms.forEach(function (t) { ts[t] = true; });
        next = el("p", "fulltext");
        next.appendChild(highlight(store.text[n], ts));
        if (!opened[n]) { opened[n] = true; if (EFS) { EFS.trackOpen(store.id[n]); } }
      } else {
        next = snippet(n, res.terms);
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
    if (how || tagSrc) {
      var badges = el("span", "badges");
      if (how) { badges.appendChild(el("span", "badge", BADGE_TEXT[how] || how)); }
      if (tagSrc) { badges.appendChild(el("span", "badge", tagSrc.charAt(0).toUpperCase() + tagSrc.slice(1))); }
      actions.appendChild(badges);
    }
    art.appendChild(actions);
    return art;
  }

  /* sem: passage numbers from /api/semantic (best first), or null when not available. Returns the keyword result count. */
  function render(state, sem) {
    var box = els.results;
    while (box.firstChild) { box.removeChild(box.firstChild); }
    if (els.zeroExtra) { els.zeroExtra.hidden = true; }
    els.count.textContent = "";
    var authorIdx = state.author === "" ? null : idx.authors.indexOf(state.author);
    if (authorIdx === -1) { authorIdx = null; }
    var res = search(state.q, state.topic, authorIdx);
    var kwCount = res.mode === "none" ? -1 : res.ids.length;
    var useSem = !!(sem && sem.length && state.q);
    if (res.mode === "none" && !useSem) {
      box.appendChild(el("p", "muted sans", "Keep typing, or pick a topic in Filters."));
      return -1;
    }
    var shownIds = res.mode === "none" ? [] : res.ids, byWords = Object.create(null), byMeaning = Object.create(null);
    if (res.mode !== "topic") { shownIds.forEach(function (n) { byWords[n] = true; }); }
    if (useSem) {
      sem.forEach(function (n) { byMeaning[n] = true; });
      var kwAll = res.mode === "none" ? [] : search(state.q, "", null).ids;
      shownIds = combine(shownIds, kwAll, sem, allowedSet(state.topic, authorIdx));
    }
    var total = shownIds.length, ids = shownIds.slice(0, MAX_RESULTS);
    var info = state.topic ? idx.topics.filter(function (t) { return t.id === state.topic; })[0] : null;
    var line = total + (total === 1 ? " passage" : " passages");
    if (state.q) { line += " for “" + (state.q.length > 80 ? state.q.slice(0, 80) + "…" : state.q) + "”"; }
    if (info) { line += state.q ? " in " + info.name : " on " + info.name; }
    if (useSem && res.mode !== "topic" && total) {
      var nWords = ids.filter(function (n) { return byWords[n]; }).length;
      line += ": " + nWords + " by matched words, " + (ids.length - nWords) + " related in meaning";
    }
    line += total > MAX_RESULTS ? " (showing the first " + MAX_RESULTS + ")." : ".";
    els.count.textContent = total ? line : "";
    if (info) {
      var note = el("p", "notice");
      note.appendChild(document.createTextNode("Topic: " + info.name + ". " + info.definition + " "));
      var a = el("a", null, "Side-by-side view");
      a.href = "topics/" + encodeURIComponent(info.id);
      note.appendChild(a);
      box.appendChild(note);
    }
    if (res.mode === "or" && total > 0) {
      box.appendChild(el("p", "notice", "No passage contains every word, so these are passages containing some of them, best matches first."));
    }
    var cards = el("div", "cards"), shown = 0, more = el("p", "show-more"), moreBtn = el("button", "btn quiet", ""), moreNote = el("span", "muted sans small");
    moreBtn.type = "button";
    moreBtn.setAttribute("data-key", "showmore");
    more.appendChild(moreBtn); more.appendChild(moreNote);
    function draw(upto) {
      ids.slice(shown, upto).forEach(function (n) {
        var how = matchLabel(res.mode, useSem, byWords[n], byMeaning[n]), tagSrc = state.topic ? tagSource(state.topic, n) : "";
        cards.appendChild(card(n, res, how, tagSrc));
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
    if (!total) {
      if (state.q) { zeroResult(box, state.q); }
      else { box.appendChild(el("p", "muted sans", "No passages found. Try a simpler word, or browse a topic.")); }
    } else if (state.q && useSem && !kwCount) {
      var rq = el("p", "notice", "No passage contains these words. "), qb = el("button", "linkbtn", "Request a topic");
      qb.type = "button";
      var qst = el("span", "request-status");
      qst.setAttribute("role", "status");
      qb.addEventListener("click", function () { sendRequest(state.q, qst, null, "zero-result"); });
      rq.appendChild(qb); rq.appendChild(document.createTextNode(" ")); rq.appendChild(qst);
      box.insertBefore(rq, box.firstChild);
    }
    return kwCount;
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
  /* Typing pauses and filter chips replace the entry; an explicit submit or filter click adds one. */
  function writeState(s, push) {
    var url = stateUrl(s);
    if (url === location.pathname + location.search && !location.hash) { return; }
    history[push ? "pushState" : "replaceState"](null, "", url);
  }
  function current() {
    return { q: els.q.value.trim(), topic: els.topicSel, author: els.author.value };
  }
  var semCache = Object.create(null), semFailedAt = Object.create(null), semPending = Object.create(null), runSeq = 0, idIndex = null;
  function canAskSemantic(q) {
    return q.length >= 2 && q.length <= 200 && !(EFS && EFS.isSensitive && EFS.isSensitive(q));
  }
  /* Passage numbers for a query from /api/semantic, cached per query for the visit. Null on any failure;
     a failed query is not retried for 30 seconds. Keyword results never wait for this. */
  function semanticFor(q) {
    if (semCache[q]) { return Promise.resolve(semCache[q]); }
    if (!canAskSemantic(q) || (semFailedAt[q] && Date.now() - semFailedAt[q] < 30000)) { return Promise.resolve(null); }
    if (semPending[q]) { return semPending[q]; }  /* a filter click while the call is in flight reuses it */
    semPending[q] = fetchSemantic(q, function (u, o) { return fetch(u, o); }, SEMANTIC_TIMEOUT_MS).then(function (ids) {
      delete semPending[q];
      if (!ids) { semFailedAt[q] = Date.now(); return null; }
      if (!idIndex) { idIndex = Object.create(null); store.id.forEach(function (id, n) { idIndex[id] = n; }); }
      var nums = [];
      ids.forEach(function (id) { if (Object.prototype.hasOwnProperty.call(idIndex, id)) { nums.push(idIndex[id]); } });
      semCache[q] = nums;
      return nums;
    });
    return semPending[q];
  }
  /* Painter: draw keyword results now; when the semantic answer arrives (and nothing newer has run), draw the
     fused list in place. deps: current() -> state, render(state, sem) -> count, cached(q) -> sem or null,
     semanticFor(q) -> Promise, pending(bool) shows or hides the "adding related passages" note,
     keep(fn) runs fn (the late re-render) while keeping scroll position and focus, after() runs after each sync paint. */
  function makePainter(deps) {
    var seq = 0;
    return function paint(opts) {
      var s = deps.current(), mine = ++seq, total, withSemantic = !(opts && opts.semantic === false);
      deps.pending(false);
      total = deps.render(s, deps.cached(s.q) || null);
      if (deps.after) { deps.after(); }
      if (withSemantic && s.q && !deps.cached(s.q)) {
        deps.pending(true);
        deps.semanticFor(s.q).then(function (nums) {
          if (mine !== seq) { return; }  /* a newer search owns the page and the note */
          deps.pending(false);
          if (!nums || !nums.length) { return; }
          deps.keep(function () { deps.render(s, nums); });  /* the state captured when this search ran */
        }, function () { if (mine === seq) { deps.pending(false); } });
      }
      return total;
    };
  }
  /* Re-render without losing the page position or the focused control inside the results. */
  function keepPosition(fn) {
    var y = window.scrollY, a = document.activeElement, key = a && a.getAttribute && els.results.contains(a) ? a.getAttribute("data-key") : null;
    fn();
    if (key) {
      var again = els.results.querySelector('[data-key="' + key.replace(/["\\]/g, "") + '"]');
      if (again) { again.focus({ preventScroll: true }); }
    }
    window.scrollTo(window.scrollX, y);
  }
  function showPending(on) {
    var p = els.pending;
    if (!p) { return; }
    while (p.firstChild) { p.removeChild(p.firstChild); }
    if (!on) { return; }
    var spin = el("span", "spin"), line = el("div", "status-line");
    spin.setAttribute("aria-hidden", "true");
    line.appendChild(spin);
    line.appendChild(el("span", null, "adding related passages\u2026"));
    p.appendChild(line);
    for (var i = 0; i < 2; i++) {
      var sk = el("div", "skeleton");
      sk.setAttribute("aria-hidden", "true");
      for (var j = 0; j < 4; j++) { sk.appendChild(document.createElement("i")); }
      p.appendChild(sk);
    }
  }
  var paint = null, flow = null;
  /* Decides when a search counts. Keyword results may repaint while typing (no semantic call, no event).
     A search event and the /api/semantic call happen once per settled query: on Enter, on a filter click,
     on page load with a query, or after the input has been idle `delay` ms, and only if the query/filters
     differ from the last one recorded. deps: current(), write(state, push), paint(opts) -> count,
     track(q, total), recordable(q) -> bool, setTimer/clearTimer (injectable for tests), delay. */
  function makeSearchFlow(deps) {
    var last = "", timer = null, delay = deps.delay || 1500;
    var setT = deps.setTimer || function (f, ms) { return setTimeout(f, ms); };
    var clearT = deps.clearTimer || function (t) { clearTimeout(t); };
    function cancel() { if (timer !== null) { clearT(timer); timer = null; } }
    function settle(push) {
      var s = deps.current();
      deps.write(s, !!push);
      var total = deps.paint({ semantic: true });
      if (s.q && total >= 0 && deps.recordable(s.q)) {
        var key = s.q + "|" + s.topic + "|" + s.author;
        if (key !== last) { last = key; deps.track(s.q, total); }
      }
    }
    return {
      input: function () {
        cancel();
        var s = deps.current();
        deps.paint({ semantic: false });
        if (s.q.length >= 3) { timer = setT(function () { timer = null; settle(false); }, delay); }
      },
      submit: function () { cancel(); settle(true); },
      filter: function () { cancel(); settle(true); },
      load: function () { cancel(); settle(false); },
      restore: function () { cancel(); deps.paint({ semantic: true }); },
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

  /* Fill the home page from the loaded index: the topic grid, the all-topics link and the sources note. */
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
    document.getElementById("all-topics").textContent = "All " + linked + " topics \u2192";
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
    paint = makePainter({ current: current, render: render, cached: function (q) { return semCache[q]; }, semanticFor: semanticFor,
                          pending: showPending, keep: keepPosition,
                          after: function () { drawTopics(); setView(current()); } });
    flow = makeSearchFlow({
      current: current, write: writeState, paint: function (o) { return paint(o); },
      recordable: function (q) { return !!(EFS && EFS.analyticsText(q, EFS.MAX_QUERY)); },
      track: function (q, total) { EFS.trackSearch(q, total); }
    });
    Promise.all([fetch("data/index.json").then(function (r) { return r.json(); }),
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
        els.results.textContent = "Could not load the search index. Serve this folder over HTTP (python -m http.server -d site).";
      });
  }
  if (typeof document !== "undefined") { document.addEventListener("DOMContentLoaded", init); }
  if (typeof module !== "undefined") { module.exports = { makePainter: makePainter, makeSearchFlow: makeSearchFlow, fold: fold, stem: stem, rrf: rrf, combine: combine, fetchSemantic: fetchSemantic, matchLabel: matchLabel, excerptWindow: excerptWindow, citeParts: citeParts, copyText: copyText, volumeCount: volumeCount, joinNames: joinNames, homeTopics: homeTopics, searchWith: function (i, st, q, t, a) { idx = i; store = st; stop = Object.create(null); i.stopwords.forEach(function (w) { stop[w] = true; }); postingsCache = Object.create(null); return search(q, t, a).ids; }, tokenizeWith: function (t, s) { stop = Object.create(null); s.forEach(function (w) { stop[w] = true; }); return tokenize(t); } } }
})();
