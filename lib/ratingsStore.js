/**
 * Ratings overlay persistence — single-row Supabase blob (statedge_ratings, id=1).
 *
 * The cron job (api/cron/refresh-strength) writes the whole recomputed blob atomically;
 * the pricing path reads it with a 60 s in-memory cache. Best-effort by design:
 * when Supabase is unconfigured, unreachable, or the row does not exist yet, every
 * reader degrades to the committed curated snapshot — never a hard failure, never a
 * fabricated overlay.
 */
const TIMEOUT_MS = 4000;
const CACHE_TTL_MS = 60000;

function creds() {
  return {
    url: (process.env.STATEDGE_SUPABASE_URL || "").replace(/\/+$/, ""),
    key: process.env.STATEDGE_SUPABASE_SERVICE_ROLE_KEY || "",
  };
}

function enabled() {
  const { url, key } = creds();
  return Boolean(url && key);
}

async function rest(path, { method = "GET", body, prefer } = {}) {
  const { url, key } = creds();
  if (!url || !key) throw new Error("supabase not configured");
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const resp = await fetch(`${url}/rest/v1/${path}`, {
      method,
      headers: {
        apikey: key,
        Authorization: `Bearer ${key}`,
        "Content-Type": "application/json",
        ...(prefer ? { Prefer: prefer } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: ctrl.signal,
    });
    if (!resp.ok) {
      const text = await resp.text().catch(() => "");
      throw new Error(`supabase ${resp.status}: ${text.slice(0, 200)}`);
    }
    const text = await resp.text();
    return text ? JSON.parse(text) : null;
  } finally {
    clearTimeout(timer);
  }
}

let cache = { ts: 0, value: undefined }; // undefined = unknown this process; null = known-absent

/** Cached read for the pricing path (null when absent/unconfigured). */
async function readRatingsOverlay() {
  if (!enabled()) return null;
  const now = Date.now();
  if (cache.value !== undefined && now - cache.ts < CACHE_TTL_MS) return cache.value;
  try {
    const rows = await rest("statedge_ratings?id=eq.1&select=payload,updated_utc");
    const row = rows && rows[0];
    const value = row && row.payload ? { ...row.payload, updated_utc: row.updated_utc } : null;
    cache = { ts: now, value };
    return value;
  } catch (_) {
    cache = { ts: now, value: null };
    return null;
  }
}

/** Uncached read for the cron job (stale read would corrupt recomputation — must fail loud). */
async function readRatingsStateRaw() {
  const rows = await rest("statedge_ratings?id=eq.1&select=payload,updated_utc");
  const row = rows && rows[0];
  if (!row || !row.payload) return null;
  return { ...row.payload, updated_utc: row.updated_utc };
}

/** Atomic single-row upsert; refreshes the read cache. */
async function writeRatingsBlob(payload) {
  const updated = new Date().toISOString();
  await rest("statedge_ratings?on_conflict=id", {
    method: "POST",
    body: [{ id: 1, payload, updated_utc: updated }],
    prefer: "resolution=merge-duplicates,return=minimal",
  });
  cache = { ts: Date.now(), value: { ...payload, updated_utc: updated } };
  return updated;
}

module.exports = { enabled, readRatingsOverlay, readRatingsStateRaw, writeRatingsBlob };
