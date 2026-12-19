// GET /admin/api/digest: what the votes, reports and searches suggest, computed on request. Admin only.
// Votes are counted by distinct day (substr(ts, 1, 10)), not by click, so one person clicking five times is one day; the raw
// counts are returned beside them. The cut-off itself is never changed by a button: floor_check only says what the numbers show.
import { requireAccess } from "../../_lib/access.js";
import corpus from "../../_lib/corpus.json" with { type: "json" };

export const FLOOR_BANDS = [[0.80, 0.82], [0.82, 0.84], [0.84, 0.86], [0.86, 1]];
export const FLOOR_MIN_VOTES = 10;

/** One sentence about the lowest band, [0.80, 0.82): bands is [{up, down}, ...] in band order. */
export function floorSuggestion(bands) {
  const low = (bands && bands[0]) || { up: 0, down: 0 };
  const n = (low.up || 0) + (low.down || 0);
  if (n < FLOOR_MIN_VOTES) { return "Not enough votes yet near the cut-off (" + n + " of " + FLOOR_MIN_VOTES + ")"; }
  if ((low.down || 0) / n >= 0.7) { return "Consider raising the cut-off to 0.82"; }
  return "No change suggested";
}

const days = (since) => new Date(since).toISOString().slice(0, 13) + ":00Z";

export async function onRequest({ request, env }) {
  const denied = await requireAccess(request, env);
  if (denied) { return denied; }
  if (request.method !== "GET") { return new Response("method not allowed", { status: 405, headers: { allow: "GET" } }); }
  if (!env.DB) { return new Response("database not configured", { status: 503 }); }
  const now = Date.now(), d30 = days(now - 30 * 86400000);
  const votes = "SELECT q, passage_id, chunk, " +
    "COUNT(DISTINCT CASE WHEN vote = -1 THEN substr(ts, 1, 10) END) AS down_days, " +
    "COUNT(DISTINCT CASE WHEN vote = 1 THEN substr(ts, 1, 10) END) AS up_days, " +
    "SUM(CASE WHEN vote = -1 THEN 1 ELSE 0 END) AS down, SUM(CASE WHEN vote = 1 THEN 1 ELSE 0 END) AS up FROM feedback ";
  const [down, up, weak, repReason, repNew, bands, freq, rules] = await env.DB.batch([
    env.DB.prepare(votes + "WHERE ts >= ? GROUP BY q, passage_id, chunk HAVING down_days > up_days ORDER BY down_days DESC, down DESC, q, passage_id LIMIT 50").bind(d30),
    env.DB.prepare(votes + "GROUP BY q, passage_id, chunk HAVING up_days >= 1 AND up_days > down_days ORDER BY up_days DESC, up DESC, q, passage_id LIMIT 200"),
    env.DB.prepare("SELECT q, COUNT(*) AS n, SUM(zero) AS zero, ROUND(AVG(results), 1) AS avg_results FROM events WHERE kind = 'search' AND ts >= ? AND (zero = 1 OR results < 3) AND q IS NOT NULL AND q != '[redacted]' GROUP BY q ORDER BY n DESC, q LIMIT 50").bind(d30),
    env.DB.prepare("SELECT reason, COUNT(*) AS n FROM reports WHERE status = 'new' GROUP BY reason ORDER BY n DESC, reason"),
    env.DB.prepare("SELECT id, ts, passage_id, chunk, reason, note, q, topic FROM reports WHERE status = 'new' ORDER BY id DESC LIMIT 100"),
    env.DB.prepare("SELECT CASE WHEN score < 0.82 THEN 0 WHEN score < 0.84 THEN 1 WHEN score < 0.86 THEN 2 ELSE 3 END AS band, " +
      "SUM(CASE WHEN vote = 1 THEN 1 ELSE 0 END) AS up, SUM(CASE WHEN vote = -1 THEN 1 ELSE 0 END) AS down FROM feedback WHERE score IS NOT NULL AND score >= 0.80 GROUP BY band"),
    env.DB.prepare("SELECT q, COUNT(DISTINCT substr(ts, 1, 10)) AS days, COUNT(*) AS n FROM events WHERE kind = 'search' AND ts >= ? AND q IS NOT NULL AND q != '[redacted]' GROUP BY q HAVING days >= 3 ORDER BY days DESC, n DESC, q LIMIT 25").bind(d30),
    env.DB.prepare("SELECT id, ts, kind, scope, q, topic, chunk, passage_id, term, expansion, v, note, active FROM rules ORDER BY id DESC LIMIT 500")
  ]);
  const byBand = FLOOR_BANDS.map(([lo, hi], i) => {
    const r = bands.results.find((b) => b.band === i) || {};
    return { from: lo, to: hi, up: r.up || 0, down: r.down || 0 };
  });
  const upRows = up.results.filter((r, i) => r.up_days >= 2 || i < 25);
  const body = {
    generated: new Date(now).toISOString(),
    v: corpus.v,
    down_voted: down.results,
    up_voted: upRows,
    weak_searches: weak.results,
    reports_by_reason: repReason.results,
    new_reports: repNew.results,
    floor_check: { bands: byBand, suggestion: floorSuggestion(byBand) },
    frequent_searches: freq.results,
    rules: rules.results.map((r) => ({ ...r, stale: !!r.chunk && r.v !== corpus.v }))
  };
  return new Response(JSON.stringify(body), { headers: { "content-type": "application/json", "cache-control": "no-store" } });
}
