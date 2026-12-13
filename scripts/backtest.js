/**
 * Walk-forward backtest runner. Needs data/results_history.json — an array of
 * { event_id, kickoff_utc, league_code, home_team, away_team, home_score, away_score }
 * (fetch with scripts/fetch-history.js where ESPN is reachable).
 * Prints per-market skill/gap/verdict. Never fabricates a verdict.
 */
const fs = require("fs");
const mg = require("../lib/matchGrid");
const bt = require("../lib/backtest");

if (!fs.existsSync("data/results_history.json")) {
  console.error("backtest: data/results_history.json not found.\n" +
    "Generate it with: node scripts/fetch-history.js --from 2025-08-01 --to 2026-05-24\n" +
    "Then re-run: npm run backtest\n" +
    "Until then, NO market can honestly be called 'validated'.");
  process.exit(2);
}
const events = JSON.parse(fs.readFileSync("data/results_history.json", "utf8"));
if (!Array.isArray(events) || events.length < bt.MIN_PRIOR_EVENTS + 10) {
  console.error(`backtest: history too small (${Array.isArray(events) ? events.length : 0} events) — need at least ${bt.MIN_PRIOR_EVENTS + 10}. Refusing to produce verdicts.`);
  process.exit(2);
}
console.error(`backtest: walk-forward over ${events.length} events (snapshot for each event sees only PRIOR events)…`);
const out = bt.walkForward(events, { settlesFn: mg.settles, markets: ["ou:2.5:over", "btts:yes", "1x2:home", "1x2:draw", "1x2:away"] });
console.log(JSON.stringify({ summary: out.summary, per_market: out.per_market }, null, 2));
process.exit(0);
