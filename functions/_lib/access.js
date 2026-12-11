// Cloudflare Access JWT verification with WebCrypto only.
// The admin area must never fall open: if ACCESS_TEAM_DOMAIN or ACCESS_AUD is unset the answer is 503.
const CERT_TTL_MS = 60 * 60 * 1000;
const REFETCH_COOLDOWN_MS = 60 * 1000;
const TEAM_DOMAIN = /^[a-z0-9]([a-z0-9\-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9\-]*[a-z0-9])?)+$/i;

let certCache = { domain: "", keys: null, at: 0, tried: 0 };

export function resetCertCache() { certCache = { domain: "", keys: null, at: 0, tried: 0 }; }

function b64urlToBytes(s) {
  s = s.replace(/-/g, "+").replace(/_/g, "/");
  while (s.length % 4) { s += "="; }
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) { out[i] = bin.charCodeAt(i); }
  return out;
}
const decodeJson = (s) => JSON.parse(new TextDecoder().decode(b64urlToBytes(s)));

async function getKeys(domain, fetchImpl, force) {
  const now = Date.now();
  const fresh = certCache.domain === domain && certCache.keys && now - certCache.at < CERT_TTL_MS;
  if (fresh && !force) { return certCache.keys; }
  if (force && certCache.domain === domain && now - certCache.tried < REFETCH_COOLDOWN_MS) { return certCache.keys || []; }
  certCache.tried = now;
  const res = await fetchImpl("https://" + domain + "/cdn-cgi/access/certs");
  if (!res.ok) { throw new Error("certs fetch failed"); }
  const body = await res.json();
  const keys = Array.isArray(body.keys) ? body.keys : [];
  certCache = { domain, keys, at: now, tried: now };
  return keys;
}

/** Verify a compact JWT. Returns the payload or throws. */
export async function verifyJwt(token, { domain, aud }, fetchImpl = fetch) {
  const parts = token.split(".");
  if (parts.length !== 3) { throw new Error("malformed"); }
  const header = decodeJson(parts[0]);
  if (header.alg !== "RS256" || typeof header.kid !== "string") { throw new Error("bad header"); }
  let keys = await getKeys(domain, fetchImpl, false);
  let jwk = keys.find((k) => k.kid === header.kid);
  if (!jwk) { keys = await getKeys(domain, fetchImpl, true); jwk = keys.find((k) => k.kid === header.kid); }
  if (!jwk) { throw new Error("unknown key"); }
  const key = await crypto.subtle.importKey("jwk", { kty: jwk.kty, n: jwk.n, e: jwk.e, alg: "RS256", ext: true },
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
  const ok = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, b64urlToBytes(parts[2]),
    new TextEncoder().encode(parts[0] + "." + parts[1]));
  if (!ok) { throw new Error("bad signature"); }
  const p = decodeJson(parts[1]);
  const nowSec = Date.now() / 1000;
  if (typeof p.exp !== "number" || p.exp < nowSec) { throw new Error("expired"); }
  if (typeof p.nbf === "number" && p.nbf > nowSec + 60) { throw new Error("not yet valid"); }
  const auds = Array.isArray(p.aud) ? p.aud : [p.aud];
  if (!auds.includes(aud)) { throw new Error("wrong audience"); }
  if (p.iss !== "https://" + domain) { throw new Error("wrong issuer"); }
  return p;
}

const text = (status, msg) => new Response(msg, { status, headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" } });

/** Returns null if the request is allowed, otherwise a Response to send back. */
export async function requireAccess(request, env, fetchImpl = fetch) {
  const domain = typeof env.ACCESS_TEAM_DOMAIN === "string" ? env.ACCESS_TEAM_DOMAIN.trim().replace(/^https:\/\//, "").replace(/\/+$/, "") : "";
  const aud = typeof env.ACCESS_AUD === "string" ? env.ACCESS_AUD.trim() : "";
  if (!domain || !aud || !TEAM_DOMAIN.test(domain)) { return text(503, "admin not configured"); }
  const token = request.headers.get("Cf-Access-Jwt-Assertion");
  if (!token) { return text(403, "forbidden"); }
  try { await verifyJwt(token, { domain, aud }, fetchImpl); }
  catch (e) { return text(403, "forbidden"); }
  return null;
}

/** For state-changing admin calls: a browser cross-site request carries a foreign Origin. */
export function sameOrigin(request) {
  const origin = request.headers.get("Origin");
  if (!origin) { return true; }
  try { return new URL(origin).host === new URL(request.url).host; } catch (e) { return false; }
}
