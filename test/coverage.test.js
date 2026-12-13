/**
 * §6 Coverage spread — classification, brute-force identity, pick honesty rules.
 */
const test = require("node:test");
const assert = require("node:assert/strict");

const mg = require("../lib/matchGrid");
const coverage = require("../lib/coverage");

const grid = mg.buildGrid(1.7, 1.05);

test("pick never appears as its own leg", () => {
  const out = coverage.coverageSpread(grid, "ou:2.5:over");
  assert.equal(out.pick_key, "ou:2.5:over");
  assert.ok(!out.legs.some((l) => l.key === "ou:2.5:over"));
  assert.equal(out.legs.length, mg.MARKET_KEYS.length - 1);
});

test("every conditional leg recomputes identically by brute force over the raw grid", () => {
  const out = coverage.coverageSpread(grid, "1x2:home");
  let pickMass = 0;
  for (let x = 0; x < 10; x++) for (let y = 0; y < 10; y++) if (mg.settles("1x2:home", x, y)) pickMass += grid[x][y];
  for (const leg of out.legs) {
    let joint = 0;
    for (let x = 0; x < 10; x++) {
      for (let y = 0; y < 10; y++) {
        if (mg.settles("1x2:home", x, y) && mg.settles(leg.key, x, y)) joint += grid[x][y];
      }
    }
    const cond = joint / pickMass;
    assert.ok(Math.abs(cond - leg.conditional) < 1e-9, `${leg.key}: brute force ${cond} vs reported ${leg.conditional}`);
    assert.ok(Math.abs((cond - mg.priceFromGrid(grid, leg.key)) - leg.lift) < 1e-9, `${leg.key}: lift mismatch`);
  }
});

test("entailed: home win implies no-draw and double-chance legs (joint == pick mass)", () => {
  const out = coverage.coverageSpread(grid, "1x2:home");
  const dc1x = out.legs.find((l) => l.key === "dc:1X");
  const dc12 = out.legs.find((l) => l.key === "dc:12");
  const homePlus = out.legs.find((l) => l.key === "ah:home:+1.5");
  for (const leg of [dc1x, dc12, homePlus]) {
    assert.equal(leg.cls, "entailed");
    assert.equal(leg.conditional, 1);
    assert.equal(leg.implied_by_pick, true);
  }
});

test("mutually exclusive legs get conditional exactly 0 and classify conflicting", () => {
  const out = coverage.coverageSpread(grid, "1x2:home");
  const awayWin = out.legs.find((l) => l.key === "1x2:away");
  assert.equal(awayWin.conditional, 0);
  assert.equal(awayWin.cls, "conflicting");
  const draw = out.legs.find((l) => l.key === "1x2:draw");
  assert.equal(draw.conditional, 0);
  assert.equal(draw.cls, "conflicting");
});

test("a LOW-probability leg the pick RAISES is reinforcing, not conflicting (lift drives class)", () => {
  const out = coverage.coverageSpread(grid, "1x2:home");
  const homeBig = out.legs.find((l) => l.key === "tt:home:3.5:over"); // home 4+
  assert.ok(homeBig.prob < homeBig.conditional, "conditional must exceed standalone");
  assert.ok(homeBig.lift >= 0.02, "lift must clear the +0.02 reinforcing bar");
  assert.equal(homeBig.cls, "reinforcing");
});

test("display order is reinforcing → entailed → independent → conflicting", () => {
  const out = coverage.coverageSpread(grid, "ou:2.5:over");
  const order = { reinforcing: 0, entailed: 1, independent: 2, conflicting: 3 };
  for (let i = 1; i < out.legs.length; i++) {
    assert.ok(order[out.legs[i - 1].cls] <= order[out.legs[i].cls],
      `${out.legs[i - 1].cls} before ${out.legs[i].cls}`);
  }
});

test("output is deterministic", () => {
  const a = JSON.stringify(coverage.coverageSpread(grid, "btts:yes"));
  const b = JSON.stringify(coverage.coverageSpread(mg.buildGrid(1.7, 1.05), "btts:yes"));
  assert.equal(a, b);
});

test("pickToMarketKey maps every supported market; non-scoreline markets return null", () => {
  assert.equal(coverage.pickToMarketKey({ market_type: "GOALS" }), "ou:2.5:over");
  assert.equal(coverage.pickToMarketKey({ market_type: "BTTS" }), "btts:yes");
  assert.equal(coverage.pickToMarketKey({ market_type: "STREAK_WIN", pick_selection: "Arsenal To Win (1X2 Straight Win)", home_team: "Arsenal", away_team: "Chelsea" }), "1x2:home");
  assert.equal(coverage.pickToMarketKey({ market_type: "STREAK_WIN", pick_selection: "Paris SG To Win (1X2 Straight Win)", home_team: "Lens", away_team: "Paris SG" }), "1x2:away");
  assert.equal(coverage.pickToMarketKey({ market_type: "FADE", pick_selection: "AVOID Atalanta Win → Juventus Double Chance (1X)", home_team: "Juventus", away_team: "Atalanta" }), "dc:1X");
  assert.equal(coverage.pickToMarketKey({ market_type: "FADE", pick_selection: "AVOID Real Madrid 1X2 Chalk → Barcelona +1.5 Handicap", home_team: "Real Madrid", away_team: "Barcelona" }), "ah:away:+1.5");
  assert.equal(coverage.pickToMarketKey({ market_type: "CORNERS" }), null);
  assert.equal(coverage.pickToMarketKey({ market_type: "CARDS" }), null);
});

test("coverage includes the honesty notes (one position, not several)", () => {
  const out = coverage.coverageSpread(grid, "ou:2.5:over");
  assert.equal(out.notes.length, 3);
  assert.match(out.notes.join(" "), /ONE position/);
  assert.match(out.notes.join(" "), /paying twice/);
});
