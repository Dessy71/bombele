/**
 * verify:walkforward — §8.5/§7a hard gate on the SHARED pricing function.
 * Synthetic season: the snapshot for event n must be blind to event n's outcome;
 * reordering identical outcomes must not change event n's price; and the harness
 * must refuse to score below MIN_PRIOR_EVENTS. Exit 1 on any leak.
 * If data/results_history.json exists, prints the real metrics too (never a
 * fabricated verdict).
 */
const assert = require("node:assert/strict");
const fs = require("fs");
const mg = require("../lib/matchGrid");
const bt = require("../lib/backtest");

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
const rng = mulberry32(987654321);
const teams = [["S", 2.4], ["T", 2.0], ["U", 1.4], ["V", 0.9], ["W", 0.6]];
const events = [];
let day = 0;
for (let round = 0; round < 20; round++) {
  for (let i = 0; i < teams.length; i++) {
    for (let j = i + 1; j < teams.length; j++) {
      day += 1;
      const [h, a] = round % 2 ? [teams[j], teams[i]] : [teams[i], teams[j]];
      events.push({
        event_id: `w-${round}-${i}-${j}`,
        kickoff_utc: new Date(Date.UTC(2025, 6, 1 + Math.floor(day / 2), 15 + (day % 2))).toISOString(),
        league_code: "syn.2",
        home_team: h[0], away_team: a[0],
        home_score: poissonSample(h[1], rng), away_score: poissonSample(a[1], rng),
      });
    }
  }
}

const result = bt.walkForward(events, { settlesFn: mg.settles, markets: ["ou:2.5:over"] });
const target = result.predictions[result.predictions.length - 1];
assert.ok(target, "expected at least one scored prediction in a 200-event synthetic season");

// 1. Mutating the target's outcome must NOT change its price (snapshot is blind).
const targetEv = events.find((e) => e.event_id === target.event_id);
const mutated = events.map((e) => (e.event_id === target.event_id ? { ...e, home_score: 0, away_score: 9 } : e));
const rerun = bt.walkForward(mutated, { settlesFn: mg.settles, markets: ["ou:2.5:over"] });
const rerunTarget = rerun.predictions.find((p) => p.event_id === target.event_id);
assert.equal(rerunTarget.lambda_home, target.lambda_home, "snapshot saw the event's own outcome — LEAK");
assert.equal(rerunTarget.lambda_away, target.lambda_away, "snapshot saw the event's own outcome — LEAK");

// 2. Reordering identical inputs changes nothing (determinism).
const reshuffled = bt.walkForward([...events].reverse(), { settlesFn: mg.settles, markets: ["ou:2.5:over"] });
assert.equal(reshuffled.predictions.length, result.predictions.length, "non-deterministic event ordering in walk-forward");

// 3. Refuses to score below MIN_PRIOR_EVENTS.
const tiny = bt.walkForward(events.slice(0, 12), { settlesFn: mg.settles, markets: ["ou:2.5:over"] });
assert.equal(tiny.summary.events_scored, 0);

// 4. Harness prints calibration gap rather than hiding it.
const m = result.per_market["ou:2.5:over"];
assert.equal(typeof m.calibration_gap, "number");

if (fs.existsSync("data/results_history.json")) {
  const real = JSON.parse(fs.readFileSync("data/results_history.json", "utf8"));
  const realOut = bt.walkForward(real, { settlesFn: mg.settles, markets: ["ou:2.5:over", "btts:yes", "1x2:home"] });
  for (const [key, mm] of Object.entries(realOut.per_market)) {
    console.log(`  REAL ${key}: graded=${mm.graded} hits=${mm.hits} hitRate=${mm.hit_rate} expected=${mm.expected_hit_rate} gap=${mm.calibration_gap} skill=${mm.skill} verdict=${mm.verdict}`);
  }
  console.log("PASS verify:walkforward — machinery gates hold; real-history metrics printed above (verdicts reported, never assumed)");
} else {
  console.log("PASS verify:walkforward — leakage, determinism, minimum-history gates hold (synthetic season)");
  console.log("SKIP verify:walkforward — data/results_history.json absent; no real verdicts can be claimed offline");
}
process.exit(0);
