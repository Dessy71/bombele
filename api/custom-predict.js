const { evaluateCustomMatch } = require("../lib/quantEngine");
const { allowRequest, clientKey } = require("../lib/rateLimit");
const { applyCors, methodNotAllowed, badRequest, tooManyRequests, serverError } = require("../lib/http");

const RATE_LIMIT = 20; // on-demand evaluations per minute per client (per warm instance)
const RATE_WINDOW_MS = 60 * 1000;
const LEAGUE_CODE_RE = /^[a-z]{3}(\.[a-z0-9]+)?$/i;

module.exports = async function handler(req, res) {
  if (applyCors(req, res, "POST, OPTIONS")) return;
  if (req.method !== "POST") return methodNotAllowed(res, "POST, OPTIONS");

  const rl = allowRequest(clientKey(req), RATE_LIMIT, RATE_WINDOW_MS);
  if (!rl.allowed) return tooManyRequests(res, rl.retryAfterSec);

  try {
    const body = typeof req.body === "string" ? JSON.parse(req.body || "{}") : req.body || {};

    const homeTeam = String(body.home_team || "").trim();
    const awayTeam = String(body.away_team || "").trim();
    if (!homeTeam || !awayTeam) {
      return badRequest(res, "home_team and away_team are required.");
    }
    if (homeTeam.length > 80 || awayTeam.length > 80) {
      return badRequest(res, "Team names must be 80 characters or fewer.");
    }
    if (body.league_code && !LEAGUE_CODE_RE.test(String(body.league_code))) {
      return badRequest(res, "league_code must look like \"eng.1\" or \"col.1\".");
    }
    if (body.custom_odds != null && body.custom_odds !== "") {
      const v = parseFloat(body.custom_odds);
      if (isNaN(v) || v < 1.02 || v > 1000) {
        return badRequest(res, "custom_odds must be a decimal odd between 1.02 and 1000.");
      }
    }

    const prediction = await evaluateCustomMatch(body);
    return res.status(200).json({ prediction });
  } catch (err) {
    return serverError(res, "custom-predict", err);
  }
};
