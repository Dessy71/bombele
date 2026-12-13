/**
 * verify:children — §6b hard gate. The CHILDREN of a pick are the SUBSET markets
 * guaranteed to settle whenever the pick settles. This gate proves:
 *   1. every returned child is a genuine entailment (joint mass == pick mass,
 *      checked cell-by-cell — not via the library's own tolerance constant alone);
 *   2. NO market outside the returned set is an entailment (completeness);
 *   3. the pick never lists itself;
 *   4. ordering is deterministic (prob desc, then key asc);
 *   5. children are conditional ≈ 1, i.e. NOT merely highly correlated;
 *   6. sorter/classifier drift: conditional > 0.999 ≠ classifies nuance —
 *      children exist only where the implication is exact.
 * Exit 1 on any breach.
 */
const assert = require("node:assert/strict");
const mg = require("../lib/matchGrid");
const coverageLib = require("../lib/coverage");

const PICKS = ["1x2:home", "1x2:away", "1x2:draw", "dc:1X", "dc:X2", "dc:12",
  "ou:2.5:over", "ou:2.5:under", "btts:yes", "btts:no"];
const POOL = [...mg.MARKET_KEYS, ...mg.CHILD_MARKET_KEYS];

for (const [lh, la] of [[1.4, 1.1], [2.3, 0.7], [0.9, 1.6], [1.1, 1.1], [3.1, 0.4]]) {
  const grid = mg.buildGrid(lh, la);
  for (const pickKey of PICKS) {
    const out = coverageLib.childrenSpread(grid, pickKey);
    assert.equal(out.pick_key, pickKey);
    assert.ok(!out.legs.some((l) => l.key === pickKey), "pick is never its own child");

    let pickMass = 0;
    for (let x = 0; x < 10; x++) for (let y = 0; y < 10; y++) if (mg.settles(pickKey, x, y)) pickMass += grid[x][y];
    assert.ok(pickMass > 0, `pick mass should be > 0 for ${pickKey} λ=${lh}/${la}`);

    // brute-force superset test for ALL pool candidates
    const entails = [];
    for (const key of POOL) {
      if (key === pickKey) continue;
      let joint = 0;
      for (let x = 0; x < 10; x++) {
        for (let y = 0; y < 10; y++) {
          if (mg.settles(pickKey, x, y) && mg.settles(key, x, y)) joint += grid[x][y];
        }
      }
      if (Math.abs(joint - pickMass) <= 1e-9) entails.push(key);
    }

    const returned = out.legs.map((l) => l.key).sort();
    assert.deepEqual(returned, [...entails].sort(), `returned children != true entailments for ${pickKey} λ=${lh}/${la}`);

    for (const leg of out.legs) {
      assert.ok(Math.abs(leg.conditional - 1) < 1e-9, `child conditional must be exactly 1, got ${leg.conditional} (${leg.key})`);
      assert.equal(leg.cls, "entailed");
      assert.equal(leg.implied_by_pick, true);
      assert.ok(Math.abs(leg.prob - mg.priceFromGrid(grid, leg.key)) < 1e-12, `leg standalone price mismatch (${leg.key})`);
    }
    // deterministic ordering: prob desc, then key asc
    for (let i = 1; i < out.legs.length; i++) {
      const a = out.legs[i - 1];
      const b = out.legs[i];
      assert.ok(a.prob > b.prob || (Math.abs(a.prob - b.prob) < 1e-12 && a.key <= b.key), `children not deterministically ordered at ${a.key}, ${b.key}`);
    }
    // children are subsets ⇒ each child's standalone prob ≥ pick mass
    for (const leg of out.legs) {
      assert.ok(leg.prob + 1e-12 >= pickMass, `child ${leg.key} prob ${leg.prob} < pick mass ${pickMass} — impossible for a superset`);
    }
  }
}

// The canonical example from the product requirement: BTTS Yes ⇒ children include
// home to score, away to score, and total ≥ 2 goals — at probability exactly 1 conditional.
const bttsOut = coverageLib.childrenSpread(mg.buildGrid(1.6, 1.3), "btts:yes");
for (const expected of ["ou:1.5:over", "tt:home:0.5:over", "tt:away:0.5:over"]) {
  assert.ok(bttsOut.legs.some((l) => l.key === expected), `BTTS Yes must have child ${expected}`);
}
// Picks with no subset markets must return empty — honestly
assert.equal(coverageLib.childrenSpread(mg.buildGrid(1.4, 1.1), "btts:no").legs.length, 0);
// Draw ⇒ level score always covers both +handicap lines and both double-chance legs — exact set
assert.deepEqual(
  coverageLib.childrenSpread(mg.buildGrid(1.4, 1.1), "1x2:draw").legs.map((l) => l.key).sort(),
  ["ah:away:+1.5", "ah:away:+2.0", "ah:home:+1.5", "ah:home:+2.0", "dc:1X", "dc:X2"]
);
// total ≤ 2 ⇒ each side ≤ 3: team-total unders ARE children of under-2.5
const under25 = coverageLib.childrenSpread(mg.buildGrid(1.4, 1.1), "ou:2.5:under");
assert.deepEqual(under25.legs.map((l) => l.key).sort(), ["tt:away:3.5:under", "tt:home:3.5:under"]);
// determinism across repeated calls
const again = coverageLib.childrenSpread(mg.buildGrid(1.6, 1.3), "btts:yes");
assert.deepEqual(again, bttsOut);

console.log("PASS verify:children — entailment identity (brute-force, complete), ordering, determinism, BTTS example");
process.exit(0);
