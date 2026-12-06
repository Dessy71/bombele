/**
 * Unit tests for the calibration overlay (Node mirror of engine/calibration.py)
 * and for its integration into the prediction pipeline.
 */
const test = require("node:test");
const assert = require("node:assert/strict");

const {
  loadCalibration,
  blend,
  categoryPrior,
  leagueMean,
  teamMean,
  calibrationSummary,
  CALIB_FILE,
} = require("../lib/calibration");
const { MODEL_CALIBRATION } = require("../lib/quantEngine");

test("loadCalibration returns an empty overlay for a missing file", () => {
  const c = loadCalibration("/nonexistent/definitely-missing-calibration.json");
  assert.equal(c.total_graded, 0);
  assert.deepEqual(c.categories, {});
  assert.deepEqual(c.leagues, {});
  assert.deepEqual(c.teams, {});
});

test("committed seed file loads and reports zero graded decisions", () => {
  assert.ok(MODEL_CALIBRATION);
  assert.equal(MODEL_CALIBRATION.total_graded, 0);
  assert.equal(CALIB_FILE.endsWith("data/model_calibration.json"), true);
});

test("blend: zero observations returns the knowledge-base value", () => {
  assert.equal(blend(0.75, 0.9, 0, 8), 0.75);
});

test("blend: shrinkage is halfway when n === n0", () => {
  assert.ok(Math.abs(blend(0.8, 0.4, 8, 8) - 0.6) < 1e-9);
});

test("blend: large samples approach the observed value", () => {
  assert.ok(Math.abs(blend(0.8, 0.4, 80, 8) - 0.4363636) < 1e-6);
});

test("categoryPrior requires at least 3 graded games", () => {
  const below = categoryPrior(0.75, "GOALS_OVER_3", { categories: { GOALS_OVER_3: { n: 2, hits: 2 } } });
  assert.equal(below.value, 0.75);
  assert.equal(below.note, null);

  const enough = categoryPrior(0.75, "GOALS_OVER_3", { categories: { GOALS_OVER_3: { n: 10, hits: 9 } } });
  assert.ok(enough.value > 0.75);
  assert.match(enough.note, /n=10/);
});

test("categoryPrior is capped to sane range", () => {
  const extreme = categoryPrior(0.5, "GOALS_OVER_3", { categories: { GOALS_OVER_3: { n: 500, hits: 500 } } });
  assert.ok(extreme.value <= 0.95);
  const floor = categoryPrior(0.99, "GOALS_OVER_3", { categories: { GOALS_OVER_3: { n: 500, hits: 0 } } });
  assert.ok(floor.value >= 0.05);
});

test("leagueMean gates on n and blends cards/corners", () => {
  const calib = { leagues: { "eng.1": { corners_n: 2, corners_avg_obs: 12, cards_n: 5, cards_avg_obs: 6 } } };
  assert.equal(leagueMean(10, "eng.1", "corners", calib).value, 10); // n=2 < 3
  assert.ok(leagueMean(4.2, "eng.1", "cards", calib).value > 4.2); // pulled toward 6.0
});

test("teamMean gates on n>=4 and blends corners_for_avg_obs", () => {
  const small = { teams: { Celtic: { n: 3, corners_for_avg_obs: 9 } } };
  assert.equal(teamMean(8, "Celtic", small).value, 8);
  const big = { teams: { Celtic: { n: 6, corners_for_avg_obs: 10 } } };
  assert.ok(teamMean(8, "Celtic", big).value > 8);
});

test("calibrationSummary aggregates decided rows", () => {
  const calib = {
    as_of: "2026-12-06T00:00:00Z",
    total_graded: 4,
    categories: { GOALS_OVER_3: { n: 4, hits: 3 } },
    leagues: {},
    teams: {},
  };
  const s = calibrationSummary(calib);
  assert.equal(s.decided, 4);
  assert.equal(s.categories.GOALS_OVER_3.hit_rate, 0.75);
  assert.equal(s.decided_hit_rate, 0.75);
});

test("engine methodology parity: empty calibration leaves priors untouched", () => {
  // With the committed (uninitialized) overlay, empirical prior must equal KB value.
  const KB = require("../data/knowledge_base.json");
  const celtic = KB.team_profiles.find((t) => t.canonical === "Celtic");
  const c = categoryPrior(celtic.season_hit_rate, "INDIVIDUAL_CORNERS_5PLUS", MODEL_CALIBRATION);
  assert.equal(c.value, celtic.season_hit_rate);
});
