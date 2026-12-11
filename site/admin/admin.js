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

  function table(title, cols, rows, empty) {
    var sec = el("section");
    sec.appendChild(el("h2", title));
    if (!rows.length) { sec.appendChild(el("p", empty || "Nothing yet.")); return sec; }
    var t = el("table", null, "stats"), head = el("tr");
    cols.forEach(function (c) { head.appendChild(el("th", c.label)); });
    var thead = el("thead"); thead.appendChild(head); t.appendChild(thead);
    var tb = el("tbody");
    rows.forEach(function (r) {
      var tr = el("tr");
      cols.forEach(function (c) { tr.appendChild(el("td", r[c.key], c.num ? "n" : "")); });
      tb.appendChild(tr);
    });
    t.appendChild(tb); sec.appendChild(t);
    return sec;
  }

  function requestsTable(rows) {
    var sec = el("section");
    sec.appendChild(el("h2", "Requests, newest first"));
    if (!rows.length) { sec.appendChild(el("p", "No requests yet.")); return sec; }
    var t = el("table", null, "stats"), tr = el("tr");
    ["When (UTC)", "Request", "From", "Status"].forEach(function (h) { tr.appendChild(el("th", h)); });
    var thead = el("thead"); thead.appendChild(tr); t.appendChild(thead);
    var tb = el("tbody");
    rows.forEach(function (r) {
      var row = el("tr");
      row.appendChild(el("td", r.ts));
      row.appendChild(el("td", r.text));
      row.appendChild(el("td", r.source || ""));
      var td = el("td"), sel = el("select");
      sel.setAttribute("aria-label", "Status of request " + r.id);
      STATUSES.forEach(function (s) {
        var o = el("option", s); o.value = s; if (s === r.status) { o.selected = true; } sel.appendChild(o);
      });
      var note = el("span", "");
      sel.addEventListener("change", function () {
        note.textContent = " saving";
        fetch("api/request-status", {
          method: "POST", headers: { "content-type": "application/json" },
          body: JSON.stringify({ id: r.id, status: sel.value })
        }).then(function (res) {
          if (!res.ok) { throw new Error(String(res.status)); }
          r.status = sel.value; note.textContent = " saved";
        }).catch(function () { sel.value = r.status; note.textContent = " not saved"; });
      });
      td.appendChild(sel); td.appendChild(note); row.appendChild(td);
      tb.appendChild(row);
    });
    t.appendChild(tb); sec.appendChild(t);
    return sec;
  }

  function render(d) {
    root.textContent = "";
    var tot = d.totals || {};
    statusEl.textContent = (tot.events || 0) + " events, " + (tot.requests || 0) + " requests (" + (tot.new_requests || 0) + " new). Generated " + d.generated + ".";
    root.appendChild(requestsTable(d.requests));
    var g = el("div", null, "grid");
    var q = [{ key: "q", label: "Search" }, { key: "n", label: "Times", num: true }];
    var qa = q.concat([{ key: "avg_results", label: "Avg results", num: true }]);
    g.appendChild(table("Top searches, 7 days", qa, d.top_searches.d7));
    g.appendChild(table("Top searches, 30 days", qa, d.top_searches.d30));
    g.appendChild(table("Zero-result searches, 7 days", q, d.top_zero_searches.d7));
    g.appendChild(table("Zero-result searches, 30 days", q, d.top_zero_searches.d30));
    g.appendChild(table("Passages opened, 30 days", [{ key: "passage_id", label: "Passage" }, { key: "n", label: "Opens", num: true }], d.top_opened));
    g.appendChild(table("Filter use, 30 days", [{ key: "filter_type", label: "Filter" }, { key: "filter_value", label: "Value" }, { key: "n", label: "Times", num: true }], d.filter_use));
    g.appendChild(table("Searches per day, 30 days", [{ key: "day", label: "Day" }, { key: "n", label: "Searches", num: true }], d.daily_searches));
    g.appendChild(table("Searches by country, 30 days", [{ key: "country", label: "Country" }, { key: "n", label: "Searches", num: true }], d.searches_by_country || []));
    g.appendChild(table("Searches by region and city, 30 days", [{ key: "country", label: "Country" }, { key: "region", label: "Region" }, { key: "city", label: "City" }, { key: "n", label: "Searches", num: true }], d.searches_by_place || []));
    root.appendChild(g);
  }

  fetch("api/stats", { headers: { accept: "application/json" } })
    .then(function (r) {
      if (r.status === 503) { throw new Error("Admin is not configured yet (ACCESS_TEAM_DOMAIN and ACCESS_AUD)."); }
      if (!r.ok) { throw new Error("Could not load stats (" + r.status + ")."); }
      return r.json();
    })
    .then(render)
    .catch(function (e) { statusEl.textContent = e.message; });
})();
