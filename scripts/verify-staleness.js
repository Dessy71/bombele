/**
 * verify:staleness — derive "current round" from the data, never hardcode it.
 * Fails (exit 1) if the drop containing today cannot be resolved, if status
 * metadata contradicts the calendar, or if the committed drop metadata is
 * materially stale (as_of > 60 days old). Prints the resolved drop.
 */
const assert = require("node:assert/strict");
const { resolveCurrentDrop, dropStatusFor, todayUtcDateString, KB_META } = require("../lib/quantEngine");

const today = todayUtcDateString(new Date());
const drop = resolveCurrentDrop(new Date());
assert.ok(drop, "no drop resolvable from data/knowledge_base.json weekly_drops — refusing to build");
assert.ok(drop.start_date <= today && today <= drop.end_date,
  `resolved drop ${drop.week_id} (${drop.start_date}..${drop.end_date}) does not contain today ${today} — next upcoming must be chosen or the list needs regenerating`);
const status = dropStatusFor(drop, today);
assert.equal(status, "LIVE_ACTIVE", `drop ${drop.week_id} must be LIVE_ACTIVE while containing today, got ${status}`);

const metaAsOf = KB_META && KB_META.as_of ? Date.parse(KB_META.as_of) : NaN;
assert.ok(Number.isFinite(metaAsOf), "knowledge_base meta.as_of missing — staleness cannot be assessed");
const ageDays = (Date.now() - metaAsOf) / 86400000;
if (ageDays > 60) {
  console.error(`FAIL verify:staleness — knowledge_base meta.as_of is ${ageDays.toFixed(0)} days old (>60). Regenerate the research snapshot before trusting prices.`);
  process.exit(1);
}
console.log(`PASS verify:staleness — today ${today} resolves to ${drop.week_id} (${status}, ${drop.start_date}..${drop.end_date}); KB snapshot ${KB_META.as_of} (${ageDays.toFixed(0)}d old)`);
process.exit(0);
