"""§6c — MODEL ANALYSIS LANES (Python mirror of lib/modelPicks.js).

The curated premises are the editorial lane. This module adds the model's OWN
opinion, read off the same Dixon–Coles grid that prices everything else on the
card, expressed as two independent sub-picks:

  favourite — argmax over the priced grid universe (MARKET_KEYS): the "most
              likely thing that happens in this game", deterministically.
  value     — argmax EV over ONLY the markets carrying a real, externally
              observed price (market_odds consensus / curated line; the Python
              pipeline has no Odds-API feed, so the_odds_api never appears here —
              the JS deployment prefers it when present). DC / BTTS / handicaps /
              team totals carry no price source at all and are NEVER EV-scored:
              EV against a self-synthesised line would be circular. When nothing
              is priced, or no candidate clears EV > 0, `value` is None and
              `value_reason` says why (a pass is an answer).

Honesty invariants mirror the JS twin exactly — see lib/modelPicks.js.
"""

from .match_grid import price_from_grid, MARKET_KEYS
from .coverage import children_spread, LEG_LABELS

VALUE_KEYS = ["1x2:home", "1x2:draw", "1x2:away", "ou:2.5:over", "ou:2.5:under"]

PRICE_MIN = 1.01
PRICE_MAX = 60.0


def _is_sane_price(n):
    return isinstance(n, (int, float)) and not isinstance(n, bool) and PRICE_MIN <= n <= PRICE_MAX


def _round2(n):
    return round(float(n), 2)


def resolve_price(key, market_odds=None, real_odds=None):
    """Best externally-observed price for `key`, or None (see JS docstring)."""
    mo = market_odds or {}
    ro = real_odds or None

    if key in ("1x2:home", "1x2:draw", "1x2:away"):
        side = key[4:]  # home | draw | away
        if ro and isinstance(ro.get("h2h"), dict):
            best, provider = None, None
            for name, q in ro["h2h"].items():
                try:
                    price = float((q or {}).get(side))
                except (TypeError, ValueError):
                    continue
                if _is_sane_price(price) and (best is None or price > best):
                    best, provider = price, name
            if best is not None:
                return {"decimal": _round2(best), "source": "the_odds_api", "provider": provider}
        field = {"home": "home_curr", "draw": "draw_curr", "away": "away_curr"}[side]
        price = mo.get(field)
        try:
            price = float(price)
        except (TypeError, ValueError):
            price = None
        if _is_sane_price(price):
            return {"decimal": _round2(price), "source": "market_odds",
                    "provider": mo.get("provider") or "Market Consensus"}
        return None

    if key in ("ou:2.5:over", "ou:2.5:under"):
        which = "over" if key.endswith("over") else "under"
        if ro and isinstance(ro.get("totals_2_5"), dict):
            best, provider = None, None
            for name, q in ro["totals_2_5"].items():
                try:
                    price = float((q or {}).get(which))
                except (TypeError, ValueError):
                    continue
                if _is_sane_price(price) and (best is None or price > best):
                    best, provider = price, name
            if best is not None:
                return {"decimal": _round2(best), "source": "the_odds_api", "provider": provider}
        line = mo.get("ou_line")
        try:
            line_ok = line is None or float(line) == 2.5
        except (TypeError, ValueError):
            line_ok = False
        if line_ok:
            price = mo.get("over_curr" if which == "over" else "under_curr")
            try:
                price = float(price)
            except (TypeError, ValueError):
                price = None
            if _is_sane_price(price):
                return {"decimal": _round2(price), "source": "market_odds",
                        "provider": mo.get("provider") or "Market Consensus"}
        return None

    # dc / btts / ah / tt — no price source exists in our feeds. Never scored.
    return None


def _build_sub_pick(key, prob, grid, market_odds, real_odds, curated_key, kind, prescored=None):
    price = prescored["price"] if prescored else resolve_price(key, market_odds, real_odds)
    ev_pct = round((prob * price["decimal"] - 1.0) * 100.0, 1) if price else None
    return {
        "kind": kind,
        "key": key,
        "label": LEG_LABELS.get(key, key),
        "prob": round(float(prob), 4),
        "fair_odds": round(1.0 / prob, 2) if prob > 0 else None,
        "price": price if price else None,
        "ev_pct": ev_pct,
        "coincidence": bool(curated_key) and key == curated_key,
        "children": children_spread(grid, key),
    }


def unavailable(reason=None):
    return {
        "available": False,
        "reason": reason
        or "One-matrix grid unavailable for this fixture — model analysis not shown, never estimated.",
        "favourite": None,
        "value": None,
        "value_reason": None,
        "value_candidates_scored": 0,
        "disclaimer": "The model lanes need the Dixon–Coles grid. When it cannot be built the reason is shown instead of numbers.",
    }


def select_model_picks(grid, market_odds=None, real_odds=None, curated_key=None):
    market_odds = market_odds or {}

    # Favourite: argmax grid mass over the whole priced universe (deterministic tie-break: lower key).
    best_key, best_prob = None, -1.0
    for key in MARKET_KEYS:
        prob = price_from_grid(grid, key)
        if prob > best_prob + 1e-12 or (abs(prob - best_prob) <= 1e-12 and key < best_key):
            best_prob, best_key = prob, key
    favourite = _build_sub_pick(best_key, best_prob, grid, market_odds, real_odds, curated_key, "favourite")

    # Value: argmax EV over markets with a real external price; pass when nothing clears EV > 0.
    candidates = []
    for key in VALUE_KEYS:
        price = resolve_price(key, market_odds, real_odds)
        if not price:
            continue
        prob = price_from_grid(grid, key)
        candidates.append({"key": key, "prob": prob, "price": price, "ev": prob * price["decimal"] - 1.0})
    candidates.sort(key=lambda c: (-c["ev"], c["key"]))

    value = None
    value_reason = None
    if not candidates:
        value_reason = (
            "No 1X2 / O-U 2.5 price available for this fixture — model value not scored "
            "(double chance, BTTS, handicaps and team totals carry no consensus price in our feeds)."
        )
    else:
        best = candidates[0]
        if best["ev"] <= 0:
            value_reason = (
                f"No positive edge at available prices (best candidate: {LEG_LABELS.get(best['key'], best['key'])} — "
                f"EV {best['ev'] * 100:.1f}%). Pass."
            )
        else:
            value = _build_sub_pick(best["key"], best["prob"], grid, market_odds, real_odds,
                                    curated_key, "value", best)

    return {
        "available": True,
        "favourite": favourite,
        "value": value,
        "value_reason": value_reason,
        "value_candidates_scored": len(candidates),
        "disclaimer": (
            "Both model lanes are read off the same unvalidated Dixon–Coles grid the rest of this card uses — "
            "they are correlated views, not independent confirmation, and are not yet graded on real results. "
            "Independent of the curated premises."
        ),
    }
