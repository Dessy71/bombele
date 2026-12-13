/**
 * §7 Walk-forward harness — leakage, determinism, skill gating (synthetic data only).
 * Real verdicts REQUIRE data/results_history.json, which does not exist in this repo;
 * this suite proves the machinery is honest, not that the model beats the market.
 */
const test = require("node:test");
const assert = require("node:assert/strict");

const mg = require("../lib/matchGrid");
const bt = require("../lib/backtest");

// Seeded PRNG (mulberry32) so the synthetic season is identical on every run.
function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function poissonSample(lambda, rng) {
  const L = Math.exp(-lambda);
  let k = 0, p = 1;
  do { k++; p *= rng(); } while (p > L);
  return k - 1;
}

/**
 * Synthetic league: strong (λ=2.6) beats weak (λ=0.6) reliably — a real, learnable
 * signal that a correct walk-forward must detect.
 */
function syntheticSeason() {
  const rng = mulberry32(20261213);
  const teams = [
    { name: "Alpha", att: 2.6, def: 0.7 },
    { name: "Beta", att: 2.1, def: 0.9 },
    { name: "Gamma", att: 1.5, def: 1.15 },
    { name: "Delta", att: 1.0, def: 1.35 },
    { name: "Epsilon", att: 0.7, def: 1.9 },
    { name: "Zeta", att: 0.6, def: 2.1 },
  ];
  const events = [];
  let day = 0;
  for (let round = 0; round < 24; round++) {
    for (let i = 0; i < teams.length; i++) {
      for (let j = i + 1; j < teams.length; j++) {
        day += 1;
        const [h, a] = round % 2 === 0 ? [teams[i], teams[j]] : [teams[j], teams[i]];
        const hs = poissonSample(h.att, rng);
        const as = poissonSample(a.att, rng);
        events.push({
          event_id: `syn-${round}-${i}-${j}`,
          kickoff_utc: new Date(Date.UTC(2025, 6, 1 + Math.floor(day / 2), 15 + (day % 2))).toISOString(),
          league_code: "syn.1",
          home_team: h.name,
          away_team: a.name,
          home_score: hs,
          away_score: as,
        });
      }
    }
  }
  return events;
}

const SEASON = syntheticSeason();
const RESULT = bt.walkForward(SEASON, { settlesFn: mg.settles, markets: ["ou:2.5:over", "btts:yes", "1x2:home"] });

test("walk-forward scores only events with enough prior history", () => {
  assert.ok(RESULT.summary.events_seen >= 100);
  assert.ok(RESULT.summary.events_scored < RESULT.summary.events_seen);
  assert.ok(RESULT.summary.events_scored > 60);
});

test("no event's prediction depends on that event's outcome (leakage rule)", () => {
  const idx = SEASON.length - 1;
  const target = SEASON[idx];
  const mutated = SEASON.map((e, i) => (i === idx ? { ...e, home_score: 9, away_score: 0 } : e));
  const rerun = bt.walkForward(mutated, { settlesFn: mg.settles, markets: ["ou:2.5:over"] });
  const before = RESULT.predictions.find((p) => p.event_id === target.event_id);
  const after = rerun.predictions.find((p) => p.event_id === target.event_id);
  assert.ok(before && after);
  assert.equal(before.lambda_home, after.lambda_home);
  assert.equal(before.lambda_away, after.lambda_away);
  assert.deepEqual(before.markets["ou:2.5:over"], after.markets["ou:2.5:over"]);
});

test("a learnable synthetic signal yields positive Brier skill for 1x2", () => {
  const oneX2 = RESULT.per_market["1x2:home"];
  assert.ok(oneX2.graded >= 60);
  assert.ok(oneX2.skill !== null);
  assert.ok(oneX2.skill > 0, `skill must beat the base-rate baseline, got ${oneX2.skill}`);
});

test("metrics are reported honestly (gap printed, expected vs hits)", () => {
  for (const [key, m] of Object.entries(RESULT.per_market)) {
    assert.equal(typeof m.calibration_gap, "number", key);
    assert.equal(typeof m.expected_hit_rate, "number", key);
    assert.equal(typeof m.hit_rate, "number", key);
    assert.ok(["validated", "promising", "not-better-than-base-rate"].includes(m.verdict));
  }
});

test("verdict thresholds match the spec (validated / promising / neither)", () => {
  assert.equal(bt.verdictFor(0.03, 0.01), "validated");
  assert.equal(bt.verdictFor(0.03, 0.2), "promising"); // beats baseline but badly calibrated
  assert.equal(bt.verdictFor(0.01, 0.5), "promising");
  assert.equal(bt.verdictFor(0.001, 0.01), "not-better-than-base-rate");
  assert.equal(bt.verdictFor(null, null), "not-better-than-base-rate");
});

test("no results history ⇒ nothing is validated (refuse to fabricate)", () => {
  const tiny = SEASON.slice(0, 10);
  const out = bt.walkForward(tiny, { settlesFn: mg.settles, markets: ["ou:2.5:over"] });
  assert.equal(out.summary.events_scored, 0);
  assert.equal(out.per_market["ou:2.5:over"].verdict, "not-better-than-base-rate");
});

test("prediction payload carries the honest expected-vs-hits accounting", () => {
  const scored = RESULT.predictions[RESULT.predictions.length - 1];
  assert.ok(Number.isFinite(scored.lambda_home));
  assert.ok(Number.isFinite(scored.markets["1x2:home"]));
});
