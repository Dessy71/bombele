# StatEdge 70+ · Quantitative Football Prediction & Pre-Stake Terminal

Full-stack football prediction model built around **7 empirically validated 70%+ season stat edges**, combining:
- **Bayesian Empirical Priors** across all **25 tracked teams** and **10 macro leagues**
- **Poisson & Overdispersed Negative Binomial Match Simulations** (*5+ Individual Corners*, *3+ Goals*, *BTTS / GG*, *>4 Cards Leagues*, *Unstoppable Win Streaks*, *Big-Team Straight-Win Trap Fades*, and *High-Corner Leagues*)
- **2x Stat Confluence Boosts** when multiple stat rules overlap on the same fixture
- **Live 20-League Fixture & Opening-vs-Current Odds Ingestion** across the entire **2026/27 season** (Weekly Drops + Custom Date Picker)
- **4-Bookmaker Odds & +EV Comparison** (`SportyBet`, `1xBet`, `Betway`, `Bet365`) with Quarter-Kelly Bankroll Sizing (`GHS ₵`, `USD $`, `GBP £`, `EUR €`)
- **Live Pre-Stake Refresh & Recent-Hours Delta Monitor** (live sports news RSS sentiment + sharp money steam detection)

---

## Project Structure (Vercel-Ready Out of the Box)

```text
statedge-football-quant/
├── index.html                 # Main Web Dashboard entry point (Vercel static root)
├── static/
│   ├── styles.css             # Quantitative trading terminal stylesheet
│   └── app.js                 # Frontend state, filters, Kelly calculator & live refresh UI
├── api/                       # Vercel Node.js Serverless API Endpoints (zero npm dependencies)
│   ├── weeks.js               # GET  /api/weeks          -> Season weekly drops & tracked teams/leagues
│   ├── predictions.js         # GET  /api/predictions    -> Ranked weekly predictions + KPIs
│   ├── refresh.js             # POST /api/refresh        -> Live Pre-Stake Refresh & Recent-Hours Deltas
│   ├── custom-predict.js      # POST /api/custom-predict -> On-demand Match Lab evaluator
│   └── methodology.js         # GET  /api/methodology    -> Model weights & architecture
├── lib/
│   └── quantEngine.js         # Core Serverless Bayesian + Poisson/NegBin + Live ESPN/RSS Engine
├── vercel.json                # Zero-config Vercel routing & serverless config
├── package.json               # Node >=20 runtime specification
└── local_python/              # Optional standalone Python server (scipy/aiohttp/SQLite) for local use
```

---

## Step 1: Push to GitHub (60 Seconds)

1. Unzip `statedge-football-quant.zip` into a folder on your computer.
2. Create a new empty repository on GitHub (e.g. `https://github.com/Dessy71/statedge-football-quant` — **do not** initialize with a README).
3. Open your terminal inside the unzipped folder and run:

```bash
git init -b main
git add .
git commit -m "Initial commit: StatEdge 70+ Football Quant Engine"
git remote add origin https://github.com/Dessy71/statedge-football-quant.git
git push -u origin main
```

---

## Step 2: Deploy on Vercel

1. Open your [Vercel Dashboard](https://vercel.com/new) *(Note: a project named `statedge-football-quant` was already created in your Vercel account, or you can import fresh)*.
2. Click **Add New → Project** and **Import** your `statedge-football-quant` GitHub repository (or link the repo inside **Project Settings → Git** on the existing `statedge-football-quant` project).
3. Leave **Framework Preset** as **Other**, **Build Command** empty, and **Output Directory** empty (`vercel.json` handles everything automatically with zero external packages to install).
4. Click **Deploy** — your live `.vercel.app` URL will be ready in ~5 seconds!
