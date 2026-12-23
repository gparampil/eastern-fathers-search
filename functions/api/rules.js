// GET /api/rules: the editorial rules the browser must apply itself (topic browse with no query happens in the page).
// Chunk numbers only: no search wording, synonym or note ever leaves through this public endpoint.
//   { hide: [n, ...], topic_hide: { topic: [n, ...] }, topic_pin: { topic: [n, ...] }, v }
// Cached for 60 s, the same as the Worker's own cache of the rules.
import corpus from "../_lib/corpus.json" with { type: "json" };
import quarantine from "../_lib/quarantine.json" with { type: "json" };
import { loadRules, publicRules } from "../_lib/rules.js";
import { makeLimiter, visitorKey } from "../_lib/ratelimit.js";

const limiter = makeLimiter({ capacity: 60, refillPerSec: 1 });
const json = (status, obj, extra = {}) => new Response(JSON.stringify(obj), { status, headers: { "content-type": "application/json", "cache-control": "no-store", ...extra } });

export async function onRequest({ request, env }) {
  if (request.method !== "GET") { return json(405, { ok: false, error: "method not allowed" }, { allow: "GET" }); }
  if (!limiter.take(await visitorKey(request))) { return json(429, { ok: false, error: "slow down" }, { "retry-after": "10" }); }
  const rules = await loadRules(env);
  return json(200, { ...publicRules(rules, new Set(quarantine.chunks)), v: corpus.v }, { "cache-control": "public, max-age=60" });
}
