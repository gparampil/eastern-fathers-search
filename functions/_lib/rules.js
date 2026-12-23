// Editorial rules (table `rules`, migrations/0004_rules.sql): hide a chunk, pin a chunk, add a search synonym.
// Shared by /api/semantic (applies them), /api/rules (publishes the chunk numbers only) and the admin functions.
// A rule holds the normalised wording of a search, never anything about who searched.
import { MAX_QUERY, normalise, isSensitive } from "./redact.js";
import { EMBEDDING } from "./embedding.js";

export const CACHE_MS = 60000;
export const RETRY_MS = 10000; // after a failed read, do not ask the database again for this long

/** A search's wording as stored in a search-scoped rule: lower-cased, spaces collapsed, at most 80 characters.
 *  "" for sensitive text and for text that is longer than 80 characters once cleaned (a long query never matches a rule). */
export function normQ(text) {
  if (typeof text !== "string" || isSensitive(text)) { return ""; }
  const cleaned = normalise(text, MAX_QUERY + 1);
  return Array.from(cleaned).length > MAX_QUERY ? "" : cleaned;
}

/** Chunk number of "c<n>"; -1 for any other shape. */
export function chunkNo(id) {
  const m = /^c(\d{1,6})$/.exec(String(id));
  return m ? Number(m[1]) : -1;
}

let cache = { at: 0, failAt: -Infinity, rules: null };
/** Forget the cached rules (tests). */
export function resetRulesCache() { cache = { at: 0, failAt: -Infinity, rules: null }; }

/** The active rules, in id order, cached in memory for 60 seconds. Never throws: on a missing database or any error it
 *  returns the last good set (or an empty one) and logs the message only. */
export async function loadRules(env, now = Date.now()) {
  const t = Number(now);
  const last = () => (cache.rules ? cache.rules : []);
  if (!env || !env.DB) { return last(); }
  if (cache.rules && t - cache.at < CACHE_MS) { return cache.rules; }
  if (t - cache.failAt < RETRY_MS) { return last(); }
  try {
    const res = await env.DB.prepare("SELECT id, kind, scope, q, topic, chunk, term, expansion FROM rules WHERE active = 1 ORDER BY id").all();
    const rules = (res && res.results) || [];
    cache = { at: t, failAt: -Infinity, rules };
    return rules;
  } catch (e) {
    console.error("rules not loaded: " + (e && e.message));
    cache.failAt = t;
    return last();
  }
}

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\\/]/g, "\\$&");

/** q with each matching synonym's expansion appended once (a synonym matches when its term is a whole word or phrase of q,
 *  any case). The result is cut to the longest query the embedding accepts. */
export function expandQuery(q, rules) {
  let out = q;
  const added = new Set();
  for (const r of rules || []) {
    if (r.kind !== "synonym" || !r.term || !r.expansion) { continue; }
    if (added.has(r.expansion)) { continue; }
    const re = new RegExp("(^|[^\\p{L}\\p{N}])" + escapeRe(r.term) + "(?![\\p{L}\\p{N}])", "iu");
    if (re.test(q)) { out += " " + r.expansion; added.add(r.expansion); }
  }
  const chars = Array.from(out);
  return chars.length > EMBEDDING.max_query_chars ? chars.slice(0, EMBEDDING.max_query_chars).join("").replace(/ +$/, "") : out;
}

const appliesTo = (r, nq, topic) =>
  r.scope === "everywhere" || (r.scope === "search" && nq !== "" && r.q === nq) || (r.scope === "topic" && topic !== null && topic !== undefined && r.topic === topic);

/** Chunk numbers pinned for this search or topic, in rule id order, minus hidden ones. With an author filter
 *  (ctx.authorIdx !== -1, ctx.authorOf(n) gives a chunk's author index) a chunk of another author is skipped. */
export function pinnedChunks(rules, ctx) {
  const nq = normQ(ctx.q || "");
  const topic = ctx.topic === undefined ? null : ctx.topic;
  const hidden = new Set();
  for (const r of rules || []) { if (r.kind === "hide" && appliesTo(r, nq, topic)) { hidden.add(chunkNo(r.chunk)); } }
  const out = [];
  const sorted = (rules || []).filter((r) => r.kind === "pin").sort((a, b) => a.id - b.id);
  for (const r of sorted) {
    if (r.scope === "everywhere" || !appliesTo(r, nq, topic)) { continue; }
    const n = chunkNo(r.chunk);
    if (n < 0 || hidden.has(n) || out.includes(n)) { continue; }
    if (ctx.authorIdx !== undefined && ctx.authorIdx !== -1 && ctx.authorOf && ctx.authorOf(n) !== ctx.authorIdx) { continue; }
    out.push(n);
  }
  return out;
}

/** matches: [{id: "c12", score}, ...] best first. Drops hidden chunks, then moves pinned ones that are present to the front
 *  (rule id order); the rest keep their order. ctx: {q, topic (id or null), authorIdx, authorOf?}. */
export function applyRules(matches, ctx, rules) {
  const nq = normQ(ctx.q || "");
  const topic = ctx.topic === undefined ? null : ctx.topic;
  const hidden = new Set();
  for (const r of rules || []) { if (r.kind === "hide" && appliesTo(r, nq, topic)) { hidden.add(chunkNo(r.chunk)); } }
  const kept = matches.filter((m) => !hidden.has(chunkNo(m.id)));
  const pins = pinnedChunks(rules, ctx);
  if (!pins.length) { return kept; }
  const byNo = new Map(kept.map((m) => [chunkNo(m.id), m]));
  const front = pins.filter((n) => byNo.has(n)).map((n) => byNo.get(n));
  const frontSet = new Set(front);
  return front.concat(kept.filter((m) => !frontSet.has(m)));
}

/** What the public may see: chunk numbers only. Never a search wording, term, expansion or note. */
export function publicRules(rules, quarantined) {
  const hide = [], topic_hide = {}, topic_pin = {};
  const add = (o, k, n) => { (o[k] = o[k] || []); if (!o[k].includes(n)) { o[k].push(n); } };
  for (const r of (rules || []).slice().sort((a, b) => a.id - b.id)) {
    const n = chunkNo(r.chunk);
    if (n < 0 || (quarantined && quarantined.has(n))) { continue; }  // a quarantined chunk is hidden anyway and can never be pinned
    if (r.kind === "hide" && r.scope === "everywhere") { if (!hide.includes(n)) { hide.push(n); } }
    else if (r.kind === "hide" && r.scope === "topic" && r.topic) { add(topic_hide, r.topic, n); }
    else if (r.kind === "pin" && r.scope === "topic" && r.topic) { add(topic_pin, r.topic, n); }
  }
  return { hide, topic_hide, topic_pin };
}
