/**
 * Rolling-strength engine — PURE functions, fully deterministic, no I/O.
 *
 * Turns a pool of finished matches into per-team attack/defence multipliers and
 * Elo ratings that the pricing path consumes, replacing the static curated xG
 * snapshot with a live rolling estimate blended against it.
 *
 * Model (deliberately small — every piece verifiable):
 *   pool       = finished matches, deduplicated by event_id, chronological,
 *                per league capped at MAX_LEAGUE_MATCHES (storage bound);
 *   team window= last WINDOW matches for that team (MIN_SAMPLE to be usable);
 *   league avg = goals per team per game, thin leagues shrunk toward the
 *                global pool mean, thin pool toward 1.35;
 *   attack/def = shrink × (per-game / leagueAvg) + (1 − shrink), shrink via
 *                effectiveShrink (n<4 → 0.4, n<8 → 0.55, else 0.72);
 *   Elo        = chronological replay from 1500 with matchGrid.eloUpdate
 *                (margin-weighted K) — the same maths the backtest uses;
 *   blend      = observed weight w = n / (n + PRIOR_N0); below MIN_SAMPLE the
 *                curated prior stands entirely (w = 0) — no thin-sample heroics.
 *
 * Everything is keyed by normalizeName(ESPN displayName) so the writer (cron)
 * and reader (pricing path) agree on identity without a mapping table.
 */

const { effectiveShrink, eloUpdate } = require("./matchGrid");

const WINDOW = 30;
const MIN_SAMPLE = 4;
const PRIOR_N0 = 12;
const MAX_LEAGUE_MATCHES = 600;
const GLOBAL_AVG_FALLBACK = 1.35;
const ELO_INITIAL = 1500;

function normalizeName(name) {
  return String(name || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}

function finiteScore(v) {
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

/** finished matches only, deduped by event_id, chronological. */
function finishedMatches(matches) {
  const seen = new Set();
  const out = [];
  for (const m of matches || []) {
    if (!m) continue;
    const hs = finiteScore(m.home_score);
    const as = finiteScore(m.away_score);
    if (hs == null || as == null) continue;
    const home = String(m.home_team || "").trim();
    const away = String(m.away_team || "").trim();
    if (!home || !away) continue;
    const key = String(m.event_id || "") || `${m.kickoff_utc}|${normalizeName(home)}|${normalizeName(away)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      event_id: String(m.event_id || key),
      kickoff_utc: m.kickoff_utc || "",
      league_code: m.league_code || "",
      league_name: m.league_name || "",
      home_team: home,
      away_team: away,
      home_score: hs,
      away_score: as,
    });
  }
  out.sort((a, b) => Date.parse(a.kickoff_utc || 0) - Date.parse(b.kickoff_utc || 0));
  return out;
}

/** Storage bound: per league keep only the last MAX_LEAGUE_MATCHES finished matches. */
function prunePool(matches) {
  const fin = finishedMatches(matches);
  const byLeague = new Map();
  for (const m of fin) {
    const k = m.league_code || "";
    const arr = byLeague.get(k) || [];
    arr.push(m);
    byLeague.set(k, arr);
  }
  const out = [];
  for (const arr of byLeague.values()) out.push(...arr.slice(-MAX_LEAGUE_MATCHES));
  out.sort((a, b) => Date.parse(a.kickoff_utc || 0) - Date.parse(b.kickoff_utc || 0));
  return out;
}

/** Goals per team per game, thin leagues shrunk toward the global mean. */
function computeLeagueAverages(fin) {
  const sums = new Map();
  let gGoals = 0;
  let gMatches = 0;
  for (const m of fin) {
    const k = m.league_code || "";
    const s = sums.get(k) || { goals: 0, matches: 0 };
    s.goals += m.home_score + m.away_score;
    s.matches += 1;
    sums.set(k, s);
    gGoals += m.home_score + m.away_score;
    gMatches += 1;
  }
  const global = gMatches >= 30 ? gGoals / (2 * gMatches) : GLOBAL_AVG_FALLBACK;
  const leagues = {};
  const samples = {};
  for (const [k, s] of sums) {
    const raw = s.goals / (2 * s.matches);
    const w = s.matches / (s.matches + 60);
    leagues[k] = +(w * raw + (1 - w) * global).toFixed(4);
    samples[k] = s.matches;
  }
  return { leagues, samples, global: +global.toFixed(4) };
}

/** Chronological Elo replay from 1500, keyed by normalised name. */
function replayElo(fin) {
  const R = new Map();
  for (const m of fin) {
    const hk = normalizeName(m.home_team);
    const ak = normalizeName(m.away_team);
    if (!hk || !ak) continue;
    const upd = eloUpdate({
      homeRating: R.get(hk) ?? ELO_INITIAL,
      awayRating: R.get(ak) ?? ELO_INITIAL,
      homeScore: m.home_score,
      awayScore: m.away_score,
    });
    if (upd) {
      R.set(hk, upd.home);
      R.set(ak, upd.away);
    }
  }
  return R;
}

/**
 * Compute per-team rolling strengths from a match pool.
 * Returns { teams, league_averages, league_samples, global_average, matches_count }.
 */
function computeTeamStrengths(matches, { window: win = WINDOW } = {}) {
  const fin = finishedMatches(matches);
  const { leagues, samples, global } = computeLeagueAverages(fin);
  const elo = replayElo(fin);

  const byTeam = new Map();
  for (const m of fin) {
    for (const side of ["home", "away"]) {
      const raw = side === "home" ? m.home_team : m.away_team;
      const key = normalizeName(raw);
      if (!key) continue;
      const rec = byTeam.get(key) || { team: raw, league_code: m.league_code || "", games: [] };
      rec.games.push({
        kickoff_utc: m.kickoff_utc,
        gf: side === "home" ? m.home_score : m.away_score,
        ga: side === "home" ? m.away_score : m.home_score,
      });
      if (!rec.league_code && m.league_code) rec.league_code = m.league_code;
      byTeam.set(key, rec);
    }
  }

  const teams = {};
  for (const [key, rec] of byTeam) {
    const games = rec.games.sort((a, b) => Date.parse(a.kickoff_utc || 0) - Date.parse(b.kickoff_utc || 0)).slice(-win);
    const n = games.length;
    let gf = 0;
    let ga = 0;
    for (const g of games) {
      gf += g.gf;
      ga += g.ga;
    }
    const leagueAvg = leagues[rec.league_code] || global;
    const shrink = effectiveShrink(n, 0.72);
    const attack = n >= MIN_SAMPLE ? shrink * (gf / n / leagueAvg) + (1 - shrink) : 1;
    const defence = n >= MIN_SAMPLE ? shrink * (ga / n / leagueAvg) + (1 - shrink) : 1;
    teams[key] = {
      team: rec.team,
      league_code: rec.league_code,
      n,
      gf,
      ga,
      gf_per_game: +(n ? gf / n : 0).toFixed(4),
      ga_per_game: +(n ? ga / n : 0).toFixed(4),
      elo: elo.get(key) ?? ELO_INITIAL,
      attack: +attack.toFixed(4),
      defence: +defence.toFixed(4),
      shrink,
      window: win,
    };
  }
  return {
    teams,
    league_averages: leagues,
    league_samples: samples,
    global_average: global,
    matches_count: fin.length,
  };
}

/**
 * Blend observed rolling strength with a curated prior.
 * Below MIN_SAMPLE the prior stands entirely (never price off 3 games).
 */
function blendStrength(observed, prior, n0 = PRIOR_N0) {
  const pa = prior ? prior.attack : 1;
  const pd = prior ? prior.defence : 1;
  if (!observed || observed.n < MIN_SAMPLE) {
    return { used: "prior", weight: 0, attack: pa, defence: pd, n: observed ? observed.n : 0 };
  }
  const w = observed.n / (observed.n + n0);
  return {
    used: prior ? "blend" : "rolling",
    weight: +w.toFixed(4),
    attack: +(w * observed.attack + (1 - w) * pa).toFixed(4),
    defence: +(w * observed.defence + (1 - w) * pd).toFixed(4),
    n: observed.n,
  };
}

/** Look up a fixture side in the overlay blob by normalised ESPN name. */
function pickTeam(teams, rawName) {
  if (!teams || typeof teams !== "object") return null;
  return teams[normalizeName(rawName)] || null;
}

module.exports = {
  WINDOW,
  MIN_SAMPLE,
  PRIOR_N0,
  MAX_LEAGUE_MATCHES,
  normalizeName,
  finishedMatches,
  prunePool,
  computeLeagueAverages,
  replayElo,
  computeTeamStrengths,
  blendStrength,
  pickTeam,
};
