const { KB_META } = require("../lib/quantEngine");
const { applyCors, methodNotAllowed, serverError } = require("../lib/http");

module.exports = async function handler(req, res) {
  if (applyCors(req, res, "GET, OPTIONS")) return;
  if (req.method !== "GET") return methodNotAllowed(res, "GET, OPTIONS");

  try {
    return res.status(200).json({
      model_name: KB_META.model_name,
      season: KB_META.season,
      data_as_of: KB_META.as_of,
      odds_disclaimer: KB_META.disclaimer,
      components: [
        {
          name: "Empirical 70%+ Stat Prior (52% Log-Odds Weight)",
          detail:
            "Beta-Binomial prior anchored to the 7 researched team & league categories in data/knowledge_base.json, with per-team sample sizes recorded alongside each hit rate.",
        },
        {
          name: "Poisson & Negative Binomial Match Simulation (48% Weight)",
          detail:
            "Overdispersed Negative Binomial corner & booking models + bivariate-Poisson goal/BTTS estimates, adjusted with live market totals where available.",
        },
        {
          name: "Multi-Edge Confluence Boost (+0.22 Logit)",
          detail:
            "Detects matches hitting 2+ of the 7 stat edges simultaneously (e.g. Celtic 5+ Corners + Scottish Premiership High Corners).",
        },
        {
          name: "Live News Sentiment & Market Steam",
          detail:
            "Scores Google News RSS headlines per market and compares opening vs current odds from a single market feed to flag injury leaks, rotation and sharp moves.",
        },
        {
          name: "Bookmaker Prices (LIVE WHEN CONFIGURED, ELSE MODEL-ESTIMATED)",
          detail:
            "With ODDS_API_KEY set on the server, straight-win (h2h) and Over 2.5 Goals prices are live quotes fetched from The Odds API (Pinnacle, 1xBet, Betway, William Hill and other EU/UK books; 10-book feed counted as ~1 region per market; ~2 requests per in-season league per refresh, cached 6h). Markets the feed does not cover (BTTS, corners, cards, double-chance fades) and any deployment without the key fall back to model-derived estimates anchored to a single market feed. EV and stakes are computed against whichever best price is shown. Always verify real prices before staking.",
        },
        {
          name: "Self-Grading & Calibration Feedback Loop",
          detail:
            "After matches finish, the self-hosted grader pulls the score line and final stats (corners/cards) from ESPN, grades every stored prediction (HIT / MISS / VOID), and shrink-blends observations into data/model_calibration.json, which both engines load at startup (n0=8 category/league, n0=6 team, min n=3/4). Per-pick verdicts are served by the Python server's /api/results; Vercel serves the shared calibration summary at /api/calibration.",
        },
      ],
    });
  } catch (err) {
    return serverError(res, "methodology", err);
  }
};
