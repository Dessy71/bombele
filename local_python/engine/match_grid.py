"""
One-matrix scoreline engine (Dixon–Coles) — Python mirror of lib/matchGrid.js.
See the JS module for the full design notes (Layer 1–5, anti-drift contract).
Every goal-market price is derived by summing over the SAME joint matrix;
settles() is the single settlement implementation used by BOTH pricing and
grading (engine/grader.py requires it), so a pricing bug cannot hide behind a
matching grading bug.
"""

import math
import re

GRID_SIZE = 10
RHO = -0.06
HOME_GOAL_FACTOR = 1.13
SHRINK_BASE = 0.72
ELO_HOME_ADV = 55
ELO_K = 24
ELO_INITIAL = 1500
ELO_SEED_SPREAD = 200
SENTIMENT_DRIFT = 0.05
LAMBDA_MIN = 0.25
LAMBDA_MAX = 4.5


def _clamp(v, lo, hi):
    return max(lo, min(hi, v))


def poisson_pmf(k, lam):
    l = _clamp(lam, LAMBDA_MIN, LAMBDA_MAX)
    return math.exp(-l + k * math.log(l) - math.lgamma(k + 1))


def _tau(x, y, lam_h, lam_a, rho):
    if x == 0 and y == 0:
        return 1 - lam_h * lam_a * rho
    if x == 0 and y == 1:
        return 1 + lam_h * rho
    if x == 1 and y == 0:
        return 1 + lam_a * rho
    if x == 1 and y == 1:
        return 1 - rho
    return 1.0


def build_grid(lam_h, lam_a, rho=RHO):
    l_h = _clamp(lam_h, LAMBDA_MIN, LAMBDA_MAX)
    l_a = _clamp(lam_a, LAMBDA_MIN, LAMBDA_MAX)
    grid = []
    mass = 0.0
    for x in range(GRID_SIZE):
        row = []
        for y in range(GRID_SIZE):
            p = poisson_pmf(x, l_h) * poisson_pmf(y, l_a) * _tau(x, y, l_h, l_a, rho)
            row.append(p)
            mass += p
        grid.append(row)
    for x in range(GRID_SIZE):
        for y in range(GRID_SIZE):
            grid[x][y] /= mass
    return grid


_OU_RE = re.compile(r"^ou:(\d+(?:\.\d+)?):(over|under)$")
_AH_RE = re.compile(r"^ah:(home|away):\+(\d+)(?:\.(\d+))?$")
_TT_RE = re.compile(r"^tt:(home|away):(\d+(?:\.\d+)?):(over|under)$")
_CS_RE = re.compile(r"^cs:(\d+):(\d+)$")


def settles(market_key, home_score, away_score):
    """THE settlement function. One implementation, pricing AND grading."""
    hs = float(home_score)
    as_ = float(away_score)
    if math.isnan(hs) or math.isnan(as_):
        raise ValueError(f"settles: non-numeric scoreline {home_score}-{away_score}")
    if market_key == "1x2:home":
        return hs > as_
    if market_key == "1x2:away":
        return as_ > hs
    if market_key == "1x2:draw":
        return hs == as_
    if market_key == "dc:1X":
        return hs >= as_
    if market_key == "dc:X2":
        return as_ >= hs
    if market_key == "dc:12":
        return hs != as_
    ou = _OU_RE.match(market_key)
    if ou:
        line = float(ou.group(1))
        total = hs + as_
        return total > line if ou.group(2) == "over" else total < line
    if market_key == "btts:yes":
        return hs >= 1 and as_ >= 1
    if market_key == "btts:no":
        return hs == 0 or as_ == 0
    ah = _AH_RE.match(market_key)
    if ah:
        line = float(f"{ah.group(2)}.{ah.group(3)}" if ah.group(3) else ah.group(2))
        return hs + line > as_ if ah.group(1) == "home" else as_ + line > hs
    tt = _TT_RE.match(market_key)
    if tt:
        goals = hs if tt.group(1) == "home" else as_
        return goals > float(tt.group(2)) if tt.group(3) == "over" else goals < float(tt.group(2))
    cs = _CS_RE.match(market_key)
    if cs:
        return hs == float(cs.group(1)) and as_ == float(cs.group(2))
    raise ValueError(f'settles: unknown market key "{market_key}"')


def price_from_grid(grid, market_key):
    p = 0.0
    for x in range(GRID_SIZE):
        for y in range(GRID_SIZE):
            if settles(market_key, x, y):
                p += grid[x][y]
    return p


MARKET_KEYS = [
    "1x2:home", "1x2:draw", "1x2:away",
    "dc:1X", "dc:X2", "dc:12",
    "ou:2.5:over", "ou:2.5:under",
    "btts:yes", "btts:no",
    "ah:home:+1.5", "ah:home:+2.0", "ah:away:+1.5", "ah:away:+2.0",
    "tt:home:3.5:over", "tt:home:3.5:under", "tt:away:3.5:over", "tt:away:3.5:under",
]

# Subset ("children") markets — never pickable, settleable from the same grid so
# the card can show which companion markets are entailed by a pick. Kept OUT of
# MARKET_KEYS: pricing payload telemetry stays as specced.
CHILD_MARKET_KEYS = [
    "ou:0.5:over", "ou:0.5:under",
    "ou:1.5:over", "ou:1.5:under",
    "tt:home:0.5:over", "tt:home:0.5:under",
    "tt:away:0.5:over", "tt:away:0.5:under",
]


def _expected_goals(grid, side):
    mu = 0.0
    for x in range(GRID_SIZE):
        for y in range(GRID_SIZE):
            mu += (x if side == "home" else y) * grid[x][y]
    return mu


def markets_for(grid):
    out = {key: price_from_grid(grid, key) for key in MARKET_KEYS}
    out["expected_goals_home"] = _expected_goals(grid, "home")
    out["expected_goals_away"] = _expected_goals(grid, "away")
    out["grid_mass"] = sum(sum(row) for row in grid)
    return out


def effective_shrink(n, base=SHRINK_BASE):
    games = float(n or 0)
    if games <= 0:
        return 0.35
    if games < 4:
        return 0.4
    if games < 8:
        return min(base, 0.55)
    return base


def attack_defence(goals_for, goals_against, games, league_avg_per_team, base=SHRINK_BASE):
    n = max(1.0, float(games or 1))
    avg = max(0.4, float(league_avg_per_team or 1.35))
    shrink = effective_shrink(n, base)
    return {
        "attack": round(shrink * (float(goals_for) / n / avg) + (1 - shrink), 4),
        "defence": round(shrink * (float(goals_against) / n / avg) + (1 - shrink), 4),
        "shrink": shrink,
        "n": n,
    }


def elo_expected(home_rating, away_rating, home_adv=ELO_HOME_ADV):
    return 1.0 / (1.0 + 10.0 ** ((away_rating - (home_rating + home_adv)) / 400.0))


def elo_update(home_rating, away_rating, home_score, away_score, home_adv=ELO_HOME_ADV, k=ELO_K):
    hs = float(home_score)
    as_ = float(away_score)
    if math.isnan(hs) or math.isnan(as_):
        return None
    expected = elo_expected(home_rating, away_rating, home_adv)
    actual = 1.0 if hs > as_ else (0.5 if hs == as_ else 0.0)
    margin = abs(hs - as_)
    margin_multiplier = math.log(margin + 1) + 1.0
    delta = k * margin_multiplier * (actual - expected)
    return {
        "home": round(home_rating + delta),
        "away": round(away_rating - delta),
        "delta": round(delta, 2),
        "margin_multiplier": round(margin_multiplier, 4),
        "expected_home": round(expected, 4),
    }


def build_ratings(results, seed=None, home_adv=ELO_HOME_ADV, k=ELO_K):
    seed = seed or (lambda team: ELO_INITIAL)
    ratings = {}
    for ev in sorted(results, key=lambda e: e.get("kickoff_utc") or ""):
        h, a = (ev.get("home_team") or "").strip(), (ev.get("away_team") or "").strip()
        if not h or not a:
            continue
        if h not in ratings:
            ratings[h] = seed(h)
        if a not in ratings:
            ratings[a] = seed(a)
        upd = elo_update(ratings[h], ratings[a], ev.get("home_score"), ev.get("away_score"), home_adv, k)
        if upd:
            ratings[h], ratings[a] = upd["home"], upd["away"]
    return ratings


def analyze_match(input_):
    o = input_ or {}
    lam_h, lam_a = o.get("lambda_home"), o.get("lambda_away")
    if lam_h is None or lam_a is None:
        league_avg = max(0.4, float(o.get("league_avg_per_team") or 1.35))
        lam_h = league_avg * o.get("attack_home", 1.0) * o.get("defence_away", 1.0) * HOME_GOAL_FACTOR
        lam_a = league_avg * o.get("attack_away", 1.0) * o.get("defence_home", 1.0) / HOME_GOAL_FACTOR
    lam_h = _clamp(float(lam_h or 1.3), LAMBDA_MIN, LAMBDA_MAX)
    lam_a = _clamp(float(lam_a or 1.1), LAMBDA_MIN, LAMBDA_MAX)

    elo_used = False
    p_home_elo = None
    ratings = o.get("ratings")
    if ratings and ratings.get("home") is not None and ratings.get("away") is not None:
        p_home_elo = elo_expected(ratings["home"], ratings["away"], o.get("elo_home_adv", ELO_HOME_ADV))
        elo_ratio = 0.5 + (p_home_elo - 0.5) * 0.9
        total = lam_h + lam_a
        lam_h = 0.75 * lam_h + 0.25 * total * elo_ratio
        lam_a = 0.75 * lam_a + 0.25 * total * (1 - elo_ratio)
        elo_used = True

    if not o.get("exclude_layers"):
        avail = o.get("availability") or {}
        h_p = _clamp(float(avail.get("home_pressure") or 0.0), 0.0, 1.0)
        a_p = _clamp(float(avail.get("away_pressure") or 0.0), 0.0, 1.0)
        lam_h *= 1 - 0.28 * h_p
        lam_a *= 1 - 0.28 * a_p
        sent = o.get("sentiment") or {}
        s_h = _clamp(float(sent.get("home") or 0.0), -1.0, 1.0)
        s_a = _clamp(float(sent.get("away") or 0.0), -1.0, 1.0)
        diff = (s_h - s_a) * SENTIMENT_DRIFT
        lam_h *= 1 + diff
        lam_a *= 1 - diff

    lam_h = _clamp(lam_h, LAMBDA_MIN, LAMBDA_MAX)
    lam_a = _clamp(lam_a, LAMBDA_MIN, LAMBDA_MAX)
    grid = build_grid(lam_h, lam_a, RHO)
    return {
        "lambda_home": round(lam_h, 4),
        "lambda_away": round(lam_a, 4),
        "rho": RHO,
        "elo_used": elo_used,
        "elo_p_home": None if p_home_elo is None else round(p_home_elo, 4),
        "exclude_layers": bool(o.get("exclude_layers")),
        "markets": markets_for(grid),
        "grid": grid,
    }
