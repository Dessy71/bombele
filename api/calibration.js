const { MODEL_CALIBRATION, KB_META } = require("../lib/quantEngine");
const { calibrationSummary } = require("../lib/calibration");
const { applyCors, methodNotAllowed, serverError } = require("../lib/http");

// Serves the committed calibration overlay (data/model_calibration.json) — the
// single source of truth written by the self-hosted grader. Vercel serverless
// cannot run the grader, so per-pick verdicts live on the Python server
// (/api/results); this endpoint exposes the aggregate hit rates the engine
// itself uses, identical to what quantEngine consumes at startup.
module.exports = async function handler(req, res) {
  if (applyCors(req, res, "GET, OPTIONS")) return;
  if (req.method !== "GET") return methodNotAllowed(res, "GET, OPTIONS");

  try {
    return res.status(200).json({
      data_as_of: KB_META.as_of,
      calibration: calibrationSummary(MODEL_CALIBRATION),
      raw: MODEL_CALIBRATION,
    });
  } catch (err) {
    return serverError(res, "calibration", err);
  }
};
