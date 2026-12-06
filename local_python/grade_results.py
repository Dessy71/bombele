"""
CLI wrapper for the post-match grader.

    python local_python/grade_results.py --week 2026-W49
    python local_python/grade_results.py --start 2026-12-04 --end 2026-12-10

Writes verdicts to local_python/data/snapshots.db (graded_results/graded_matches)
and rebuilds data/model_calibration.json, which both engines pick up on startup.
"""

import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from engine.grader import main

if __name__ == "__main__":
    main()
