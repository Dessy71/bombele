/**
 * One-matrix scoreline engine (Dixon–Coles) — the architectural core.
 *
 * Every goal-market price on this platform is derived by summing over the SAME
 * joint scoreline matrix. `settles()` is the single settlement implementation
 * used by BOTH the pricing path and the grading path (lib/grading.js requires
 * it), so a pricing bug can never hide behind a matching grading bug.
 *
 * Ports the transferable parts of the reference engine:
 *   Layer 1  Elo ratings (optional — only used when data/elo_ratings.json exists)
 *   Layer 2  Attack/defence multipliers with shrink toward league average
 *   Layer 3  10×10 Dixon–Coles grid, τ low-score correction, normalised to mass 1
 *   Layer 4  Availability (see lib/availability.js) — applied to λ, never standalone
 *   Layer 5  Sentiment — capped drift on the DIFFERENCE between sides, never one side
 *
 * Availability and sentiment are applied here (unlike the reference backtest,
 * callers running walk-forward MUST pass `excludeLayers: true` — both layers
 * describe a later matchday and would leak the future backwards).
 */

const GRID_SIZE = 10;
const RHO = -0.06;
const HOME_GOAL_FACTOR = 1.13; // home advantage in goal terms (multiplicative)
const SHRINK_BASE = 0.72;      // small-sample shrink (≈6 games research basis)
const ELO_HOME_ADV = 55;       // Elo home advantage points
const ELO_K = 24;
const ELO_INITIAL = 1500;      // collapse to plain 1500 — no published ratings for most leagues
const ELO_SEED_SPREAD = 200;   // initial = 1450 + seeding_coefficient_normalised × 200
const SENTIMENT_DRIFT = 0.05;  // narrative NEVER dominates: ±5% on the side difference
const LAMBDA_MIN = 0.25;
const LAMBDA_MAX = 4.5;

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function lgamma(z) {
  const g = 7;
  const c = [
    0.99999999999980993, 676.5203681218851, -1259.1392167224028,
    771.32342877765313, -176.61502916214059, 12.507343278686905,
    -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7,
  ];
  if (z < 0.5) return Math.log(Math.PI / Math.sin(Math.PI * z)) - lgamma(1 - z);
  z -= 1;
  let x = c[0];
  for (let i = 1; i < g + 2; i++) x += c[i] / (z + i);
  const t = z + g + 0.5;
  return 0.5 * Math.log(2 * Math.PI) + (z + 0.5) * Math.log(t) - t + Math.log(x);
}

function poissonPmf(k, lambda) {
  const l = clamp(lambda, LAMBDA_MIN, LAMBDA_MAX);
  return Math.exp(-l + k * Math.log(l) - lgamma(k + 1));
}

// Dixon–Coles low-score correction.
function tau(x, y, lamH, lamA, rho) {
  if (x === 0 && y === 0) return 1 - lamH * lamA * rho;
  if (x === 0 && y === 1) return 1 + lamH * rho;
  if (x === 1 && y === 0) return 1 + lamA * rho;
  if (x === 1 && y === 1) return 1 - rho;
  return 1;
}

function buildGrid(lamH, lamA, rho = RHO) {
  const lH = clamp(lamH, LAMBDA_MIN, LAMBDA_MAX);
  const lA = clamp(lamA, LAMBDA_MIN, LAMBDA_MAX);
  const grid = [];
  let mass = 0;
  for (let x = 0; x < GRID_SIZE; x++) {
    const row = [];
    for (let y = 0; y < GRID_SIZE; y++) {
      const p = poissonPmf(x, lH) * poissonPmf(y, lA) * tau(x, y, lH, lA, rho);
      row.push(p);
      mass += p;
    }
    grid.push(row);
  }
  // Normalise so the whole matrix sums to exactly 1.
  for (let x = 0; x < GRID_SIZE; x++) for (let y = 0; y < GRID_SIZE; y++) grid[x][y] /= mass;
  return grid;
}

/**
 * THE settlement function. One implementation, used by pricing AND grading.
 * marketKey grammar:
 *   "1x2:home" | "1x2:draw" | "1x2:away"
 *   "dc:1X" | "dc:X2" | "dc:12"                      (double chance)
 *   "ou:<line>:over" | "ou:<line>:under"              (match goals, over = total > line,
 *                                                    under = total < line; lines 0.5/1.5/2.5)
 *   "btts:yes" | "btts:no"
 *   "ah:home:+1.5" | "ah:home:+2.0" | "ah:away:+1.5" | "ah:away:+2.0"
 *                                                   (side score + line > other; strict,
 *                                                    integer lines never push-win)
 *   "tt:<side>:<line>:over" | "tt:<side>:<line>:under"
 *                                                   (TEAM totals — the reference-engine bug
 *                                                    was match-total pricing graded on team-totals;
 *                                                    over = side goals > line, under = side goals < line)
 *   "cs:2:1"                                          (correct score)
 * Throws on unknown keys — callers must let that surface (verify scripts do).
 */
function settles(marketKey, homeScore, awayScore) {
  const hs = Number(homeScore);
  const as = Number(awayScore);
  if (!Number.isFinite(hs) || !Number.isFinite(as)) {
    throw new Error(`settles: non-numeric scoreline ${homeScore}-${awayScore}`);
  }
  if (marketKey === "1x2:home") return hs > as;
  if (marketKey === "1x2:away") return as > hs;
  if (marketKey === "1x2:draw") return hs === as;
  if (marketKey === "dc:1X") return hs >= as;
  if (marketKey === "dc:X2") return as >= hs;
  if (marketKey === "dc:12") return hs !== as;
  const ou = marketKey.match(/^ou:(\d+(?:\.\d+)?):(over|under)$/);
  if (ou) {
    const line = Number(ou[1]);
    const total = hs + as;
    return ou[2] === "over" ? total > line : total < line;
  }
  if (marketKey === "btts:yes") return hs >= 1 && as >= 1;
  if (marketKey === "btts:no") return hs === 0 || as === 0;
  const ah = marketKey.match(/^ah:(home|away):\+(\d+)(?:\.(\d+))?$/);
  if (ah) {
    const line = Number(ah[3] ? `${ah[2]}.${ah[3]}` : ah[2]);
    return ah[1] === "home" ? hs + line > as : as + line > hs;
  }
  const tt = marketKey.match(/^tt:(home|away):(\d+(?:\.\d+)?):(over|under)$/);
  if (tt) {
    const goals = tt[1] === "home" ? hs : as;
    return tt[3] === "over" ? goals > Number(tt[2]) : goals < Number(tt[2]);
  }
  const cs = marketKey.match(/^cs:(\d+):(\d+)$/);
  if (cs) return hs === Number(cs[1]) && as === Number(cs[2]);
  throw new Error(`settles: unknown market key "${marketKey}"`);
}

function priceFromGrid(grid, marketKey) {
  let p = 0;
  for (let x = 0; x < GRID_SIZE; x++) {
    for (let y = 0; y < GRID_SIZE; y++) {
      if (settles(marketKey, x, y)) p += grid[x][y];
    }
  }
  return p;
}

const MARKET_KEYS = [
  "1x2:home", "1x2:draw", "1x2:away",
  "dc:1X", "dc:X2", "dc:12",
  "ou:2.5:over", "ou:2.5:under",
  "btts:yes", "btts:no",
  "ah:home:+1.5", "ah:home:+2.0", "ah:away:+1.5", "ah:away:+2.0",
  "tt:home:3.5:over", "tt:home:3.5:under", "tt:away:3.5:over", "tt:away:3.5:under",
];

/**
 * Subset ("children") markets — never pickable, but settleable from the same
 * grid so the card can show which companion markets are entailed by a pick.
 * Kept OUT of MARKET_KEYS: the pricing payload telemetry stays as specced.
 */
const CHILD_MARKET_KEYS = [
  "ou:0.5:over", "ou:0.5:under",
  "ou:1.5:over", "ou:1.5:under",
  "tt:home:0.5:over", "tt:home:0.5:under",
  "tt:away:0.5:over", "tt:away:0.5:under",
];

function marketsFor(grid) {
  const out = {};
  for (const key of MARKET_KEYS) out[key] = priceFromGrid(grid, key);
  out.expected_goals_home = expectedGoals(grid, "home");
  out.expected_goals_away = expectedGoals(grid, "away");
  out.grid_mass = grid.reduce((a, row) => a + row.reduce((b, v) => b + v, 0), 0);
  return out;
}

function expectedGoals(grid, side) {
  let mu = 0;
  for (let x = 0; x < GRID_SIZE; x++) {
    for (let y = 0; y < GRID_SIZE; y++) mu += (side === "home" ? x : y) * grid[x][y];
  }
  return mu;
}

/**
 * Small-sample shrink: fewer observed events ⇒ shrink HARDER toward the league
 * average so a lucky 6-game run cannot look elite. Base 0.72 tuned on ~6 games
 * of football research; below that we pull further back.
 */
function effectiveShrink(n, base = SHRINK_BASE) {
  const games = Number(n);
  if (!Number.isFinite(games) || games <= 0) return 0.35;
  if (games < 4) return 0.4;
  if (games < 8) return Math.min(base, 0.55);
  return base;
}

/**
 * Layer 2 — attack/defence multipliers pulled toward league average.
 * `leagueAvgPerTeam` = mean goals per team per game across the league.
 */
function attackDefence({ goalsFor, goalsAgainst, games }, leagueAvgPerTeam, base = SHRINK_BASE) {
  const n = Math.max(1, Number(games) || 1);
  const avg = Math.max(0.4, Number(leagueAvgPerTeam) || 1.35);
  const shrink = effectiveShrink(n, base);
  const gf = Number(goalsFor) / n / avg;
  const ga = Number(goalsAgainst) / n / avg;
  return {
    attack: +(shrink * gf + (1 - shrink)).toFixed(4),
    defence: +(shrink * ga + (1 - shrink)).toFixed(4),
    shrink,
    n,
  };
}

/**
 * Layer 1 — Elo. Only used when rating data exists; callers must pass
 * `ratings: null` (not invented numbers) otherwise.
 */
function eloExpected(homeRating, awayRating, homeAdv = ELO_HOME_ADV) {
  return 1 / (1 + Math.pow(10, (awayRating - (homeRating + homeAdv)) / 400));
}

function eloUpdate({ homeRating, awayRating, homeScore, awayScore, homeAdv = ELO_HOME_ADV, k = ELO_K }) {
  const expected = eloExpected(homeRating, awayRating, homeAdv);
  const hs = Number(homeScore);
  const as = Number(awayScore);
  if (!Number.isFinite(hs) || !Number.isFinite(as)) return null;
  const actual = hs > as ? 1 : hs === as ? 0.5 : 0;
  const margin = Math.abs(hs - as);
  const marginMultiplier = Math.log(margin + 1) + 1;
  const delta = k * marginMultiplier * (actual - expected);
  return {
    home: Math.round(homeRating + delta),
    away: Math.round(awayRating - delta),
    delta: +delta.toFixed(2),
    margin_multiplier: +marginMultiplier.toFixed(4),
    expected_home: +expected.toFixed(4),
  };
}

/** Rebuild ratings by replaying a chronological results list (walk-forward friendly). */
function buildRatings(results, { seed = () => ELO_INITIAL, homeAdv = ELO_HOME_ADV, k = ELO_K } = {}) {
  const ratings = new Map();
  const sorted = [...results].sort(
    (a, b) => Date.parse(a.kickoff_utc || 0) - Date.parse(b.kickoff_utc || 0)
  );
  for (const ev of sorted) {
    const h = String(ev.home_team || "").trim();
    const a = String(ev.away_team || "").trim();
    if (!h || !a) continue;
    if (!ratings.has(h)) ratings.set(h, seed(h));
    if (!ratings.has(a)) ratings.set(a, seed(a));
    const upd = eloUpdate({
      homeRating: ratings.get(h),
      awayRating: ratings.get(a),
      homeScore: ev.home_score,
      awayScore: ev.away_score,
      homeAdv,
      k,
    });
    if (upd) {
      ratings.set(h, upd.home);
      ratings.set(a, upd.away);
    }
  }
  return ratings;
}

/**
 * Full match analysis — the ONE shared pricing function used by the live path
 * AND the walk-forward backtest. Pass `excludeLayers: true` for backtests
 * (availability/sentiment describe a later matchday and would leak the future).
 *
 * input:
 *   lambdaHome / lambdaAway  — pre-computed goal expectations, OR
 *   attack/defence objects + leagueAvgPerTeam (preferred, applies Layer 2)
 *   availability: { homePressure, awayPressure } (0..1) — multiplied in, or omitted
 *   sentiment:    { home, away } in [-1,1] — capped ±5% drift on the DIFFERENCE
 *   ratings:      { home, away } Elo ratings, or null
 */
function analyzeMatch(input) {
  const o = input || {};
  let lamH = o.lambdaHome;
  let lamA = o.lambdaAway;
  if (lamH == null || lamA == null) {
    const leagueAvg = Math.max(0.4, Number(o.leagueAvgPerTeam) || 1.35);
    const attH = o.attackHome != null ? o.attackHome : 1;
    const defA = o.defenceAway != null ? o.defenceAway : 1;
    const attA = o.attackAway != null ? o.attackAway : 1;
    const defH = o.defenceHome != null ? o.defenceHome : 1;
    lamH = leagueAvg * attH * defA * HOME_GOAL_FACTOR;
    lamA = (leagueAvg * attA * defH) / HOME_GOAL_FACTOR;
  }
  lamH = clamp(Number(lamH) || 1.3, LAMBDA_MIN, LAMBDA_MAX);
  lamA = clamp(Number(lamA) || 1.1, LAMBDA_MIN, LAMBDA_MAX);

  // Layer 1 — blend a share of the Elo-implied supremacy into the λ split so a
  // side that keeps winning narrowly is not under-rated by raw goal counts.
  let eloUsed = false;
  let pHomeElo = null;
  if (o.ratings && Number.isFinite(o.ratings.home) && Number.isFinite(o.ratings.away)) {
    pHomeElo = eloExpected(o.ratings.home, o.ratings.away, o.eloHomeAdv ?? ELO_HOME_ADV);
    const eloRatio = 0.5 + (pHomeElo - 0.5) * 0.9;
    const total = lamH + lamA;
    lamH = 0.75 * lamH + 0.25 * total * eloRatio;
    lamA = 0.75 * lamA + 0.25 * total * (1 - eloRatio);
    eloUsed = true;
  }

  if (!o.excludeLayers) {
    // Layer 4 — availability. Never zeroes a side out (~72% floor at full crisis).
    const hP = clamp(Number(o.availability && o.availability.homePressure) || 0, 0, 1);
    const aP = clamp(Number(o.availability && o.availability.awayPressure) || 0, 0, 1);
    lamH *= 1 - 0.28 * hP;
    lamA *= 1 - 0.28 * aP;
    // Layer 5 — sentiment as a capped DRIFT ON THE DIFFERENCE, never one side.
    const sH = clamp(Number(o.sentiment && o.sentiment.home) || 0, -1, 1);
    const sA = clamp(Number(o.sentiment && o.sentiment.away) || 0, -1, 1);
    const diff = (sH - sA) * SENTIMENT_DRIFT;
    lamH *= 1 + diff;
    lamA *= 1 - diff;
  }

  lamH = clamp(lamH, LAMBDA_MIN, LAMBDA_MAX);
  lamA = clamp(lamA, LAMBDA_MIN, LAMBDA_MAX);
  const grid = buildGrid(lamH, lamA, RHO);
  return {
    lambda_home: +lamH.toFixed(4),
    lambda_away: +lamA.toFixed(4),
    rho: RHO,
    elo_used: eloUsed,
    elo_p_home: pHomeElo == null ? null : +pHomeElo.toFixed(4),
    exclude_layers: !!o.excludeLayers,
    markets: marketsFor(grid),
    grid,
  };
}

module.exports = {
  GRID_SIZE,
  RHO,
  HOME_GOAL_FACTOR,
  ELO_HOME_ADV,
  ELO_K,
  ELO_INITIAL,
  ELO_SEED_SPREAD,
  SENTIMENT_DRIFT,
  MARKET_KEYS,
  CHILD_MARKET_KEYS,
  poissonPmf,
  buildGrid,
  settles,
  priceFromGrid,
  marketsFor,
  effectiveShrink,
  attackDefence,
  eloExpected,
  eloUpdate,
  buildRatings,
  analyzeMatch,
};
