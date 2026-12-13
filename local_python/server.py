"""
StatEdge 70+ Football Quantitative Prediction Server.
Serves the live web dashboard and REST endpoints bound to 0.0.0.0:8000.
"""

import asyncio
import os
from aiohttp import web

from engine.knowledge_base import (
    KB_META,
    WEEKLY_DROPS,
    STAT_CATEGORIES,
    TEAM_PROFILES,
    LEAGUE_MACRO_PROFILES,
    resolve_current_drop,
    drop_status_for,
)
from engine.pipeline import (
    generate_or_refresh_week,
    evaluate_custom_match,
)
from engine.grader import grade_week
from engine.results_store import query_results
from engine.calibration import load_calibration, calibration_summary

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
# The web dashboard (index.html + static/) lives at the repo root, one level above
# local_python/ — resolve both relative to the project root, not this file.
PROJECT_ROOT = os.path.normpath(os.path.join(BASE_DIR, ".."))
STATIC_DIR = os.path.join(PROJECT_ROOT, "static")
INDEX_FILE = os.path.join(PROJECT_ROOT, "index.html")


@web.middleware
async def preview_cors_middleware(request: web.Request, handler):
    if request.method == "OPTIONS":
        resp = web.Response(status=204)
    else:
        try:
            resp = await handler(request)
        except web.HTTPException as ex:
            resp = ex
        except Exception as e:
            resp = web.json_response({"error": str(e)}, status=500)

    resp.headers["Access-Control-Allow-Origin"] = "*"
    resp.headers["Access-Control-Allow-Methods"] = "GET, POST, OPTIONS"
    resp.headers["Access-Control-Allow-Headers"] = "Content-Type, Authorization"
    resp.headers["Cache-Control"] = "no-store"
    return resp


async def handle_index(request: web.Request) -> web.Response:
    return web.FileResponse(INDEX_FILE)


async def handle_weeks(request: web.Request) -> web.Response:
    return web.json_response({
        "weeks": [{**w, "status": drop_status_for(w)} for w in WEEKLY_DROPS],
        "current_week_id": resolve_current_drop()["week_id"],
        "categories": STAT_CATEGORIES,
        "tracked_teams_count": len(TEAM_PROFILES),
        "tracked_leagues_count": len(LEAGUE_MACRO_PROFILES),
        "teams": [
            {
                "name": t["canonical"],
                "flag": t["country_flag"],
                "league_code": t["league_code"],
                "league_name": t["league_name"],
                "categories": t["categories"],
                "season_hit_rate": t["season_hit_rate"]
            }
            for t in TEAM_PROFILES
        ],
        "macro_leagues": list(LEAGUE_MACRO_PROFILES.values())
    })


async def handle_predictions(request: web.Request) -> web.Response:
    week_id = request.query.get("week_id", resolve_current_drop()["week_id"])
    custom_start = request.query.get("start_date")
    custom_end = request.query.get("end_date")
    try:
        data = await generate_or_refresh_week(
            week_id=week_id,
            force_refresh=False,
            custom_start=custom_start,
            custom_end=custom_end
        )
    except ValueError as ex:
        return web.json_response({"error": str(ex)}, status=400)
    return web.json_response(data)


async def handle_refresh(request: web.Request) -> web.Response:
    if request.method != "POST":
        return web.json_response({"error": "Method not allowed. Use POST."}, status=405)
    try:
        body = await request.json() if request.can_read_body else {}
    except Exception:
        body = {}
    if not isinstance(body, dict):
        body = {}
    week_id = body.get("week_id") or resolve_current_drop()["week_id"]
    custom_start = body.get("start_date")
    custom_end = body.get("end_date")
    try:
        data = await generate_or_refresh_week(
            week_id=week_id,
            force_refresh=True,
            custom_start=custom_start,
            custom_end=custom_end
        )
    except ValueError as ex:
        return web.json_response({"error": str(ex)}, status=400)
    return web.json_response(data)


async def handle_custom_predict(request: web.Request) -> web.Response:
    try:
        body = await request.json()
    except Exception:
        body = {}
    if not isinstance(body, dict):
        body = {}
    if not (body.get("home_team") or "").strip() or not (body.get("away_team") or "").strip():
        return web.json_response({"error": "home_team and away_team are required."}, status=400)
    pred = await evaluate_custom_match(body)
    return web.json_response({"prediction": pred})


async def handle_grade(request: web.Request) -> web.Response:
    if request.method != "POST":
        return web.json_response({"error": "Method not allowed. Use POST."}, status=405)
    try:
        body = await request.json() if request.can_read_body else {}
    except Exception:
        body = {}
    if not isinstance(body, dict):
        body = {}
    week_id = body.get("week_id") or resolve_current_drop()["week_id"]
    custom_start = body.get("start_date")
    custom_end = body.get("end_date")
    try:
        report = await grade_week(week_id, custom_start, custom_end)
    except ValueError as ex:
        return web.json_response({"error": str(ex)}, status=400)
    except Exception as ex:
        return web.json_response({"error": f"Grading failed: {ex}"}, status=502)
    return web.json_response(report)


async def handle_results(request: web.Request) -> web.Response:
    week_id = request.query.get("week_id") or None
    try:
        data = query_results(week_id=week_id, limit=200)
    except Exception as ex:
        return web.json_response({"error": f"Results store unavailable: {ex}"}, status=500)
    data["calibration"] = calibration_summary(load_calibration())
    return web.json_response(data)


async def handle_methodology(request: web.Request) -> web.Response:
    return web.json_response({
        "model_name": KB_META["model_name"],
        "season": KB_META["season"],
        "data_as_of": KB_META["as_of"],
        "odds_disclaimer": KB_META["disclaimer"],
        "components": [
            {
                "name": "Empirical 70%+ Stat Prior (52% Log-Odds Weight)",
                "detail": "Beta-Binomial prior anchored to your 7 researched team & league categories with 71%–92% season hit rates."
            },
            {
                "name": "Poisson & Negative Binomial Match Simulation (48% Weight)",
                "detail": "Overdispersed Negative Binomial corner & booking models + Bivariate Poisson goal/BTTS simulation calibrated with live market totals."
            },
            {
                "name": "Multi-Edge Confluence Multiplier (+Logit Boost)",
                "detail": "Automatically detects matches hitting 2+ of your 7 stat edges simultaneously (e.g., Celtic 5+ Corners + Scottish Premiership High Corners; Ajax 3+ Goals + Utrecht BTTS)."
            },
            {
                "name": "Live Pre-Stake News Sentiment & Market Steam",
                "detail": "Queries live sports news RSS feeds and compares opening vs current odds from a single market feed to catch injury leaks, UCL rotation, and sharp money inflow."
            },
            {
                "name": "Self-Grading & Calibration Feedback Loop",
                "detail": "After matches finish, the engine pulls the score line and final stats (corners/cards) from ESPN, grades every stored prediction (HIT / MISS / VOID), and shrink-blends observations back into the priors in data/model_calibration.json (n0=8 category/league, n0=6 team, min n=3/4). A few results never whipsaw the model; sustained miscalibration moves the next drop automatically."
            },
            {
                "name": "Bookmaker Prices (LIVE WHEN CONFIGURED, ELSE MODEL-ESTIMATED)",
                "detail": "The self-hosted Python pipeline does not ship with a live odds feed: the 'bookmaker' prices shown are model-derived estimates anchored to a single market feed. The Vercel deployment can serve live EU/UK quotes via The Odds API (h2h and Over 2.5 only) when ODDS_API_KEY is configured. Always verify real prices before staking."
            }
        ]
    })


async def on_startup(app: web.Application):
    # Pre-warm the active matchweek drop so initial load is instant
    async def _warm():
        try:
            await generate_or_refresh_week(resolve_current_drop()["week_id"], force_refresh=True)
        except Exception:
            pass
    asyncio.create_task(_warm())


def create_app() -> web.Application:
    app = web.Application(middlewares=[preview_cors_middleware])
    app.on_startup.append(on_startup)
    app.router.add_get("/", handle_index)
    app.router.add_get("/api/weeks", handle_weeks)
    app.router.add_get("/api/predictions", handle_predictions)
    app.router.add_post("/api/refresh", handle_refresh)
    app.router.add_post("/api/grade", handle_grade)
    app.router.add_get("/api/results", handle_results)
    app.router.add_post("/api/custom-predict", handle_custom_predict)
    app.router.add_get("/api/methodology", handle_methodology)
    app.router.add_static("/static", STATIC_DIR, show_index=False)
    return app


if __name__ == "__main__":
    port = int(os.environ.get("PORT", "8000"))
    web.run_app(create_app(), host="0.0.0.0", port=port, print=lambda msg: print(msg, flush=True))
