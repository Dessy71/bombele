"""
SQLite Snapshot Persistence & Pre-Stake Delta Comparator.
Tracks Weekly Prediction Drops, Opening Baselines, and Live Pre-Stake Refreshes
so the bettor can inspect exact recent-hour shifts in win probability, bookie odds, and news sentiment.
"""

import json
import os
import sqlite3
from datetime import datetime, timezone
from typing import Dict, List, Any, Optional

# Snapshot DB lives inside the project by default (local_python/data/snapshots.db,
# gitignored) and can be relocated with the STATEDGE_DB_PATH environment variable.
_DEFAULT_DB_PATH = os.path.normpath(
    os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "data", "snapshots.db")
)
DB_PATH = os.environ.get("STATEDGE_DB_PATH") or _DEFAULT_DB_PATH


def init_db():
    os.makedirs(os.path.dirname(DB_PATH), exist_ok=True)
    with sqlite3.connect(DB_PATH) as conn:
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS weekly_snapshots (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                week_id TEXT NOT NULL,
                snapshot_type TEXT NOT NULL,
                created_utc TEXT NOT NULL,
                predictions_json TEXT NOT NULL
            )
            """
        )
        conn.execute(
            "CREATE INDEX IF NOT EXISTS idx_week_type ON weekly_snapshots(week_id, snapshot_type, id DESC)"
        )
        conn.commit()


def save_snapshot(week_id: str, snapshot_type: str, predictions: List[Dict[str, Any]]) -> str:
    init_db()
    now_iso = datetime.now(timezone.utc).isoformat()
    with sqlite3.connect(DB_PATH) as conn:
        conn.execute(
            "INSERT INTO weekly_snapshots (week_id, snapshot_type, created_utc, predictions_json) VALUES (?, ?, ?, ?)",
            (week_id, snapshot_type, now_iso, json.dumps(predictions))
        )
        conn.commit()
    return now_iso


def get_latest_snapshot(week_id: str, snapshot_type: Optional[str] = None) -> Optional[Dict[str, Any]]:
    init_db()
    with sqlite3.connect(DB_PATH) as conn:
        if snapshot_type:
            row = conn.execute(
                "SELECT id, snapshot_type, created_utc, predictions_json FROM weekly_snapshots WHERE week_id = ? AND snapshot_type = ? ORDER BY id DESC LIMIT 1",
                (week_id, snapshot_type)
            ).fetchone()
        else:
            row = conn.execute(
                "SELECT id, snapshot_type, created_utc, predictions_json FROM weekly_snapshots WHERE week_id = ? ORDER BY id DESC LIMIT 1",
                (week_id,)
            ).fetchone()
    if not row:
        return None
    return {
        "id": row[0],
        "snapshot_type": row[1],
        "created_utc": row[2],
        "predictions": json.loads(row[3])
    }


def get_snapshot_count(week_id: str) -> int:
    init_db()
    with sqlite3.connect(DB_PATH) as conn:
        row = conn.execute(
            "SELECT COUNT(*) FROM weekly_snapshots WHERE week_id = ?",
            (week_id,)
        ).fetchone()
    return int(row[0]) if row else 0


def build_opening_baseline_from_live(live_predictions: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    """
    Reconstruct the Tuesday Weekly Drop Opening Baseline (before recent-hours news sentiment
    and opening-to-current bookmaker steam) so deltas clearly reveal what moved in recent hours.
    """
    baseline = []
    for p in live_predictions:
        b_copy = json.loads(json.dumps(p))
        sent_adj = p["breakdown"].get("sentiment_steam_adj_pct", 0.0)
        # Opening win likelihood before recent hours' news/steam
        open_prob = round(max(55.0, min(92.0, p["win_likelihood_pct"] - sent_adj)), 1)
        b_copy["win_likelihood_pct"] = open_prob
        b_copy["odds"]["best_odds"] = p["odds"].get("opening_best_odds", p["odds"]["best_odds"])
        baseline.append(b_copy)

    baseline.sort(key=lambda x: (-x["win_likelihood_pct"], -x["ev_edge_pct"]))
    for idx, item in enumerate(baseline, start=1):
        item["rank"] = idx
    return baseline


def compute_recent_hours_deltas(
    baseline_preds: List[Dict[str, Any]],
    prev_preds: Optional[List[Dict[str, Any]]],
    current_preds: List[Dict[str, Any]]
) -> Dict[str, Any]:
    """
    Annotate each prediction in current_preds with rank/probability/odds deltas
    relative to the Weekly Opening Drop (and latest check), and compile a crisp
    'What Changed in Recent Hours' summary feed for pre-stake decision making.
    """
    base_map = {p["event_id"]: p for p in baseline_preds}
    prev_map = {p["event_id"]: p for p in (prev_preds or baseline_preds)}

    movers: List[Dict[str, Any]] = []
    steam_count = 0
    news_alerts_count = 0

    for p in current_preds:
        eid = p["event_id"]
        b_item = base_map.get(eid)
        pr_item = prev_map.get(eid)

        prob_delta_open = round(p["win_likelihood_pct"] - b_item["win_likelihood_pct"], 1) if b_item else 0.0
        prob_delta_last = round(p["win_likelihood_pct"] - pr_item["win_likelihood_pct"], 1) if pr_item else 0.0
        rank_delta = (b_item["rank"] - p["rank"]) if (b_item and "rank" in b_item and "rank" in p) else 0

        open_odds = p["odds"].get("opening_best_odds", p["odds"]["best_odds"])
        curr_odds = p["odds"]["best_odds"]
        odds_delta = round(curr_odds - open_odds, 2)

        if abs(odds_delta) >= 0.02:
            steam_count += 1

        headlines = p.get("sentiment", {}).get("headlines") or []
        top_headline = headlines[0] if headlines else None
        if top_headline and top_headline.get("age_hours", 99) <= 24:
            news_alerts_count += 1

        p["deltas"] = {
            "prob_delta_since_drop": prob_delta_open,
            "prob_delta_since_last_refresh": prob_delta_last,
            "rank_delta_since_drop": rank_delta,
            "odds_delta": odds_delta,
            "opening_best_odds": open_odds,
        }

        # Determine if this match has a notable recent-hours shift worth highlighting
        reasons = []
        if p["breakdown"].get("steam_note"):
            reasons.append(p["breakdown"]["steam_note"])
        elif odds_delta <= -0.03:
            reasons.append(
                f"{p['odds']['best_bookmaker']} shortened price {open_odds:.2f} → {curr_odds:.2f} (sharp money inflow)"
            )
        elif odds_delta >= 0.03:
            reasons.append(
                f"Value price drifted {open_odds:.2f} → {curr_odds:.2f} on {p['odds']['best_bookmaker']}"
            )

        if top_headline:
            reasons.append(f"[{top_headline['age_label']} · {top_headline['source']}] {top_headline['title']}")
        elif p["breakdown"].get("congestion_note"):
            reasons.append(p["breakdown"]["congestion_note"])

        if abs(prob_delta_open) >= 0.4 or abs(odds_delta) >= 0.02 or top_headline:
            direction = "UPGRADE" if prob_delta_open > 0.2 else ("CAUTION" if prob_delta_open < -0.2 else "MARKET SHIFT")
            movers.append({
                "event_id": eid,
                "rank": p["rank"],
                "match": f"{p['home_team']} vs {p['away_team']}",
                "league_name": p["league_name"],
                "pick_short": p["pick_short"],
                "win_likelihood_pct": p["win_likelihood_pct"],
                "prob_delta": prob_delta_open,
                "rank_delta": rank_delta,
                "odds_delta": odds_delta,
                "best_bookmaker": p["odds"]["best_bookmaker"],
                "best_odds": curr_odds,
                "opening_odds": open_odds,
                "direction": direction,
                "stake_action": p["stake_action"],
                "reasons": reasons[:2]
            })

    # Sort movers by absolute impact magnitude so the biggest recent-hour shifts appear first
    movers.sort(
        key=lambda m: (abs(m["prob_delta"]) * 2.0 + abs(m["odds_delta"]) * 12.0 + (1.5 if m["reasons"] else 0.0)),
        reverse=True
    )

    return {
        "total_shifts_detected": len(movers),
        "steam_moves_count": steam_count,
        "recent_news_alerts_count": news_alerts_count,
        "top_movers": movers[:8]
    }
