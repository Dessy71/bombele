/**
 * Taken-effect outcome helpers — pure logic tests, no network, no DOM.
 */
const test = require("node:test");
const assert = require("node:assert/strict");

const outcome = require("../static/outcome");

const NOW = Date.parse("2026-12-20T18:00:00Z");
const BEFORE = "2026-12-20T15:00:00Z"; // kicked off
const AFTER = "2026-12-21T15:00:00Z"; // not kicked off yet
const pickKey = (p) => `${p.category_id}|${p.market_type}|${p.pick_selection}`;

const base = {
  event_id: "evt-1",
  category_id: "cat-9",
  market_type: "STREAK_WIN",
  pick_selection: "Arsenal win",
  home_team: "Arsenal",
  away_team: "Chelsea",
  kickoff_utc: BEFORE,
  status_state: "pre",
  status_desc: "Full Time",
  home_score: null,
  away_score: null,
};

test("future game has NOT taken effect", () => {
  const p = { ...base, kickoff_utc: AFTER };
  assert.equal(outcome.predictionOutcome({}, p, NOW), null);
  assert.equal(outcome.predictionStarted({}, p, NOW), false);
});

test("kickoff passed but no verdict/score yields pending (stake locked)", () => {
  const p = { ...base };
  const o = outcome.predictionOutcome({}, p, NOW);
  assert.equal(o.kind, "pending");
  assert.equal(outcome.predictionStarted({}, p, NOW), true);
});

test("in-play feed status yields live even without kickoff time", () => {
  const p = { ...base, kickoff_utc: AFTER, status_state: "in" };
  const o = outcome.predictionOutcome({}, p, NOW);
  assert.equal(o.kind, "live");
});

test("graded verdict takes precedence over score-based provisional", () => {
  const key = `${base.event_id}|${pickKey(base)}`;
  const map = outcome.buildVerdictMap([
    { event_id: base.event_id, pick_key: pickKey(base), hit: 0 },
  ]);
  const p = { ...base, home_score: "3", away_score: "1" };
  const o = outcome.predictionOutcome(map, p, NOW);
  assert.equal(o.kind, "miss");
  assert.equal(map[key], 0);
});

test("buildVerdictMap: void verdict when hit is null", () => {
  const map = outcome.buildVerdictMap([
    { event_id: "evt-2", pick_key: "cat-9|GOALS|Over 2.5", hit: null },
  ]);
  const p = { ...base, event_id: "evt-2", market_type: "GOALS", pick_selection: "Over 2.5" };
  const o = outcome.predictionOutcome(map, p, NOW);
  assert.equal(o.kind, "void");
});

test("event fallback paints card only when all decided rows agree", () => {
  const mis = outcome.buildVerdictMap([
    { event_id: "evt-3", pick_key: "cat-9|STREAK_WIN|Arsenal win", hit: 1 },
    { event_id: "evt-3", pick_key: "cat-8|GOALS|Over 2.5", hit: 0 },
  ]);
  assert.equal(mis["evt-3"], undefined, "disagreeing sibling picks must not set an event verdict");

  const agree = outcome.buildVerdictMap([
    { event_id: "evt-4", pick_key: "cat-9|STREAK_WIN|Arsenal win", hit: 1 },
    { event_id: "evt-4", pick_key: "cat-8|GOALS|Over 2.5", hit: 1 },
  ]);
  assert.equal(agree["evt-4"], 1);
});

test("STREAK_WIN provisional: home pick wins/losses on final score", () => {
  const homeWin = outcome.predictionOutcome({}, { ...base, home_score: "2", away_score: "0" }, NOW);
  assert.equal(homeWin.kind, "hit");
  const homeLose = outcome.predictionOutcome({}, { ...base, home_score: "0", away_score: "1" }, NOW);
  assert.equal(homeLose.kind, "miss");
  const awayPick = outcome.predictionOutcome({}, { ...base, pick_selection: "Chelsea win", home_score: "1", away_score: "2" }, NOW);
  assert.equal(awayPick.kind, "hit");
});

test("GOALS provisional: over 2.5 needs 3+ total goals", () => {
  const p = { ...base, market_type: "GOALS", pick_selection: "Over 2.5 Goals" };
  assert.equal(outcome.predictionOutcome({}, { ...p, home_score: "2", away_score: "1" }, NOW).kind, "hit");
  assert.equal(outcome.predictionOutcome({}, { ...p, home_score: "1", away_score: "1" }, NOW).kind, "miss");
});

test("BTTS provisional: both teams must score", () => {
  const p = { ...base, market_type: "BTTS", pick_selection: "GG" };
  assert.equal(outcome.predictionOutcome({}, { ...p, home_score: "1", away_score: "2" }, NOW).kind, "hit");
  assert.equal(outcome.predictionOutcome({}, { ...p, home_score: "2", away_score: "0" }, NOW).kind, "miss");
});

test("corners/cards market with final score stays pending (grader decides)", () => {
  const p = { ...base, market_type: "CORNERS", pick_selection: "Over 9.5 Corners", home_score: "1", away_score: "1" };
  const o = outcome.predictionOutcome({}, p, NOW);
  assert.equal(o.kind, "pending");
});

test("toScore tolerates strings, whitespace, empties and null-ish", () => {
  assert.equal(outcome.toScore("3"), 3);
  assert.equal(outcome.toScore(" 2 "), 2);
  assert.equal(outcome.toScore(""), null);
  assert.equal(outcome.toScore("  "), null);
  assert.equal(outcome.toScore(null), null);
  assert.equal(outcome.toScore(undefined), null);
  assert.equal(outcome.toScore(0), 0);
  assert.equal(outcome.toScore("abc"), null);
});
