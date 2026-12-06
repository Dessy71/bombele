/**
 * Optional Supabase persistence (PostgREST, zero npm deps).
 *
 * When STATEDGE_SUPABASE_URL + STATEDGE_SUPABASE_SERVICE_ROLE_KEY are set,
 * generated prediction drops are mirrored to `statedge_predictions` and graded
 * verdicts to `statedge_graded_results` / `statedge_graded_matches`, so the
 * Vercel deployment can grade completed matches itself and serve per-pick
 * track records globally (Python self-hosted server mirrors too).
 *
 * Everything here is best-effort: when unconfigured or unreachable, callers
 * degrade gracefully (the dashboard falls back to the committed calibration
 * overlay; the Python server stores everything in SQLite regardless).
 *
 * Setup: create a dedicated Supabase project + the statedge_* tables (see
 * README → "Supabase persistence (optional)"), enable RLS with no policies,
 * and set the two env vars to the project's service-role key (server-side only).
 */

// Read env lazily so tests (and long-lived processes) see current values.
function creds() {
  return {
    url: (process.env.STATEDGE_SUPABASE_URL || "").replace(/\/+$/, ""),
    key: process.env.STATEDGE_SUPABASE_SERVICE_ROLE_KEY || "",
  };
}
const TIMEOUT_MS = 4500;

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

function pickKeyOf(p) {
  return `${p.category_id}|${p.market_type}|${p.pick_selection}`;
}

async function mirrorPredictions(weekId, snapshotType, predictions) {
  if (!enabled()) return { mirrored: 0, skipped: true };
  const now = new Date().toISOString();
  const rows = (predictions || []).map((p) => ({
    week_id: weekId,
    snapshot_type: snapshotType,
    event_id: p.event_id,
    pick_key: pickKeyOf(p),
    payload: p,
    created_at: now,
  }));
  if (!rows.length) return { mirrored: 0 };
  await rest("statedge_predictions?on_conflict=week_id,snapshot_type,event_id,pick_key", {
    method: "POST",
    body: rows,
    prefer: "resolution=merge-duplicates,return=minimal",
  });
  return { mirrored: rows.length };
}

async function getLatestDrop(weekId) {
  if (!enabled()) return null;
  const rows = await rest(
    `statedge_predictions?week_id=eq.${encodeURIComponent(weekId)}&select=snapshot_type,event_id,pick_key,payload,created_at&order=created_at.desc&limit=1000`
  );
  if (!rows || !rows.length) return null;
  const opening = rows.filter((r) => r.snapshot_type === "OPENING_DROP");
  const src = opening.length ? opening : rows;
  const byKey = new Map();
  for (const r of src) {
    const k = `${r.event_id}|${r.pick_key}`;
    const existing = byKey.get(k);
    if (!existing || new Date(r.created_at) >= new Date(existing.created_at)) {
      byKey.set(k, r);
    }
  }
  return {
    snapshot_type: opening.length ? "OPENING_DROP" : "LIVE",
    predictions: Array.from(byKey.values()).map((r) => r.payload),
  };
}

async function mirrorGraded(results, matches) {
  if (!enabled()) return { mirrored: 0, skipped: true };
  let upserts = 0;
  if (results && results.length) {
    await rest("statedge_graded_results?on_conflict=event_id,pick_key", {
      method: "POST",
      body: results,
      prefer: "resolution=merge-duplicates,return=minimal",
    });
    upserts += results.length;
  }
  if (matches && matches.length) {
    await rest("statedge_graded_matches?on_conflict=event_id", {
      method: "POST",
      body: matches,
      prefer: "resolution=merge-duplicates,return=minimal",
    });
    upserts += matches.length;
  }
  return { mirrored: upserts };
}

async function listResults(weekId) {
  if (!enabled()) return null;
  const filter = weekId ? `&week_id=eq.${encodeURIComponent(weekId)}` : "";
  const rows = await rest(
    `statedge_graded_results?select=*${filter}&order=kickoff_utc.asc,pick_key.asc&limit=500`
  );
  return (rows || []).map((r) => ({
    ...r,
    hit: r.hit === null || r.hit === undefined ? null : Number(r.hit),
  }));
}

module.exports = {
  enabled,
  mirrorPredictions,
  getLatestDrop,
  mirrorGraded,
  listResults,
  pickKeyOf,
  _rest: rest, // exposed for offline unit tests
};
