"""
Self-Grading Calibration Overlay.

The grader (engine/grader.py) writes ``data/model_calibration.json`` after every
run: observed hit rates per category, observed corners/cards per league, and
observed team corners-for. Both engines load that file at startup and blend the
stored observations back into the empirical priors — with shrinkage toward the
researched knowledge base, so a few lucky results never whipsaw the model.

Blend model (mirrored 1:1 in lib/calibration.js, keep in sync):

    blended = (n0 * kb_value + n * observed_value) / (n0 + n)

with n0 ("virtual prior games") =
    * 8.0  category hit rate prior (per category, min n = 3)
    * 8.0  league avg corners/cards prior (per league, min n = 3)
    * 6.0  team corners-for prior (per team, min n = 4)

If the file is missing/empty the engine behaves exactly as before (priors
unchanged). All blends are capped to sane ranges.
"""

import json
import os
from typing import Any, Dict, List, Optional, Tuple

_CALIB_FILE = os.path.normpath(
    os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "data", "model_calibration.json")
)


def load_calibration(path: Optional[str] = None) -> Dict[str, Any]:
    try:
        with open(path or _CALIB_FILE, "r", encoding="utf-8") as fh:
            data = json.load(fh)
        if not isinstance(data, dict):
            raise ValueError("calibration root must be an object")
        data.setdefault("version", 1)
        data.setdefault("as_of", None)
        data.setdefault("total_graded", 0)
        data.setdefault("categories", {})
        data.setdefault("leagues", {})
        data.setdefault("teams", {})
        return data
    except Exception:
        return {
            "version": 0,
            "as_of": None,
            "source": "uninitialized",
            "total_graded": 0,
            "categories": {},
            "leagues": {},
            "teams": {},
        }


def blend(kb_value: float, obs_value: float, obs_n: float, n0: float) -> float:
    if obs_n is None or obs_n <= 0:
        return kb_value
    return (n0 * kb_value + obs_n * obs_value) / (n0 + obs_n)


def category_prior(kb_prior: float, cat_id: str, calib: Dict[str, Any]) -> Tuple[float, Optional[str]]:
    """Shrink-blend the category prior toward observed hit rate. Returns (prior, note)."""
    c = (calib.get("categories") or {}).get(cat_id) or {}
    n = int(c.get("n") or 0)
    hits = float(c.get("hits") or 0)
    if n < 3:
        return kb_prior, None
    obs_rate = hits / n
    blended = blend(kb_prior, obs_rate, n, 8.0)
    blended = min(0.95, max(0.05, blended))
    note = f"category prior {kb_prior * 100.0:.1f}%→{blended * 100.0:.1f}% (n={n} graded)"
    return blended, note


def league_mean(kb_mean: float, league_code: str, kind: str, calib: Dict[str, Any]) -> Tuple[float, Optional[str]]:
    """Blend league avg corners/cards toward observations. kind: 'corners' or 'cards'."""
    league = (calib.get("leagues") or {}).get(league_code) or {}
    n = int(league.get(f"{kind}_n") or 0)
    avg = league.get(f"{kind}_avg_obs")
    if n < 3 or avg is None:
        return kb_mean, None
    blended = blend(kb_mean, float(avg), n, 8.0)
    blended = min(30.0, max(0.5, blended))
    note = f"league {kind} μ {kb_mean:.2f}→{blended:.2f} (n={n})"
    return blended, note


def team_mean(kb_mean: float, canonical: str, calib: Dict[str, Any]) -> Tuple[float, Optional[str]]:
    """Blend a team's corners-for average toward observations."""
    team = (calib.get("teams") or {}).get(canonical) or {}
    n = int(team.get("n") or 0)
    avg = team.get("corners_for_avg_obs")
    if n < 4 or avg is None:
        return kb_mean, None
    blended = blend(kb_mean, float(avg), n, 6.0)
    blended = min(30.0, max(0.5, blended))
    note = f"team corners μ {kb_mean:.2f}→{blended:.2f} (n={n})"
    return blended, note


def calibration_summary(calib: Dict[str, Any]) -> Dict[str, Any]:
    """Compact summary for APIs/UI."""
    cats = calib.get("categories") or {}
    summary = {}
    decided_total = 0
    hits_total = 0
    for cat, c in cats.items():
        n = int(c.get("n") or 0)
        hits = int(c.get("hits") or 0)
        decided_total += n
        hits_total += hits
        summary[cat] = {
            "n": n,
            "hits": hits,
            "hit_rate": round(hits / n, 3) if n else None,
        }
    return {
        "as_of": calib.get("as_of"),
        "source": calib.get("source", "uninitialized"),
        "total_graded": calib.get("total_graded", decided_total),
        "decided": decided_total,
        "decided_hit_rate": round(hits_total / decided_total, 3) if decided_total else None,
        "categories": summary,
        "leagues_tracked": len(calib.get("leagues") or {}),
        "teams_tracked": len(calib.get("teams") or {}),
    }
