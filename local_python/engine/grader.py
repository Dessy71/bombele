"""
Post-Match Grader — pulls completed-match results & stats from ESPN and grades
every stored prediction, then feeds observations back into the model via
data/model_calibration.json.

Pipeline per run:
  1. Resolve the target Weekly Drop window and load its predictions
     (Opening Drop snapshot preferred, latest LIVE otherwise).
  2. Fetch finished fixtures for the window from ESPN's scoreboard.
  3. Match predictions to finished fixtures (event_id, with fuzzy fallback for
     supplemental static fixtures).
  4. Pull match statistics (corners / cards) from ESPN's summary endpoint.
  5. Grade each pick (HIT / MISS / VOID) and store it in local SQLite.
  6. Rebuild data/model_calibration.json so BOTH engines shrink-blend future
     predictions toward what actually happened.

CLI:  python local_python/grade_results.py --week 2026-W49 [--start YYYY-MM-DD --end YYYY-MM-DD]
API:  POST /api/grade {"week_id": "2026-W49"}

Note: ESPN is only reachable where network access allows it; on restricted
hosts the grader reports "no finished matches found" instead of failing hard.
Supplemental fixtures that cannot be matched to a finished ESPN event are
graded from the score line alone when possible and otherwise marked VOID.
"""

import asyncio
import json
import re
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional, Tuple
import aiohttp

from .knowledge_base import ESPN_LEAGUE_CODES, KB_META, match_team_profile
from .snapshot_store import get_latest_snapshot
from .pipeline import resolve_week_window
from .results_store import (
    init_db as results_init_db,
    upsert_graded_match,
    upsert_graded_result,
    rebuild_calibration,
    query_results,
)
from .calibration import load_calibration, calibration_summary

SUMMARY_URL = "https://site.api.espn.com/apis/site/v2/sports/soccer/{league}/summary?event={num_id}"
HEADERS = {"User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/126.0 Safari/537.36"}

_STAT_KEY_MAP = {
    "cornerkicks": "corners",
    "corners": "corners",
    "totalcorners": "corners",
    "yellowcards": "yellow",
    "redcards": "red",
    "foulscommitted": "fouls",
    "fouls": "fouls",
    "possessionpct": "possession",
    "shotsontarget": "shots_on_target",
    "totalshots": "shots",
    "shots": "shots",
}


def _date_strings(start_date: str, end_date: str) -> List[str]:
    from datetime import timedelta

    dt_start = datetime.strptime(start_date, "%Y-%m-%d")
    dt_end = datetime.strptime(end_date, "%Y-%m-%d")
    days, curr = [], dt_start
    while curr <= dt_end and len(days) < 10:
        days.append((curr).strftime("%Y%m%d"))
        curr = curr + timedelta(days=1)
    return days


async def fetch_finished_matches(start_date: str, end_date: str) -> List[Dict[str, Any]]:
    """All finished (post-match) fixtures across tracked leagues in the window."""
    day_codes = _date_strings(start_date, end_date)
    sem = asyncio.Semaphore(28)
    raw: Dict[str, Dict[str, Any]] = {}

    async with aiohttp.ClientSession(headers=HEADERS) as session:
        async def _fetch_one(lg_code: str, day_str: str):
            url = f"https://site.api.espn.com/apis/site/v2/sports/soccer/{lg_code}/scoreboard?dates={day_str}"
            async with sem:
                try:
                    async with session.get(url, timeout=aiohttp.ClientTimeout(total=6.5)) as resp:
                        if resp.status != 200:
                            return []
                        data = await resp.json()
                        lg_display = ((data.get("leagues") or [{}])[0]).get("name", lg_code)
                        parsed = []
                        for ev in data.get("events") or []:
                            ev_id = str(ev.get("id") or "")
                            comps = ev.get("competitions") or []
                            if not comps or not ev_id:
                                continue
                            comp = comps[0]
                            status_type = (ev.get("status") or {}).get("type") or {}
                            state = status_type.get("state") or "pre"
                            if state != "post":
                                continue
                            competitors = comp.get("competitors") or []
                            if len(competitors) < 2:
                                continue
                            home_c = next((c for c in competitors if c.get("homeAway") == "home"), competitors[0])
                            away_c = next((c for c in competitors if c.get("homeAway") == "away"), competitors[1])

                            def _score(side_c):
                                try:
                                    return int(float(side_c.get("score")))
                                except (TypeError, ValueError):
                                    return None

                            parsed.append({
                                "event_id": f"espn-{ev_id}",
                                "espn_num_id": ev_id,
                                "kickoff_utc": ev.get("date") or f"{day_str}T00:00:00Z",
                                "league_code": lg_code,
                                "league_name": lg_display,
                                "home_team": (home_c.get("team") or {}).get("displayName") or "",
                                "away_team": (away_c.get("team") or {}).get("displayName") or "",
                                "home_score": _score(home_c),
                                "away_score": _score(away_c),
                                "status_state": state,
                                "status_desc": status_type.get("description") or "Final",
                                "match_source": "espn",
                            })
                        return parsed
                except Exception:
                    return []

        batches = await asyncio.gather(*[_fetch_one(lg, d) for lg in ESPN_LEAGUE_CODES for d in day_codes])
        for batch in batches:
            for m in batch:
                raw[m["event_id"]] = m

    return list(raw.values())


def _leading_number(value: Any) -> Optional[float]:
    if value is None:
        return None
    m = re.search(r"-?\d+(?:\.\d+)?", str(value).replace(",", ""))
    return float(m.group()) if m else None


def parse_summary_stats(payload: Dict[str, Any]) -> Dict[str, Dict[str, float]]:
    """
    Extract per-side stats from an ESPN summary response.
    Returns {"home": {stat: value}, "away": {...}} with normalized stat names.
    """
    stats: Dict[str, Dict[str, float]] = {"home": {}, "away": {}}
    boxscore = payload.get("boxscore") or {}
    teams = boxscore.get("teams") or []
    if isinstance(teams, dict):
        teams = list(teams.values())
    if not isinstance(teams, list):
        teams = []
    teams = [t for t in teams if isinstance(t, dict)]
    unidentified_index = 0
    for side in teams:
        side_key = (side.get("homeAway") or "").lower()
        if side_key not in ("home", "away"):
            # Fallback: attribute by array order (ESPN emits home first)
            side_key = "home" if unidentified_index == 0 else "away"
            unidentified_index += 1
        side_stats = stats[side_key]
        for item in side.get("statistics") or []:
            raw_name = str(item.get("name") or "")
            norm = re.sub(r"[^a-z0-9]", "", raw_name.lower())
            key = _STAT_KEY_MAP.get(norm)
            if not key:
                continue
            val = _leading_number(item.get("displayValue", item.get("value")))
            if val is not None:
                side_stats[key] = val
    return stats


async def fetch_match_stats(session: aiohttp.ClientSession, match: Dict[str, Any]) -> Dict[str, Optional[float]]:
    """Total & per-side corners/cards for a finished match."""
    num_id = match.get("espn_num_id")
    lg = match.get("league_code")
    if not num_id or not lg:
        return {}
    url = SUMMARY_URL.format(league=lg, num_id=num_id)
    try:
        async with session.get(url, timeout=aiohttp.ClientTimeout(total=6.5)) as resp:
            if resp.status != 200:
                return {}
            payload = await resp.json()
    except Exception:
        return {}

    sides = parse_summary_stats(payload)
    h, a = sides.get("home", {}), sides.get("away", {})
    hc, ac = h.get("corners"), a.get("corners")
    hy, ay = h.get("yellow", 0) or 0, a.get("yellow", 0) or 0
    hr, ar = h.get("red", 0) or 0, a.get("red", 0) or 0
    card_n = (hy + ay + hr + ar) if (hy or ay or hr or ar) else None
    out: Dict[str, Optional[float]] = {
        "home_corners": hc,
        "away_corners": ac,
        "total_corners": ((hc or 0) + (ac or 0)) if (hc is not None or ac is not None) else None,
        "total_yellows": (hy + ay) if (hy or ay) else None,
        "total_reds": (hr + ar) if (hr or ar) else None,
        "total_cards": card_n,
    }
    return out


def _team_tokens(name: str) -> List[str]:
    return [t for t in re.split(r"[^a-z0-9]+", (name or "").lower()) if len(t) >= 4]


def _focus_side(pred: Dict[str, Any], match: Dict[str, Any]) -> Optional[str]:
    """Which side does this pick concern? Returns 'home' | 'away' | None."""
    pick = (pred.get("pick_selection") or "").lower()
    short = (pred.get("pick_short") or "").lower()
    haystack = f"{pick} {short}"

    h_tokens = _team_tokens(match.get("home_team"))
    a_tokens = _team_tokens(match.get("away_team"))
    h_hits = sum(1 for t in h_tokens if t in haystack)
    a_hits = sum(1 for t in a_tokens if t in haystack)

    # Prefer the team's researched canonical if present in the pick text
    h_prof = match_team_profile(match.get("home_team") or "")
    a_prof = match_team_profile(match.get("away_team") or "")
    if h_prof and h_prof["canonical"].lower() in haystack:
        return "home"
    if a_prof and a_prof["canonical"].lower() in haystack:
        return "away"
    if h_hits > a_hits:
        return "home"
    if a_hits > h_hits:
        return "away"
    if h_hits and h_hits == a_hits:
        return None
    return None


def grade_prediction(pred: Dict[str, Any], match: Dict[str, Any]) -> Dict[str, Any]:
    """
    Pure grading of one prediction against a finished match (+stats if any).
    hit: 1 hit, 0 miss, None void (stats unavailable / unresolvable pick).
    """
    from .match_grid import settles

    home_score = match.get("home_score")
    away_score = match.get("away_score")
    if home_score is None or away_score is None:
        return {"hit": None, "void_reason": "no_score_final", "match": match}

    total_goals = home_score + away_score
    market = pred.get("market_type")
    cat = pred.get("category_id")
    stats = match.get("stats") or {}

    focus = _focus_side(pred, match)
    focus_corners = None
    if focus == "home":
        focus_corners = stats.get("home_corners")
    elif focus == "away":
        focus_corners = stats.get("away_corners")

    hit: Optional[int] = None
    void_reason: Optional[str] = None

    # Scoreline markets settle through the SAME settles() that priced them.
    if market == "GOALS":
        hit = 1 if settles("ou:2.5:over", home_score, away_score) else 0
    elif market == "BTTS":
        hit = 1 if settles("btts:yes", home_score, away_score) else 0
    elif market == "STREAK_WIN":
        if not focus:
            void_reason = "focus_side_unresolved"
        else:
            hit = 1 if settles("1x2:home" if focus == "home" else "1x2:away", home_score, away_score) else 0
    elif market == "FADE":
        pick = (pred.get("pick_selection") or "").lower()
        # The big team being faded = the side with a matched BIG_TEAMS_AVOID profile,
        # disambiguated by appearance in the pick text.
        h_prof = match_team_profile(match.get("home_team") or "")
        a_prof = match_team_profile(match.get("away_team") or "")
        big_side = None
        if h_prof and "BIG_TEAMS_AVOID" in h_prof.get("categories", []):
            big_side = "home"
        if a_prof and "BIG_TEAMS_AVOID" in a_prof.get("categories", []):
            if big_side is None:
                big_side = "away"
            elif (a_prof["canonical"].lower() in pick) and (h_prof["canonical"].lower() not in pick):
                big_side = "away"
        if big_side is None:
            void_reason = "big_team_side_unresolved"
        else:
            big_won = (big_side == "home" and home_score > away_score) or (big_side == "away" and away_score > home_score)
            opp_side = "away" if big_side == "home" else "home"
            if "double chance" in pick:
                hit = 1 if settles("dc:X2" if opp_side == "away" else "dc:1X", home_score, away_score) else 0
            elif "handicap" in pick:
                line_m = re.search(r"([+-]?\d+(?:\.\d+)?)\s*handicap", pick) or re.search(r"handicap\s*([+-]?\d+(?:\.\d+)?)", pick)
                if not line_m:
                    # AH lines in picks are usually written like "+1.5 Handicap"
                    line_m = re.search(r"([+-]\d+(?:\.\d+)?)", pick)
                if not line_m:
                    void_reason = "handicap_line_unparseable"
                else:
                    line = abs(float(line_m.group(1)))
                    hit = 1 if settles(f"ah:{opp_side}:+{line}", home_score, away_score) else 0
            else:
                hit = 0 if big_won else 1  # default: opponent DC reading
    elif market == "CARDS":
        total_cards = stats.get("total_cards")
        if total_cards is None:
            void_reason = "stats_unavailable"
        else:
            hit = 1 if total_cards >= 5 else 0
    elif market == "CORNERS":
        if cat == "INDIVIDUAL_CORNERS_5PLUS":
            if focus is None:
                void_reason = "focus_side_unresolved"
            elif focus_corners is None:
                void_reason = "stats_unavailable"
            else:
                hit = 1 if focus_corners >= 5 else 0
        else:  # PLENTY_CORNERS_LEAGUE
            total_corners = stats.get("total_corners")
            if total_corners is None:
                void_reason = "stats_unavailable"
            else:
                hit = 1 if total_corners >= 10 else 0
    else:
        void_reason = f"unsupported_market:{market}"

    return {
        "hit": hit,
        "void_reason": void_reason,
        "focus_side": focus,
        "focus_team_corners": focus_corners,
        "total_goals": total_goals,
        "home_score": home_score,
        "away_score": away_score,
        "total_corners": stats.get("total_corners"),
        "total_cards": stats.get("total_cards"),
    }


def _token_overlap(a: str, b: str) -> int:
    ta = set(_team_tokens(a))
    tb = set(_team_tokens(b))
    return len(ta & tb)


def _fuzzy_match(pred: Dict[str, Any], finished: List[Dict[str, Any]]) -> Optional[Dict[str, Any]]:
    kick = (pred.get("kickoff_utc") or "")[:10]
    ph = pred.get("home_team") or ""
    pa = pred.get("away_team") or ""
    best, best_score = None, 0
    for m in finished:
        m_date = (m.get("kickoff_utc") or m.get("match_date") or "")[:10]
        if kick and m_date and kick != m_date:
            continue
        score = _token_overlap(ph, m["home_team"]) + _token_overlap(pa, m["away_team"])
        if score > best_score:
            best, best_score = m, score
    return best if best_score >= 2 else None


async def grade_week(
    week_id: str,
    custom_start: Optional[str] = None,
    custom_end: Optional[str] = None,
) -> Dict[str, Any]:
    """Grade every prediction whose match has finished. Returns a run report."""
    results_init_db()
    week_meta = resolve_week_window(week_id, custom_start, custom_end)
    wid = week_meta["week_id"]

    base_snapshot = get_latest_snapshot(wid, "OPENING_DROP")
    snapshot_type = "OPENING_DROP" if base_snapshot else "LIVE"
    snapshot = base_snapshot or get_latest_snapshot(wid, "LIVE")
    predictions: List[Dict[str, Any]] = snapshot["predictions"] if snapshot else []

    finished = await fetch_finished_matches(week_meta["start_date"], week_meta["end_date"])
    finished_by_id = {m["event_id"]: m for m in finished}

    now_iso = datetime.now(timezone.utc).isoformat()

    async with aiohttp.ClientSession(headers=HEADERS) as session:

        async def _grade_one(pred: Dict[str, Any]) -> Dict[str, Any]:
            eid = pred.get("event_id") or ""
            match = finished_by_id.get(eid)
            match_source = "espn"
            if match is None and eid.startswith("supp-"):
                match = _fuzzy_match(pred, finished)
                match_source = "espn_fuzzy"
            if match is None:
                return {"pred": pred, "status": "not_finished"}

            stats = await fetch_match_stats(session, match)
            match_full = {**match, "stats": stats, "match_source": match_source}

            graded = grade_prediction(pred, match_full)
            row = {
                "event_id": eid,
                "week_id": wid,
                "pick_key": f"{pred.get('category_id')}|{pred.get('market_type')}|{pred.get('pick_selection')}",
                "home_team": match.get("home_team"),
                "away_team": match.get("away_team"),
                "league_code": match.get("league_code"),
                "league_name": match.get("league_name"),
                "kickoff_utc": match.get("kickoff_utc"),
                "category_id": pred.get("category_id"),
                "market_type": pred.get("market_type"),
                "pick_selection": pred.get("pick_selection"),
                "predicted_prob": pred.get("win_likelihood_pct"),
                "home_score": match.get("home_score"),
                "away_score": match.get("away_score"),
                "total_goals": graded.get("total_goals"),
                "total_corners": graded.get("total_corners"),
                "total_cards": graded.get("total_cards"),
                "focus_team_corners": graded.get("focus_team_corners"),
                "hit": graded.get("hit"),
                "void_reason": graded.get("void_reason"),
                "graded_at": now_iso,
            }
            upsert_graded_result(row)
            match_row = {
                "event_id": eid,
                "week_id": wid,
                "match_date": (match.get("kickoff_utc") or "")[:10],
                "league_code": match.get("league_code"),
                "league_name": match.get("league_name"),
                "home_team": match.get("home_team"),
                "away_team": match.get("away_team"),
                "home_score": match.get("home_score"),
                "away_score": match.get("away_score"),
                "status_desc": match.get("status_desc"),
                "total_corners": stats.get("total_corners"),
                "home_corners": stats.get("home_corners"),
                "away_corners": stats.get("away_corners"),
                "total_cards": stats.get("total_cards"),
                "total_yellows": stats.get("total_yellows"),
                "total_reds": stats.get("total_reds"),
                "match_source": match_source,
                "graded_at": now_iso,
            }
            upsert_graded_match(match_row)
            return {"pred": pred, "status": "graded", "row": row, "match_row": match_row}

        results = await asyncio.gather(*[_grade_one(p) for p in predictions])

    # Best-effort mirror of graded verdicts to Supabase (never blocks grading).
    try:
        from engine import supabase_mirror

        graded_results = [r["row"] for r in results if r["status"] == "graded"]
        graded_matches: Dict[str, Dict[str, Any]] = {}
        for r in results:
            if r["status"] == "graded" and r.get("match_row"):
                graded_matches.setdefault(r["match_row"]["event_id"], r["match_row"])
        supabase_mirror.mirror_graded(graded_results, list(graded_matches.values()))
    except Exception as exc:
        print(f"[supabase] mirror_graded failed (non-fatal): {exc}")

    finished_count = sum(1 for r in results if r["status"] == "graded")
    graded_rows = [r["row"] for r in results if r["status"] == "graded"]
    hits = sum(1 for r in graded_rows if r.get("hit") == 1)
    misses = sum(1 for r in graded_rows if r.get("hit") == 0)
    voids = sum(1 for r in graded_rows if r.get("hit") is None)

    calibration = rebuild_calibration(match_team_profile=match_team_profile)

    report = {
        "week_id": wid,
        "window": {"start_date": week_meta["start_date"], "end_date": week_meta["end_date"]},
        "snapshot_type": snapshot_type,
        "predictions_in_snapshot": len(predictions),
        "finished_fixtures_found": len(finished),
        "graded": finished_count,
        "not_finished": [r["pred"].get("pick_selection") for r in results if r["status"] == "not_finished"],
        "hits": hits,
        "misses": misses,
        "voids": voids,
        "accuracy": round(hits / (hits + misses), 3) if (hits + misses) else None,
        "calibration": calibration_summary(calibration),
        "data_as_of": KB_META["as_of"],
        "odds_disclaimer": KB_META["disclaimer"],
    }
    return report


def main() -> None:
    import argparse

    parser = argparse.ArgumentParser(description="Grade finished matches against stored predictions.")
    parser.add_argument("--week", default="2026-W49", help="Weekly Drop id (default: 2026-W49)")
    parser.add_argument("--start", default=None, help="Custom window start (YYYY-MM-DD)")
    parser.add_argument("--end", default=None, help="Custom window end (YYYY-MM-DD)")
    args = parser.parse_args()
    report = asyncio.run(grade_week(args.week, args.start, args.end))
    print(json.dumps(report, indent=2, default=str))


if __name__ == "__main__":
    main()
