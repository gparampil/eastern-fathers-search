// Validation of what the browser may send. Returns {ok: true, row} or {ok: false, error}.
// Nothing here looks at who sent it, and nothing identifying is ever put in a row.
import { MAX_QUERY, MAX_REQUEST, MAX_NOTE, analyticsText, isSensitive, normalise } from "./redact.js";
import { normQ } from "./rules.js";
import { clean } from "./embedding.js";
import corpus from "./corpus.json" with { type: "json" };

export const MAX_BODY_BYTES = 2048;
export const KINDS = ["search", "open", "filter", "view"];
export const FILTER_TYPES = ["topic", "author"];
export const SOURCES = ["box", "zero-result"];
export const STATUSES = ["new", "planned", "done", "declined"];
export const VOTES = { up: 1, down: -1 };
export const REASONS = ["garbled", "citation", "off-topic", "other"];
export const REPORT_STATUSES = ["new", "done", "declined"];

const CHUNK = /^c\d{1,6}$/;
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
  if (o.kind === "view") {
    // A page view keeps only the page. Everything else the client sent is dropped, and the admin pages are never counted.
    if (row.page === null || row.page.startsWith("/admin")) { return { ok: false, error: "bad page" }; }
    return { ok: true, row };
  }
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
    // Optional topic context. Anything else in these fields is ignored, not rejected, so old and odd clients keep working.
    if (o.filter_type === "topic" && typeof o.filter_value === "string" && FILTER_VALUE.test(o.filter_value)) {
      row.filter_type = "topic";
      row.filter_value = o.filter_value.toLowerCase();
    }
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

/** Optional chunk ("c<n>") and match score (0 to 1, 4 decimals) that a vote or report may carry. Old clients send neither. */
function chunkAndScore(o, withScore) {
  let chunk = null, score = null;
  if (o.chunk !== undefined && o.chunk !== null) {
    if (typeof o.chunk !== "string" || !CHUNK.test(o.chunk)) { return { error: "bad chunk" }; }
    chunk = o.chunk;
  }
  if (withScore && o.score !== undefined && o.score !== null) {
    if (typeof o.score !== "number" || !Number.isFinite(o.score) || o.score < 0 || o.score > 1) { return { error: "bad score" }; }
    score = Math.round(o.score * 10000) / 10000;
  }
  return { chunk, score };
}

/** A "was this helpful?" vote on one passage for one search. No identifier, no geography. */
export function validateFeedback(o, now = new Date()) {
  if (!isPlainObject(o)) { return { ok: false, error: "body must be an object" }; }
  if (typeof o.q !== "string") { return { ok: false, error: "q required" }; }
  const q = analyticsText(o.q, MAX_QUERY);
  if (!q) { return { ok: false, error: "empty q" }; }
  if (typeof o.passage_id !== "string" || !PASSAGE_ID.test(o.passage_id)) { return { ok: false, error: "bad passage_id" }; }
  if (typeof o.vote !== "string" || !Object.prototype.hasOwnProperty.call(VOTES, o.vote)) { return { ok: false, error: "bad vote" }; }
  const cs = chunkAndScore(o, true);
  if (cs.error) { return { ok: false, error: cs.error }; }
  return { ok: true, row: { ts: hourStamp(now), q, passage_id: o.passage_id, vote: VOTES[o.vote], chunk: cs.chunk, score: cs.score } };
}

/** A problem report on one passage. The note is free text from the public, so it gets the same redaction as a query. */
export function validateReport(o, now = new Date()) {
  if (!isPlainObject(o)) { return { ok: false, error: "body must be an object" }; }
  if (typeof o.passage_id !== "string" || !PASSAGE_ID.test(o.passage_id)) { return { ok: false, error: "bad passage_id" }; }
  if (typeof o.reason !== "string" || !REASONS.includes(o.reason)) { return { ok: false, error: "bad reason" }; }
  const cs = chunkAndScore(o, false);
  if (cs.error) { return { ok: false, error: cs.error }; }
  const row = { ts: hourStamp(now), passage_id: o.passage_id, reason: o.reason, note: null, q: null, topic: null, chunk: cs.chunk, status: "new" };
  if (o.note !== undefined && o.note !== null) {
    if (typeof o.note !== "string") { return { ok: false, error: "bad note" }; }
    row.note = analyticsText(o.note, MAX_NOTE) || null;
  }
  if (typeof o.q === "string") { row.q = analyticsText(o.q, MAX_QUERY) || null; }
  if (typeof o.topic === "string" && FILTER_VALUE.test(o.topic)) { row.topic = o.topic.toLowerCase(); }
  return { ok: true, row };
}

export function validateReportStatus(o) {
  if (!isPlainObject(o)) { return { ok: false, error: "body must be an object" }; }
  if (!Number.isInteger(o.id) || o.id < 1) { return { ok: false, error: "bad id" }; }
  if (typeof o.status !== "string" || !REPORT_STATUSES.includes(o.status)) { return { ok: false, error: "bad status" }; }
  return { ok: true, row: { id: o.id, status: o.status } };
}

export const RULE_KINDS = ["hide", "pin", "synonym"];
export const RULE_SCOPES = ["everywhere", "search", "topic"];
export const RULE_ACTIONS = ["create", "deactivate", "activate", "topic-request"];
const TERM = /^[\p{L}\p{M}][\p{L}\p{M} '\u2019\-]*$/u;
const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

/** One editorial rule from the admin. hide: everywhere | search (q) | topic (topic), each with a chunk; pin: search or topic,
 *  with a chunk; synonym: everywhere, with term and expansion and no chunk. v is the corpus version now, never from the client. */
export function validateRule(o, now = new Date()) {
  if (!isPlainObject(o)) { return { ok: false, error: "body must be an object" }; }
  if (typeof o.kind !== "string" || !RULE_KINDS.includes(o.kind)) { return { ok: false, error: "bad kind" }; }
  if (typeof o.scope !== "string" || !RULE_SCOPES.includes(o.scope)) { return { ok: false, error: "bad scope" }; }
  const row = { ts: hourStamp(now), kind: o.kind, scope: o.scope, q: null, topic: null, chunk: null, passage_id: null,
                term: null, expansion: null, v: corpus.v, note: null };
  if (o.kind === "synonym") {
    if (o.scope !== "everywhere") { return { ok: false, error: "bad scope" }; }
    if (o.chunk !== undefined && o.chunk !== null) { return { ok: false, error: "bad chunk" }; }
    if (typeof o.term !== "string") { return { ok: false, error: "bad term" }; }
    const term = normalise(o.term, 41);
    if (Array.from(term).length < 2 || Array.from(term).length > 40 || !TERM.test(term)) { return { ok: false, error: "bad term" }; }
    if (typeof o.expansion !== "string") { return { ok: false, error: "bad expansion" }; }
    const exp = clean(o.expansion);
    if (Array.from(exp).length < 2 || Array.from(exp).length > 80 || isSensitive(exp)) { return { ok: false, error: "bad expansion" }; }
    row.term = term; row.expansion = exp;
  } else {
    if (o.kind === "pin" && o.scope === "everywhere") { return { ok: false, error: "bad scope" }; }
    if (typeof o.chunk !== "string" || !CHUNK.test(o.chunk)) { return { ok: false, error: "bad chunk" }; }
    row.chunk = o.chunk;
    if (o.scope === "search") {
      const q = typeof o.q === "string" ? normQ(o.q) : "";
      if (!q || q === "[redacted]") { return { ok: false, error: "bad q" }; }
      row.q = q;
    } else if (o.scope === "topic") {
      if (typeof o.topic !== "string" || !has(corpus.topic_passages, o.topic)) { return { ok: false, error: "bad topic" }; }
      row.topic = o.topic;
    }
    if (o.passage_id !== undefined && o.passage_id !== null) {
      if (typeof o.passage_id !== "string" || !PASSAGE_ID.test(o.passage_id)) { return { ok: false, error: "bad passage_id" }; }
      row.passage_id = o.passage_id;
    }
  }
  if (o.note !== undefined && o.note !== null) {
    if (typeof o.note !== "string") { return { ok: false, error: "bad note" }; }
    row.note = analyticsText(o.note, 120) || null;
  }
  return { ok: true, row };
}

/** The body of POST /admin/api/rules: {action: "create", ...rule} | {action: "deactivate" | "activate", id} | {action: "topic-request", q}. */
export function validateRuleAction(o, now = new Date()) {
  if (!isPlainObject(o)) { return { ok: false, error: "body must be an object" }; }
  if (typeof o.action !== "string" || !RULE_ACTIONS.includes(o.action)) { return { ok: false, error: "bad action" }; }
  if (o.action === "create") {
    const v = validateRule(o, now);
    return v.ok ? { ok: true, action: "create", row: v.row } : v;
  }
  if (o.action === "topic-request") {
    const text = typeof o.q === "string" ? normQ(o.q) : "";
    if (!text || text === "[redacted]") { return { ok: false, error: "bad q" }; }
    return { ok: true, action: "topic-request", row: { ts: hourStamp(now), text, source: "box", status: "new" } };
  }
  if (!Number.isInteger(o.id) || o.id < 1) { return { ok: false, error: "bad id" }; }
  return { ok: true, action: o.action, id: o.id };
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
