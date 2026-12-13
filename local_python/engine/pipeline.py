"""
End-to-End Weekly Prediction Drop & Live Pre-Stake Refresh Pipeline.
"""

import asyncio
from datetime import datetime, timedelta, timezone
from typing import Dict, List, Any, Optional
import aiohttp

from .knowledge_base import (
    KB_META,
    WEEKLY_DROPS,
    STAT_CATEGORIES,
    TEAM_PROFILES,
    LEAGUE_MACRO_PROFILES,
    match_team_profile,
    resolve_current_drop,
    drop_status_for,
)
from .live_data import fetch_live_week_fixtures
from . import ratings_overlay as _ratings_overlay
from .sentiment_engine import fetch_team_news_rss, fetch_absence_news_rss
from .quant_model import evaluate_fixture_prediction
from .snapshot_store import (
    get_latest_snapshot,
    get_snapshot_count,
    save_snapshot,
    build_opening_baseline_from_live,
    compute_recent_hours_deltas,
)


MAX_WINDOW_DAYS = 10


def resolve_week_window(week_id: str, custom_start: Optional[str] = None, custom_end: Optional[str] = None) -> Dict[str, Any]:
    if custom_start and custom_end:
        try:
            start = datetime.strptime(custom_start, "%Y-%m-%d")
            end = datetime.strptime(custom_end, "%Y-%m-%d")
        except (ValueError, TypeError):
            raise ValueError("start_date and end_date must be valid YYYY-MM-DD dates.")
        if end < start:
            raise ValueError("end_date must be on or after start_date.")
        truncated = False
        max_end = start + timedelta(days=MAX_WINDOW_DAYS - 1)
        if end > max_end:
            end = max_end
            truncated = True
        start_s, end_s = start.strftime("%Y-%m-%d"), end.strftime("%Y-%m-%d")
        week: Dict[str, Any] = {
            "week_id": f"CUSTOM-{custom_start}",
            "label": f"Custom Matchweek · {custom_start} to {end_s}",
            "short_label": f"{custom_start} → {end_s}",
            "start_date": start_s,
            "end_date": end_s,
            "status": "CUSTOM"
        }
        if truncated:
            week["window_truncated"] = True
            week["window_note"] = f"Window capped at {MAX_WINDOW_DAYS} days ({start_s} → {end_s})."
        return week
    for w in WEEKLY_DROPS:
        if w["week_id"] == week_id:
            return w
    return resolve_current_drop()


async def generate_or_refresh_week(
    week_id: str,
    force_refresh: bool = False,
    custom_start: Optional[str] = None,
    custom_end: Optional[str] = None
) -> Dict[str, Any]:
    """
    Generate or live-refresh the ranked predictions for a Weekly Drop.
    When force_refresh=False and a recent LIVE snapshot exists in SQLite, returns fast cached state
    annotated with deltas. When force_refresh=True (user clicked 'Refresh Pre-Stake Intel'),
    re-polls live ESPN scoreboard/odds + live Google News RSS headlines and logs a new snapshot!
    """
    week_meta = resolve_week_window(week_id, custom_start, custom_end)
    wid = week_meta["week_id"]

    existing_live = get_latest_snapshot(wid, "LIVE")
    existing_base = get_latest_snapshot(wid, "OPENING_DROP")

    if existing_live and not force_refresh:
        current_preds = existing_live["predictions"]
        base_preds = existing_base["predictions"] if existing_base else build_opening_baseline_from_live(current_preds)
        delta_report = compute_recent_hours_deltas(base_preds, current_preds, current_preds)
        return _format_response(
            week_meta=week_meta,
            predictions=current_preds,
            delta_report=delta_report,
            last_updated_utc=existing_live["created_utc"],
            refresh_count=get_snapshot_count(wid),
            was_live_refreshed=False
        )

    # Fetch live fixtures & market odds across 20 leagues
    fixtures = await fetch_live_week_fixtures(week_meta["start_date"], week_meta["end_date"])
    # Rolling-strength overlay — refreshed by the Vercel cron. Best-effort: absent or
    # stale ⇒ the curated snapshot stands (reported in the drawer as such).
    overlay = _ratings_overlay.read_ratings_overlay()

    # Concurrently fetch live RSS news sentiment for all matched fixtures
    sem = asyncio.Semaphore(14)
    headers = {"User-Agent": "Mozilla/5.0 (X11; Linux x86_64) Chrome/126.0 Safari/537.36"}

    async with aiohttp.ClientSession(headers=headers) as session:
        async def _eval_one(fx: Dict[str, Any]) -> Dict[str, Any]:
            # Determine primary category & focus team for targeted news query
            h_prof = fx.get("home_profile")
            a_prof = fx.get("away_profile")
            lg_macro = fx.get("league_macro")
            if h_prof:
                cat_id = h_prof["categories"][0]
                focus = h_prof["canonical"]
                opp = fx["away_team"]
                opp_first = (opp.split() or [""])[0]
                query = f'"{focus}" "{opp_first}"'
            elif a_prof:
                cat_id = a_prof["categories"][0]
                focus = a_prof["canonical"]
                opp = fx["home_team"]
                opp_first = (opp.split() or [""])[0]
                query = f'"{focus}" "{opp_first}"'
            else:
                cat_id = lg_macro["category"] if lg_macro else "HIGH_CARDS_LEAGUE"
                focus = fx["home_team"]
                opp = fx["away_team"]
                query = f'"{fx["home_team"]}" "{fx["away_team"]}"'

            async with sem:
                sent_bundle, absence = await asyncio.gather(
                    fetch_team_news_rss(
                        session=session,
                        query=query,
                        category_id=cat_id,
                        focus_team=focus,
                        opponent_team=opp,
                        max_items=3
                    ),
                    fetch_absence_news_rss(session=session, home_team=fx["home_team"], away_team=fx["away_team"]),
                )
            sent_bundle["absence_headlines"] = absence["headlines"]
            return evaluate_fixture_prediction(fx, sent_bundle, overlay)

        evaluated = await asyncio.gather(*[_eval_one(fx) for fx in fixtures])

    # Strictly rank individual predictions from Highest Win Likelihood (%) to Lowest!
    evaluated.sort(
        key=lambda p: (-p["win_likelihood_pct"], -p["ev_edge_pct"], p["kickoff_utc"])
    )
    for rank_idx, pred in enumerate(evaluated, start=1):
        pred["rank"] = rank_idx

    # Establish Opening Drop baseline if first time seeing this week
    if not existing_base:
        base_preds = build_opening_baseline_from_live(evaluated)
        save_snapshot(wid, "OPENING_DROP", base_preds)
    else:
        base_preds = existing_base["predictions"]

    prev_preds = existing_live["predictions"] if existing_live else base_preds
    delta_report = compute_recent_hours_deltas(base_preds, prev_preds, evaluated)

    saved_ts = save_snapshot(wid, "LIVE", evaluated)

    # Best-effort mirror to Supabase (never blocks or breaks generation).
    try:
        from engine import supabase_mirror

        supabase_mirror.mirror_predictions(wid, "LIVE", evaluated)
        if not existing_base:
            supabase_mirror.mirror_predictions(wid, "OPENING_DROP", base_preds)
    except Exception as exc:
        print(f"[supabase] mirror_predictions failed (non-fatal): {exc}")

    return _format_response(
        week_meta=week_meta,
        predictions=evaluated,
        delta_report=delta_report,
        last_updated_utc=saved_ts,
        refresh_count=get_snapshot_count(wid),
        was_live_refreshed=True
    )


def _format_response(
    week_meta: Dict[str, str],
    predictions: List[Dict[str, Any]],
    delta_report: Dict[str, Any],
    last_updated_utc: str,
    refresh_count: int,
    was_live_refreshed: bool
) -> Dict[str, Any]:
    total = len(predictions)
    locks_80 = sum(1 for p in predictions if p["win_likelihood_pct"] >= 80.0)
    confluence_cnt = sum(1 for p in predictions if p["has_confluence"])
    avg_prob = round(sum(p["win_likelihood_pct"] for p in predictions) / total, 1) if total else 0.0
    pos_ev_preds = [p for p in predictions if p["ev_edge_pct"] > 0]
    avg_ev = round(sum(p["ev_edge_pct"] for p in pos_ev_preds) / len(pos_ev_preds), 1) if pos_ev_preds else 0.0

    # Category counts for quick filter pills
    cat_counts: Dict[str, int] = {}
    for p in predictions:
        cid = p["category_id"]
        cat_counts[cid] = cat_counts.get(cid, 0) + 1

    return {
        "week": {**week_meta, "status": drop_status_for(week_meta)},
        "current_week_id": resolve_current_drop()["week_id"],
        "last_updated_utc": last_updated_utc,
        "refresh_count": max(1, refresh_count - 1),
        "was_live_refreshed": was_live_refreshed,
        "data_as_of": KB_META["as_of"],
        "odds_disclaimer": KB_META["disclaimer"],
        "kpis": {
            "total_ranked_picks": total,
            "elite_locks_80plus": locks_80,
            "double_confluence_count": confluence_cnt,
            "avg_win_likelihood_pct": avg_prob,
            "avg_positive_ev_pct": avg_ev,
        },
        "category_counts": cat_counts,
        "recent_hours_intel": delta_report,
        "predictions": predictions,
    }


async def evaluate_custom_match(payload: Dict[str, Any]) -> Dict[str, Any]:
    """
    On-demand evaluator for any custom match in the remainder of the season.
    """
    home_team = (payload.get("home_team") or "").strip()
    away_team = (payload.get("away_team") or "").strip()
    league_code = payload.get("league_code") or "eng.1"
    custom_odds = payload.get("custom_odds")

    h_prof = match_team_profile(home_team)
    a_prof = match_team_profile(away_team)
    lg_macro = LEAGUE_MACRO_PROFILES.get(league_code)

    # If neither team nor league is in the 7 categories, attach a baseline tactical wrapper
    if not (h_prof or a_prof or lg_macro):
        lg_macro = {
            "league_code": league_code,
            "league_name": payload.get("league_name") or "Custom Fixture Analysis",
            "country_flag": "⚽",
            "category": "PLENTY_CORNERS_LEAGUE",
            "season_hit_rate": 0.70,
            "avg_cards_per_game": 4.2,
            "avg_corners_per_game": 10.0,
            "tactical_note": "Custom fixture evaluated using baseline Poisson/Negative Binomial priors + live news sentiment."
        }

    m_odds: Dict[str, Any] = {"ou_line": float(payload.get("ou_line") or 2.5)}
    if custom_odds:
        try:
            val = float(custom_odds)
            if val > 1.01:
                m_odds["home_curr"] = val
                m_odds["over_curr"] = val
        except ValueError:
            pass

    fx = {
        "event_id": f"custom-{home_team[:4].lower()}-{away_team[:4].lower()}",
        "kickoff_utc": datetime.now(timezone.utc).strftime("%Y-%m-%dT19:00:00Z"),
        "league_code": league_code,
        "league_name": (lg_macro or {}).get("league_name") or (h_prof or a_prof or {}).get("league_name", "League Fixture"),
        "home_team": home_team,
        "away_team": away_team,
        "home_logo": "",
        "away_logo": "",
        "home_form": payload.get("home_form") or "WWDWW",
        "away_form": payload.get("away_form") or "WLDWL",
        "home_record": "",
        "away_record": "",
        "status_state": "pre",
        "status_desc": "Custom Lab",
        "venue": "Upcoming Matchday",
        "home_profile": h_prof,
        "away_profile": a_prof,
        "league_macro": lg_macro,
        "market_odds": m_odds,
    }

    headers = {"User-Agent": "Mozilla/5.0"}
    async with aiohttp.ClientSession(headers=headers) as session:
        cat_id = (
            h_prof["categories"][0] if h_prof else
            (a_prof["categories"][0] if a_prof else lg_macro["category"])
        )
        sent, absence = await asyncio.gather(
            fetch_team_news_rss(
                session=session,
                query=f'"{home_team}" "{away_team}"',
                category_id=cat_id,
                focus_team=home_team,
                opponent_team=away_team,
                max_items=3
            ),
            fetch_absence_news_rss(session=session, home_team=home_team, away_team=away_team),
        )
        sent["absence_headlines"] = absence["headlines"]

    pred = evaluate_fixture_prediction(fx, sent, _ratings_overlay.read_ratings_overlay())
    if custom_odds:
        try:
            c_val = float(custom_odds)
            if c_val > 1.01:
                pred["odds"]["best_odds"] = round(c_val, 2)
                pred["odds"]["best_bookmaker"] = payload.get("bookmaker") or "Your Bookie"
                pred["ev_edge_pct"] = round(((pred["win_likelihood_pct"] / 100.0) * c_val - 1.0) * 100.0, 1)
        except ValueError:
            pass
    pred["rank"] = 1
    return pred
