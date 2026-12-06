/**
 * Self-Grading Calibration Overlay (Node mirror of local_python/engine/calibration.py).
 *
 * The grader (Python: local_python/engine/grader.py) writes data/model_calibration.json.
 * Both engines load it at startup and shrink-blend observations into the empirical
 * priors. Keep ALL formulas in sync with the Python mirror — the cross-engine
 * parity harness depends on it.
 *
 * Blend model:
 *   blended = (n0 * kb_value + n * observed_value) / (n0 + n)
 *   - category hit rate prior: n0 = 8.0, min n = 3
 *   - league avg corners/cards: n0 = 8.0, min n = 3
 *   - team corners-for:         n0 = 6.0, min n = 4
 */

const fs = require("fs");
const path = require("path");

const CALIB_FILE = path.join(__dirname, "..", "data", "model_calibration.json");

function loadCalibration(filePath) {
  try {
    const raw = fs.readFileSync(filePath || CALIB_FILE, "utf8");
    const data = JSON.parse(raw);
    if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error("bad root");
    return {
      version: data.version ?? 1,
      as_of: data.as_of ?? null,
      source: data.source ?? "graded_results",
      total_graded: data.total_graded ?? 0,
      categories: data.categories && typeof data.categories === "object" ? data.categories : {},
      leagues: data.leagues && typeof data.leagues === "object" ? data.leagues : {},
      teams: data.teams && typeof data.teams === "object" ? data.teams : {},
    };
  } catch {
    return {
      version: 0,
      as_of: null,
      source: "uninitialized",
      total_graded: 0,
      categories: {},
      leagues: {},
      teams: {},
    };
  }
}

function blend(kbValue, obsValue, obsN, n0) {
  if (!obsN || obsN <= 0) return kbValue;
  return (n0 * kbValue + obsN * obsValue) / (n0 + obsN);
}

function categoryPrior(kbPrior, catId, calib) {
  const c = (calib.categories || {})[catId] || {};
  const n = Number(c.n || 0);
  const hits = Number(c.hits || 0);
  if (!Number.isFinite(n) || n < 3) return { value: kbPrior, note: null };
  const obsRate = hits / n;
  let blended = blend(kbPrior, obsRate, n, 8.0);
  blended = Math.min(0.95, Math.max(0.05, blended));
  return {
    value: blended,
    note: `category prior ${(kbPrior * 100).toFixed(1)}%→${(blended * 100).toFixed(1)}% (n=${n} graded)`,
  };
}

function leagueMean(kbMean, leagueCode, kind, calib) {
  const league = (calib.leagues || {})[leagueCode] || {};
  const n = Number(league[`${kind}_n`] || 0);
  const avg = league[`${kind}_avg_obs`];
  if (!Number.isFinite(n) || n < 3 || avg == null) return { value: kbMean, note: null };
  let blended = blend(kbMean, Number(avg), n, 8.0);
  blended = Math.min(30.0, Math.max(0.5, blended));
  return {
    value: blended,
    note: `league ${kind} μ ${kbMean.toFixed(2)}→${blended.toFixed(2)} (n=${n})`,
  };
}

function teamMean(kbMean, canonical, calib) {
  const team = (calib.teams || {})[canonical] || {};
  const n = Number(team.n || 0);
  const avg = team.corners_for_avg_obs;
  if (!Number.isFinite(n) || n < 4 || avg == null) return { value: kbMean, note: null };
  let blended = blend(kbMean, Number(avg), n, 6.0);
  blended = Math.min(30.0, Math.max(0.5, blended));
  return {
    value: blended,
    note: `team corners μ ${kbMean.toFixed(2)}→${blended.toFixed(2)} (n=${n})`,
  };
}

function calibrationSummary(calib) {
  const cats = calib.categories || {};
  const summary = {};
  let decidedTotal = 0;
  let hitsTotal = 0;
  for (const [cat, c] of Object.entries(cats)) {
    const n = Number(c.n || 0);
    const hits = Number(c.hits || 0);
    decidedTotal += n;
    hitsTotal += hits;
    summary[cat] = { n, hits, hit_rate: n ? +(hits / n).toFixed(3) : null };
  }
  return {
    as_of: calib.as_of ?? null,
    source: calib.source || "uninitialized",
    total_graded: calib.total_graded ?? decidedTotal,
    decided: decidedTotal,
    decided_hit_rate: decidedTotal ? +(hitsTotal / decidedTotal).toFixed(3) : null,
    categories: summary,
    leagues_tracked: Object.keys(calib.leagues || {}).length,
    teams_tracked: Object.keys(calib.teams || {}).length,
  };
}

module.exports = {
  CALIB_FILE,
  loadCalibration,
  blend,
  categoryPrior,
  leagueMean,
  teamMean,
  calibrationSummary,
};
