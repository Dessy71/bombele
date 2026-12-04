"""
StatEdge 70+ Football Quantitative Prediction Server.
Serves the live web dashboard and REST endpoints bound to 0.0.0.0:8000.
"""

import asyncio
import os
from aiohttp import web

from engine.knowledge_base import (
    WEEKLY_DROPS,
    STAT_CATEGORIES,
    TEAM_PROFILES,
    LEAGUE_MACRO_PROFILES,
)
from engine.pipeline import (
    generate_or_refresh_week,
    evaluate_custom_match,
)

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
STATIC_DIR = os.path.join(BASE_DIR, "static")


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
    return web.FileResponse(os.path.join(STATIC_DIR, "index.html"))


async def handle_weeks(request: web.Request) -> web.Response:
    return web.json_response({
        "weeks": WEEKLY_DROPS,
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
    week_id = request.query.get("week_id", WEEKLY_DROPS[0]["week_id"])
    custom_start = request.query.get("start_date")
    custom_end = request.query.get("end_date")
    data = await generate_or_refresh_week(
        week_id=week_id,
        force_refresh=False,
        custom_start=custom_start,
        custom_end=custom_end
    )
    return web.json_response(data)


async def handle_refresh(request: web.Request) -> web.Response:
    body = await request.json() if request.can_read_body else {}
    week_id = body.get("week_id") or WEEKLY_DROPS[0]["week_id"]
    custom_start = body.get("start_date")
    custom_end = body.get("end_date")
    data = await generate_or_refresh_week(
        week_id=week_id,
        force_refresh=True,
        custom_start=custom_start,
        custom_end=custom_end
    )
    return web.json_response(data)


async def handle_custom_predict(request: web.Request) -> web.Response:
    body = await request.json()
    pred = await evaluate_custom_match(body)
    return web.json_response({"prediction": pred})


async def handle_methodology(request: web.Request) -> web.Response:
    return web.json_response({
        "model_name": "StatEdge 70+ Bayesian-Poisson Ensemble v2.6",
        "season": "2026/27",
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
                "detail": "Queries live sports news RSS feeds and compares opening vs current bookmaker lines across SportyBet, 1xBet, Betway, and Bet365 to catch injury leaks, UCL rotation, and sharp money inflow."
            }
        ]
    })


async def on_startup(app: web.Application):
    # Pre-warm the active matchweek drop so initial load is instant
    async def _warm():
        try:
            await generate_or_refresh_week(WEEKLY_DROPS[0]["week_id"], force_refresh=True)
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
    app.router.add_post("/api/custom-predict", handle_custom_predict)
    app.router.add_get("/api/methodology", handle_methodology)
    app.router.add_static("/static", STATIC_DIR, show_index=False)
    return app


if __name__ == "__main__":
    port = int(os.environ.get("PORT", "8000"))
    web.run_app(create_app(), host="0.0.0.0", port=port, print=lambda msg: print(msg, flush=True))
