/**
 * Rolling-strength engine — determinism, shrinkage, gates, and honest blending.
 */
const test = require("node:test");
const assert = require("node:assert/strict");

const mg = require("../lib/matchGrid");
const eng = require("../lib/ratingsEngine");

// Deterministic synthetic season: Alpha beats everyone, Beta mid, Gamma leaky.
function synthSeason() {
  const fixtures = [];
  const teams = ["Alpha", "Beta", "Gamma", "Delta"];
  let id = 0;
  const start = Date.UTC(2026, 7, 1);
  const mk = (hn, an, hs, as, day) => ({
    event_id: `espn-${++id}`,
    kickoff_utc: new Date(start + day * 86400000).toISOString(),
    league_code: "xx.1",
    league_name: "Test League",
    home_team: hn,
    away_team: an,
    home_score: hs,
    away_score: as,
  });
  let day = 0;
  for (let round = 0; round < 6; round++) {
    fixtures.push(mk("Alpha", "Gamma", 3, 0, day++));
    fixtures.push(mk("Alpha", "Delta", 2, 1, day++));
    fixtures.push(mk("Beta", "Alpha", 1, 1, day++));
    fixtures.push(mk("Beta", "Gamma", 2, 0, day++));
    fixtures.push(mk("Gamma", "Delta", 1, 2, day++));
    fixtures.push(mk("Delta", "Beta", 0, 2, day++));
  }
  return fixtures; // 36 finished matches
}

test("finishedMatches dedupes, sorts chronologically and drops non-finite scores", () => {
  const raw = [
    { event_id: "b", kickoff_utc: "2026-08-02T15:00:00Z", league_code: "xx.1", home_team: "Beta", away_team: "Gamma", home_score: 1, away_score: 0 },
    { event_id: "a", kickoff_utc: "2026-08-01T15:00:00Z", league_code: "xx.1", home_team: "Alpha", away_team: "Gamma", home_score: 2, away_score: 0 },
    { event_id: "b", kickoff_utc: "2026-08-02T15:00:00Z", league_code: "xx.1", home_team: "Beta", away_team: "Gamma", home_score: 1, away_score: 0 },
    { event_id: "c", kickoff_utc: "2026-08-03T15:00:00Z", league_code: "xx.1", home_team: "Alpha", away_team: "Beta", home_score: "x", away_score: 1 },
  ];
  const out = eng.finishedMatches(raw);
  assert.deepEqual(out.map((m) => m.event_id), ["a", "b"]);
});

test("prunePool bounds per-league storage", () => {
  const matches = synthSeason();
  const out = eng.prunePool(matches);
  assert.ok(out.length <= eng.MAX_LEAGUE_MATCHES);
  assert.ok(out.every((m, i) => i === 0 || Date.parse(out[i - 1].kickoff_utc) <= Date.parse(m.kickoff_utc)));
});

test("rolling strengths: winner outscores everyone — attack ordering, deterministic", () => {
  const matches = synthSeason();
  const a = eng.computeTeamStrengths(matches);
  const b = eng.computeTeamStrengths(matches);
  assert.deepEqual(a, b); // determinism
  const alpha = a.teams[eng.normalizeName("Alpha")];
  const gamma = a.teams[eng.normalizeName("Gamma")];
  const delta = a.teams[eng.normalizeName("Delta")];
  assert.ok(alpha.attack > 1, `Alpha attack ${alpha.attack} should exceed parity`);
  assert.ok(alpha.elo > delta.elo, "winner's Elo must exceed the heavy loser's");
  assert.ok(delta.defence > 1, "Delta leaks → defence multiplier above parity");
  assert.ok(a.matches_count === matches.length);
  assert.ok(a.league_averages["xx.1"] > 0);
});

test("teams under MIN_SAMPLE games get parity strength — never priced off 3 games", () => {
  const few = synthSeason().slice(0, 1); // a single match — far below MIN_SAMPLE
  const out = eng.computeTeamStrengths(few);
  const alpha = out.teams[eng.normalizeName("Alpha")];
  assert.equal(alpha.n, 1);
  assert.equal(alpha.attack, 1);
  assert.equal(alpha.defence, 1);
});

test("blendStrength: weight = n/(n+12), thin samples keep the prior, no prior blends toward parity", () => {
  const b = eng.blendStrength({ n: 12, attack: 1.5, defence: 0.7 }, { attack: 1.1, defence: 1.0 });
  assert.equal(b.weight, 0.5);
  assert.equal(b.attack, 1.3);
  assert.equal(b.defence, 0.85);
  const thin = eng.blendStrength({ n: 3, attack: 1.5, defence: 0.7 }, { attack: 1.1, defence: 1.0 });
  assert.equal(thin.used, "prior");
  assert.equal(thin.attack, 1.1);
  const noPrior = eng.blendStrength({ n: 12, attack: 1.5, defence: 0.7 }, null);
  assert.equal(noPrior.used, "rolling");
  assert.equal(noPrior.attack, 1.25);
});

test("rolling overlay flows through evaluateFixturePrediction: λ rises, Elo applied, telemetry attached", () => {
  const { LEAGUE_MACRO_PROFILES, _internals } = require("../lib/quantEngine");
  const cases = require("../test/fixtures/parity_cases.json");
  const fxCase = cases.find((c) => c.id === "psv-ajax-goals") || cases[0];
  const hProf = _internals.matchTeamProfile(fxCase.home_team);
  const aProf = _internals.matchTeamProfile(fxCase.away_team);
  const macro = LEAGUE_MACRO_PROFILES[fxCase.league_code] || null;
  const base = {
    event_id: fxCase.id,
    kickoff_utc: "2026-12-15T15:00:00Z",
    league_code: fxCase.league_code,
    league_name: "Test",
    home_team: fxCase.home_team,
    away_team: fxCase.away_team,
    home_logo: "", away_logo: "",
    home_form: "", away_form: "",
    home_record: "", away_record: "",
    status_state: "pre", status_desc: "Scheduled", venue: "",
    home_profile: hProf, away_profile: aProf, league_macro: macro, market_odds: {},
  };
  const overlay = {
    version: 1,
    updated_utc: "2026-12-13T23:15:00Z",
    strength: {
      window: 30,
      matches_count: 900,
      league_averages: { [fxCase.league_code]: 1.35 },
      teams: {
        [eng.normalizeName(fxCase.home_team)]: { n: 20, gf: 55, ga: 12, gf_per_game: 2.75, ga_per_game: 0.6, elo: 1750, attack: 1.8, defence: 0.7, shrink: 0.72, window: 30, team: fxCase.home_team, league_code: fxCase.league_code },
        [eng.normalizeName(fxCase.away_team)]: { n: 20, gf: 18, ga: 40, gf_per_game: 0.9, ga_per_game: 2.0, elo: 1320, attack: 0.55, defence: 1.75, shrink: 0.72, window: 30, team: fxCase.away_team, league_code: fxCase.league_code },
      },
    },
  };
  const prior = _internals.evaluateFixturePrediction(base, { aggregate_sentiment: 0, steam_pct: 0 });
  const withRolling = _internals.evaluateFixturePrediction(base, { aggregate_sentiment: 0, steam_pct: 0 }, overlay);
  assert.ok(withRolling.score_grid.lambda_home > prior.score_grid.lambda_home, `λ_home should rise (${withRolling.score_grid.lambda_home} vs ${prior.score_grid.lambda_home})`);
  assert.equal(withRolling.score_grid.elo_used, true);
  assert.ok(withRolling.score_grid.rolling);
  assert.equal(withRolling.score_grid.rolling.home.n, 20);
  assert.equal(withRolling.score_grid.data_source, "rolling_blend_with_curated_prior");
  // without overlay: curated path, no Elo (spec §1), rolling telemetry null
  assert.equal(prior.score_grid.elo_used, false);
  assert.equal(prior.score_grid.rolling, null);
});

test("overlay with thin samples (<4) is ignored — prior stands, Elo NOT applied", () => {
  const { LEAGUE_MACRO_PROFILES, _internals } = require("../lib/quantEngine");
  const cases = require("../test/fixtures/parity_cases.json");
  const fxCase = cases.find((c) => c.id === "psv-ajax-goals") || cases[0];
  const macro = LEAGUE_MACRO_PROFILES[fxCase.league_code] || null;
  const base = {
    event_id: "thin-sample-case", kickoff_utc: "2026-12-15T15:00:00Z", league_code: fxCase.league_code, league_name: "Test",
    home_team: fxCase.home_team, away_team: fxCase.away_team, home_logo: "", away_logo: "",
    home_form: "", away_form: "", home_record: "", away_record: "",
    status_state: "pre", status_desc: "Scheduled", venue: "",
    home_profile: _internals.matchTeamProfile(fxCase.home_team),
    away_profile: _internals.matchTeamProfile(fxCase.away_team),
    league_macro: macro, market_odds: {},
  };
  const overlay = {
    version: 1, updated_utc: "2026-12-13T23:15:00Z",
    strength: { window: 30, matches_count: 30, league_averages: {},
      teams: {
        [eng.normalizeName(fxCase.home_team)]: { n: 2, gf: 6, ga: 1, gf_per_game: 3, ga_per_game: 0.5, elo: 1900, attack: 2.5, defence: 0.4, shrink: 0.4, window: 30, team: fxCase.home_team, league_code: fxCase.league_code },
        [eng.normalizeName(fxCase.away_team)]: { n: 2, gf: 1, ga: 6, gf_per_game: 0.5, ga_per_game: 3, elo: 1000, attack: 0.2, defence: 3.2, shrink: 0.4, window: 30, team: fxCase.away_team, league_code: fxCase.league_code },
      } },
  };
  const pred = _internals.evaluateFixturePrediction(base, { aggregate_sentiment: 0, steam_pct: 0 }, overlay);
  assert.equal(pred.score_grid.elo_used, false);
  assert.equal(pred.score_grid.rolling, null);
});
