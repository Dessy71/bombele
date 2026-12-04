const { WEEKLY_DROPS, generateOrRefreshWeek } = require("../lib/quantEngine");

module.exports = async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  res.setHeader("Cache-Control", "no-store");
  if (req.method === "OPTIONS") return res.status(204).end();

  try {
    const body = typeof req.body === "string" ? JSON.parse(req.body || "{}") : req.body || {};
    const weekId = body.week_id || WEEKLY_DROPS[0].week_id;
    const data = await generateOrRefreshWeek(
      weekId,
      true,
      body.start_date || null,
      body.end_date || null
    );
    return res.status(200).json(data);
  } catch (err) {
    return res.status(500).json({ error: String(err.message || err) });
  }
};
