/**
 * Layer 4 — availability invariants (offline).
 */
const test = require("node:test");
const assert = require("node:assert/strict");

const av = require("../lib/availability");

const T0 = Date.parse("2026-12-11T17:30:00Z");
const day = 24 * 3600 * 1000;

test("decay: returned players count ZERO (even with a future-dated impact)", () => {
  const rec = { impact: 0.8, status: "returned", expected_return: "2027-01-01" };
  assert.equal(av.impactAt(rec, T0), 0);
});

test("decay: silence ≠ recovery — no return date keeps full impact", () => {
  const rec = { impact: 0.7, status: "out", expected_return: null };
  assert.equal(av.impactAt(rec, T0), 0.7);
});

test("decay: at/before the return ETA the absence is current", () => {
  const rec = { impact: 0.6, status: "out", expected_return: "2026-12-20" };
  assert.equal(av.impactAt(rec, T0), 0.6);
  assert.equal(av.impactAt(rec, Date.parse("2026-12-20T00:00:00Z")), 0.6);
});

test("decay: ≤28 days after return ⇒ 25% impact; beyond 28 days ⇒ zero", () => {
  const rec = { impact: 0.8, status: "out", expected_return: "2026-11-01" };
  // 27 days past ETA
  assert.equal(av.impactAt(rec, Date.parse("2026-11-28T00:00:00Z")), +(0.8 * 0.25).toFixed(4));
  // exactly 28 days past ETA (boundary is inclusive)
  assert.equal(av.impactAt(rec, Date.parse("2026-11-29T00:00:00Z")), +(0.8 * 0.25).toFixed(4));
  // 29+ days past ETA
  assert.equal(av.impactAt(rec, Date.parse("2026-11-30T00:00:00Z")), 0);
});

test("pressure clamps to [0, 1]; full crisis never zeroes a side out (~72% floor)", () => {
  const crisis = [
    { impact: 1, status: "out" },
    { impact: 1, status: "out" },
    { impact: 1, status: "out" },
    { impact: 1, status: "out" },
    { impact: 1, status: "out" }, // supernumerary — must not exceed 1
  ];
  assert.equal(av.teamPressure(crisis, T0), 1);
  assert.equal(av.availabilityMultiplier(1), 0.72);
  assert.ok(av.availabilityMultiplier(0.5) > 0.72);
});

test("zero compiled entities ⇒ layer inert, reported NOT fit (never silently 1.0)", () => {
  const all = ["Celtic", "Rangers", "Ajax"];
  const out = av.computeAvailability({ allEntities: all, compiled: [], records: {}, eventDateMs: T0 });
  assert.equal(out.inert, true);
  assert.equal(out.coverage.compiled, 0);
  assert.deepEqual(out.coverage.uncovered, all);
  for (const e of all) {
    assert.equal(out.per_entity[e].unavailable, true);
    assert.equal(out.per_entity[e].covered, false);
    assert.match(out.per_entity[e].note, /not compiled/i);
  }
});

test("uncovered clubs get the MEAN of the compiled clubs, never 1.0", () => {
  const records = {
    Celtic: [{ impact: 0.8, status: "out", expected_return: null }], // pressure 0.2
    Rangers: [{ impact: 0.4, status: "out", expected_return: null }], // pressure 0.1
  };
  const all = ["Celtic", "Rangers", "Ajax"];
  const out = av.computeAvailability({ allEntities: all, compiled: ["Celtic", "Rangers"], records, eventDateMs: T0 });
  const ajax = out.per_entity.Ajax;
  assert.equal(ajax.covered, false);
  const expectedMean = ((0.8 / 4.0 + 0.4 / 4.0) / 2);
  assert.ok(Math.abs(ajax.pressure - expectedMean) < 1e-9);
  assert.ok(ajax.multiplier < 1, "an uncovered club must not be handed free full availability");
  assert.equal(out.coverage.compiled, 2);
  assert.deepEqual(out.coverage.uncovered, ["Ajax"]);
  assert.ok(out.mean_pressure > 0);
});

test("crisis bands are applied at the documented thresholds", () => {
  assert.equal(av.crisisBand(0.07), "Full strength");
  assert.equal(av.crisisBand(0.08), "Minor absences");
  assert.equal(av.crisisBand(0.21), "Minor absences");
  assert.equal(av.crisisBand(0.22), "Depleted");
  assert.equal(av.crisisBand(0.39), "Depleted");
  assert.equal(av.crisisBand(0.4), "Heavily rotated");
  assert.equal(av.crisisBand(0.59), "Heavily rotated");
  assert.equal(av.crisisBand(0.6), "Crisis");
});

test("a returned absentee is excluded from the club's pressure at the event date", () => {
  const records = {
    Celtic: [
      { impact: 0.9, status: "returned", expected_return: "2026-12-01" }, // counts 0
      { impact: 0.4, status: "out", expected_return: null }, // counts 0.4
    ],
  };
  const out = av.computeAvailability({
    allEntities: ["Celtic"],
    compiled: ["Celtic"],
    records,
    eventDateMs: T0,
  });
  assert.equal(out.per_entity.Celtic.pressure, +(0.4 / 4.0).toFixed(4));
});

test("empty committed board parses to zero records, never fabricated absences", () => {
  const news = av.loadTeamNews("/nonexistent/path/team_news.json");
  assert.deepEqual(news.records, []);
  const grouped = av.groupRecords(news.records);
  assert.deepEqual(grouped, {});
});
