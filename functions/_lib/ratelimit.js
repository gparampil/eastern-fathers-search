// Per-isolate abuse guard. It keeps a token bucket per visitor in memory only.
// The key is SHA-256(client IP + UTC date + a random per-isolate salt), so the address itself is never
// held, nothing is written to storage or logs, and the key changes every day and every isolate restart.
// This is a speed bump, not a real limit: isolates are many and short-lived. The real limit
// is a Cloudflare WAF rate-limiting rule (see README).
const MAX_KEYS = 5000;
let isolateSalt = null; // created on first use: Workers forbid random values in global scope
const hex = (buf) => Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, "0")).join("");

export async function visitorKey(request, now = new Date()) {
  if (!isolateSalt) { isolateSalt = crypto.getRandomValues(new Uint8Array(16)); }
  const ip = request.headers.get("CF-Connecting-IP") || "unknown";
  const day = now.toISOString().slice(0, 10);
  const data = new TextEncoder().encode(ip + "|" + day + "|" + hex(isolateSalt));
  return hex(await crypto.subtle.digest("SHA-256", data));
}

export function makeLimiter({ capacity, refillPerSec }) {
  const buckets = new Map();
  return {
    /** True if the call is allowed. */
    take(key, nowMs = Date.now()) {
      let b = buckets.get(key);
      if (!b) {
        if (buckets.size >= MAX_KEYS) { buckets.clear(); }
        b = { tokens: capacity, at: nowMs };
        buckets.set(key, b);
      }
      b.tokens = Math.min(capacity, b.tokens + ((nowMs - b.at) / 1000) * refillPerSec);
      b.at = nowMs;
      if (b.tokens < 1) { return false; }
      b.tokens -= 1;
      return true;
    },
    size() { return buckets.size; }
  };
}
