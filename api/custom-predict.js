const { evaluateCustomMatch } = require("../lib/quantEngine");

module.exports = async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  res.setHeader("Cache-Control", "no-store");
  if (req.method === "OPTIONS") return res.status(204).end();

  try {
    const body = typeof req.body === "string" ? JSON.parse(req.body || "{}") : req.body || {};
    const prediction = await evaluateCustomMatch(body);
    return res.status(200).json({ prediction });
  } catch (err) {
    return res.status(500).json({ error: String(err.message || err) });
  }
};
