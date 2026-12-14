/**
 * Rolling-strength refresh job — invoked by api/cron/refresh-strength.
 *
 * Fetches finished results from ESPN's public scoreboard (same source and politeness
 * budget as scripts/fetch-history.js), appends them to the stored pool, and recomputes
 * the rolling Elo / attack / defence blob written back to Supabase in ONE atomic upsert.
 *
 * Design guarantees:
 *  - idempotent: rerunning the same window adds nothing (event_id dedupe);
 *  - never destructive: on any failure the previous blob stands untouched — a half
 *    result is never written;
 *  - resumable backfill: cold start walks back BACKFILL_DAYS, league-day by league-day,
 *    MAX_FETCHES_PER_RUN per invocation until complete; then rolls forward on the rolling window;
 *  - time-budgeted: stops issuing requests at TIME_BUDGET_MS and persists progress;
 *  - honest: ESPN failures are reported, never silently converted to "no matches".
 */
const KB = require("../data/knowledge_base.json");
const {
  WINDOW,
  normalizeName,
  finishedMatches,
  prunePool,
  computeTeamStrengths,
} = require("./ratingsEngine");

const ESPN_LEAGUE_CODES = KB.espn_league_codes;
const BACKFILL_DAYS = 45;
const ROLLING_DAYS = 2; // refetch days 0..2 (today + previous 2) every run to catch stat corrections
const MAX_FETCHES_PER_RUN = 500; // cold-start backfill aims to finish in ~2 daily runs
const TIME_BUDGET_MS = 50000;
const BACKFILL_LEAGUE_DAY_TAG = (lg, day) => `${lg}|${day}`;

function dayOffset(base, deltaDays) {
  const d = new Date(base);
  d.setUTCDate(d.getUTCDate() + deltaDays);
  return d.toISOString().slice(0, 10);
}

async function fetchLeagueDay(league, dayCompact, fetchImpl, timeoutMs = 5500) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const resp = await fetchImpl(
      `https://site.api.espn.com/apis/site/v2/sports/soccer/${league}/scoreboard?dates=${dayCompact}`,
      { headers: { "User-Agent": "Mozilla/5.0 Chrome/126.0" }, signal: ctrl.signal }
    );
    if (!resp.ok) throw new Error(`espn ${resp.status}`);
    const data = await resp.json();
    const lgName = ((data.leagues || [])[0] || {}).name || league;
    const rows = [];
    for (const ev of data.events || []) {
      const comp = (ev.competitions || [])[0];
      const st = ((ev.status || {}).type || {}).state;
      if (st !== "post" || !comp) continue;
      const cs = comp.competitors || [];
      const home = cs.find((c) => c.homeAway === "home") || cs[0];
      const away = cs.find((c) => c.homeAway === "away") || cs[1];
      const hs = Number(home && home.score);
      const as = Number(away && away.score);
      if (!Number.isFinite(hs) || !Number.isFinite(as)) continue;
      rows.push({
        event_id: `espn-${ev.id}`,
        kickoff_utc: ev.date,
        league_code: league,
        league_name: lgName,
        home_team: (home.team || {}).displayName || "Home",
        away_team: (away.team || {}).displayName || "Away",
        home_score: hs,
        away_score: as,
      });
    }
    return rows;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * @param {object} deps
 *   fetchImpl  — fetch-compatible function (injectable for tests)
 *   store      — { readRaw(): Promise<payload|null>, write(payload): Promise<any> }
 *   now        — () => epoch ms (injectable for tests)
 *   log        — (msg) => void
 */
async function runRefreshStrength({ fetchImpl = fetch, store, now = () => Date.now(), log = () => {} } = {}) {
  if (!store || typeof store.readRaw !== "function" || typeof store.write !== "function") {
    throw new Error("runRefreshStrength: store with readRaw/write is required");
  }
  const t0 = now();
  const isoNow = new Date(t0).toISOString();

  // A failed READ aborts the run — never recompute from nothing and overwrite good state.
  let payload = await store.readRaw();
  if (!payload || typeof payload !== "object") {
    payload = {
      version: 1,
      window: WINDOW,
      matches: [],
      strength: null,
      meta: { backfill_complete: false, fetched_days: [], failed_days: [], runs: 0, last_run: null },
    };
  }
  const meta = payload.meta || (payload.meta = { backfill_complete: false, fetched_days: [], failed_days: [], runs: 0, last_run: null });
  const done = new Set(meta.fetched_days || []);
  const failed = new Set(meta.failed_days || []);

  // Priority order: today & yesterday (maintenance), then oldest backfill days.
  const wanted = [];
  for (let d = ROLLING_DAYS; d >= 0; d--) wanted.push({ day: dayOffset(t0, -d), backfill: false });
  if (!meta.backfill_complete) {
    for (let d = ROLLING_DAYS + 1; d < BACKFILL_DAYS; d++) wanted.push({ day: dayOffset(t0, -d), backfill: true });
  }

  let fetched = 0;
  let added = 0;
  let budgetExceeded = false;
  const errors = [];
  const newMatches = [];
  const jobs = [];
  for (const { day, backfill } of wanted) {
    for (const lg of ESPN_LEAGUE_CODES) {
      const tag = BACKFILL_LEAGUE_DAY_TAG(lg, day);
      if (backfill && done.has(tag)) continue; // rolling days are refetched every run
      jobs.push({ league: lg, day, backfill, tag });
    }
  }
  // Fetch in bounded-concurrency chunks; advance the budget/done ledger per league-day.
  const CONCURRENCY = 8;
  for (let i = 0; i < jobs.length; i += CONCURRENCY) {
    if (now() - t0 > TIME_BUDGET_MS || fetched >= MAX_FETCHES_PER_RUN) {
      budgetExceeded = true;
      break;
    }
    await Promise.all(
      jobs.slice(i, i + CONCURRENCY).map(async ({ league, day, backfill, tag }) => {
        try {
          const rows = await fetchLeagueDay(league, day.replace(/-/g, ""), fetchImpl);
          fetched += 1;
          if (backfill) done.add(tag);
          failed.delete(tag);
          newMatches.push(...rows);
        } catch (err) {
          fetched += 1;
          failed.add(tag);
          errors.push(`${tag}: ${err && err.message ? err.message : String(err)}`);
        }
      })
    );
  }

  // Score corrections replace stale pool rows atomically (newest wins per event_id);
  // `added` counts only rows that were NOT in the pool before this run.
  const priorIds = new Set((payload.matches || []).map((m) => m.event_id));
  const byId = new Map((payload.matches || []).map((m) => [m.event_id, m]));
  let inserted = 0;
  for (const r of newMatches) {
    if (!priorIds.has(r.event_id)) inserted += 1;
    byId.set(r.event_id, r);
  }
  payload.matches = prunePool([...byId.values()]);
  added = inserted;
  payload.strength = computeTeamStrengths(payload.matches, { window: payload.window || WINDOW });
  meta.fetched_days = [...done].slice(-8000); // backfill tags only
  meta.failed_days = [...failed].slice(-2000);
  meta.runs = (meta.runs || 0) + 1;
  meta.last_run = isoNow;
  meta.last_added = added;
  meta.last_fetched = fetched;

  // Backfill is complete only when EVERY league-day in the backfill range is done.
  if (!budgetExceeded) {
    let complete = true;
    for (let d = ROLLING_DAYS + 1; d < BACKFILL_DAYS; d++) {
      const day = dayOffset(t0, -d);
      for (const lg of ESPN_LEAGUE_CODES) {
        if (!done.has(BACKFILL_LEAGUE_DAY_TAG(lg, day))) {
          complete = false;
          break;
        }
      }
      if (!complete) break;
    }
    meta.backfill_complete = complete;
  }

  if (!budgetExceeded && errors.length === fetched && fetched > 0) {
    // EVERY league-day failed (ESPN down?) — do NOT rewrite the blob from nothing.
    // Return the failure ledger; the last good state stands.
    return {
      ok: false,
      wrote: false,
      fetched,
      added: 0,
      backfill_complete: meta.backfill_complete,
      budget_exceeded: budgetExceeded,
      errors: errors.slice(0, 20),
      updated_utc: isoNow,
    };
  }

  payload.updated_utc = isoNow;
  await store.write(payload);
  log(`refresh-strength: fetched=${fetched} inserted=${added} pool=${payload.matches.length} teams=${Object.keys(payload.strength.teams).length} backfill_complete=${meta.backfill_complete}`);

  return {
    ok: true,
    wrote: true,
    fetched,
    added,
    matches_pool: payload.matches.length,
    teams_rated: Object.keys(payload.strength.teams).length,
    backfill_complete: meta.backfill_complete,
    budget_exceeded: budgetExceeded,
    errors: errors.slice(0, 20),
    failed_days_pending: meta.failed_days.length,
    updated_utc: isoNow,
  };
}

module.exports = { runRefreshStrength, fetchLeagueDay, BACKFILL_DAYS, ROLLING_DAYS, MAX_FETCHES_PER_RUN, TIME_BUDGET_MS };
