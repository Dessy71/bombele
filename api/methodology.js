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
          name: "Bookmaker Prices (MODEL-ESTIMATED)",
          detail:
            "The four 'bookmaker' prices shown in the UI are model-derived estimates anchored to that single feed — not live quotes from SportyBet, 1xBet, Betway or Bet365. Always verify real prices before staking.",
        },
      ],
    });
  } catch (err) {
    return serverError(res, "methodology", err);
  }
};
