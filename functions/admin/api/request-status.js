// POST /admin/api/request-status {id, status}: triage a request.
import { requireAccess, sameOrigin } from "../../_lib/access.js";
import { readJsonCapped, isJsonRequest, validateStatusChange } from "../../_lib/validate.js";

const json = (status, obj) => new Response(JSON.stringify(obj), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });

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
  const v = validateStatusChange(body.value);
  if (!v.ok) { return json(400, { ok: false, error: v.error }); }
  const res = await env.DB.prepare("UPDATE requests SET status = ? WHERE id = ?").bind(v.row.status, v.row.id).run();
  if (!res.meta || res.meta.changes === 0) { return json(404, { ok: false, error: "no such request" }); }
  return json(200, { ok: true });
}
