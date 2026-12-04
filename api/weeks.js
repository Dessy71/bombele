const {
  WEEKLY_DROPS,
  STAT_CATEGORIES,
  TEAM_PROFILES,
  LEAGUE_MACRO_PROFILES,
} = require("../lib/quantEngine");

module.exports = async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Cache-Control", "no-store");
  return res.status(200).json({
    weeks: WEEKLY_DROPS,
    categories: STAT_CATEGORIES,
    tracked_teams_count: TEAM_PROFILES.length,
    tracked_leagues_count: Object.keys(LEAGUE_MACRO_PROFILES).length,
    teams: TEAM_PROFILES.map((t) => ({
      name: t.canonical,
      flag: t.country_flag,
      league_code: t.league_code,
      league_name: t.league_name,
      categories: t.categories,
      season_hit_rate: t.season_hit_rate,
    })),
    macro_leagues: Object.values(LEAGUE_MACRO_PROFILES),
  });
};
