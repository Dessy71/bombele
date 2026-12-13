/**
 * §7a Walk-forward backtest — refit as of each event, price from the snapshot,
 * never let the snapshot see its own outcome.
 *
 * THE ONE SHARED PRICING FUNCTION (analyzeMatch with excludeLayers: true) serves
 * both the live path and this historical path — they cannot silently diverge.
 * Availability and sentiment are EXCLUDED here: they describe a later matchday
 * and would leak the future backwards.
 *
 * Baseline for the skill gate (§7b): a model with NO entity-specific information
 * — the snapshot's population frequency of the outcome. Verdict thresholds:
 *   validated                 skill ≥ 0.02 AND calibrationGap ≤ 0.05
 *   promising                 skill ≥ 0.005
 *   not-better-than-base-rate otherwise
 * Only "validated" gets a price. "promising" is an estimate with the caveat
 * attached. "not-better-than-base-rate" gets NO number at all.
 *
 * Metric honesty: calibrationGap = hits − Σ expectedProb. NEGATIVE = over-confident.
 * It is printed, never hidden.
 */

const { analyzeMatch, attackDefence } = require("./matchGrid");

const DAY_MS = 24 * 60 * 60 * 1000;
const SEASON_LEAGUE_AVG_FALLBACK = 1.35;
const MIN_PRIOR_EVENTS = 30; // below this even the base rate is meaningless — refuse to score

function eventMs(ev) {
  const ms = Date.parse(ev && ev.kickoff_utc);
  return Number.isFinite(ms) ? ms : 0;
}

/** League average goals per team per game from PRIOR events only. */
function leagueAvgFrom(prior, leagueCode) {
  let tot = 0, n = 0;
  for (const e of prior) {
    if (leagueCode && e.league_code && e.league_code !== leagueCode) continue;
    if (!Number.isFinite(e.home_score) || !Number.isFinite(e.away_score)) continue;
    tot += e.home_score + e.away_score;
    n += 2;
  }
  if (n < 10) {
    for (const e of prior) {
      if (!Number.isFinite(e.home_score) || !Number.isFinite(e.away_score)) continue;
      tot += e.home_score + e.away_score;
      n += 2;
    }
  }
  return n >= 10 ? tot / n : SEASON_LEAGUE_AVG_FALLBACK;
}

function teamRatesFrom(prior, team) {
  let gf = 0, ga = 0, n = 0;
  for (const e of prior) {
    if (!Number.isFinite(e.home_score) || !Number.isFinite(e.away_score)) continue;
    if (e.home_team === team) { gf += e.home_score; ga += e.away_score; n += 1; }
    else if (e.away_team === team) { gf += e.away_score; ga += e.home_score; n += 1; }
  }
  return { goalsFor: gf, goalsAgainst: ga, games: n };
}

/**
 * Price one event from a snapshot of PRIOR events. Entities with no history get
 * the league population (multiplier 1.0) — the same "no bonus for missing data"
 * discipline as the live path.
 */
function priceFromSnapshot(event, prior, opts = {}) {
  const leagueAvg = leagueAvgFrom(prior, event.league_code);
  const hRates = teamRatesFrom(prior, event.home_team);
  const aRates = teamRatesFrom(prior, event.away_team);
  const attH = attackDefence(hRates.games ? hRates : { goalsFor: leagueAvg, goalsAgainst: leagueAvg, games: 1 }, leagueAvg);
  const attA = attackDefence(aRates.games ? aRates : { goalsFor: leagueAvg, goalsAgainst: leagueAvg, games: 1 }, leagueAvg);
  return analyzeMatch({
    attackHome: attH.attack,
    defenceHome: attH.defence,
    attackAway: attA.attack,
    defenceAway: attA.defence,
    leagueAvgPerTeam: leagueAvg,
    ratings: null, // flat 1500 collapse unless a rating history is supplied
    excludeLayers: true, // LEAKAGE RULE — availability/sentiment describe a later matchday
    ...opts,
  });
}

/** Outcome probability of a settles() key from a prior snapshot (base rate). */
function baseRateFrom(prior, settlesFn, marketKey) {
  let hits = 0, n = 0;
  for (const e of prior) {
    if (!Number.isFinite(e.home_score) || !Number.isFinite(e.away_score)) continue;
    n += 1;
    if (safeSettles(settlesFn, marketKey, e.home_score, e.away_score)) hits += 1;
  }
  return n ? hits / n : 0.5;
}

function safeSettles(settlesFn, key, h, a) {
  try { return settlesFn(key, h, a); } catch { return false; }
}

/**
 * Run the walk-forward over a chronological events list.
 * markets: list of settles() keys to score (each gets its own metrics + verdict).
 * Returns { per_market, summary }. Never mutates `events`.
 */
function walkForward(events, { settlesFn, markets = ["ou:2.5:over", "btts:yes", "1x2:home"] } = {}) {
  if (typeof settlesFn !== "function") throw new Error("walkForward: settlesFn (from lib/matchGrid) is required");
  const sorted = [...events].sort((a, b) => eventMs(a) - eventMs(b));
  const prior = [];
  const predictions = [];
  const baseRatesCache = new Map();
  const baseRateFor = (snapshot, marketKey) => {
    const cacheKey = `${snapshot.length}|${marketKey}`;
    if (!baseRatesCache.has(cacheKey)) {
      baseRatesCache.set(cacheKey, baseRateFrom(snapshot, settlesFn, marketKey));
    }
    return baseRatesCache.get(cacheKey);
  };
  for (const ev of sorted) {
    if (!Number.isFinite(ev.home_score) || !Number.isFinite(ev.away_score)) continue;
    if (prior.length >= MIN_PRIOR_EVENTS) {
      const priced = priceFromSnapshot(ev, prior);
      const bases = {};
      for (const key of markets) bases[key] = baseRateFor(prior, key);
      predictions.push({ event: ev, priced, bases });
    }
    prior.push(ev);
  }
  const perMarket = {};
  for (const key of markets) {
    let hits = 0, expected = 0, n = 0;
    let brierModel = 0, brierBase = 0;
    for (const p of predictions) {
      const prob = p.priced.markets[key];
      if (!Number.isFinite(prob)) continue;
      const actual = safeSettles(settlesFn, key, p.event.home_score, p.event.away_score) ? 1 : 0;
      hits += actual;
      expected += prob;
      n += 1;
      brierModel += (prob - actual) ** 2;
      brierBase += (p.bases[key] - actual) ** 2;
    }
    const hitRate = n ? hits / n : null;
    const expectedRate = n ? expected / n : null;
    // Rate-scale calibration gap (in the same units the reference engine quotes:
    // "63.0% against 65.4% expected"). Raw hits − Σprob is also reported.
    const calibrationGap = n ? +(hitRate - expectedRate).toFixed(4) : null;
    const calibrationGapRaw = n ? +(hits - expected).toFixed(3) : null;
    const brierSkill = n && brierBase > 0 ? +(1 - brierModel / brierBase).toFixed(4) : null;
    perMarket[key] = {
      graded: n,
      hits,
      hit_rate: hitRate == null ? null : +hitRate.toFixed(4),
      expected_hits: +expected.toFixed(3),
      expected_hit_rate: n ? +(expected / n).toFixed(4) : null,
      calibration_gap: calibrationGap,
      calibration_gap_raw: calibrationGapRaw,
      brier_model: +brierModel.toFixed(4),
      brier_baseline: +brierBase.toFixed(4),
      skill: brierSkill,
      verdict: verdictFor(brierSkill, calibrationGap),
    };
  }
  return {
    predictions: predictions.map((p) => ({
      event_id: p.event.event_id || null,
      kickoff_utc: p.event.kickoff_utc,
      league_code: p.event.league_code || null,
      home_team: p.event.home_team,
      away_team: p.event.away_team,
      lambda_home: p.priced.lambda_home,
      lambda_away: p.priced.lambda_away,
      markets: p.priced.markets,
    })),
    per_market: perMarket,
    summary: {
      events_seen: sorted.length,
      events_scored: predictions.length,
      min_prior_events: MIN_PRIOR_EVENTS,
    },
  };
}

/** skill ≥ 0.02 AND |calibration gap| ≤ 0.05 (rate scale) → validated; ≥0.005 → promising. */
function verdictFor(skill, calibrationGap) {
  if (skill == null || calibrationGap == null) return "not-better-than-base-rate";
  const gap = Math.abs(calibrationGap);
  if (skill >= 0.02 && gap <= 0.05) return "validated";
  if (skill >= 0.005) return "promising";
  return "not-better-than-base-rate";
}

module.exports = { walkForward, priceFromSnapshot, leagueAvgFrom, teamRatesFrom, verdictFor, MIN_PRIOR_EVENTS };
