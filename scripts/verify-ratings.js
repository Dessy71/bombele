/**
 * verify:ratings — rolling-strength hard gate (synthetic, offline).
 *   1. cold-start backfill terminates (≤4 maintenance passes) and populates the pool;
 *   2. second identical pass inserts nothing (idempotency);
 *   3. Elo and attack ordering follow results (heavy winner > heavy loser);
 *   4. thin samples never override the prior (MIN_SAMPLE gate);
 *   5. total upstream failure leaves the blob untouched (ok=false);
 *   6. the rolling overlay flows through the full evaluator (λ rises, Elo applied);
 *   7. determinism — identical inputs, identical outputs.
 * Exit 1 on any breach. SKIP (exit 0) never — this gate can always run.
 */
const assert = require("node:assert/strict");
const { runRefreshStrength } = require("../lib/ratingsJob");
const { computeTeamStrengths, normalizeName, blendStrength, MIN_SAMPLE } = require("../lib/ratingsEngine");

const NOW = Date.UTC(2026, 11, 13, 23, 15, 0);
const memoryStore = () => {
  const state = { payload: null, writes: 0 };
  return { state, readRaw: async () => (state.payload ? structuredClone(state.payload) : null), write: async (p) => { state.payload = structuredClone(p); state.writes += 1; } };
};
const fakeESPN = async (url) => {
  const m = /scoreboard\?dates=(\d{8})/.exec(url);
  const day = m[1];
  const lg = /sports\/soccer\/([a-z0-9.]+)\/scoreboard/.exec(url)?.[1] || "xx.1";
  const body = {
    leagues: [{ name: "Test League" }],
    events: [{
      id: `evt-${lg}-${day}`,
      date: `${day.slice(0, 4)}-${day.slice(4, 6)}-${day.slice(6, 8)}T15:00:00Z`,
      status: { type: { state: "post", description: "Full Time" } },
      competitions: [{
        competitors: [
          { homeAway: "home", team: { displayName: "Alpha SC", logo: "" }, score: "3" },
          { homeAway: "away", team: { displayName: "Beta SC", logo: "" }, score: "0" },
        ],
      }],
    }],
  };
  return { ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body) };
};

(async () => {
  // 1) backfill terminates and populates
  const store = memoryStore();
  let backfilled = false;
  for (let i = 0; i < 4 && !backfilled; i++) {
    const summary = await runRefreshStrength({ fetchImpl: fakeESPN, store, now: () => NOW });
    assert.equal(summary.ok, true, `run ${i} failed: ${JSON.stringify(summary.errors)}`);
    backfilled = summary.backfill_complete;
  }
  assert.equal(backfilled, true, "backfill must terminate within 4 passes");
  const pool = store.state.payload.matches.length;
  assert.ok(pool >= 800, `expected ≥800 matches in pool after backfill, got ${pool}`);

  // 2) idempotency
  const steady = await runRefreshStrength({ fetchImpl: fakeESPN, store, now: () => NOW });
  assert.equal(steady.added, 0, "steady-state refetch must insert nothing");

  // 3) ordering
  const s = store.state.payload.strength;
  const alpha = s.teams[normalizeName("Alpha SC")];
  const beta = s.teams[normalizeName("Beta SC")];
  assert.ok(alpha.attack > 1, "Alpha attack above parity");
  assert.ok(beta.defence > 1, "Beta defence above parity");
  assert.ok(alpha.elo > 1500 && beta.elo < 1500, "Elo follows results");

  // 4) MIN_SAMPLE gate
  const thin = blendStrength({ n: MIN_SAMPLE - 1, attack: 9, defence: 0.01 }, { attack: 1.1, defence: 1.0 });
  assert.equal(thin.used, "prior", "thin samples must never override the prior");
  assert.equal(thin.attack, 1.1);

  // 5) total failure leaves the blob untouched
  const before = structuredClone(store.state.payload);
  const broken = await runRefreshStrength({ fetchImpl: async () => { throw new Error("down"); }, store, now: () => NOW });
  assert.equal(broken.ok, false);
  assert.equal(broken.wrote, false);
  assert.deepEqual(store.state.payload, before, "blob must survive total upstream failure");

  // 6) overlay flows through the evaluator on a realistically-selected fixture
  // (selection requires ≥1 curated profile or a league macro; rolling blends on top).
  const { _internals } = require("../lib/quantEngine");
  const cases = require("../test/fixtures/parity_cases.json");
  const fxCase = cases.find((c) => c.id === "psv-ajax-goals") || cases[0];
  const macro = _internals.LEAGUE_MACRO_PROFILES ? _internals.LEAGUE_MACRO_PROFILES[fxCase.league_code] : null;
  const mkFx = (id) => ({
    event_id: id, kickoff_utc: "2026-12-15T15:00:00Z", league_code: fxCase.league_code, league_name: "Test",
    home_team: fxCase.home_team, away_team: fxCase.away_team, home_logo: "", away_logo: "",
    home_form: "", away_form: "", home_record: "", away_record: "",
    status_state: "pre", status_desc: "Scheduled", venue: "",
    home_profile: _internals.matchTeamProfile(fxCase.home_team),
    away_profile: _internals.matchTeamProfile(fxCase.away_team),
    league_macro: macro, market_odds: {},
  });
  // Build an overlay where BOTH fixture teams are heavy (valid Elo + ≥MIN_SAMPLE) so the blend must bite.
  const overlayFor = (n) => ({
    version: 1, updated_utc: "2026-12-13T23:15:00Z",
    strength: {
      window: 30, matches_count: 900, league_averages: { [fxCase.league_code]: 1.35 },
      teams: {
        [normalizeName(fxCase.home_team)]: { n, gf: 2.75 * n, ga: 0.6 * n, gf_per_game: 2.75, ga_per_game: 0.6, elo: 1750, attack: 1.8, defence: 0.7, shrink: 0.72, window: 30, team: fxCase.home_team, league_code: fxCase.league_code },
        [normalizeName(fxCase.away_team)]: { n, gf: 0.9 * n, ga: 2.0 * n, gf_per_game: 0.9, ga_per_game: 2.0, elo: 1320, attack: 0.55, defence: 1.75, shrink: 0.72, window: 30, team: fxCase.away_team, league_code: fxCase.league_code },
      },
    },
  });
  const priorOnly = _internals.evaluateFixturePrediction(mkFx("verify-ratings-prior"), { aggregate_sentiment: 0, steam_pct: 0 });
  const withOverlay = _internals.evaluateFixturePrediction(mkFx("verify-ratings-overlay"), { aggregate_sentiment: 0, steam_pct: 0 }, overlayFor(20));
  assert.ok(withOverlay.score_grid.lambda_home > priorOnly.score_grid.lambda_home, `λ_home should rise with a strong rolling side (${withOverlay.score_grid.lambda_home} vs ${priorOnly.score_grid.lambda_home})`);
  assert.equal(withOverlay.score_grid.elo_used, true);
  assert.equal(withOverlay.score_grid.rolling.home.n, 20);
  assert.equal(withOverlay.score_grid.data_source, "rolling_blend_with_curated_prior");
  const thinPred = _internals.evaluateFixturePrediction(mkFx("verify-ratings-thin"), { aggregate_sentiment: 0, steam_pct: 0 }, overlayFor(2));
  assert.equal(thinPred.score_grid.elo_used, false, "thin overlay must not apply Elo");
  assert.equal(thinPred.score_grid.rolling, null, "thin overlay must be ignored entirely");

  // 7) determinism
  assert.deepEqual(computeTeamStrengths(store.state.payload.matches.slice(0, 500)), computeTeamStrengths(store.state.payload.matches.slice(0, 500)));

  console.log(`PASS verify:ratings — backfill ${pool} matches, idempotent refetch, Elo/attack ordering, MIN_SAMPLE gate, failure-safe write, evaluator flow-through, determinism`);
  process.exit(0);
})().catch((err) => {
  console.error(`FAIL verify:ratings — ${err && err.stack ? err.stack : err}`);
  process.exit(1);
});
