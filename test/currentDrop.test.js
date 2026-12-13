/**
 * Offline tests for calendar-based drop resolution (no network).
 */
const test = require("node:test");
const assert = require("node:assert/strict");

const { resolveCurrentDrop, dropStatusFor, _internals } = require("../lib/quantEngine");

test("drop containing today wins", () => {
  assert.equal(resolveCurrentDrop(new Date("2026-12-08T08:00:00Z")).week_id, "2026-W49");
  assert.equal(resolveCurrentDrop(new Date("2026-12-11T08:00:00Z")).week_id, "2026-W50");
  assert.equal(resolveCurrentDrop(new Date("2026-12-31T23:00:00Z")).week_id, "2026-W52");
  assert.equal(resolveCurrentDrop(new Date("2027-01-03T08:00:00Z")).week_id, "2027-W01");
});

test("gap between drops picks the next upcoming one", () => {
  // 2027-W04 ends 2027-01-28; next scheduled drop is 2027-W06 (Feb 5)
  assert.equal(resolveCurrentDrop(new Date("2027-01-31T08:00:00Z")).week_id, "2027-W06");
});

test("after the last drop resolves to the final drop", () => {
  assert.equal(resolveCurrentDrop(new Date("2027-12-01T08:00:00Z")).week_id, "2027-W18");
});

test("before the first drop resolves to the first drop", () => {
  assert.equal(resolveCurrentDrop(new Date("2026-11-01T08:00:00Z")).week_id, "2026-W49");
});

test("drop statuses are computed, not curated", () => {
  const d = { start_date: "2026-12-04", end_date: "2026-12-10" };
  assert.equal(dropStatusFor(d, "2026-12-03"), "UPCOMING");
  assert.equal(dropStatusFor(d, "2026-12-04"), "LIVE_ACTIVE");
  assert.equal(dropStatusFor(d, "2026-12-10"), "LIVE_ACTIVE");
  assert.equal(dropStatusFor(d, "2026-12-11"), "COMPLETED");
});

test("resolveCurrentDrop is deterministic across times of day", () => {
  for (const h of [0, 6, 12, 18, 23]) {
    const d = new Date(`2026-12-08T${String(h).padStart(2, "0")}:30:00Z`);
    assert.equal(resolveCurrentDrop(d).week_id, "2026-W49");
  }
});

test("internals expose the same resolver used by the API layer", () => {
  assert.equal(typeof _internals.resolveCurrentDrop, "function");
  assert.equal(typeof _internals.dropStatusFor, "function");
  assert.equal(_internals.resolveCurrentDrop(new Date("2026-12-08T00:00:00Z")).week_id, "2026-W49");
});
