const { WEEKLY_DROPS, generateOrRefreshWeek, resolveCurrentDrop } = require("../lib/quantEngine");
const { normalizeDateWindow } = require("../lib/params");
const { allowRequest, clientKey } = require("../lib/rateLimit");
const { applyCors, methodNotAllowed, badRequest, tooManyRequests, serverError } = require("../lib/http");

const RATE_LIMIT = 30; // reads per minute per client (per warm instance)
const RATE_WINDOW_MS = 60 * 1000;

module.exports = async function handler(req, res) {
  if (applyCors(req, res, "GET, OPTIONS")) return;
  if (req.method !== "GET") return methodNotAllowed(res, "GET, OPTIONS");

  const rl = allowRequest(clientKey(req), RATE_LIMIT, RATE_WINDOW_MS);
  if (!rl.allowed) return tooManyRequests(res, rl.retryAfterSec);

  try {
    const q = req.query || {};
    const weekId = q.week_id || (resolveCurrentDrop() || WEEKLY_DROPS[0]).week_id;
    const win = normalizeDateWindow(q.start_date || null, q.end_date || null);
    if (!win.ok) return badRequest(res, win.error);

    const data = await generateOrRefreshWeek(weekId, false, win.start, win.end);
    if (win.truncated && data.week) {
      data.week.window_truncated = true;
      data.week.window_note = `Window capped at 10 days (${win.start} → ${win.end}).`;
    }
    return res.status(200).json(data);
  } catch (err) {
    return serverError(res, "predictions", err);
  }
};
