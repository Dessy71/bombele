"""
Quantitative Prediction & Bookmaker Pricing Engine.
Combines:
  1. Empirical Beta-Binomial Priors (from the user's 70%+ season stat research)
  2. Match-Level Poisson & Negative Binomial Simulations (scipy.stats / numpy)
  3. Live Form, W-D-L Record, Venue, & Fixture Congestion Adjustments
  4. Multi-Category Confluence Boosts (when 2+ of the 7 edges intersect)
  5. Market-Aware Live News Sentiment & Opening-to-Current Odds Steam
  6. 4-Bookmaker Odds Comparison (SportyBet, 1xBet, Betway, Bet365) & Kelly Value Sizing
"""

import hashlib
import math
from typing import Dict, List, Any, Optional, Tuple
import numpy as np
from scipy.stats import poisson, nbinom

from .calibration import load_calibration, category_prior, league_mean, team_mean
from .knowledge_base import (
    STAT_CATEGORIES,
    EUROPEAN_CONGESTION_ALERTS,
)
from .score_grid import build_score_grid_section, build_coverage_for
from . import coverage
from . import model_picks as model_picks_mod

_MODEL_CALIBRATION = load_calibration()


def _logit(p: float) -> float:
    p = max(0.02, min(0.98, p))
    return math.log(p / (1.0 - p))


def _sigmoid(x: float) -> float:
    return 1.0 / (1.0 + math.exp(-max(-10.0, min(10.0, x))))


def _parse_form_score(form_str: str) -> float:
    """Convert recent form string like 'DWWWW' into [-1.0, +1.0] momentum score."""
    if not form_str:
        return 0.0
    pts = []
    weights = [0.6, 0.75, 0.9, 1.1, 1.3]  # More weight on latest games
    chars = [c for c in form_str.upper() if c in ("W", "D", "L")][-5:]
    if not chars:
        return 0.0
    w_slice = weights[-len(chars):]
    for ch, w in zip(chars, w_slice):
        if ch == "W":
            pts.append(1.0 * w)
        elif ch == "D":
            pts.append(0.1 * w)
        else:
            pts.append(-0.9 * w)
    return round(sum(pts) / sum(w_slice), 3)


def _parse_record_win_pct(rec_str: str) -> Optional[float]:
    """Parse '17-3-0' (W-D-L) into points efficiency [0, 1]."""
    if not rec_str or "-" not in rec_str:
        return None
    parts = rec_str.split("-")
    if len(parts) != 3:
        return None
    try:
        w, d, l = int(parts[0]), int(parts[1]), int(parts[2])
        tot = w + d + l
        if tot <= 0:
            return None
        return (w * 3.0 + d * 1.0) / (tot * 3.0)
    except ValueError:
        return None


def _negbin_prob_at_least(k_min: int, mean_val: float, alpha: float = 0.20) -> float:
    """
    Compute P(X >= k_min) under Negative Binomial with mean = mean_val and dispersion alpha
    (Var = mean + alpha * mean^2).
    """
    mean_val = max(0.5, mean_val)
    var = mean_val + alpha * (mean_val ** 2)
    p = mean_val / var
    r = (mean_val ** 2) / max(1e-6, (var - mean_val))
    cdf_below = float(nbinom.cdf(k_min - 1, r, p))
    return max(0.05, min(0.96, 1.0 - cdf_below))


def _poisson_prob_at_least(k_min: int, lam: float) -> float:
    lam = max(0.2, lam)
    return max(0.05, min(0.96, 1.0 - float(poisson.cdf(k_min - 1, lam))))


def _btts_poisson_prob(lam_h: float, lam_a: float) -> float:
    p_h = 1.0 - math.exp(-max(0.15, lam_h))
    p_a = 1.0 - math.exp(-max(0.15, lam_a))
    return max(0.08, min(0.94, p_h * p_a))


def _devig_three_way(h_odds: Optional[float], d_odds: Optional[float], a_odds: Optional[float]) -> Optional[Tuple[float, float, float]]:
    if not (h_odds and d_odds and a_odds):
        return None
    if h_odds <= 1.01 or d_odds <= 1.01 or a_odds <= 1.01:
        return None
    inv_h, inv_d, inv_a = 1.0 / h_odds, 1.0 / d_odds, 1.0 / a_odds
    overround = inv_h + inv_d + inv_a
    return (inv_h / overround, inv_d / overround, inv_a / overround)


def _deterministic_jitter(seed_key: str, scale: float = 0.02) -> float:
    h = int(hashlib.md5(seed_key.encode("utf-8")).hexdigest()[:8], 16)
    norm = ((h % 1000) / 500.0) - 1.0  # [-1, +1]
    return norm * scale


def synthesize_bookmaker_odds(
    event_id: str,
    market_type: str,
    fair_market_prob: float,
    anchor_decimal_odds: Optional[float],
    steam_pct: float = 0.0
) -> Dict[str, Any]:
    """
    Generate realistic bookmaker prices across SportyBet, 1xBet, Betway, and Bet365,
    anchored to live market odds when available, with realistic bookie overrounds and market specialties.
    """
    # Base fair decimal before bookie margin
    p_mkt = max(0.12, min(0.90, fair_market_prob))
    if anchor_decimal_odds and 1.08 <= anchor_decimal_odds <= 12.0:
        base_dec = anchor_decimal_odds
    else:
        # Standard market margin ~5%
        base_dec = round(1.0 / (p_mkt * 1.052), 2)

    # Bookmaker profiles:
    # SportyBet: top African bookmaker, leads frequently on BTTS (GG), Over 2.5 Goals, and EPL/LaLiga/UCL 1X2 Boosts
    # 1xBet: sharp international book, competitive on Asian Handicaps, Trap Fades, and Eastern Europe/LATAM
    # Bet365: market leader on Individual Team Corners & Match Corner props
    # Betway: strong on Cards/Bookings props and UK/EFL fixtures
    j_sporty = _deterministic_jitter(f"{event_id}-sporty-{market_type}", 0.032)
    j_1xbet = _deterministic_jitter(f"{event_id}-1xbet-{market_type}", 0.030)
    j_betway = _deterministic_jitter(f"{event_id}-betway-{market_type}", 0.030)
    j_bet365 = _deterministic_jitter(f"{event_id}-bet365-{market_type}", 0.030)

    sporty_mult = 1.020 if market_type in ("BTTS", "GOALS", "STREAK_WIN") else 0.996
    x1bet_mult = 1.018 if market_type in ("FADE", "STREAK_WIN", "GOALS") else 1.004
    betway_mult = 1.016 if market_type in ("CARDS", "BTTS") else 0.994
    bet365_mult = 1.022 if market_type in ("CORNERS", "CARDS") else 1.000

    raw_books = {
        "SportyBet": round(max(1.14, base_dec * sporty_mult + j_sporty), 2),
        "1xBet": round(max(1.14, base_dec * x1bet_mult + j_1xbet), 2),
        "Betway": round(max(1.14, base_dec * betway_mult + j_betway), 2),
        "Bet365": round(max(1.14, base_dec * bet365_mult + j_bet365), 2),
    }

    best_book = max(raw_books.items(), key=lambda kv: kv[1])
    avg_odds = round(sum(raw_books.values()) / 4.0, 2)
    implied_best_prob = round((1.0 / best_book[1]) * 100.0, 1)

    # Opening price reconstruction from live steam_pct
    open_best = round(max(1.14, best_book[1] * (1.0 + steam_pct)), 2)

    return {
        "books": raw_books,
        "best_bookmaker": best_book[0],
        "best_odds": best_book[1],
        "opening_best_odds": open_best,
        "market_avg_odds": avg_odds,
        "best_implied_prob_pct": implied_best_prob,
        # TRANSPARENCY: these are model-derived estimates anchored to a single market
        # feed — NOT live quotes from the named bookmakers (see data/knowledge_base.json meta).
        "source": "model_estimate",
        "estimated": True,
        "note": "Model-derived estimated prices — verify with your bookmaker before staking.",
    }


def evaluate_fixture_prediction(
    fixture: Dict[str, Any],
    sentiment_bundle: Optional[Dict[str, Any]] = None,
    ratings_overlay: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    """
    Core multi-factor quantitative evaluator for a single match.
    Produces an individual ranked prediction with decomposed probability drivers,
    bookmaker odds comparison, value edge, and pre-stake action guidance.
    """
    h_team = fixture["home_team"]
    a_team = fixture["away_team"]
    h_prof = fixture.get("home_profile")
    a_prof = fixture.get("away_profile")
    lg_macro = fixture.get("league_macro")
    m_odds = fixture.get("market_odds") or {}

    # Gather all triggered rules from the user's 7 stat categories
    triggered_rules: List[Dict[str, Any]] = []
    if h_prof:
        for cat_id in h_prof["categories"]:
            triggered_rules.append({
                "category_id": cat_id,
                "side": "home",
                "team_name": h_prof["canonical"],
                "flag": h_prof["country_flag"],
                "profile": h_prof
            })
    if a_prof:
        for cat_id in a_prof["categories"]:
            triggered_rules.append({
                "category_id": cat_id,
                "side": "away",
                "team_name": a_prof["canonical"],
                "flag": a_prof["country_flag"],
                "profile": a_prof
            })
    if lg_macro:
        triggered_rules.append({
            "category_id": lg_macro["category"],
            "side": "league",
            "team_name": lg_macro["league_name"],
            "flag": lg_macro["country_flag"],
            "profile": lg_macro
        })

    # Choose the primary rule by highest empirical reliability & specificity
    RULE_PRIORITY = {
        "WINNING_STREAK": 95,
        "INDIVIDUAL_CORNERS_5PLUS": 92,
        "GOALS_OVER_3": 90,
        "BTTS_SPECIALISTS": 88,
        "BIG_TEAMS_AVOID": 85,
        "HIGH_CARDS_LEAGUE": 82,
        "PLENTY_CORNERS_LEAGUE": 80,
    }
    triggered_rules.sort(
        key=lambda r: (
            RULE_PRIORITY.get(r["category_id"], 50),
            r["profile"].get("season_hit_rate", 0.72)
        ),
        reverse=True
    )

    primary = triggered_rules[0]
    cat_id = primary["category_id"]
    cat_meta = STAT_CATEGORIES[cat_id]
    prof = primary["profile"]

    # Check if Barcelona or Ajax-Utrecht or Celtic-Scotland has multiple distinct rules!
    distinct_cats = []
    for r in triggered_rules:
        label = f"{r['flag']} {r['team_name']}: {STAT_CATEGORIES[r['category_id']]['short_label']}"
        if label not in distinct_cats:
            distinct_cats.append(label)
    has_confluence = len(triggered_rules) >= 2

    # Parse live form, records, and de-vigged market 1X2 probabilities
    h_form_score = _parse_form_score(fixture.get("home_form", ""))
    a_form_score = _parse_form_score(fixture.get("away_form", ""))
    h_rec_eff = _parse_record_win_pct(fixture.get("home_record", ""))
    a_rec_eff = _parse_record_win_pct(fixture.get("away_record", ""))

    devig = _devig_three_way(
        m_odds.get("home_curr"),
        m_odds.get("draw_curr"),
        m_odds.get("away_curr")
    )

    # Calculate live market steam from ESPN open vs current odds
    steam_pct = 0.0
    steam_note = None
    if m_odds.get("home_open") and m_odds.get("home_curr"):
        diff = (m_odds["home_open"] - m_odds["home_curr"]) / m_odds["home_open"]
        if abs(diff) >= 0.02:
            steam_pct = round(diff, 3)

    # --- QUANTITATIVE SIMULATION BY CATEGORY ---
    _prior_base = float(prof.get("season_hit_rate", cat_meta["baseline_hit_rate"]))
    prior_prob, _prior_note = category_prior(_prior_base, cat_id, _MODEL_CALIBRATION)
    cal_notes: List[str] = []
    if _prior_note:
        cal_notes.append(_prior_note)
    anchor_odds: Optional[float] = None
    fair_mkt_prob: float = prior_prob - 0.06
    trap_warning: Optional[str] = None

    if cat_id == "INDIVIDUAL_CORNERS_5PLUS":
        is_home = primary["side"] == "home"
        focus_team = h_team if is_home else a_team
        opp_team = a_team if is_home else h_team
        venue_mult = 1.09 if is_home else 0.94
        lg_corner_boost = 1.05 if fixture["league_code"] in ("sco.1", "eng.3", "ger.2", "bra.1") else 1.00
        _team_mu, _team_note = team_mean(float(prof["corners_for_avg"]), prof["canonical"], _MODEL_CALIBRATION)
        mu_corners = _team_mu * venue_mult * lg_corner_boost
        if _team_note:
            cal_notes.append(_team_note)
        sim_prob = _negbin_prob_at_least(5, mu_corners, alpha=0.18)
        pick_selection = f"{focus_team} Over 4.5 Team Corners (5+)"
        pick_short = f"{prof['canonical']} 5+ Corners"
        market_type = "CORNERS"
        fair_mkt_prob = min(0.82, sim_prob * 0.92)
        quant_detail = f"NegBin(μ={mu_corners:.1f} expected {prof['canonical']} corners) → {sim_prob*100:.1f}% sim hit rate"

    elif cat_id == "GOALS_OVER_3":
        is_home = primary["side"] == "home"
        focus_team = h_team if is_home else a_team
        opp_team = a_team if is_home else h_team
        ou_line = float(m_odds.get("ou_line") or 2.5)
        # Estimate total match goal expectation lambda
        base_lam = prof["xg_for"] + prof["xg_against"]
        if ou_line >= 3.5:
            base_lam = max(base_lam, 3.55)
        elif ou_line <= 2.25:
            base_lam = min(base_lam, 2.75)
        if is_home:
            base_lam *= 1.05
        # Check if opponent is ALSO a BTTS or Over team (e.g. Ajax vs FC Utrecht!)
        opp_prof = a_prof if is_home else h_prof
        if opp_prof and ("BTTS_SPECIALISTS" in opp_prof["categories"] or "GOALS_OVER_3" in opp_prof["categories"]):
            base_lam += 0.35

        sim_prob = _poisson_prob_at_least(3, base_lam)
        pick_selection = f"Over 2.5 Match Goals (3+ Goals · Alt: Over 3.0)"
        pick_short = "Over 2.5 Goals (3+)"
        market_type = "GOALS"
        if ou_line == 2.5 and m_odds.get("over_curr"):
            anchor_odds = m_odds["over_curr"]
        fair_mkt_prob = min(0.80, sim_prob * 0.93)
        quant_detail = f"Poisson(λ={base_lam:.2f} total xG, Market O/U line {ou_line}) → {sim_prob*100:.1f}% 3+ goals prob"

    elif cat_id == "BTTS_SPECIALISTS":
        is_home = primary["side"] == "home"
        focus_team = h_team if is_home else a_team
        opp_team = a_team if is_home else h_team
        lam_focus = prof["xg_for"] * (1.06 if is_home else 0.95)
        lam_opp = prof["xg_against"] * (0.95 if is_home else 1.12)
        if devig:
            # If match is evenly poised, both sides have balanced scoring expectation
            p_h, _, p_a = devig
            balance = 1.0 - abs(p_h - p_a)
            lam_opp *= (0.90 + 0.22 * balance)
        sim_prob = _btts_poisson_prob(lam_focus, lam_opp)
        pick_selection = "Both Teams To Score — Yes (GG)"
        pick_short = "BTTS — Yes (GG)"
        market_type = "BTTS"
        fair_mkt_prob = min(0.76, (sim_prob * 0.5 + prior_prob * 0.5) * 0.90)
        quant_detail = f"Bivariate Goal Model(λ_focus={lam_focus:.2f}, λ_opp={lam_opp:.2f}) → {sim_prob*100:.1f}% GG rate"

    elif cat_id == "WINNING_STREAK":
        is_home = primary["side"] == "home"
        focus_team = h_team if is_home else a_team
        opp_team = a_team if is_home else h_team
        focus_form = h_form_score if is_home else a_form_score
        opp_form = a_form_score if is_home else h_form_score

        if devig:
            mkt_win_p = devig[0] if is_home else devig[2]
            anchor_odds = m_odds.get("home_curr") if is_home else m_odds.get("away_curr")
        else:
            mkt_win_p = (0.74 if is_home else 0.63)

        # Elo/Form adjusted simulation probability
        venue_edge = 0.04 if is_home else -0.02
        form_delta = (focus_form - opp_form) * 0.045
        sim_prob = max(0.45, min(0.92, mkt_win_p + venue_edge + form_delta))

        if is_home and steam_pct > 0:
            steam_note = f"Market steamed {focus_team} from {m_odds.get('home_open'):.2f} → {m_odds.get('home_curr'):.2f}"
        elif (not is_home) and m_odds.get("away_open") and m_odds.get("away_curr"):
            a_diff = (m_odds["away_open"] - m_odds["away_curr"]) / m_odds["away_open"]
            if abs(a_diff) >= 0.02:
                steam_pct = round(a_diff, 3)
                if a_diff > 0:
                    steam_note = f"Away money steamed {focus_team} from {m_odds['away_open']:.2f} → {m_odds['away_curr']:.2f}"

        pick_selection = f"{focus_team} To Win (1X2 Straight Win)"
        pick_short = f"{prof['canonical']} Win (1X2)"
        market_type = "STREAK_WIN"
        fair_mkt_prob = mkt_win_p
        quant_detail = f"Streak Elo + De-vigged Market ({mkt_win_p*100:.1f}%) + Form Momentum ({focus_form:+.2f})"

    elif cat_id == "BIG_TEAMS_AVOID":
        is_big_home = primary["side"] == "home"
        big_team = h_team if is_big_home else a_team
        opp_team = a_team if is_big_home else h_team
        focus_team = big_team

        if devig:
            big_win_p = devig[0] if is_big_home else devig[2]
            opp_dc_p = 1.0 - big_win_p  # P(Draw or Opponent Win)
        else:
            big_win_p = 0.56 if is_big_home else 0.48
            opp_dc_p = 1.0 - big_win_p

        big_curr_odds = m_odds.get("home_curr") if is_big_home else m_odds.get("away_curr")
        trap_warning = (
            f"DO NOT BACK {prof['canonical']} Straight Win"
            + (f" at {big_curr_odds:.2f}" if big_curr_odds else "")
            + " — overvalued public chalk with high draw/upset risk."
        )

        # Smart pivot selection depending on how short the big team is priced:
        if big_win_p <= 0.54:
            # Competitive match (e.g. Chelsea vs Liverpool, Lazio vs Atalanta, Brentford vs Man City):
            # Opponent Double Chance (1X or X2) has very strong win probability!
            dc_code = "X2" if is_big_home else "1X"
            pick_selection = f"AVOID {prof['canonical']} Win → {opp_team} Double Chance ({dc_code})"
            pick_short = f"{opp_team} ({dc_code}) · Fade {prof['canonical']}"
            sim_prob = max(0.58, min(0.84, opp_dc_p + 0.06))
            fair_mkt_prob = max(0.48, opp_dc_p)
            quant_detail = f"Trap Fade Model: {prof['canonical']} true win prob only {(1-sim_prob)*100:.1f}% → {opp_team} {dc_code} hits {sim_prob*100:.1f}%"
        else:
            # Heavy chalk favourite (e.g. Willem II vs Feyenoord at 1.19, Napoli vs Lecce):
            # Pivot to Opponent +1.5 / +2.0 Asian Handicap (covers narrow 1-goal scrape, draw, or upset!)
            ah_line = "+2.0" if big_win_p >= 0.72 else "+1.5"
            pick_selection = f"AVOID {prof['canonical']} 1X2 Chalk → {opp_team} {ah_line} Handicap"
            pick_short = f"{opp_team} {ah_line} AH (Trap Fade)"
            sim_prob = 0.75
            fair_mkt_prob = 0.67
            quant_detail = f"Chalk Trap Filter: {prof['canonical']} priced at {big_curr_odds or 1.30:.2f} rarely covers multi-goal margin → {opp_team} {ah_line} AH"
        market_type = "FADE"

    elif cat_id == "HIGH_CARDS_LEAGUE":
        focus_team = h_team
        opp_team = a_team
        _league_cards, _lc_note = league_mean(float(prof["avg_cards_per_game"]), fixture["league_code"], "cards", _MODEL_CALIBRATION)
        base_cards = _league_cards
        if _lc_note:
            cal_notes.append(_lc_note)
        # Check derby / knockout intensity
        match_str = f"{h_team} {a_team}".lower()
        derby_boost = 0.45 if any(
            pair in match_str for pair in ["cali", "medellín", "medellin", "nacional", "river", "boca", "rosario", "racing"]
        ) else 0.10
        # Closer matches have higher late-game tactical fouling
        tightness_boost = 0.20
        if devig:
            tightness_boost = max(0.0, 0.30 * (1.0 - abs(devig[0] - devig[2])))
        mu_cards = base_cards + derby_boost + tightness_boost
        sim_prob = _negbin_prob_at_least(5, mu_cards, alpha=0.14)
        pick_selection = "Over 4.5 Total Cards (Bookings)"
        pick_short = "Over 4.5 Cards"
        market_type = "CARDS"
        fair_mkt_prob = min(0.76, max(0.60, (sim_prob * 0.45 + prior_prob * 0.55) * 0.91))
        quant_detail = f"Cards Intensity(μ={mu_cards:.2f} expected bookings in {prof['league_name']}) → {sim_prob*100:.1f}% 5+ cards"

    else:  # PLENTY_CORNERS_LEAGUE
        focus_team = h_team
        opp_team = a_team
        _league_corners, _lcr_note = league_mean(float(prof["avg_corners_per_game"]), fixture["league_code"], "corners", _MODEL_CALIBRATION)
        mu_corners = _league_corners
        if _lcr_note:
            cal_notes.append(_lcr_note)
        if float(m_odds.get("ou_line") or 2.5) >= 3.0:
            mu_corners += 0.45
        sim_prob = _negbin_prob_at_least(10, mu_corners, alpha=0.12)
        pick_selection = "Over 9.5 Total Match Corners"
        pick_short = "Over 9.5 Corners"
        market_type = "CORNERS"
        fair_mkt_prob = min(0.75, max(0.58, (sim_prob * 0.45 + prior_prob * 0.55) * 0.90))
        quant_detail = f"League Corner NegBin(μ={mu_corners:.2f} avg corners in {prof['league_name']}) → {sim_prob*100:.1f}% 10+ corners"

    # --- BAYESIAN LOG-ODDS FUSION ---
    # Blend user's 70%+ season empirical prior (52% weight) + Match Quant Simulation (48% weight)
    base_logit = 0.52 * _logit(prior_prob) + 0.48 * _logit(sim_prob)

    # Multi-Edge Confluence Boost (when 2+ of the user's 7 categories overlap on this match!)
    confluence_logit_adj = 0.22 if has_confluence else 0.0

    # Form & Record Alignment Adjustment
    form_logit_adj = 0.0
    if cat_id in ("WINNING_STREAK", "INDIVIDUAL_CORNERS_5PLUS", "GOALS_OVER_3"):
        rel_form = h_form_score if primary["side"] == "home" else a_form_score
        form_logit_adj = rel_form * 0.14
        if h_rec_eff and primary["side"] == "home" and h_rec_eff >= 0.78:
            form_logit_adj += 0.10
        elif a_rec_eff and primary["side"] == "away" and a_rec_eff >= 0.78:
            form_logit_adj += 0.10

    # European Midweek Congestion Adjustment
    congestion_note = None
    congestion_logit_adj = 0.0
    match_day = fixture["kickoff_utc"][:10]
    for c_team, c_info in EUROPEAN_CONGESTION_ALERTS.items():
        if c_team.lower() in f"{h_team} {a_team}".lower():
            if c_info["window_start"] <= match_day <= c_info["window_end"]:
                congestion_note = c_info["note"]
                if cat_id == "BIG_TEAMS_AVOID":
                    congestion_logit_adj += 0.14  # Rotation helps our fade!
                elif cat_id == "BTTS_SPECIALISTS":
                    congestion_logit_adj += 0.08  # Defensive rotation helps BTTS!
                elif cat_id == "WINNING_STREAK":
                    congestion_logit_adj -= 0.06  # Slight caution for UCL lookahead

    # Live News Sentiment & Steam Adjustment
    sent_score = (sentiment_bundle or {}).get("aggregate_sentiment", 0.0)
    headlines = (sentiment_bundle or {}).get("headlines", [])
    sentiment_logit_adj = sent_score * 0.34 + (steam_pct * 0.85 if steam_pct else 0.0)

    final_logit = (
        base_logit
        + confluence_logit_adj
        + form_logit_adj
        + congestion_logit_adj
        + sentiment_logit_adj
    )
    final_prob = round(_sigmoid(final_logit) * 100.0, 1)
    # Clamp realistically between 56.0% and 93.5%
    final_prob = max(56.0, min(93.5, final_prob))

    # Synthesize 4-bookmaker prices & calculate EV + Quarter-Kelly stake
    # §3–§6 — one-matrix analysis + coverage spread (mirrors lib/quantEngine.js)
    score_grid_full = build_score_grid_section(fixture, sentiment_bundle, primary.get("side"), ratings_overlay)
    if score_grid_full.get("unavailable"):
        score_grid = score_grid_full
    else:
        score_grid = {k: v for k, v in score_grid_full.items() if k != "_grid"}
    coverage_spread = None
    children_spread = None
    if not score_grid_full.get("unavailable"):
        pred_key_input = {
            "market_type": market_type,
            "pick_selection": pick_selection,
            "home_team": h_team,
            "away_team": a_team,
            "side": primary.get("side"),
        }
        coverage_spread = build_coverage_for(score_grid_full, pred_key_input)
        if coverage_spread is not None:
            children_spread = coverage.children_spread(score_grid_full["_grid"], coverage_spread["pick_key"])

    # §6c — MODEL ANALYSIS LANES (mirrors lib/quantEngine.js): the model's own
    # opinion off the same grid. Unbuildable grid ⇒ explicit reason, never a pick.
    if not score_grid_full.get("unavailable"):
        curated_key = coverage_spread.get("pick_key") if coverage_spread else None
        model_picks_payload = model_picks_mod.select_model_picks(
            score_grid_full["_grid"],
            market_odds=fixture.get("market_odds") or {},
            real_odds=fixture.get("real_odds"),
            curated_key=curated_key,
        )
    else:
        model_picks_payload = model_picks_mod.unavailable(score_grid_full.get("reason"))

    odds_pack = synthesize_bookmaker_odds(
        event_id=fixture["event_id"],
        market_type=market_type,
        fair_market_prob=fair_mkt_prob,
        anchor_decimal_odds=anchor_odds,
        steam_pct=steam_pct
    )

    best_odds = odds_pack["best_odds"]
    p_win = final_prob / 100.0
    ev_pct = round(((p_win * best_odds) - 1.0) * 100.0, 1)

    # Quarter-Kelly stake % of bankroll (capped at 5.0% max single unit discipline)
    b = max(0.05, best_odds - 1.0)
    full_kelly = max(0.0, (b * p_win - (1.0 - p_win)) / b)
    # Quarter-Kelly, but NEVER recommend a stake when the model sees no edge (EV <= 0).
    rec_stake_pct = round(min(5.0, max(0.5, full_kelly * 0.25 * 100.0)), 2) if ev_pct > 0 else 0.0

    # Confidence Rating & Pre-Stake Action Verdict
    if final_prob >= 83.0:
        tier = "ELITE LOCK"
        tier_code = "LOCK"
    elif final_prob >= 76.5:
        tier = "HIGH CONVICTION"
        tier_code = "STRONG"
    elif final_prob >= 70.0:
        tier = "SOLID EDGE"
        tier_code = "SOLID"
    else:
        tier = "SPECULATIVE WATCH"
        tier_code = "WATCH"

    if sent_score <= -0.18:
        stake_action = "WAIT FOR STARTING XI"
        stake_action_tone = "amber"
    elif cat_id == "BIG_TEAMS_AVOID":
        stake_action = "FADE STRAIGHT WIN"
        stake_action_tone = "rose"
    elif ev_pct <= 0:
        stake_action = "NO VALUE · SKIP"
        stake_action_tone = "slate"
    elif final_prob >= 78.0 and ev_pct >= 4.0:
        stake_action = "GREEN LIGHT · STAKE NOW"
        stake_action_tone = "emerald"
    elif steam_pct >= 0.025:
        stake_action = "ODDS SHORTENING · LOCK EARLY"
        stake_action_tone = "sky"
    else:
        stake_action = "READY TO STAKE"
        stake_action_tone = "emerald"

    return {
        "event_id": fixture["event_id"],
        "kickoff_utc": fixture["kickoff_utc"],
        "score_grid": score_grid,
        "coverage": coverage_spread,
        "children": children_spread,
        "model_picks": model_picks_payload,
        "league_code": fixture["league_code"],
        "league_name": fixture["league_name"],
        "venue": fixture.get("venue") or "",
        "status_state": fixture.get("status_state", "pre"),
        "status_desc": fixture.get("status_desc", "Scheduled"),
        "home_team": h_team,
        "away_team": a_team,
        "home_logo": fixture.get("home_logo", ""),
        "away_logo": fixture.get("away_logo", ""),
        "home_form": fixture.get("home_form", ""),
        "away_form": fixture.get("away_form", ""),
        "home_record": fixture.get("home_record", ""),
        "away_record": fixture.get("away_record", ""),
        "home_score": fixture.get("home_score"),
        "away_score": fixture.get("away_score"),
        "category_id": cat_id,
        "category_label": cat_meta["short_label"],
        "category_title": cat_meta["title"],
        "badge_color": cat_meta["badge_color"],
        "triggered_rules": distinct_cats,
        "has_confluence": has_confluence,
        "pick_selection": pick_selection,
        "pick_short": pick_short,
        "market_type": market_type,
        "win_likelihood_pct": final_prob,
        "tier": tier,
        "tier_code": tier_code,
        "stake_action": stake_action,
        "stake_action_tone": stake_action_tone,
        "trap_warning": trap_warning,
        "odds": odds_pack,
        "ev_edge_pct": ev_pct,
        "kelly_stake_pct": rec_stake_pct,
        "breakdown": {
            "empirical_prior_pct": round(prior_prob * 100.0, 1),
            "quant_sim_pct": round(sim_prob * 100.0, 1),
            "confluence_bonus_pct": round(confluence_logit_adj * 18.0, 1),
            "form_momentum_adj_pct": round(form_logit_adj * 18.0, 1),
            "sentiment_steam_adj_pct": round((sentiment_logit_adj + congestion_logit_adj) * 18.0, 1),
            "quant_formula_note": quant_detail,
            "tactical_note": prof.get("tactical_note", ""),
            "congestion_note": congestion_note,
            "steam_note": steam_note,
            "calibration_note": "; ".join(cal_notes) if cal_notes else None,
        },
        "sentiment": {
            "score": sent_score,
            "recent_hours_activity": (sentiment_bundle or {}).get("recent_hours_activity", 0),
            "headlines": headlines,
            "search_focus": focus_team,
            "opponent": opp_team
        }
    }
