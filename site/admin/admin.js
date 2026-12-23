/* Private dashboard. Access to /admin/* is enforced by Cloudflare Access and re-checked by the Functions.
   Everything is rendered with textContent, never innerHTML: request text comes from the public. */
(function () {
  "use strict";
  var root = document.getElementById("admin-root");
  var statusEl = document.getElementById("admin-status");
  var STATUSES = ["new", "planned", "done", "declined"];

  function el(tag, text, cls) {
    var e = document.createElement(tag);
    if (text !== undefined && text !== null) { e.textContent = String(text); }
    if (cls) { e.className = cls; }
    return e;
  }

  function cell(tag, text, num, scope) {
    var c = el(tag, text, num ? "n" : "");
    if (scope) { c.setAttribute("scope", scope); }
    return c;
  }

  /* One compact table inside an overflow wrapper, with a caption. */
  function table(title, cols, rows, empty, full) {
    var box = el("div", null, full ? "full" : ""), wrap = el("div", null, "table-wrap");
    if (!rows.length) {
      box.appendChild(el("h2", title));
      box.appendChild(el("p", empty || "Nothing yet.", "muted"));
      return box;
    }
    var t = el("table"), head = el("tr");
    t.appendChild(el("caption", title));
    cols.forEach(function (c) { head.appendChild(cell("th", c.label, c.num, "col")); });
    var thead = el("thead"); thead.appendChild(head); t.appendChild(thead);
    var tb = el("tbody");
    rows.forEach(function (r) {
      var tr = el("tr");
      cols.forEach(function (c) { tr.appendChild(cell("td", r[c.key], c.num)); });
      tb.appendChild(tr);
    });
    t.appendChild(tb); wrap.appendChild(t); box.appendChild(wrap);
    return box;
  }

  function requestsTable(rows) {
    var box = el("div", null, "full"), wrap = el("div", null, "table-wrap");
    if (!rows.length) {
      box.appendChild(el("h2", "Requests, newest first"));
      box.appendChild(el("p", "No requests yet.", "muted"));
      return box;
    }
    var t = el("table"), tr = el("tr");
    t.appendChild(el("caption", "Requests, newest first"));
    [["#", true], ["When (UTC)"], ["Request"], ["From"], ["Status"]].forEach(function (h) { tr.appendChild(cell("th", h[0], h[1], "col")); });
    var thead = el("thead"); thead.appendChild(tr); t.appendChild(thead);
    var tb = el("tbody");
    rows.forEach(function (r) {
      var row = el("tr");
      row.appendChild(cell("td", r.id, true));
      row.appendChild(el("td", r.ts));
      row.appendChild(el("td", r.text));
      row.appendChild(el("td", r.source || ""));
      var td = el("td"), sel = el("select");
      sel.setAttribute("aria-label", "Status of request " + r.id);
      STATUSES.forEach(function (s) {
        var o = el("option", s); o.value = s; if (s === r.status) { o.selected = true; } sel.appendChild(o);
      });
      var note = el("span", "", "status-note");
      note.setAttribute("role", "status");
      sel.addEventListener("change", function () {
        note.textContent = "saving";
        fetch("api/request-status", {
          method: "POST", headers: { "content-type": "application/json" },
          body: JSON.stringify({ id: r.id, status: sel.value })
        }).then(function (res) {
          if (!res.ok) { throw new Error(String(res.status)); }
          r.status = sel.value; note.textContent = "saved";
        }).catch(function () { sel.value = r.status; note.textContent = "not saved"; });
      });
      td.appendChild(sel); td.appendChild(note); row.appendChild(td);
      tb.appendChild(row);
    });
    t.appendChild(tb); wrap.appendChild(t); box.appendChild(wrap);
    return box;
  }

  var REPORT_STATUSES = ["new", "done", "declined"];
  var REASON_TEXT = { garbled: "Garbled or cut off", citation: "Citation wrong", "off-topic": "Off-topic", other: "Other" };

  /* Problem reports. All text comes from the public and goes in with textContent only. */
  function reportsTable(rows) {
    var box = el("div", null, "full"), wrap = el("div", null, "table-wrap");
    if (!rows.length) {
      box.appendChild(el("h2", "Problem reports"));
      box.appendChild(el("p", "No problem reports yet.", "muted"));
      return box;
    }
    var t = el("table"), tr = el("tr");
    t.appendChild(el("caption", "Problem reports, newest first"));
    ["When (UTC)", "Passage", "Reason", "Details", "Search / topic", "Status"].forEach(function (h) { tr.appendChild(cell("th", h, false, "col")); });
    var thead = el("thead"); thead.appendChild(tr); t.appendChild(thead);
    var tb = el("tbody");
    rows.forEach(function (r) {
      var row = el("tr");
      row.appendChild(el("td", r.ts));
      row.appendChild(el("td", r.passage_id));
      row.appendChild(el("td", REASON_TEXT[r.reason] || r.reason));
      row.appendChild(el("td", r.note || ""));
      row.appendChild(el("td", [r.q ? "search: " + r.q : "", r.topic ? "topic: " + r.topic : ""].filter(Boolean).join("; ")));
      var td = el("td"), sel = el("select");
      sel.setAttribute("aria-label", "Status of report " + r.id);
      REPORT_STATUSES.forEach(function (s) {
        var o = el("option", s); o.value = s; if (s === r.status) { o.selected = true; } sel.appendChild(o);
      });
      var note = el("span", "", "status-note");
      note.setAttribute("role", "status");
      sel.addEventListener("change", function () {
        note.textContent = "saving";
        fetch("api/report-status", {
          method: "POST", headers: { "content-type": "application/json" },
          body: JSON.stringify({ id: r.id, status: sel.value })
        }).then(function (res) {
          if (!res.ok) { throw new Error(String(res.status)); }
          r.status = sel.value; note.textContent = "saved";
        }).catch(function () { sel.value = r.status; note.textContent = "not saved"; });
      });
      td.appendChild(sel); td.appendChild(note);
      if (r.chunk) { td.appendChild(hideButton(r, "Hide everywhere", note)); }
      row.appendChild(td);
      tb.appendChild(row);
    });
    t.appendChild(tb); wrap.appendChild(t); box.appendChild(wrap);
    return box;
  }

  function renderFeedback(d) {
    var g = el("div", null, "admin-grid");
    g.appendChild(table("Helpful votes", [{ key: "q", label: "Search" }, { key: "passage_id", label: "Passage" },
      { key: "up", label: "Yes", num: true }, { key: "down", label: "No", num: true }], d.votes || [], "No votes yet.", true));
    g.appendChild(reportsTable(d.reports || []));
    root.appendChild(g);
  }

  function tile(num, label, attn) {
    var t = el("div", null, attn ? "tile attn" : "tile");
    t.appendChild(el("span", num, "num"));
    t.appendChild(el("span", label, "lbl"));
    return t;
  }

  /* Sum of daily search counts from `since` (YYYY-MM-DD) on. Uses only the daily series the stats call already returns. */
  function sumSince(daily, since) {
    return daily.reduce(function (a, d) { return d.day >= since ? a + d.n : a; }, 0);
  }

  /* Topic id to name from the site data the public page uses; the id itself when the data did not load or the topic is gone. */
  function topicRows(rows, site) {
    var names = Object.create(null);
    ((site && site.topics) || []).forEach(function (t) { if (t && t.id) { names[t.id] = t.name || t.id; } });
    return rows.map(function (r) {
      return { topic: Object.prototype.hasOwnProperty.call(names, r.topic) ? names[r.topic] : r.topic,
        chosen: r.chosen || 0, page_visits: r.page_visits || 0, opened: r.opened || 0 };
    });
  }

  function render(d, site) {
    root.textContent = "";
    var tot = d.totals || {}, daily = d.daily_searches || [];
    var gen = new Date(d.generated), since7 = new Date(gen.getTime() - 6 * 86400000).toISOString().slice(0, 10);
    statusEl.textContent = "Generated " + d.generated + ".";
    var tiles = el("div", null, "tiles");
    tiles.appendChild(tile(sumSince(daily, since7), "Searches, last 7 days"));
    tiles.appendChild(tile(sumSince(daily, "0000-00-00"), "Searches, last 30 days"));
    tiles.appendChild(tile(tot.views_30d || 0, "Page views, 30 days"));
    tiles.appendChild(tile(tot.topic_views_30d || 0, "Topic views, last 30 days"));
    tiles.appendChild(tile(tot.opens_30d || 0, "Passages opened, last 30 days"));
    tiles.appendChild(tile(tot.new_requests || 0, "Requests, new", true));
    tiles.appendChild(tile(tot.requests || 0, "Requests, all"));
    tiles.appendChild(tile(tot.events || 0, "Events recorded, all time"));
    root.appendChild(tiles);
    if (d.quarantine && d.quarantine.passages) {
      root.appendChild(el("p", d.quarantine.passages.toLocaleString("en-US") + " passages hidden pending clean replacement texts", "muted"));
    }
    var g = el("div", null, "admin-grid");
    g.appendChild(requestsTable(d.requests));
    var q = [{ key: "q", label: "Search" }, { key: "n", label: "Times", num: true }];
    var qa = q.concat([{ key: "avg_results", label: "Avg results", num: true }]);
    g.appendChild(table("Top searches, 7 days", qa, d.top_searches.d7));
    g.appendChild(table("Top searches, 30 days", qa, d.top_searches.d30));
    g.appendChild(table("Topic activity, 30 days", [{ key: "topic", label: "Topic" }, { key: "chosen", label: "Chosen on search page", num: true },
      { key: "page_visits", label: "Topic page visits", num: true }, { key: "opened", label: "Passages opened", num: true }],
      topicRows(d.topic_activity || [], site), "No topic activity yet."));
    g.appendChild(table("Zero-result searches, 7 days", q, d.top_zero_searches.d7));
    g.appendChild(table("Zero-result searches, 30 days", q, d.top_zero_searches.d30));
    g.appendChild(table("Passages opened, 30 days", [{ key: "passage_id", label: "Passage" }, { key: "n", label: "Opens", num: true }], d.top_opened));
    g.appendChild(table("Filter use, 30 days", [{ key: "filter_type", label: "Filter" }, { key: "filter_value", label: "Value" }, { key: "n", label: "Times", num: true }], d.filter_use));
    g.appendChild(table("Activity per day, 30 days", [{ key: "day", label: "Day" }, { key: "views", label: "Views", num: true }, { key: "searches", label: "Searches", num: true },
      { key: "topic_views", label: "Topic views", num: true }, { key: "opens", label: "Opens", num: true }], d.daily_activity || []));
    g.appendChild(table("Most viewed pages, 30 days", [{ key: "page", label: "Page" }, { key: "views", label: "Views", num: true }], d.top_pages || [], "No page views yet."));
    g.appendChild(table("Activity by country", [{ key: "country", label: "Country" }, { key: "views", label: "Views", num: true }, { key: "actions", label: "Actions", num: true }, { key: "n", label: "Events", num: true }], d.activity_by_country || []));
    g.appendChild(table("Activity by region and city", [{ key: "country", label: "Country" }, { key: "region", label: "Region" }, { key: "city", label: "City" }, { key: "views", label: "Views", num: true }, { key: "actions", label: "Actions", num: true }, { key: "n", label: "Events", num: true }], d.activity_by_place || [], "", true));
    root.appendChild(g);
  }


  /* ---- Suggestions: the digest, and the editorial rules (hide, pin, synonym) made from it. Text from the public goes in with textContent only. ---- */
  var sugBody = document.getElementById("suggest-body");
  var sugStatus = document.getElementById("suggest-status");

  function postRules(body) {
    return fetch("api/rules", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })
      .then(function (res) {
        return res.json().catch(function () { return {}; }).then(function (j) {
          if (!res.ok) { throw new Error(j && j.error ? j.error : "not saved (" + res.status + ")"); }
          return j;
        });
      });
  }

  /* Reload after any change. */
  function reload() { return loadSuggestions(); }

  /* A button that sends one action and reloads the digest; an error shows next to it. */
  function actionButton(label, bodyFn, status, after) {
    var b = el("button", label, "btn quiet");
    b.type = "button";
    b.addEventListener("click", function () {
      var body = bodyFn();
      if (!body) { return; }
      b.disabled = true; status.textContent = "saving";
      postRules(body).then(function () { status.textContent = "saved"; return (after || reload)(); })
        .catch(function (e) { b.disabled = false; status.textContent = e.message; });
    });
    return b;
  }
  function statusSpan() { var s = el("span", "", "status-note"); s.setAttribute("role", "status"); return s; }

  function chunkNum(c) { var m = /^c(\d{1,6})$/.exec(c || ""); return m ? Number(m[1]) : -1; }

  /* One button: hide a chunk everywhere (a report row, or a vote row). */
  function hideButton(r, label, status) {
    return actionButton(label, function () {
      return { action: "create", kind: "hide", scope: "everywhere", chunk: r.chunk, passage_id: r.passage_id || undefined };
    }, status);
  }

  /* The site data the public page uses: shard size and version, topics. Shards are read the way site/search.js reads them
     (data/p/<k>.json?v=<version>, {v, k, chunks: [{id, author, work, citation, text: [..]}]}), one fetch per shard. */
  var siteP = null, shardP = Object.create(null);
  function siteData() {
    if (!siteP) { siteP = fetch("../data/site.json").then(function (r) { if (!r.ok) { throw new Error("site"); } return r.json(); }); }
    return siteP;
  }
  function preview(chunk) {
    var n = chunkNum(chunk);
    if (n < 0) { return Promise.resolve(""); }
    return siteData().then(function (site) {
      var k = Math.floor(n / site.shard);
      if (!shardP[k]) {
        shardP[k] = fetch("../data/p/" + k + ".json?v=" + encodeURIComponent(site.v)).then(function (r) {
          if (!r.ok) { throw new Error("shard"); }
          return r.json();
        });
      }
      return shardP[k].then(function (sh) {
        var rec = sh && Array.isArray(sh.chunks) ? sh.chunks[n % site.shard] : null;
        if (!rec || !Array.isArray(rec.text)) { return ""; }
        var t = rec.text.join(" ").replace(/\s+/g, " ").trim();
        var chars = Array.from(t);
        return (site.authors && site.authors[rec.author] ? site.authors[rec.author] + ": " : "") + (chars.length > 200 ? chars.slice(0, 200).join("") + "\u2026" : t);
      });
    }).catch(function () { return ""; });
  }
  function previewCell(chunk) {
    var td = el("td", chunk ? "loading" : "", "preview");
    if (chunk) { preview(chunk).then(function (t) { td.textContent = t || "(text not available)"; }); }
    return td;
  }

  /* Generic table: cols are headers, build(r, tr) fills one row. */
  function sugTable(title, cols, rows, build, empty) {
    var box = el("div", null, "full");
    if (!rows.length) { box.appendChild(el("h3", title)); box.appendChild(el("p", empty || "Nothing yet.", "muted")); return box; }
    var wrap = el("div", null, "table-wrap"), t = el("table"), tr = el("tr");
    t.appendChild(el("caption", title));
    cols.forEach(function (c) { tr.appendChild(cell("th", c, false, "col")); });
    var thead = el("thead"); thead.appendChild(tr); t.appendChild(thead);
    var tb = el("tbody");
    rows.forEach(function (r) { var row = el("tr"); build(r, row); tb.appendChild(row); });
    t.appendChild(tb); wrap.appendChild(t); box.appendChild(wrap);
    return box;
  }
  function td(row, text, num) { var c = el("td", text, num ? "n" : ""); row.appendChild(c); return c; }

  function voteRows(title, rows, kind) {
    return sugTable(title, ["Search", "Passage", "Text", "Days (yes / no)", "Votes (yes / no)", "Do"], rows, function (r, row) {
      td(row, r.q); td(row, r.passage_id); row.appendChild(previewCell(r.chunk));
      td(row, r.up_days + " / " + r.down_days); td(row, r.up + " / " + r.down);
      var c = el("td"), st = statusSpan();
      if (r.chunk) {
        if (kind === "down") {
          c.appendChild(actionButton("Hide for this search", function () { return { action: "create", kind: "hide", scope: "search", q: r.q, chunk: r.chunk, passage_id: r.passage_id }; }, st));
          c.appendChild(actionButton("Hide everywhere", function () { return { action: "create", kind: "hide", scope: "everywhere", chunk: r.chunk, passage_id: r.passage_id }; }, st));
        } else {
          c.appendChild(actionButton("Pin for this search", function () { return { action: "create", kind: "pin", scope: "search", q: r.q, chunk: r.chunk, passage_id: r.passage_id }; }, st));
        }
      } else { c.appendChild(el("span", "older vote, no chunk", "muted")); }
      c.appendChild(st); row.appendChild(c);
    }, "No votes to act on yet.");
  }

  /* "Add synonym": a small inline form, term prefilled from the search. */
  function synonymCell(r) {
    var c = el("td"), st = statusSpan(), form = el("form"), t = el("input"), x = el("input");
    t.type = "text"; t.value = r.q; t.maxLength = 40; t.setAttribute("aria-label", "Word or phrase in the search");
    x.type = "text"; x.maxLength = 80; x.placeholder = "also search for"; x.setAttribute("aria-label", "Also search for");
    var save = el("button", "Save synonym", "btn"), open = el("button", "Add synonym", "btn quiet");
    save.type = "submit"; open.type = "button"; form.hidden = true;
    form.appendChild(t); form.appendChild(x); form.appendChild(save);
    open.addEventListener("click", function () { form.hidden = !form.hidden; if (!form.hidden) { x.focus(); } });
    form.addEventListener("submit", function (ev) {
      ev.preventDefault();
      save.disabled = true; st.textContent = "saving";
      postRules({ action: "create", kind: "synonym", scope: "everywhere", term: t.value, expansion: x.value })
        .then(function () { st.textContent = "saved"; return reload(); })
        .catch(function (e) { save.disabled = false; st.textContent = e.message; });
    });
    c.appendChild(open); c.appendChild(st); c.appendChild(form);
    return c;
  }

  /* Pin or hide one passage inside one topic: chunk number and a topic list. */
  function topicRuleForm(topics) {
    var box = el("div", null, "full"), form = el("form"), st = statusSpan(), n = el("input"), sel = el("select");
    box.appendChild(el("h3", "Pin or hide a passage in a topic"));
    n.type = "text"; n.size = 8; n.placeholder = "c123"; n.setAttribute("aria-label", "Passage number, like c123");
    sel.setAttribute("aria-label", "Topic");
    topics.forEach(function (t) { var o = el("option", t.name); o.value = t.id; sel.appendChild(o); });
    form.appendChild(document.createTextNode("Passage "));
    form.appendChild(n);
    form.appendChild(document.createTextNode(" in topic "));
    form.appendChild(sel);
    ["pin", "hide"].forEach(function (kind) {
      var b = el("button", kind === "pin" ? "Pin" : "Hide", "btn quiet");
      b.type = "button";
      b.addEventListener("click", function () {
        var chunk = n.value.trim().toLowerCase();
        if (chunkNum(chunk) < 0) { st.textContent = "Type a passage like c123"; return; }
        st.textContent = "saving";
        postRules({ action: "create", kind: kind, scope: "topic", topic: sel.value, chunk: chunk })
          .then(function () { st.textContent = "saved"; n.value = ""; return reload(); })
          .catch(function (e) { st.textContent = e.message; });
      });
      form.appendChild(b);
    });
    form.addEventListener("submit", function (ev) { ev.preventDefault(); });
    form.appendChild(st);
    box.appendChild(form);
    return box;
  }

  function ruleText(r) {
    if (r.kind === "synonym") { return "\u201c" + r.term + "\u201d also searches for \u201c" + r.expansion + "\u201d"; }
    return (r.kind === "hide" ? "Hide " : "Pin ") + r.chunk + (r.scope === "search" ? " for the search \u201c" + r.q + "\u201d" : r.scope === "topic" ? " in the topic " + r.topic : " everywhere");
  }

  function renderDigest(d, site) {
    sugBody.textContent = "";
    var g = el("div", null, "admin-grid");
    g.appendChild(voteRows("Passages voted not helpful, last 30 days", d.down_voted || [], "down"));
    g.appendChild(voteRows("Passages voted helpful (pin candidates)", d.up_voted || [], "up"));
    g.appendChild(sugTable("Weak searches, last 30 days (no results or fewer than 3)", ["Search", "Times", "Zero results", "Avg results", "Do"], d.weak_searches || [], function (r, row) {
      td(row, r.q); td(row, r.n, true); td(row, r.zero, true); td(row, r.avg_results, true); row.appendChild(synonymCell(r));
    }, "No weak searches."));
    g.appendChild(sugTable("Searched on 3 or more days, last 30 days", ["Search", "Days", "Times", "Do"], d.frequent_searches || [], function (r, row) {
      td(row, r.q); td(row, r.days, true); td(row, r.n, true);
      var c = el("td"), st = statusSpan();
      c.appendChild(actionButton("Suggest as topic", function () { return { action: "topic-request", q: r.q }; }, st));
      c.appendChild(st); row.appendChild(c);
    }, "No search came up on three different days yet."));
    var rep = d.reports_by_reason || [];
    g.appendChild(sugTable("New problem reports by reason", ["Reason", "New"], rep, function (r, row) { td(row, REASON_TEXT[r.reason] || r.reason); td(row, r.n, true); }, "No new problem reports."));
    g.appendChild(sugTable("New problem reports", ["Passage", "Text", "Reason", "Details", "Do"], d.new_reports || [], function (r, row) {
      td(row, r.passage_id); row.appendChild(previewCell(r.chunk)); td(row, REASON_TEXT[r.reason] || r.reason); td(row, r.note || "");
      var c = el("td"), st = statusSpan();
      if (r.chunk) { c.appendChild(hideButton(r, "Hide everywhere", st)); }
      c.appendChild(st); row.appendChild(c);
    }, "No new problem reports."));
    var fc = d.floor_check || { bands: [], suggestion: "" };
    var fbox = sugTable("Match score of voted passages (the cut-off is 0.80)", ["Score", "Yes", "No"], fc.bands, function (r, row) {
      td(row, r.from.toFixed(2) + (r.to === 1 ? " and above" : " to under " + r.to.toFixed(2))); td(row, r.up, true); td(row, r.down, true);
    });
    fbox.appendChild(el("p", fc.suggestion, "sans small"));
    g.appendChild(fbox);
    g.appendChild(topicRuleForm((site && site.topics) || []));
    g.appendChild(sugTable("Rules, newest first", ["When (UTC)", "Rule", "Status", "Do"], d.rules || [], function (r, row) {
      td(row, r.ts); td(row, ruleText(r) + (r.note ? " (" + r.note + ")" : ""));
      td(row, (r.active ? "active" : "undone") + (r.stale ? ", made for an older build: check" : ""));
      var c = el("td"), st = statusSpan();
      c.appendChild(actionButton(r.active ? "Undo" : "Restore", function () { return { action: r.active ? "deactivate" : "activate", id: r.id }; }, st));
      c.appendChild(st); row.appendChild(c);
    }, "No rules yet."));
    sugBody.appendChild(g);
  }

  function loadSuggestions() {
    return Promise.all([
      fetch("api/digest", { headers: { accept: "application/json" } }).then(function (r) {
        if (!r.ok) { throw new Error("Could not load suggestions (" + r.status + ")."); }
        return r.json();
      }),
      siteData().catch(function () { return null; })
    ]).then(function (a) {
      sugStatus.textContent = "Generated " + a[0].generated + ".";
      renderDigest(a[0], a[1]);
    }).catch(function (e) { sugStatus.textContent = e.message; });
  }
  loadSuggestions();

  fetch("api/stats", { headers: { accept: "application/json" } })
    .then(function (r) {
      if (r.status === 503) { throw new Error("Admin is not configured yet (ACCESS_TEAM_DOMAIN and ACCESS_AUD)."); }
      if (!r.ok) { throw new Error("Could not load stats (" + r.status + ")."); }
      return r.json();
    })
    .then(function (d) {
      return siteData().catch(function () { return null; }).then(function (site) { render(d, site); });
    })
    .then(function () {
      return fetch("api/feedback", { headers: { accept: "application/json" } }).then(function (r) {
        if (!r.ok) { throw new Error("Could not load votes and reports (" + r.status + ")."); }
        return r.json();
      }).then(renderFeedback);
    })
    .catch(function (e) { statusEl.textContent = e.message; });
})();
