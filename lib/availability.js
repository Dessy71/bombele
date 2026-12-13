/**
 * Layer 4 — Availability / team news.
 *
 * Per-absentee record: impact ∈ [0,1] = share of on-field value removed, plus
 * optional published return date. Pressure is summed and clamped; a full crisis
 * still scores at ~72% of normal rate (never zero).
 *
 * MANDATORY GUARDS (bug class this kills):
 *   - an entity with NO compiled records gets the MEAN availability of the
 *     compiled entities — never 1.0. "Nobody looked this up" must not be a
 *     competitive advantage.
 *   - if ZERO entities are compiled league-wide, the layer is INERT and must be
 *     reported as unavailable — not displayed as "fully fit".
 *   - silence ≠ recovery: an absentee with no published return date keeps full
 *     impact.
 *
 * DECAY (against the EVENT date, not today):
 *   status === "returned"            → impact 0          (§8.3 invariant — wins)
 *   no published return date         → impact            (silence ≠ recovery)
 *   eventDate ≤ returnDate           → impact            (still inside ETA)
 *   eventDate − returnDate ≤ 28 days → impact × 0.25     (back, not match-fit)
 *   else                             → 0
 *
 * Note: the spec's pseudocode block reads `if status == "returned": return impact`
 * which contradicts §8.3 ("returned players count zero"). We implement §8.3.
 *
 * Crisis labelling bands (drives UI colour):
 *   < 0.08 Full strength · < 0.22 Minor absences · < 0.40 Depleted
 *   < 0.60 Heavily rotated · else Crisis
 */

const DIVISOR = 4.0;         // football: ~4 key absentees = full crisis
const SEVERITY = 0.28;       // max λ reduction at full crisis (72% floor)

const DAY_MS = 24 * 60 * 60 * 1000;

function parseDateMs(v) {
  if (!v) return null;
  const ms = Date.parse(String(v));
  return Number.isFinite(ms) ? ms : null;
}

/** Impact of one absentee AT THE EVENT DATE (the only honest reference point). */
function impactAt(record, eventDateMs) {
  const impact = clamp01(record && record.impact);
  if (record && String(record.status || "").toLowerCase() === "returned") return 0;
  const ret = parseDateMs(record && record.expected_return);
  if (ret === null || !Number.isFinite(eventDateMs)) return impact;
  if (eventDateMs <= ret) return impact;
  const daysPast = (eventDateMs - ret) / DAY_MS;
  if (daysPast <= 28) return +(impact * 0.25).toFixed(4);
  return 0;
}

function clamp01(v) {
  const n = Number(v);
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(1, n));
}

/** Pressure (0..1) for one entity from its absentee records at event date. */
function teamPressure(records, eventDateMs) {
  const list = Array.isArray(records) ? records : [];
  const sum = list.reduce((acc, r) => acc + impactAt(r, eventDateMs), 0);
  return +Math.min(1, sum / DIVISOR).toFixed(4);
}

/** Availability multiplier λ' = λ × (1 − SEVERITY × pressure). */
function availabilityMultiplier(pressure) {
  const p = clamp01(pressure);
  return +(1 - SEVERITY * p).toFixed(4);
}

function crisisBand(pressure) {
  const p = clamp01(pressure);
  if (p < 0.08) return "Full strength";
  if (p < 0.22) return "Minor absences";
  if (p < 0.4) return "Depleted";
  if (p < 0.6) return "Heavily rotated";
  return "Crisis";
}

/**
 * The mandatory guard. Given ALL entities and the set of compiled entity ids,
 * returns per-entity availability info. Uncovered entities get the mean of the
 * compiled ones — never 1.0. With zero compiled, every entity is reported as
 * UNCOVERED with multiplier 1.0 flagged `unavailable: true` (inert, not fit).
 */
function computeAvailability({ allEntities, compiled, records, eventDateMs }) {
  const entities = Array.isArray(allEntities) ? allEntities : [];
  const comp = Array.isArray(compiled) ? compiled : [];
  const recs = records && typeof records === "object" ? records : {};
  const per = {};
  if (comp.length === 0) {
    for (const e of entities) {
      per[e] = {
        pressure: 0,
        multiplier: 1,
        band: null,
        covered: false,
        unavailable: true,
        note: "Team news not compiled — availability layer inert (NOT claimed fit)",
      };
    }
    return { per_entity: per, coverage: zeroCoverage(entities), mean_pressure: null, inert: true };
  }
  const pressures = [];
  for (const e of comp) {
    const p = teamPressure(recs[e], eventDateMs);
    pressures.push(p);
    per[e] = { pressure: p, multiplier: availabilityMultiplier(p), band: crisisBand(p), covered: true, unavailable: false, note: null };
  }
  const mean = pressures.reduce((a, b) => a + b, 0) / pressures.length;
  const uncovered = [];
  for (const e of entities) {
    if (per[e]) continue;
    uncovered.push(e);
    per[e] = {
      pressure: +mean.toFixed(4),
      multiplier: availabilityMultiplier(mean),
      band: crisisBand(mean),
      covered: false,
      unavailable: false,
      note: "Uncovered — assigned mean availability of the compiled clubs",
    };
  }
  return {
    per_entity: per,
    coverage: { compiled: comp.length, total: entities.length, uncovered },
    mean_pressure: +mean.toFixed(4),
    inert: false,
  };
}

function zeroCoverage(entities) {
  return { compiled: 0, total: entities.length, uncovered: [...entities] };
}

/** Load the hand-compiled board, if present. Always safe to call. */
function loadTeamNews(filePath) {
  try {
    const fs = require("fs");
    const path = require("path");
    const file = filePath || path.join(__dirname, "..", "data", "team_news.json");
    if (!fs.existsSync(file)) return { meta: null, records: [] };
    const parsed = JSON.parse(fs.readFileSync(file, "utf8"));
    return {
      meta: parsed.meta || null,
      records: Array.isArray(parsed.records) ? parsed.records : [],
    };
  } catch {
    return { meta: null, records: [] };
  }
}

/** Group flat records into { club: [absentees] }. */
function groupRecords(records) {
  const out = {};
  for (const r of records || []) {
    const club = r && (r.entity_club || r.club);
    if (!club) continue;
    (out[club] = out[club] || []).push(r);
  }
  return out;
}

module.exports = {
  DIVISOR,
  SEVERITY,
  impactAt,
  teamPressure,
  availabilityMultiplier,
  crisisBand,
  computeAvailability,
  loadTeamNews,
  groupRecords,
};
