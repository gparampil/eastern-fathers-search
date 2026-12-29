// Exact rescore: a vector index gives approximate candidates, then cosine is recomputed from the stored vectors.
// An excerpt trimmed from the site's search code. Left out: editorial rules, quarantine, topic and author filters,
// timeouts and the HTTP handler. The index and the vector size are passed in as arguments.

// The index returns at most 100 ids without values or metadata. At 128 dimensions its scores are approximate
// (a vector against itself scores 0.72, not 1.0), so it only chooses the candidates.
export const TOP_K = 100;
// Matches scoring below this cosine similarity are dropped, after the exact rescore.
export const MIN_SCORE = 0.80;
export const GET_BY_IDS_MAX = 20; // getByIds takes at most 20 ids a call

export function cosine(a, b) {
  let dot = 0, na = 0, nb = 0;
  for (let i = 0; i < a.length; i++) { dot += a[i] * b[i]; na += a[i] * a[i]; nb += b[i] * b[i]; }
  return na && nb ? dot / Math.sqrt(na * nb) : 0;
}

/** Chunk number of an id "c<n>"; NaN for any other shape. */
const chunkNo = (id) => Number(String(id).slice(1));

/**
 * Exact scores for ids: their vectors from getByIds (20 a call, in parallel), cosine to vec, best first, ties by chunk number.
 * Missing or wrong-length vectors are skipped. No ids: no call, an empty answer.
 */
export async function rescore(index, vec, ids, dimensions) {
  if (ids.length === 0) { return { matches: [] }; }
  const calls = [];
  for (let i = 0; i < ids.length; i += GET_BY_IDS_MAX) { calls.push(index.getByIds(ids.slice(i, i + GET_BY_IDS_MAX))); }
  const got = [].concat(...(await Promise.all(calls)));
  const matches = [];
  for (const r of got) {
    if (!r || typeof r.id !== "string" || !r.values || r.values.length !== dimensions) { continue; }
    matches.push({ id: r.id, score: cosine(vec, r.values) });
  }
  matches.sort((a, b) => b.score - a.score || (chunkNo(a.id) - chunkNo(b.id)) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return { matches };
}

/** Candidates from the index, exact rescore, then the floor. Returns [{id, score}], best first. */
export async function search(index, vec, { dimensions, floor = MIN_SCORE }) {
  if (!Array.isArray(vec) || vec.length !== dimensions) { throw new Error("bad embedding"); }
  const found = await index.query(vec, { topK: TOP_K, returnValues: false, returnMetadata: "none" });
  const ids = ((found && found.matches) || []).map((m) => m.id);
  const res = await rescore(index, vec, ids, dimensions);
  // Ids came back but no vector did: the index or the binding is broken. An error, not a false "no results".
  if (ids.length > 0 && res.matches.length === 0) { throw new Error("no vectors returned for " + ids.length + " ids"); }
  return res.matches.filter((m) => m.score >= floor);
}
