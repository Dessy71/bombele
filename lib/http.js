/**
 * Small shared helpers for the Vercel API handlers.
 */

function applyCors(req, res, allowMethods) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", allowMethods);
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  res.setHeader("Cache-Control", "no-store");
  if (req.method === "OPTIONS") {
    res.status(204).end();
    return true;
  }
  return false;
}

function methodNotAllowed(res, allow) {
  res.setHeader("Allow", allow);
  return res.status(405).json({ error: `Method not allowed. Use ${allow}.` });
}

function badRequest(res, error) {
  return res.status(400).json({ error });
}

function tooManyRequests(res, retryAfterSec) {
  res.setHeader("Retry-After", String(retryAfterSec));
  return res.status(429).json({
    error: `Too many requests — this endpoint triggers a live multi-league crawl. Retry in ~${retryAfterSec}s.`,
  });
}

// Never leak internals (stack traces, upstream error text) to clients.
function serverError(res, where, err) {
  console.error(`[api/${where}]`, err);
  return res.status(500).json({ error: "Unexpected server error. Please try again." });
}

module.exports = { applyCors, methodNotAllowed, badRequest, tooManyRequests, serverError };
