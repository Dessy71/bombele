/**
 * Pure outcome/verdict helpers for taken-effect prediction cards.
 * No DOM access — shared by the browser (window.StatEdgeOutcome) and the
 * Node test suite (module.exports), so the fade/lock behaviour is testable
 * offline.
 *
 * Outcome precedence: graded verdict > score-derived provisional
 * (goals / BTTS / straight wins) > live / awaiting-grade state.
 */
(function (root, factory) {
  if (typeof module !== "undefined" && module.exports) {
    module.exports = factory();
  } else {
    root.StatEdgeOutcome = factory();
  }
})(typeof self !== "undefined" ? self : globalThis, function () {
  // Build event+pick keyed verdict map from /api/results rows. Rows are keyed
  // `${event_id}|${pick_key}` where pick_key mirrors supabaseStore.pickKeyOf
  // (`${category_id}|${market_type}|${pick_selection}`).
  function buildVerdictMap(rows) {
    const map = {};
    const eventAgg = {};
    for (const r of rows || []) {
      if (!r || !r.event_id) continue;
      const hit = r.hit === null || r.hit === undefined ? null : Number(r.hit);
      if (r.pick_key) map[`${r.event_id}|${r.pick_key}`] = hit;
      const agg = eventAgg[r.event_id] || { sum: 0, n: 0 };
      if (hit !== null) {
        agg.sum += hit;
        agg.n += 1;
      }
      eventAgg[r.event_id] = agg;
    }
    // Event-level fallback ONLY when all decided rows for the event agree —
    // never paint a card from a disagreeing sibling pick on the same fixture.
    for (const [eid, agg] of Object.entries(eventAgg)) {
      if (agg.n > 0 && (agg.sum === 0 || agg.sum === agg.n)) map[eid] = agg.sum === agg.n ? 1 : 0;
      else if (agg.n === 0) map[eid] = null;
    }
    return map;
  }

  function verdictForPick(verdictMap, p) {
    const map = verdictMap || {};
    const key = `${p.event_id}|${p.category_id}|${p.market_type}|${p.pick_selection}`;
    if (Object.prototype.hasOwnProperty.call(map, key)) return map[key];
    if (Object.prototype.hasOwnProperty.call(map, p.event_id)) return map[p.event_id];
    return undefined;
  }

  function toScore(v) {
    if (v === null || v === undefined) return null;
    const s = String(v).trim();
    if (!s) return null;
    const n = Number(s);
    return Number.isFinite(n) ? n : null;
  }

  // null  → game has NOT taken effect (normal interactive card)
  // else → { kind: hit|miss|void|live|pending, label, title }
  function predictionOutcome(verdictMap, p, nowMs) {
    const now = typeof nowMs === "number" ? nowMs : Date.now();
    const verdict = verdictForPick(verdictMap, p);
    if (verdict !== undefined) {
      if (verdict === 1) return { kind: "hit", label: "✓ HIT", title: "Graded HIT — settled by the scorecard grader" };
      if (verdict === 0) return { kind: "miss", label: "✗ MISS", title: "Graded MISS — settled by the scorecard grader" };
      return { kind: "void", label: "VOID", title: "VOID — insufficient data to grade this pick" };
    }
    const kickedOff = p.kickoff_utc ? Date.parse(p.kickoff_utc) <= now : false;
    const started = (p.status_state && p.status_state !== "pre") || kickedOff;
    if (!started) return null;
    if (p.status_state === "in") return { kind: "live", label: "● IN PLAY", title: "In play now — pre-stake staking is locked" };
    const hs = toScore(p.home_score);
    const as = toScore(p.away_score);
    if (hs !== null && as !== null) {
      const pick = String(p.pick_selection || "");
      if (p.market_type === "STREAK_WIN") {
        const side = pick.includes(p.home_team) ? "home" : pick.includes(p.away_team) ? "away" : null;
        if (side) {
          const won = side === "home" ? hs > as : as > hs;
          return { kind: won ? "hit" : "miss", label: won ? "✓ WON @90′" : "✗ LOST @90′", title: "Straight-win settled by the final score (unofficial until grading)" };
        }
      } else if (p.market_type === "GOALS") {
        const over = hs + as >= 3;
        return { kind: over ? "hit" : "miss", label: over ? "✓ OVER 2.5 HIT" : "✗ OVER 2.5 MISSED", title: "Over 2.5 settled by the final score (unofficial until grading)" };
      } else if (p.market_type === "BTTS") {
        const both = hs > 0 && as > 0;
        return { kind: both ? "hit" : "miss", label: both ? "✓ GG HIT" : "✗ GG MISSED", title: "BTTS settled by the final score (unofficial until grading)" };
      }
      return { kind: "pending", label: "FT · AWAITING GRADE", title: "Full-time reached — this market settles via the grader (corners/cards)" };
    }
    return { kind: "pending", label: kickedOff ? "AWAITING FULL-TIME" : "LIVE / FT", title: "Kickoff has passed; no final score available yet" };
  }

  function predictionStarted(verdictMap, p, nowMs) {
    return predictionOutcome(verdictMap, p, nowMs) !== null;
  }

  return {
    buildVerdictMap,
    verdictForPick,
    toScore,
    predictionOutcome,
    predictionStarted,
  };
});
