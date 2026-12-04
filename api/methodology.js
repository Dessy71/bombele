module.exports = async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Cache-Control", "no-store");
  return res.status(200).json({
    model_name: "StatEdge 70+ Bayesian-Poisson Ensemble v2.6",
    season: "2026/27",
  });
};
