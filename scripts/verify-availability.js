/**
 * verify:availability — decay bands, mean-fill guard, pressure clamp, zero-compiled inert.
 * Exit 1 on any invariant breach.
 */
const assert = require("node:assert/strict");
const av = require("../lib/availability");
const T0 = Date.parse("2026-12-11T17:30:00Z");
const D = 24 * 3600 * 1000;

// Decay boundaries
assert.equal(av.impactAt({ impact: 0.8, status: "returned", expected_return: "2027-01-01" }, T0), 0, "returned ⇒ 0");
assert.equal(av.impactAt({ impact: 0.7, status: "out", expected_return: null }, T0), 0.7, "silence ≠ recovery");
assert.equal(av.impactAt({ impact: 0.6, status: "out", expected_return: "2026-12-20" }, T0), 0.6, "inside ETA");
assert.equal(av.impactAt({ impact: 0.8, status: "out", expected_return: "2026-11-29" }, Date.parse("2026-11-29T00:00:00Z") + 0), 0.8, "event == ETA ⇒ full");
assert.equal(av.impactAt({ impact: 0.8, status: "out", expected_return: "2026-11-01" }, Date.parse("2026-11-29T00:00:00Z")), 0.2, "28 days ⇒ 25%");
assert.equal(av.impactAt({ impact: 0.8, status: "out", expected_return: "2026-11-01" }, Date.parse("2026-11-30T00:00:00Z")), 0, "29+ days ⇒ 0");

// Clamp
assert.equal(av.teamPressure([{ impact: 1 }, { impact: 1 }, { impact: 1 }, { impact: 1 }, { impact: 1 }], T0), 1, "pressure clamps at 1");
assert.equal(av.availabilityMultiplier(1), 0.72, "full crisis floors at 0.72");

// Mean-fill guard (the "nobody looked this up" bug)
const all = ["A", "B", "C"];
const out = av.computeAvailability({
  allEntities: all,
  compiled: ["A", "B"],
  records: { A: [{ impact: 0.8, status: "out" }], B: [{ impact: 0.4, status: "out" }] },
  eventDateMs: T0,
});
assert.equal(out.per_entity.C.covered, false);
assert.notEqual(out.per_entity.C.multiplier, 1, "uncovered club must NOT get 1.0");
assert.ok(Math.abs(out.per_entity.C.pressure - (0.2 + 0.1) / 2) < 1e-9, "uncovered ⇒ mean of compiled");

// Zero compiled ⇒ inert, not "full strength"
const inert = av.computeAvailability({ allEntities: all, compiled: [], records: {}, eventDateMs: T0 });
assert.equal(inert.inert, true);
assert.equal(inert.coverage.compiled, 0);
assert.equal(inert.per_entity.A.unavailable, true);

// Bands
assert.equal(av.crisisBand(0.0), "Full strength");
assert.equal(av.crisisBand(0.1), "Minor absences");
assert.equal(av.crisisBand(0.3), "Depleted");
assert.equal(av.crisisBand(0.5), "Heavily rotated");
assert.equal(av.crisisBand(0.7), "Crisis");

console.log("PASS verify:availability — decay bands, mean-fill guard, clamp, inert-when-empty, bands");
process.exit(0);
