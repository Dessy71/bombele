/**
 * Offline tests for the live odds adapter (lib/oddsFeed.js).
 *
 * NO network access happens here — fixtures are canned and the adapter's
 * fetch path is exercised only in its disabled (no ODDS_API_KEY) mode.
 */
const test = require("node:test");
const assert = require("node:assert/strict");

const { fetchRealOddsForFixtures, _internals: O } = require("../lib/oddsFeed");
const { _internals: Q } = require("../lib/quantEngine");

const CANNED_EVENT = {
  id: "odds-api-evt-1",
  sport_key: "soccer_epl",
  commence_time: "2026-12-12T17:30:00Z",
  home_team: "Arsenal",
  away_team: "Chelsea",
  bookmakers: [
    {
      key: "onexbet",
      title: "1xBet",
      markets: [
        {
          key: "h2h",
          outcomes: [
            { name: "Arsenal", price: 2.0 },
            { name: "Draw", price: 3.55 },
            { name: "Chelsea", price: 3.9 },
          ],
        },
      ],
    },
    {
      key: "pinnacle",
      title: "Pinnacle",
      markets: [
        {
          key: "h2h",
          outcomes: [
            { name: "Arsenal", price: 1.95 },
            { name: "Draw", price: 3.62 },
            { name: "Chelsea", price: 4.1 },
          ],
        },
        {
          key: "totals",
          outcomes: [
            { name: "Over", price: 1.85, point: 2.5 },
            { name: "Under", price: 1.97, point: 2.5 },
          ],
        },
      ],
    },
    {
      key: "betway",
      title: "Betway",
      markets: [
        {
          key: "h2h",
          outcomes: [
            { name: "Arsenal", price: 1.9 },
            { name: "Draw", price: 3.8 },
            { name: "Chelsea", price: 4.0 },
          ],
        },
        {
          key: "totals",
          outcomes: [
            { name: "Over", price: 1.9, point: 2.5 },
            { name: "Under", price: 1.88, point: 2.5 },
          ],
        },
      ],
    },
    {
      key: "unmapped_book",
      title: "Unmapped Book",
      markets: [
        {
          key: "h2h",
          outcomes: [
            { name: "Arsenal", price: 99 }, // out of sane range → filtered
            { name: "Draw", price: 3.0 },
            { name: "Chelsea", price: 3.0 },
          ],
        },
      ],
    },
  ],
};

test("sport key map covers the main tracked leagues, eng.5 intentionally unmapped", () => {
  assert.equal(O.SPORT_KEY_MAP["eng.1"], "soccer_epl");
  assert.equal(O.SPORT_KEY_MAP["esp.1"], "soccer_spain_laliga");
  assert.equal(O.SPORT_KEY_MAP["ger.2"], "soccer_germany_bundesliga2");
  assert.equal(O.SPORT_KEY_MAP["eng.5"], undefined);
});

test("team name normalization strips affixes, accents and punctuation", () => {
  assert.equal(O.normalizeTeamName("Tottenham Hotspur FC"), "tottenham hotspur");
  assert.equal(O.normalizeTeamName("Paris Saint-Germain"), "paris saint germain");
  assert.equal(O.normalizeTeamName("Club Atlético Osasuna"), "atletico osasuna"); // affix stripped + diacritics removed
  assert.equal(O.teamMatchScore("celtic", "celtic"), 1);
  assert.equal(O.teamMatchScore("manchester city", "manchester city"), 1);
  assert.ok(O.teamMatchScore("rangers", "celtic") < 0.5);
});

test("matchEventToFixture matches by team identity and tolerates kickoff drift", () => {
  const fixture = { home_team: "Arsenal", away_team: "Chelsea", kickoff_utc: "2026-12-12T18:00:00Z" };
  const m = O.matchEventToFixture(fixture, [CANNED_EVENT]);
  assert.equal(m.event.id, "odds-api-evt-1");
  const far = O.matchEventToFixture({ ...fixture, kickoff_utc: "2026-12-30T18:00:00Z" }, [CANNED_EVENT]);
  assert.equal(far.event.id, "odds-api-evt-1"); // team identity dominates; time only breaks ties
  const noMatch = O.matchEventToFixture({ ...fixture, away_team: "Liverpool" }, [CANNED_EVENT]);
  assert.equal(noMatch, null);
});

test("buildRealOddsFromEvent extracts per-book prices in preference order", () => {
  const ro = O.buildRealOddsFromEvent(CANNED_EVENT, "2026-12-10T08:00:00Z");
  assert.deepEqual(Object.keys(ro.h2h), ["Pinnacle", "1xBet", "Betway"]); // unmapped 99-price book dropped
  assert.equal(ro.h2h.Pinnacle.home, 1.95);
  assert.equal(ro.h2h["1xBet"].away, 3.9);
  assert.equal(ro.source, "the_odds_api");
  assert.deepEqual(Object.keys(ro.totals_2_5), ["Pinnacle", "Betway"]); // onexbet offered none
  assert.equal(ro.totals_2_5.Pinnacle.over, 1.85);
});

test("pickRealQuote selects h2h for STREAK_WIN (side-aware) and totals for GOALS", () => {
  const ro = O.buildRealOddsFromEvent(CANNED_EVENT, "2026-12-10T08:00:00Z");
  const fx = { real_odds: ro };
  const home = O.pickRealQuote(fx, "STREAK_WIN", "home");
  assert.equal(home.market, "h2h");
  assert.equal(home.books.Pinnacle, 1.95);
  assert.equal(home.books["1xBet"], 2.0);
  const away = O.pickRealQuote(fx, "STREAK_WIN", "away");
  assert.equal(away.books.Pinnacle, 4.1);
  const goals = O.pickRealQuote(fx, "GOALS", "home");
  assert.equal(goals.market, "totals_over_2_5");
  assert.deepEqual(goals.books, { Pinnacle: 1.85, Betway: 1.9 });
  assert.equal(O.pickRealQuote(fx, "CARDS", "home"), null);
  assert.equal(O.pickRealQuote(fx, "BTTS", "home"), null);
  assert.equal(O.pickRealQuote({}, "STREAK_WIN", "home"), null);
});

test("synthesizeBookmakerOdds uses real prices when provided and labels them live", () => {
  const ro = O.buildRealOddsFromEvent(CANNED_EVENT, "2026-12-10T08:00:00Z");
  const quote = O.pickRealQuote({ real_odds: ro }, "STREAK_WIN", "home");
  quote.books = Object.fromEntries(Object.entries(quote.books).slice(0, 3)); // Pinnacle, 1xBet, Betway
  const pack = Q.synthesizeBookmakerOdds("evt-live-1", "STREAK_WIN", 0.62, 1.9, 0.02, quote);
  assert.equal(pack.source, "the_odds_api");
  assert.equal(pack.estimated, false);
  assert.equal(pack.best_bookmaker, "1xBet"); // 2.00 > 1.95 > 1.90
  assert.equal(pack.best_odds, 2.0);
  assert.equal(pack.market_avg_odds, +((1.95 + 2.0 + 1.9) / 3).toFixed(2));
  assert.ok(Math.abs(pack.best_implied_prob_pct - 50.0) < 0.05);
  assert.equal(pack.opening_best_odds, +(2.0 * 1.02).toFixed(2));
  assert.deepEqual(Object.keys(pack.books), ["Pinnacle", "1xBet", "Betway"]); // preference order preserved
  assert.match(pack.note, /The Odds API/);
});

test("synthesizeBookmakerOdds falls back to estimates on empty/invalid real quotes", () => {
  const empty = Q.synthesizeBookmakerOdds("evt-fb-1", "STREAK_WIN", 0.62, 1.9, 0.02, { books: {} });
  assert.equal(empty.source, "model_estimate");
  assert.equal(empty.estimated, true);
  const junk = Q.synthesizeBookmakerOdds("evt-fb-2", "STREAK_WIN", 0.62, 1.9, 0.02, { books: { Fake: 0.5 } });
  assert.equal(junk.source, "model_estimate");
});

test("fixture with real_odds flows through evaluateFixturePrediction as a live pack", () => {
  const match = O.matchEventToFixture(
    { home_team: "Test FC", away_team: "Rivals FC", kickoff_utc: CANNED_EVENT.commence_time },
    [CANNED_EVENT]
  );
  assert.equal(match, null); // sanity: canned event is Arsenal–Chelsea, not Test FC
  const ro = O.buildRealOddsFromEvent(CANNED_EVENT, "2026-12-10T08:00:00Z");
  const fixture = {
    event_id: "evt-real-1",
    kickoff_utc: "2026-12-12T17:30:00Z",
    league_code: "eng.1",
    league_name: "English Premier League",
    home_team: "Arsenal",
    away_team: "Chelsea",
    home_form: "WWDWW",
    away_form: "LDWDL",
    home_record: "10-1-1",
    away_record: "4-3-5",
    home_profile: {
      canonical: "Arsenal",
      country_flag: "🏴",
      categories: ["WINNING_STREAK"],
      season_hit_rate: 0.84,
    },
    away_profile: null,
    league_macro: null,
    market_odds: { home_open: 1.8, home_curr: 1.75, draw_open: 3.8, draw_curr: 3.9, away_open: 4.4, away_curr: 4.6, ou_line: 2.5, over_curr: 1.85 },
    real_odds: ro,
    venue: "",
    status_state: "pre",
    status_desc: "Scheduled",
    home_logo: "",
    away_logo: "",
  };
  const p = Q.evaluateFixturePrediction(fixture, { aggregate_sentiment: 0, recent_hours_activity: 0, headlines: [] });
  assert.equal(p.category_id, "WINNING_STREAK");
  assert.equal(p.odds.source, "the_odds_api");
  assert.equal(p.odds.estimated, false);
  assert.equal(p.odds.market, "h2h");
  assert.equal(p.odds.best_odds, 2.0); // 1xBet home price from the canned feed
});

test("adapter is inert without ODDS_API_KEY (no network, explicit note)", async () => {
  const saved = process.env.ODDS_API_KEY;
  delete process.env.ODDS_API_KEY;
  try {
    const status = await fetchRealOddsForFixtures([{ event_id: "x", league_code: "eng.1", home_team: "Arsenal", away_team: "Chelsea", kickoff_utc: "2026-12-12T17:30:00Z" }]);
    assert.equal(status.enabled, false);
    assert.equal(status.matched, 0);
    assert.match(status.note, /ODDS_API_KEY/);
  } finally {
    if (saved !== undefined) process.env.ODDS_API_KEY = saved;
  }
});

test("fetchRealOddsForFixtures end-to-end with mocked fetch (offline, no real HTTP)", async () => {
  const savedKey = process.env.ODDS_API_KEY;
  const savedFetch = global.fetch;
  delete require.cache[require.resolve("../lib/oddsFeed")]; // drop module-level cache
  const oddsFeed = require("../lib/oddsFeed");
  const calls = [];
  process.env.ODDS_API_KEY = "test-key-123";
  global.fetch = async (url) => {
    const u = String(url);
    calls.push(u);
    if (u.includes("soccer_epl/odds")) {
      return new Response(JSON.stringify([CANNED_EVENT]), {
        status: 200,
        headers: { "x-requests-remaining": "475", "x-requests-used": "25", "x-requests-last": "2" },
      });
    }
    if (u.includes("/v4/sports")) {
      return new Response(JSON.stringify([{ key: "soccer_epl", active: true, group: "Soccer" }]), {
        status: 200,
        headers: { "x-requests-remaining": "480" },
      });
    }
    throw new Error(`unexpected url ${u}`);
  };
  try {
    const fixtures = [
      { event_id: "espn-1", league_code: "eng.1", home_team: "Arsenal", away_team: "Chelsea", kickoff_utc: "2026-12-12T17:30:00Z" },
      { event_id: "supp-1", league_code: "zzz.unknown", home_team: "Nowhere", away_team: "FC Nowhere", kickoff_utc: "2026-12-12T17:30:00Z" },
    ];
    const status = await oddsFeed.fetchRealOddsForFixtures(fixtures);
    assert.equal(status.enabled, true);
    assert.equal(status.matched, 1);
    assert.equal(status.quota.remaining, 475);
    assert.equal(status.quota.last, 2);
    assert.equal(fixtures[0].real_odds.source, "the_odds_api");
    assert.equal(fixtures[0].real_odds.odds_api_event_id, "odds-api-evt-1");
    assert.equal(status.leagues_skipped.length, 1); // unmapped league code skipped, never fetched
    assert.ok(calls.some((u) => u.includes("/v4/sports?all=true")));
    assert.ok(calls.some((u) => u.includes("bookmakers=pinnacle")));
    assert.ok(calls.some((u) => u.includes("markets=h2h%2Ctotals") || u.includes("markets=h2h,totals")));
    assert.ok(!calls.some((u) => u.includes("zzz.unknown")));
  } finally {
    global.fetch = savedFetch;
    if (savedKey === undefined) delete process.env.ODDS_API_KEY;
    else process.env.ODDS_API_KEY = savedKey;
    delete require.cache[require.resolve("../lib/oddsFeed")];
  }
});
