/**
 * §6 Coverage spread — implied companion markets.
 *
 * For each OTHER scoreline market, P(leg | pick) = ΣP(cell, pick ∧ leg) / ΣP(cell, pick).
 * Classification is driven by LIFT (conditional − standalone), never by the raw
 * conditional: a low-probability leg the pick RAISES is reinforcing.
 *   joint == pick mass (≤1e-9)  → entailed        (implication — do not double-buy)
 *   cond ≤ 1e-12 or lift ≤ −0.02 → conflicting    (needs the pick to FAIL)
 *   lift ≥ +0.02                → reinforcing
 *   else                        → independent
 * A conditional of exactly 0 is legitimate (leg mutually exclusive with the pick).
 * Sort: reinforcing → entailed → independent → conflicting.
 * Honesty: the pick is never its own leg; entailed legs are already implied;
 * correlated legs are ONE position, not several; the spread is never more
 * reliable than the price it conditions on.
 */

const { settles, priceFromGrid, MARKET_KEYS } = require("./matchGrid");

const LEG_LABELS = {
  "1x2:home": "Home win (1)",
  "1x2:draw": "Draw (X)",
  "1x2:away": "Away win (2)",
  "dc:1X": "Double chance 1X (home or draw)",
  "dc:X2": "Double chance X2 (away or draw)",
  "dc:12": "Double chance 12 (no draw)",
  "ou:2.5:over": "Over 2.5 goals",
  "ou:2.5:under": "Under 2.5 goals",
  "btts:yes": "Both teams to score — Yes",
  "btts:no": "Both teams to score — No",
  "ah:home:+1.5": "Home +1.5 handicap",
  "ah:home:+2.0": "Home +2.0 handicap",
  "ah:away:+1.5": "Away +1.5 handicap",
  "ah:away:+2.0": "Away +2.0 handicap",
  "tt:home:3.5:over": "Home 4+ goals (team total)",
  "tt:home:3.5:under": "Home 0–3 goals (team total)",
  "tt:away:3.5:over": "Away 4+ goals (team total)",
  "tt:away:3.5:under": "Away 0–3 goals (team total)",
};

const SORT_ORDER = { reinforcing: 0, entailed: 1, independent: 2, conflicting: 3 };

function jointMass(grid, pickKey, legKey) {
  let mass = 0;
  for (let x = 0; x < 10; x++) {
    for (let y = 0; y < 10; y++) {
      if (settles(pickKey, x, y) && settles(legKey, x, y)) mass += grid[x][y];
    }
  }
  return mass;
}

function classifyLeg({ joint, pickMass, standalone }) {
  const conditional = pickMass > 0 ? joint / pickMass : 0;
  const lift = conditional - standalone;
  let cls;
  if (Math.abs(joint - pickMass) <= 1e-9) cls = "entailed";
  else if (conditional <= 1e-12 || lift <= -0.02) cls = "conflicting";
  else if (lift >= 0.02) cls = "reinforcing";
  else cls = "independent";
  return { conditional, lift, cls };
}

/**
 * Build the coverage spread for a pick. The pick leg itself is excluded.
 * `pickKey` must be a market key from matchGrid (map picks with pickToMarketKey).
 * Returns legs sorted reinforcing→entailed→independent→conflicting.
 */
function coverageSpread(grid, pickKey, opts = {}) {
  const pickMass = priceFromGrid(grid, pickKey);
  const legs = [];
  for (const key of MARKET_KEYS) {
    if (key === pickKey) continue; // never its own leg
    const standalone = priceFromGrid(grid, key);
    const joint = jointMass(grid, pickKey, key);
    const { conditional, lift, cls } = classifyLeg({ joint, pickMass, standalone });
    legs.push({
      key,
      label: LEG_LABELS[key] || key,
      prob: standalone,
      conditional,
      lift,
      cls,
      // entailed legs are already implied by the pick — buying them is paying twice
      ...(cls === "entailed" ? { implied_by_pick: true } : {}),
    });
  }
  legs.sort((a, b) => SORT_ORDER[a.cls] - SORT_ORDER[b.cls] || b.lift - a.lift);
  return {
    pick_key: pickKey,
    pick_mass: pickMass,
    legs,
    notes: [
      "Conditional on the pick being correct — the spread inherits the pick's error bars.",
      "Correlated legs are ONE position, not several; there is no extra value here.",
      "Entailed legs are already implied by the pick — buying them is paying twice for one opinion.",
    ],
  };
}

/**
 * Map a prediction pick onto a settles() market key. Returns null when the pick
 * is not a scoreline market (corners/cards) — no coverage section, honestly.
 */
function pickToMarketKey(pred) {
  if (!pred) return null;
  const mkt = pred.market_type;
  const pick = String(pred.pick_selection || "");
  const low = pick.toLowerCase();
  if (mkt === "GOALS") return "ou:2.5:over";
  if (mkt === "BTTS") return "btts:yes";
  if (mkt === "STREAK_WIN") {
    const hTeam = String(pred.home_team || "").toLowerCase();
    const aTeam = String(pred.away_team || "").toLowerCase();
    const pickLow = low;
    const homeHint = hTeam && pickLow.includes(hTeam);
    const awayHint = aTeam && pickLow.includes(aTeam);
    if (homeHint && !awayHint) return "1x2:home";
    if (awayHint && !homeHint) return "1x2:away";
    // Fall back to profile focus side if encoded via side field elsewhere
    if (pred.side === "home") return "1x2:home";
    if (pred.side === "away") return "1x2:away";
    return null;
  }
  if (mkt === "FADE") {
    const hTeam = String(pred.home_team || "").toLowerCase();
    const aTeam = String(pred.away_team || "").toLowerCase();
    // Which side is the big/chalk team? The fade opposes it.
    let oppSide = null;
    if (hTeam && aTeam) {
      const hIn = low.includes(hTeam);
      const aIn = low.includes(aTeam);
      // The pick string mentions BOTH teams (e.g. "AVOID X Win → Y ...").
      // The side AFTER "→" is the opp we back.
      const arrow = low.split("→");
      if (arrow.length > 1) {
        const tail = arrow[arrow.length - 1];
        if (aTeam && tail.includes(aTeam)) oppSide = "away";
        else if (hTeam && tail.includes(hTeam)) oppSide = "home";
      } else if (aIn && !hIn) oppSide = "away";
      else if (hIn && !aIn) oppSide = "home";
    }
    if (low.includes("double chance")) {
      if (oppSide === "away") return "dc:X2";
      if (oppSide === "home") return "dc:1X";
      return null;
    }
    const lineM = low.match(/\+(\d+(?:\.\d+)?)\s*handicap/) || low.match(/handicap[^\d]*\+(\d+(?:\.\d+)?)/);
    if (lineM && oppSide) {
      const line = Number(lineM[1]);
      const lineStr = line === 2 ? "+2.0" : "+1.5";
      return `ah:${oppSide}:${lineStr}`;
    }
    return null;
  }
  return null;
}

module.exports = { coverageSpread, pickToMarketKey, jointMass, classifyLeg, LEG_LABELS };
