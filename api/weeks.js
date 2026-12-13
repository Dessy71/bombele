const {
  WEEKLY_DROPS,
  STAT_CATEGORIES,
  TEAM_PROFILES,
  LEAGUE_MACRO_PROFILES,
  KB_META,
  resolveCurrentDrop,
  dropStatusFor,
} = require("../lib/quantEngine");
const { applyCors, methodNotAllowed, serverError } = require("../lib/http");

module.exports = async function handler(req, res) {
  if (applyCors(req, res, "GET, OPTIONS")) return;
  if (req.method !== "GET") return methodNotAllowed(res, "GET, OPTIONS");

  try {
    const currentDrop = resolveCurrentDrop();
    return res.status(200).json({
      // Week statuses are COMPUTED from today's date, not read from the curated
      // `status` flag in knowledge_base.json (that flag is static and goes stale).
      weeks: WEEKLY_DROPS.map((w) => ({ ...w, status: dropStatusFor(w) })),
      current_week_id: currentDrop ? currentDrop.week_id : null,
      categories: STAT_CATEGORIES,
      tracked_teams_count: TEAM_PROFILES.length,
      tracked_leagues_count: Object.keys(LEAGUE_MACRO_PROFILES).length,
      data_as_of: KB_META.as_of,
      teams: TEAM_PROFILES.map((t) => ({
        name: t.canonical,
        flag: t.country_flag,
        league_code: t.league_code,
        league_name: t.league_name,
        categories: t.categories,
        season_hit_rate: t.season_hit_rate,
        sample_games: t.sample_games,
      })),
      macro_leagues: Object.values(LEAGUE_MACRO_PROFILES),
    });
  } catch (err) {
    return serverError(res, "weeks", err);
  }
};
