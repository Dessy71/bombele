/**
 * Auto-infer starter absences from live RSS headlines — inference, never verification.
 *
 * Contract (mirrors local_python/engine/injury_infer.py exactly):
 *  - Signals are classified by keyword class (strong/medium/weak) from the shared
 *    knowledge_base.json `injury_inference` section. The strongest class wins.
 *  - A headline is attributed to home/away by distinctive token overlap with the
 *    fixture's team names; a tie (both sides match equally) is AMBIGUOUS and the
 *    signal confidence is multiplied by `ambiguity_multiplier`.
 *  - Headlines older than ttl_hours (240h = 10 days) are ignored entirely —
 *    inference auto-expires; nothing infers from ancient news.
 *  - Club confidence = max(signal confidence) × source-diversity multiplier
 *    (1 source ×0.72 · 2 ×1.0 · ≥3 ×1.15), clamped to 0.95. Below
 *    min_confidence (0.5) ⇒ ZERO pressure, reported with applied:false.
 *    Applied pressure = min(max_pressure, Σ class impact × club confidence).
 *  - Inferred absences NEVER reach the verified layer's crisis ceiling — they cap
 *    at max_pressure (default 0.30) and are flagged inferred:true everywhere.
 *  - Determinism: identical inputs ⇒ identical outputs; signals sorted by
 *    (age_hours, source, title).
 */
const KB = require("../data/knowledge_base.json");

const CFG = KB.injury_inference || {};
const CLASSES = CFG.classes || {};
const SRC = CFG.source_multipliers || {};
const REC = CFG.recency_multipliers || {};
const TTL_HOURS = Number((CFG.meta && CFG.meta.ttl_hours) || 240);
const MIN_CONFIDENCE = Number((CFG.meta && CFG.meta.min_confidence) || 0.5);
const MAX_PRESSURE = Number((CFG.meta && CFG.meta.max_pressure) || 0.3);
const AMBIGUITY = Number(CFG.ambiguity_multiplier || 0.6);
const STOPWORDS = new Set((CFG.org_stopwords || []).map((s) => s.toLowerCase()));
const CLASS_ORDER = ["strong", "medium", "weak"];

function clamp(v, lo, hi) {
  const n = Number(v);
  if (!Number.isFinite(n)) return lo;
  return Math.max(lo, Math.min(hi, n));
}

const round4 = (v) => Math.round(v * 10000) / 10000;

/** Lowercase word-ish tokens, length ≥ 3, org-suffix stopwords removed. */
function tokenize(text) {
  return String(text || "")
    .toLowerCase()
    .replace(/[^a-z0-9\s'-]/g, " ")
    .split(/[\s'-]+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 3 && !STOPWORDS.has(t));
}

function matchedTokens(titleTokenSet, teamTokens) {
  const hits = [];
  for (const t of teamTokens) {
    if (titleTokenSet.has(t) && !hits.includes(t)) hits.push(t);
  }
  return hits;
}

/** Attribute a headline to home / away / both (ambiguous) / none. */
function attribute(titleTokens, homeTokens, awayTokens) {
  const titleSet = new Set(titleTokens);
  const homeHits = matchedTokens(titleSet, homeTokens);
  const awayHits = matchedTokens(titleSet, awayTokens);
  const h = homeHits.length;
  const a = awayHits.length;
  if (h === 0 && a === 0) return { side: "none", homeHits, awayHits, penalty: 1 };
  if (h > a) return { side: "home", homeHits, awayHits, penalty: 1 };
  if (a > h) return { side: "away", homeHits, awayHits, penalty: 1 };
  // Tie (both > 0) — genuinely ambiguous; the evidence is halved.
  return { side: "both", homeHits, awayHits, penalty: AMBIGUITY };
}

/** Strongest absence-keyword class present in the title, or null. Deterministic. */
function classify(lowTitle) {
  for (const cls of CLASS_ORDER) {
    const spec = CLASSES[cls];
    if (!spec) continue;
    let best = null;
    for (const kw of spec.keywords || []) {
      const k = String(kw).toLowerCase();
      if (k && lowTitle.includes(k) && (!best || k.length > best.keyword.length)) {
        best = { class: cls, keyword: k, weight: Number(spec.weight) || 0, impact: Number(spec.impact) || 0 };
      }
    }
    if (best) return best;
  }
  return null;
}

function recencyMultiplier(ageHours) {
  if (ageHours <= 24) return Number(REC.le_24h ?? 1.0);
  if (ageHours <= 96) return Number(REC.le_96h ?? 0.9);
  return Number(REC.le_ttl ?? 0.8);
}

function sourceMultiplier(distinctSources) {
  if (distinctSources <= 1) return Number(SRC.one ?? 0.72);
  if (distinctSources === 2) return Number(SRC.two ?? 1.0);
  return Number(SRC.three_plus ?? 1.15);
}

function bucket(clubSignals, club, side) {
  clubSignals.sort((a, b) => a.age_hours - b.age_hours || a.source.localeCompare(b.source) || a.title.localeCompare(b.title));
  const sources = [...new Set(clubSignals.map((s) => s.source))].sort((a, b) => a.localeCompare(b));
  const distinct = sources.length;
  const srcMult = sourceMultiplier(distinct);
  const maxSignalConf = clubSignals.reduce((m, s) => Math.max(m, s.confidence), 0);
  const confidence = round4(clamp(maxSignalConf * srcMult, 0, 0.95));
  const applied = clubSignals.length > 0 && confidence >= MIN_CONFIDENCE;
  const sumImpact = clubSignals.reduce((acc, s) => acc + (Number(s.impact) || 0), 0);
  const pressure = applied ? round4(Math.min(MAX_PRESSURE, sumImpact * confidence)) : 0;
  let reason = null;
  if (clubSignals.length > 0) {
    reason = applied
      ? `${clubSignals.length} signal(s) from ${distinct} source(s), confidence ${confidence.toFixed(2)} — inferred, unverified, capped at ${MAX_PRESSURE}`
      : `${clubSignals.length} absence signal(s) below the inference bar (confidence ${confidence.toFixed(2)} < ${MIN_CONFIDENCE}) — ZERO pressure applied`;
  }
  const expiresIn = clubSignals.reduce((m, s) => Math.min(m, s.expires_in_hours), Infinity);
  return {
    club,
    side,
    entity: club,
    signals: clubSignals,
    sources,
    source_count: distinct,
    confidence,
    applied,
    pressure,
    expires_in_hours: Number.isFinite(expiresIn) ? round4(expiresIn) : null,
    reason,
  };
}

/**
 * Run the inference for one fixture's absence headlines.
 * @param {Array} headlines  [{ title, source, age_hours, age_label, link }]
 * @param {string} homeTeam
 * @param {string} awayTeam
 */
function inferAbsences(headlines, homeTeam, awayTeam) {
  const list = Array.isArray(headlines) ? headlines : [];
  const homeTokens = tokenize(homeTeam);
  const awayTokens = tokenize(awayTeam);

  const signals = [];
  let expired = 0;
  for (const h of list) {
    const title = String((h && h.title) || "").trim();
    if (!title) continue;
    const ageHoursRaw = Number(h && h.age_hours);
    const age = Number.isFinite(ageHoursRaw) ? ageHoursRaw : 48;
    if (age > TTL_HOURS) {
      expired += 1;
      continue; // auto-expired — never inferred from ancient news
    }
    const cls = classify(title.toLowerCase());
    if (!cls) continue;
    const attr = attribute(tokenize(title), homeTokens, awayTokens);
    if (attr.side === "none") continue;
    const confidence = clamp(cls.weight * recencyMultiplier(age) * attr.penalty, 0, 0.95);
    const targets = attr.side === "both" ? ["home", "away"] : [attr.side];
    for (const side of targets) {
      signals.push({
        side,
        title,
        source: String((h && h.source) || "Unknown source"),
        age_hours: round4(age),
        age_label: String((h && h.age_label) || ""),
        link: String((h && h.link) || ""),
        keyword: cls.keyword,
        class: cls.class,
        impact: cls.impact,
        ambiguous: attr.side === "both",
        matched_tokens: side === "home" ? attr.homeHits : attr.awayHits,
        confidence: round4(confidence),
        expires_in_hours: round4(Math.max(0, TTL_HOURS - age)),
      });
    }
  }

  const home = bucket(signals.filter((s) => s.side === "home"), homeTeam, "home");
  const away = bucket(signals.filter((s) => s.side === "away"), awayTeam, "away");
  for (const c of [home, away]) {
    for (const s of c.signals) delete s.side;
  }
  return {
    ttl_hours: TTL_HOURS,
    min_confidence: MIN_CONFIDENCE,
    max_pressure: MAX_PRESSURE,
    headlines_seen: signals.length,
    expired_headlines: expired,
    home,
    away,
  };
}

module.exports = {
  TTL_HOURS,
  MIN_CONFIDENCE,
  MAX_PRESSURE,
  tokenize,
  classify,
  attribute,
  inferAbsences,
};
