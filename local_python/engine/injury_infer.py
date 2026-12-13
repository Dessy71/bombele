"""
Auto-infer starter absences from live RSS headlines — inference, never verification.
Python mirror of lib/injuryInfer.js; identical logic, identical outputs for identical
inputs (round4 matches JS Math.round semantics for non-negative values).
"""

from typing import Any, Dict, List, Optional
import math
import re

from .knowledge_base import _KB

CFG = _KB.get("injury_inference") or {}
CLASSES = CFG.get("classes") or {}
SRC = CFG.get("source_multipliers") or {}
REC = CFG.get("recency_multipliers") or {}
TTL_HOURS = float((CFG.get("meta") or {}).get("ttl_hours") or 240)
MIN_CONFIDENCE = float((CFG.get("meta") or {}).get("min_confidence") or 0.5)
MAX_PRESSURE = float((CFG.get("meta") or {}).get("max_pressure") or 0.3)
AMBIGUITY = float(CFG.get("ambiguity_multiplier") or 0.6)
STOPWORDS = {str(s).lower() for s in (CFG.get("org_stopwords") or [])}
CLASS_ORDER = ["strong", "medium", "weak"]


def round4(v):
    # JS Math.round(v * 10000) / 10000 for v >= 0 — floor(v + 0.5) semantics.
    return math.floor(float(v) * 10000 + 0.5) / 10000


def clamp(v, lo, hi):
    try:
        n = float(v)
    except (TypeError, ValueError):
        return lo
    if not math.isfinite(n):
        return lo
    return max(lo, min(hi, n))


_TOKEN_SPLIT = re.compile(r"[\s'-]+")
_TOKEN_STRIP = re.compile(r"[^a-z0-9\s'-]")


def tokenize(text) -> List[str]:
    low = _TOKEN_STRIP.sub(" ", str(text or "").lower())
    out = []
    for tok in _TOKEN_SPLIT.split(low):
        t = tok.strip()
        if len(t) >= 3 and t not in STOPWORDS:
            out.append(t)
    return out


def matched_tokens(title_token_set, team_tokens):
    hits = []
    for t in team_tokens:
        if t in title_token_set and t not in hits:
            hits.append(t)
    return hits


def attribute(title_tokens, home_tokens, away_tokens) -> Dict[str, Any]:
    title_set = set(title_tokens)
    home_hits = matched_tokens(title_set, home_tokens)
    away_hits = matched_tokens(title_set, away_tokens)
    h, a = len(home_hits), len(away_hits)
    if h == 0 and a == 0:
        return {"side": "none", "home_hits": home_hits, "away_hits": away_hits, "penalty": 1.0}
    if h > a:
        return {"side": "home", "home_hits": home_hits, "away_hits": away_hits, "penalty": 1.0}
    if a > h:
        return {"side": "away", "home_hits": home_hits, "away_hits": away_hits, "penalty": 1.0}
    return {"side": "both", "home_hits": home_hits, "away_hits": away_hits, "penalty": AMBIGUITY}


def classify(low_title: str) -> Optional[Dict[str, Any]]:
    for cls in CLASS_ORDER:
        spec = CLASSES.get(cls) or {}
        best = None
        for kw in spec.get("keywords") or []:
            k = str(kw).lower()
            if k and k in low_title and (best is None or len(k) > len(best["keyword"])):
                best = {
                    "cls": cls,
                    "keyword": k,
                    "weight": float(spec.get("weight") or 0),
                    "impact": float(spec.get("impact") or 0),
                }
        if best:
            return best
    return None


def recency_multiplier(age_hours: float) -> float:
    if age_hours <= 24:
        return float(REC.get("le_24h", 1.0))
    if age_hours <= 96:
        return float(REC.get("le_96h", 0.9))
    return float(REC.get("le_ttl", 0.8))


def source_multiplier(distinct_sources: int) -> float:
    if distinct_sources <= 1:
        return float(SRC.get("one", 0.72))
    if distinct_sources == 2:
        return float(SRC.get("two", 1.0))
    return float(SRC.get("three_plus", 1.15))


def _bucket(club_signals, club, side):
    club_signals.sort(key=lambda s: (s["age_hours"], s["source"], s["title"]))
    sources = sorted({s["source"] for s in club_signals})
    distinct = len(sources)
    src_mult = source_multiplier(distinct)
    max_signal_conf = max((s["confidence"] for s in club_signals), default=0.0)
    confidence = round4(clamp(max_signal_conf * src_mult, 0, 0.95))
    applied = len(club_signals) > 0 and confidence >= MIN_CONFIDENCE
    sum_impact = sum(float(s.get("impact") or 0) for s in club_signals)
    pressure = round4(min(MAX_PRESSURE, sum_impact * confidence)) if applied else 0.0
    reason = None
    if club_signals:
        if applied:
            reason = f"{len(club_signals)} signal(s) from {distinct} source(s), confidence {confidence:.2f} — inferred, unverified, capped at {MAX_PRESSURE}"
        else:
            reason = f"{len(club_signals)} absence signal(s) below the inference bar (confidence {confidence:.2f} < {MIN_CONFIDENCE}) — ZERO pressure applied"
    expires_in = min((s["expires_in_hours"] for s in club_signals), default=None)
    return {
        "club": club,
        "side": side,
        "entity": club,
        "signals": club_signals,
        "sources": sources,
        "source_count": distinct,
        "confidence": confidence,
        "applied": applied,
        "pressure": pressure,
        "expires_in_hours": round4(expires_in) if expires_in is not None else None,
        "reason": reason,
    }


def infer_absences(headlines, home_team: str, away_team: str) -> Dict[str, Any]:
    """Run the inference for one fixture's absence headlines."""
    lst = headlines or []
    home_tokens = tokenize(home_team)
    away_tokens = tokenize(away_team)

    signals = []
    expired = 0
    for h in lst:
        h = h or {}
        title = str(h.get("title") or "").strip()
        if not title:
            continue
        try:
            age = float(h.get("age_hours"))
            if not math.isfinite(age):
                age = 48.0
        except (TypeError, ValueError):
            age = 48.0
        if age > TTL_HOURS:
            expired += 1
            continue  # auto-expired — never inferred from ancient news
        cls = classify(title.lower())
        if not cls:
            continue
        attr = attribute(tokenize(title), home_tokens, away_tokens)
        if attr["side"] == "none":
            continue
        confidence = clamp(cls["weight"] * recency_multiplier(age) * attr["penalty"], 0, 0.95)
        targets = ["home", "away"] if attr["side"] == "both" else [attr["side"]]
        for side in targets:
            signals.append({
                "side": side,
                "title": title,
                "source": str(h.get("source") or "Unknown source"),
                "age_hours": round4(age),
                "age_label": str(h.get("age_label") or ""),
                "link": str(h.get("link") or ""),
                "keyword": cls["keyword"],
                "class": cls["cls"],
                "impact": cls["impact"],
                "ambiguous": attr["side"] == "both",
                "matched_tokens": attr["home_hits"] if side == "home" else attr["away_hits"],
                "confidence": round4(confidence),
                "expires_in_hours": round4(max(0.0, TTL_HOURS - age)),
            })

    home = _bucket([s for s in signals if s["side"] == "home"], home_team, "home")
    away = _bucket([s for s in signals if s["side"] == "away"], away_team, "away")
    for bucket_ in (home, away):
        for s in bucket_["signals"]:
            s.pop("side", None)
    return {
        "ttl_hours": TTL_HOURS,
        "min_confidence": MIN_CONFIDENCE,
        "max_pressure": MAX_PRESSURE,
        "headlines_seen": len(signals),
        "expired_headlines": expired,
        "home": home,
        "away": away,
    }
