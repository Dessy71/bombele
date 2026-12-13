"""Layer 4 — Availability / team news (Python mirror of lib/availability.js).
Decay is against the EVENT date; uncovered clubs get the MEAN of the compiled
clubs, never 1.0; with zero compiled, the layer is inert and says so.
Note: the spec's pseudocode `if status == "returned": return impact` contradicts
§8.3 ("returned players count zero") — we implement §8.3."""

import json
import os

DIVISOR = 4.0
SEVERITY = 0.28
DAY_SECONDS = 24 * 3600


def _clamp01(v):
    try:
        n = float(v)
    except (TypeError, ValueError):
        return 0.0
    return max(0.0, min(1.0, n))


def _parse_ms(v):
    if not v:
        return None
    import datetime
    try:
        s = str(v).replace("Z", "+00:00")
        dt = datetime.datetime.fromisoformat(s)
        return dt.timestamp()
    except ValueError:
        return None


def impact_at(record, event_ts):
    impact = _clamp01((record or {}).get("impact"))
    if str((record or {}).get("status") or "").lower() == "returned":
        return 0.0
    ret = _parse_ms((record or {}).get("expected_return"))
    if ret is None or event_ts is None:
        return impact
    if event_ts <= ret:
        return impact
    days_past = (event_ts - ret) / DAY_SECONDS
    if days_past <= 28:
        return round(impact * 0.25, 4)
    return 0.0


def team_pressure(records, event_ts):
    total = sum(impact_at(r, event_ts) for r in (records or []))
    return round(min(1.0, total / DIVISOR), 4)


def availability_multiplier(pressure):
    return round(1 - SEVERITY * _clamp01(pressure), 4)


def crisis_band(pressure):
    p = _clamp01(pressure)
    if p < 0.08:
        return "Full strength"
    if p < 0.22:
        return "Minor absences"
    if p < 0.4:
        return "Depleted"
    if p < 0.6:
        return "Heavily rotated"
    return "Crisis"


def compute_availability(all_entities, compiled, records, event_ts):
    entities = list(all_entities or [])
    comp = list(compiled or [])
    recs = records or {}
    per = {}
    if not comp:
        for e in entities:
            per[e] = {
                "pressure": 0,
                "multiplier": 1,
                "band": None,
                "covered": False,
                "unavailable": True,
                "note": "Team news not compiled — availability layer inert (NOT claimed fit)",
            }
        return {
            "per_entity": per,
            "coverage": {"compiled": 0, "total": len(entities), "uncovered": list(entities)},
            "mean_pressure": None,
            "inert": True,
        }
    pressures = []
    for e in comp:
        p = team_pressure(recs.get(e) or [], event_ts)
        pressures.append(p)
        per[e] = {"pressure": p, "multiplier": availability_multiplier(p), "band": crisis_band(p), "covered": True, "unavailable": False, "note": None}
    mean = sum(pressures) / len(pressures)
    uncovered = []
    for e in entities:
        if e in per:
            continue
        uncovered.append(e)
        per[e] = {
            "pressure": round(mean, 4),
            "multiplier": availability_multiplier(mean),
            "band": crisis_band(mean),
            "covered": False,
            "unavailable": False,
            "note": "Uncovered — assigned mean availability of the compiled clubs",
        }
    return {
        "per_entity": per,
        "coverage": {"compiled": len(comp), "total": len(entities), "uncovered": uncovered},
        "mean_pressure": round(mean, 4),
        "inert": False,
    }


def load_team_news(file_path=None):
    path = file_path or os.path.join(os.path.dirname(__file__), "..", "..", "data", "team_news.json")
    try:
        with open(path, "r", encoding="utf-8") as fh:
            parsed = json.load(fh)
        return {"meta": parsed.get("meta"), "records": parsed.get("records") or []}
    except Exception:
        return {"meta": None, "records": []}


def group_records(records):
    out = {}
    for r in records or []:
        club = (r or {}).get("entity_club") or (r or {}).get("club")
        if not club:
            continue
        out.setdefault(club, []).append(r)
    return out
