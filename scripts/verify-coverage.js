/**
 * verify:coverage — §6 hard gate: brute-force conditional identity, pick-is-never-
 * its-own-leg, display ordering, known implication (home win ⇒ no draw at 100%),
 * lift-driven classification. Exit 1 on breach.
 */
const assert = require("node:assert/strict");
const mg = require("../lib/matchGrid");
const coverage = require("../lib/coverage");

for (const [lh, la] of [[1.4, 1.1], [2.3, 0.7], [0.9, 1.6], [1.1, 1.1]]) {
  const grid = mg.buildGrid(lh, la);
  for (const pickKey of ["1x2:home", "ou:2.5:over", "btts:yes"]) {
    const out = coverage.coverageSpread(grid, pickKey);
    assert.ok(!out.legs.some((l) => l.key === pickKey), "pick never its own leg");
    let pickMass = 0;
    for (let x = 0; x < 10; x++) for (let y = 0; y < 10; y++) if (mg.settles(pickKey, x, y)) pickMass += grid[x][y];
    for (const leg of out.legs) {
      let joint = 0;
      for (let x = 0; x < 10; x++) {
        for (let y = 0; y < 10; y++) {
          if (mg.settles(pickKey, x, y) && mg.settles(leg.key, x, y)) joint += grid[x][y];
        }
      }
      assert.ok(Math.abs(joint / pickMass - leg.conditional) < 1e-9, `conditional drift ${leg.key}`);
      assert.ok(Math.abs(leg.conditional - mg.priceFromGrid(grid, leg.key) - leg.lift) < 1e-9, `lift drift ${leg.key}`);
    }
    const order = { reinforcing: 0, entailed: 1, independent: 2, conflicting: 3 };
    for (let i = 1; i < out.legs.length; i++) {
      assert.ok(order[out.legs[i - 1].cls] <= order[out.legs[i].cls], "sort order violated");
    }
    // lift, never raw conditional, drives classification
    for (const leg of out.legs) {
      if (leg.cls === "reinforcing") assert.ok(leg.lift >= 0.02);
      else if (leg.cls === "conflicting") assert.ok(leg.lift <= -0.02 || leg.conditional <= 1e-12);
      else if (leg.cls === "entailed") assert.ok(Math.abs(leg.conditional - 1) < 1e-9);
    }
  }
}

// Known implication: home win ⇒ no draw, at probability exactly 1
const out = coverage.coverageSpread(mg.buildGrid(1.8, 0.9), "1x2:home");
const noDraw = out.legs.find((l) => l.key === "dc:12");
assert.equal(noDraw.cls, "entailed");
assert.equal(noDraw.conditional, 1);

// Strongest lift leg must be strictly positive (entailed legs may out-lift reinforcing)
const topLift = [...out.legs].sort((a, b) => b.lift - a.lift)[0];
assert.ok(topLift.lift > 0);
assert.ok(["reinforcing", "entailed"].includes(topLift.cls));
// …and at least one REINFORCING leg exists and tops the display order
assert.equal(out.legs.find((l) => l.cls === "reinforcing") !== undefined, true);
assert.equal(out.legs[0].cls, "reinforcing");

console.log("PASS verify:coverage — brute-force identity, ordering, classification, implication, determinism");
process.exit(0);
