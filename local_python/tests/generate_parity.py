"""Cross-engine parity generator (Python side).

Evaluates every case in test/fixtures/parity_cases.json with the local Python
engine and prints the comparable subset of predictions as JSON on stdout.
scripts/parity.js diffs this against the Node engine's output.
"""
import json
import os
import sys

_TESTS_DIR = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(_TESTS_DIR))  # local_python/ on sys.path

from engine.knowledge_base import LEAGUE_MACRO_PROFILES, match_team_profile  # noqa: E402
from engine.quant_model import evaluate_fixture_prediction  # noqa: E402

_CASES_FILE = os.path.normpath(
    os.path.join(_TESTS_DIR, "..", "..", "test", "fixtures", "parity_cases.json")
)


def build_fixture(case):
    h_prof = match_team_profile(case["home_team"])
    a_prof = match_team_profile(case["away_team"])
    macro = LEAGUE_MACRO_PROFILES.get(case["league_code"])
    return {
        "event_id": case["id"],
        "kickoff_utc": case.get("kickoff_utc") or "2026-12-15T15:00:00Z",
        "league_code": case["league_code"],
        "league_name": (macro or h_prof or a_prof or {}).get("league_name", "League Fixture"),
        "home_team": case["home_team"],
        "away_team": case["away_team"],
        "home_logo": "",
        "away_logo": "",
        "home_form": case.get("home_form") or "",
        "away_form": case.get("away_form") or "",
        "home_record": case.get("home_record") or "",
        "away_record": case.get("away_record") or "",
        "home_score": None,
        "away_score": None,
        "status_state": "pre",
        "status_desc": "Scheduled",
        "venue": "",
        "home_profile": h_prof,
        "away_profile": a_prof,
        "league_macro": macro,
        "market_odds": case.get("market_odds") or {},
    }


def _subpick_subset(sub):
    if not sub:
        return None
    price = sub.get("price")
    return {
        "key": sub["key"],
        "prob": sub["prob"],
        "fair_odds": sub["fair_odds"],
        "price": {"decimal": price["decimal"], "source": price["source"]} if price else None,
        "ev_pct": sub["ev_pct"],
        "coincidence": sub["coincidence"],
        "children_legs": ",".join(l["key"] for l in (sub.get("children") or {}).get("legs", [])),
    }


def subset(pred):
    mp = pred.get("model_picks")
    return {
        "category_id": pred["category_id"],
        "category_label": pred["category_label"],
        "pick_selection": pred["pick_selection"],
        "pick_short": pred["pick_short"],
        "market_type": pred["market_type"],
        "tier": pred["tier"],
        "tier_code": pred["tier_code"],
        "has_confluence": pred["has_confluence"],
        "triggered_rules": pred["triggered_rules"],
        "stake_action": pred["stake_action"],
        "stake_action_tone": pred["stake_action_tone"],
        "trap_warning": pred["trap_warning"],
        "win_likelihood_pct": pred["win_likelihood_pct"],
        "ev_edge_pct": pred["ev_edge_pct"],
        "kelly_stake_pct": pred["kelly_stake_pct"],
        "odds": {
            "best_bookmaker": pred["odds"]["best_bookmaker"],
            "best_odds": pred["odds"]["best_odds"],
            "opening_best_odds": pred["odds"]["opening_best_odds"],
            "market_avg_odds": pred["odds"]["market_avg_odds"],
            "best_implied_prob_pct": pred["odds"]["best_implied_prob_pct"],
            "books": pred["odds"]["books"],
            "source": pred["odds"]["source"],
            "estimated": pred["odds"]["estimated"],
        },
        "model_picks": {
            "available": mp["available"],
            "favourite": _subpick_subset(mp.get("favourite")),
            "value": _subpick_subset(mp.get("value")),
            "value_reason": mp.get("value_reason"),
            "value_candidates_scored": mp.get("value_candidates_scored"),
        } if mp else None,
        "breakdown": {
            "empirical_prior_pct": pred["breakdown"]["empirical_prior_pct"],
            "quant_sim_pct": pred["breakdown"]["quant_sim_pct"],
            "confluence_bonus_pct": pred["breakdown"]["confluence_bonus_pct"],
            "form_momentum_adj_pct": pred["breakdown"]["form_momentum_adj_pct"],
            "sentiment_steam_adj_pct": pred["breakdown"]["sentiment_steam_adj_pct"],
            "congestion_note": pred["breakdown"]["congestion_note"],
            "steam_note": pred["breakdown"]["steam_note"],
        },
    }


def main():
    with open(_CASES_FILE, "r", encoding="utf-8") as f:
        cases = json.load(f)

    results = []
    for case in cases:
        sent = case.get("sentiment") or {"aggregate_sentiment": 0.0, "recent_hours_activity": 0, "headlines": []}
        pred = evaluate_fixture_prediction(build_fixture(case), sent)
        results.append({"id": case["id"], "pred": subset(pred)})

    sys.stdout.write(json.dumps(results))


if __name__ == "__main__":
    main()
