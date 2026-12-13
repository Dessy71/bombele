"""Injury-from-RSS inference — Python twin; mirrors test/injuryInfer.test.js."""

import unittest

from engine import injury_infer, availability


def hl(title, source, age_hours, link=None):
    return {
        "title": title,
        "source": source,
        "age_hours": age_hours,
        "age_label": f"{round(age_hours)}h ago",
        "link": link or f"l-{len(title)}",
    }


BAYERN_PSG = ("Bayern Munich", "Paris Saint-Germain")


class ClassifyTest(unittest.TestCase):
    def test_strongest_class_wins(self):
        self.assertEqual(injury_infer.classify("bayern star ruled out for six weeks")["cls"], "strong")
        self.assertEqual(injury_infer.classify("hamstring injury concern")["cls"], "medium")
        self.assertEqual(injury_infer.classify("pure rotation expected")["cls"], "weak")
        self.assertIsNone(injury_infer.classify("no absence terms here"))


class InferAbsencesTest(unittest.TestCase):
    def test_two_strong_sources_applied_capped(self):
        r = injury_infer.infer_absences([
            hl("Bayern Munich star ruled out for six weeks", "BBC Sport", 5),
            hl("Bayern captain set to miss PSG clash", "The Athletic", 9),
        ], *BAYERN_PSG)
        self.assertTrue(r["home"]["applied"])
        self.assertEqual(r["home"]["source_count"], 2)
        self.assertGreaterEqual(r["home"]["confidence"], 0.5)
        self.assertLessEqual(r["home"]["pressure"], injury_infer.MAX_PRESSURE)
        self.assertFalse(r["away"]["applied"])
        self.assertEqual(r["away"]["pressure"], 0)

    def test_single_medium_one_source_below_bar(self):
        r = injury_infer.infer_absences([hl("Bayern forward doubtful for weekend clash", "Sky Sports", 6)], *BAYERN_PSG)
        self.assertFalse(r["home"]["applied"])
        self.assertEqual(r["home"]["pressure"], 0)
        self.assertIn("ZERO pressure", r["home"]["reason"])
        self.assertEqual(len(r["home"]["signals"]), 1)

    def test_single_medium_two_sources_clears_bar(self):
        r = injury_infer.infer_absences([
            hl("Bayern forward doubtful for weekend clash", "Sky Sports", 6),
            hl("Bayern duo doubtful ahead of trip", "Reuters", 8),
        ], *BAYERN_PSG)
        self.assertTrue(r["home"]["applied"])
        self.assertGreater(r["home"]["pressure"], 0)

    def test_weak_never_clears_bar(self):
        r = injury_infer.infer_absences([
            hl("Bayern rotation expected against PSG", "Sky Sports", 2),
            hl("Bayern rested ahead of PSG trip", "Reuters", 3),
            hl("Bayern assessed ahead of clash", "BBC Sport", 4),
        ], *BAYERN_PSG)
        self.assertFalse(r["home"]["applied"])
        self.assertEqual(r["home"]["pressure"], 0)

    def test_stale_ttl_auto_expire(self):
        r = injury_infer.infer_absences([hl("Bayern star ruled out for the season", "BBC Sport", 300)], *BAYERN_PSG)
        self.assertEqual(r["expired_headlines"], 1)
        self.assertEqual(r["headlines_seen"], 0)

    def test_stale_single_strong_decays_below_bar_before_ttl(self):
        r = injury_infer.infer_absences([hl("Bayern star ruled out for the season", "BBC Sport", 200)], *BAYERN_PSG)
        self.assertFalse(r["home"]["applied"])  # 0.8 × 0.8(recency) × 0.72(single source) ≈ 0.46
        self.assertEqual(r["home"]["pressure"], 0)

    def test_ambiguous_both_club_penalised(self):
        r = injury_infer.infer_absences([hl("Bayern paris duel sidelined through injury", "Reuters", 5)], *BAYERN_PSG)  # home 1 token tie away 1 token
        for side in ("home", "away"):
            self.assertEqual(len(r[side]["signals"]), 1)
            self.assertTrue(r[side]["signals"][0]["ambiguous"])
            self.assertEqual(r[side]["signals"][0]["confidence"], 0.48)  # 0.8 × 1.0 × 0.6

    def test_no_club_match_ignored(self):
        r = injury_infer.infer_absences([hl("Striker ruled out for six weeks", "BBC Sport", 5)], *BAYERN_PSG)
        self.assertEqual(r["headlines_seen"], 0)

    def test_determinism(self):
        hs = lambda: [
            hl("Bayern Munich star ruled out for six weeks", "BBC Sport", 5),
            hl("Bayern captain set to miss PSG clash", "The Athletic", 9),
            hl("PSG duo doubtful for Bayern trip", "L'Equipe", 30),
        ]
        self.assertEqual(injury_infer.infer_absences(hs(), *BAYERN_PSG), injury_infer.infer_absences(hs(), *BAYERN_PSG))


class MergeInferredTest(unittest.TestCase):
    def test_verified_plus_inferred(self):
        avail = availability.compute_availability(
            ["Bayern Munich", "Paris Saint-Germain", "Ajax"],
            ["Bayern Munich"],
            {"Bayern Munich": [{"entity_club": "Bayern Munich", "player": "N. One", "impact": 0.6, "reason": "hamstring", "status": "out", "source": "club", "date": "2026-12-01"}]},
            1765803600,  # 2026-12-15T11:00:00Z
        )
        inference = injury_infer.infer_absences([
            hl("Bayern star ruled out again with fresh knock", "BBC Sport", 3),
            hl("Bayern set to miss out once more", "Reuters", 6),
        ], *BAYERN_PSG)
        merged = availability.merge_inferred(avail, inference, "Bayern Munich", "Paris Saint-Germain")
        self.assertEqual(merged["per_entity"]["Bayern Munich"]["source"], "verified+inferred")
        self.assertGreater(merged["per_entity"]["Bayern Munich"]["pressure"], avail["per_entity"]["Bayern Munich"]["pressure"])
        self.assertEqual(merged["per_entity"]["Paris Saint-Germain"]["source"], "mean_fill")
        self.assertFalse(merged["per_entity"]["Paris Saint-Germain"]["inferred"])

    def test_mean_fill_vs_inferred_takes_max(self):
        avail = availability.compute_availability(
            ["Bayern Munich", "Paris Saint-Germain"],
            ["Bayern Munich"],
            {"Bayern Munich": [{"entity_club": "Bayern Munich", "player": "N. One", "impact": 0.6, "status": "out", "source": "club", "date": "2026-12-01"}]},
            1765803600,
        )
        inference = injury_infer.infer_absences([
            hl("Paris Saint-Germain star ruled out for six weeks", "BBC Sport", 4),
            hl("Paris Saint-Germain key man set to miss out", "Reuters", 7),
        ], *BAYERN_PSG)
        merged = availability.merge_inferred(avail, inference, "Bayern Munich", "Paris Saint-Germain")
        self.assertEqual(merged["per_entity"]["Paris Saint-Germain"]["source"], "mean_fill+inferred")
        self.assertGreaterEqual(merged["per_entity"]["Paris Saint-Germain"]["pressure"], inference["away"]["pressure"])

    def test_inert_board_only_inference_speaks_flagged(self):
        avail = availability.compute_availability(["Bayern Munich", "Paris Saint-Germain"], [], {}, 1765803600)
        self.assertTrue(avail["inert"])
        inference = injury_infer.infer_absences([
            hl("Bayern Munich star ruled out for six weeks", "BBC Sport", 4),
            hl("Bayern captain set to miss out", "Reuters", 7),
        ], *BAYERN_PSG)
        merged = availability.merge_inferred(avail, inference, "Bayern Munich", "Paris Saint-Germain")
        self.assertEqual(merged["per_entity"]["Bayern Munich"]["source"], "inferred_only")
        self.assertFalse(merged["per_entity"]["Bayern Munich"]["unavailable"])
        self.assertEqual(merged["per_entity"]["Bayern Munich"]["pressure"], inference["home"]["pressure"])
        self.assertTrue(merged["per_entity"]["Paris Saint-Germain"]["unavailable"])
        self.assertTrue(merged["inference"]["active"])

    def test_below_bar_changes_nothing(self):
        avail = availability.compute_availability(
            ["Bayern Munich", "Paris Saint-Germain"],
            ["Bayern Munich"],
            {"Bayern Munich": [{"entity_club": "Bayern Munich", "player": "N. One", "impact": 0.6, "status": "out", "source": "club", "date": "2026-12-01"}]},
            1765803600,
        )
        inference = injury_infer.infer_absences([hl("Bayern forward doubtful", "Sky Sports", 5)], *BAYERN_PSG)
        merged = availability.merge_inferred(avail, inference, "Bayern Munich", "Paris Saint-Germain")
        self.assertEqual(merged["per_entity"]["Bayern Munich"]["pressure"], avail["per_entity"]["Bayern Munich"]["pressure"])
        self.assertFalse(merged["per_entity"]["Bayern Munich"]["inferred"])

    def test_many_strong_signals_capped(self):
        avail = availability.compute_availability(["Bayern Munich"], [], {}, 1765803600)
        inference = injury_infer.infer_absences([
            hl("Bayern star ruled out", "BBC Sport", 2),
            hl("Bayern captain sidelined", "Reuters", 3),
            hl("Bayern suspended star out", "ESPN", 5),
            hl("Bayern surgery for key man", "The Athletic", 8),
        ], *BAYERN_PSG)
        merged = availability.merge_inferred(avail, inference, "Bayern Munich", "Paris Saint-Germain")
        self.assertLessEqual(merged["per_entity"]["Bayern Munich"]["pressure"], 0.3)


if __name__ == "__main__":
    unittest.main()
