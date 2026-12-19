// GET /admin/api/feedback: helpfulness votes grouped by search and passage, and the latest problem reports.
import { requireAccess } from "../../_lib/access.js";

export async function onRequest({ request, env }) {
  const denied = await requireAccess(request, env);
  if (denied) { return denied; }
  if (request.method !== "GET") { return new Response("method not allowed", { status: 405, headers: { allow: "GET" } }); }
  if (!env.DB) { return new Response("database not configured", { status: 503 }); }
  const [votes, reports] = await env.DB.batch([
    env.DB.prepare("SELECT q, passage_id, SUM(CASE WHEN vote = 1 THEN 1 ELSE 0 END) AS up, SUM(CASE WHEN vote = -1 THEN 1 ELSE 0 END) AS down FROM feedback GROUP BY q, passage_id ORDER BY MAX(ts) DESC, MAX(id) DESC LIMIT 200"),
    env.DB.prepare("SELECT id, ts, passage_id, chunk, reason, note, q, topic, status FROM reports ORDER BY id DESC LIMIT 200")
  ]);
  return new Response(JSON.stringify({ votes: votes.results, reports: reports.results }), { headers: { "content-type": "application/json", "cache-control": "no-store" } });
}
