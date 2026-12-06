"""
Unit tests for the post-match grader and the calibration overlay.
All tests are offline (synthetic fixtures/stats) — no network access required.
"""

import json
import os
import tempfile
import unittest

from engine import results_store
from engine.calibration import (
    blend,
    category_prior,
    league_mean,
    team_mean,
    calibration_summary,
    load_calibration,
)
from engine.grader import grade_prediction, parse_summary_stats, _focus_side


def _match(home, away, hs, as_, stats=None, league="test.1"):
    return {
        "event_id": "espn-123",
        "kickoff_utc": "2026-12-06T19:00:00Z",
        "league_code": league,
        "league_name": "Test League",
        "home_team": home,
        "away_team": away,
        "home_score": hs,
        "away_score": as_,
        "status_state": "post",
        "status_desc": "Final",
        "stats": stats or {},
    }


def _pred(market_type, category_id, pick, short=None, prob=70.0):
    return {
        "event_id": "espn-123",
        "category_id": category_id,
        "market_type": market_type,
        "pick_selection": pick,
        "pick_short": short or pick,
        "win_likelihood_pct": prob,
    }


class BlendTests(unittest.TestCase):
    def test_blend_no_observation_returns_kb(self):
        self.assertEqual(blend(0.75, 0.9, 0, 8.0), 0.75)

    def test_blend_shrinkage_toward_kb(self):
        # n == n0 (8) → halfway between kb and observed
        self.assertAlmostEqual(blend(0.8, 0.4, 8, 8.0), 0.6, places=6)
        # Large n → close to observed
        self.assertAlmostEqual(blend(0.8, 0.4, 80, 8.0), 0.43636363, places=6)

    def test_category_prior_requires_min_sample(self):
        calib = {"categories": {"GOALS_OVER_3": {"n": 2, "hits": 2}}, "leagues": {}, "teams": {}}
        prior, note = category_prior(0.75, "GOALS_OVER_3", calib)
        self.assertEqual(prior, 0.75)
        self.assertIsNone(note)
        calib["categories"]["GOALS_OVER_3"] = {"n": 10, "hits": 9}
        prior, note = category_prior(0.75, "GOALS_OVER_3", calib)
        self.assertGreater(prior, 0.75)
        self.assertIn("n=10", note)

    def test_league_and_team_means_gated(self):
        calib = {
            "categories": {},
            "leagues": {"eng.1": {"corners_n": 2, "corners_avg_obs": 12.0, "cards_n": 5, "cards_avg_obs": 6.0}},
            "teams": {"Celtic": {"n": 3, "corners_for_avg_obs": 9.0}},
        }
        v, note = league_mean(10.0, "eng.1", "corners", calib)
        self.assertEqual(v, 10.0)  # n=2 < min 3
        v, note = league_mean(4.2, "eng.1", "cards", calib)
        self.assertGreater(v, 4.2)  # obs 6.0 pulls up
        v, note = team_mean(8.0, "Celtic", calib)
        self.assertEqual(v, 8.0)  # n=3 < min 4
        calib["teams"]["Celtic"] = {"n": 6, "corners_for_avg_obs": 10.0}
        v, note = team_mean(8.0, "Celtic", calib)
        self.assertGreater(v, 8.0)

    def test_calibration_summary_shape(self):
        calib = {
            "as_of": "2026-12-06T00:00:00Z",
            "total_graded": 4,
            "categories": {"GOALS_OVER_3": {"n": 4, "hits": 3}},
            "leagues": {},
            "teams": {},
        }
        s = calibration_summary(calib)
        self.assertEqual(s["decided"], 4)
        self.assertEqual(s["categories"]["GOALS_OVER_3"]["hits"], 3)
        self.assertEqual(s["categories"]["GOALS_OVER_3"]["hit_rate"], 0.75)

    def test_missing_file_roundtrips_empty(self):
        data = load_calibration("/nonexistent/path/calibration.json")
        self.assertEqual(data["total_graded"], 0)
        self.assertEqual(data["categories"], {})


class GradePredictionTests(unittest.TestCase):
    def test_goals_over_3_hit_and_miss(self):
        m = _match("A", "B", 2, 1)  # 3 goals
        g = grade_prediction(_pred("GOALS", "GOALS_OVER_3", "Over 2.5 Match Goals"), m)
        self.assertEqual(g["hit"], 1)
        m = _match("A", "B", 1, 1)  # 2 goals
        g = grade_prediction(_pred("GOALS", "GOALS_OVER_3", "Over 2.5 Match Goals"), m)
        self.assertEqual(g["hit"], 0)

    def test_btts_hit_and_miss(self):
        g = grade_prediction(_pred("BTTS", "BTTS_SPECIALISTS", "GG"), _match("A", "B", 1, 2))
        self.assertEqual(g["hit"], 1)
        g = grade_prediction(_pred("BTTS", "BTTS_SPECIALISTS", "GG"), _match("A", "B", 2, 0))
        self.assertEqual(g["hit"], 0)

    def test_streak_win_resolves_focus_side(self):
        # Focus team appears in the pick text (e.g. "Beerschot To Win")
        pred = _pred("STREAK_WIN", "WINNING_STREAK", "Beerschot To Win (1X2 Straight Win)", "Beerschot Win (1X2)")
        g = grade_prediction(pred, _match("Beerschot", "OH Leuven", 2, 0))
        self.assertEqual(g["hit"], 1)
        g = grade_prediction(pred, _match("Beerschot", "OH Leuven", 0, 1))
        self.assertEqual(g["hit"], 0)

    def test_streak_win_away_focus(self):
        pred = _pred("STREAK_WIN", "WINNING_STREAK", "Ajax To Win (1X2 Straight Win)")
        g = grade_prediction(pred, _match("FC Utrecht", "Ajax", 0, 2))
        self.assertEqual(g["hit"], 1)

    def test_fade_double_chance_covers_unless_big_team_wins(self):
        # Celtic is a researched BIG_TEAMS_AVOID side; pick avoids Celtic
        pred = _pred("FADE", "BIG_TEAMS_AVOID", "AVOID Manchester City Win → Leyton Orient Double Chance (1X)")
        # Big team won → DC did NOT cover → MISS
        g = grade_prediction(pred, _match("Manchester City", "Leyton Orient", 2, 0))
        self.assertEqual(g["hit"], 0)
        # Draw → covered → HIT
        g = grade_prediction(pred, _match("Manchester City", "Leyton Orient", 1, 1))
        self.assertEqual(g["hit"], 1)
        # Home loss → covered → HIT
        g = grade_prediction(pred, _match("Manchester City", "Leyton Orient", 0, 1))
        self.assertEqual(g["hit"], 1)

    def test_high_cards_needs_stats(self):
        pred = _pred("CARDS", "HIGH_CARDS_LEAGUE", "Over 4.5 Total Cards (Bookings)")
        g = grade_prediction(pred, _match("A", "B", 1, 1, stats={}))
        self.assertIsNone(g["hit"])
        self.assertEqual(g["void_reason"], "stats_unavailable")
        g = grade_prediction(pred, _match("A", "B", 1, 1, stats={"total_cards": 6}))
        self.assertEqual(g["hit"], 1)
        g = grade_prediction(pred, _match("A", "B", 1, 1, stats={"total_cards": 3}))
        self.assertEqual(g["hit"], 0)

    def test_team_corners_market(self):
        pred = _pred("CORNERS", "INDIVIDUAL_CORNERS_5PLUS", "Celtic Over 4.5 Team Corners (5+)", "Celtic 5+ Corners")
        g = grade_prediction(pred, _match("Celtic", "Hearts", 1, 0, stats={"home_corners": 7, "total_corners": 11}))
        self.assertEqual(g["hit"], 1)
        g = grade_prediction(pred, _match("Hearts", "Celtic", 1, 0, stats={"away_corners": 3, "total_corners": 8}))
        self.assertEqual(g["hit"], 0)

    def test_league_corners_over_9_5(self):
        pred = _pred("CORNERS", "PLENTY_CORNERS_LEAGUE", "Over 9.5 Total Match Corners")
        g = grade_prediction(pred, _match("A", "B", 1, 0, stats={"total_corners": 10}))
        self.assertEqual(g["hit"], 1)
        g = grade_prediction(pred, _match("A", "B", 1, 0, stats={"total_corners": 7}))
        self.assertEqual(g["hit"], 0)

    def test_missing_score_is_void(self):
        m = _match("A", "B", None, None)
        g = grade_prediction(_pred("GOALS", "GOALS_OVER_3", "x"), m)
        self.assertIsNone(g["hit"])


class SummaryParsingTests(unittest.TestCase):
    def test_parse_summary_stats_normalizes_names(self):
        payload = {
            "boxscore": {
                "teams": [
                    {
                        "homeAway": "home",
                        "statistics": [
                            {"name": "cornerKicks", "displayValue": "6"},
                            {"name": "yellowCards", "displayValue": "2"},
                            {"name": "redCards", "displayValue": "0"},
                            {"name": "possessionPct", "displayValue": "58.5%"},
                        ],
                    },
                    {
                        "homeAway": "away",
                        "statistics": [
                            {"name": "Corner Kicks", "displayValue": "4"},
                            {"name": "Yellow Cards", "displayValue": "3"},
                            {"name": "Red Cards", "displayValue": "1"},
                        ],
                    },
                ]
            }
        }
        sides = parse_summary_stats(payload)
        self.assertEqual(sides["home"]["corners"], 6.0)
        self.assertEqual(sides["away"]["corners"], 4.0)
        total_cards = sides["home"]["yellow"] + sides["away"]["yellow"] + sides["home"]["red"] + sides["away"]["red"]
        self.assertEqual(total_cards, 6.0)
        self.assertEqual(sides["home"]["possession"], 58.5)

    def test_parse_summary_garbage_returns_empty(self):
        self.assertEqual(parse_summary_stats({}), {"home": {}, "away": {}})
        self.assertEqual(parse_summary_stats({"boxscore": {"teams": "nope"}}), {"home": {}, "away": {}})


class StoreTests(unittest.TestCase):
    def test_upsert_and_rebuild_calibration(self):
        with tempfile.TemporaryDirectory() as tmp:
            db = os.path.join(tmp, "snap.db")
            cal = os.path.join(tmp, "model_calibration.json")
            orig_db, orig_cal = results_store.DB_PATH, results_store.CALIBRATION_FILE
            results_store.DB_PATH = db
            results_store.CALIBRATION_FILE = cal
            try:
                results_store.init_db()
                results_store.upsert_graded_match({
                    "event_id": "espn-1", "week_id": "W", "match_date": "2026-12-06",
                    "league_code": "test.1", "league_name": "Test",
                    "home_team": "A", "away_team": "B", "home_score": 2, "away_score": 1,
                    "status_desc": "Final", "total_corners": 12, "home_corners": 7, "away_corners": 5,
                    "total_cards": 5, "total_yellows": 5, "total_reds": 0,
                    "match_source": "espn", "graded_at": "2026-12-06T22:00:00Z",
                })
                results_store.upsert_graded_result({
                    "event_id": "espn-1", "week_id": "W", "pick_key": "GOALS_OVER_3|GOALS|Over 2.5",
                    "home_team": "A", "away_team": "B", "league_code": "test.1", "league_name": "Test",
                    "kickoff_utc": "2026-12-06T19:00:00Z", "category_id": "GOALS_OVER_3",
                    "market_type": "GOALS", "pick_selection": "Over 2.5",
                    "predicted_prob": 78.0, "home_score": 2, "away_score": 1,
                    "total_goals": 3, "total_corners": 12, "total_cards": 5,
                    "focus_team_corners": None, "hit": 1, "void_reason": None,
                    "graded_at": "2026-12-06T22:00:00Z",
                })
                doc = results_store.rebuild_calibration(
                    calibration_path=cal,
                    match_team_profile=lambda name: {"canonical": name},
                )
                self.assertEqual(doc["categories"]["GOALS_OVER_3"]["n"], 1)
                self.assertEqual(doc["categories"]["GOALS_OVER_3"]["hits"], 1)
                self.assertEqual(doc["leagues"]["test.1"]["corners_avg_obs"], 12.0)
                self.assertEqual(doc["leagues"]["test.1"]["cards_avg_obs"], 5.0)
                with open(cal) as fh:
                    written = json.load(fh)
                self.assertEqual(written["total_graded"], 1)
                q = results_store.query_results(week_id="W")
                self.assertEqual(q["summary"]["hits"], 1)
            finally:
                results_store.DB_PATH = orig_db
                results_store.CALIBRATION_FILE = orig_cal


if __name__ == "__main__":
    unittest.main()


class GradeWeekIntegrationTests(unittest.TestCase):
    """Offline end-to-end: stored predictions → finished-match mocks → SQLite → calibration JSON."""

    def test_grade_week_end_to_end(self):
        import asyncio
        import tempfile
        from unittest import mock

        from engine import grader, snapshot_store

        finished_match = {
            "event_id": "espn-999",
            "espn_num_id": "999",
            "kickoff_utc": "2026-12-06T19:00:00Z",
            "league_code": "bel.2",
            "league_name": "Belgian First Division B",
            "home_team": "FC Testers",
            "away_team": "United FC",
            "home_score": 2,
            "away_score": 2,
            "status_state": "post",
            "status_desc": "Final",
            "match_source": "espn",
        }
        fake_stats = {
            "home_corners": 6, "away_corners": 5, "total_corners": 11,
            "total_yellows": 5, "total_reds": 1, "total_cards": 6,
        }
        predictions = [
            {"event_id": "espn-999", "kickoff_utc": "2026-12-06T19:00:00Z",
             "category_id": "GOALS_OVER_3", "market_type": "GOALS",
             "pick_selection": "Over 2.5 Match Goals (3+ Goals)", "pick_short": "Over 2.5 Goals (3+)",
             "win_likelihood_pct": 74.0},
            {"event_id": "espn-999", "kickoff_utc": "2026-12-06T19:00:00Z",
             "category_id": "PLENTY_CORNERS_LEAGUE", "market_type": "CORNERS",
             "pick_selection": "Over 9.5 Total Match Corners", "pick_short": "Over 9.5 Corners",
             "win_likelihood_pct": 71.0},
            {"event_id": "espn-999", "kickoff_utc": "2026-12-06T19:00:00Z",
             "category_id": "BTTS_SPECIALISTS", "market_type": "BTTS",
             "pick_selection": "Both Teams To Score — Yes (GG)", "pick_short": "BTTS",
             "win_likelihood_pct": 70.0},
        ]

        with tempfile.TemporaryDirectory() as tmp:
            db = os.path.join(tmp, "snap.db")
            cal_out = os.path.join(tmp, "model_calibration.json")
            orig_db_results, orig_cal = results_store.DB_PATH, results_store.CALIBRATION_FILE
            orig_db_snap = snapshot_store.DB_PATH
            results_store.DB_PATH = db
            snapshot_store.DB_PATH = db
            try:
                snapshot_store.save_snapshot("2026-W49", "OPENING_DROP", predictions)

                real_rebuild = results_store.rebuild_calibration

                def _rebuild(*args, **kwargs):
                    kwargs.pop("match_team_profile", None)
                    return real_rebuild(calibration_path=cal_out, match_team_profile=None)

                async def _fake_finished(start, end):
                    return [dict(finished_match)]

                async def _fake_stats(session, match):
                    return dict(fake_stats)

                with mock.patch.object(grader, "fetch_finished_matches", _fake_finished), \
                     mock.patch.object(grader, "fetch_match_stats", _fake_stats), \
                     mock.patch.object(grader, "rebuild_calibration", _rebuild):
                    report = asyncio.run(grader.grade_week("2026-W49"))

                self.assertEqual(report["predictions_in_snapshot"], 3)
                self.assertEqual(report["graded"], 3)
                self.assertEqual(report["hits"], 3)  # 4 goals, both scored, 11 corners
                self.assertEqual(report["misses"], 0)
                self.assertEqual(report["snapshot_type"], "OPENING_DROP")
                self.assertTrue(os.path.exists(cal_out))
                with open(cal_out) as fh:
                    doc = json.load(fh)
                self.assertEqual(doc["total_graded"], 3)
                self.assertEqual(doc["categories"]["GOALS_OVER_3"]["hits"], 1)
                self.assertEqual(doc["teams"], {})  # no researched profiles in synthetic names
                self.assertEqual(doc["leagues"]["bel.2"]["corners_avg_obs"], 11.0)
                self.assertEqual(doc["leagues"]["bel.2"]["cards_avg_obs"], 6.0)
            finally:
                results_store.DB_PATH = orig_db_results
                results_store.CALIBRATION_FILE = orig_cal
                snapshot_store.DB_PATH = orig_db_snap
