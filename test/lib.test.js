/**
 * Unit tests for the shared API helper libs (params + rate limiter).
 */
const test = require("node:test");
const assert = require("node:assert/strict");

const { normalizeDateWindow, isValidDateOnly } = require("../lib/params");
const { allowRequest } = require("../lib/rateLimit");

test("normalizeDateWindow: no dates -> pass-through", () => {
  const r = normalizeDateWindow(null, null);
  assert.equal(r.ok, true);
  assert.equal(r.start, null);
  assert.equal(r.truncated, false);
});

test("normalizeDateWindow: rejects malformed / partial / reversed ranges", () => {
  assert.equal(normalizeDateWindow("2027-02-30", "2027-03-05").ok, false); // Feb 30 doesn't exist
  assert.equal(normalizeDateWindow("not-a-date", "2027-03-05").ok, false);
  assert.equal(normalizeDateWindow("2027-01-01", null).ok, false); // partial
  assert.equal(normalizeDateWindow(null, "2027-01-01").ok, false);
  assert.equal(normalizeDateWindow("2027-01-10", "2027-01-01").ok, false); // reversed
  assert.equal(normalizeDateWindow("2027-13-01", "2027-12-01").ok, false); // month 13
});

test("normalizeDateWindow: accepts valid windows and truncates >10 days", () => {
  const ok = normalizeDateWindow("2027-01-15", "2027-01-21");
  assert.equal(ok.ok, true);
  assert.equal(ok.start, "2027-01-15");
  assert.equal(ok.end, "2027-01-21");
  assert.equal(ok.truncated, false);

  const oneDay = normalizeDateWindow("2027-01-15", "2027-01-15");
  assert.equal(oneDay.ok, true);
  assert.equal(oneDay.end, "2027-01-15");

  const long = normalizeDateWindow("2027-01-01", "2027-02-01");
  assert.equal(long.ok, true);
  assert.equal(long.end, "2027-01-10"); // start + 9 days
  assert.equal(long.truncated, true);
});

test("isValidDateOnly rejects non-strings and impossible dates", () => {
  assert.equal(isValidDateOnly("2026-12-04"), true);
  assert.equal(isValidDateOnly("2026-02-30"), false);
  assert.equal(isValidDateOnly("2026-12-4"), false);
  assert.equal(isValidDateOnly(20261204), false);
});

test("allowRequest enforces the limit and reports retry-after", () => {
  const key = "test-client-1";
  for (let i = 0; i < 3; i++) {
    assert.equal(allowRequest(key, 3, 60_000).allowed, true);
  }
  const denied = allowRequest(key, 3, 60_000);
  assert.equal(denied.allowed, false);
  assert.ok(denied.retryAfterSec >= 1 && denied.retryAfterSec <= 60);

  // A different key is unaffected
  assert.equal(allowRequest("test-client-2", 3, 60_000).allowed, true);
});

test("allowRequest: expired window frees slots", async () => {
  const key = "test-client-expire";
  assert.equal(allowRequest(key, 1, 30).allowed, true); // 30ms window
  assert.equal(allowRequest(key, 1, 30).allowed, false);
  await new Promise((r) => setTimeout(r, 45));
  assert.equal(allowRequest(key, 1, 30).allowed, true);
});
