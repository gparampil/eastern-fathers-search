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
      td.appendChild(sel); td.appendChild(note); row.appendChild(td);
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

  function render(d) {
    root.textContent = "";
    var tot = d.totals || {}, daily = d.daily_searches || [];
    var gen = new Date(d.generated), since7 = new Date(gen.getTime() - 6 * 86400000).toISOString().slice(0, 10);
    statusEl.textContent = "Generated " + d.generated + ".";
    var tiles = el("div", null, "tiles");
    tiles.appendChild(tile(sumSince(daily, since7), "Searches, last 7 days"));
    tiles.appendChild(tile(sumSince(daily, "0000-00-00"), "Searches, last 30 days"));
    tiles.appendChild(tile(tot.new_requests || 0, "Requests, new", true));
    tiles.appendChild(tile(tot.requests || 0, "Requests, all"));
    tiles.appendChild(tile(tot.events || 0, "Events recorded, all time"));
    root.appendChild(tiles);
    var g = el("div", null, "admin-grid");
    g.appendChild(requestsTable(d.requests));
    var q = [{ key: "q", label: "Search" }, { key: "n", label: "Times", num: true }];
    var qa = q.concat([{ key: "avg_results", label: "Avg results", num: true }]);
    g.appendChild(table("Top searches, 7 days", qa, d.top_searches.d7));
    g.appendChild(table("Top searches, 30 days", qa, d.top_searches.d30));
    g.appendChild(table("Zero-result searches, 7 days", q, d.top_zero_searches.d7));
    g.appendChild(table("Zero-result searches, 30 days", q, d.top_zero_searches.d30));
    g.appendChild(table("Passages opened, 30 days", [{ key: "passage_id", label: "Passage" }, { key: "n", label: "Opens", num: true }], d.top_opened));
    g.appendChild(table("Filter use, 30 days", [{ key: "filter_type", label: "Filter" }, { key: "filter_value", label: "Value" }, { key: "n", label: "Times", num: true }], d.filter_use));
    g.appendChild(table("Searches per day, 30 days", [{ key: "day", label: "Day" }, { key: "n", label: "Searches", num: true }], daily));
    g.appendChild(table("Searches by country, 30 days", [{ key: "country", label: "Country" }, { key: "n", label: "Searches", num: true }], d.searches_by_country || []));
    g.appendChild(table("Searches by region and city, 30 days", [{ key: "country", label: "Country" }, { key: "region", label: "Region" }, { key: "city", label: "City" }, { key: "n", label: "Searches", num: true }], d.searches_by_place || [], "", true));
    root.appendChild(g);
  }

  fetch("api/stats", { headers: { accept: "application/json" } })
    .then(function (r) {
      if (r.status === 503) { throw new Error("Admin is not configured yet (ACCESS_TEAM_DOMAIN and ACCESS_AUD)."); }
      if (!r.ok) { throw new Error("Could not load stats (" + r.status + ")."); }
      return r.json();
    })
    .then(function (d) {
      render(d);
      return fetch("api/feedback", { headers: { accept: "application/json" } }).then(function (r) {
        if (!r.ok) { throw new Error("Could not load votes and reports (" + r.status + ")."); }
        return r.json();
      }).then(renderFeedback);
    })
    .catch(function (e) { statusEl.textContent = e.message; });
})();
