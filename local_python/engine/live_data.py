"""
Live Football Fixture, Form, & Market Odds Fetcher.
Queries 20 global football leagues via ESPN's live scoreboard API concurrently
and merges verified supplemental schedules for any Weekly Drop across the 2026/27 season.
"""

import asyncio
from datetime import datetime, timedelta, timezone
from typing import Dict, List, Any, Optional
import aiohttp

from .knowledge_base import (
    ESPN_LEAGUE_CODES,
    LEAGUE_MACRO_PROFILES,
    SUPPLEMENTAL_FIXTURES,
    match_team_profile,
)


def american_to_decimal(odds_val: Any) -> Optional[float]:
    """Convert American odds string/number (e.g., '-255', '+135', 'EVEN') to decimal odds."""
    if odds_val is None:
        return None
    s = str(odds_val).strip().upper()
    if not s or s in ("OFF", "N/A", "NONE"):
        return None
    if s in ("EVEN", "EV"):
        return 2.00
    try:
        val = float(s.replace("+", ""))
        if val == 0:
            return None
        if val > 0:
            return round(1.0 + (val / 100.0), 3)
        else:
            return round(1.0 + (100.0 / abs(val)), 3)
    except ValueError:
        return None


def _extract_espn_odds(comp: Dict[str, Any]) -> Dict[str, Any]:
    """Extract opening and current market odds from an ESPN competition block."""
    odds_list = comp.get("odds") or []
    if not odds_list:
        return {}
    o = odds_list[0] or {}
    ml = o.get("moneyline") or {}
    tot = o.get("total") or {}
    draw_block = o.get("drawOdds") or {}

    def _side(block: Dict[str, Any], key: str):
        side_obj = block.get(key) or {}
        open_odds = american_to_decimal((side_obj.get("open") or {}).get("odds"))
        close_odds = american_to_decimal((side_obj.get("close") or {}).get("odds"))
        return open_odds, (close_odds or open_odds)

    h_open, h_curr = _side(ml, "home")
    a_open, a_curr = _side(ml, "away")
    d_open, d_curr = _side(ml, "draw")
    if not d_curr and draw_block.get("moneyLine") is not None:
        d_curr = american_to_decimal(draw_block.get("moneyLine"))
        d_open = d_open or d_curr

    ov_open, ov_curr = _side(tot, "over")
    un_open, un_curr = _side(tot, "under")
    ou_line = o.get("overUnder")
    if ou_line is None:
        line_str = ((tot.get("over") or {}).get("close") or {}).get("line") or ""
        if line_str.startswith(("o", "u")):
            try:
                ou_line = float(line_str[1:])
            except ValueError:
                pass

    return {
        "provider": (o.get("provider") or {}).get("name", "Market Consensus"),
        "details": o.get("details"),
        "home_open": h_open,
        "home_curr": h_curr,
        "draw_open": d_open,
        "draw_curr": d_curr,
        "away_open": a_open,
        "away_curr": a_curr,
        "ou_line": float(ou_line) if ou_line is not None else 2.5,
        "over_open": ov_open,
        "over_curr": ov_curr,
        "under_open": un_open,
        "under_curr": un_curr,
    }


def _date_strings_in_range(start_date: str, end_date: str) -> List[str]:
    dt_start = datetime.strptime(start_date, "%Y-%m-%d")
    dt_end = datetime.strptime(end_date, "%Y-%m-%d")
    days = []
    curr = dt_start
    # Cap at 10 days per query window for speed
    while curr <= dt_end and len(days) < 10:
        days.append(curr.strftime("%Y%m%d"))
        curr += timedelta(days=1)
    return days


async def fetch_live_week_fixtures(start_date: str, end_date: str) -> List[Dict[str, Any]]:
    """
    Fetch all live fixtures across the 20 leagues for [start_date, end_date],
    filter to matches triggering at least one of the user's 7 stat categories,
    and deduplicate cleanly.
    """
    day_codes = _date_strings_in_range(start_date, end_date)
    sem = asyncio.Semaphore(28)
    raw_matches: Dict[str, Dict[str, Any]] = {}

    headers = {
        "User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/126.0 Safari/537.36"
    }

    async with aiohttp.ClientSession(headers=headers) as session:
        async def _fetch_one(lg_code: str, day_str: str):
            url = f"https://site.api.espn.com/apis/site/v2/sports/soccer/{lg_code}/scoreboard?dates={day_str}"
            async with sem:
                try:
                    async with session.get(url, timeout=aiohttp.ClientTimeout(total=6.5)) as resp:
                        if resp.status != 200:
                            return []
                        data = await resp.json()
                        league_meta = (data.get("leagues") or [{}])[0]
                        lg_display = league_meta.get("name") or lg_code
                        parsed = []
                        for ev in data.get("events") or []:
                            ev_id = str(ev.get("id") or "")
                            comps = ev.get("competitions") or []
                            if not comps or not ev_id:
                                continue
                            comp = comps[0]
                            competitors = comp.get("competitors") or []
                            if len(competitors) < 2:
                                continue
                            home_c = next((c for c in competitors if c.get("homeAway") == "home"), competitors[0])
                            away_c = next((c for c in competitors if c.get("homeAway") == "away"), competitors[1])

                            h_team = (home_c.get("team") or {}).get("displayName") or "Home"
                            a_team = (away_c.get("team") or {}).get("displayName") or "Away"
                            h_rec = ((home_c.get("records") or [{}])[0]).get("summary") or ""
                            a_rec = ((away_c.get("records") or [{}])[0]).get("summary") or ""
                            status_type = (ev.get("status") or {}).get("type") or {}

                            parsed.append({
                                "event_id": f"espn-{ev_id}",
                                "kickoff_utc": ev.get("date") or f"{day_str[:4]}-{day_str[4:6]}-{day_str[6:8]}T15:00:00Z",
                                "league_code": lg_code,
                                "league_name": lg_display,
                                "home_team": h_team,
                                "away_team": a_team,
                                "home_logo": (home_c.get("team") or {}).get("logo") or "",
                                "away_logo": (away_c.get("team") or {}).get("logo") or "",
                                "home_form": home_c.get("form") or "",
                                "away_form": away_c.get("form") or "",
                                "home_record": h_rec,
                                "away_record": a_rec,
                                "home_score": home_c.get("score"),
                                "away_score": away_c.get("score"),
                                "status_state": status_type.get("state") or "pre",
                                "status_desc": status_type.get("description") or "Scheduled",
                                "venue": (comp.get("venue") or {}).get("fullName") or "",
                                "market_odds": _extract_espn_odds(comp),
                            })
                        return parsed
                except Exception:
                    return []

        batches = await asyncio.gather(
            *[_fetch_one(lg, d) for lg in ESPN_LEAGUE_CODES for d in day_codes]
        )
        for batch in batches:
            for m in batch:
                raw_matches[m["event_id"]] = m

    # Merge supplemental fixtures within date window if not already present via ESPN
    existing_pairs = {
        (m["home_team"].lower()[:7], m["away_team"].lower()[:7])
        for m in raw_matches.values()
    }
    for supp in SUPPLEMENTAL_FIXTURES:
        supp_day = supp["date"][:10]
        if start_date <= supp_day <= end_date:
            pair_key = (supp["home_team"].lower()[:7], supp["away_team"].lower()[:7])
            if pair_key not in existing_pairs:
                h_curr = american_to_decimal(supp.get("ml_home"))
                h_open = american_to_decimal(supp.get("open_ml_home")) or h_curr
                raw_matches[supp["id"]] = {
                    "event_id": supp["id"],
                    "kickoff_utc": supp["date"],
                    "league_code": supp["league_code"],
                    "league_name": supp["league_name"],
                    "home_team": supp["home_team"],
                    "away_team": supp["away_team"],
                    "home_logo": "",
                    "away_logo": "",
                    "home_form": supp.get("home_form", ""),
                    "away_form": supp.get("away_form", ""),
                    "home_record": supp.get("home_record", ""),
                    "away_record": supp.get("away_record", ""),
                    "home_score": None,
                    "away_score": None,
                    "status_state": "pre",
                    "status_desc": supp.get("status", "Scheduled"),
                    "venue": supp.get("venue", ""),
                    "market_odds": {
                        "provider": "Market Consensus",
                        "home_open": h_open,
                        "home_curr": h_curr,
                        "draw_open": american_to_decimal(supp.get("ml_draw")),
                        "draw_curr": american_to_decimal(supp.get("ml_draw")),
                        "away_open": american_to_decimal(supp.get("ml_away")),
                        "away_curr": american_to_decimal(supp.get("ml_away")),
                        "ou_line": supp.get("ou_line", 2.5),
                        "over_open": 1.82,
                        "over_curr": 1.80,
                        "under_open": 1.98,
                        "under_curr": 2.00,
                    }
                }

    # Filter to relevant matches:
    # 1. All matches involving any of the 25 researched teams
    # 2. Up to 2 highest-profile fixtures per macro league (Cards >4 or Corners Plenty)
    selected: List[Dict[str, Any]] = []
    macro_league_buckets: Dict[str, List[Dict[str, Any]]] = {}

    for m in raw_matches.values():
        h_prof = match_team_profile(m["home_team"])
        a_prof = match_team_profile(m["away_team"])
        lg_macro = LEAGUE_MACRO_PROFILES.get(m["league_code"])

        if h_prof or a_prof:
            m["home_profile"] = h_prof
            m["away_profile"] = a_prof
            m["league_macro"] = lg_macro
            selected.append(m)
        elif lg_macro:
            m["home_profile"] = None
            m["away_profile"] = None
            m["league_macro"] = lg_macro
            macro_league_buckets.setdefault(m["league_code"], []).append(m)

    # For pure League Macro matches (Cards >4 / Plenty of Corners), pick up to 2 best matches per league
    # prioritizing tight odds / classic derbies / high O/U lines
    RIVALRY_KEYWORDS = [
        "cali", "nacional", "medellín", "medellin", "millonarios", "river", "boca",
        "rosario", "independiente", "peñarol", "penarol", "nacional", "caracas",
        "tachira", "táchira", "racing", "deportivo", "zaragoza", "sporting",
        "flamengo", "palmeiras", "corinthians", "botafogo", "grêmio", "cruzeiro",
        "américa", "america", "cruz azul", "monterrey", "tigres", "st. pauli",
        "hannover", "hertha", "kaiserslautern", "hearts", "hibernian", "aberdeen"
    ]
    for lg_code, bucket in macro_league_buckets.items():
        def _macro_priority(item: Dict[str, Any]) -> float:
            names = f"{item['home_team']} {item['away_team']}".lower()
            rivalry_hits = sum(1 for kw in RIVALRY_KEYWORDS if kw in names)
            has_odds = 1.0 if item["market_odds"].get("home_curr") else 0.0
            return rivalry_hits * 2.0 + has_odds

        bucket.sort(key=_macro_priority, reverse=True)
        selected.extend(bucket[:2])

    return selected
