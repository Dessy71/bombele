/**
 * Unit tests for the shared quant engine (lib/quantEngine.js).
 * Run with: npm test   (node --test test/)
 */
const test = require("node:test");
const assert = require("node:assert/strict");

const {
  STAT_CATEGORIES,
  TEAM_PROFILES,
  LEAGUE_MACRO_PROFILES,
  WEEKLY_DROPS,
  KB_META,
  _internals: I,
} = require("../lib/quantEngine");

function buildFixture(overrides = {}) {
  return {
    event_id: overrides.event_id || "test-event",
    kickoff_utc: overrides.kickoff_utc || "2026-12-15T15:00:00Z",
    league_code: overrides.league_code || "sco.1",
    league_name: overrides.league_name || "Scottish Premiership",
    home_team: overrides.home_team || "Celtic",
    away_team: overrides.away_team || "Rangers",
    home_form: overrides.home_form || "WWWDW",
    away_form: overrides.away_form || "LWDLW",
    home_record: overrides.home_record || "12-2-1",
    away_record: overrides.away_record || "10-3-2",
    home_profile: overrides.home_profile !== undefined ? overrides.home_profile : I.matchTeamProfile("Celtic"),
    away_profile: overrides.away_profile !== undefined ? overrides.away_profile : I.matchTeamProfile("Rangers"),
    league_macro: overrides.league_macro !== undefined ? overrides.league_macro : LEAGUE_MACRO_PROFILES["sco.1"],
    market_odds: overrides.market_odds || {
      home_open: 1.5, home_curr: 1.45,
      draw_open: 4.2, draw_curr: 4.3,
      away_open: 4.6, away_curr: 4.8,
      ou_line: 2.5, over_curr: 1.85,
    },
    venue: "",
    status_state: "pre",
    status_desc: "Scheduled",
    home_logo: "",
    away_logo: "",
  };
}

const NEUTRAL_SENTIMENT = { aggregate_sentiment: 0, recent_hours_activity: 0, headlines: [] };

// ---------------------------------------------------------------- knowledge base

test("knowledge base loads from shared JSON with expected shape", () => {
  assert.equal(TEAM_PROFILES.length, 24);
  assert.equal(WEEKLY_DROPS.length, 12);
  assert.equal(Object.keys(STAT_CATEGORIES).length, 7);
  assert.equal(Object.keys(LEAGUE_MACRO_PROFILES).length, 10);
  assert.ok(KB_META.as_of && KB_META.disclaimer && KB_META.model_name);
  // Every team profile references valid categories
  for (const t of TEAM_PROFILES) {
    assert.ok(t.canonical && Array.isArray(t.categories) && t.categories.length, `${t.canonical}`);
    for (const c of t.categories) assert.ok(STAT_CATEGORIES[c], `${t.canonical} -> ${c}`);
  }
  // Every macro league references a valid category
  for (const lg of Object.values(LEAGUE_MACRO_PROFILES)) {
    assert.ok(STAT_CATEGORIES[lg.category], lg.league_code);
  }
});

// ---------------------------------------------------------------- odds conversion

test("americanToDecimal converts correctly and rejects junk", () => {
  assert.equal(I.americanToDecimal(100), 2);
  assert.equal(I.americanToDecimal("+150"), 2.5);
  assert.equal(I.americanToDecimal(-200), 1.5);
  assert.equal(I.americanToDecimal("EVEN"), 2);
  assert.equal(I.americanToDecimal("OFF"), null);
  assert.equal(I.americanToDecimal("N/A"), null);
  assert.equal(I.americanToDecimal(0), null);
  assert.equal(I.americanToDecimal("garbage"), null);
  assert.equal(I.americanToDecimal(null), null);
});

// ---------------------------------------------------------------- distributions

test("lgamma matches known values", () => {
  assert.ok(Math.abs(I.lgamma(1)) < 1e-9);
  assert.ok(Math.abs(I.lgamma(2)) < 1e-9);
  assert.ok(Math.abs(I.lgamma(0.5) - Math.log(Math.sqrt(Math.PI))) < 1e-9);
  assert.ok(Math.abs(I.lgamma(5) - Math.log(24)) < 1e-9); // 4! = 24
  assert.ok(Math.abs(I.lgamma(10) - Math.log(362880)) < 1e-8); // 9!
});

test("poissonProbAtLeast matches closed form and clamps", () => {
  // P(X>=3 | lambda=2.5) = 1 - e^-2.5 (1 + 2.5 + 3.125) = 0.456187...
  assert.ok(Math.abs(I.poissonProbAtLeast(3, 2.5) - 0.4561867) < 1e-4);
  assert.equal(I.poissonProbAtLeast(1, 50), 0.96); // clamped high
  assert.equal(I.poissonProbAtLeast(20, 0.3), 0.05); // clamped low
  // monotone in lambda
  assert.ok(I.poissonProbAtLeast(3, 4) > I.poissonProbAtLeast(3, 2));
});

test("negbinProbAtLeast is monotone and clamped", () => {
  const hi = I.negbinProbAtLeast(5, 10, 0.18);
  const lo = I.negbinProbAtLeast(5, 4, 0.18);
  assert.ok(hi > lo);
  assert.ok(hi >= 0.05 && hi <= 0.96);
  assert.equal(I.negbinProbAtLeast(1, 100, 0.2), 0.96);
});

test("bttsPoissonProb respects floors and ceilings", () => {
  const p = I.bttsPoissonProb(3, 3); // (1-e^-3)^2 ≈ 0.9029
  assert.ok(Math.abs(p - 0.9029) < 1e-3);
  assert.equal(I.bttsPoissonProb(0.01, 0.01), 0.08); // floor
});

// ---------------------------------------------------------------- parsing helpers

test("parseFormScore weights recent results and handles empties", () => {
  assert.equal(I.parseFormScore("WWWWW"), 1);
  assert.equal(I.parseFormScore("LLLLL"), -0.9);
  assert.equal(I.parseFormScore(""), 0);
  assert.equal(I.parseFormScore(null), 0);
  // DWWWW: (0.1*0.6 + 1*(0.75+0.9+1.1+1.3)) / 4.65 ≈ 0.884
  assert.ok(Math.abs(I.parseFormScore("DWWWW") - 0.884) < 1e-3);
});

test("parseRecordEff computes points efficiency", () => {
  assert.ok(Math.abs(I.parseRecordEff("17-3-0") - 0.9) < 1e-9); // (17*3+3)/(20*3)
  assert.equal(I.parseRecordEff("0-0-0"), null);
  assert.equal(I.parseRecordEff("abc"), null);
  assert.equal(I.parseRecordEff("10-5"), null);
});

test("dateStringsInRange builds UTC day codes, caps at 10, rejects bad input", () => {
  const days = I.dateStringsInRange("2026-12-04", "2026-12-10");
  assert.equal(days.length, 7);
  assert.equal(days[0], "20261204");
  assert.equal(days[6], "20261210");
  assert.equal(I.dateStringsInRange("2026-12-01", "2026-12-31").length, 10); // capped
  assert.deepEqual(I.dateStringsInRange("2026-12-10", "2026-12-01"), []); // reversed
  assert.deepEqual(I.dateStringsInRange("bad", "2026-12-10"), []); // invalid
});

// ---------------------------------------------------------------- team matching

test("matchTeamProfile handles aliases, guards and rejects", () => {
  assert.equal(I.matchTeamProfile("Celtic FC").canonical, "Celtic");
  assert.equal(I.matchTeamProfile("FC Barcelona").canonical, "FC Barcelona");
  assert.equal(I.matchTeamProfile("Barça").canonical, "FC Barcelona");
  assert.equal(I.matchTeamProfile("Barcelona SC"), null); // Ecuadorian club guard
  assert.equal(I.matchTeamProfile("Club Brugge NXT"), null); // reserve side guard
  assert.equal(I.matchTeamProfile("Ajax II"), null);
  assert.equal(I.matchTeamProfile("Foo B Bar"), null); // " b " guard
  assert.equal(I.matchTeamProfile(""), null);
  assert.equal(I.matchTeamProfile(null), null);
  assert.equal(I.matchTeamProfile("Some Random FC"), null);
});

// ---------------------------------------------------------------- sentiment scoring

test("scoreHeadline signs match the market being bet", () => {
  const goals = I.scoreHeadline("Hat-trick thriller as the title race heats up", "GOALS_OVER_3", "PSV", "Ajax");
  assert.ok(goals.score > 0, "attacking/chaos news should lift goal markets");
  assert.equal(goals.tag, "BULLISH");

  const streak = I.scoreHeadline("Star striker ruled out with injury", "WINNING_STREAK", "Celtic", "Rangers");
  assert.ok(streak.score < 0, "injury news to the streak team should hurt");
  assert.equal(streak.tag, "CAUTION");

  const fade = I.scoreHeadline("Manchester City crisis: star ruled out, manager under pressure", "BIG_TEAMS_AVOID", "Manchester City", "Brentford");
  assert.ok(fade.score > 0, "turmoil around a faded big team should help the fade");
});

// ---------------------------------------------------------------- odds synthesis

test("synthesizeBookmakerOdds is deterministic, floored and labeled as estimates", () => {
  const a = I.synthesizeBookmakerOdds("evt-1", "GOALS", 0.6, 1.9, 0.02);
  const b = I.synthesizeBookmakerOdds("evt-1", "GOALS", 0.6, 1.9, 0.02);
  assert.deepEqual(a, b);
  for (const v of Object.values(a.books)) assert.ok(v >= 1.14, `book odds ${v} below floor`);
  assert.equal(a.books[a.best_bookmaker], a.best_odds);
  assert.equal(a.source, "model_estimate");
  assert.equal(a.estimated, true);
  assert.ok(a.note.includes("verify"));
  assert.ok(a.opening_best_odds >= 1.14);
});

// ---------------------------------------------------------------- prediction invariants

test("evaluateFixturePrediction produces a well-formed, bounded prediction", () => {
  const p = I.evaluateFixturePrediction(buildFixture(), NEUTRAL_SENTIMENT);
  assert.ok(p.win_likelihood_pct >= 56 && p.win_likelihood_pct <= 93.5);
  assert.ok(["ELITE LOCK", "HIGH CONVICTION", "SOLID EDGE", "SPECULATIVE WATCH"].includes(p.tier));
  assert.ok(p.category_id && p.pick_selection && p.market_type);
  assert.equal(p.odds.source, "model_estimate");
  assert.equal(Object.keys(p.odds.books).length, 4);
  assert.ok(Array.isArray(p.triggered_rules) && p.triggered_rules.length >= 1);
  assert.ok(p.breakdown.quant_formula_note.length > 0);
});

test("no stake is ever recommended when EV <= 0 (across odds variants)", () => {
  const variants = [
    {}, // no odds at all
    { home_curr: 1.05, draw_curr: 12, away_curr: 25, ou_line: 2.5 }, // extreme home chalk
    { home_curr: 25, draw_curr: 12, away_curr: 1.05, ou_line: 2.5 }, // extreme away chalk
    { home_curr: 1.9, draw_curr: 3.4, away_curr: 4.1, ou_line: 3.5 },
    { home_curr: 6.0, draw_curr: 4.2, away_curr: 1.5, ou_line: 2.25 },
  ];
  for (const odds of variants) {
    const p = I.evaluateFixturePrediction(buildFixture({ market_odds: odds }), NEUTRAL_SENTIMENT);
    assert.ok(p.win_likelihood_pct >= 56 && p.win_likelihood_pct <= 93.5, JSON.stringify(odds));
    if (p.ev_edge_pct <= 0) {
      assert.equal(p.kelly_stake_pct, 0, `EV ${p.ev_edge_pct} must not produce a stake`);
    } else {
      assert.ok(p.kelly_stake_pct > 0);
    }
  }
});

test("BIG_TEAMS_AVOID fixtures carry a trap warning and fade stake action", () => {
  const p = I.evaluateFixturePrediction(
    buildFixture({
      home_team: "Brentford",
      away_team: "Manchester City",
      home_profile: null,
      away_profile: I.matchTeamProfile("Manchester City"),
      league_macro: null,
      market_odds: { home_curr: 3.6, draw_curr: 3.5, away_curr: 2.05 },
    }),
    NEUTRAL_SENTIMENT
  );
  assert.equal(p.category_id, "BIG_TEAMS_AVOID");
  assert.ok(p.trap_warning && p.trap_warning.includes("DO NOT BACK"));
  assert.equal(p.stake_action, "FADE STRAIGHT WIN");
});

// ---------------------------------------------------------------- deltas & baseline

test("buildOpeningBaseline strips sentiment adjustment and re-ranks", () => {
  const preds = [
    {
      event_id: "e1", win_likelihood_pct: 80, ev_edge_pct: 5, rank: 1,
      odds: { best_odds: 1.9, opening_best_odds: 1.8 },
      breakdown: { sentiment_steam_adj_pct: 4 },
    },
    {
      event_id: "e2", win_likelihood_pct: 70, ev_edge_pct: 2, rank: 2,
      odds: { best_odds: 2.2 },
      breakdown: { sentiment_steam_adj_pct: 0 },
    },
  ];
  const base = I.buildOpeningBaseline(preds);
  assert.equal(base[0].event_id, "e1");
  assert.equal(base[0].win_likelihood_pct, 76); // 80 - 4
  assert.equal(base[0].odds.best_odds, 1.8); // opening price restored
  assert.equal(base[1].rank, 2);
});

test("computeDeltas annotates probability/odds moves and builds movers", () => {
  const base = [
    { event_id: "e1", win_likelihood_pct: 76, rank: 1, ev_edge_pct: 5, odds: { opening_best_odds: 1.8, best_odds: 1.9 }, breakdown: {} },
  ];
  const current = [
    {
      event_id: "e1", win_likelihood_pct: 80, rank: 1, ev_edge_pct: 7,
      odds: { opening_best_odds: 1.8, best_odds: 1.75, best_bookmaker: "Bet365" },
      breakdown: {},
      sentiment: { headlines: [{ age_hours: 2, age_label: "2h ago", source: "Sky", title: "Team news" }] },
      home_team: "Celtic", away_team: "Rangers", league_name: "Scottish Premiership", pick_short: "x", stake_action: "y",
    },
  ];
  const report = I.computeDeltas(base, current);
  assert.equal(report.total_shifts_detected, 1);
  assert.equal(report.steam_moves_count, 1);
  assert.equal(report.recent_news_alerts_count, 1);
  assert.equal(current[0].deltas.prob_delta_since_drop, 4);
  assert.equal(current[0].deltas.odds_delta, -0.05);
  assert.equal(report.top_movers[0].match, "Celtic vs Rangers");
});
