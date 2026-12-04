"""
Core Knowledge Base loader.

All empirical research data (7 stat categories, 24 team profiles with their
sample sizes and rate stats, 10 league macro profiles, weekly drops,
supplemental fixtures, European congestion alerts, rivalry keywords and the
sentiment lexicons) lives in ONE versioned file at the repo root:

    data/knowledge_base.json

Both this Python engine and the Node engine (lib/quantEngine.js) load from that
single source, so the two deployments cannot drift apart. See meta.provenance
and meta.update_instructions inside the JSON for how the data is maintained.
"""

import json
import os
from typing import Any, Dict, List, Optional

_DATA_FILE = os.path.normpath(
    os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "data", "knowledge_base.json")
)

with open(_DATA_FILE, "r", encoding="utf-8") as _f:
    _KB: Dict[str, Any] = json.load(_f)

KB_META: Dict[str, Any] = _KB["meta"]
STAT_CATEGORIES: Dict[str, Dict[str, Any]] = _KB["stat_categories"]
TEAM_PROFILES: List[Dict[str, Any]] = _KB["team_profiles"]
LEAGUE_MACRO_PROFILES: Dict[str, Dict[str, Any]] = _KB["league_macro_profiles"]
ESPN_LEAGUE_CODES: List[str] = _KB["espn_league_codes"]
EUROPEAN_CONGESTION_ALERTS: Dict[str, Dict[str, str]] = _KB["european_congestion_alerts"]
SUPPLEMENTAL_FIXTURES: List[Dict[str, Any]] = _KB["supplemental_fixtures"]
WEEKLY_DROPS: List[Dict[str, str]] = _KB["weekly_drops"]
RIVALRY_KEYWORDS: List[str] = _KB["rivalry_keywords"]
SENTIMENT_LEXICON: Dict[str, Dict[str, float]] = _KB["sentiment_lexicon"]

if not TEAM_PROFILES or not WEEKLY_DROPS or not STAT_CATEGORIES:
    raise ValueError(
        "data/knowledge_base.json failed validation: missing stat_categories, team_profiles or weekly_drops"
    )


def match_team_profile(team_name: str):
    """Fuzzy-match an ESPN/live team display name to one of our 25 researched teams."""
    if not team_name:
        return None
    norm = team_name.strip().lower()
    # Guard against youth/reserve sides unless explicitly intended
    if any(tag in norm for tag in [" u21", " u23", " u19", " ii", " nxt", " b ", " reserves"]):
        return None
    for prof in TEAM_PROFILES:
        for alias in prof["aliases"]:
            if norm == alias:
                return prof
            # Check clean token match (e.g., "AFC Bournemouth" -> "bournemouth", "St Johnstone" != "inter")
            if len(alias) >= 5 and alias in norm:
                # Prevent false match like "Barcelona SC" (Ecuador) matching FC Barcelona
                if alias == "barcelona" and (
                    "guayaquil" in norm or "ecuador" in norm or norm.endswith(" sc")
                ):
                    continue
                return prof
    return None
