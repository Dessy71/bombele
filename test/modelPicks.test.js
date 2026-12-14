/**
 * §6c Model Analysis lanes — the model's own pick off the Dixon–Coles grid.
 *
 * favourite: argmax grid mass over MARKET_KEYS (deterministic tie-break).
 * value:     argmax EV over markets with an externally observable price
 *            (The Odds API, else market_odds consensus). No price ⇒ never
 *            EV-scored; no candidate clears EV > 0 ⇒ value is null and the
 *            reason says why. Children of either lane are entailed subsets.
 */
const test = require("node:test");
const assert = require("node:assert/strict");

const mg = require("../lib/matchGrid");
const modelPicks = require("../lib/modelPicks");

const grid = mg.buildGrid(1.75, 1.05);

function argmaxKey(g) {
  let best = null;
  let bestP = -1;
  for (const key of mg.MARKET_KEYS) {
    const p = mg.priceFromGrid(g, key);
    if (p > bestP + 1e-12 || (Math.abs(p - bestP) <= 1e-12 && key < best)) {
      bestP = p;
      best = key;
    }
  }
  return best;
}

test("favourite is the deterministic argmax of the grid universe", () => {
  const out = modelPicks.selectModelPicks({ grid, marketOdds: {}, realOdds: null });
  assert.equal(out.available, true);
  assert.equal(out.favourite.key, argmaxKey(grid));
  const all = mg.MARKET_KEYS.map((k) => mg.priceFromGrid(grid, k));
  assert.ok(out.favourite.prob >= Math.max(...all) - 1e-9);
  assert.equal(out.favourite.prob, +mg.priceFromGrid(grid, out.favourite.key).toFixed(4));
  assert.equal(out.favourite.fair_odds, +(1 / out.favourite.prob).toFixed(2));
  assert.equal(out.favourite.kind, "favourite");
});

test("favourite carries entailed children (every child hits if the pick hits)", () => {
  const out = modelPicks.selectModelPicks({ grid, marketOdds: {}, realOdds: null });
  for (const leg of out.favourite.children.legs || []) {
    assert.equal(leg.conditional, 1, `child ${leg.key} not entailed`);
  }
});

test("value picks the best-priced positive-edge candidate from consensus odds", () => {
  // Inflate the home h2h price so the model edge is unambiguous.
  const marketOdds = {
    provider: "Market Consensus",
    home_curr: 5.0,
    draw_curr: 3.9,
    away_curr: 1.9,
    ou_line: 2.5,
    over_curr: 2.0,
    under_curr: 1.7,
  };
  const out = modelPicks.selectModelPicks({ grid, marketOdds, realOdds: null });
  assert.equal(out.available, true);
  assert.ok(out.value, "expected a value pick when an inflated price clears EV>0");
  assert.equal(out.value.price.source, "market_odds");
  assert.equal(out.value.price.provider, "Market Consensus");
  assert.ok(out.value.ev_pct > 0);
  const homeProb = mg.priceFromGrid(grid, "1x2:home");
  assert.equal(out.value.key, "1x2:home");
  assert.equal(out.value.ev_pct, +((homeProb * 5.0 - 1) * 100).toFixed(1));
});

test("value is null with an honest reason when nothing clears EV>0", () => {
  const marketOdds = {
    provider: "Market Consensus",
    home_curr: 1.5,
    draw_curr: 3.5,
    away_curr: 1.9,
    ou_line: 2.5,
    over_curr: 1.8,
    under_curr: 1.9,
  };
  const out = modelPicks.selectModelPicks({ grid, marketOdds, realOdds: null });
  assert.equal(out.value, null);
  assert.match(out.value_reason, /No positive edge/);
  assert.ok(out.value_candidates_scored >= 1);
});

test("value is null when NO market is priced — never scored off self-synthesised lines", () => {
  const out = modelPicks.selectModelPicks({ grid, marketOdds: {}, realOdds: null });
  assert.equal(out.value, null);
  assert.match(out.value_reason, /No 1X2 \/ O-U 2\.5 price available/);
  assert.equal(out.value_candidates_scored, 0);
});

test("O/U candidates only price when the line is exactly 2.5", () => {
  const not25 = { provider: "Market Consensus", ou_line: 3.0, over_curr: 1.72 };
  const out25 = { provider: "Market Consensus", ou_line: 2.5, over_curr: 1.85, under_curr: 1.9 };
  const a = modelPicks.selectModelPicks({ grid, marketOdds: not25, realOdds: null });
  assert.equal(a.value_candidates_scored, 0);
  const b = modelPicks.selectModelPicks({ grid, marketOdds: out25, realOdds: null });
  assert.equal(b.value_candidates_scored, 2); // over + under both priced at 2.5
});

test("The Odds API books take precedence over the consensus line", () => {
  const marketOdds = { provider: "Market Consensus", home_curr: 1.5, draw_curr: 3.5, away_curr: 4.0, ou_line: 2.5, over_curr: 1.8 };
  const realOdds = { fetched_at: "2026-12-13T00:00:00Z", h2h: { Pinnacle: { home: 3.2, draw: 3.6, away: 2.4 }, Betway: { home: 3.1, draw: 3.5, away: 2.3 } }, totals_2_5: { Pinnacle: { point: 2.5, over: 2.05 } } };
  const out = modelPicks.selectModelPicks({ grid, marketOdds, realOdds });
  const homeBest = mg.priceFromGrid(grid, "1x2:home") * 3.2 - 1;
  const drawBest = mg.priceFromGrid(grid, "1x2:draw") * 3.6 - 1;
  const overBest = mg.priceFromGrid(grid, "ou:2.5:over") * 2.05 - 1;
  const expectedEv = Math.max(homeBest, drawBest, overBest);
  assert.ok(out.value, "one of the live-priced candidates should clear EV>0 here");
  assert.equal(out.value.price.source, "the_odds_api");
  assert.equal(out.value.ev_pct, +(expectedEv * 100).toFixed(1));
});

test("coincidence with the curated pick is flagged, never hidden", () => {
  const favFirst = modelPicks.selectModelPicks({ grid, marketOdds: {}, realOdds: null }).favourite.key;
  const coincide = modelPicks.selectModelPicks({ grid, marketOdds: {}, realOdds: null, curatedKey: favFirst });
  assert.equal(coincide.favourite.coincidence, true);
  const other = mg.MARKET_KEYS.find((k) => k !== favFirst);
  const disjoint = modelPicks.selectModelPicks({ grid, marketOdds: {}, realOdds: null, curatedKey: other });
  assert.equal(disjoint.favourite.coincidence, false);
});

test("unavailable() reports the reason instead of numbers", () => {
  const out = modelPicks.unavailable("nope — no data");
  assert.equal(out.available, false);
  assert.equal(out.favourite, null);
  assert.equal(out.value, null);
  assert.equal(out.reason, "nope — no data");
});

test("engine integration: known curated fixture yields an available, labelled model lane", () => {
  const { LEAGUE_MACRO_PROFILES, _internals } = require("../lib/quantEngine");
  const cases = require("../test/fixtures/parity_cases.json");
  const c = cases[0];
  const hProf = _internals.matchTeamProfile(c.home_team);
  const aProf = _internals.matchTeamProfile(c.away_team);
  const fixture = {
    event_id: c.id,
    kickoff_utc: c.kickoff_utc || "2026-12-15T15:00:00Z",
    league_code: c.league_code,
    league_name: (hProf && hProf.league_name) || "League",
    home_team: c.home_team,
    away_team: c.away_team,
    home_logo: "",
    away_logo: "",
    home_form: c.home_form || "",
    away_form: c.away_form || "",
    home_record: c.home_record || "",
    away_record: c.away_record || "",
    status_state: "pre",
    status_desc: "Scheduled",
    venue: "",
    home_profile: hProf,
    away_profile: aProf,
    league_macro: LEAGUE_MACRO_PROFILES[c.league_code] || null,
    market_odds: c.market_odds || {},
  };
  const pred = _internals.evaluateFixturePrediction(
    fixture,
    c.sentiment || { aggregate_sentiment: 0, recent_hours_activity: 0, headlines: [] }
  );
  assert.ok(pred.model_picks);
  assert.equal(pred.model_picks.available, true);
  assert.ok(mg.MARKET_KEYS.includes(pred.model_picks.favourite.key));
  assert.ok(Array.isArray(pred.model_picks.favourite.children.legs));
});
