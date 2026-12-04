# StatEdge 70+ · Quantitative Football Prediction & Pre-Stake Terminal

A full-stack football prediction dashboard ("Bombele") built around **7 researched stat
categories**, a Bayesian logit fusion of empirical priors with Poisson / Negative-Binomial
match simulations, live fixture ingestion (ESPN), news-sentiment scoring (Google News RSS),
a pre-stake delta monitor, and a printable booking slip with Quarter-Kelly stake sizing.

> ## ⚠️ Read this first — what the numbers are (and are not)
>
> - **Bookmaker prices are model-derived estimates.** The app ingests odds from a *single*
>   market feed (ESPN). The "SportyBet / 1xBet / Betway / Bet365" prices shown in the UI are
>   **synthesized estimates** anchored to that feed — they are *not* live quotes from those
>   bookmakers. EV and stake suggestions are computed against those estimates. Always verify
>   real prices and terms with your bookmaker before staking.
> - **"70%+ hit rates" are hand-curated research priors**, not guarantees. They live in
>   [`data/knowledge_base.json`](data/knowledge_base.json) with their `as_of` date and
>   per-team sample sizes, and they go stale unless you regenerate that file.
> - **This is a research/education tool, not financial advice.** Betting involves risk of
>   loss. 18+ / play responsibly.

---

## Project structure

```text
bombele/
├── index.html                     # Dashboard entry point (Vercel static root)
├── data/
│   └── knowledge_base.json        # ★ SINGLE SOURCE OF TRUTH for all research data
│                                  #   (categories, team & league profiles, weekly drops,
│                                  #   supplemental fixtures, congestion alerts, rivalry
│                                  #   keywords, sentiment lexicons) + provenance meta
├── static/
│   ├── styles.css                 # Quantitative trading-terminal stylesheet
│   └── app.js                     # Frontend state, filters, Kelly calculator, slip UI
├── api/                           # Vercel Node.js serverless endpoints (zero npm deps)
│   ├── weeks.js                   # GET  /api/weeks          → season drops, teams, leagues
│   ├── predictions.js             # GET  /api/predictions    → ranked weekly predictions
│   ├── refresh.js                 # POST /api/refresh        → force live re-crawl + deltas
│   ├── custom-predict.js          # POST /api/custom-predict → on-demand Match Lab scorer
│   └── methodology.js             # GET  /api/methodology    → model weights & disclosures
├── lib/
│   ├── quantEngine.js             # Core Bayesian + Poisson/NegBin + ESPN/RSS engine (Node)
│   ├── params.js                  # Date-window validation (10-day cap, strict 400s)
│   ├── rateLimit.js               # Best-effort per-instance sliding-window limiter
│   └── http.js                    # Shared CORS / error helpers (no internal leakage)
├── scripts/
│   ├── check.js                   # Syntax-checks every JS file
│   ├── parity.js                  # Cross-engine parity harness (Node vs Python)
│   └── parity-generate-js.js      # Node side of the parity harness
├── test/                          # node:test unit + API-handler tests
│   ├── quantEngine.test.js
│   ├── api-handlers.test.js
│   ├── lib.test.js
│   └── fixtures/parity_cases.json # Shared fixtures for the parity harness
├── local_python/                  # Optional standalone Python server (same model)
│   ├── server.py                  # aiohttp server: serves dashboard + REST API on :8000
│   ├── requirements.txt           # aiohttp, numpy, scipy
│   ├── data/                      # SQLite snapshots (gitignored)
│   ├── tests/                     # unittest suite + Python side of parity harness
│   └── engine/                    # Python port of the quant engine
├── .github/workflows/ci.yml       # CI: syntax check, both test suites, parity gate
├── vercel.json                    # Serverless config (api maxDuration: 60s)
└── package.json                   # Node >=20 runtime; zero dependencies
```

## Quick start

### Option A — Local (Python server, no Vercel needed)

```bash
python3 -m venv .venv && source .venv/bin/activate
pip install -r local_python/requirements.txt
cd local_python && python server.py
# → open http://localhost:8000
```

The Python server serves the same dashboard and the same `/api/*` endpoints, and persists
refresh snapshots to `local_python/data/snapshots.db` (override with `STATEDGE_DB_PATH`).

### Option B — Deploy on Vercel

1. Push this repo to GitHub and import it at [vercel.com/new](https://vercel.com/new).
2. Framework preset **Other**, empty build/output commands — `vercel.json` handles routing
   and sets `maxDuration: 60` for the API functions (the refresh crawl fans out to
   20 leagues × up to 10 days of scoreboards plus a news feed per match).
3. Note: refresh snapshots and the day-level scoreboard cache live in the function's
   `/tmp`, which is per-instance and ephemeral on Vercel — treat the 10-minute cache as a
   best-effort warm-instance optimization, not shared state.

## Development

```bash
npm run check        # node --check across api/, lib/, scripts/, static/, test/
npm test             # node:test unit + API-handler tests (zero dependencies)
npm run test:parity  # run 11 fixtures through BOTH engines and diff outputs
PYTHON=/path/to/python npm run test:parity   # choose the Python interpreter

cd local_python && python -m unittest discover -s tests -t . -v   # Python unit tests
```

CI (`.github/workflows/ci.yml`) runs all four gates on every push.

## Data & methodology

- **One data file, two engines.** `data/knowledge_base.json` holds every empirical prior,
  profile, fixture list and lexicon. Both `lib/quantEngine.js` (Node/Vercel) and
  `local_python/engine/knowledge_base.py` load from it, so the deployments cannot drift.
  Team profiles carry `sample_games`, `win_rate`, `btts_rate` and corner averages as
  provenance; `meta.as_of` records when the snapshot was curated.
- **Parity gate.** `npm run test:parity` evaluates shared fixtures through both engines and
  fails if any comparable output (probability, pick, tier, odds, stake) diverges beyond
  float tolerance. Run it after touching either engine or the data file.
- **Prediction pipeline.** Triggered stat rules are ranked by category priority, then
  fused: `logit(P) = 0.52·logit(prior) + 0.48·logit(sim) + confluence + form + congestion
  + sentiment/steam`, clamped to [56%, 93.5%]. EV is computed against the best *estimated*
  price; the Quarter-Kelly stake is **0 whenever EV ≤ 0** (the UI shows "No stake · no
  model edge" instead of inventing a stake).

## API

| Endpoint | Method | Notes |
|---|---|---|
| `/api/weeks` | GET | Season drops, tracked teams (with sample sizes), macro leagues, `data_as_of` |
| `/api/predictions` | GET | `?week_id=` and/or `?start_date=&end_date=` (strict `YYYY-MM-DD`, max 10-day window — longer ranges are truncated and flagged) |
| `/api/refresh` | POST | Forces a live re-crawl; rate-limited (6/min per client); 405 on other methods |
| `/api/custom-predict` | POST | `{home_team, away_team, league_code?, custom_odds?}`; validated inputs |
| `/api/methodology` | GET | Model weights + explicit estimated-odds disclosure |

Rate limits are per warm instance (best-effort cost guards, not a security boundary);
error responses never leak internals.

## Known limitations

- Odds come from one market feed; the four "bookmaker" columns are estimates (see above).
- `WEEKLY_DROPS`, supplemental fixtures and European congestion alerts are curated
  snapshots with fixed dates — regenerate `data/knowledge_base.json` as the season moves.
- Custom date windows are capped at 10 days per crawl by design (cost control).
- On serverless, caches and rate limits are per-instance; for global limits put a shared
  store (e.g. Vercel KV) behind `lib/rateLimit.js`.

## License

MIT — see [LICENSE](LICENSE).
