/**
 * §6b Children markets — the subset markets settled whenever the pick settles.
 * Requirement: ALL children hit should the main prediction hit; children may
 * still hit while the pick misses. Only true entailments qualify.
 */
const test = require("node:test");
const assert = require("node:assert/strict");

const mg = require("../lib/matchGrid");
const coverage = require("../lib/coverage");

const grid = mg.buildGrid(1.6, 1.3);

test("child keys settle sanely at the boundaries", () => {
  // ou:0.5 — at least one goal
  assert.equal(mg.settles("ou:0.5:over", 0, 0), false);
  assert.equal(mg.settles("ou:0.5:over", 1, 0), true);
  assert.equal(mg.settles("ou:0.5:under", 0, 0), true);
  assert.equal(mg.settles("ou:0.5:under", 1, 0), false);
  // ou:1.5 — at least two goals
  assert.equal(mg.settles("ou:1.5:over", 1, 0), false);
  assert.equal(mg.settles("ou:1.5:over", 1, 1), true);
  assert.equal(mg.settles("ou:1.5:over", 2, 0), true);
  assert.equal(mg.settles("ou:1.5:under", 1, 1), false);
  assert.equal(mg.settles("ou:1.5:under", 0, 1), true);
  // team totals 0.5 — that side scored at all
  assert.equal(mg.settles("tt:home:0.5:over", 1, 0), true);
  assert.equal(mg.settles("tt:home:0.5:over", 0, 3), false);
  assert.equal(mg.settles("tt:home:0.5:under", 0, 3), true);
  assert.equal(mg.settles("tt:away:0.5:over", 0, 0), false);
  assert.equal(mg.settles("tt:away:0.5:over", 4, 1), true);
  assert.equal(mg.settles("tt:away:0.5:under", 2, 0), true);
  // pre-existing behaviour unchanged
  assert.equal(mg.settles("ou:2.5:over", 2, 1), true);
  assert.equal(mg.settles("ou:2.5:under", 2, 0), true);
  assert.equal(mg.settles("tt:home:3.5:over", 4, 0), true);
  assert.equal(mg.settles("tt:home:3.5:over", 3, 0), false);
  assert.throws(() => mg.settles("ou:bogus", 1, 1));
  assert.throws(() => mg.settles("tt:home:bogus", 1, 1));
});

test("BTTS Yes ⇒ Home to score, Away to score, Over 1.5 — the requested children, at conditional exactly 1", () => {
  const out = coverage.childrenSpread(grid, "btts:yes");
  const keys = out.legs.map((l) => l.key);
  for (const expected of ["tt:home:0.5:over", "tt:away:0.5:over", "ou:1.5:over", "ou:0.5:over"]) {
    assert.ok(keys.includes(expected), `missing child ${expected} (got ${keys.join(", ")})`);
  }
  for (const leg of out.legs) {
    assert.ok(Math.abs(leg.conditional - 1) < 1e-9, `${leg.key}: conditional ${leg.conditional} != 1`);
    assert.equal(leg.implied_by_pick, true);
  }
});

test("children are exactly the superset scorelines — brute force, complete (no missing, no extras)", () => {
  const POOL = [...mg.MARKET_KEYS, ...mg.CHILD_MARKET_KEYS];
  for (const pickKey of ["1x2:home", "1x2:away", "1x2:draw", "dc:1X", "dc:X2", "dc:12", "ou:2.5:over", "ou:2.5:under", "btts:yes", "btts:no"]) {
    const out = coverage.childrenSpread(grid, pickKey);
    let pickMass = 0;
    for (let x = 0; x < 10; x++) for (let y = 0; y < 10; y++) if (mg.settles(pickKey, x, y)) pickMass += grid[x][y];
    const trueChildren = POOL.filter((key) => {
      if (key === pickKey) return false;
      let joint = 0;
      for (let x = 0; x < 10; x++) for (let y = 0; y < 10; y++) {
        if (mg.settles(pickKey, x, y) && mg.settles(key, x, y)) joint += grid[x][y];
      }
      return Math.abs(joint - pickMass) <= 1e-9;
    }).sort();
    assert.deepEqual(out.legs.map((l) => l.key).sort(), trueChildren, `children mismatch for ${pickKey}`);
  }
});

test("children can hit while the pick misses — by construction they are subsets", () => {
  // Pick BTTS Yes; child Over 1.5 hits on 2-0 where the pick misses.
  const out = coverage.childrenSpread(grid, "btts:yes");
  const over15 = out.legs.find((l) => l.key === "ou:1.5:over");
  assert.ok(over15, "Over 1.5 must be a child of BTTS Yes");
  // Demonstrate the miss-path: cells where child settles but pick does not
  let childOnlyCells = 0;
  for (let x = 0; x < 10; x++) for (let y = 0; y < 10; y++) {
    if (mg.settles("ou:1.5:over", x, y) && !mg.settles("btts:yes", x, y)) childOnlyCells++;
  }
  assert.ok(childOnlyCells > 0, "child must have settling cells where the pick misses (2-0 etc.)");
  // and the reverse never happens for a child:
  for (const leg of out.legs) {
    for (let x = 0; x < 10; x++) for (let y = 0; y < 10; y++) {
      if (mg.settles("btts:yes", x, y)) {
        assert.ok(mg.settles(leg.key, x, y), `child ${leg.key} failed on pick-settling cell ${x}-${y}`);
      }
    }
  }
});

test("high-but-imperfect conditionals are NOT children — only exact entailment qualifies", () => {
  // A 90% conditional leg would be reinforcing, never entailed. Force the check by
  // asserting every returned child has joint == pick mass exactly (within 1e-9).
  const out = coverage.childrenSpread(grid, "1x2:home");
  let pickMass = 0;
  for (let x = 0; x < 10; x++) for (let y = 0; y < 10; y++) if (mg.settles("1x2:home", x, y)) pickMass += grid[x][y];
  for (const leg of out.legs) {
    let joint = 0;
    for (let x = 0; x < 10; x++) for (let y = 0; y < 10; y++) {
      if (mg.settles("1x2:home", x, y) && mg.settles(leg.key, x, y)) joint += grid[x][y];
    }
    assert.ok(Math.abs(joint - pickMass) <= 1e-9);
  }
});

test("picks with no subset markets return empty legs, honestly", () => {
  assert.equal(coverage.childrenSpread(grid, "btts:no").legs.length, 0);
  // draws: nothing goal-based is guaranteed, but a level score always covers both +handicap lines and both double-chance legs
  assert.deepEqual(
    coverage.childrenSpread(grid, "1x2:draw").legs.map((l) => l.key).sort(),
    ["ah:away:+1.5", "ah:away:+2.0", "ah:home:+1.5", "ah:home:+2.0", "dc:1X", "dc:X2"]
  );
  // total ≤ 2 forces each side ≤ 3 — team-total unders ARE children of under-2.5
  const u = coverage.childrenSpread(grid, "ou:2.5:under");
  assert.deepEqual(u.legs.map((l) => l.key).sort(), ["tt:away:3.5:under", "tt:home:3.5:under"]);
});

test("pick is never its own child; spread is deterministic across calls", () => {
  const out = coverage.childrenSpread(grid, "dc:12");
  assert.ok(!out.legs.some((l) => l.key === "dc:12"));
  assert.deepEqual(coverage.childrenSpread(grid, "dc:12"), out);
});

test("children legs are priced from the same grid (standalone price matches brute force)", () => {
  const out = coverage.childrenSpread(grid, "ou:2.5:over");
  for (const leg of out.legs) {
    assert.ok(Math.abs(leg.prob - mg.priceFromGrid(grid, leg.key)) < 1e-12);
  }
});
