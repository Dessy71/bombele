/**
 * Cross-engine parity check.
 *
 * Runs the same fixture/sentiment cases through BOTH engines (Node:
 * scripts/parity-generate-js.js, Python: local_python/tests/generate_parity.py)
 * and fails if their comparable outputs diverge beyond tiny float tolerance.
 *
 * Usage: npm run test:parity   (override the interpreter with PYTHON=/path/to/python)
 */
const { spawnSync } = require("child_process");
const path = require("path");

const TOL = {
  win_likelihood_pct: 0.25,
  ev_edge_pct: 1.0,
  kelly_stake_pct: 0.15,
  "odds.best_odds": 0.03,
  "odds.opening_best_odds": 0.03,
  "odds.market_avg_odds": 0.03,
  "odds.best_implied_prob_pct": 0.3,
  "odds.books.SportyBet": 0.03,
  "odds.books.1xBet": 0.03,
  "odds.books.Betway": 0.03,
  "odds.books.Bet365": 0.03,
  "breakdown.empirical_prior_pct": 0.11,
  "breakdown.quant_sim_pct": 0.25,
  "breakdown.confluence_bonus_pct": 0.11,
  "breakdown.form_momentum_adj_pct": 0.11,
  "breakdown.sentiment_steam_adj_pct": 0.11,
};

const EXACT_STRINGS = [
  "category_id",
  "category_label",
  "pick_selection",
  "pick_short",
  "market_type",
  "tier",
  "tier_code",
  "stake_action",
  "stake_action_tone",
  "trap_warning",
  "odds.best_bookmaker",
  "odds.source",
  "breakdown.congestion_note",
  "breakdown.steam_note",
];

function run(cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, { encoding: "utf8", ...opts });
  if (r.status !== 0) {
    console.error(`Generator failed: ${cmd} ${args.join(" ")}\n${r.stderr || r.stdout}`);
    process.exit(1);
  }
  return JSON.parse(r.stdout);
}

function get(obj, dotted) {
  return dotted.split(".").reduce((o, k) => (o == null ? o : o[k]), obj);
}

function compare(jsPred, pyPred, caseId, failures) {
  // Exact-match scalars & lists
  for (const key of [...EXACT_STRINGS, "has_confluence", "triggered_rules", "odds.estimated"]) {
    const a = get(jsPred, key);
    const b = get(pyPred, key);
    const same = JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
    if (!same) failures.push(`${caseId}: ${key} differs\n    node: ${JSON.stringify(a)}\n    py:   ${JSON.stringify(b)}`);
  }
  // Numeric tolerances
  for (const [key, tol] of Object.entries(TOL)) {
    const a = get(jsPred, key);
    const b = get(pyPred, key);
    if (typeof a !== "number" || typeof b !== "number") {
      failures.push(`${caseId}: ${key} missing/non-numeric (node=${JSON.stringify(a)}, py=${JSON.stringify(b)})`);
      continue;
    }
    if (Math.abs(a - b) > tol) {
      failures.push(`${caseId}: ${key} out of tolerance (node=${a}, py=${b}, tol=${tol})`);
    }
  }
  // Children spread (one-matrix): same pick market, same leg set/order, same prices
  const ca = get(jsPred, "children");
  const cb = get(pyPred, "children");
  if (!ca !== !cb) {
    failures.push(`${caseId}: children missing on one engine (node=${ca ? "set" : "null"}, py=${cb ? "set" : "null"})`);
  } else if (ca && cb) {
    if (ca.pick_key !== cb.pick_key) {
      failures.push(`${caseId}: children pick_key differs (node=${ca.pick_key}, py=${cb.pick_key})`);
    }
    const keysA = (ca.legs || []).map((l) => l.key).join(",");
    const keysB = (cb.legs || []).map((l) => l.key).join(",");
    if (keysA !== keysB) {
      failures.push(`${caseId}: children legs differ\n    node: ${keysA}\n    py:   ${keysB}`);
    } else {
      for (let i = 0; i < ca.legs.length; i++) {
        const x = ca.legs[i];
        const y = cb.legs[i];
        if (Math.abs(x.prob - y.prob) > 1e-9 || Math.abs(x.conditional - y.conditional) > 1e-9) {
          failures.push(`${caseId}: children leg ${x.key} diverges (node=${JSON.stringify(x)}, py=${JSON.stringify(y)})`);
        }
      }
    }
  }
  // Model analysis lanes: same availability, same sub-pick keys/prices/EVs, same children
  const ma = get(jsPred, "model_picks");
  const mb = get(pyPred, "model_picks");
  if (!ma !== !mb) {
    failures.push(`${caseId}: model_picks missing on one engine (node=${ma ? "set" : "null"}, py=${mb ? "set" : "null"})`);
  } else if (ma && mb) {
    if (ma.available !== mb.available) {
      failures.push(`${caseId}: model_picks.available differs (node=${ma.available}, py=${mb.available})`);
    }
    for (const lane of ["favourite", "value"]) {
      const a = ma[lane];
      const b = mb[lane];
      if (!a !== !b) {
        failures.push(`${caseId}: model ${lane} missing on one engine`);
        continue;
      }
      if (!a && !b) continue;
      if (a.key !== b.key) failures.push(`${caseId}: model ${lane} key differs (node=${a.key}, py=${b.key})`);
      if (a.coincidence !== b.coincidence) failures.push(`${caseId}: model ${lane} coincidence differs`);
      if (Math.abs(a.prob - b.prob) > 1e-6) failures.push(`${caseId}: model ${lane} prob diverges (node=${a.prob}, py=${b.prob})`);
      if (Math.abs(a.fair_odds - b.fair_odds) > 1e-2) failures.push(`${caseId}: model ${lane} fair_odds diverges (node=${a.fair_odds}, py=${b.fair_odds})`);
      const ap = a.price || null, bp = b.price || null;
      if (JSON.stringify(ap && ap.source) !== JSON.stringify(bp && bp.source)) failures.push(`${caseId}: model ${lane} price source differs (node=${JSON.stringify(ap)}, py=${JSON.stringify(bp)})`);
      if (ap && bp && Math.abs(ap.decimal - bp.decimal) > 1e-9) failures.push(`${caseId}: model ${lane} price differs (node=${ap.decimal}, py=${bp.decimal})`);
      const evTol = 0.11; // toFixed(1) vs Python round(…, 1) differ on exact .x5 ties of identical doubles
      if ((a.ev_pct === null) !== (b.ev_pct === null) || (a.ev_pct !== null && b.ev_pct !== null && Math.abs(a.ev_pct - b.ev_pct) > evTol)) {
        failures.push(`${caseId}: model ${lane} ev_pct diverges (node=${a.ev_pct}, py=${b.ev_pct})`);
      }
      if ((a.children_legs || "") !== (b.children_legs || "")) {
        failures.push(`${caseId}: model ${lane} children differ\n    node: ${a.children_legs}\n    py:   ${b.children_legs}`);
      }
    }
    // Nullness only: the sentence embeds the same numbers, but JS toFixed and
    // Python round() tie-break differently on identical binary doubles.
    if ((ma.value_reason == null) !== (mb.value_reason == null)) {
      failures.push(`${caseId}: model value_reason set on one engine only (node=${ma.value_reason}, py=${mb.value_reason})`);
    }
    if (ma.value_candidates_scored !== mb.value_candidates_scored) {
      failures.push(`${caseId}: model value_candidates_scored differs (node=${ma.value_candidates_scored}, py=${mb.value_candidates_scored})`);
    }
  }
  // Invariant: never recommend a stake when the model sees no edge
  for (const p of [jsPred, pyPred]) {
    if (p.ev_edge_pct <= 0 && p.kelly_stake_pct !== 0) {
      failures.push(`${caseId}: EV<=0 but kelly_stake_pct=${p.kelly_stake_pct} (stake recommended without edge)`);
    }
  }
}

function main() {
  const jsOut = run(process.execPath, [path.join(__dirname, "parity-generate-js.js")]);

  const pyBin = process.env.PYTHON || "python3";
  const pyOut = run(pyBin, [path.join(__dirname, "..", "local_python", "tests", "generate_parity.py")]);

  const pyById = new Map(pyOut.map((r) => [r.id, r.pred]));
  const failures = [];
  if (jsOut.length !== pyOut.length) {
    failures.push(`case count differs: node=${jsOut.length}, py=${pyOut.length}`);
  }

  console.log(`Parity check: ${jsOut.length} cases through Node + Python engines\n`);
  for (const { id, pred } of jsOut) {
    const pyPred = pyById.get(id);
    if (!pyPred) {
      failures.push(`${id}: missing from Python output`);
      continue;
    }
    compare(pred, pyPred, id, failures);
    console.log(
      `  ${failures.length ? "✗" : "✓"} ${id.padEnd(38)} ${pred.category_id.padEnd(24)} ` +
        `p=${String(pred.win_likelihood_pct).padStart(5)} ev=${String(pred.ev_edge_pct).padStart(6)}% ` +
        `stake=${pred.stake_action}`
    );
  }

  if (failures.length) {
    console.error(`\nPARITY FAILURES (${failures.length}):`);
    for (const f of failures) console.error(`  - ${f}`);
    process.exit(1);
  }
  console.log("\nAll parity cases agree between the Node and Python engines.");
}

main();
