/**
 * Vercel Cron endpoint — rolling-strength refresh.
 *
 * Fetches finished results from ESPN, rebuilds the rolling Elo/attack/defence pool,
 * and atomically rewrites the single statedge_ratings blob the pricing path reads.
 *
 * Auth: Vercel Cron calls with `Authorization: Bearer ${CRON_SECRET}` — the secret
 * must be set in the project env. When it is not set the endpoint is DISABLED
 * (503) — never silently open, never silently public. Manual invocation is allowed
 * with the same header for ops/debugging (GET or POST).
 */
const { serverError } = require("../../lib/http");
const { runRefreshStrength } = require("../../lib/ratingsJob");
const { enabled, readRatingsStateRaw, writeRatingsBlob } = require("../../lib/ratingsStore");

module.exports = async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "GET" && req.method !== "POST") {
    res.setHeader("Allow", "GET, POST");
    return res.status(405).json({ error: "Method not allowed. Use GET or POST (Vercel Cron issues GET)." });
  }

  const secret = process.env.CRON_SECRET;
  if (!secret) {
    return res.status(503).json({
      error: "cron disabled — set the CRON_SECRET environment variable in the Vercel project, then redeploy. Until then the pricing path uses the committed curated snapshot and says so.",
    });
  }
  if ((req.headers.authorization || "") !== `Bearer ${secret}`) {
    return res.status(401).json({ error: "unauthorised — Vercel Cron sends Authorization: Bearer CRON_SECRET" });
  }
  if (!enabled()) {
    return res.status(503).json({
      error: "Supabase is not configured (STATEDGE_SUPABASE_URL / STATEDGE_SUPABASE_SERVICE_ROLE_KEY) — the rolling pool has nowhere to persist.",
    });
  }

  try {
    const summary = await runRefreshStrength({
      store: {
        readRaw: readRatingsStateRaw,
        write: writeRatingsBlob,
      },
      log: (msg) => console.log(msg),
    });
    // All-upstream-failure ⇒ 502 so the platform surfaces the cron as failed.
    return res.status(summary.ok === false ? 502 : 200).json(summary);
  } catch (err) {
    return serverError(res, "cron/refresh-strength", err);
  }
};
