/**
 * verify:settlement — every market key priced from the grid must equal the
 * brute-force cell sum of an INDEPENDENT inline predicate (not lib/matchGrid's
 * settles), on a 6×6 sweep of scorelines × 3 λ settings. Exit 1 on any mismatch.
 */
const assert = require("node:assert/strict");
const mg = require("../lib/matchGrid");

// Independent reimplementation — written from the spec, not from lib/matchGrid.js.
// If both agree everywhere, the shared settles() is doing what it claims.
function independentSettles(key, hs, as) {
  const goals = hs + as;
  switch (key) {
    case "1x2:home": return hs > as;
    case "1x2:away": return as > hs;
    case "1x2:draw": return hs === as;
    case "dc:1X": return hs >= as;
    case "dc:X2": return as >= hs;
    case "dc:12": return hs !== as;
    case "ou:2.5:over": return goals > 2.5;
    case "ou:2.5:under": return goals < 2.5;
    case "ou:0.5:over": return goals > 0.5;
    case "ou:0.5:under": return goals < 0.5;
    case "ou:1.5:over": return goals > 1.5;
    case "ou:1.5:under": return goals < 1.5;
    case "btts:yes": return hs > 0 && as > 0;
    case "btts:no": return hs === 0 || as === 0;
    case "ah:home:+1.5": return hs + 1.5 > as;
    case "ah:home:+2.0": return hs + 2.0 > as;
    case "ah:away:+1.5": return as + 1.5 > hs;
    case "ah:away:+2.0": return as + 2.0 > hs;
    case "tt:home:3.5:over": return hs > 3.5;
    case "tt:home:3.5:under": return hs < 3.5;
    case "tt:away:3.5:over": return as > 3.5;
    case "tt:away:3.5:under": return as < 3.5;
    case "tt:home:0.5:over": return hs > 0.5;
    case "tt:home:0.5:under": return hs < 0.5;
    case "tt:away:0.5:over": return as > 0.5;
    case "tt:away:0.5:under": return as < 0.5;
    default: throw new Error(`unhandled key ${key}`);
  }
}

let checked = 0;
for (const [lh, la] of [[1.4, 1.1], [2.3, 0.7], [0.9, 1.6]]) {
  const grid = mg.buildGrid(lh, la);
  for (const key of [...mg.MARKET_KEYS, ...mg.CHILD_MARKET_KEYS]) {
    // lib settles vs independent predicate on the 0..6 sweep
    for (let x = 0; x <= 6; x++) {
      for (let y = 0; y <= 6; y++) {
        assert.equal(mg.settles(key, x, y), independentSettles(key, x, y), `${key} @ ${x}-${y} λ=${lh}/${la}`);
      }
    }
    // price vs brute force cell sum
    let brute = 0;
    for (let x = 0; x < 10; x++) for (let y = 0; y < 10; y++) if (independentSettles(key, x, y)) brute += grid[x][y];
    assert.ok(Math.abs(mg.priceFromGrid(grid, key) - brute) < 1e-12, `price mismatch ${key}`);
    checked += 49 + 1;
  }
}
console.log(`PASS verify:settlement — ${checked} comparisons across ${mg.MARKET_KEYS.length + mg.CHILD_MARKET_KEYS.length} markets (pricing ${mg.MARKET_KEYS.length} + children ${mg.CHILD_MARKET_KEYS.length}) × 3 grids`);
process.exit(0);
