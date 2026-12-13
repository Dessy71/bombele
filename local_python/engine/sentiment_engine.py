"""
Live Football News & Market-Aware Pre-Stake Sentiment Engine.
Fetches real breaking headlines via Google News RSS and scores their directional impact
specifically for the predicted betting market (Corners, 3+ Goals, BTTS, Cards, Streak Win, or Trap Fade).
"""

import asyncio
import email.utils
import html
import re
import time
import urllib.parse
import xml.etree.ElementTree as ET
from datetime import datetime, timezone
from typing import Dict, List, Any, Optional
import aiohttp

# Lexicons for domain-specific football staking analysis.
# Single source of truth: data/knowledge_base.json (shared with the Node engine).
from .knowledge_base import SENTIMENT_LEXICON

INJURY_ROTATION_TERMS = SENTIMENT_LEXICON["injury_rotation"]
BULLISH_FORM_TERMS = SENTIMENT_LEXICON["bullish_form"]
CHAOS_INTENSITY_TERMS = SENTIMENT_LEXICON["chaos_intensity"]
DEFENSIVE_VULNERABILITY_TERMS = SENTIMENT_LEXICON["defensive_vulnerability"]


def _parse_pub_date(pub_str: str) -> Optional[datetime]:
    if not pub_str:
        return None
    try:
        dt = email.utils.parsedate_to_datetime(pub_str)
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return dt.astimezone(timezone.utc)
    except Exception:
        return None


def _format_age(dt: Optional[datetime], now_utc: datetime) -> str:
    if not dt:
        return "Recent"
    diff_sec = max(60.0, (now_utc - dt).total_seconds())
    hours = diff_sec / 3600.0
    if hours < 1.0:
        return f"{int(diff_sec // 60)}m ago"
    if hours < 24.0:
        return f"{int(round(hours))}h ago"
    days = int(hours // 24)
    return f"{days}d ago"


async def fetch_absence_news_rss(
    session: aiohttp.ClientSession,
    home_team: str,
    away_team: str,
) -> Dict[str, Any]:
    """
    Absence-scoped RSS query for availability inference (Layer 4). SEPARATE from the
    sentiment feed — the top-3 sentiment headlines can crowd an injury story out, so
    absence detection gets its own unscored, chronological look at up to 10 items.
    Failures degrade to an empty list (inference stays inert and reports 0 headlines).
    """
    q = urllib.parse.quote(f'"{home_team}" OR "{away_team}" (ruled out OR injured OR suspended OR injury OR sidelined OR surgery OR "set to miss")')
    url = f"https://news.google.com/rss/search?q={q}+when:7d&hl=en-GB&gl=GB&ceid=GB:en"
    now_utc = datetime.now(timezone.utc)
    headlines = []
    try:
        async with session.get(url, timeout=aiohttp.ClientTimeout(total=5.0)) as resp:
            if resp.status == 200:
                raw_xml = await resp.text()
                root = ET.fromstring(raw_xml)
                for item in root.findall(".//item")[:10]:
                    raw_title = html.unescape(item.findtext("title") or "").strip()
                    pub_str = item.findtext("pubDate") or ""
                    link = item.findtext("link") or ""
                    if not raw_title:
                        continue
                    parts = raw_title.rsplit(" - ", 1)
                    clean_title = parts[0].strip()
                    source = parts[1].strip() if len(parts) > 1 else "Sports Wire"
                    dt = _parse_pub_date(pub_str)
                    age_hours = (now_utc - dt).total_seconds() / 3600.0 if dt else 48.0
                    headlines.append({
                        "title": clean_title,
                        "source": source,
                        "age_label": _format_age(dt, now_utc),
                        "age_hours": round(age_hours, 1),
                        "link": link,
                    })
                headlines.sort(key=lambda h: h["age_hours"])
    except Exception:
        pass
    return {"headlines": headlines}


def score_headline_for_market(headline: str, category_id: str, focus_team: str, opponent_team: str) -> Dict[str, Any]:
    """
    Market-aware NLP scoring:
    - For WINNING_STREAK: injuries/rotation to focus_team hurt (-); boost/unbeaten helps (+).
    - For BIG_TEAMS_AVOID (Fade): turmoil/rotation/doubt on the big team HELPS our fade (+)!
    - For BTTS_SPECIALISTS & GOALS_OVER_3: attacking news, high tempo, or defensive absences HELP (+).
    - For HIGH_CARDS_LEAGUE: derby, knockout, must-win, rivalry intensity HELPS (+).
    - For INDIVIDUAL_CORNERS_5PLUS & PLENTY_CORNERS_LEAGUE: attacking pressure & must-win urgency HELPS (+).
    """
    low = headline.lower()
    focus_low = (focus_team or "").lower()
    opp_low = (opponent_team or "").lower()

    inj_score = sum(val for term, val in INJURY_ROTATION_TERMS.items() if term in low)
    bull_score = sum(val for term, val in BULLISH_FORM_TERMS.items() if term in low)
    chaos_score = sum(val for term, val in CHAOS_INTENSITY_TERMS.items() if term in low)
    def_vuln = sum(val for term, val in DEFENSIVE_VULNERABILITY_TERMS.items() if term in low)

    mentions_opp_only = (opp_low and opp_low in low) and not (focus_low and focus_low in low)

    raw_impact = 0.0
    signal_tag = "NEUTRAL"

    if category_id == "WINNING_STREAK":
        if mentions_opp_only:
            # Injury to opponent helps our streak winner!
            raw_impact = -0.6 * inj_score + 0.3 * bull_score
        else:
            raw_impact = inj_score + bull_score
    elif category_id == "BIG_TEAMS_AVOID":
        # Remember: We are FADING the big team! So rotation/injury/pressure on the big team is BULLISH for our fade!
        if not mentions_opp_only:
            raw_impact = (-0.85 * inj_score) + (0.35 * chaos_score) - (0.35 * bull_score)
        else:
            raw_impact = 0.5 * bull_score + 0.4 * inj_score
    elif category_id in ("GOALS_OVER_3", "BTTS_SPECIALISTS"):
        raw_impact = 0.45 * bull_score + 0.55 * chaos_score + 0.50 * def_vuln + 0.25 * inj_score
    elif category_id == "HIGH_CARDS_LEAGUE":
        raw_impact = 0.85 * chaos_score + 0.20 * abs(inj_score)
    elif category_id in ("INDIVIDUAL_CORNERS_5PLUS", "PLENTY_CORNERS_LEAGUE"):
        raw_impact = 0.50 * bull_score + 0.45 * chaos_score + 0.45 * inj_score
    else:
        raw_impact = bull_score + inj_score

    clamped = max(-0.65, min(0.65, raw_impact))
    if clamped >= 0.14:
        signal_tag = "BULLISH"
    elif clamped <= -0.14:
        signal_tag = "CAUTION"
    else:
        signal_tag = "CONTEXT"

    return {
        "score": round(clamped, 3),
        "tag": signal_tag
    }


async def fetch_team_news_rss(
    session: aiohttp.ClientSession,
    query: str,
    category_id: str,
    focus_team: str,
    opponent_team: str,
    max_items: int = 3
) -> Dict[str, Any]:
    """Fetch live Google News RSS items for a fixture/team and compute aggregate market sentiment."""
    encoded_q = urllib.parse.quote(f"{query} football")
    url = f"https://news.google.com/rss/search?q={encoded_q}+when:7d&hl=en-GB&gl=GB&ceid=GB:en"
    now_utc = datetime.now(timezone.utc)

    headlines: List[Dict[str, Any]] = []
    try:
        async with session.get(url, timeout=aiohttp.ClientTimeout(total=5.0)) as resp:
            if resp.status == 200:
                raw_xml = await resp.text()
                root = ET.fromstring(raw_xml)
                items = root.findall(".//item")
                scored_candidates = []
                for item in items[:10]:
                    raw_title = html.unescape(item.findtext("title") or "").strip()
                    pub_str = item.findtext("pubDate") or ""
                    link = item.findtext("link") or ""
                    if not raw_title:
                        continue
                    # Split "... - Source Name"
                    parts = raw_title.rsplit(" - ", 1)
                    clean_title = parts[0].strip()
                    source = parts[1].strip() if len(parts) > 1 else "Sports Wire"

                    dt = _parse_pub_date(pub_str)
                    age_hours = (now_utc - dt).total_seconds() / 3600.0 if dt else 48.0
                    scored = score_headline_for_market(clean_title, category_id, focus_team, opponent_team)

                    # Prioritize recent (<24h) and informative headlines
                    recency_weight = 1.35 if age_hours <= 12 else (1.15 if age_hours <= 36 else 0.85)
                    relevance = abs(scored["score"]) * recency_weight + (1.0 / (1.0 + age_hours / 24.0)) * 0.2
                    scored_candidates.append({
                        "title": clean_title,
                        "source": source,
                        "published_utc": dt.isoformat() if dt else None,
                        "age_label": _format_age(dt, now_utc),
                        "age_hours": round(age_hours, 1),
                        "sentiment_score": round(scored["score"] * recency_weight, 3),
                        "tag": scored["tag"],
                        "link": link,
                        "_rel": relevance
                    })

                scored_candidates.sort(key=lambda x: x["_rel"], reverse=True)
                for c in scored_candidates[:max_items]:
                    c.pop("_rel", None)
                    headlines.append(c)
    except Exception:
        pass

    if headlines:
        avg_score = sum(h["sentiment_score"] for h in headlines) / len(headlines)
        recent_6h_count = sum(1 for h in headlines if h["age_hours"] <= 12.0)
    else:
        avg_score = 0.0
        recent_6h_count = 0

    return {
        "aggregate_sentiment": round(max(-0.55, min(0.55, avg_score)), 3),
        "recent_hours_activity": recent_6h_count,
        "headlines": headlines
    }
