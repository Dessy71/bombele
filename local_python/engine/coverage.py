"""§6 Coverage spread — implied companion markets (Python mirror of lib/coverage.js).
Lift-driven classification (never the raw conditional); pick is never its own leg;
correlated legs are ONE position. Brute-force recomputation must match coverage_spread."""

from .match_grid import settles, price_from_grid, MARKET_KEYS, CHILD_MARKET_KEYS
import re

GRID_SIZE = 10
ENTAIL_ABS_TOL = 1e-9

LEG_LABELS = {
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
}

CHILD_LEG_LABELS = {
    "ou:0.5:over": "Over 0.5 goals (at least one goal)",
    "ou:0.5:under": "Under 0.5 goals (0-0)",
    "ou:1.5:over": "Over 1.5 goals",
    "ou:1.5:under": "Under 1.5 goals (0 or 1)",
    "tt:home:0.5:over": "Home to score (1+)",
    "tt:home:0.5:under": "Home fails to score",
    "tt:away:0.5:over": "Away to score (1+)",
    "tt:away:0.5:under": "Away fails to score",
}
ALL_LEG_LABELS = {**LEG_LABELS, **CHILD_LEG_LABELS}

SORT_ORDER = {"reinforcing": 0, "entailed": 1, "independent": 2, "conflicting": 3}


def joint_mass(grid, pick_key, leg_key):
    mass = 0.0
    for x in range(GRID_SIZE):
        for y in range(GRID_SIZE):
            if settles(pick_key, x, y) and settles(leg_key, x, y):
                mass += grid[x][y]
    return mass


def classify_leg(joint, pick_mass, standalone):
    conditional = joint / pick_mass if pick_mass > 0 else 0.0
    lift = conditional - standalone
    if abs(joint - pick_mass) <= 1e-9:
        cls = "entailed"
    elif conditional <= 1e-12 or lift <= -0.02:
        cls = "conflicting"
    elif lift >= 0.02:
        cls = "reinforcing"
    else:
        cls = "independent"
    return {"conditional": conditional, "lift": lift, "cls": cls}


def coverage_spread(grid, pick_key):
    pick_mass = price_from_grid(grid, pick_key)
    legs = []
    for key in MARKET_KEYS:
        if key == pick_key:
            continue
        standalone = price_from_grid(grid, key)
        joint = joint_mass(grid, pick_key, key)
        res = classify_leg(joint, pick_mass, standalone)
        leg = {
            "key": key,
            "label": LEG_LABELS.get(key, key),
            "prob": standalone,
            "conditional": res["conditional"],
            "lift": res["lift"],
            "cls": res["cls"],
        }
        if res["cls"] == "entailed":
            leg["implied_by_pick"] = True
        legs.append(leg)
    legs.sort(key=lambda l: (SORT_ORDER[l["cls"]], -l["lift"]))
    return {
        "pick_key": pick_key,
        "pick_mass": pick_mass,
        "legs": legs,
        "notes": [
            "Conditional on the pick being correct — the spread inherits the pick's error bars.",
            "Correlated legs are ONE position, not several; there is no extra value here.",
            "Entailed legs are already implied by the pick — buying them is paying twice for one opinion.",
        ],
    }


def children_spread(grid, pick_key):
    """Children markets — the SUBSET markets of a pick.

    A leg is a child of the pick iff every scoreline the pick settles on is also
    a settling scoreline of the leg (joint mass == pick mass, within tolerance).
    Child ⇏ pick: a child can hit while the pick misses (2:0 on a BTTS Yes pick).
    Only ENTAILMENTS are children — a 90% conditional is NOT enough. Candidates =
    MARKET_KEYS ∪ CHILD_MARKET_KEYS. Deterministic (prob desc, then key asc).
    """
    pick_mass = price_from_grid(grid, pick_key)
    legs = []
    if pick_mass > 0:
        for key in [*MARKET_KEYS, *CHILD_MARKET_KEYS]:
            if key == pick_key:
                continue
            joint = joint_mass(grid, pick_key, key)
            if abs(joint - pick_mass) <= ENTAIL_ABS_TOL:
                legs.append({
                    "key": key,
                    "label": ALL_LEG_LABELS.get(key, key),
                    "prob": price_from_grid(grid, key),
                    "conditional": joint / pick_mass if pick_mass > 0 else 1.0,
                    "cls": "entailed",
                    "implied_by_pick": True,
                })
    legs.sort(key=lambda l: (-l["prob"], l["key"]))
    return {
        "pick_key": pick_key,
        "pick_mass": pick_mass,
        "legs": legs,
        "notes": [
            "Children settle on a SUBSET of the pick's scorelines — all of them hit if the pick hits.",
            "A child can hit while the pick misses — subsets are lower-priced, never free value.",
            "One correlated position, not several; children carry no information beyond the pick.",
            "Conditional on the model grid, which is not yet validated on real historical results.",
        ],
    }


def pick_to_market_key(pred):
    if not pred:
        return None
    mkt = pred.get("market_type")
    pick = str(pred.get("pick_selection") or "")
    low = pick.lower()
    if mkt == "GOALS":
        return "ou:2.5:over"
    if mkt == "BTTS":
        return "btts:yes"
    if mkt == "STREAK_WIN":
        h_team = str(pred.get("home_team") or "").lower()
        a_team = str(pred.get("away_team") or "").lower()
        home_hint = bool(h_team) and h_team in low
        away_hint = bool(a_team) and a_team in low
        if home_hint and not away_hint:
            return "1x2:home"
        if away_hint and not home_hint:
            return "1x2:away"
        if pred.get("side") == "home":
            return "1x2:home"
        if pred.get("side") == "away":
            return "1x2:away"
        return None
    if mkt == "FADE":
        h_team = str(pred.get("home_team") or "").lower()
        a_team = str(pred.get("away_team") or "").lower()
        opp_side = None
        if h_team and a_team:
            arrow = low.split("→")
            tail = arrow[-1] if len(arrow) > 1 else low
            if a_team and a_team in tail:
                opp_side = "away"
            elif h_team and h_team in tail:
                opp_side = "home"
            elif a_team in low and h_team not in low:
                opp_side = "away"
            elif h_team in low and a_team not in low:
                opp_side = "home"
        if "double chance" in low:
            if opp_side == "away":
                return "dc:X2"
            if opp_side == "home":
                return "dc:1X"
            return None
        m = re.search(r"\+(\d+(?:\.\d+)?)\s*handicap", low) or re.search(r"handicap[^\d]*\+(\d+(?:\.\d+)?)", low)
        if m and opp_side:
            line = float(m.group(1))
            return f"ah:{opp_side}:+{int(line)}.0" if line == int(line) else f"ah:{opp_side}:+{line}"
        return None
    return None
