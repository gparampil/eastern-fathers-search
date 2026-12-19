// POST /admin/api/rules: editorial rules and topic suggestions.
//   {action: "create", kind, scope, q?, topic?, chunk?, passage_id?, term?, expansion?, note?}
//   {action: "deactivate", id} | {action: "activate", id}     (an undone rule stays in the table as active = 0)
//   {action: "topic-request", q}                              (queues a frequent search in the requests table; topics need an offline rebuild)
// Changes reach /api/semantic and /api/rules within about a minute (the Worker's rules cache).
import { requireAccess, sameOrigin } from "../../_lib/access.js";
import { readJsonCapped, isJsonRequest, validateRuleAction } from "../../_lib/validate.js";

const json = (status, obj) => new Response(JSON.stringify(obj), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });

const SAME = "SELECT id FROM rules WHERE active = 1 AND kind = ? AND scope = ? AND IFNULL(q, '') = ? AND IFNULL(topic, '') = ? AND IFNULL(chunk, '') = ? AND IFNULL(term, '') = ? AND IFNULL(expansion, '') = ? AND id != ?";
const sameBinds = (r, id) => [r.kind, r.scope, r.q || "", r.topic || "", r.chunk || "", r.term || "", r.expansion || "", id];

export async function onRequest({ request, env }) {
  const denied = await requireAccess(request, env);
  if (denied) { return denied; }
  if (request.method !== "POST") { return new Response("method not allowed", { status: 405, headers: { allow: "POST" } }); }
  if (!sameOrigin(request)) { return json(403, { ok: false, error: "cross-origin" }); }
  if (!env.DB) { return json(503, { ok: false, error: "database not configured" }); }
  if (!isJsonRequest(request)) { return json(415, { ok: false, error: "content-type must be application/json" }); }
  const body = await readJsonCapped(request);
  if (body.tooLarge) { return json(413, { ok: false, error: "too large" }); }
  if (body.invalid) { return json(400, { ok: false, error: "invalid json" }); }
  const v = validateRuleAction(body.value);
  if (!v.ok) { return json(400, { ok: false, error: v.error }); }

  if (v.action === "topic-request") {
    const r = v.row;
    await env.DB.prepare("INSERT INTO requests (ts, text, source, status) VALUES (?, ?, ?, ?)").bind(r.ts, r.text, r.source, r.status).run();
    return json(201, { ok: true });
  }
  if (v.action === "create") {
    const r = v.row;
    if (await env.DB.prepare(SAME).bind(...sameBinds(r, 0)).first()) { return json(409, { ok: false, error: "that rule already exists" }); }
    const res = await env.DB.prepare("INSERT INTO rules (ts, kind, scope, q, topic, chunk, passage_id, term, expansion, v, note, active) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)")
      .bind(r.ts, r.kind, r.scope, r.q, r.topic, r.chunk, r.passage_id, r.term, r.expansion, r.v, r.note).run();
    return json(201, { ok: true, id: (res.meta && res.meta.last_row_id) || null });
  }
  if (v.action === "activate") {
    const row = await env.DB.prepare("SELECT kind, scope, q, topic, chunk, term, expansion FROM rules WHERE id = ?").bind(v.id).first();
    if (!row) { return json(404, { ok: false, error: "no such rule" }); }
    if (await env.DB.prepare(SAME).bind(...sameBinds(row, v.id)).first()) { return json(409, { ok: false, error: "that rule already exists" }); }
  }
  const res = await env.DB.prepare("UPDATE rules SET active = ? WHERE id = ?").bind(v.action === "activate" ? 1 : 0, v.id).run();
  if (!res.meta || res.meta.changes === 0) { return json(404, { ok: false, error: "no such rule" }); }
  return json(200, { ok: true });
}
