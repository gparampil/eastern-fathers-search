// Validation of what the browser may send. Returns {ok: true, row} or {ok: false, error}.
// Nothing here looks at who sent it, and nothing identifying is ever put in a row.
import { MAX_QUERY, MAX_REQUEST, analyticsText } from "./redact.js";

export const MAX_BODY_BYTES = 2048;
export const KINDS = ["search", "open", "filter"];
export const FILTER_TYPES = ["topic", "author"];
export const SOURCES = ["box", "zero-result"];
export const STATUSES = ["new", "planned", "done", "declined"];

const PASSAGE_ID = /^[A-Za-z0-9._:\-]{1,120}$/;
const FILTER_VALUE = /^[a-z0-9][a-z0-9\-_]{0,59}$/i;
const PAGE = /^\/[A-Za-z0-9._\/\-]{0,59}$/;

/** UTC ISO timestamp cut to the hour, e.g. 2026-12-11T09:00Z. Coarse on purpose: with city and query
 *  stored, a minute-level time could single out one visitor in a small town. */
export function hourStamp(now = new Date()) {
  return now.toISOString().slice(0, 13) + ":00Z";
}

/** True when the request declares a JSON body: content-type application/json, any case, parameters allowed. */
export function isJsonRequest(request) {
  const ct = request.headers.get("content-type") || "";
  return /^application\/json\s*(;|$)/i.test(ct.trim());
}

const GEO_MAX = 64;

/** Country, region and city from Cloudflare's request.cf, or nulls. Only these three fields are ever read;
 *  nothing the client sends is used, and no IP, coordinates, postal code, timezone or ASN is kept. */
export function geoFromRequest(request) {
  const cf = (request && request.cf) || {};
  const clean = (v) => {
    if (typeof v !== "string") { return null; }
    const t = Array.from(v.replace(/[\u0000-\u001f\u007f]/g, " ").trim()).slice(0, GEO_MAX).join("").trim();
    return t || null;
  };
  return { country: clean(cf.country), region: clean(cf.region), city: clean(cf.city) };
}

function isPlainObject(o) { return o !== null && typeof o === "object" && !Array.isArray(o); }

export function validateEvent(o, now = new Date()) {
  if (!isPlainObject(o)) { return { ok: false, error: "body must be an object" }; }
  if (typeof o.kind !== "string" || !KINDS.includes(o.kind)) { return { ok: false, error: "bad kind" }; }
  const row = { ts: hourStamp(now), kind: o.kind, q: null, results: null, zero: null,
                passage_id: null, filter_type: null, filter_value: null, page: null };
  if (typeof o.page === "string" && PAGE.test(o.page)) { row.page = o.page; }
  if (o.kind === "search") {
    if (typeof o.q !== "string") { return { ok: false, error: "q required" }; }
    const q = analyticsText(o.q, MAX_QUERY);
    if (!q) { return { ok: false, error: "empty q" }; }
    row.q = q;
    if (!Number.isInteger(o.results) || o.results < 0 || o.results > 1000000) { return { ok: false, error: "bad results" }; }
    row.results = o.results;
    row.zero = o.results === 0 ? 1 : 0;
  } else if (o.kind === "open") {
    if (typeof o.passage_id !== "string" || !PASSAGE_ID.test(o.passage_id)) { return { ok: false, error: "bad passage_id" }; }
    row.passage_id = o.passage_id;
  } else {
    if (!FILTER_TYPES.includes(o.filter_type)) { return { ok: false, error: "bad filter_type" }; }
    if (typeof o.filter_value !== "string" || !FILTER_VALUE.test(o.filter_value)) { return { ok: false, error: "bad filter_value" }; }
    row.filter_type = o.filter_type;
    row.filter_value = o.filter_value.toLowerCase();
  }
  return { ok: true, row };
}

export function validateRequest(o, now = new Date()) {
  if (!isPlainObject(o)) { return { ok: false, error: "body must be an object" }; }
  if (typeof o.text !== "string") { return { ok: false, error: "text required" }; }
  if (typeof o.source !== "string" || !SOURCES.includes(o.source)) { return { ok: false, error: "bad source" }; }
  const text = analyticsText(o.text, MAX_REQUEST);
  if (!text) { return { ok: false, error: "empty text" }; }
  return { ok: true, row: { ts: hourStamp(now), text, source: o.source, status: "new" } };
}

export function validateStatusChange(o) {
  if (!isPlainObject(o)) { return { ok: false, error: "body must be an object" }; }
  if (!Number.isInteger(o.id) || o.id < 1) { return { ok: false, error: "bad id" }; }
  if (typeof o.status !== "string" || !STATUSES.includes(o.status)) { return { ok: false, error: "bad status" }; }
  return { ok: true, row: { id: o.id, status: o.status } };
}

/** Read a request body as JSON, refusing anything over `limit` bytes without buffering it all.
 *  Returns {tooLarge: true}, {invalid: true} or {value}. */
export async function readJsonCapped(request, limit = MAX_BODY_BYTES) {
  const declared = Number(request.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > limit) { return { tooLarge: true }; }
  if (!request.body) { return { invalid: true }; }
  const reader = request.body.getReader();
  const chunks = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) { break; }
    total += value.byteLength;
    if (total > limit) { try { await reader.cancel(); } catch (e) { /* ignore */ } return { tooLarge: true }; }
    chunks.push(value);
  }
  const buf = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) { buf.set(c, off); off += c.byteLength; }
  try { return { value: JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(buf)) }; }
  catch (e) { return { invalid: true }; }
}
