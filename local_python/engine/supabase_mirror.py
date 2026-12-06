"""
Optional Supabase persistence — Python mirror of lib/supabaseStore.js.

When STATEDGE_SUPABASE_URL + STATEDGE_SUPABASE_SERVICE_ROLE_KEY are set, the
prediction drops and graded verdicts are mirrored to the statedge_* tables so
the Vercel deployment can self-grade and serve per-pick track records.

Everything here is best-effort: when unconfigured or unreachable, callers
degrade gracefully and the local SQLite store remains the source of truth.
Zero third-party dependencies (stdlib urllib only).
"""

from __future__ import annotations

import json
import os
import urllib.error
import urllib.request
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional

TIMEOUT_SECONDS = 4.5


def _env() -> tuple[str, str]:
    return (
        (os.environ.get("STATEDGE_SUPABASE_URL") or "").rstrip("/"),
        os.environ.get("STATEDGE_SUPABASE_SERVICE_ROLE_KEY") or "",
    )


def enabled() -> bool:
    url, key = _env()
    return bool(url and key)


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _rest(
    path: str,
    method: str = "GET",
    body: Any = None,
    prefer: Optional[str] = None,
) -> Any:
    url, key = _env()
    if not (url and key):
        return None
    data = json.dumps(body).encode("utf-8") if body is not None else None
    req = urllib.request.Request(f"{url}/rest/v1/{path}", data=data, method=method)
    req.add_header("apikey", key)
    req.add_header("Authorization", f"Bearer {key}")
    req.add_header("Content-Type", "application/json")
    if prefer:
        req.add_header("Prefer", prefer)
    with urllib.request.urlopen(req, timeout=TIMEOUT_SECONDS) as resp:
        raw = resp.read().decode("utf-8")
        return json.loads(raw) if raw else None


def pick_key_of(pred: Dict[str, Any]) -> str:
    return f"{pred.get('category_id')}|{pred.get('market_type')}|{pred.get('pick_selection')}"


def mirror_predictions(
    week_id: str,
    snapshot_type: str,
    predictions: List[Dict[str, Any]],
) -> Dict[str, Any]:
    if not enabled():
        return {"mirrored": 0, "skipped": True}
    now = _now_iso()
    rows = [
        {
            "week_id": week_id,
            "snapshot_type": snapshot_type,
            "event_id": p.get("event_id"),
            "pick_key": pick_key_of(p),
            "payload": p,
            "created_at": now,
        }
        for p in (predictions or [])
        if p.get("event_id")
    ]
    if not rows:
        return {"mirrored": 0}
    _rest(
        "statedge_predictions?on_conflict=week_id,snapshot_type,event_id,pick_key",
        "POST",
        rows,
        "resolution=merge-duplicates,return=minimal",
    )
    return {"mirrored": len(rows)}


def mirror_graded(
    results: List[Dict[str, Any]],
    matches: List[Dict[str, Any]],
) -> Dict[str, Any]:
    if not enabled():
        return {"mirrored": 0, "skipped": True}
    upserts = 0
    if results:
        _rest(
            "statedge_graded_results?on_conflict=event_id,pick_key",
            "POST",
            results,
            "resolution=merge-duplicates,return=minimal",
        )
        upserts += len(results)
    if matches:
        _rest(
            "statedge_graded_matches?on_conflict=event_id",
            "POST",
            matches,
            "resolution=merge-duplicates,return=minimal",
        )
        upserts += len(matches)
    return {"mirrored": upserts}


def get_latest_drop(week_id: str) -> Optional[Dict[str, Any]]:
    if not enabled():
        return None
    rows = _rest(
        f"statedge_predictions?week_id=eq.{week_id}&select=snapshot_type,event_id,pick_key,payload,created_at"
        "&order=created_at.desc&limit=1000"
    )
    if not rows:
        return None
    opening = [r for r in rows if r.get("snapshot_type") == "OPENING_DROP"]
    src = opening if opening else rows
    by_key: Dict[str, Dict[str, Any]] = {}
    for r in src:
        k = f"{r.get('event_id')}|{r.get('pick_key')}"
        existing = by_key.get(k)
        if existing is None or str(r.get("created_at") or "") >= str(existing.get("created_at") or ""):
            by_key[k] = r
    return {
        "snapshot_type": "OPENING_DROP" if opening else "LIVE",
        "predictions": [r["payload"] for r in by_key.values()],
    }


def list_results(week_id: Optional[str] = None) -> Optional[List[Dict[str, Any]]]:
    if not enabled():
        return None
    filt = f"&week_id=eq.{week_id}" if week_id else ""
    rows = _rest(
        f"statedge_graded_results?select=*{filt}&order=kickoff_utc.asc,pick_key.asc&limit=500"
    )
    out = []
    for r in rows or []:
        if r.get("hit") is not None:
            try:
                r = {**r, "hit": int(r["hit"])}
            except (TypeError, ValueError):
                pass
        out.append(r)
    return out
