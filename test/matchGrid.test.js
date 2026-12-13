/**
 * One-matrix scoreline engine — layer tests (offline, no fixtures needed).
 */
const test = require("node:test");
const assert = require("node:assert/strict");

const mg = require("../lib/matchGrid");
const grid = mg.buildGrid(1.5, 1.15);

test("grid is normalised to mass exactly 1", () => {
  const mass = grid.reduce((a, row) => a + row.reduce((b, v) => b + v, 0), 0);
  assert.ok(Math.abs(mass - 1) < 1e-12);
});

test("mutually exclusive, exhaustive markets sum to exactly 1", () => {
  const m = mg.marketsFor(grid);
  assert.ok(Math.abs(m["1x2:home"] + m["1x2:draw"] + m["1x2:away"] - 1) < 1e-12);
  assert.ok(Math.abs(m["ou:2.5:over"] + m["ou:2.5:under"] - 1) < 1e-12);
  assert.ok(Math.abs(m["btts:yes"] + m["btts:no"] - 1) < 1e-12);
  assert.ok(m.grid_mass && Math.abs(m.grid_mass - 1) < 1e-9);
});

test("Dixon–Coles τ boosts 0-0 and 1-1 over the independent Poisson product", () => {
  const lamH = 1.5, lamA = 1.15;
  const plain00 = mg.poissonPmf(0, lamH) * mg.poissonPmf(0, lamA);
  const plain11 = mg.poissonPmf(1, lamH) * mg.poissonPmf(1, lamA);
  // grid is normalised, so compare against the un-corrected normalised matrix instead:
  const plain = mg.buildGrid(lamH, lamA, 0); // rho=0 ⇒ pure independent Poisson
  const mass00 = plain[0][0];
  const mass11 = plain[1][1];
  assert.ok(grid[0][0] > mass00, "0-0 must be boosted when rho<0");
  assert.ok(grid[1][1] > mass11, "1-1 must be boosted when rho<0");
  assert.ok(plain00 > 0 && plain11 > 0);
});

test("settles(): spot-check truth table", () => {
  assert.equal(mg.settles("1x2:home", 2, 1), true);
  assert.equal(mg.settles("1x2:home", 1, 1), false);
  assert.equal(mg.settles("1x2:away", 0, 1), true);
  assert.equal(mg.settles("1x2:draw", 2, 2), true);
  assert.equal(mg.settles("dc:1X", 1, 1), true);
  assert.equal(mg.settles("dc:X2", 1, 1), true);
  assert.equal(mg.settles("dc:12", 3, 1), true);
  assert.equal(mg.settles("dc:12", 2, 2), false);
  assert.equal(mg.settles("ou:2.5:over", 2, 1), true);
  assert.equal(mg.settles("ou:2.5:over", 1, 1), false);
  assert.equal(mg.settles("ou:2.5:under", 2, 0), true);
  assert.equal(mg.settles("btts:yes", 1, 2), true);
  assert.equal(mg.settles("btts:no", 1, 0), true);
  assert.equal(mg.settles("ah:away:+1.5", 2, 0), false); // 0+1.5 > 2 is false
  assert.equal(mg.settles("ah:away:+1.5", 2, 1), true); // 1+1.5 > 2 is true
  assert.equal(mg.settles("ah:away:+2.0", 3, 0), false); // 2.0 > 3 is false
  assert.equal(mg.settles("ah:away:+2.0", 2, 1), true); // 1+2.0 > 2 is true
  assert.equal(mg.settles("tt:home:3.5:over", 4, 0), true);
  assert.equal(mg.settles("tt:home:3.5:under", 3, 9), true); // team total is the HOME team
  assert.equal(mg.settles("tt:away:3.5:over", 4, 0), false); // away scored 0 — match total misuse would say true
  assert.equal(mg.settles("cs:2:1", 2, 1), true);
  assert.throws(() => mg.settles("bogus:key", 1, 1), /unknown market key/);
});

test("priceFromGrid equals a brute-force cell sum (anti-drift identity)", () => {
  for (const key of mg.MARKET_KEYS) {
    let brute = 0;
    for (let x = 0; x < 10; x++) for (let y = 0; y < 10; y++) {
      if (mg.settles(key, x, y)) brute += grid[x][y];
    }
    assert.ok(Math.abs(mg.priceFromGrid(grid, key) - brute) < 1e-15, key);
  }
});

test("team-total markets are NOT the match total (reference-engine bug class)", () => {
  const m = mg.marketsFor(grid);
  // tt:home:3.5:over + tt:home:3.5:under = 1 (home team total)
  assert.ok(Math.abs(m["tt:home:3.5:over"] + m["tt:home:3.5:under"] - 1) < 1e-12);
  assert.ok(Math.abs(m["tt:away:3.5:over"] + m["tt:away:3.5:under"] - 1) < 1e-12);
  // match total over 2.5 is generally not equal to either team total over 3.5
  assert.ok(Math.abs(m["ou:2.5:over"] - m["tt:home:3.5:over"]) > 1e-6);
});

test("shrink: fewer games ⇒ pulled HARDER toward league average", () => {
  assert.equal(mg.effectiveShrink(2), 0.4);
  assert.equal(mg.effectiveShrink(6), 0.55);
  assert.equal(mg.effectiveShrink(20), 0.72);
  assert.equal(mg.effectiveShrink(0), 0.35);
  const strong = AttackDefence({ goalsFor: 40, goalsAgainst: 10, games: 10 }, 1.35, 0.72);
  const noisy = AttackDefence({ goalsFor: 8, goalsAgainst: 2, games: 2 }, 1.35, 0.72);
  function AttackDefence(a, b, c) { return mg.attackDefence(a, b, c); }
  assert.ok(noisy.attack < strong.attack, "2-game blip must shrink more than a 10-game signal");
});

test("elo: win lifts rating, margin multiplier has diminishing returns", () => {
  const updWin = mg.eloUpdate({ homeRating: 1500, awayRating: 1500, homeScore: 1, awayScore: 0 });
  assert.ok(updWin.home > 1500 && updWin.away < 1500);
  const blowout = mg.eloUpdate({ homeRating: 1500, awayRating: 1500, homeScore: 5, awayScore: 0 });
  const narrow = mg.eloUpdate({ homeRating: 1500, awayRating: 1500, homeScore: 1, awayScore: 0 });
  assert.ok(blowout.delta > narrow.delta);
  assert.ok(blowout.margin_multiplier < 3, "log multiplier must not let one freak result dominate");
  assert.equal(mg.eloExpected(1600, 1500) > 0.5, true);
});

test("buildRatings replays chronologically and is deterministic", () => {
  const events = [
    { kickoff_utc: "2026-08-01T15:00Z", home_team: "A", away_team: "B", home_score: 2, away_score: 0 },
    { kickoff_utc: "2026-08-08T15:00Z", home_team: "B", away_team: "A", home_score: 1, away_score: 1 },
    { kickoff_utc: "2026-08-15T15:00Z", home_team: "A", away_team: "B", home_score: 3, away_score: 1 },
  ];
  const r1 = mg.buildRatings(events);
  const r2 = mg.buildRatings([...events].reverse()); // sorted internally
  assert.equal(r1.get("A"), r2.get("A"));
  assert.ok(r1.get("A") > 1500);
});

test("excludeLayers: availability/sentiment are ignored (backtest leakage rule)", () => {
  const base = mg.analyzeMatch({ lambdaHome: 1.6, lambdaAway: 1.1, excludeLayers: true });
  const poisoned = mg.analyzeMatch({
    lambdaHome: 1.6,
    lambdaAway: 1.1,
    excludeLayers: true,
    availability: { homePressure: 1, awayPressure: 0 },
    sentiment: { home: -1, away: 1 },
  });
  assert.deepEqual(poisoned.markets, base.markets);
});

test("sentiment drift is capped at ±5% on the difference, both signs", () => {
  const bull = mg.analyzeMatch({ lambdaHome: 1.4, lambdaAway: 1.4, sentiment: { home: 1, away: -1 } });
  const bear = mg.analyzeMatch({ lambdaHome: 1.4, lambdaAway: 1.4, sentiment: { home: -1, away: 1 } });
  assert.ok(Math.abs(bull.lambda_home / 1.4 - 1.1) < 1e-9);
  assert.ok(Math.abs(bull.lambda_away / 1.4 - 0.9) < 1e-9);
  assert.ok(Math.abs(bear.lambda_home / 1.4 - 0.9) < 1e-9);
});

test("home advantage applies with equal inputs", () => {
  const a = mg.analyzeMatch({ lambdaHome: 1.4, lambdaAway: 1.4 });
  // no advantage in raw λ input mode — advantage enters via HOME_GOAL_FACTOR in attack/defence mode
  const b = mg.analyzeMatch({ leagueAvgPerTeam: 1.35, attackHome: 1, defenceHome: 1, attackAway: 1, defenceAway: 1 });
  assert.ok(b.lambda_home > b.lambda_away);
  assert.ok(a.lambda_home === 1.4);
});
