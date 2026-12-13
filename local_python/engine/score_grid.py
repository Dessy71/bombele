"""§3–§6 — one-matrix analysis + coverage spread for the prediction payload.
Python mirror of the score_grid/coverage assembly in lib/quantEngine.js. Until
the Python grader adopts this, it is display/secondary telemetry in this runtime."""

from typing import Any, Dict, Optional

from .knowledge_base import TEAM_PROFILES
from . import availability, coverage, match_grid

_TEAM_NEWS = availability.load_team_news()
_TEAM_NEWS_BY_CLUB = availability.group_records(_TEAM_NEWS.get("records") or [])


def league_average_goals(league_code: Optional[str]):
    per_team = [((float(p.get("xg_for") or 0) + float(p.get("xg_against") or 0)) / 2.0) for p in TEAM_PROFILES]
    per_team = [v for v in per_team if v > 0]
    if not per_team:
        return {"value": 1.35, "source": "fallback_constant"}
    global_avg = sum(per_team) / len(per_team)
    league = [
        (float(p.get("xg_for") or 0) + float(p.get("xg_against") or 0)) / 2.0
        for p in TEAM_PROFILES
        if p.get("league_code") == league_code
    ]
    league = [v for v in league if v > 0]
    if len(league) >= 2:
        return {"value": round(sum(league) / len(league), 4), "source": "league_profiles"}
    return {"value": round(global_avg, 4), "source": "global_profiles"}


def _clamp_num(v, lo, hi, fallback):
    try:
        n = float(v)
    except (TypeError, ValueError):
        return fallback
    if n != n:
        return fallback
    return max(lo, min(hi, n))


def _parse_event_ms(kickoff):
    from datetime import datetime, timezone
    try:
        s = str(kickoff).replace("Z", "+00:00")
        return datetime.fromisoformat(s).timestamp()
    except Exception:
        return None


def build_score_grid_section(fixture: Dict[str, Any], sentiment_bundle: Optional[Dict[str, Any]], primary_side: Optional[str]):
    h_prof = fixture.get("home_profile")
    a_prof = fixture.get("away_profile")
    if not h_prof and not a_prof:
        return {
            "unavailable": True,
            "reason": "No curated attack/defence data for either club — one-matrix pricing is unavailable, not estimated.",
        }

    avg = league_average_goals(fixture.get("league_code"))
    league_avg = avg["value"]

    def ratings(prof):
        if not prof:
            return None
        games = float(prof.get("sample_games") or 6)
        return match_grid.attack_defence(
            float(prof.get("xg_for") or 0) * games,
            float(prof.get("xg_against") or 0) * games,
            games,
            league_avg,
        )

    h_ratings, a_ratings = ratings(h_prof), ratings(a_prof)

    all_entities = [p["canonical"] for p in TEAM_PROFILES]
    event_ts = _parse_event_ms(fixture.get("kickoff_utc"))
    clubs = list(_TEAM_NEWS_BY_CLUB.keys())
    avail = availability.compute_availability(all_entities, clubs, _TEAM_NEWS_BY_CLUB, event_ts)

    def entity_of(prof, fallback):
        return (prof or {}).get("canonical") or fallback

    home_entity = entity_of(h_prof, fixture.get("home_team"))
    away_entity = entity_of(a_prof, fixture.get("away_team"))
    home_avail = avail["per_entity"].get(home_entity, {"pressure": 0, "multiplier": 1, "covered": False, "unavailable": True})
    away_avail = avail["per_entity"].get(away_entity, {"pressure": 0, "multiplier": 1, "covered": False, "unavailable": True})

    agg = _clamp_num((sentiment_bundle or {}).get("aggregate_sentiment"), -1.0, 1.0, 0.0)
    s_home = agg if primary_side == "home" else 0.0
    s_away = agg if primary_side == "away" else 0.0

    analysis = match_grid.analyze_match({
        "attack_home": h_ratings["attack"] if h_ratings else 1.0,
        "defence_home": h_ratings["defence"] if h_ratings else 1.0,
        "attack_away": a_ratings["attack"] if a_ratings else 1.0,
        "defence_away": a_ratings["defence"] if a_ratings else 1.0,
        "league_avg_per_team": league_avg,
        "ratings": None,  # no published club ratings — collapse to 1500 (spec §1)
        "availability": {"home_pressure": home_avail.get("pressure") or 0.0, "away_pressure": away_avail.get("pressure") or 0.0},
        "sentiment": {"home": s_home, "away": s_away},
    })

    m = analysis["markets"]
    return {
        "unavailable": False,
        "lambda_home": analysis["lambda_home"],
        "lambda_away": analysis["lambda_away"],
        "rho": analysis["rho"],
        "home_advantage_factor": match_grid.HOME_GOAL_FACTOR,
        "elo_used": analysis["elo_used"],
        "league_avg_per_team": league_avg,
        "league_avg_source": avg["source"],
        "attack_home": h_ratings["attack"] if h_ratings else 1.0,
        "defence_home": h_ratings["defence"] if h_ratings else 1.0,
        "attack_away": a_ratings["attack"] if a_ratings else 1.0,
        "defence_away": a_ratings["defence"] if a_ratings else 1.0,
        "shrink_home": h_ratings["shrink"] if h_ratings else None,
        "shrink_away": a_ratings["shrink"] if a_ratings else None,
        "data_source": "curated_xg_profiles",
        "grid_mass": round(m["grid_mass"], 6),
        "markets": {
            "1x2:home": round(m["1x2:home"], 4),
            "1x2:draw": round(m["1x2:draw"], 4),
            "1x2:away": round(m["1x2:away"], 4),
            "dc:1X": round(m["dc:1X"], 4),
            "dc:X2": round(m["dc:X2"], 4),
            "ou:2.5:over": round(m["ou:2.5:over"], 4),
            "ou:2.5:under": round(m["ou:2.5:under"], 4),
            "btts:yes": round(m["btts:yes"], 4),
            "btts:no": round(m["btts:no"], 4),
        },
        "expected_goals_home": round(m["expected_goals_home"], 3),
        "expected_goals_away": round(m["expected_goals_away"], 3),
        "availability": {
            "inert": avail["inert"],
            "coverage": avail["coverage"],
            "mean_pressure": avail["mean_pressure"],
            "home": {"entity": home_entity, **home_avail},
            "away": {"entity": away_entity, **away_avail},
        },
        "sentiment": {
            "home": s_home,
            "away": s_away,
            "drift_pct": round((s_home - s_away) * 0.05 * 100.0, 2),
            "note": "Capped ±5% drift on the side difference — narrative nudges a price, never dominates one.",
        },
        "_grid": analysis["grid"],
    }


def build_coverage_for(score_grid, pred):
    """Coverage spread for the pick, or None (non-scoreline market / unavailable)."""
    if score_grid.get("unavailable") or score_grid.get("_grid") is None:
        return None
    key = coverage.pick_to_market_key(pred)
    if not key:
        return None
    return coverage.coverage_spread(score_grid["_grid"], key)
