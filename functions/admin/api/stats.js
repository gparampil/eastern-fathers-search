// GET /admin/api/stats: numbers for the dashboard.
import { requireAccess } from "../../_lib/access.js";
import quarantine from "../../_lib/quarantine.json" with { type: "json" };

function cutoff(days, now = new Date()) {
  return new Date(now.getTime() - days * 86400000).toISOString().slice(0, 16) + "Z";
}

export async function onRequest({ request, env }) {
  const denied = await requireAccess(request, env);
  if (denied) { return denied; }
  if (request.method !== "GET") { return new Response("method not allowed", { status: 405, headers: { allow: "GET" } }); }
  if (!env.DB) { return new Response("database not configured", { status: 503 }); }
  const d7 = cutoff(7), d30 = cutoff(30);
  const topSearches = (since) => env.DB.prepare(
    "SELECT q, COUNT(*) AS n, ROUND(AVG(results), 1) AS avg_results FROM events WHERE kind = 'search' AND ts >= ? GROUP BY q ORDER BY n DESC, q LIMIT 25").bind(since);
  const topZero = (since) => env.DB.prepare(
    "SELECT q, COUNT(*) AS n FROM events WHERE kind = 'search' AND zero = 1 AND ts >= ? GROUP BY q ORDER BY n DESC, q LIMIT 25").bind(since);
  const [s7, s30, z7, z30, reqs, opened, filters, daily, totals, byCountry, byPlace, topicAct, dailyAct, actCountry, actPlace, act30, topPages] = await env.DB.batch([
    topSearches(d7), topSearches(d30), topZero(d7), topZero(d30),
    env.DB.prepare("SELECT id, ts, text, source, status FROM requests ORDER BY id DESC LIMIT 200"),
    env.DB.prepare("SELECT passage_id, COUNT(*) AS n FROM events WHERE kind = 'open' AND ts >= ? GROUP BY passage_id ORDER BY n DESC, passage_id LIMIT 25").bind(d30),
    env.DB.prepare("SELECT filter_type, filter_value, COUNT(*) AS n FROM events WHERE kind = 'filter' AND ts >= ? GROUP BY filter_type, filter_value ORDER BY n DESC, filter_value LIMIT 50").bind(d30),
    env.DB.prepare("SELECT substr(ts, 1, 10) AS day, COUNT(*) AS n FROM events WHERE kind = 'search' AND ts >= ? GROUP BY day ORDER BY day").bind(d30),
    env.DB.prepare("SELECT (SELECT COUNT(*) FROM events) AS events, (SELECT COUNT(*) FROM requests) AS requests, (SELECT COUNT(*) FROM requests WHERE status = 'new') AS new_requests"),
    env.DB.prepare("SELECT COALESCE(country, 'unknown') AS country, COUNT(*) AS n FROM events WHERE kind = 'search' AND ts >= ? GROUP BY 1 ORDER BY n DESC, country LIMIT 50").bind(d30),
    env.DB.prepare("SELECT COALESCE(country, 'unknown') AS country, COALESCE(region, '') AS region, COALESCE(city, '') AS city, COUNT(*) AS n FROM events WHERE kind = 'search' AND ts >= ? GROUP BY 1, 2, 3 ORDER BY n DESC, country, region, city LIMIT 50").bind(d30),
    env.DB.prepare("SELECT filter_value AS topic, SUM(chosen) AS chosen, SUM(page_visits) AS page_visits, SUM(opened) AS opened FROM (" +
      "SELECT filter_value, CASE WHEN kind = 'filter' AND (page IS NULL OR page NOT LIKE '/topics/%') THEN 1 ELSE 0 END AS chosen, " +
      "CASE WHEN kind = 'filter' AND page LIKE '/topics/%' THEN 1 ELSE 0 END AS page_visits, " +
      "CASE WHEN kind = 'open' THEN 1 ELSE 0 END AS opened " +
      "FROM events WHERE ts >= ? AND kind IN ('filter', 'open') AND filter_type = 'topic' AND filter_value IS NOT NULL) " +
      "GROUP BY filter_value ORDER BY SUM(chosen) + SUM(page_visits) + SUM(opened) DESC, filter_value LIMIT 70").bind(d30),
    env.DB.prepare("SELECT substr(ts, 1, 10) AS day, SUM(kind = 'search') AS searches, SUM(kind = 'filter' AND filter_type = 'topic') AS topic_views, SUM(kind = 'open') AS opens, SUM(kind = 'view') AS views " +
      "FROM events WHERE ts >= ? GROUP BY day ORDER BY day").bind(d30),
    env.DB.prepare("SELECT COALESCE(country, 'unknown') AS country, SUM(kind = 'view') AS views, SUM(kind != 'view') AS actions, COUNT(*) AS n FROM events WHERE ts >= ? GROUP BY 1 ORDER BY n DESC, country LIMIT 50").bind(d30),
    env.DB.prepare("SELECT COALESCE(country, 'unknown') AS country, COALESCE(region, '') AS region, COALESCE(city, '') AS city, SUM(kind = 'view') AS views, SUM(kind != 'view') AS actions, COUNT(*) AS n FROM events WHERE ts >= ? GROUP BY 1, 2, 3 ORDER BY n DESC, country, region, city LIMIT 50").bind(d30),
    env.DB.prepare("SELECT SUM(kind = 'filter' AND filter_type = 'topic') AS topic_views_30d, SUM(kind = 'open') AS opens_30d, SUM(kind = 'view') AS views_30d FROM events WHERE ts >= ?").bind(d30),
    env.DB.prepare("SELECT page, COUNT(*) AS views FROM events WHERE kind = 'view' AND page IS NOT NULL AND ts >= ? GROUP BY page ORDER BY views DESC, page LIMIT 30").bind(d30)
  ]);
  const body = {
    generated: new Date().toISOString(),
    quarantine: { chunks: quarantine.chunks.length, passages: quarantine.passages },  // garbled OCR hidden from readers (fsearch/quarantine.py); not from the database
    totals: Object.assign({}, totals.results[0], { topic_views_30d: (act30.results[0] || {}).topic_views_30d || 0, opens_30d: (act30.results[0] || {}).opens_30d || 0, views_30d: (act30.results[0] || {}).views_30d || 0 }),
    top_searches: { d7: s7.results, d30: s30.results },
    top_zero_searches: { d7: z7.results, d30: z30.results },
    requests: reqs.results,
    top_opened: opened.results,
    filter_use: filters.results,
    daily_searches: daily.results,
    searches_by_country: byCountry.results,
    searches_by_place: byPlace.results,
    topic_activity: topicAct.results,
    daily_activity: dailyAct.results,
    activity_by_country: actCountry.results,
    activity_by_place: actPlace.results,
    top_pages: topPages.results
  };
  return new Response(JSON.stringify(body), { headers: { "content-type": "application/json", "cache-control": "no-store" } });
}
