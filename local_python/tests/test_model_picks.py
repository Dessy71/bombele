"""Model Analysis lanes — Python twin; mirrors test/modelPicks.test.js."""

import unittest

from engine import match_grid, model_picks

GRID = match_grid.build_grid(1.75, 1.05)


def argmax_key(grid):
    best_key, best_prob = None, -1.0
    for key in match_grid.MARKET_KEYS:
        prob = match_grid.price_from_grid(grid, key)
        if prob > best_prob + 1e-12 or (abs(prob - best_prob) <= 1e-12 and key < best_key):
            best_prob, best_key = prob, key
    return best_key


class FavouriteTest(unittest.TestCase):
    def test_argmax_over_grid_universe(self):
        out = model_picks.select_model_picks(GRID, market_odds={}, real_odds=None)
        self.assertTrue(out["available"])
        self.assertEqual(out["favourite"]["key"], argmax_key(GRID))
        self.assertEqual(out["favourite"]["prob"], round(match_grid.price_from_grid(GRID, out["favourite"]["key"]), 4))
        self.assertEqual(out["favourite"]["fair_odds"], round(1.0 / out["favourite"]["prob"], 2))

    def test_children_are_entailed(self):
        out = model_picks.select_model_picks(GRID, market_odds={}, real_odds=None)
        for leg in out["favourite"]["children"]["legs"]:
            self.assertEqual(leg["conditional"], 1, f"child {leg['key']} not entailed")


class ValueTest(unittest.TestCase):
    def test_best_priced_positive_edge_wins(self):
        market_odds = {
            "provider": "Market Consensus",
            "home_curr": 5.0,
            "draw_curr": 3.9,
            "away_curr": 1.9,
            "ou_line": 2.5,
            "over_curr": 2.0,
            "under_curr": 1.7,
        }
        out = model_picks.select_model_picks(GRID, market_odds=market_odds, real_odds=None)
        self.assertIsNotNone(out["value"])
        self.assertEqual(out["value"]["price"]["source"], "market_odds")
        self.assertEqual(out["value"]["price"]["provider"], "Market Consensus")
        self.assertEqual(out["value"]["key"], "1x2:home")
        home_prob = match_grid.price_from_grid(GRID, "1x2:home")
        self.assertEqual(out["value"]["ev_pct"], round((home_prob * 5.0 - 1) * 100, 1))

    def test_pass_when_no_positive_edge(self):
        market_odds = {
            "provider": "Market Consensus",
            "home_curr": 1.5,
            "draw_curr": 3.5,
            "away_curr": 1.9,
            "ou_line": 2.5,
            "over_curr": 1.8,
            "under_curr": 1.9,
        }
        out = model_picks.select_model_picks(GRID, market_odds=market_odds, real_odds=None)
        self.assertIsNone(out["value"])
        self.assertIn("No positive edge", out["value_reason"])
        self.assertGreaterEqual(out["value_candidates_scored"], 1)

    def test_unpriced_fixture_scores_nothing(self):
        out = model_picks.select_model_picks(GRID, market_odds={}, real_odds=None)
        self.assertIsNone(out["value"])
        self.assertIn("No 1X2 / O-U 2.5 price available", out["value_reason"])
        self.assertEqual(out["value_candidates_scored"], 0)

    def test_ou_only_priced_at_2_5_line(self):
        not_25 = {"provider": "Market Consensus", "ou_line": 3.0, "over_curr": 1.72}
        out_25 = {"provider": "Market Consensus", "ou_line": 2.5, "over_curr": 1.85, "under_curr": 1.9}
        a = model_picks.select_model_picks(GRID, market_odds=not_25, real_odds=None)
        self.assertEqual(a["value_candidates_scored"], 0)
        b = model_picks.select_model_picks(GRID, market_odds=out_25, real_odds=None)
        self.assertEqual(b["value_candidates_scored"], 2)

    def test_real_odds_take_precedence_over_consensus(self):
        market_odds = {"provider": "Market Consensus", "home_curr": 1.5, "draw_curr": 3.5,
                       "away_curr": 4.0, "ou_line": 2.5, "over_curr": 1.8}
        real_odds = {
            "fetched_at": "2026-12-13T00:00:00Z",
            "h2h": {"Pinnacle": {"home": 3.2, "draw": 3.6, "away": 2.4},
                    "Betway": {"home": 3.1, "draw": 3.5, "away": 2.3}},
            "totals_2_5": {"Pinnacle": {"point": 2.5, "over": 2.05}},
        }
        out = model_picks.select_model_picks(GRID, market_odds=market_odds, real_odds=real_odds)
        home_ev = match_grid.price_from_grid(GRID, "1x2:home") * 3.2 - 1
        draw_ev = match_grid.price_from_grid(GRID, "1x2:draw") * 3.6 - 1
        over_ev = match_grid.price_from_grid(GRID, "ou:2.5:over") * 2.05 - 1
        expected_ev = max(home_ev, draw_ev, over_ev)
        self.assertIsNotNone(out["value"])
        self.assertEqual(out["value"]["price"]["source"], "the_odds_api")
        self.assertEqual(out["value"]["ev_pct"], round(expected_ev * 100, 1))


class CoincidenceTest(unittest.TestCase):
    def test_coincidence_flag(self):
        fav_first = model_picks.select_model_picks(GRID, market_odds={}, real_odds=None)["favourite"]["key"]
        coincide = model_picks.select_model_picks(GRID, market_odds={}, real_odds=None, curated_key=fav_first)
        self.assertTrue(coincide["favourite"]["coincidence"])
        other = next(k for k in match_grid.MARKET_KEYS if k != fav_first)
        disjoint = model_picks.select_model_picks(GRID, market_odds={}, real_odds=None, curated_key=other)
        self.assertFalse(disjoint["favourite"]["coincidence"])


class UnavailableTest(unittest.TestCase):
    def test_reason_instead_of_numbers(self):
        out = model_picks.unavailable("nope — no data")
        self.assertFalse(out["available"])
        self.assertIsNone(out["favourite"])
        self.assertIsNone(out["value"])
        self.assertEqual(out["reason"], "nope — no data")


if __name__ == "__main__":
    unittest.main()
