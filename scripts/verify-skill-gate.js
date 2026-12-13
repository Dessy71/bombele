/**
 * verify:skill-gate — §7b thresholds behave as specified. If a real history
 * file exists (data/results_history.json), ALSO run the walk-forward and refuse
 * to call anything "validated" that doesn't clear the bar. Otherwise reports SKIP.
 */
const assert = require("node:assert/strict");
const fs = require("fs");
const bt = require("../lib/backtest");

assert.equal(bt.verdictFor(0.02, 0.05), "validated", "exactly-on-the-bar is validated");
assert.equal(bt.verdictFor(0.0199, 0.05), "promising");
assert.equal(bt.verdictFor(0.02, 0.0501), "promising", "badly-calibrated skills downgrade");
assert.equal(bt.verdictFor(0.005, 0.9), "promising");
assert.equal(bt.verdictFor(0.0049, 0.9), "not-better-than-base-rate");
assert.equal(bt.verdictFor(null, null), "not-better-than-base-rate");
console.log("PASS verify:skill-gate — verdict thresholds hold at the boundaries");

if (!fs.existsSync("data/results_history.json")) {
  console.log("SKIP verify:skill-gate — data/results_history.json absent; no market can be called validated offline. Supply history (scripts/fetch-history.js) to run the gate for real.");
  process.exit(0);
}
const events = JSON.parse(fs.readFileSync("data/results_history.json", "utf8"));
const mg = require("../lib/matchGrid");
const out = bt.walkForward(events, { settlesFn: mg.settles, markets: ["ou:2.5:over", "btts:yes", "1x2:home"] });
for (const [key, m] of Object.entries(out.per_market)) {
  if (m.verdict === "validated") {
    assert.ok(m.skill >= 0.02 && Math.abs(m.calibration_gap) <= 0.05, `${key} claims validated without clearing the bar`);
  }
  console.log(`  ${key}: skill=${m.skill} gap=${m.calibration_gap} verdict=${m.verdict} (n=${m.graded})`);
}
console.log("PASS verify:skill-gate — real history gate ran; verdicts reported honestly");
process.exit(0);
