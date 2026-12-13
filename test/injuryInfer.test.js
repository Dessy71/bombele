/**
 * Injuries-from-RSS inference — class weights, attribution, confidence bar,
 * auto-expiry, merge semantics with the verified board, determinism.
 */
const test = require("node:test");
const assert = require("node:assert/strict");

const injuryInfer = require("../lib/injuryInfer");
const av = require("../lib/availability");

const BAYERN_PSG = ["Bayern Munich", "Paris Saint-Germain"];

function hl(title, source, age_hours, link) {
  return { title, source, age_hours, age_label: `${Math.round(age_hours)}h ago`, link: link || `l-${title.length}` };
}

test("strong keywords classify as strong; longest keyword wins; strongest class wins", () => {
  assert.equal(injuryInfer.classify("bayern star ruled out for six weeks").class, "strong");
  assert.equal(injuryInfer.classify("hamstring injury concern for the forward").class, "medium");
  assert.equal(injuryInfer.classify("side strain knock ruled out").class, "strong"); // strong outranks medium
  assert.equal(injuryInfer.classify("hamstring strain knock doubtful").class, "medium"); // medium only
  assert.equal(injuryInfer.classify("pure rotation expected").class, "weak");
  assert.equal(injuryInfer.classify("no absence terms here"), null);
});

test("UEFA-style Bayern: two strong signals from two sources ⇒ applied, capped at max_pressure", () => {
  const r = injuryInfer.inferAbsences([
    hl("Bayern Munich star ruled out for six weeks", "BBC Sport", 5),
    hl("Bayern captain set to miss PSG clash", "The Athletic", 9),
  ], ...BAYERN_PSG);
  assert.equal(r.home.applied, true);
  assert.equal(r.home.source_count, 2);
  assert.ok(r.home.confidence >= 0.5);
  assert.ok(r.home.pressure <= injuryInfer.MAX_PRESSURE);
  assert.equal(r.home.inferred ?? true, true);
  assert.equal(r.away.applied, false);
  assert.equal(r.away.pressure, 0);
});

test("single medium from one source stays BELOW the bar — zero pressure, but reported", () => {
  const r = injuryInfer.inferAbsences([hl("Bayern forward doubtful for weekend clash", "Sky Sports", 6)], ...BAYERN_PSG);
  assert.equal(r.home.applied, false);
  assert.equal(r.home.pressure, 0);
  assert.ok(r.home.reason.includes("ZERO pressure"));
  assert.equal(r.home.signals.length, 1, "signal still reported, not hidden");
});

test("single medium from TWO sources clears the bar", () => {
  const r = injuryInfer.inferAbsences([
    hl("Bayern forward doubtful for weekend clash", "Sky Sports", 6),
    hl("Bayern duo doubtful ahead of trip", "Reuters", 8),
  ], ...BAYERN_PSG);
  assert.equal(r.home.applied, true);
  assert.ok(r.home.pressure > 0);
});

test("weak keywords NEVER clear the bar on their own, however fresh", () => {
  const r = injuryInfer.inferAbsences([
    hl("Bayern rotation expected against PSG", "Sky Sports", 2),
    hl("Bayern rested ahead of PSG trip", "Reuters", 3),
    hl("Bayern assessed ahead of clash", "BBC Sport", 4),
  ], ...BAYERN_PSG);
  assert.equal(r.home.applied, false);
  assert.equal(r.home.pressure, 0);
});

test("stale headlines beyond TTL are ignored entirely (auto-expire)", () => {
  const r = injuryInfer.inferAbsences([hl("Bayern star ruled out for the season", "BBC Sport", 300)], ...BAYERN_PSG);
  assert.equal(r.expired_headlines, 1);
  assert.equal(r.headlines_seen, 0);
  assert.equal(r.home.signals.length, 0);
});

test("very stale single-source strong signal decays below the bar before TTL", () => {
  const r = injuryInfer.inferAbsences([hl("Bayern star ruled out for the season", "BBC Sport", 200)], ...BAYERN_PSG);
  // age 200h ⇒ recency 0.8; 0.8 × 0.72 (single source) = 0.46 < 0.5
  assert.equal(r.home.applied, false);
  assert.equal(r.home.pressure, 0);
});

test("ambiguous both-club headline applies ambiguity penalty to BOTH clubs", () => {
  // home hits: bayern · away hits: paris — exact tie ⇒ ambiguous, halved confidence
  const r = injuryInfer.inferAbsences([hl("Bayern paris duel sidelined through injury", "Reuters", 5)], ...BAYERN_PSG);
  // "sidelined" strong, "injury" medium → strong class wins.
  for (const side of ["home", "away"]) {
    assert.equal(r[side].signals.length, 1);
    assert.equal(r[side].signals[0].ambiguous, true);
    assert.equal(r[side].signals[0].confidence, 0.48, `confidence ${r[side].signals[0].confidence}`); // 0.8 × 1.0 × 0.6
  }
});

test("headline naming no club is attributed to neither", () => {
  const r = injuryInfer.inferAbsences([hl("Striker ruled out for six weeks", "BBC Sport", 5)], ...BAYERN_PSG);
  assert.equal(r.headlines_seen, 0);
});

test("determinism — identical headlines in, identical verdict out", () => {
  const hs = () => [
    hl("Bayern Munich star ruled out for six weeks", "BBC Sport", 5),
    hl("Bayern captain set to miss PSG clash", "The Athletic", 9),
    hl("PSG duo doubtful for Bayern trip", "L'Equipe", 30),
  ];
  assert.deepEqual(injuryInfer.inferAbsences(hs(), ...BAYERN_PSG), injuryInfer.inferAbsences(hs(), ...BAYERN_PSG));
});

// --- merge with the verified board ---

function verifiedCompiled(pressureFixture) {
  // one compiled club with a single 0.6-impact absence (pressure 0.15)
  return {
    allEntities: ["Bayern Munich", "Paris Saint-Germain", "Ajax"],
    compiled: ["Bayern Munich"],
    records: { "Bayern Munich": [{ entity_club: "Bayern Munich", player: "N. One", impact: 0.6, reason: "hamstring", status: "out", source: "club", date: "2026-12-01" }] },
    eventDateMs: Date.parse("2026-12-15T15:00:00Z"),
  };
}

test("merge: verified club pressure = verified + inferred (cap 1), flagged verified+inferred", () => {
  const v = verifiedCompiled();
  const avail = av.computeAvailability(v);
  const inference = injuryInfer.inferAbsences([
    hl("Bayern star ruled out again with fresh knock", "BBC Sport", 3),
    hl("Bayern set to miss out once more", "Reuters", 6),
  ], ...BAYERN_PSG);
  const merged = av.mergeInferred({ avail, inference, homeEntity: "Bayern Munich", awayEntity: "Paris Saint-Germain" });
  assert.equal(merged.per_entity["Bayern Munich"].source, "verified+inferred");
  assert.ok(merged.per_entity["Bayern Munich"].pressure > avail.per_entity["Bayern Munich"].pressure);
  assert.equal(merged.per_entity["Bayern Munich"].inferred, true);
  // uncovered away club with no signals keeps mean-fill, untouched
  assert.equal(merged.per_entity["Paris Saint-Germain"].source, "mean_fill");
  assert.equal(merged.per_entity["Paris Saint-Germain"].inferred, false);
});

test("merge: uncovered club — inference wins over mean-fill when stronger", () => {
  const v = verifiedCompiled(); // compiled=[Bayern] with 0.15 pressure; mean = 0.15
  const avail = av.computeAvailability(v);
  const inference = injuryInfer.inferAbsences([
    hl("Paris Saint-Germain star ruled out for six weeks", "BBC Sport", 4),
    hl("Paris Saint-Germain key man set to miss out", "Reuters", 7),
  ], ...BAYERN_PSG);
  const merged = av.mergeInferred({ avail, inference, homeEntity: "Bayern Munich", awayEntity: "Paris Saint-Germain" });
  assert.equal(merged.per_entity["Paris Saint-Germain"].source, "mean_fill+inferred");
  assert.ok(merged.per_entity["Paris Saint-Germain"].pressure >= inference.away.pressure);
});

test("merge: inert board + inference ⇒ the ONLY way the layer speaks, flagged inferred_only", () => {
  const avail = av.computeAvailability({ allEntities: ["Bayern Munich", "Paris Saint-Germain"], compiled: [], records: {}, eventDateMs: Date.parse("2026-12-15T15:00:00Z") });
  assert.equal(avail.inert, true);
  const inference = injuryInfer.inferAbsences([
    hl("Bayern Munich star ruled out for six weeks", "BBC Sport", 4),
    hl("Bayern captain set to miss out", "Reuters", 7),
  ], ...BAYERN_PSG);
  const merged = av.mergeInferred({ avail, inference, homeEntity: "Bayern Munich", awayEntity: "Paris Saint-Germain" });
  assert.equal(merged.per_entity["Bayern Munich"].source, "inferred_only");
  assert.equal(merged.per_entity["Bayern Munich"].unavailable, false);
  assert.equal(merged.per_entity["Bayern Munich"].pressure, inference.home.pressure);
  // away club stays inert — nothing inferred, NOT claimed fit
  assert.equal(merged.per_entity["Paris Saint-Germain"].unavailable, true);
  assert.equal(merged.inference.active, true);
});

test("merge: below-bar inference changes NOTHING on the board, only annotates", () => {
  const v = verifiedCompiled();
  const avail = av.computeAvailability(v);
  const inference = injuryInfer.inferAbsences([hl("Bayern forward doubtful", "Sky Sports", 5)], ...BAYERN_PSG);
  const merged = av.mergeInferred({ avail, inference, homeEntity: "Bayern Munich", awayEntity: "Paris Saint-Germain" });
  assert.equal(merged.per_entity["Bayern Munich"].pressure, avail.per_entity["Bayern Munich"].pressure);
  assert.equal(merged.per_entity["Bayern Munich"].inferred, false);
  assert.ok(merged.per_entity["Bayern Munich"].inference_note.includes("ZERO pressure"));
});

test("merge: four strong signals from 3+ sources still cap at max_pressure (0.3)", () => {
  const avail = av.computeAvailability({ allEntities: ["Bayern Munich"], compiled: [], records: {}, eventDateMs: Date.parse("2026-12-15T15:00:00Z") });
  const inference = injuryInfer.inferAbsences([
    hl("Bayern star ruled out", "BBC Sport", 2),
    hl("Bayern captain sidelined", "Reuters", 3),
    hl("Bayern suspended star out", "ESPN", 5),
    hl("Bayern surgery for key man", "The Athletic", 8),
  ], ...BAYERN_PSG);
  const merged = av.mergeInferred({ avail, inference, homeEntity: "Bayern Munich", awayEntity: "Paris Saint-Germain" });
  assert.ok(merged.per_entity["Bayern Munich"].pressure <= 0.3);
});
