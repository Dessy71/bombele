const { WEEKLY_DROPS, resolveCurrentDrop } = require("../lib/quantEngine");
const { normalizeDateWindow } = require("../lib/params");
const { allowRequest, clientKey } = require("../lib/rateLimit");
const { applyCors, methodNotAllowed, badRequest, tooManyRequests, serverError } = require("../lib/http");
const store = require("../lib/supabaseStore");
const grading = require("../lib/grading");

// Grading crawls 20 leagues x N days of scoreboards plus per-match summaries,
// so it gets the same tight budget as a refresh.
const RATE_LIMIT = 6;
const RATE_WINDOW_MS = 60 * 1000;

function resolveWindow(weekId, customStart, customEnd) {
  if (customStart && customEnd) {
    return { weekId: `CUSTOM-${customStart}`, start: customStart, end: customEnd };
  }
  const match = WEEKLY_DROPS.find((w) => w.week_id === weekId) || resolveCurrentDrop() || WEEKLY_DROPS[0];
  return { weekId: match.week_id, start: match.start_date, end: match.end_date };
}

module.exports = async function handler(req, res) {
  if (applyCors(req, res, "POST, OPTIONS")) return;
  if (req.method !== "POST") return methodNotAllowed(res, "POST, OPTIONS");

  const rl = allowRequest(clientKey(req), RATE_LIMIT, RATE_WINDOW_MS);
  if (!rl.allowed) return tooManyRequests(res, rl.retryAfterSec);

  if (!store.enabled()) {
    return res.status(200).json({
      graded: 0,
      source: "unconfigured",
      note: "Supabase is not configured (STATEDGE_SUPABASE_URL / STATEDGE_SUPABASE_SERVICE_ROLE_KEY) — this deployment cannot persist or grade drops. Run the self-hosted Python grader instead, or set the env vars (see README).",
    });
  }

  try {
    const body = typeof req.body === "string" ? JSON.parse(req.body || "{}") : req.body || {};
    const wantWeek = body.week_id || (resolveCurrentDrop() || WEEKLY_DROPS[0]).week_id;
    const win = normalizeDateWindow(body.start_date || null, body.end_date || null);
    if (!win.ok) return badRequest(res, win.error);
    const window = resolveWindow(wantWeek, win.start, win.end);
    const wid = window.weekId;

    let drop = await store.getLatestDrop(wid);
    if (!drop || !drop.predictions.length) {
      // Self-sufficient path: generate + mirror the drop on the fly (the engine
      // upserts to Supabase during generation), then grade it. Best-effort —
      // if generation is unavailable we fall through to the explanatory note.
      try {
        const { generateOrRefreshWeek } = require("../lib/quantEngine");
        await generateOrRefreshWeek(wid, true, win.start, win.end);
        drop = await store.getLatestDrop(wid);
      } catch (genErr) {
        console.warn("[api/grade] on-the-fly drop generation failed (non-fatal):", genErr && genErr.message ? genErr.message : genErr);
      }
    }
    if (!drop || !drop.predictions.length) {
      return res.status(200).json({
        week_id: wid,
        graded: 0,
        source: "supabase",
        note: "No predictions could be stored for this week yet — generation failed or produced no rows. Open the dashboard once (it generates the drop), then grade after games finish.",
      });
    }

    const finished = await grading.fetchFinishedMatches(window.start, window.end);
    const finishedById = new Map(finished.map((m) => [m.event_id, m]));

    const matched = drop.predictions.map((pred) => {
      let m = finishedById.get(pred.event_id);
      let matchSource = "espn";
      if (!m && String(pred.event_id || "").startsWith("supp-")) {
        m = grading.fuzzyMatch(pred, finished);
        matchSource = "espn_fuzzy";
      }
      return { pred, match: m || null, match_source: matchSource };
    });

    const matchedMatches = Array.from(
      new Map(matched.filter((x) => x.match).map((x) => [x.match.event_id, x.match])).values()
    );
    const statsList = await grading.pool(8, matchedMatches, (m) => grading.fetchMatchStats(m));
    const statsById = new Map(matchedMatches.map((m, i) => [m.event_id, statsList[i] || {}]));

    const nowIso = new Date().toISOString();
    const resultRows = [];
    const matchRowsById = new Map();

    for (const item of matched) {
      if (!item.match) continue;
      const m = item.match;
      const stats = statsById.get(m.event_id) || {};
      const g = grading.gradePrediction(item.pred, { ...m, stats });
      resultRows.push({
        event_id: item.pred.event_id,
        week_id: wid,
        pick_key: grading.pickKeyOf(item.pred),
        home_team: m.home_team,
        away_team: m.away_team,
        league_code: m.league_code,
        league_name: m.league_name,
        kickoff_utc: m.kickoff_utc,
        category_id: item.pred.category_id,
        market_type: item.pred.market_type,
        pick_selection: item.pred.pick_selection,
        predicted_prob: item.pred.win_likelihood_pct ?? null,
        home_score: m.home_score,
        away_score: m.away_score,
        total_goals: g.total_goals ?? null,
        total_corners: g.total_corners ?? null,
        total_cards: g.total_cards ?? null,
        focus_team_corners: g.focus_team_corners ?? null,
        hit: g.hit,
        void_reason: g.void_reason ?? null,
        graded_at: nowIso,
      });
      if (!matchRowsById.has(m.event_id)) {
        matchRowsById.set(m.event_id, {
          event_id: m.event_id,
          week_id: wid,
          match_date: String(m.kickoff_utc || "").slice(0, 10),
          league_code: m.league_code,
          league_name: m.league_name,
          home_team: m.home_team,
          away_team: m.away_team,
          home_score: m.home_score,
          away_score: m.away_score,
          status_desc: m.status_desc,
          total_corners: stats.total_corners ?? null,
          home_corners: stats.home_corners ?? null,
          away_corners: stats.away_corners ?? null,
          total_cards: stats.total_cards ?? null,
          total_yellows: stats.total_yellows ?? null,
          total_reds: stats.total_reds ?? null,
          match_source: item.match_source,
          graded_at: nowIso,
        });
      }
    }

    if (resultRows.length) {
      await store.mirrorGraded(resultRows, Array.from(matchRowsById.values()));
    }

    const decided = resultRows.filter((r) => r.hit !== null && r.hit !== undefined);
    const hits = decided.filter((r) => r.hit === 1).length;

    return res.status(200).json({
      week_id: wid,
      window: { start_date: window.start, end_date: window.end },
      snapshot_type: drop.snapshot_type,
      predictions_in_snapshot: drop.predictions.length,
      finished_fixtures_found: finished.length,
      graded: resultRows.length,
      hits,
      misses: decided.length - hits,
      voids: resultRows.length - decided.length,
      not_finished: matched.filter((x) => !x.match).map((x) => x.pred.pick_selection),
      accuracy: decided.length ? +(hits / decided.length).toFixed(3) : null,
      source: "supabase",
      note: "Verdicts are stored in Supabase and shown at /api/results. The committed calibration overlay (data/model_calibration.json) cannot be rewritten at run time on Vercel — regenerate and commit it (python local_python/grade_results.py) for engine-wide effect.",
    });
  } catch (err) {
    return serverError(res, "grade", err);
  }
};
