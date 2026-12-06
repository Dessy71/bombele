/**
 * Offline tests for the Supabase persistence layer and the Vercel grader core
 * (lib/supabaseStore.js + lib/grading.js + api/grade|results handlers).
 *
 * Nothing here touches the network: global.fetch is stubbed and the store's
 * enabled() gate is monkey-patched where a configured deployment is simulated.
 */
const test = require("node:test");
const assert = require("node:assert/strict");

// ------------------------------------------------------------ supabaseStore (offline)

const store = require("../lib/supabaseStore");

function setSupabaseEnv(on) {
  if (on) {
    process.env.STATEDGE_SUPABASE_URL = "https://test.supabase.co";
    process.env.STATEDGE_SUPABASE_SERVICE_ROLE_KEY = "test-service-role-key";
  } else {
    delete process.env.STATEDGE_SUPABASE_URL;
    delete process.env.STATEDGE_SUPABASE_SERVICE_ROLE_KEY;
  }
}

test("store reports disabled when env vars are absent", () => {
  setSupabaseEnv(false);
  assert.equal(store.enabled(), false);
});

test("mirror + list functions degrade gracefully when disabled", async () => {
  setSupabaseEnv(false);
  assert.deepEqual(await store.mirrorPredictions("W", "LIVE", [{ event_id: "x" }]), { mirrored: 0, skipped: true });
  assert.equal(await store.getLatestDrop("W"), null);
  assert.deepEqual(await store.mirrorGraded([{ event_id: "x", pick_key: "k" }], []), { mirrored: 0, skipped: true });
  assert.equal(await store.listResults("W"), null);
});

test("pickKeyOf composes category|market|selection", () => {
  assert.equal(
    store.pickKeyOf({ category_id: "GOALS_3PLUS", market_type: "GOALS", pick_selection: "Over 2.5" }),
    "GOALS_3PLUS|GOALS|Over 2.5"
  );
});

test("mirrorPredictions posts a merge-duplicates upsert with one row per prediction", async () => {
  const origFetch = global.fetch;
  const calls = [];
  global.fetch = async (url, opts) => {
    calls.push({ url: String(url), opts });
    return { ok: true, status: 201, text: async () => "" };
  };
  setSupabaseEnv(true);
  try {
    const res = await store.mirrorPredictions("W1", "OPENING_DROP", [
      { event_id: "espn-1", category_id: "GOALS_3PLUS", market_type: "GOALS", pick_selection: "Over 2.5", win_likelihood_pct: 70 },
      { event_id: "espn-2", category_id: "BTTS_YES", market_type: "BTTS", pick_selection: "BTTS Yes", win_likelihood_pct: 66 },
    ]);
    assert.deepEqual(res, { mirrored: 2 });
    assert.equal(calls.length, 1);
    assert.match(calls[0].url, /statedge_predictions\?on_conflict=week_id,snapshot_type,event_id,pick_key$/);
    assert.equal(calls[0].opts.method, "POST");
    assert.match(calls[0].opts.headers.Prefer, /merge-duplicates/);
    const body = JSON.parse(calls[0].opts.body);
    assert.equal(body.length, 2);
    assert.equal(body[0].snapshot_type, "OPENING_DROP");
    assert.equal(body[0].week_id, "W1");
    assert.equal(body[0].pick_key, "GOALS_3PLUS|GOALS|Over 2.5");
  } finally {
    setSupabaseEnv(false);
    global.fetch = origFetch;
  }
});

test("getLatestDrop prefers the OPENING_DROP snapshot and dedupes by event+pick", async () => {
  const origFetch = global.fetch;
  const opening = { snapshot_type: "OPENING_DROP", event_id: "e1", pick_key: "k1", payload: { event_id: "e1", pick_selection: "A" }, created_at: "2026-01-01T00:00:00Z" };
  const live = { ...opening, snapshot_type: "LIVE", created_at: "2026-01-02T00:00:00Z", payload: { event_id: "e1", pick_selection: "A", refreshed: true } };
  global.fetch = async () => ({ ok: true, text: async () => JSON.stringify([live, opening]) });
  setSupabaseEnv(true);
  try {
    const drop = await store.getLatestDrop("W1");
    assert.equal(drop.snapshot_type, "OPENING_DROP");
    assert.equal(drop.predictions.length, 1);
    assert.equal(drop.predictions[0].refreshed, undefined);
  } finally {
    setSupabaseEnv(false);
    global.fetch = origFetch;
  }
});

test("mirrorGraded upserts results and matches", async () => {
  const origFetch = global.fetch;
  const urls = [];
  global.fetch = async (url) => {
    urls.push(String(url));
    return { ok: true, text: async () => "" };
  };
  setSupabaseEnv(true);
  try {
    const out = await store.mirrorGraded(
      [{ event_id: "e1", pick_key: "k1", hit: 1 }],
      [{ event_id: "e1", home_team: "A", away_team: "B" }]
    );
    assert.deepEqual(out, { mirrored: 2 });
    assert.ok(urls[0].includes("statedge_graded_results?on_conflict=event_id,pick_key"));
    assert.ok(urls[1].includes("statedge_graded_matches?on_conflict=event_id"));
  } finally {
    setSupabaseEnv(false);
    global.fetch = origFetch;
  }
});

// ------------------------------------------------------------ grading core (pure)

const grading = require("../lib/grading");

test("dateStrings emits YYYYMMDD days, capped at 10", () => {
  assert.deepEqual(grading.dateStrings("2026-03-10", "2026-03-12"), ["20260310", "20260311", "20260312"]);
  const long = grading.dateStrings("2026-01-01", "2026-03-01");
  assert.equal(long.length, 10);
  assert.deepEqual(grading.dateStrings("bogus", "2026-03-12"), []);
});

test("parseSummaryStats normalises ESPN stat names and side order", () => {
  const payload = {
    boxscore: {
      teams: [
        { homeAway: "home", statistics: [
          { name: "cornerKicks", displayValue: "7" },
          { name: "yellowCards", displayValue: "2" },
          { name: "redCards", displayValue: "0" },
        ] },
        { homeAway: "away", statistics: [
          { name: "corner-kicks", displayValue: "3" },
          { name: "YELLOW_CARDS", displayValue: "1" },
          { name: "unknownStat", displayValue: "99" },
        ] },
      ],
    },
  };
  const s = grading.parseSummaryStats(payload);
  assert.equal(s.home.corners, 7);
  assert.equal(s.home.yellow, 2);
  assert.equal(s.away.corners, 3);
  assert.equal(s.away.yellow, 1);
  assert.equal(s.away.unknownStat, undefined);
});

test("gradePrediction: GOALS market hits on 3+ goals", () => {
  const match = { home_score: 2, away_score: 1, stats: {} };
  const g = grading.gradePrediction({ market_type: "GOALS", category_id: "GOALS_3PLUS", pick_selection: "Over 2.5" }, match);
  assert.equal(g.hit, 1);
  const low = grading.gradePrediction({ market_type: "GOALS", category_id: "GOALS_3PLUS", pick_selection: "Over 2.5" }, { home_score: 1, away_score: 1, stats: {} });
  assert.equal(low.hit, 0);
});

test("gradePrediction: BTTS market", () => {
  const g = grading.gradePrediction({ market_type: "BTTS", category_id: "BTTS_YES", pick_selection: "BTTS" }, { home_score: 1, away_score: 2, stats: {} });
  assert.equal(g.hit, 1);
  const miss = grading.gradePrediction({ market_type: "BTTS", category_id: "BTTS_YES", pick_selection: "BTTS" }, { home_score: 0, away_score: 2, stats: {} });
  assert.equal(miss.hit, 0);
});

test("gradePrediction: no final score ⇒ VOID with reason", () => {
  const g = grading.gradePrediction({ market_type: "GOALS", category_id: "GOALS_3PLUS", pick_selection: "Over 2.5" }, { home_score: null, away_score: null, stats: {} });
  assert.equal(g.hit, null);
  assert.equal(g.void_reason, "no_score_final");
});

test("gradePrediction: CARDS market needs the stat line, else VOID", () => {
  const withStats = grading.gradePrediction(
    { market_type: "CARDS", category_id: "CARDS_5PLUS", pick_selection: "Over 4.5 cards" },
    { home_score: 1, away_score: 1, stats: { total_cards: 6 } }
  );
  assert.equal(withStats.hit, 1);
  const noStats = grading.gradePrediction(
    { market_type: "CARDS", category_id: "CARDS_5PLUS", pick_selection: "Over 4.5 cards" },
    { home_score: 1, away_score: 1, stats: { total_cards: null } }
  );
  assert.equal(noStats.hit, null);
  assert.equal(noStats.void_reason, "stats_unavailable");
});

test("gradePrediction: CORNERS team market resolves focus side", () => {
  const pred = { market_type: "CORNERS", category_id: "INDIVIDUAL_CORNERS_5PLUS", pick_selection: "Liverpool team corners 5+", pick_short: "Liverpool 5+ corners" };
  const match = { home_team: "Liverpool", away_team: "Arsenal", home_score: 2, away_score: 0, stats: { home_corners: 8, away_corners: 2, total_corners: 10 } };
  const g = grading.gradePrediction(pred, match);
  assert.equal(g.hit, 1);
  assert.equal(g.focus_side, "home");
  const voidCase = grading.gradePrediction(pred, { ...match, stats: { home_corners: null, away_corners: 2, total_corners: null } });
  assert.equal(voidCase.hit, null);
  assert.equal(voidCase.void_reason, "stats_unavailable");
});

test("gradePrediction: STREAK_WIN needs resolvable focus side", () => {
  const pred = { market_type: "STREAK_WIN", category_id: "STREAK_WIN", pick_selection: "Manchester City to win", pick_short: "Man City win" };
  const match = { home_team: "Manchester City", away_team: "Brighton", home_score: 3, away_score: 1, stats: {} };
  const g = grading.gradePrediction(pred, match);
  assert.equal(g.hit, 1);
  const lose = grading.gradePrediction(pred, { ...match, home_score: 1, away_score: 2 });
  assert.equal(lose.hit, 0);
});

test("gradePrediction: FADE hit when the avoided big team fails to win", () => {
  const pred = { market_type: "FADE", category_id: "BIG_TEAMS_AVOID", pick_selection: "Manchester City win — fade the favourite", pick_short: "Fade Man City" };
  const bigLoss = { home_team: "Manchester City", away_team: "Arsenal", home_score: 1, away_score: 1, stats: {} };
  assert.equal(grading.gradePrediction(pred, bigLoss).hit, 1);
  const bigWin = { ...bigLoss, home_score: 2, away_score: 0 };
  assert.equal(grading.gradePrediction(pred, bigWin).hit, 0);
});

test("fuzzyMatch pairs supplemental fixtures by date + token overlap", () => {
  const pred = { home_team: "Borussia Dortmund", away_team: "VfB Stuttgart", kickoff_utc: "2026-03-10T19:30:00Z" };
  const finished = [
    { event_id: "espn-77", home_team: "Borussia Dortmund", away_team: "VfB Stuttgart", kickoff_utc: "2026-03-10T19:30:00Z" },
    { event_id: "espn-88", home_team: "Real Madrid", away_team: "Getafe", kickoff_utc: "2026-03-10T20:00:00Z" },
  ];
  const hit = grading.fuzzyMatch(pred, finished);
  assert.equal(hit && hit.event_id, "espn-77");
  const miss = grading.fuzzyMatch(
    { home_team: "AC Milan", away_team: "Como 1907", kickoff_utc: "2026-03-11T18:00:00Z" },
    finished
  );
  assert.equal(miss, null);
});

// ------------------------------------------------------------ API handlers (offline, monkey-patched)

function mockReq({ method = "GET", query = {}, body = null, ip = "10.9.0.1" } = {}) {
  return {
    method,
    query,
    body,
    headers: { "x-forwarded-for": ip },
    socket: { remoteAddress: ip },
  };
}

function mockRes() {
  return {
    statusCode: 200,
    headers: {},
    body: undefined,
    setHeader(k, v) { this.headers[k] = v; return this; },
    status(code) { this.statusCode = code; return this; },
    json(payload) { this.body = payload; return this; },
    end() { return this; },
  };
}

test("POST /api/grade is a graceful no-op when Supabase is unconfigured", async () => {
  const handler = require("../api/grade");
  setSupabaseEnv(false);
  const res = mockRes();
  await handler(mockReq({ method: "POST", body: { week_id: "2026-W49" }, ip: "10.9.1.1" }), res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.source, "unconfigured");
  assert.equal(res.body.graded, 0);
});

test("POST /api/grade grades a stored OPENING_DROP with stubbed ESPN", async () => {
  const handler = require("../api/grade");
  const origGetDrop = store.getLatestDrop;
  const origMirror = store.mirrorGraded;
  const origFetchFinished = grading.fetchFinishedMatches;
  const origPool = grading.pool;
  const origFetchMatchStats = grading.fetchMatchStats;
  const mirrored = [];

  setSupabaseEnv(true);
  store.getLatestDrop = async () => ({
    snapshot_type: "OPENING_DROP",
    predictions: [
      { event_id: "espn-123", category_id: "GOALS_3PLUS", market_type: "GOALS", pick_selection: "Over 2.5 goals", pick_short: "O2.5", kickoff_utc: "2026-03-10T19:30:00Z", home_team: "Liverpool", away_team: "Arsenal", win_likelihood_pct: 71.5 },
    ],
  });
  store.mirrorGraded = async (results, matches) => {
    mirrored.push({ results, matches });
    return { mirrored: results.length + matches.length };
  };
  grading.fetchFinishedMatches = async () => [
    { event_id: "espn-123", espn_num_id: "123", kickoff_utc: "2026-03-10T19:30:00Z", league_code: "eng.1", league_name: "England — Premier League", home_team: "Liverpool", away_team: "Arsenal", home_score: 2, away_score: 1, status_state: "post", status_desc: "Final", match_source: "espn" },
  ];
  grading.pool = async (_limit, items, worker) => Promise.all(items.map((m) => worker(m)));
  try {
    // fetchMatchStats is reached through the stubbed pool worker; give it a canned response.
    grading.fetchMatchStats = async () => ({ total_corners: 11, total_cards: 4 });
    const res = mockRes();
    await handler(mockReq({ method: "POST", body: { week_id: "2026-W49" }, ip: "10.9.1.2" }), res);
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.graded, 1);
    assert.equal(res.body.hits, 1);
    assert.equal(res.body.accuracy, 1);
    assert.equal(mirrored.length, 1);
    assert.equal(mirrored[0].results[0].hit, 1);
    assert.equal(mirrored[0].results[0].total_goals, 3);
    assert.equal(mirrored[0].matches.length, 1);
  } finally {
    setSupabaseEnv(false);
    store.getLatestDrop = origGetDrop;
    store.mirrorGraded = origMirror;
    grading.fetchFinishedMatches = origFetchFinished;
    grading.pool = origPool;
    grading.fetchMatchStats = origFetchMatchStats;
  }
});

test("POST /api/grade self-heals when no drop is mirrored: generates, mirrors, grades", async () => {
  const handler = require("../api/grade");
  const quantEngine = require("../lib/quantEngine");
  const origGetDrop = store.getLatestDrop;
  const origMirror = store.mirrorGraded;
  const origGen = quantEngine.generateOrRefreshWeek;
  const origFetchFinished = grading.fetchFinishedMatches;
  const origPool = grading.pool;
  const origFetchMatchStats = grading.fetchMatchStats;
  const pred = { event_id: "espn-123", category_id: "GOALS_3PLUS", market_type: "GOALS", pick_selection: "Over 2.5 goals", pick_short: "O2.5", kickoff_utc: "2026-03-10T19:30:00Z", home_team: "Liverpool", away_team: "Arsenal", win_likelihood_pct: 71.5 };
  let getDropCalls = 0;
  let genCalls = 0;
  const mirrored = [];

  setSupabaseEnv(true);
  store.getLatestDrop = async () => {
    getDropCalls += 1;
    return getDropCalls === 1
      ? null // nothing mirrored yet
      : { snapshot_type: "OPENING_DROP", predictions: [pred] }; // after self-generation + mirror
  };
  store.mirrorGraded = async (results, matches) => {
    mirrored.push({ results, matches });
    return { mirrored: results.length + matches.length };
  };
  quantEngine.generateOrRefreshWeek = async () => {
    genCalls += 1;
    return { predictions: [pred] };
  };
  grading.fetchFinishedMatches = async () => [
    { event_id: "espn-123", espn_num_id: "123", kickoff_utc: "2026-03-10T19:30:00Z", league_code: "eng.1", league_name: "England — Premier League", home_team: "Liverpool", away_team: "Arsenal", home_score: 2, away_score: 1, status_state: "post", status_desc: "Final", match_source: "espn" },
  ];
  grading.pool = async (_limit, items, worker) => Promise.all(items.map((m) => worker(m)));
  grading.fetchMatchStats = async () => ({});
  try {
    const res = mockRes();
    await handler(mockReq({ method: "POST", body: { week_id: "2026-W49" }, ip: "10.9.1.5" }), res);
    assert.equal(res.statusCode, 200);
    assert.equal(genCalls, 1, "grader must generate the drop when none is mirrored");
    assert.equal(res.body.graded, 1);
    assert.equal(res.body.hits, 1);
    assert.equal(mirrored.length, 1);
  } finally {
    setSupabaseEnv(false);
    store.getLatestDrop = origGetDrop;
    store.mirrorGraded = origMirror;
    quantEngine.generateOrRefreshWeek = origGen;
    grading.fetchFinishedMatches = origFetchFinished;
    grading.pool = origPool;
    grading.fetchMatchStats = origFetchMatchStats;
  }
});

test("POST /api/grade stays a graceful no-op when generation fails", async () => {
  const handler = require("../api/grade");
  const quantEngine = require("../lib/quantEngine");
  const origGetDrop = store.getLatestDrop;
  const origGen = quantEngine.generateOrRefreshWeek;

  setSupabaseEnv(true);
  store.getLatestDrop = async () => null;
  quantEngine.generateOrRefreshWeek = async () => {
    throw new Error("ESPN unreachable");
  };
  try {
    const res = mockRes();
    await handler(mockReq({ method: "POST", body: { week_id: "2026-W49" }, ip: "10.9.1.6" }), res);
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.graded, 0);
    assert.equal(res.body.source, "supabase");
    assert.ok(res.body.note);
  } finally {
    setSupabaseEnv(false);
    store.getLatestDrop = origGetDrop;
    quantEngine.generateOrRefreshWeek = origGen;
  }
});

test("GET /api/results returns an empty-but-shaped payload when unconfigured", async () => {
  const handler = require("../api/results");
  setSupabaseEnv(false);
  const res = mockRes();
  await handler(mockReq({ ip: "10.9.1.3" }), res);
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body.rows, []);
  assert.ok(res.body.summary);
  assert.ok(res.body.calibration);
  assert.equal(res.body.source, "calibration-file");
});

test("GET /api/results serves Supabase rows and a category summary when configured", async () => {
  const handler = require("../api/results");
  const origList = store.listResults;
  setSupabaseEnv(true);
  store.listResults = async () => [
    { event_id: "e1", pick_key: "k", week_id: "W", category_id: "GOALS_3PLUS", market_type: "GOALS", pick_selection: "Over 2.5", home_team: "A", away_team: "B", home_score: 2, away_score: 1, hit: 1, predicted_prob: 70, kickoff_utc: "2026-03-10T19:30:00Z" },
    { event_id: "e2", pick_key: "k", week_id: "W", category_id: "GOALS_3PLUS", market_type: "GOALS", pick_selection: "Over 2.5", home_team: "C", away_team: "D", home_score: 0, away_score: 1, hit: 0, predicted_prob: 68, kickoff_utc: "2026-03-10T20:30:00Z" },
  ];
  try {
    const res = mockRes();
    await handler(mockReq({ ip: "10.9.1.4" }), res);
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.rows.length, 2);
    assert.equal(res.body.summary.n, 2);
    assert.equal(res.body.summary.hits, 1);
    assert.equal(res.body.summary.hit_rate, 0.5);
    assert.equal(res.body.summary.by_category.GOALS_3PLUS.n, 2);
    assert.equal(res.body.source, "supabase");
  } finally {
    setSupabaseEnv(false);
    store.listResults = origList;
  }
});
