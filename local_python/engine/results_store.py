"""
Graded Results Persistence & Calibration Rebuild.

Stores the post-match verdicts (HIT / MISS / VOID) for every prediction whose
match has finished, plus match-level stat lines (goals / corners / cards) once
ESPN publishes them. From those tables we rebuild data/model_calibration.json,
which both engines use to shrink-blend future predictions toward observed
reality (see engine/calibration.py).
"""

import json
import os
import sqlite3
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional

from .calibration import load_calibration

_DEFAULT_DB_PATH = os.path.normpath(
    os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "data", "snapshots.db")
)
DB_PATH = os.environ.get("STATEDGE_DB_PATH") or _DEFAULT_DB_PATH

CALIBRATION_FILE = os.path.normpath(
    os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "data", "model_calibration.json")
)


def init_db():
    os.makedirs(os.path.dirname(DB_PATH), exist_ok=True)
    with sqlite3.connect(DB_PATH) as conn:
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS graded_matches (
                event_id TEXT PRIMARY KEY,
                week_id TEXT,
                match_date TEXT,
                league_code TEXT,
                league_name TEXT,
                home_team TEXT,
                away_team TEXT,
                home_score INTEGER,
                away_score INTEGER,
                status_desc TEXT,
                total_corners INTEGER,
                home_corners INTEGER,
                away_corners INTEGER,
                total_cards INTEGER,
                total_yellows INTEGER,
                total_reds INTEGER,
                match_source TEXT,
                graded_at TEXT NOT NULL
            )
            """
        )
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS graded_results (
                event_id TEXT NOT NULL,
                week_id TEXT,
                pick_key TEXT NOT NULL,
                home_team TEXT,
                away_team TEXT,
                league_code TEXT,
                league_name TEXT,
                kickoff_utc TEXT,
                category_id TEXT,
                market_type TEXT,
                pick_selection TEXT,
                predicted_prob REAL,
                home_score INTEGER,
                away_score INTEGER,
                total_goals INTEGER,
                total_corners INTEGER,
                total_cards INTEGER,
                focus_team_corners INTEGER,
                hit INTEGER,
                void_reason TEXT,
                graded_at TEXT NOT NULL,
                UNIQUE(event_id, pick_key)
            )
            """
        )
        conn.execute(
            "CREATE INDEX IF NOT EXISTS idx_graded_results_week ON graded_results(week_id, category_id)"
        )
        conn.commit()


def upsert_graded_match(row: Dict[str, Any]) -> None:
    init_db()
    cols = (
        "event_id, week_id, match_date, league_code, league_name, home_team, away_team,"
        " home_score, away_score, status_desc, total_corners, home_corners, away_corners,"
        " total_cards, total_yellows, total_reds, match_source, graded_at"
    )
    values = tuple(row.get(c) for c in [
        "event_id", "week_id", "match_date", "league_code", "league_name", "home_team", "away_team",
        "home_score", "away_score", "status_desc", "total_corners", "home_corners", "away_corners",
        "total_cards", "total_yellows", "total_reds", "match_source", "graded_at",
    ])
    with sqlite3.connect(DB_PATH) as conn:
        conn.execute(
            f"""
            INSERT INTO graded_matches ({cols})
            VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
            ON CONFLICT(event_id) DO UPDATE SET
                week_id=excluded.week_id, match_date=excluded.match_date, league_code=excluded.league_code,
                league_name=excluded.league_name, home_team=excluded.home_team, away_team=excluded.away_team,
                home_score=excluded.home_score, away_score=excluded.away_score, status_desc=excluded.status_desc,
                total_corners=excluded.total_corners, home_corners=excluded.home_corners,
                away_corners=excluded.away_corners, total_cards=excluded.total_cards,
                total_yellows=excluded.total_yellows, total_reds=excluded.total_reds,
                match_source=excluded.match_source, graded_at=excluded.graded_at
            """,
            values,
        )
        conn.commit()


def upsert_graded_result(row: Dict[str, Any]) -> None:
    init_db()
    with sqlite3.connect(DB_PATH) as conn:
        conn.execute(
            """
            INSERT INTO graded_results (
                event_id, week_id, pick_key, home_team, away_team, league_code, league_name,
                kickoff_utc, category_id, market_type, pick_selection, predicted_prob,
                home_score, away_score, total_goals, total_corners, total_cards,
                focus_team_corners, hit, void_reason, graded_at
            )
            VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
            ON CONFLICT(event_id, pick_key) DO UPDATE SET
                week_id=excluded.week_id, home_team=excluded.home_team, away_team=excluded.away_team,
                league_code=excluded.league_code, league_name=excluded.league_name,
                kickoff_utc=excluded.kickoff_utc, category_id=excluded.category_id,
                market_type=excluded.market_type, pick_selection=excluded.pick_selection,
                predicted_prob=excluded.predicted_prob, home_score=excluded.home_score,
                away_score=excluded.away_score, total_goals=excluded.total_goals,
                total_corners=excluded.total_corners, total_cards=excluded.total_cards,
                focus_team_corners=excluded.focus_team_corners, hit=excluded.hit,
                void_reason=excluded.void_reason, graded_at=excluded.graded_at
            """,
            (
                row.get("event_id"), row.get("week_id"), row.get("pick_key"),
                row.get("home_team"), row.get("away_team"), row.get("league_code"), row.get("league_name"),
                row.get("kickoff_utc"), row.get("category_id"), row.get("market_type"), row.get("pick_selection"),
                row.get("predicted_prob"), row.get("home_score"), row.get("away_score"),
                row.get("total_goals"), row.get("total_corners"), row.get("total_cards"),
                row.get("focus_team_corners"), row.get("hit"), row.get("void_reason"), row.get("graded_at"),
            ),
        )
        conn.commit()


def _decide(rows: List[Dict[str, Any]]) -> Dict[str, Any]:
    decided = [r for r in rows if r.get("hit") is not None]
    hits = sum(1 for r in decided if r["hit"] == 1)
    return {
        "n": len(decided),
        "hits": hits,
        "hit_rate": round(hits / len(decided), 3) if decided else None,
        "voids": len(rows) - len(decided),
        "avg_predicted": round(
            sum(float(r.get("predicted_prob") or 0.0) for r in decided) / len(decided), 1
        ) if decided else None,
    }


def query_results(week_id: Optional[str] = None, limit: int = 200) -> Dict[str, Any]:
    init_db()
    with sqlite3.connect(DB_PATH) as conn:
        conn.row_factory = sqlite3.Row
        if week_id:
            rows = conn.execute(
                "SELECT * FROM graded_results WHERE week_id = ? ORDER BY kickoff_utc, pick_key LIMIT ?",
                (week_id, limit),
            ).fetchall()
        else:
            rows = conn.execute(
                "SELECT * FROM graded_results ORDER BY kickoff_utc DESC, pick_key LIMIT ?",
                (limit,),
            ).fetchall()
    out = [dict(r) for r in rows]

    by_category: Dict[str, Dict[str, Any]] = {}
    for r in out:
        by_category.setdefault(r["category_id"], []).append(r)

    by_cat_summary = {cat: _decide(rows_) for cat, rows_ in sorted(by_category.items())}
    overall = _decide(out)
    return {
        "rows": out,
        "summary": {
            **overall,
            "by_category": by_cat_summary,
        },
    }


def rebuild_calibration(calibration_path: str = CALIBRATION_FILE, match_team_profile=None) -> Dict[str, Any]:
    """
    Recompute data/model_calibration.json from the graded tables.

    - categories: decided graded_results rows grouped by category_id (goals/BTTS/streak/fade/corners/cards)
    - leagues: match-level observations (avg total corners / avg total cards), n only when observed
    - teams: match-level corners-for per researched profile side, min sample handled by the blend (n>=4)

    Returns the calibration document that was written.
    """
    init_db()
    with sqlite3.connect(DB_PATH) as conn:
        conn.row_factory = sqlite3.Row
        g_rows = conn.execute("SELECT * FROM graded_results").fetchall()
        m_rows = conn.execute("SELECT * FROM graded_matches").fetchall()

    categories: Dict[str, Dict[str, int]] = {}
    for r in g_rows:
        if r["hit"] is None:
            continue
        c = categories.setdefault(r["category_id"], {"n": 0, "hits": 0})
        c["n"] += 1
        c["hits"] += 1 if r["hit"] == 1 else 0

    leagues: Dict[str, Dict[str, Any]] = {}
    for m in m_rows:
        lg = m["league_code"]
        if not lg:
            continue
        L = leagues.setdefault(lg, {"corners_n": 0, "corners_sum": 0.0, "cards_n": 0, "cards_sum": 0.0})
        if m["total_corners"] is not None:
            L["corners_n"] += 1
            L["corners_sum"] += float(m["total_corners"])
        if m["total_cards"] is not None:
            L["cards_n"] += 1
            L["cards_sum"] += float(m["total_cards"])
    league_out: Dict[str, Dict[str, Any]] = {}
    for lg, L in leagues.items():
        entry: Dict[str, Any] = {}
        if L["corners_n"]:
            entry["corners_n"] = L["corners_n"]
            entry["corners_avg_obs"] = round(L["corners_sum"] / L["corners_n"], 3)
        if L["cards_n"]:
            entry["cards_n"] = L["cards_n"]
            entry["cards_avg_obs"] = round(L["cards_sum"] / L["cards_n"], 3)
        if entry:
            league_out[lg] = entry

    teams_obs: Dict[str, Dict[str, Any]] = {}
    if match_team_profile is not None:
        from collections import defaultdict

        acc = defaultdict(lambda: [0, 0.0])
        for m in m_rows:
            if m["home_corners"] is not None:
                prof = match_team_profile(m["home_team"])
                if prof:
                    acc[prof["canonical"]][0] += 1
                    acc[prof["canonical"]][1] += float(m["home_corners"])
            if m["away_corners"] is not None:
                prof = match_team_profile(m["away_team"])
                if prof:
                    acc[prof["canonical"]][0] += 1
                    acc[prof["canonical"]][1] += float(m["away_corners"])
        for canon, (n, s) in acc.items():
            if n:
                teams_obs[canon] = {"n": n, "corners_for_avg_obs": round(s / n, 3)}

    decided = sum(c["n"] for c in categories.values())
    calibration = {
        "version": 1,
        "as_of": datetime.now(timezone.utc).isoformat(),
        "source": "grader:graded_results_sqlite",
        "total_graded": decided,
        "categories": categories,
        "leagues": league_out,
        "teams": teams_obs,
    }
    if decided == 0 and not league_out and not teams_obs:
        # Nothing new observed — keep the committed overlay untouched and report it as-is.
        existing = load_calibration(calibration_path)
        existing["total_graded"] = existing.get("total_graded", 0)
        return existing
    with open(calibration_path, "w", encoding="utf-8") as fh:
        json.dump(calibration, fh, indent=2)
    return calibration
