/**
 * Cross-engine parity generator (Node side).
 * Evaluates every case in test/fixtures/parity_cases.json with lib/quantEngine.js
 * and prints the comparable subset of predictions as JSON on stdout.
 * scripts/parity.js diffs this against the Python engine's output.
 */
const path = require("path");
const {
  LEAGUE_MACRO_PROFILES,
  _internals: { matchTeamProfile, evaluateFixturePrediction },
} = require("../lib/quantEngine");

const cases = require(path.join(__dirname, "..", "test", "fixtures", "parity_cases.json"));

function buildFixture(c) {
  const hProf = matchTeamProfile(c.home_team);
  const aProf = matchTeamProfile(c.away_team);
  const macro = LEAGUE_MACRO_PROFILES[c.league_code] || null;
  return {
    event_id: c.id,
    kickoff_utc: c.kickoff_utc || "2026-12-15T15:00:00Z",
    league_code: c.league_code,
    league_name: macro
      ? macro.league_name
      : hProf
      ? hProf.league_name
      : aProf
      ? aProf.league_name
      : "League Fixture",
    home_team: c.home_team,
    away_team: c.away_team,
    home_logo: "",
    away_logo: "",
    home_form: c.home_form || "",
    away_form: c.away_form || "",
    home_record: c.home_record || "",
    away_record: c.away_record || "",
    status_state: "pre",
    status_desc: "Scheduled",
    venue: "",
    home_profile: hProf,
    away_profile: aProf,
    league_macro: macro,
    market_odds: c.market_odds || {},
  };
}

function subset(pred) {
  return {
    category_id: pred.category_id,
    category_label: pred.category_label,
    pick_selection: pred.pick_selection,
    pick_short: pred.pick_short,
    market_type: pred.market_type,
    tier: pred.tier,
    tier_code: pred.tier_code,
    has_confluence: pred.has_confluence,
    triggered_rules: pred.triggered_rules,
    stake_action: pred.stake_action,
    stake_action_tone: pred.stake_action_tone,
    trap_warning: pred.trap_warning,
    win_likelihood_pct: pred.win_likelihood_pct,
    ev_edge_pct: pred.ev_edge_pct,
    kelly_stake_pct: pred.kelly_stake_pct,
    odds: {
      best_bookmaker: pred.odds.best_bookmaker,
      best_odds: pred.odds.best_odds,
      opening_best_odds: pred.odds.opening_best_odds,
      market_avg_odds: pred.odds.market_avg_odds,
      best_implied_prob_pct: pred.odds.best_implied_prob_pct,
      books: pred.odds.books,
      source: pred.odds.source,
      estimated: pred.odds.estimated,
    },
    model_picks: pred.model_picks
      ? {
          available: pred.model_picks.available,
          favourite: pred.model_picks.favourite
            ? {
                key: pred.model_picks.favourite.key,
                prob: pred.model_picks.favourite.prob,
                fair_odds: pred.model_picks.favourite.fair_odds,
                price: pred.model_picks.favourite.price
                  ? { decimal: pred.model_picks.favourite.price.decimal, source: pred.model_picks.favourite.price.source }
                  : null,
                ev_pct: pred.model_picks.favourite.ev_pct,
                coincidence: pred.model_picks.favourite.coincidence,
                children_legs: pred.model_picks.favourite.children
                  ? (pred.model_picks.favourite.children.legs || []).map((l) => l.key).join(",")
                  : null,
              }
            : null,
          value: pred.model_picks.value
            ? {
                key: pred.model_picks.value.key,
                prob: pred.model_picks.value.prob,
                fair_odds: pred.model_picks.value.fair_odds,
                price: pred.model_picks.value.price
                  ? { decimal: pred.model_picks.value.price.decimal, source: pred.model_picks.value.price.source }
                  : null,
                ev_pct: pred.model_picks.value.ev_pct,
                coincidence: pred.model_picks.value.coincidence,
                children_legs: pred.model_picks.value.children
                  ? (pred.model_picks.value.children.legs || []).map((l) => l.key).join(",")
                  : null,
              }
            : null,
          value_reason: pred.model_picks.value_reason,
          value_candidates_scored: pred.model_picks.value_candidates_scored,
        }
      : null,
    breakdown: {
      empirical_prior_pct: pred.breakdown.empirical_prior_pct,
      quant_sim_pct: pred.breakdown.quant_sim_pct,
      confluence_bonus_pct: pred.breakdown.confluence_bonus_pct,
      form_momentum_adj_pct: pred.breakdown.form_momentum_adj_pct,
      sentiment_steam_adj_pct: pred.breakdown.sentiment_steam_adj_pct,
      congestion_note: pred.breakdown.congestion_note,
      steam_note: pred.breakdown.steam_note,
    },
  };
}

const results = cases.map((c) => ({
  id: c.id,
  pred: subset(evaluateFixturePrediction(buildFixture(c), c.sentiment || { aggregate_sentiment: 0, recent_hours_activity: 0, headlines: [] })),
}));

process.stdout.write(JSON.stringify(results));
