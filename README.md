# StatEdge 70+ · Quantitative Football Prediction & Pre-Stake Terminal

A full-stack football prediction dashboard ("Bombele") built around **7 researched stat
categories**, a Bayesian logit fusion of empirical priors with Poisson / Negative-Binomial
match simulations, live fixture ingestion (ESPN), news-sentiment scoring (Google News RSS),
a pre-stake delta monitor, and a printable booking slip with Quarter-Kelly stake sizing.

> ## ⚠️ Read this first — what the numbers are (and are not)
>
> - **Bookmaker prices are model-derived estimates — unless a live odds feed is
>   configured.** By default the app ingests odds from a *single* market feed (ESPN) and
>   the per-book prices shown in the UI are **synthesized estimates** anchored to that
>   feed. When `ODDS_API_KEY` is set on the server, straight-win (h2h) and Over 2.5 Goals
>   prices become **live quotes from The Odds API** (EU/UK books); every other market
>   (BTTS, corners, cards, double-chance fades) remains a labeled model-derived estimate.
>   Either way, verify real prices and terms with your bookmaker before staking.
> - **"70%+ hit rates" are hand-curated research priors**, not guarantees. They live in
>   [`data/knowledge_base.json`](data/knowledge_base.json) with their `as_of` date and
>   per-team sample sizes, and they go stale unless you regenerate that file.
> - **This is a research/education tool, not financial advice.** Betting involves risk of
>   loss. 18+ / play responsibly.
>
> ### Enabling live odds (optional, free tier)
>
> 1. Create a free account at <https://the-odds-api.com> and copy your API key
>    (free tier ≈ **500 requests/month**, resets monthly).
> 2. Set the environment variable `ODDS_API_KEY=<your key>` (Vercel → Project → Settings →
>    Environment Variables, or `.env` if self-hosting), then redeploy/restart.
>    Optional: `ODDS_CACHE_TTL_MS` overrides the 6-hour odds cache.
> 3. Cost model: `/v4/sports` (in-season check) is **free**; each league costs
>    `markets (2) × 1 region-equivalent (10 books)` ≈ **2 requests**, only for leagues in
>    season that have fixtures in the selected window, and results are cached for 6h per
>    warm instance. Live quotes cover `h2h` and `totals` (Over 2.5) only — expect many
>    books to not offer soccer totals; those picks transparently fall back to estimates.
> 4. When enabled, the response payload carries an `odds_feed` block (`enabled`, `matched`,
>    `quota.remaining`, `fetched_at`, per-pick `odds.source: "the_odds_api"`) and the UI
>    labels live vs. estimated prices accordingly. Without the key nothing is fetched and
>    behaviour is byte-identical to the fully-estimated mode.
> 5. Never commit the key. It is read only from the environment at runtime.

---

## Project structure

```text
bombele/
├── index.html                     # Dashboard entry point (Vercel static root)
├── data/
│   ├── knowledge_base.json        # ★ SINGLE SOURCE OF TRUTH for all research data
│   │                              #   (categories, team & league profiles, weekly drops,
│   │                              #   supplemental fixtures, congestion alerts, rivalry
│   │                              #   keywords, sentiment lexicons) + provenance meta
│   └── model_calibration.json     # ★ Self-grading overlay (HIT/MISS aggregates) written
│                                  #   by the Python grader; shrink-blended into both engines
├── static/
│   ├── styles.css                 # Quantitative trading-terminal stylesheet
│   └── app.js                     # Frontend state, filters, Kelly calculator, slip UI
├── api/                           # Vercel Node.js serverless endpoints (zero npm deps)
│   ├── weeks.js                   # GET  /api/weeks          → season drops, teams, leagues
│   ├── predictions.js             # GET  /api/predictions    → ranked weekly predictions
│   ├── refresh.js                 # POST /api/refresh        → force live re-crawl + deltas
│   ├── custom-predict.js          # POST /api/custom-predict → on-demand Match Lab scorer
│   ├── grade.js                   # POST /api/grade          → serverless self-grading (Supabase)
│   ├── results.js                 # GET  /api/results         → per-pick verdicts (Supabase)
│   ├── calibration.js             # GET  /api/calibration    → committed self-grading overlay summary
│   └── methodology.js             # GET  /api/methodology    → model weights & disclosures
├── lib/
│   ├── quantEngine.js             # Core Bayesian + Poisson/NegBin + ESPN/RSS engine (Node)
│   ├── calibration.js             # Self-grading overlay loader + shrinkage blends (mirror of engine/calibration.py)
│   ├── grading.js                # Post-match grader core (ESPN fetch + HIT/MISS/VOID rules)
│   ├── supabaseStore.js           # Optional Supabase persistence (PostgREST, zero npm deps)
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
│   ├── supabase-grading.test.js   # Offline Supabase-store + grader + handler tests
│   ├── lib.test.js
│   └── fixtures/parity_cases.json # Shared fixtures for the parity harness
├── local_python/                  # Optional standalone Python server (same model)
│   ├── server.py                  # aiohttp server: serves dashboard + REST API on :8000
│   ├── grade_results.py           # CLI entry point for the post-match grader
│   ├── requirements.txt           # aiohttp, numpy, scipy
│   ├── data/                      # SQLite snapshots (gitignored)
│   ├── tests/                     # unittest suite incl. grader + Python parity side
│   └── engine/                    # Python port of the quant engine (+ grader/calibration)
│       └── supabase_mirror.py     # Optional Supabase mirror (stdlib urllib, no deps)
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
npm run grade -- --week 2026-W49                                # grade finished matches + recalibrate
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
- **Current drop is calendar-resolved, never curated.** `resolveCurrentDrop()` /
  `resolve_current_drop()` compute which drop to show from today's UTC date: the window
  containing today wins, otherwise the next upcoming drop, otherwise the last one. Week
  statuses (`LIVE_ACTIVE` / `UPCOMING` / `COMPLETED`) are computed the same way at read
  time — the hand-maintained `status` flag in `knowledge_base.json` is ignored. Both the
  UI selector and the server-side default (`/api/predictions`, `/api/refresh`, `/api/grade`)
  use it, so the dashboard never silently rewinds to last week's drop.
- **Kickoff-day filter.** The predictions list carries a filter strip of every kickoff
  date in the loaded drop (with counts, UTC, weekday shown) — pick e.g. only Saturday and
  the whole grid (stake amounts, slip math, filters) re-ranks instantly. The choice
  persists across in-week refreshes and resets on week/custom-window changes.
- **Prediction pipeline.** Triggered stat rules are ranked by category priority, then
  fused: `logit(P) = 0.52·logit(prior) + 0.48·logit(sim) + confluence + form + congestion
  + sentiment/steam`, clamped to [56%, 93.5%]. EV is computed against the best displayed
  price (live quotes when a feed is configured, otherwise the best estimate); the
  Quarter-Kelly stake is **0 whenever EV ≤ 0** (the UI shows "No stake · no
  model edge" instead of inventing a stake).

## One matrix, every market (Dixon–Coles) & the verification gates

- **One grid.** All scoreline markets (1X2, double chance, over/under 2.5, BTTS,
  correct score, handicaps, team totals) are priced by summing over the SAME 10×10
  Dixon–Coles matrix (`lib/matchGrid.js` / `local_python/engine/match_grid.py`).
  `settles(marketKey, home, away)` is the single settlement implementation used by
  BOTH the pricing path and the grader (`lib/grading.js` / `engine/grader.py`) —
  a pricing bug cannot hide behind a matching grading bug.
- **Coverage spread.** Expand any card → *Coverage Spread* lists companion markets
  conditioned on the pick being correct, classified by **lift** (reinforcing →
  entailed → independent → conflicting), never by the raw conditional. Entailed
  legs are already implied by the pick — buying them pays twice. Correlated legs
  are ONE position, not several.
- **Children markets.** The card itself (pre-kickoff) lists the pick's **children**:
  the *subset* markets settled by every scoreline the pick settles on —
  `joint mass == pick mass`, at conditional exactly 1 (`lib/coverage.js`
  `childrenSpread`; `npm run verify:children` proves the identity brute-force,
  complete — nothing returned that isn't implied, nothing implied left out).
  Example: a BTTS Yes pick shows *Over 1.5*, *Home to score*, *Away to score* —
  all must land if the pick lands. Children are lower-priced subsets, **not**
  free value: any child can hit while the pick misses (2:0 on a BTTS pick), and
  one pick + its children is ONE correlated position. Picks with no entailable
  companions (corners/cards, BTTS No) show no children row — explicitly.
- **Model Analysis lanes.** Next to the curated premise, every card now also carries
  the model's **own** call, read off the same Dixon–Coles grid: a **FAVOURITE** lane
  (the market with the highest grid probability across the priced grid universe —
  1X2, double chance, O/U 2.5, BTTS, Asian handicap +1.5/+2.0, team totals 3.5) and a
  **VALUE** lane (argmax EV over ONLY the markets with an externally observable price:
  The Odds API books when matched, else the `market_odds` consensus; O/U is priced
  only at exactly 2.5). When nothing is priced, or no priced candidate clears EV > 0,
  the VALUE lane shows **no bet** with the explicit reason — EV is never scored against
  a line synthesised from the grid itself (circular), and DC/BTTS/handicaps/team totals
  carry no consensus price in our feeds, so they are structurally ineligible for EV.
  Both lanes are addable to the slip as separate selections (`CURATED` / `MODEL · FAV`
  / `MODEL · VALUE`; model-fair-odds legs are tagged as unbookable). Each lane shows its
  own **children** (subset markets entailed by the lane's pick) and a `coincides with
  curated pick` flag when the model agrees with the premise — agreement is never
  presented as independent confirmation. Gates: `npm run verify:modelpicks` (synthetic,
  offline; both engines twin-tested; JS/Python parity-checked).
- **Layers 4 & 5 are separate on purpose.** Availability (`data/team_news.json`,
  hand-compiled; decayed against the event date) and sentiment (capped ±5% drift on
  the side difference) are shown separately — when they disagree, the disagreement
  is the signal. Uncovered clubs get the mean of the compiled clubs, never 1.0;
  with zero compiled the availability layer is inert and says so.
- **Absences are also inferred from live news (opt-in, flagged).** Each card fetches a
  dedicated absence-scoped RSS query (`"Home" OR "Away" (ruled out OR injured OR …)`, never
  the top-3 sentiment feed). Headlines are keyword-classed (strong/medium/weak from
  `knowledge_base.injury_inference`), attributed by distinctive club-token overlap
  (ties = ambiguous, halved confidence), auto-expire after 240 h, and aggregate into a
  per-club confidence with source-diversity weighting. **Below the confidence bar
  (default 0.5) ⇒ ZERO pressure** — the signal is still shown, flagged as below bar.
  Applied inference caps at 0.30 pressure and NEVER stacks above the verified crisis path:
  verified clubs get verified + inferred (cap 1), uncovered clubs take max(mean-fill,
  inferred), and an empty verified board is moved only by inference — flagged
  `inferred:true` / `source: inferred_only`, shown with an INFERRED · unverified badge.
  Nothing inferred is ever presented as verified. Gates: `npm run verify:injuries`
  (synthetic, offline; both engines twin-tested; JS/Python outputs byte-identical on the
  parity corpus).
- **Verification gates.** `npm run verify` runs the §8 suite: staleness (current
  drop resolved from the calendar, never hardcoded), settlement round-trip
  (pricing == grading cell-for-cell), availability invariants, coverage
  determinism/classification, walk-forward leakage (snapshot for event n cannot
  see event n), and the side-market skill gate (validated ≥ +2% Brier skill with
  |calibration gap| ≤ 5%, promising ≥ +0.5%, otherwise NO PRICE). Gates exit
  non-zero on failure. Blocks needing data that is not in-repo
  (`data/results_history.json`, `data/official_table.json`) report SKIP, never a
  fake pass; `node scripts/backtest.js` prints honest per-market verdicts once a
  history file exists (`node scripts/fetch-history.js --from … --to …` where ESPN
  is reachable). **Until a walk-forward clears the bar, nothing is claimed as
  validated — the model's committed accuracy is whatever `/api/results` reports,
  including its negative calibration gap.**
- **What this does NOT claim.** Goal prices are cross-check telemetry, not an
  edge claim vs the books. Synthetic/estimated odds are labelled as such in the
  UI. Team news has no scraper — it is curated by hand with per-record sourcing.

## Rolling strength — the self-updating ratings engine

A daily Vercel Cron job keeps real match results flowing into the model — no manual edits.

- **`GET/POST /api/cron/refresh-strength`** (disabled with 503 until `CRON_SECRET` is set;
  401 on bearer mismatch; 503 if Supabase is unconfigured) — fetches finished ESPN results
  for every tracked league (`knowledge_base.espn_league_codes`, 20 leagues), one scoreboard
  per league-day, and folds them into a single atomic blob in Supabase (`statedge_ratings`,
  id=1): a pruned 45-day rolling match pool plus computed per-team rolling strength
  (attack / defence / Elo / shrinkage) and per-league average goals. The last 3 days are
  re-fetched on every run so score corrections replace stale rows (newest event_id wins);
  `meta.backfill_complete` only flips once the full 45-day range has been covered, and
  `MAX_FETCHES_PER_RUN` (500) spreads the first-time backfill across ~2 runs. A run where
  EVERY league-day fails (ESPN down, misconfig) rewrites nothing and returns 502 — the
  last good state stands.
- **What the engine does with it.** At generation time both engines read the overlay
  (Node: `lib/ratingsStore.js`, 60 s cache, best-effort; Python twin: `engine/ratings_overlay.py`).
  Where a team has ≥4 rolling games, its rolling attack/defence blends over the curated
  prior with weight `n/(n+12)` (thin samples keep the prior — 3 games never price a club);
  when both sides qualify, rolling Elo is applied to the one-matrix analysis. Every priced
  card reports the blend in `score_grid.rolling` telemetry (`weight`, `used`, `n`, `elo`,
  `data_source: rolling_blend_with_curated_prior`). Absent or unconfigured state ⇒ the
  curated snapshot stands, reported as such — never a fabricated default.
- **Verification.** `npm run verify:ratings` proves the gate offline with a synthetic
  season (backfill terminates and is idempotent, Elo/attack ordering follows results,
  MIN_SAMPLE gate, failure-safe write, evaluator flow-through, determinism). Live behaviour
  can only be proven in production: after merge, the cron seeds `statedge_ratings` over ~2
  daily runs, and only a real-data walk-forward over the seeded pool may call any of this
  “validated”. Until then the rolling blend is enrichment, not a proven edge.

## Post-match grading & self-calibration

Once a match finishes, the engine can grade its own prediction and fold the result back
into future drops. The pieces:

- **`POST /api/grade` (both hosts)** — resolves the drop window, pulls finished fixtures
  across all tracked leagues from ESPN's scoreboard, matches stored predictions
  (Opening Drop preferred) to finished events — with fuzzy team matching for the static
  supplemental fixtures — then pulls each match's stat line (corners, cards via ESPN's
  summary endpoint) and writes HIT / MISS / VOID verdicts. On the Python server the
  verdicts land in SQLite (`graded_results` / `graded_matches`); on Vercel they land in
  Supabase (see below). Best-effort: unreachable ESPN or missing stats yields VOID,
  never a fake grade. CLI equivalent: `npm run grade -- --week 2026-W49`
  (or `python local_python/grade_results.py --week 2026-W49`).
- **`GET /api/results?week_id=`** — graded verdicts (per pick: score, corners, cards,
  predicted probability, hit/miss/void) plus per-category aggregates and the calibration
  state. On Vercel it reads Supabase; on the Python server it reads SQLite. On the dashboard
  it is the **Results vs Predictions — Post-Match Scorecard** panel (jump to it with the
  📊 Results button in the header); `/api/grade` is self-sufficient — if no drop is mirrored
  yet it generates + mirrors one on the fly, then grades.
- **Feedback loop.** `data/model_calibration.json` aggregates: per-category decided
  hit rates, per-league average corners/cards, per-researched-team corners-for. Both
  engines shrink-blend these into the model at load time with the research data as the
  prior (n0 = 8 category/league, n0 = 6 team; minimum samples 3/3/4; capped to sane
  ranges). A single result moves nothing — sustained drift moves everything.
  `breakdown.calibration_note` in each prediction explains any applied adjustment.
- **Voids.** Score-based markets (goals, BTTS, streak wins, fades) grade from the final
  score alone; corners/cards markets grade VOID with `stats_unavailable` if ESPN does not
  publish the line. Supplemental fixtures with no identifiable ESPN event grade VOID too.
  Every HIT/MISS is retained for the per-category track record.

### Supabase persistence (optional, powers Vercel self-grading)

The committed `data/model_calibration.json` overlay is the *only* calibration channel when
nothing is configured — serverless cannot rewrite it at run time. To make track records
and verdicts global (shared by the Vercel deployment and any number of Python servers),
point both at a dedicated Supabase project:

1. Create a **separate** project (this repo uses `statedge-tracker`, ref
   `pfuzxrgkzpojultsjbiw`, eu-west-1) — do not reuse a project that carries other data.
2. Create the three tables (migration `statedge_grading_tables`):
   - `statedge_predictions` — PK (`week_id`, `snapshot_type`, `event_id`, `pick_key`); full prediction payload as `jsonb`. Prediction drops are upserted on every generation.
   - `statedge_graded_results` — PK (`event_id`, `pick_key`); per-pick verdicts incl. `hit` (1/0/NULL=void), `void_reason`, `predicted_prob`, stat lines, `graded_at`.
   - `statedge_graded_matches` — PK (`event_id`); per-match final score + corners/cards lines.
   All three have **RLS enabled with no policies**, so only the server-side service-role key can read/write.
3. Set two env vars on the Vercel project (Production + Preview), marked **Sensitive**:
   - `STATEDGE_SUPABASE_URL=https://<project-ref>.supabase.co`
   - `STATEDGE_SUPABASE_SERVICE_ROLE_KEY=<service-role JWT>` — serverless only; never commit it, never ship it to the client.
   The Python server reads the same two vars from its environment (see `local_python/engine/supabase_mirror.py`).

What this enables:

- **Vercel self-grading.** `POST /api/grade` on the deployment resolves the drop from
  Supabase (preferred snapshot: `OPENING_DROP`), crawls ESPN for finished fixtures, grades
  with the same rules as the Python grader, upserts verdicts to Supabase and reports the
  run (graded/hits/misses/voids). Requires ESPN to be reachable from Vercel's network.
- **Global per-pick track record.** `GET /api/results?week_id=` serves the verdicts with a
  per-category summary, so every visitor sees the same record. With Supabase unconfigured
  it returns 200 with an empty row set + the committed calibration summary (the dashboard
  falls back to `/api/calibration` automatically).
- **Dual-write from Python.** The Python server mirrors prediction snapshots and graded
  verdicts into the same tables (best-effort — SQLite stays the source of truth locally).

Call it once per finished matchweek: open the dashboard → *Grade Completed Games*, or
`curl -X POST https://<your-deployment>/api/grade -H 'Content-Type: application/json' -d '{"week_id":"2026-W49"}'`.
Then `GET /api/results?week_id=2026-W49` lists every verdict. Note the Vercel grader stores
verdicts in Supabase but **cannot** rewrite the committed calibration overlay — run
`npm run grade` on the Python side and commit the regenerated `data/model_calibration.json`
when you want the engine to re-weight future drops.

## API

| Endpoint | Method | Notes |
|---|---|---|
| `/api/weeks` | GET | Season drops, tracked teams (with sample sizes), macro leagues, `data_as_of` |
| `/api/predictions` | GET | `?week_id=` and/or `?start_date=&end_date=` (strict `YYYY-MM-DD`, max 10-day window — longer ranges are truncated and flagged) |
| `/api/refresh` | POST | Forces a live re-crawl; rate-limited (6/min per client); 405 on other methods |
| `/api/custom-predict` | POST | `{home_team, away_team, league_code?, custom_odds?}`; validated inputs |
| `/api/methodology` | GET | Model weights + explicit live-vs-estimated odds disclosure |
| `/api/grade` | POST | Grade finished matches → SQLite (Python) / Supabase (Vercel); 405 otherwise |
| `/api/results` | GET | Graded verdicts + per-category track record + calibration summary (SQLite or Supabase) |
| `/api/calibration` | GET | *(Vercel)* committed `data/model_calibration.json` summary (no per-pick rows) |

Rate limits are per warm instance (best-effort cost guards, not a security boundary);
error responses never leak internals.

## Known limitations

- Absence inference is UNVERIFIED by construction: it re-derives each generate from fresh
  Google News RSS (no persistence — an injury announced >10 days ago disappears), club
  aliases are not mapped ("PSG" ≠ "Paris Saint-Germain" tokens, so absence side can be
  misattributed when both clubs are named), and confidence is a heuristic over keyword
  classes and source diversity, not a guarantee. It caps at 0.30 pressure and is flagged
  everywhere it acts — but it is not a team-news feed.
- The model lanes are a second opinion, not a second book: FAVOURITE/VALUE come from one
  unvalidated grid (correlated with each other and with every other price on the card),
  VALUE is only as fresh as its price source (The Odds API when matched, else the
  `market_odds` consensus, which may be stale), the lanes are not yet graded on real
  results, and in practice FAVOURITE tends to land on high-probability team-total/handicap
  markets (the argmax over the grid universe) rather than 1X2 calls. All of that is shown
  on the card; if you want the FAVOURITE universe narrowed (e.g. to 1X2/DC/O/U/BTTS), that
  is a one-line change to `lib/modelPicks.js` (`MARKET_KEYS` filter) — ask.
- Rolling strength is enrichment blended over the curated prior, not a validated upgrade.
  The cron needs `CRON_SECRET` + Supabase configured and network access to ESPN at run time;
  until a real-data walk-forward clears the bar, nothing about the rolling blend is claimed
  as validated.
- Odds come from one market feed; without `ODDS_API_KEY` the "bookmaker" columns are estimates (see above). With the key, h2h and Over 2.5 are live EU/UK quotes; everything else stays estimated.
- `WEEKLY_DROPS`, supplemental fixtures and European congestion alerts are curated
  snapshots with fixed dates — regenerate `data/knowledge_base.json` as the season moves.
- Custom date windows are capped at 10 days per crawl by design (cost control).
- On serverless, caches and rate limits are per-instance; for global limits put a shared
  store (e.g. Vercel KV) behind `lib/rateLimit.js`.
- Grading needs network access to ESPN at run time; ESPN's corners/cards coverage varies
  by league, so those markets may grade VOID where stats are unpublished. Supplemental
  fixtures can only grade when matchable to a finished ESPN event.
- The calibration overlay only affects future predictions as committed — the Vercel grader
  stores verdicts in Supabase but cannot rewrite the overlay at run time; commit
  `data/model_calibration.json` after running the grader (locally or anywhere reachable).
- Supabase mirroring is best-effort everywhere: when the project is unconfigured or
  unreachable, generation and grading proceed normally (Python keeps SQLite; Vercel grades
  become a no-op with a `source: "unconfigured"` note).

## License

MIT — see [LICENSE](LICENSE).
