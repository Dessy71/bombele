/**
 * API handler tests using minimal req/res mocks (no network needed except the
 * custom-predict success path, where upstream news fetches fail gracefully).
 *
 * Rate-limiter state is per-process, so every test uses a distinct client IP.
 */
const test = require("node:test");
const assert = require("node:assert/strict");

function mockReq({ method = "GET", query = {}, body = null, ip = "10.0.0.1", headers = {} } = {}) {
  return {
    method,
    query,
    body,
    headers: { "x-forwarded-for": ip, ...headers },
    socket: { remoteAddress: ip },
  };
}

function mockRes() {
  return {
    statusCode: 200,
    headers: {},
    body: undefined,
    ended: false,
    setHeader(k, v) { this.headers[k] = v; return this; },
    status(code) { this.statusCode = code; return this; },
    json(payload) { this.body = payload; return this; },
    end() { this.ended = true; return this; },
  };
}

const weeks = require("../api/weeks");
const methodology = require("../api/methodology");
const predictions = require("../api/predictions");
const refresh = require("../api/refresh");
const customPredict = require("../api/custom-predict");

// ---------------------------------------------------------------- weeks / methodology (pure)

test("GET /api/weeks returns metadata with provenance", async () => {
  const res = mockRes();
  await weeks(mockReq({ ip: "10.0.1.1" }), res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.weeks.length, 12);
  assert.equal(res.body.tracked_teams_count, 24);
  assert.ok(res.body.data_as_of);
  assert.ok(res.body.teams.every((t) => typeof t.sample_games === "number"));
});

test("GET /api/weeks rejects POST", async () => {
  const res = mockRes();
  await weeks(mockReq({ method: "POST", ip: "10.0.1.2" }), res);
  assert.equal(res.statusCode, 405);
  assert.equal(res.headers.Allow, "GET, OPTIONS");
});

test("GET /api/methodology discloses estimated-odds model", async () => {
  const res = mockRes();
  await methodology(mockReq({ ip: "10.0.1.3" }), res);
  assert.equal(res.statusCode, 200);
  assert.ok(res.body.odds_disclaimer.includes("model-derived"));
  assert.ok(res.body.components.some((c) => /MODEL-ESTIMATED/.test(c.name)));
});

test("OPTIONS preflight is handled with 204", async () => {
  const res = mockRes();
  await weeks(mockReq({ method: "OPTIONS", ip: "10.0.1.4" }), res);
  assert.equal(res.statusCode, 204);
  assert.equal(res.headers["Access-Control-Allow-Origin"], "*");
});

// ---------------------------------------------------------------- input validation

test("GET /api/predictions rejects malformed date windows with 400", async () => {
  const cases = [
    { start_date: "2027-02-30", end_date: "2027-03-05" },
    { start_date: "2027-01-10", end_date: "2027-01-01" },
    { start_date: "2027-01-01" }, // partial
  ];
  let ip = 20;
  for (const query of cases) {
    const res = mockRes();
    await predictions(mockReq({ query, ip: `10.0.2.${ip++}` }), res);
    assert.equal(res.statusCode, 400, JSON.stringify(query));
    assert.ok(res.body.error);
  }
});

test("GET /api/predictions rejects non-GET methods", async () => {
  const res = mockRes();
  await predictions(mockReq({ method: "DELETE", ip: "10.0.2.99" }), res);
  assert.equal(res.statusCode, 405);
});

test("POST /api/refresh rejects GET with 405", async () => {
  const res = mockRes();
  await refresh(mockReq({ method: "GET", ip: "10.0.3.1" }), res);
  assert.equal(res.statusCode, 405);
  assert.equal(res.headers.Allow, "POST, OPTIONS");
});

test("POST /api/refresh rejects bad date windows with 400", async () => {
  const res = mockRes();
  await refresh(
    mockReq({ method: "POST", body: { start_date: "nope", end_date: "2027-01-05" }, ip: "10.0.3.2" }),
    res
  );
  assert.equal(res.statusCode, 400);
});

test("POST /api/refresh with unparseable JSON body returns a generic 500", async () => {
  const res = mockRes();
  await refresh(mockReq({ method: "POST", body: "{not json", ip: "10.0.3.3" }), res);
  assert.equal(res.statusCode, 500);
  assert.equal(res.body.error, "Unexpected server error. Please try again.");
  assert.ok(!JSON.stringify(res.body).includes("SyntaxError"), "must not leak internals");
});

test("POST /api/custom-predict validates required fields", async () => {
  const bad = [
    { body: {}, ip: "10.0.4.1" },
    { body: { home_team: "Celtic" }, ip: "10.0.4.2" },
    { body: { home_team: "Celtic", away_team: "Rangers", custom_odds: "abc" }, ip: "10.0.4.3" },
    { body: { home_team: "Celtic", away_team: "Rangers", custom_odds: 0.5 }, ip: "10.0.4.4" },
    { body: { home_team: "Celtic", away_team: "Rangers", league_code: "not a league" }, ip: "10.0.4.5" },
  ];
  for (const { body, ip } of bad) {
    const res = mockRes();
    await customPredict(mockReq({ method: "POST", body, ip }), res);
    assert.equal(res.statusCode, 400, JSON.stringify(body));
    assert.ok(res.body.error);
  }
});

// ---------------------------------------------------------------- rate limiting

test("POST /api/refresh rate-limits after 6 requests per minute", async () => {
  const ip = "10.0.5.7";
  let last;
  for (let i = 0; i < 7; i++) {
    last = mockRes();
    // invalid dates short-circuit before the crawl, so this exercises only the limiter
    await refresh(mockReq({ method: "POST", body: { start_date: "bad" }, ip }), last);
  }
  assert.equal(last.statusCode, 429);
  assert.ok(last.headers["Retry-After"]);
  assert.ok(last.body.error.includes("Too many"));
});

test("POST /api/custom-predict rate-limits heavy callers", async () => {
  const ip = "10.0.6.9";
  let last;
  for (let i = 0; i < 21; i++) {
    last = mockRes();
    await customPredict(mockReq({ method: "POST", body: {}, ip }), last); // 400s still count
  }
  assert.equal(last.statusCode, 429);
});

// ---------------------------------------------------------------- happy path (custom-predict)

test("POST /api/custom-predict evaluates a valid match end-to-end", async () => {
  const res = mockRes();
  await customPredict(
    mockReq({
      method: "POST",
      body: { home_team: "Celtic", away_team: "Rangers", league_code: "sco.1", custom_odds: "1.65" },
      ip: "10.0.7.1",
    }),
    res
  );
  assert.equal(res.statusCode, 200);
  const p = res.body.prediction;
  assert.ok(p.event_id.startsWith("custom-"));
  assert.equal(p.category_id, "INDIVIDUAL_CORNERS_5PLUS");
  assert.ok(p.win_likelihood_pct >= 56 && p.win_likelihood_pct <= 93.5);
  assert.equal(p.odds.best_odds, 1.65); // user's price overrides the estimate
  assert.equal(p.odds.best_bookmaker, "Your Bookie");
  assert.equal(p.odds.source, "model_estimate");
  assert.equal(p.rank, 1);
});
