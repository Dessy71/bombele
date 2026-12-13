"""Unit tests for the local Python engine (stdlib unittest).

Run from the local_python/ directory:
    python -m unittest discover -s tests -t . -v
"""
import json
import os
import tempfile
import unittest

from engine import knowledge_base as kb
from engine import sentiment_engine as se
from engine import snapshot_store as ss
from engine.live_data import american_to_decimal
from engine.pipeline import resolve_week_window
from engine.quant_model import (
    _btts_poisson_prob,
    _negbin_prob_at_least,
    _parse_form_score,
    _parse_record_win_pct,
    _poisson_prob_at_least,
    evaluate_fixture_prediction,
    synthesize_bookmaker_odds,
)

DATA_FILE = os.path.normpath(
    os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "data", "knowledge_base.json")
)


class KnowledgeBaseTests(unittest.TestCase):
    def test_loaded_from_shared_json(self):
        with open(DATA_FILE, encoding="utf-8") as f:
            raw = json.load(f)
        self.assertEqual(kb.TEAM_PROFILES, raw["team_profiles"])
        self.assertEqual(kb.WEEKLY_DROPS, raw["weekly_drops"])
        self.assertEqual(kb.STAT_CATEGORIES, raw["stat_categories"])
        self.assertEqual(kb.SENTIMENT_LEXICON, raw["sentiment_lexicon"])
        self.assertEqual(kb.RIVALRY_KEYWORDS, raw["rivalry_keywords"])

    def test_shapes(self):
        self.assertEqual(len(kb.TEAM_PROFILES), 24)
        self.assertEqual(len(kb.WEEKLY_DROPS), 12)
        self.assertEqual(len(kb.STAT_CATEGORIES), 7)
        self.assertEqual(len(kb.LEAGUE_MACRO_PROFILES), 10)
        for t in kb.TEAM_PROFILES:
            for c in t["categories"]:
                self.assertIn(c, kb.STAT_CATEGORIES)

    def test_match_team_profile(self):
        self.assertEqual(kb.match_team_profile("Celtic FC")["canonical"], "Celtic")
        self.assertEqual(kb.match_team_profile("Barça")["canonical"], "FC Barcelona")
        self.assertIsNone(kb.match_team_profile("Barcelona SC"))  # Ecuadorian club
        self.assertIsNone(kb.match_team_profile("Club Brugge NXT"))  # reserve side
        self.assertIsNone(kb.match_team_profile("Ajax II"))
        self.assertIsNone(kb.match_team_profile("Foo B Bar"))
        self.assertIsNone(kb.match_team_profile(""))
        self.assertIsNone(kb.match_team_profile(None))
        self.assertIsNone(kb.match_team_profile("Some Random FC"))


class OddsConversionTests(unittest.TestCase):
    def test_american_to_decimal(self):
        self.assertEqual(american_to_decimal(100), 2.0)
        self.assertEqual(american_to_decimal("+150"), 2.5)
        self.assertEqual(american_to_decimal(-200), 1.5)
        self.assertEqual(american_to_decimal("EVEN"), 2.0)
        self.assertIsNone(american_to_decimal("OFF"))
        self.assertIsNone(american_to_decimal(0))
        self.assertIsNone(american_to_decimal("garbage"))
        self.assertIsNone(american_to_decimal(None))


class MathHelperTests(unittest.TestCase):
    def test_poisson_prob_at_least(self):
        self.assertAlmostEqual(_poisson_prob_at_least(3, 2.5), 0.4561867, places=4)
        self.assertEqual(_poisson_prob_at_least(1, 50), 0.96)
        self.assertEqual(_poisson_prob_at_least(20, 0.3), 0.05)
        self.assertGreater(_poisson_prob_at_least(3, 4), _poisson_prob_at_least(3, 2))

    def test_negbin_prob_at_least(self):
        self.assertGreater(_negbin_prob_at_least(5, 10, 0.18), _negbin_prob_at_least(5, 4, 0.18))
        self.assertEqual(_negbin_prob_at_least(1, 100, 0.2), 0.96)

    def test_btts_prob(self):
        self.assertAlmostEqual(_btts_poisson_prob(3, 3), 0.9029, places=3)
        self.assertEqual(_btts_poisson_prob(0.01, 0.01), 0.08)

    def test_form_and_record_parsing(self):
        self.assertEqual(_parse_form_score("WWWWW"), 1.0)
        self.assertEqual(_parse_form_score("LLLLL"), -0.9)
        self.assertEqual(_parse_form_score(""), 0.0)
        self.assertAlmostEqual(_parse_form_score("DWWWW"), 0.884, places=3)
        self.assertAlmostEqual(_parse_record_win_pct("17-3-0"), 0.9)  # (17*3+3)/(20*3)
        self.assertIsNone(_parse_record_win_pct("0-0-0"))
        self.assertIsNone(_parse_record_win_pct("abc"))


class SentimentTests(unittest.TestCase):
    def test_lexicons_come_from_shared_json(self):
        with open(DATA_FILE, encoding="utf-8") as f:
            raw = json.load(f)
        lex = raw["sentiment_lexicon"]
        self.assertEqual(se.INJURY_ROTATION_TERMS, lex["injury_rotation"])
        self.assertEqual(se.BULLISH_FORM_TERMS, lex["bullish_form"])
        self.assertEqual(se.CHAOS_INTENSITY_TERMS, lex["chaos_intensity"])
        self.assertEqual(se.DEFENSIVE_VULNERABILITY_TERMS, lex["defensive_vulnerability"])

    def test_scores_match_market_direction(self):
        goals = se.score_headline_for_market(
            "Hat-trick thriller as the title race heats up", "GOALS_OVER_3", "PSV", "Ajax"
        )
        self.assertGreater(goals["score"], 0)
        self.assertEqual(goals["tag"], "BULLISH")

        streak = se.score_headline_for_market(
            "Star striker ruled out with injury", "WINNING_STREAK", "Celtic", "Rangers"
        )
        self.assertLess(streak["score"], 0)
        self.assertEqual(streak["tag"], "CAUTION")

        fade = se.score_headline_for_market(
            "Manchester City crisis: star ruled out, manager under pressure",
            "BIG_TEAMS_AVOID", "Manchester City", "Brentford",
        )
        self.assertGreater(fade["score"], 0)


class OddsSynthesisTests(unittest.TestCase):
    def test_deterministic_floored_and_labeled(self):
        a = synthesize_bookmaker_odds("evt-1", "GOALS", 0.6, 1.9, 0.02)
        b = synthesize_bookmaker_odds("evt-1", "GOALS", 0.6, 1.9, 0.02)
        self.assertEqual(a, b)
        for v in a["books"].values():
            self.assertGreaterEqual(v, 1.14)
        self.assertEqual(a["books"][a["best_bookmaker"]], a["best_odds"])
        self.assertEqual(a["source"], "model_estimate")
        self.assertTrue(a["estimated"])
        self.assertIn("verify", a["note"])


def _fixture(**overrides):
    base = {
        "event_id": "test-event",
        "kickoff_utc": "2026-12-15T15:00:00Z",
        "league_code": "sco.1",
        "league_name": "Scottish Premiership",
        "home_team": "Celtic",
        "away_team": "Rangers",
        "home_form": "WWWDW",
        "away_form": "LWDLW",
        "home_record": "12-2-1",
        "away_record": "10-3-2",
        "home_profile": kb.match_team_profile("Celtic"),
        "away_profile": kb.match_team_profile("Rangers"),
        "league_macro": kb.LEAGUE_MACRO_PROFILES["sco.1"],
        "market_odds": {
            "home_open": 1.5, "home_curr": 1.45,
            "draw_open": 4.2, "draw_curr": 4.3,
            "away_open": 4.6, "away_curr": 4.8,
            "ou_line": 2.5, "over_curr": 1.85,
        },
        "venue": "",
        "status_state": "pre",
        "status_desc": "Scheduled",
        "home_logo": "",
        "away_logo": "",
        "home_score": None,
        "away_score": None,
    }
    base.update(overrides)
    return base


NEUTRAL = {"aggregate_sentiment": 0.0, "recent_hours_activity": 0, "headlines": []}


class PredictionTests(unittest.TestCase):
    def test_prediction_shape_and_bounds(self):
        p = evaluate_fixture_prediction(_fixture(), NEUTRAL)
        self.assertGreaterEqual(p["win_likelihood_pct"], 56.0)
        self.assertLessEqual(p["win_likelihood_pct"], 93.5)
        self.assertIn(p["tier"], {"ELITE LOCK", "HIGH CONVICTION", "SOLID EDGE", "SPECULATIVE WATCH"})
        self.assertEqual(p["odds"]["source"], "model_estimate")
        self.assertEqual(len(p["odds"]["books"]), 4)
        self.assertGreaterEqual(len(p["triggered_rules"]), 1)

    def test_no_stake_when_no_edge(self):
        variants = [
            {},
            {"home_curr": 1.05, "draw_curr": 12, "away_curr": 25, "ou_line": 2.5},
            {"home_curr": 25, "draw_curr": 12, "away_curr": 1.05, "ou_line": 2.5},
            {"home_curr": 1.9, "draw_curr": 3.4, "away_curr": 4.1, "ou_line": 3.5},
            {"home_curr": 6.0, "draw_curr": 4.2, "away_curr": 1.5, "ou_line": 2.25},
        ]
        for odds in variants:
            p = evaluate_fixture_prediction(_fixture(market_odds=odds), NEUTRAL)
            self.assertGreaterEqual(p["win_likelihood_pct"], 56.0)
            self.assertLessEqual(p["win_likelihood_pct"], 93.5)
            if p["ev_edge_pct"] <= 0:
                self.assertEqual(p["kelly_stake_pct"], 0.0, f"stake without edge: {odds}")
            else:
                self.assertGreater(p["kelly_stake_pct"], 0)

    def test_trap_fade_fixture(self):
        p = evaluate_fixture_prediction(
            _fixture(
                home_team="Brentford",
                away_team="Manchester City",
                home_profile=None,
                away_profile=kb.match_team_profile("Manchester City"),
                league_macro=None,
                market_odds={"home_curr": 3.6, "draw_curr": 3.5, "away_curr": 2.05},
            ),
            NEUTRAL,
        )
        self.assertEqual(p["category_id"], "BIG_TEAMS_AVOID")
        self.assertIn("DO NOT BACK", p["trap_warning"])
        self.assertEqual(p["stake_action"], "FADE STRAIGHT WIN")


class SnapshotStoreTests(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self._orig = ss.DB_PATH
        ss.DB_PATH = os.path.join(self._tmp.name, "test_snapshots.db")

    def tearDown(self):
        ss.DB_PATH = self._orig
        self._tmp.cleanup()

    def test_save_get_count_roundtrip(self):
        preds = [{"event_id": "e1", "rank": 1, "win_likelihood_pct": 80.0, "ev_edge_pct": 5.0,
                  "odds": {"best_odds": 1.9, "opening_best_odds": 1.8},
                  "breakdown": {"sentiment_steam_adj_pct": 2.0},
                  "home_team": "Celtic", "away_team": "Rangers", "league_name": "X",
                  "pick_short": "p", "stake_action": "s", "sentiment": {"headlines": []}}]
        ts = ss.save_snapshot("2026-W49", "LIVE", preds)
        self.assertTrue(ts)
        latest = ss.get_latest_snapshot("2026-W49", "LIVE")
        self.assertIsNotNone(latest)
        self.assertEqual(latest["predictions"][0]["event_id"], "e1")
        self.assertIsNone(ss.get_latest_snapshot("2026-W49", "OPENING_DROP"))
        self.assertEqual(ss.get_snapshot_count("2026-W49"), 1)

    def test_default_db_path_is_inside_project(self):
        # The module default must be project-relative (local_python/data/snapshots.db),
        # never a hardcoded absolute path from another machine/project.
        self.assertTrue(ss._DEFAULT_DB_PATH.endswith(os.path.join("local_python", "data", "snapshots.db")))
        self.assertNotIn("football_edge_ai", ss._DEFAULT_DB_PATH)


class PipelineWindowTests(unittest.TestCase):
    def test_known_week_resolves(self):
        w = resolve_week_window("2026-W49")
        self.assertEqual(w["week_id"], "2026-W49")

    def test_unknown_week_falls_back_to_current_drop(self):
        from engine.knowledge_base import resolve_current_drop
        w = resolve_week_window("nope")
        self.assertEqual(w["week_id"], resolve_current_drop()["week_id"])

    def test_custom_window_validates(self):
        with self.assertRaises(ValueError):
            resolve_week_window("x", "2027-02-30", "2027-03-05")
        with self.assertRaises(ValueError):
            resolve_week_window("x", "2027-01-10", "2027-01-01")

    def test_custom_window_truncates_to_10_days(self):
        w = resolve_week_window("x", "2027-01-01", "2027-02-01")
        self.assertEqual(w["start_date"], "2027-01-01")
        self.assertEqual(w["end_date"], "2027-01-10")
        self.assertTrue(w["window_truncated"])
        self.assertIn("capped", w["window_note"])


class CurrentDropTests(unittest.TestCase):
    def test_containing_window_wins(self):
        self.assertEqual(kb.resolve_current_drop("2026-12-08")["week_id"], "2026-W49")
        self.assertEqual(kb.resolve_current_drop("2026-12-11")["week_id"], "2026-W50")
        self.assertEqual(kb.resolve_current_drop("2026-12-31")["week_id"], "2026-W52")

    def test_gap_picks_next_upcoming(self):
        # 2027-W04 ends 2027-01-28; next drop is 2027-W06 (Feb 5)
        self.assertEqual(kb.resolve_current_drop("2027-01-31")["week_id"], "2027-W06")

    def test_after_season_picks_last(self):
        self.assertEqual(kb.resolve_current_drop("2027-12-01")["week_id"], "2027-W18")

    def test_before_season_picks_first(self):
        self.assertEqual(kb.resolve_current_drop("2026-11-01")["week_id"], "2026-W49")

    def test_drop_status(self):
        d = {"start_date": "2026-12-04", "end_date": "2026-12-10"}
        self.assertEqual(kb.drop_status_for(d, "2026-12-03"), "UPCOMING")
        self.assertEqual(kb.drop_status_for(d, "2026-12-08"), "LIVE_ACTIVE")
        self.assertEqual(kb.drop_status_for(d, "2026-12-11"), "COMPLETED")


class ChildrenMarketTests(unittest.TestCase):
    """§6b — subset ("children") markets: every child settles when the pick settles."""

    def setUp(self):
        from engine import match_grid as mg, coverage as cov
        self.mg = mg
        self.cov = cov
        self.grid = mg.build_grid(1.6, 1.3)

    def test_child_keys_settle_sanely(self):
        settles = self.mg.settles
        self.assertFalse(settles("ou:0.5:over", 0, 0))
        self.assertTrue(settles("ou:0.5:over", 1, 0))
        self.assertTrue(settles("ou:0.5:under", 0, 0))
        self.assertFalse(settles("ou:1.5:over", 1, 0))
        self.assertTrue(settles("ou:1.5:over", 1, 1))
        self.assertTrue(settles("tt:home:0.5:over", 1, 0))
        self.assertFalse(settles("tt:home:0.5:over", 0, 3))
        self.assertTrue(settles("tt:home:0.5:under", 0, 3))
        self.assertFalse(settles("tt:away:0.5:over", 0, 0))
        self.assertTrue(settles("tt:away:0.5:over", 4, 1))
        # pre-existing behaviour unchanged
        self.assertTrue(settles("ou:2.5:over", 2, 1))
        self.assertTrue(settles("tt:home:3.5:over", 4, 0))
        with self.assertRaises(ValueError):
            settles("ou:bogus", 1, 1)

    def test_btts_yes_children_are_the_guaranteed_subsets(self):
        out = self.cov.children_spread(self.grid, "btts:yes")
        keys = {l["key"] for l in out["legs"]}
        for expected in ("tt:home:0.5:over", "tt:away:0.5:over", "ou:1.5:over", "ou:0.5:over"):
            self.assertIn(expected, keys)
        for leg in out["legs"]:
            self.assertAlmostEqual(leg["conditional"], 1.0, places=9)
            self.assertTrue(leg["implied_by_pick"])

    def test_children_are_exactly_the_superset_scorelines(self):
        pool = [*self.mg.MARKET_KEYS, *self.mg.CHILD_MARKET_KEYS]
        for pick_key in ("1x2:home", "1x2:away", "1x2:draw", "dc:1X", "dc:X2", "dc:12",
                         "ou:2.5:over", "ou:2.5:under", "btts:yes", "btts:no"):
            out = self.cov.children_spread(self.grid, pick_key)
            pick_mass = self.mg.price_from_grid(self.grid, pick_key)
            true_children = []
            for key in pool:
                if key == pick_key:
                    continue
                joint = 0.0
                for x in range(10):
                    for y in range(10):
                        if self.mg.settles(pick_key, x, y) and self.mg.settles(key, x, y):
                            joint += self.grid[x][y]
                if abs(joint - pick_mass) <= 1e-9:
                    true_children.append(key)
            self.assertEqual(sorted(l["key"] for l in out["legs"]), sorted(true_children), pick_key)

    def test_children_can_hit_while_pick_misses(self):
        out = self.cov.children_spread(self.grid, "btts:yes")
        over15 = next(l for l in out["legs"] if l["key"] == "ou:1.5:over")
        self.assertIsNotNone(over15)
        child_only = sum(
            1 for x in range(10) for y in range(10)
            if self.mg.settles("ou:1.5:over", x, y) and not self.mg.settles("btts:yes", x, y)
        )
        self.assertGreater(child_only, 0)

    def test_pick_never_its_own_child_and_empty_when_nothing_entailed(self):
        out = self.cov.children_spread(self.grid, "dc:12")
        self.assertNotIn("dc:12", [l["key"] for l in out["legs"]])
        under25 = self.cov.children_spread(self.grid, "ou:2.5:under")["legs"]
        self.assertEqual(sorted(l["key"] for l in under25), ["tt:away:3.5:under", "tt:home:3.5:under"])
        self.assertEqual(self.cov.children_spread(self.grid, "btts:no")["legs"], [])


if __name__ == "__main__":
    unittest.main()
