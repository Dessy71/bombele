const { MODEL_CALIBRATION, KB_META } = require("../lib/quantEngine");
const { calibrationSummary } = require("../lib/calibration");
const { applyCors, methodNotAllowed, serverError } = require("../lib/http");
const store = require("../lib/supabaseStore");

function summarize(rows) {
  const decided = rows.filter((r) => r.hit !== null && r.hit !== undefined);
  const hits = decided.filter((r) => r.hit === 1).length;
  const byCat = {};
  for (const r of rows) {
    const key = r.category_id || "UNKNOWN";
    const c = (byCat[key] = byCat[key] || { n: 0, hits: 0, voids: 0, sumProb: 0 });
    if (r.hit === null || r.hit === undefined) {
      c.voids += 1;
    } else {
      c.n += 1;
      c.hits += r.hit === 1 ? 1 : 0;
      c.sumProb += Number(r.predicted_prob || 0);
    }
  }
  const byCategory = {};
  for (const [cat, c] of Object.entries(byCat)) {
    byCategory[cat] = {
      n: c.n,
      hits: c.hits,
      hit_rate: c.n ? +(c.hits / c.n).toFixed(3) : null,
      voids: c.voids,
      avg_predicted: c.n ? +(c.sumProb / c.n).toFixed(1) : null,
    };
  }
  return {
    n: decided.length,
    hits,
    hit_rate: decided.length ? +(hits / decided.length).toFixed(3) : null,
    voids: rows.length - decided.length,
    avg_predicted: decided.length
      ? +(decided.reduce((acc, r) => acc + Number(r.predicted_prob || 0), 0) / decided.length).toFixed(1)
      : null,
    by_category: byCategory,
  };
}

module.exports = async function handler(req, res) {
  if (applyCors(req, res, "GET, OPTIONS")) return;
  if (req.method !== "GET") return methodNotAllowed(res, "GET, OPTIONS");

  try {
    const weekId = (req.query && req.query.week_id) || null;
    const calibration = calibrationSummary(MODEL_CALIBRATION);

    if (!store.enabled()) {
      return res.status(200).json({
        rows: [],
        summary: { n: 0, hits: 0, hit_rate: null, voids: 0, avg_predicted: null, by_category: {} },
        calibration,
        source: "calibration-file",
        data_as_of: KB_META.as_of,
        odds_disclaimer: KB_META.disclaimer,
        note: "Supabase not configured — per-pick verdicts unavailable on this deployment; only the committed calibration overlay is exposed.",
      });
    }

    const rows = (await store.listResults(weekId)) || [];
    return res.status(200).json({
      rows,
      summary: summarize(rows),
      calibration,
      source: "supabase",
      data_as_of: KB_META.as_of,
      odds_disclaimer: KB_META.disclaimer,
    });
  } catch (err) {
    return serverError(res, "results", err);
  }
};
