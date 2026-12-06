/**
 * Best-effort per-instance rate limiter (sliding window).
 *
 * On serverless this soft-limits each warm container rather than globally — it is
 * a cost guard against accidental hammering of the expensive crawl endpoints, not
 * a security boundary. For a hard global limit, put Vercel KV/Upstash (or similar)
 * behind `allowRequest`.
 */

const buckets = new Map(); // key -> number[] of hit timestamps
const MAX_TRACKED_KEYS = 5000;

function allowRequest(key, limit, windowMs) {
  const now = Date.now();
  let hits = buckets.get(key);
  if (!hits) {
    hits = [];
    buckets.set(key, hits);
  }
  while (hits.length && now - hits[0] > windowMs) hits.shift();

  if (hits.length >= limit) {
    const retryAfterSec = Math.max(1, Math.ceil((hits[0] + windowMs - now) / 1000));
    return { allowed: false, retryAfterSec };
  }
  hits.push(now);

  // Keep the map bounded: drop keys that have gone idle.
  if (buckets.size > MAX_TRACKED_KEYS) {
    for (const [k, v] of buckets) {
      if (!v.length || now - v[v.length - 1] > windowMs) buckets.delete(k);
    }
  }
  return { allowed: true };
}

function clientKey(req) {
  const headers = (req && req.headers) || {};
  const fwd = headers["x-forwarded-for"] || headers["X-Forwarded-For"];
  if (fwd) return String(fwd).split(",")[0].trim();
  return (req && req.socket && req.socket.remoteAddress) || (req && req.ip) || "unknown";
}

module.exports = { allowRequest, clientKey };
