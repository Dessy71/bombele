const { WEEKLY_DROPS, generateOrRefreshWeek, resolveCurrentDrop } = require("../lib/quantEngine");
const { normalizeDateWindow } = require("../lib/params");
const { allowRequest, clientKey } = require("../lib/rateLimit");
const { applyCors, methodNotAllowed, badRequest, tooManyRequests, serverError } = require("../lib/http");

// Refresh re-crawls 20 leagues x N days of scoreboards plus a news feed per match,
// so it gets a much tighter rate limit than reads.
const RATE_LIMIT = 6; // refreshes per minute per client (per warm instance)
const RATE_WINDOW_MS = 60 * 1000;

module.exports = async function handler(req, res) {
  if (applyCors(req, res, "POST, OPTIONS")) return;
  if (req.method !== "POST") return methodNotAllowed(res, "POST, OPTIONS");

  const rl = allowRequest(clientKey(req), RATE_LIMIT, RATE_WINDOW_MS);
  if (!rl.allowed) return tooManyRequests(res, rl.retryAfterSec);

  try {
    const body = typeof req.body === "string" ? JSON.parse(req.body || "{}") : req.body || {};
    const weekId = body.week_id || (resolveCurrentDrop() || WEEKLY_DROPS[0]).week_id;
    const win = normalizeDateWindow(body.start_date || null, body.end_date || null);
    if (!win.ok) return badRequest(res, win.error);

    const data = await generateOrRefreshWeek(weekId, true, win.start, win.end);
    if (win.truncated && data.week) {
      data.week.window_truncated = true;
      data.week.window_note = `Window capped at 10 days (${win.start} → ${win.end}).`;
    }
    return res.status(200).json(data);
  } catch (err) {
    return serverError(res, "refresh", err);
  }
};
