/**
 * Cron job — cold start, idempotency, failure safety, auth, Supabase degradation.
 */
const test = require("node:test");
const assert = require("node:assert/strict");

const job = require("../lib/ratingsJob");
const KB = require("../data/knowledge_base.json");

const NOW = Date.UTC(2026, 11, 13, 23, 15, 0); // 2026-12-13T23:15Z — matches cron schedule

function cannedESPN({ scored = true } = {}) {
  return async (url) => {
    const m = /scoreboard\?dates=(\d{8})/.exec(url);
    const day = m ? m[1] : "20261213";
    const body = {
      leagues: [{ name: "Test League" }],
      events: scored
        ? [
            {
              id: `evt-${day}-1`,
              date: `${day.slice(0, 4)}-${day.slice(4, 6)}-${day.slice(6, 8)}T15:00:00Z`,
              status: { type: { state: "post", description: "Full Time" } },
              competitions: [
                {
                  competitors: [
                    { homeAway: "home", team: { displayName: "Alpha SC", logo: "" }, score: "2" },
                    { homeAway: "away", team: { displayName: "Beta SC", logo: "" }, score: "1" },
                  ],
                },
              ],
            },
          ]
        : [],
    };
    return {
      ok: true,
      status: 200,
      json: async () => body,
      text: async () => JSON.stringify(body),
    };
  };
}

function memoryStore() {
  const state = { payload: null, writes: 0 };
  return {
    state,
    readRaw: async () => (state.payload ? structuredClone(state.payload) : null),
    write: async (payload) => {
      state.payload = structuredClone(payload);
      state.writes += 1;
    },
  };
}

test("cold start: populates pool, computes strengths, does not claim backfill complete", async () => {
  const store = memoryStore();
  const summary = await job.runRefreshStrength({ fetchImpl: cannedESPN({ scored: true }), store, now: () => NOW });
  assert.equal(summary.ok, true);
  assert.equal(summary.wrote, true);
  assert.ok(summary.added > 0, "should add matches");
  assert.ok(store.state.payload.strength.teams[require("../lib/ratingsEngine").normalizeName("Alpha SC")]);
  assert.equal(summary.backfill_complete, false);
  assert.ok(store.state.payload.strength.league_averages);
});

test("idempotent once backfill completes: refetch afterwards inserts nothing new", async () => {
  const store = memoryStore();
  // cold start: drain the backfill over consecutive runs (like daily cron) until complete
  let backfilled = false;
  for (let i = 0; i < 6 && !backfilled; i++) {
    const summary = await job.runRefreshStrength({ fetchImpl: cannedESPN({ scored: true }), store, now: () => NOW });
    assert.equal(summary.ok, true);
    backfilled = summary.backfill_complete;
  }
  assert.equal(backfilled, true, "backfill should complete within a few runs");
  const poolAfterBackfill = store.state.payload.matches.length;
  const steady = await job.runRefreshStrength({ fetchImpl: cannedESPN({ scored: true }), store, now: () => NOW });
  assert.equal(steady.ok, true);
  assert.equal(steady.added, 0, "no NEW matches once backfill is complete");
  assert.equal(store.state.payload.matches.length, poolAfterBackfill);
  assert.equal(steady.fetched > 0, true, "rolling days are refetched to catch corrections");
});

test("score corrections replace stale pool rows (newest wins per event_id)", async () => {
  const store = memoryStore();
  await job.runRefreshStrength({ fetchImpl: cannedESPN({ scored: true }), store, now: () => NOW });
  const correcting = async (url) => {
    const resp = await cannedESPN({ scored: true })(url);
    const data = await resp.json();
    for (const ev of data.events) ev.competitions[0].competitors[0].score = "5"; // corrected 2 → 5
    return { ok: true, status: 200, json: async () => data, text: async () => JSON.stringify(data) };
  };
  const second = await job.runRefreshStrength({ fetchImpl: correcting, store, now: () => NOW });
  assert.equal(second.ok, true);
  const rollingStart = new Date(Date.UTC(2026, 11, 11)).toISOString(); // last 3 days = maintenance window
  const rolling = store.state.payload.matches.filter((m) => m.kickoff_utc >= rollingStart);
  assert.ok(rolling.length > 0, "maintenance window should hold recent matches");
  assert.ok(rolling.every((m) => m.home_score === 5), "refetched maintenance-day rows should carry the corrected score");
});

test("total ESPN failure: blob stands untouched, ok=false, not marked written", async () => {
  const store = memoryStore();
  await job.runRefreshStrength({ fetchImpl: cannedESPN({ scored: true }), store, now: () => NOW });
  const before = structuredClone(store.state.payload);
  const broken = async () => {
    throw new Error("espn unreachable");
  };
  const failing = await job.runRefreshStrength({ fetchImpl: broken, store, now: () => NOW });
  assert.equal(failing.ok, false);
  assert.equal(failing.wrote, false);
  assert.ok(failing.errors.length > 0);
  assert.deepEqual(store.state.payload, before, "previously good blob must remain untouched");
});

test("cron route auth: 503 without CRON_SECRET, 401 wrong secret, 503 with secret but Supabase unconfigured", async () => {
  const path = require("../api/cron/refresh-strength");
  const mkRes = () => {
    const res = {
      _status: 200,
      _json: null,
      setHeader() {},
      status(code) {
        this._status = code;
        return this;
      },
      json(obj) {
        this._json = obj;
        return this;
      },
    };
    return res;
  };
  const env = { ...process.env };
  const restore = () => {
    for (const k of ["CRON_SECRET", "STATEDGE_SUPABASE_URL", "STATEDGE_SUPABASE_SERVICE_ROLE_KEY"]) {
      if (env[k] === undefined) delete process.env[k];
      else process.env[k] = env[k];
    }
  };
  try {
    delete process.env.CRON_SECRET;
    delete process.env.STATEDGE_SUPABASE_URL;
    delete process.env.STATEDGE_SUPABASE_SERVICE_ROLE_KEY;
    let res = mkRes();
    await path({ method: "GET", headers: {} }, res);
    assert.equal(res._status, 503);

    process.env.CRON_SECRET = "test-secret";
    res = mkRes();
    await path({ method: "GET", headers: { authorization: "Bearer wrong" } }, res);
    assert.equal(res._status, 401);

    res = mkRes();
    await path({ method: "GET", headers: { authorization: "Bearer test-secret" } }, res);
    assert.equal(res._status, 503, "right secret but Supabase unconfigured ⇒ 503, never fake success");
  } finally {
    restore();
  }
});

test("job covers exactly the tracked leagues — no league is silently skipped", async () => {
  const store = memoryStore();
  const seenLeagues = new Set();
  const spy = async (url) => {
    const m = /sports\/soccer\/([a-z0-9.]+)\/scoreboard/.exec(url);
    if (m) seenLeagues.add(m[1]);
    return cannedESPN({ scored: false })(url);
  };
  // Narrow the backfill to just today by simulating a late-season single rolling pass:
  // force-complete backfill flag so only rolling days are fetched.
  store.state.payload = {
    version: 1,
    window: 30,
    matches: [],
    strength: null,
    meta: { backfill_complete: true, fetched_days: [], failed_days: [], runs: 0, last_run: null },
  };
  const summary = await job.runRefreshStrength({ fetchImpl: spy, store, now: () => NOW });
  assert.equal(summary.ok, true);
  for (const lg of KB.espn_league_codes) assert.ok(seenLeagues.has(lg), `league ${lg} not fetched`);
});
