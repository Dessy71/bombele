/**
 * §6c — MODEL ANALYSIS LANES
 *
 * The curated premises (stat-category triggers — "Real Madrid always BTTS") are
 * the editorial lane. This module adds the model's OWN opinion, read off the
 * same Dixon–Coles grid that prices everything else on the card, expressed as
 * two independent sub-picks:
 *
 *   favourite — argmax over the priced grid universe (MARKET_KEYS). The
 *               "most likely thing that happens in this game", deterministically.
 *   value     — argmax EV over ONLY the markets that carry a real, externally
 *               observed price (The Odds API books when matched, else the
 *               market_odds consensus line). DC / BTTS / handicaps / team totals
 *               have no price source anywhere in our feeds, so they are NEVER
 *               EV-scored — EV computed against a line synthesised from the grid
 *               itself would be circular. When nothing is priced, or no candidate
 *               clears EV > 0, `value` is null and `value_reason` says why
 *               (a pass is an answer; fake edges are not).
 *
 * Honesty invariants:
 *   - Grid is unvalidated on real results; both lanes inherit that.
 *   - favourite and value come from ONE grid — they are correlated views, never
 *     independent confirmations of each other.
 *   - coincidence with the curated premise is FLAGGED, never hidden, and never
 *     used to reshuffle for variety.
 *   - Prices are labelled by source (the_odds_api vs market_odds consensus);
 *     consensus/curated lines may be stale — always verify with your book.
 *   - If the grid is unavailable, model_picks.available === false with the
 *     explicit reason. Nothing is estimated.
 */

const { priceFromGrid, MARKET_KEYS } = require("./matchGrid");
const { childrenSpread, LEG_LABELS } = require("./coverage");

// Markets with an externally observable price in our feeds. Everything else is
// probability-only and is excluded from EV scoring by construction.
const VALUE_KEYS = ["1x2:home", "1x2:draw", "1x2:away", "ou:2.5:over", "ou:2.5:under"];

const PRICE_MIN = 1.01;
const PRICE_MAX = 60;

function isSanePrice(n) {
  return Number.isFinite(n) && n >= PRICE_MIN && n <= PRICE_MAX;
}

function round2(n) {
  return +n.toFixed(2);
}

/**
 * Best available externally-observed price for a market key, or null.
 * Preference: The Odds API books (fresh, per-book) > market_odds consensus/
 * curated line. O/U candidates only price when the line is exactly 2.5 — a
 * 3.0-line total settles differently and is NOT this market.
 */
function resolvePrice(key, marketOdds, realOdds) {
  const mo = marketOdds || {};
  const ro = realOdds || null;

  if (key === "1x2:home" || key === "1x2:draw" || key === "1x2:away") {
    const side = key.slice(4); // home | draw | away
    if (ro && ro.h2h && typeof ro.h2h === "object") {
      let best = null;
      let provider = null;
      for (const [name, q] of Object.entries(ro.h2h)) {
        const price = Number(q && q[side]);
        if (isSanePrice(price) && (best === null || price > best)) {
          best = price;
          provider = name;
        }
      }
      if (best !== null) return { decimal: round2(best), source: "the_odds_api", provider };
    }
    const field = side === "home" ? "home_curr" : side === "draw" ? "draw_curr" : "away_curr";
    const price = Number(mo[field]);
    if (isSanePrice(price)) {
      return { decimal: round2(price), source: "market_odds", provider: mo.provider || "Market Consensus" };
    }
    return null;
  }

  if (key === "ou:2.5:over" || key === "ou:2.5:under") {
    const which = key.endsWith("over") ? "over" : "under";
    if (ro && ro.totals_2_5 && typeof ro.totals_2_5 === "object") {
      let best = null;
      let provider = null;
      for (const [name, q] of Object.entries(ro.totals_2_5)) {
        const price = Number(q && q[which]);
        if (isSanePrice(price) && (best === null || price > best)) {
          best = price;
          provider = name;
        }
      }
      if (best !== null) return { decimal: round2(best), source: "the_odds_api", provider };
    }
    const lineOk = mo.ou_line === undefined || mo.ou_line === null || Number(mo.ou_line) === 2.5;
    if (lineOk) {
      const price = Number(mo[which === "over" ? "over_curr" : "under_curr"]);
      if (isSanePrice(price)) {
        return { decimal: round2(price), source: "market_odds", provider: mo.provider || "Market Consensus" };
      }
    }
    return null;
  }

  // dc / btts / ah / tt — no price source exists in our feeds. Never scored.
  return null;
}

function buildSubPick(key, prob, grid, marketOdds, realOdds, curatedKey, kind, prescored) {
  const price = prescored ? prescored.price : resolvePrice(key, marketOdds, realOdds);
  const evPct = price ? +((prob * price.decimal - 1) * 100).toFixed(1) : null;
  return {
    kind,
    key,
    label: LEG_LABELS[key] || key,
    prob: +prob.toFixed(4),
    fair_odds: prob > 0 ? round2(1 / prob) : null,
    price: price ? { decimal: price.decimal, source: price.source, provider: price.provider } : null,
    ev_pct: evPct,
    coincidence: curatedKey ? key === curatedKey : false,
    // Subset markets settled by every scoreline of this pick (entailed legs).
    children: childrenSpread(grid, key),
  };
}

function unavailable(reason) {
  return {
    available: false,
    reason:
      reason ||
      "One-matrix grid unavailable for this fixture — model analysis not shown, never estimated.",
    favourite: null,
    value: null,
    value_reason: null,
    value_candidates_scored: 0,
    disclaimer:
      "The model lanes need the Dixon–Coles grid. When it cannot be built the reason is shown instead of numbers.",
  };
}

/**
 * @param {object}   opts
 * @param {number[][]} opts.grid          10×10 normalised matrix (internal, from analyzeMatch)
 * @param {object}   [opts.marketOdds]    fixture.market_odds (consensus/ESPN line; may be {})
 * @param {object}   [opts.realOdds]      fixture.real_odds (The Odds API; absent without key/match)
 * @param {string}   [opts.curatedKey]    matchGrid market key of the curated pick (for the coincidence flag)
 */
function selectModelPicks({ grid, marketOdds = {}, realOdds = null, curatedKey = null }) {
  // Favourite: argmax grid mass over the whole priced universe. Deterministic
  // tie-break: lower key wins.
  let bestKey = null;
  let bestProb = -1;
  for (const key of MARKET_KEYS) {
    const prob = priceFromGrid(grid, key);
    if (prob > bestProb + 1e-12 || (Math.abs(prob - bestProb) <= 1e-12 && key < bestKey)) {
      bestProb = prob;
      bestKey = key;
    }
  }
  const favourite = buildSubPick(bestKey, bestProb, grid, marketOdds, realOdds, curatedKey, "favourite");

  // Value: argmax EV over markets with a real external price; pass when nothing clears EV > 0.
  const candidates = [];
  for (const key of VALUE_KEYS) {
    const price = resolvePrice(key, marketOdds, realOdds);
    if (!price) continue;
    const prob = priceFromGrid(grid, key);
    candidates.push({ key, prob, price, ev: prob * price.decimal - 1 });
  }
  candidates.sort((a, b) => b.ev - a.ev || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));

  let value = null;
  let valueReason = null;
  if (!candidates.length) {
    valueReason =
      "No 1X2 / O-U 2.5 price available for this fixture — model value not scored (double chance, BTTS, handicaps and team totals carry no consensus price in our feeds).";
  } else {
    const best = candidates[0];
    if (best.ev <= 0) {
      valueReason = `No positive edge at available prices (best candidate: ${
        LEG_LABELS[best.key] || best.key
      } — EV ${(best.ev * 100).toFixed(1)}%). Pass.`;
    } else {
      value = buildSubPick(best.key, best.prob, grid, marketOdds, realOdds, curatedKey, "value", best);
    }
  }

  return {
    available: true,
    favourite,
    value,
    value_reason: valueReason,
    value_candidates_scored: candidates.length,
    disclaimer:
      "Both model lanes are read off the same unvalidated Dixon–Coles grid the rest of this card uses — they are correlated views, not independent confirmation, and are not yet graded on real results. Independent of the curated premises.",
  };
}

module.exports = { selectModelPicks, unavailable, resolvePrice, VALUE_KEYS };
