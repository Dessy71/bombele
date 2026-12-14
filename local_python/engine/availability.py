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


def merge_inferred(avail, inference, home_entity, away_entity):
    """
    Merge RSS-inferred absences (engine/injury_infer.py) into a compute_availability()
    result. Verified board is authoritative:
      - verified club covered        → pressure = min(1, verified + inferred)
      - uncovered (mean-fill) club   → pressure = max(mean_fill, inferred)
      - layer INERT && inference applied → pressure = inferred (only way the layer
        speaks on an empty board — flagged as such)
      - inference NOT applied        → entry unchanged, note attached
      - inferred NEVER raises pressure above the verified crisis path or injury_infer's
        MAX_PRESSURE cap; inferred:True flags ride on every entry they touch.
    Pure: inputs are not mutated.
    """
    import copy

    out = copy.deepcopy(avail) if isinstance(avail, dict) else {"per_entity": {}, "coverage": None, "mean_pressure": None, "inert": True}
    per = out.setdefault("per_entity", {})
    clubs = inference if isinstance(inference, dict) else None

    applied_clubs = []
    for side, entity in (("home", home_entity), ("away", away_entity)):
        if not entity or not clubs:
            continue
        inf = clubs.get(side)
        if not inf:
            continue
        entry = per.get(entity)
        if entry is None:
            entry = {
                "pressure": 0,
                "multiplier": 1,
                "band": None,
                "covered": False,
                "unavailable": True,
                "note": "Team news not compiled — availability layer inert (NOT claimed fit)",
            }
        signals = inf.get("signals") or []
        if inf.get("applied") and (inf.get("pressure") or 0) > 0:
            inf_pressure = float(inf["pressure"])
            if entry.get("unavailable"):
                pressure = round(inf_pressure, 4)
                entry.update({
                    "pressure": pressure,
                    "multiplier": availability_multiplier(pressure),
                    "band": crisis_band(pressure),
                    "unavailable": False,
                    "inferred": True,
                    "source": "inferred_only",
                    "note": "Inferred from news headlines — unverified, capped pressure",
                })
            elif entry.get("covered"):
                pressure = round(min(1.0, float(entry.get("pressure") or 0) + inf_pressure), 4)
                entry.update({
                    "pressure": pressure,
                    "multiplier": availability_multiplier(pressure),
                    "band": crisis_band(pressure),
                    "inferred": True,
                    "source": "verified+inferred",
                    "note": "Verified board plus news-inferred absentees (unverified)",
                })
            else:
                pressure = round(max(float(entry.get("pressure") or 0), inf_pressure), 4)
                entry.update({
                    "pressure": pressure,
                    "multiplier": availability_multiplier(pressure),
                    "band": crisis_band(pressure),
                    "inferred": True,
                    "source": "mean_fill+inferred",
                    "note": "Uncovered club — news-inferred pressure over mean-fill",
                })
            entry["inferred_pressure"] = round(inf_pressure, 4)
            applied_clubs.append({"entity": entity, "side": side, "club": inf.get("club"),
                                  "confidence": inf.get("confidence"), "pressure": inf_pressure,
                                  "source": entry["source"]})
        else:
            entry["inferred"] = False
            entry["inferred_pressure"] = 0
            entry["source"] = "inert" if entry.get("unavailable") else ("verified" if entry.get("covered") else "mean_fill")
            if signals and inf.get("reason"):
                entry["inference_note"] = inf["reason"]
        per[entity] = entry

    out["inference"] = (
        {
            "ttl_hours": clubs.get("ttl_hours"),
            "min_confidence": clubs.get("min_confidence"),
            "max_pressure": clubs.get("max_pressure"),
            "headlines_seen": clubs.get("headlines_seen", 0),
            "expired_headlines": clubs.get("expired_headlines", 0),
            "active": len(applied_clubs) > 0,
            "clubs": [c for c in (clubs.get("home"), clubs.get("away")) if c],
        }
        if clubs else {"headlines_seen": 0, "expired_headlines": 0, "active": False, "clubs": []}
    )
    return out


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
