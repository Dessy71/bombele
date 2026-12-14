/**
 * StatEdge 70+ Quantitative Football Prediction Engine (Vercel Serverless Runtime)
 * Exact Bayesian + Poisson + Negative Binomial + Live ESPN Scoreboard/Odds + Live RSS Sentiment Engine.
 */

const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const supabaseStore = require("./supabaseStore");
const { fetchRealOddsForFixtures, pickRealQuote } = require("./oddsFeed");

const { analyzeMatch, attackDefence, HOME_GOAL_FACTOR, ELO_HOME_ADV } = require("./matchGrid");
const availability = require("./availability");
const injuryInfer = require("./injuryInfer");
const coverageLib = require("./coverage");
const modelPicks = require("./modelPicks");
const { MIN_SAMPLE, blendStrength, pickTeam } = require("./ratingsEngine");
const { readRatingsOverlay } = require("./ratingsStore");

// Team-news board: hand-compiled absences (data/team_news.json). Empty by default —
// the availability layer is then INERT and says so, never claiming "full strength".
const TEAM_NEWS = availability.loadTeamNews();
const TEAM_NEWS_BY_CLUB = availability.groupRecords(TEAM_NEWS.records);

const SNAPSHOT_FILE = "/tmp/statedge_snapshots_v1.json";

// Short-lived in-memory cache of ESPN scoreboard day-responses. Warm serverless
// instances reuse day fetches across refreshes instead of re-crawling 20 leagues x
// N days on every call. Bounded size; entries expire after SCOREBOARD_TTL_MS.
const SCOREBOARD_TTL_MS = 10 * 60 * 1000;
const SCOREBOARD_CACHE_MAX = 500;
const scoreboardCache = new Map();

function getCachedScoreboard(key) {
  const hit = scoreboardCache.get(key);
  if (!hit) return null;
  if (Date.now() - hit.ts > SCOREBOARD_TTL_MS) {
    scoreboardCache.delete(key);
    return null;
  }
  return hit.data;
}

function setCachedScoreboard(key, data) {
  if (scoreboardCache.size >= SCOREBOARD_CACHE_MAX) {
    const oldest = scoreboardCache.keys().next().value;
    if (oldest !== undefined) scoreboardCache.delete(oldest);
  }
  scoreboardCache.set(key, { ts: Date.now(), data });
}

// --- KNOWLEDGE BASE (single source of truth: data/knowledge_base.json) ---
// All empirical research data (stat categories, team profiles, league macros, weekly
// drops, supplemental fixtures, congestion alerts, rivalry keywords and sentiment
// lexicons) lives in ONE versioned data file shared with the Python engine
// (local_python/engine/knowledge_base.py), so the two deployments cannot drift apart.
const KB = require("../data/knowledge_base.json");

const KB_META = KB.meta;
const STAT_CATEGORIES = KB.stat_categories;
const TEAM_PROFILES = KB.team_profiles;
const LEAGUE_MACRO_PROFILES = KB.league_macro_profiles;
const ESPN_LEAGUE_CODES = KB.espn_league_codes;
const EUROPEAN_CONGESTION_ALERTS = KB.european_congestion_alerts;
const SUPPLEMENTAL_FIXTURES = KB.supplemental_fixtures;
const WEEKLY_DROPS = KB.weekly_drops;
const RIVALRY_KEYWORDS = KB.rivalry_keywords;
const SENTIMENT_LEXICON = KB.sentiment_lexicon;

if (
  !Array.isArray(TEAM_PROFILES) || !TEAM_PROFILES.length ||
  !Array.isArray(WEEKLY_DROPS) || !WEEKLY_DROPS.length ||
  !STAT_CATEGORIES || !Object.keys(STAT_CATEGORIES).length
) {
  throw new Error("data/knowledge_base.json failed validation: missing stat_categories, team_profiles or weekly_drops");
}

// --- CALIBRATION OVERLAY (data/model_calibration.json, written by the Python grader) ---
const { loadCalibration, categoryPrior, leagueMean, teamMean } = require("./calibration");
const MODEL_CALIBRATION = loadCalibration();

// --- EXACT PROBABILITY DISTRIBUTIONS (Lanczos Log-Gamma, Poisson CDF, Negative Binomial CDF) ---
function lgamma(z) {
  const g = 7;
  const c = [
    0.99999999999980993, 676.5203681218851, -1259.1392167224028,
    771.32342877765313, -176.61502916214059, 12.507343278686905,
    -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7,
  ];
  if (z < 0.5) {
    return Math.log(Math.PI / Math.sin(Math.PI * z)) - lgamma(1 - z);
  }
  z -= 1;
  let x = c[0];
  for (let i = 1; i < g + 2; i++) x += c[i] / (z + i);
  const t = z + g + 0.5;
  return 0.5 * Math.log(2 * Math.PI) + (z + 0.5) * Math.log(t) - t + Math.log(x);
}

function negbinProbAtLeast(kMin, meanVal, alpha = 0.2) {
  const mu = Math.max(0.5, meanVal);
  const variance = mu + alpha * mu * mu;
  const p = mu / variance;
  const r = (mu * mu) / Math.max(1e-6, variance - mu);
  let cdf = 0.0;
  for (let k = 0; k < kMin; k++) {
    const logPmf =
      lgamma(k + r) - lgamma(r) - lgamma(k + 1) + r * Math.log(p) + k * Math.log(1 - p);
    cdf += Math.exp(logPmf);
  }
  return Math.max(0.05, Math.min(0.96, 1.0 - cdf));
}

function poissonProbAtLeast(kMin, lam) {
  const l = Math.max(0.2, lam);
  let cdf = 0.0;
  for (let k = 0; k < kMin; k++) {
    cdf += Math.exp(-l + k * Math.log(l) - lgamma(k + 1));
  }
  return Math.max(0.05, Math.min(0.96, 1.0 - cdf));
}

function bttsPoissonProb(lamH, lamA) {
  const pH = 1.0 - Math.exp(-Math.max(0.15, lamH));
  const pA = 1.0 - Math.exp(-Math.max(0.15, lamA));
  return Math.max(0.08, Math.min(0.94, pH * pA));
}

function logit(p) {
  const clamped = Math.max(0.02, Math.min(0.98, p));
  return Math.log(clamped / (1 - clamped));
}

function sigmoid(x) {
  return 1 / (1 + Math.exp(-Math.max(-10, Math.min(10, x))));
}

function matchTeamProfile(teamName) {
  if (!teamName) return null;
  const norm = teamName.trim().toLowerCase();
  if ([" u21", " u23", " u19", " ii", " nxt", " b ", " reserves"].some((t) => norm.includes(t))) {
    return null;
  }
  for (const prof of TEAM_PROFILES) {
    for (const alias of prof.aliases) {
      if (norm === alias) return prof;
      if (alias.length >= 5 && norm.includes(alias)) {
        if (alias === "barcelona" && (norm.includes("guayaquil") || norm.includes("ecuador") || norm.endsWith(" sc"))) continue;
        return prof;
      }
    }
  }
  return null;
}

function americanToDecimal(val) {
  if (val === null || val === undefined) return null;
  const s = String(val).trim().toUpperCase();
  if (!s || ["OFF", "N/A", "NONE"].includes(s)) return null;
  if (s === "EVEN" || s === "EV") return 2.0;
  const num = parseFloat(s.replace("+", ""));
  if (isNaN(num) || num === 0) return null;
  return num > 0 ? +(1 + num / 100).toFixed(3) : +(1 + 100 / Math.abs(num)).toFixed(3);
}

function extractEspnOdds(comp) {
  const oddsList = comp.odds || [];
  if (!oddsList.length) return {};
  const o = oddsList[0] || {};
  const ml = o.moneyline || {};
  const tot = o.total || {};
  const drawBlock = o.drawOdds || {};

  const side = (block, key) => {
    const sObj = block[key] || {};
    const openO = americanToDecimal((sObj.open || {}).odds);
    const closeO = americanToDecimal((sObj.close || {}).odds);
    return [openO, closeO || openO];
  };

  const [hOpen, hCurr] = side(ml, "home");
  const [aOpen, aCurr] = side(ml, "away");
  let [dOpen, dCurr] = side(ml, "draw");
  if (!dCurr && drawBlock.moneyLine !== undefined) {
    dCurr = americanToDecimal(drawBlock.moneyLine);
    dOpen = dOpen || dCurr;
  }
  const [ovOpen, ovCurr] = side(tot, "over");
  const [unOpen, unCurr] = side(tot, "under");
  let ouLine = o.overUnder;
  if (ouLine === undefined || ouLine === null) {
    const lineStr = (((tot.over || {}).close || {}).line || "");
    if (lineStr.startsWith("o") || lineStr.startsWith("u")) {
      const parsed = parseFloat(lineStr.slice(1));
      if (!isNaN(parsed)) ouLine = parsed;
    }
  }

  return {
    provider: (o.provider || {}).name || "Market Consensus",
    details: o.details || null,
    home_open: hOpen,
    home_curr: hCurr,
    draw_open: dOpen,
    draw_curr: dCurr,
    away_open: aOpen,
    away_curr: aCurr,
    ou_line: ouLine ? Number(ouLine) : 2.5,
    over_open: ovOpen,
    over_curr: ovCurr,
    under_open: unOpen,
    under_curr: unCurr,
  };
}

// --- CURRENT DROP AUTO-DETECTION (computed, never curated) ---
// "Which week are we in?" is answered from the calendar, not from the hand-maintained
// `status` flag in knowledge_base.json (which is static and goes stale). Rules:
//   1. the drop whose [start_date, end_date] contains today (UTC) wins;
//   2. otherwise the next upcoming drop (smallest start_date > today);
//   3. otherwise the last drop in the list (today is after the season window).
function todayUtcDateString(now = new Date()) {
  const d = now instanceof Date && !isNaN(now.getTime()) ? now : new Date();
  return d.toISOString().slice(0, 10);
}

function dropStatusFor(weekMeta, today) {
  const t = today || todayUtcDateString();
  if (!weekMeta || !weekMeta.start_date || !weekMeta.end_date) return "UPCOMING";
  if (t < weekMeta.start_date) return "UPCOMING";
  if (t > weekMeta.end_date) return "COMPLETED";
  return "LIVE_ACTIVE";
}

function resolveCurrentDrop(now = new Date()) {
  const today = todayUtcDateString(now);
  const drops = WEEKLY_DROPS.slice().sort((a, b) =>
    String(a.start_date || "").localeCompare(String(b.start_date || ""))
  );
  if (!drops.length) return null;
  const containing = drops.find((d) => d.start_date <= today && today <= d.end_date);
  if (containing) return containing;
  const future = drops.find((d) => (d.start_date || "") > today);
  return future || drops[drops.length - 1];
}

function dateStringsInRange(startDate, endDate) {
  const days = [];
  let curr = new Date(`${startDate}T00:00:00Z`);
  const end = new Date(`${endDate}T00:00:00Z`);
  while (curr <= end && days.length < 10) {
    const y = curr.getUTCFullYear();
    const m = String(curr.getUTCMonth() + 1).padStart(2, "0");
    const d = String(curr.getUTCDate()).padStart(2, "0");
    days.push(`${y}${m}${d}`);
    curr.setUTCDate(curr.getUTCDate() + 1);
  }
  return days;
}

async function fetchWithTimeout(url, timeoutMs = 3500) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    return await fetch(url, {
      signal: ctrl.signal,
      headers: { "User-Agent": "Mozilla/5.0 Chrome/126.0 Safari/537.36" },
    });
  } finally {
    clearTimeout(timer);
  }
}

async function fetchLiveWeekFixtures(startDate, endDate) {
  const dayCodes = dateStringsInRange(startDate, endDate);
  const rawMatches = new Map();

  const tasks = [];
  for (const lg of ESPN_LEAGUE_CODES) {
    for (const d of dayCodes) {
      tasks.push({ lg, d });
    }
  }

  // Execute in fast concurrent chunks of 25
  for (let i = 0; i < tasks.length; i += 25) {
    const slice = tasks.slice(i, i + 25);
    await Promise.all(
      slice.map(async ({ lg, d }) => {
        try {
          const cacheKey = `${lg}|${d}`;
          let data = getCachedScoreboard(cacheKey);
          if (!data) {
            const resp = await fetchWithTimeout(
              `https://site.api.espn.com/apis/site/v2/sports/soccer/${lg}/scoreboard?dates=${d}`,
              5500
            );
            if (!resp.ok) return;
            data = await resp.json();
            setCachedScoreboard(cacheKey, data);
          }
          const lgDisplay = ((data.leagues || [])[0] || {}).name || lg;
          for (const ev of data.events || []) {
            const evId = String(ev.id || "");
            const comp = (ev.competitions || [])[0];
            if (!comp || !evId) continue;
            const comps = comp.competitors || [];
            if (comps.length < 2) continue;
            const homeC = comps.find((c) => c.homeAway === "home") || comps[0];
            const awayC = comps.find((c) => c.homeAway === "away") || comps[1];
            const stType = (ev.status || {}).type || {};
            rawMatches.set(`espn-${evId}`, {
              event_id: `espn-${evId}`,
              kickoff_utc: ev.date || `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}T15:00:00Z`,
              league_code: lg,
              league_name: lgDisplay,
              home_team: (homeC.team || {}).displayName || "Home",
              away_team: (awayC.team || {}).displayName || "Away",
              home_logo: (homeC.team || {}).logo || "",
              away_logo: (awayC.team || {}).logo || "",
              home_form: homeC.form || "",
              away_form: awayC.form || "",
              home_record: ((homeC.records || [])[0] || {}).summary || "",
              away_record: ((awayC.records || [])[0] || {}).summary || "",
              home_score: homeC.score,
              away_score: awayC.score,
              status_state: stType.state || "pre",
              status_desc: stType.description || "Scheduled",
              venue: (comp.venue || {}).fullName || "",
              market_odds: extractEspnOdds(comp),
            });
          }
        } catch (_) {}
      })
    );
  }

  const existingPairs = new Set(
    Array.from(rawMatches.values()).map(
      (m) => `${m.home_team.toLowerCase().slice(0, 7)}|${m.away_team.toLowerCase().slice(0, 7)}`
    )
  );

  for (const supp of SUPPLEMENTAL_FIXTURES) {
    const sDay = supp.date.slice(0, 10);
    if (sDay >= startDate && sDay <= endDate) {
      const pk = `${supp.home_team.toLowerCase().slice(0, 7)}|${supp.away_team.toLowerCase().slice(0, 7)}`;
      if (!existingPairs.has(pk)) {
        const hCurr = americanToDecimal(supp.ml_home);
        const hOpen = americanToDecimal(supp.open_ml_home) || hCurr;
        rawMatches.set(supp.id, {
          event_id: supp.id,
          kickoff_utc: supp.date,
          league_code: supp.league_code,
          league_name: supp.league_name,
          home_team: supp.home_team,
          away_team: supp.away_team,
          home_logo: "",
          away_logo: "",
          home_form: supp.home_form || "",
          away_form: supp.away_form || "",
          home_record: supp.home_record || "",
          away_record: supp.away_record || "",
          home_score: null,
          away_score: null,
          status_state: "pre",
          status_desc: "Scheduled",
          venue: supp.venue || "",
          market_odds: {
            provider: "Market Consensus",
            home_open: hOpen,
            home_curr: hCurr,
            draw_open: americanToDecimal(supp.ml_draw),
            draw_curr: americanToDecimal(supp.ml_draw),
            away_open: americanToDecimal(supp.ml_away),
            away_curr: americanToDecimal(supp.ml_away),
            ou_line: supp.ou_line || 2.5,
            over_open: 1.82,
            over_curr: 1.8,
          },
        });
      }
    }
  }

  const selected = [];
  const macroBuckets = {};
  for (const m of rawMatches.values()) {
    const hProf = matchTeamProfile(m.home_team);
    const aProf = matchTeamProfile(m.away_team);
    const lgMacro = LEAGUE_MACRO_PROFILES[m.league_code] || null;
    if (hProf || aProf) {
      m.home_profile = hProf;
      m.away_profile = aProf;
      m.league_macro = lgMacro;
      selected.push(m);
    } else if (lgMacro) {
      m.home_profile = null;
      m.away_profile = null;
      m.league_macro = lgMacro;
      if (!macroBuckets[m.league_code]) macroBuckets[m.league_code] = [];
      macroBuckets[m.league_code].push(m);
    }
  }

  const RIVALRY_KW = RIVALRY_KEYWORDS; // shared via data/knowledge_base.json
  for (const bucket of Object.values(macroBuckets)) {
    bucket.sort((a, b) => {
      const score = (it) => {
        const s = `${it.home_team} ${it.away_team}`.toLowerCase();
        const hits = RIVALRY_KW.filter((kw) => s.includes(kw)).length;
        return hits * 2 + (it.market_odds.home_curr ? 1 : 0);
      };
      return score(b) - score(a);
    });
    selected.push(...bucket.slice(0, 2));
  }

  return selected;
}

// --- LIVE RSS NEWS & MARKET-AWARE SENTIMENT ---
// Sentiment lexicons come from data/knowledge_base.json (SENTIMENT_LEXICON) so the
// Node and Python engines score identical headlines with identical term weights.

function scoreHeadline(headline, categoryId, focusTeam, oppTeam) {
  const low = headline.toLowerCase();
  const focusLow = (focusTeam || "").toLowerCase();
  const oppLow = (oppTeam || "").toLowerCase();

  let inj = 0, bull = 0, chaos = 0, defVuln = 0;
  for (const [k, v] of Object.entries(SENTIMENT_LEXICON.injury_rotation)) if (low.includes(k)) inj += v;
  for (const [k, v] of Object.entries(SENTIMENT_LEXICON.bullish_form)) if (low.includes(k)) bull += v;
  for (const [k, v] of Object.entries(SENTIMENT_LEXICON.chaos_intensity)) if (low.includes(k)) chaos += v;
  for (const [k, v] of Object.entries(SENTIMENT_LEXICON.defensive_vulnerability)) if (low.includes(k)) defVuln += v;

  const mentionsOppOnly = oppLow && low.includes(oppLow) && !(focusLow && low.includes(focusLow));
  let raw = 0;
  if (categoryId === "WINNING_STREAK") {
    raw = mentionsOppOnly ? -0.6 * inj + 0.3 * bull : inj + bull;
  } else if (categoryId === "BIG_TEAMS_AVOID") {
    raw = !mentionsOppOnly ? -0.85 * inj + 0.35 * chaos - 0.35 * bull : 0.5 * bull + 0.4 * inj;
  } else if (categoryId === "GOALS_OVER_3" || categoryId === "BTTS_SPECIALISTS") {
    raw = 0.45 * bull + 0.55 * chaos + 0.5 * defVuln + 0.25 * inj;
  } else if (categoryId === "HIGH_CARDS_LEAGUE") {
    raw = 0.85 * chaos + 0.2 * Math.abs(inj);
  } else if (categoryId === "INDIVIDUAL_CORNERS_5PLUS" || categoryId === "PLENTY_CORNERS_LEAGUE") {
    raw = 0.5 * bull + 0.45 * chaos + 0.45 * inj;
  } else {
    raw = bull + inj;
  }
  const clamped = Math.max(-0.65, Math.min(0.65, raw));
  return {
    score: +clamped.toFixed(3),
    tag: clamped >= 0.14 ? "BULLISH" : clamped <= -0.14 ? "CAUTION" : "CONTEXT",
  };
}

async function fetchTeamNewsRss(query, categoryId, focusTeam, oppTeam) {
  const q = encodeURIComponent(`${query} football`);
  const url = `https://news.google.com/rss/search?q=${q}+when:7d&hl=en-GB&gl=GB&ceid=GB:en`;
  const nowMs = Date.now();
  const headlines = [];

  try {
    const resp = await fetchWithTimeout(url, 4200);
    if (resp.ok) {
      const xml = await resp.text();
      const itemRegex = /<item>([\s\S]*?)<\/item>/g;
      const candidates = [];
      let match;
      let count = 0;
      while ((match = itemRegex.exec(xml)) !== null && count < 10) {
        count++;
        const block = match[1];
        const tMatch = block.match(/<title>([\s\S]*?)<\/title>/);
        const pMatch = block.match(/<pubDate>([\s\S]*?)<\/pubDate>/);
        const lMatch = block.match(/<link>([\s\S]*?)<\/link>/);
        if (!tMatch) continue;
        const fullTitle = decodeEntities(tMatch[1].replace(/<!\[CDATA\[|\]\]>/g, "").trim());
        const lastDash = fullTitle.lastIndexOf(" - ");
        const cleanTitle = lastDash > 0 ? fullTitle.slice(0, lastDash).trim() : fullTitle;
        const source = lastDash > 0 ? fullTitle.slice(lastDash + 3).trim() : "Sports Wire";

        const pubMs = pMatch ? Date.parse(pMatch[1].trim()) : NaN;
        const ageHours = !isNaN(pubMs) ? Math.max(0.1, (nowMs - pubMs) / 3600000) : 48.0;
        const ageLabel =
          ageHours < 1
            ? `${Math.max(1, Math.round(ageHours * 60))}m ago`
            : ageHours < 24
            ? `${Math.round(ageHours)}h ago`
            : `${Math.floor(ageHours / 24)}d ago`;

        const sc = scoreHeadline(cleanTitle, categoryId, focusTeam, oppTeam);
        const recWeight = ageHours <= 12 ? 1.35 : ageHours <= 36 ? 1.15 : 0.85;
        candidates.push({
          title: cleanTitle,
          source,
          age_label: ageLabel,
          age_hours: +ageHours.toFixed(1),
          sentiment_score: +(sc.score * recWeight).toFixed(3),
          tag: sc.tag,
          link: lMatch ? lMatch[1].trim() : "",
          _rel: Math.abs(sc.score) * recWeight + 0.2 / (1 + ageHours / 24),
        });
      }
      candidates.sort((a, b) => b._rel - a._rel);
      for (const c of candidates.slice(0, 3)) {
        delete c._rel;
        headlines.push(c);
      }
    }
  } catch (_) {}

  const avg = headlines.length
    ? headlines.reduce((acc, h) => acc + h.sentiment_score, 0) / headlines.length
    : 0;
  return {
    aggregate_sentiment: +Math.max(-0.55, Math.min(0.55, avg)).toFixed(3),
    recent_hours_activity: headlines.filter((h) => h.age_hours <= 12).length,
    headlines,
  };
}

/**
 * Absence-scoped RSS query for availability inference (Layer 4). SEPARATE from the
 * sentiment feed — the top-3 sentiment headlines can crowd an injury story out, so
 * absence detection gets its own unscored, chronological look at up to 10 items.
 * Failures degrade to an empty list (inference stays inert and reports 0 headlines).
 */
async function fetchAbsenceNewsRss(homeTeam, awayTeam) {
  const q = encodeURIComponent(`"${homeTeam}" OR "${awayTeam}" (ruled out OR injured OR suspended OR injury OR sidelined OR surgery OR "set to miss")`);
  const url = `https://news.google.com/rss/search?q=${q}+when:7d&hl=en-GB&gl=GB&ceid=GB:en`;
  const nowMs = Date.now();
  const headlines = [];
  try {
    const resp = await fetchWithTimeout(url, 4200);
    if (resp.ok) {
      const xml = await resp.text();
      const itemRegex = /<item>([\s\S]*?)<\/item>/g;
      let match;
      let count = 0;
      while ((match = itemRegex.exec(xml)) !== null && count < 10) {
        count++;
        const block = match[1];
        const tMatch = block.match(/<title>([\s\S]*?)<\/title>/);
        const pMatch = block.match(/<pubDate>([\s\S]*?)<\/pubDate>/);
        const lMatch = block.match(/<link>([\s\S]*?)<\/link>/);
        if (!tMatch) continue;
        const fullTitle = decodeEntities(tMatch[1].replace(/<!\[CDATA\[|\]\]>/g, "").trim());
        const lastDash = fullTitle.lastIndexOf(" - ");
        const cleanTitle = lastDash > 0 ? fullTitle.slice(0, lastDash).trim() : fullTitle;
        const source = lastDash > 0 ? fullTitle.slice(lastDash + 3).trim() : "Sports Wire";
        const pubMs = pMatch ? Date.parse(pMatch[1].trim()) : NaN;
        const ageHours = !isNaN(pubMs) ? Math.max(0.1, (nowMs - pubMs) / 3600000) : 48.0;
        const ageLabel =
          ageHours < 1
            ? `${Math.max(1, Math.round(ageHours * 60))}m ago`
            : ageHours < 24
            ? `${Math.round(ageHours)}h ago`
            : `${Math.floor(ageHours / 24)}d ago`;
        headlines.push({ title: cleanTitle, source, age_label: ageLabel, age_hours: +ageHours.toFixed(1), link: lMatch ? lMatch[1].trim() : "" });
      }
      headlines.sort((a, b) => a.age_hours - b.age_hours);
    }
  } catch (_) {}
  return { headlines };
}

function detJitter(seedKey, scale = 0.03) {
  const hex = crypto.createHash("md5").update(seedKey).digest("hex").slice(0, 8);
  const num = parseInt(hex, 16);
  return ((num % 1000) / 500 - 1) * scale;
}

function synthesizeBookmakerOdds(eventId, marketType, fairProb, anchorOdds, steamPct = 0, realQuote = null) {
  // LIVE QUOTES PATH (The Odds API): when a real per-bookmaker selection price
  // was matched for this fixture+market, use it directly and label it truthfully.
  // Order of `books` follows the adapter's preference sort so the UI's 4-cell
  // grid can simply slice the first four (best price is highlighted regardless).
  if (realQuote && realQuote.books && typeof realQuote.books === "object") {
    const clean = Object.entries(realQuote.books).filter(([, v]) => {
      const n = Number(v);
      return Number.isFinite(n) && n >= 1.01 && n <= 60;
    });
    if (clean.length) {
      // Adapter already builds `books` in display-preference order; keep it.
      const entries = clean.map(([name, v]) => [name, +Number(v).toFixed(2)]);
      const books = {};
      for (const [name, price] of entries) books[name] = price;
      let bestBook = entries[0][0];
      let bestOdds = entries[0][1];
      let sum = 0;
      for (const [name, price] of entries) {
        sum += price;
        if (price > bestOdds) {
          bestOdds = price;
          bestBook = name;
        }
      }
      const avgOdds = +(sum / entries.length).toFixed(2);
      const openBest = +Math.max(1.14, bestOdds * (1 + (steamPct || 0))).toFixed(2);
      return {
        books,
        best_bookmaker: bestBook,
        best_odds: bestOdds,
        opening_best_odds: openBest,
        market_avg_odds: avgOdds,
        best_implied_prob_pct: +((1 / bestOdds) * 100).toFixed(1),
        // LIVE: real quotes from The Odds API (h2h / totals.over 2.5 only).
        source: "the_odds_api",
        estimated: false,
        market: realQuote.market || null,
        fetched_at: realQuote.fetched_at || null,
        note: `Live quotes via The Odds API (${entries.length} eu/uk bookmaker${entries.length === 1 ? "" : "s"}) — prices move; verify with your bookmaker before staking.`,
      };
    }
  }

  const pMkt = Math.max(0.12, Math.min(0.9, fairProb));
  const baseDec =
    anchorOdds && anchorOdds >= 1.08 && anchorOdds <= 12
      ? anchorOdds
      : +(1 / (pMkt * 1.052)).toFixed(2);

  const sportyMult = ["BTTS", "GOALS", "STREAK_WIN"].includes(marketType) ? 1.02 : 0.996;
  const x1betMult = ["FADE", "STREAK_WIN", "GOALS"].includes(marketType) ? 1.018 : 1.004;
  const betwayMult = ["CARDS", "BTTS"].includes(marketType) ? 1.016 : 0.994;
  const bet365Mult = ["CORNERS", "CARDS"].includes(marketType) ? 1.022 : 1.0;

  const books = {
    SportyBet: +Math.max(1.14, baseDec * sportyMult + detJitter(`${eventId}-sporty-${marketType}`, 0.032)).toFixed(2),
    "1xBet": +Math.max(1.14, baseDec * x1betMult + detJitter(`${eventId}-1xbet-${marketType}`, 0.03)).toFixed(2),
    Betway: +Math.max(1.14, baseDec * betwayMult + detJitter(`${eventId}-betway-${marketType}`, 0.03)).toFixed(2),
    Bet365: +Math.max(1.14, baseDec * bet365Mult + detJitter(`${eventId}-bet365-${marketType}`, 0.03)).toFixed(2),
  };

  let bestBook = "SportyBet";
  let bestOdds = books.SportyBet;
  for (const [k, v] of Object.entries(books)) {
    if (v > bestOdds) {
      bestOdds = v;
      bestBook = k;
    }
  }
  const openBest = +Math.max(1.14, bestOdds * (1 + steamPct)).toFixed(2);
  const avgOdds = +((books.SportyBet + books["1xBet"] + books.Betway + books.Bet365) / 4).toFixed(2);
  return {
    books,
    best_bookmaker: bestBook,
    best_odds: bestOdds,
    opening_best_odds: openBest,
    market_avg_odds: avgOdds,
    best_implied_prob_pct: +((1 / bestOdds) * 100).toFixed(1),
    // TRANSPARENCY: these are model-derived estimates anchored to a single market
    // feed — NOT live quotes from the named bookmakers (see data/knowledge_base.json meta).
    source: "model_estimate",
    estimated: true,
    note: "Model-derived estimated prices — verify with your bookmaker before staking.",
  };
}

// Normalise a raw ESPN score value ("" / "2" / 3 / null) to a finite number or null.
function toNullableScore(v) {
  if (v === undefined || v === null) return null;
  const s = String(v).trim();
  if (!s) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

function parseFormScore(formStr) {
  if (!formStr) return 0;
  const chars = formStr.toUpperCase().split("").filter((c) => ["W", "D", "L"].includes(c)).slice(-5);
  if (!chars.length) return 0;
  const weights = [0.6, 0.75, 0.9, 1.1, 1.3].slice(-chars.length);
  let sum = 0, wSum = 0;
  chars.forEach((ch, idx) => {
    const w = weights[idx];
    wSum += w;
    sum += (ch === "W" ? 1 : ch === "D" ? 0.1 : -0.9) * w;
  });
  return +(sum / wSum).toFixed(3);
}

function parseRecordEff(recStr) {
  if (!recStr || !recStr.includes("-")) return null;
  const parts = recStr.split("-").map((x) => parseInt(x, 10));
  if (parts.length !== 3 || parts.some(isNaN)) return null;
  const tot = parts[0] + parts[1] + parts[2];
  return tot > 0 ? (parts[0] * 3 + parts[1]) / (tot * 3) : null;
}

/**
 * League average goals per team per game, derived from the curated team profiles
 * (mean of (xg_for + xg_against)/2 over profiles in the same league), falling back
 * to the global profile mean, then 1.35. Returns { value, source }.
 */
function leagueAverageGoals(leagueCode) {
  const perTeam = TEAM_PROFILES.map((p) => ((Number(p.xg_for) || 0) + (Number(p.xg_against) || 0)) / 2).filter((v) => v > 0);
  if (!perTeam.length) return { value: 1.35, source: "fallback_constant" };
  const globalAvg = perTeam.reduce((a, b) => a + b, 0) / perTeam.length;
  const leagueAvg = TEAM_PROFILES
    .filter((p) => p.league_code === leagueCode)
    .map((p) => ((Number(p.xg_for) || 0) + (Number(p.xg_against) || 0)) / 2)
    .filter((v) => v > 0);
  if (leagueAvg.length >= 2) {
    return { value: +(leagueAvg.reduce((a, b) => a + b, 0) / leagueAvg.length).toFixed(4), source: "league_profiles" };
  }
  return { value: +globalAvg.toFixed(4), source: "global_profiles" };
}

/**
 * §3–§5 — one shared analysis (Dixon–Coles grid, Layer 1–5). Unavailable data is
 * REPORTED, never estimated (principle 2): no profiles at all → null section.
 */
function buildScoreGridSection(fixture, sentimentBundle, primarySide, ratingsOverlay) {
  const hProf = fixture.home_profile;
  const aProf = fixture.away_profile;
  // Rolling overlay (Supabase blob written by /api/cron/refresh-strength). Absent or
  // stale ⇒ curated snapshot stands, reported as such. Never fabricated.
  const rolling = ratingsOverlay && ratingsOverlay.strength ? ratingsOverlay.strength : null;
  const rollingTeams = rolling && rolling.teams ? rolling.teams : null;
  const hRoll = pickTeam(rollingTeams, fixture.home_team);
  const aRoll = pickTeam(rollingTeams, fixture.away_team);
  const hRollUsable = hRoll && hRoll.n >= MIN_SAMPLE;
  const aRollUsable = aRoll && aRoll.n >= MIN_SAMPLE;
  if (!hProf && !aProf && !hRollUsable && !aRollUsable) {
    return { unavailable: true, reason: "No curated or rolling attack/defence data for either club — one-matrix pricing is unavailable, not estimated." };
  }
  const avg = leagueAverageGoals(fixture.league_code);
  const rollingLeagueAvg = rolling && rolling.league_averages ? rolling.league_averages[fixture.league_code] : undefined;
  const leagueAvg = rollingLeagueAvg != null ? rollingLeagueAvg : avg.value;
  const leagueAvgSource = rollingLeagueAvg != null ? "rolling_results" : avg.source;
  const hPrior = hProf
    ? attackDefence({ goalsFor: Number(hProf.xg_for) * Number(hProf.sample_games || 6), goalsAgainst: Number(hProf.xg_against) * Number(hProf.sample_games || 6), games: Number(hProf.sample_games || 6) }, leagueAvg)
    : null;
  const aPrior = aProf
    ? attackDefence({ goalsFor: Number(aProf.xg_for) * Number(aProf.sample_games || 6), goalsAgainst: Number(aProf.xg_against) * Number(aProf.sample_games || 6), games: Number(aProf.sample_games || 6) }, leagueAvg)
    : null;
  const hBlend = blendStrength(hRollUsable ? hRoll : null, hPrior);
  const aBlend = blendStrength(aRollUsable ? aRoll : null, aPrior);
  const hRatings = hProf || hRollUsable ? { attack: hBlend.attack, defence: hBlend.defence, shrink: hPrior ? hPrior.shrink : 1 } : null;
  const aRatings = aProf || aRollUsable ? { attack: aBlend.attack, defence: aBlend.defence, shrink: aPrior ? aPrior.shrink : 1 } : null;
  const eloRatings = hRollUsable && aRollUsable ? { home: hRoll.elo, away: aRoll.elo } : null;
  const rollingTelemetry = hRollUsable || aRollUsable
    ? {
        window: (rolling && rolling.window) || 30,
        updated_utc: ratingsOverlay ? ratingsOverlay.updated_utc : null,
        matches_count: rolling ? rolling.matches_count : null,
        home: hRollUsable ? { n: hRoll.n, elo: hRoll.elo, gf_per_game: hRoll.gf_per_game, ga_per_game: hRoll.ga_per_game, weight: hBlend.weight, used: hBlend.used } : null,
        away: aRollUsable ? { n: aRoll.n, elo: aRoll.elo, gf_per_game: aRoll.gf_per_game, ga_per_game: aRoll.ga_per_game, weight: aBlend.weight, used: aBlend.used } : null,
      }
    : null;
  const dataSource = rollingTelemetry ? "rolling_blend_with_curated_prior" : "curated_xg_profiles";

  // Layer 4 — availability (event-date decay; mean-fill for uncovered clubs).
  const entityName = (prof, fallback) => (prof && prof.canonical) || fallback;
  const allEntities = TEAM_PROFILES.map((p) => p.canonical);
  const eventDateMs = Date.parse(fixture.kickoff_utc || 0);
  const clubs = Object.keys(TEAM_NEWS_BY_CLUB);
  const avail = availability.computeAvailability({
    allEntities,
    compiled: clubs,
    records: TEAM_NEWS_BY_CLUB,
    eventDateMs,
  });
  const homeEntity = entityName(hProf, fixture.home_team);
  const awayEntity = entityName(aProf, fixture.away_team);
  // Layer 4, inference half — absence-scoped RSS headlines attached to the bundle by
  // the generation fan-out (sent.absence_headlines). Inference NEVER overrides the
  // verified board; it caps at injuryInfer's max_pressure and rides flagged as such.
  const absenceHeadlines = (sentimentBundle && sentimentBundle.absence_headlines) || [];
  const inference = injuryInfer.inferAbsences(absenceHeadlines, fixture.home_team, fixture.away_team);
  const availMerged = availability.mergeInferred({ avail, inference, homeEntity, awayEntity });
  const homeAvail = availMerged.per_entity[homeEntity] || { pressure: 0, multiplier: 1, covered: false, unavailable: true };
  const awayAvail = availMerged.per_entity[awayEntity] || { pressure: 0, multiplier: 1, covered: false, unavailable: true };

  // Layer 5 — sentiment as a capped ±5% drift on the DIFFERENCE (focus side only
  // has scored headlines, so the other side is 0 — difference = ±aggregate).
  const agg = clampNum((sentimentBundle || {}).aggregate_sentiment, -1, 1, 0);
  let sHome = 0, sAway = 0;
  if (primarySide === "home") sHome = agg;
  else if (primarySide === "away") sAway = agg;

  const analysis = analyzeMatch({
    attackHome: hRatings ? hRatings.attack : 1,
    defenceHome: hRatings ? hRatings.defence : 1,
    attackAway: aRatings ? aRatings.attack : 1,
    defenceAway: aRatings ? aRatings.defence : 1,
    leagueAvgPerTeam: leagueAvg,
    ratings: eloRatings, // live Elo from the rolling replay when both sides have ≥ MIN_SAMPLE rolling games
    availability: { homePressure: homeAvail.pressure || 0, awayPressure: awayAvail.pressure || 0 },
    sentiment: { home: sHome, away: sAway },
  });

  const m = analysis.markets;
  return {
    unavailable: false,
    lambda_home: analysis.lambda_home,
    lambda_away: analysis.lambda_away,
    rho: analysis.rho,
    home_advantage_factor: HOME_GOAL_FACTOR,
    elo_used: analysis.elo_used,
    league_avg_per_team: leagueAvg,
    attack_home: hRatings ? hRatings.attack : 1,
    defence_home: hRatings ? hRatings.defence : 1,
    attack_away: aRatings ? aRatings.attack : 1,
    defence_away: aRatings ? aRatings.defence : 1,
    shrink_home: hRatings ? hRatings.shrink : null,
    shrink_away: aRatings ? aRatings.shrink : null,
    league_avg_source: leagueAvgSource,
    rolling: rollingTelemetry,
    data_source: dataSource,
    grid_mass: +(m.grid_mass).toFixed(6),
    markets: {
      "1x2:home": +m["1x2:home"].toFixed(4),
      "1x2:draw": +m["1x2:draw"].toFixed(4),
      "1x2:away": +m["1x2:away"].toFixed(4),
      "dc:1X": +m["dc:1X"].toFixed(4),
      "dc:X2": +m["dc:X2"].toFixed(4),
      "ou:2.5:over": +m["ou:2.5:over"].toFixed(4),
      "ou:2.5:under": +m["ou:2.5:under"].toFixed(4),
      "btts:yes": +m["btts:yes"].toFixed(4),
      "btts:no": +m["btts:no"].toFixed(4),
    },
    expected_goals_home: +m.expected_goals_home.toFixed(3),
    expected_goals_away: +m.expected_goals_away.toFixed(3),
    availability: {
      inert: availMerged.inert,
      coverage: availMerged.coverage,
      mean_pressure: availMerged.mean_pressure,
      home: { entity: homeEntity, ...homeAvail },
      away: { entity: awayEntity, ...awayAvail },
      inference: availMerged.inference,
    },
    sentiment: {
      home: sHome,
      away: sAway,
      drift_pct: +((sHome - sAway) * 0.05 * 100).toFixed(2),
      note: "Capped ±5% drift on the side difference — narrative nudges a price, never dominates one.",
    },
    // internal — stripped from the API payload before sending
    _grid: analysis.grid,
  };
}

function clampNum(v, lo, hi, fallback) {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(lo, Math.min(hi, n));
}

function evaluateFixturePrediction(fixture, sentimentBundle, ratingsOverlay = null) {
  const hTeam = fixture.home_team;
  const aTeam = fixture.away_team;
  const hProf = fixture.home_profile;
  const aProf = fixture.away_profile;
  const lgMacro = fixture.league_macro;
  const mOdds = fixture.market_odds || {};

  const triggered = [];
  if (hProf) {
    for (const c of hProf.categories) {
      triggered.push({ category_id: c, side: "home", team_name: hProf.canonical, flag: hProf.country_flag, profile: hProf });
    }
  }
  if (aProf) {
    for (const c of aProf.categories) {
      triggered.push({ category_id: c, side: "away", team_name: aProf.canonical, flag: aProf.country_flag, profile: aProf });
    }
  }
  if (lgMacro) {
    triggered.push({ category_id: lgMacro.category, side: "league", team_name: lgMacro.league_name, flag: lgMacro.country_flag, profile: lgMacro });
  }

  const PRIO = {
    WINNING_STREAK: 95,
    INDIVIDUAL_CORNERS_5PLUS: 92,
    GOALS_OVER_3: 90,
    BTTS_SPECIALISTS: 88,
    BIG_TEAMS_AVOID: 85,
    HIGH_CARDS_LEAGUE: 82,
    PLENTY_CORNERS_LEAGUE: 80,
  };
  triggered.sort(
    (a, b) =>
      (PRIO[b.category_id] || 50) - (PRIO[a.category_id] || 50) ||
      (b.profile.season_hit_rate || 0.72) - (a.profile.season_hit_rate || 0.72)
  );

  const primary = triggered[0];
  const catId = primary.category_id;
  const catMeta = STAT_CATEGORIES[catId];
  const prof = primary.profile;

  const distinctCats = [];
  for (const r of triggered) {
    const lbl = `${r.flag} ${r.team_name}: ${STAT_CATEGORIES[r.category_id].short_label}`;
    if (!distinctCats.includes(lbl)) distinctCats.push(lbl);
  }
  const hasConfluence = triggered.length >= 2;

  const hForm = parseFormScore(fixture.home_form);
  const aForm = parseFormScore(fixture.away_form);
  const hRecEff = parseRecordEff(fixture.home_record);
  const aRecEff = parseRecordEff(fixture.away_record);

  let devig = null;
  if (mOdds.home_curr > 1.01 && mOdds.draw_curr > 1.01 && mOdds.away_curr > 1.01) {
    const ih = 1 / mOdds.home_curr, id = 1 / mOdds.draw_curr, ia = 1 / mOdds.away_curr;
    const ov = ih + id + ia;
    devig = [ih / ov, id / ov, ia / ov];
  }

  let steamPct = 0;
  let steamNote = null;
  if (mOdds.home_open && mOdds.home_curr) {
    const diff = (mOdds.home_open - mOdds.home_curr) / mOdds.home_open;
    if (Math.abs(diff) >= 0.02) steamPct = +diff.toFixed(3);
  }

  const priorBase = Number(prof.season_hit_rate || catMeta.baseline_hit_rate);
  const priorCal = categoryPrior(priorBase, catId, MODEL_CALIBRATION);
  const priorProb = priorCal.value;
  const calNotes = [];
  if (priorCal.note) calNotes.push(priorCal.note);
  let simProb = 0.72;
  let pickSelection = "";
  let pickShort = "";
  let marketType = "GOALS";
  let fairMktProb = priorProb - 0.06;
  let anchorOdds = null;
  let trapWarning = null;
  let quantDetail = "";

  if (catId === "INDIVIDUAL_CORNERS_5PLUS") {
    const isHome = primary.side === "home";
    const focusTeam = isHome ? hTeam : aTeam;
    const lgBoost = ["sco.1", "eng.3", "ger.2", "bra.1"].includes(fixture.league_code) ? 1.05 : 1.0;
    const teamCal = teamMean(Number(prof.corners_for_avg), prof.canonical, MODEL_CALIBRATION);
    const mu = teamCal.value * (isHome ? 1.09 : 0.94) * lgBoost;
    if (teamCal.note) calNotes.push(teamCal.note);
    simProb = negbinProbAtLeast(5, mu, 0.18);
    pickSelection = `${focusTeam} Over 4.5 Team Corners (5+)`;
    pickShort = `${prof.canonical} 5+ Corners`;
    marketType = "CORNERS";
    fairMktProb = Math.min(0.82, simProb * 0.92);
    quantDetail = `NegBin(μ=${mu.toFixed(1)} expected ${prof.canonical} corners) → ${(simProb * 100).toFixed(1)}% sim hit rate`;
  } else if (catId === "GOALS_OVER_3") {
    const isHome = primary.side === "home";
    const ouLine = Number(mOdds.ou_line || 2.5);
    let lam = prof.xg_for + prof.xg_against;
    if (ouLine >= 3.5) lam = Math.max(lam, 3.55);
    else if (ouLine <= 2.25) lam = Math.min(lam, 2.75);
    if (isHome) lam *= 1.05;
    const oppProf = isHome ? aProf : hProf;
    if (oppProf && (oppProf.categories.includes("BTTS_SPECIALISTS") || oppProf.categories.includes("GOALS_OVER_3"))) {
      lam += 0.35;
    }
    simProb = poissonProbAtLeast(3, lam);
    pickSelection = "Over 2.5 Match Goals (3+ Goals · Alt: Over 3.0)";
    pickShort = "Over 2.5 Goals (3+)";
    marketType = "GOALS";
    if (ouLine === 2.5 && mOdds.over_curr) anchorOdds = mOdds.over_curr;
    fairMktProb = Math.min(0.8, simProb * 0.93);
    quantDetail = `Poisson(λ=${lam.toFixed(2)} total xG, Market O/U ${ouLine}) → ${(simProb * 100).toFixed(1)}% 3+ goals prob`;
  } else if (catId === "BTTS_SPECIALISTS") {
    const isHome = primary.side === "home";
    const lamF = prof.xg_for * (isHome ? 1.06 : 0.95);
    let lamO = prof.xg_against * (isHome ? 0.95 : 1.12);
    if (devig) {
      lamO *= 0.9 + 0.22 * (1 - Math.abs(devig[0] - devig[2]));
    }
    simProb = bttsPoissonProb(lamF, lamO);
    pickSelection = "Both Teams To Score — Yes (GG)";
    pickShort = "BTTS — Yes (GG)";
    marketType = "BTTS";
    fairMktProb = Math.min(0.76, (simProb * 0.5 + priorProb * 0.5) * 0.9);
    quantDetail = `Bivariate Goal Model(λ_focus=${lamF.toFixed(2)}, λ_opp=${lamO.toFixed(2)}) → ${(simProb * 100).toFixed(1)}% GG rate`;
  } else if (catId === "WINNING_STREAK") {
    const isHome = primary.side === "home";
    const focusTeam = isHome ? hTeam : aTeam;
    const fForm = isHome ? hForm : aForm;
    const oForm = isHome ? aForm : hForm;
    const mktWinP = devig ? (isHome ? devig[0] : devig[2]) : isHome ? 0.74 : 0.63;
    anchorOdds = isHome ? mOdds.home_curr : mOdds.away_curr;
    simProb = Math.max(0.45, Math.min(0.92, mktWinP + (isHome ? 0.04 : -0.02) + (fForm - oForm) * 0.045));
    if (isHome && steamPct > 0 && mOdds.home_open && mOdds.home_curr) {
      steamNote = `Market steamed ${focusTeam} from ${mOdds.home_open.toFixed(2)} → ${mOdds.home_curr.toFixed(2)}`;
    } else if (!isHome && mOdds.away_open && mOdds.away_curr) {
      const aDiff = (mOdds.away_open - mOdds.away_curr) / mOdds.away_open;
      if (Math.abs(aDiff) >= 0.02) {
        steamPct = +aDiff.toFixed(3);
        if (aDiff > 0) {
          steamNote = `Away money steamed ${focusTeam} from ${mOdds.away_open.toFixed(2)} → ${mOdds.away_curr.toFixed(2)}`;
        }
      }
    }
    pickSelection = `${focusTeam} To Win (1X2 Straight Win)`;
    pickShort = `${prof.canonical} Win (1X2)`;
    marketType = "STREAK_WIN";
    fairMktProb = mktWinP;
    quantDetail = `Streak Elo + De-vigged Market (${(mktWinP * 100).toFixed(1)}%) + Form Momentum (${fForm >= 0 ? "+" : ""}${fForm.toFixed(2)})`;
  } else if (catId === "BIG_TEAMS_AVOID") {
    const isBigHome = primary.side === "home";
    const oppTeam = isBigHome ? aTeam : hTeam;
    const bigWinP = devig ? (isBigHome ? devig[0] : devig[2]) : isBigHome ? 0.56 : 0.48;
    const oppDcP = 1 - bigWinP;
    const bigCurrOdds = isBigHome ? mOdds.home_curr : mOdds.away_curr;
    trapWarning = `DO NOT BACK ${prof.canonical} Straight Win${bigCurrOdds ? ` at ${bigCurrOdds.toFixed(2)}` : ""} — overvalued public chalk with high draw/upset risk.`;
    if (bigWinP <= 0.54) {
      const dc = isBigHome ? "X2" : "1X";
      pickSelection = `AVOID ${prof.canonical} Win → ${oppTeam} Double Chance (${dc})`;
      pickShort = `${oppTeam} (${dc}) · Fade ${prof.canonical}`;
      simProb = Math.max(0.58, Math.min(0.84, oppDcP + 0.06));
      fairMktProb = Math.max(0.48, oppDcP);
      quantDetail = `Trap Fade Model: ${prof.canonical} true win prob only ${((1 - simProb) * 100).toFixed(1)}% → ${oppTeam} ${dc} hits ${(simProb * 100).toFixed(1)}%`;
    } else {
      const ah = bigWinP >= 0.72 ? "+2.0" : "+1.5";
      pickSelection = `AVOID ${prof.canonical} 1X2 Chalk → ${oppTeam} ${ah} Handicap`;
      pickShort = `${oppTeam} ${ah} AH (Trap Fade)`;
      simProb = 0.75;
      fairMktProb = 0.67;
      quantDetail = `Chalk Trap Filter: ${prof.canonical} rarely covers multi-goal margin → ${oppTeam} ${ah} AH`;
    }
    marketType = "FADE";
  } else if (catId === "HIGH_CARDS_LEAGUE") {
    const mStr = `${hTeam} ${aTeam}`.toLowerCase();
    const dBoost = ["cali", "medellín", "medellin", "nacional", "river", "boca", "rosario", "racing"].some((k) => mStr.includes(k)) ? 0.45 : 0.1;
    const tBoost = devig ? Math.max(0, 0.3 * (1 - Math.abs(devig[0] - devig[2]))) : 0.2;
    const leagueCardsCal = leagueMean(Number(prof.avg_cards_per_game), fixture.league_code, "cards", MODEL_CALIBRATION);
    const mu = leagueCardsCal.value + dBoost + tBoost;
    if (leagueCardsCal.note) calNotes.push(leagueCardsCal.note);
    simProb = negbinProbAtLeast(5, mu, 0.14);
    pickSelection = "Over 4.5 Total Cards (Bookings)";
    pickShort = "Over 4.5 Cards";
    marketType = "CARDS";
    fairMktProb = Math.min(0.76, Math.max(0.6, (simProb * 0.45 + priorProb * 0.55) * 0.91));
    quantDetail = `Cards Intensity(μ=${mu.toFixed(2)} expected bookings in ${prof.league_name}) → ${(simProb * 100).toFixed(1)}% 5+ cards`;
  } else {
    const leagueCornersCal = leagueMean(Number(prof.avg_corners_per_game), fixture.league_code, "corners", MODEL_CALIBRATION);
    let mu = leagueCornersCal.value;
    if (leagueCornersCal.note) calNotes.push(leagueCornersCal.note);
    if (Number(mOdds.ou_line || 2.5) >= 3.0) mu += 0.45;
    simProb = negbinProbAtLeast(10, mu, 0.12);
    pickSelection = "Over 9.5 Total Match Corners";
    pickShort = "Over 9.5 Corners";
    marketType = "CORNERS";
    fairMktProb = Math.min(0.75, Math.max(0.58, (simProb * 0.45 + priorProb * 0.55) * 0.9));
    quantDetail = `League Corner NegBin(μ=${mu.toFixed(2)} avg corners in ${prof.league_name}) → ${(simProb * 100).toFixed(1)}% 10+ corners`;
  }

  const baseLogit = 0.52 * logit(priorProb) + 0.48 * logit(simProb);
  const confLogit = hasConfluence ? 0.22 : 0.0;

  let formLogit = 0;
  if (["WINNING_STREAK", "INDIVIDUAL_CORNERS_5PLUS", "GOALS_OVER_3"].includes(catId)) {
    const relF = primary.side === "home" ? hForm : aForm;
    formLogit = relF * 0.14;
    if (primary.side === "home" && hRecEff >= 0.78) formLogit += 0.1;
    if (primary.side === "away" && aRecEff >= 0.78) formLogit += 0.1;
  }

  let congestionNote = null;
  let congestionLogit = 0;
  const mDay = fixture.kickoff_utc.slice(0, 10);
  for (const [cTeam, cInfo] of Object.entries(EUROPEAN_CONGESTION_ALERTS)) {
    if (`${hTeam} ${aTeam}`.toLowerCase().includes(cTeam.toLowerCase())) {
      if (mDay >= cInfo.window_start && mDay <= cInfo.window_end) {
        congestionNote = cInfo.note;
        if (catId === "BIG_TEAMS_AVOID") congestionLogit += 0.14;
        else if (catId === "BTTS_SPECIALISTS") congestionLogit += 0.08;
        else if (catId === "WINNING_STREAK") congestionLogit -= 0.06;
      }
    }
  }

  const sentScore = (sentimentBundle || {}).aggregate_sentiment || 0;
  const sentLogit = sentScore * 0.34 + (steamPct ? steamPct * 0.85 : 0);

  const finalProb = +Math.max(
    56.0,
    Math.min(93.5, sigmoid(baseLogit + confLogit + formLogit + congestionLogit + sentLogit) * 100)
  ).toFixed(1);

  // §3–§6 — one-matrix analysis + coverage spread (shared with grading/backtest).
  const scoreGridFull = buildScoreGridSection(fixture, sentimentBundle, primary ? primary.side : null, ratingsOverlay);
  const scoreGrid = scoreGridFull.unavailable
    ? scoreGridFull
    : (() => {
        const { _grid, ...rest } = scoreGridFull;
        return rest;
      })();
  let coverage = null;
  let children = null;
  if (!scoreGridFull.unavailable && scoreGridFull._grid) {
    const coverageKey = coverageLib.pickToMarketKey({
      market_type: marketType,
      pick_selection: pickSelection,
      home_team: hTeam,
      away_team: aTeam,
      side: primary ? primary.side : null,
    });
    if (coverageKey) {
      coverage = coverageLib.coverageSpread(scoreGridFull._grid, coverageKey);
      // §6b — children: the subset markets that MUST settle with the pick.
      children = coverageLib.childrenSpread(scoreGridFull._grid, coverageKey);
    }
  }

  // §6c — MODEL ANALYSIS LANES: the model's own opinion off the same grid
  // (favourite = most likely; value = best EV vs externally observable prices).
  // Missing/unbuildable grid ⇒ explicit reason, never a fabricated pick.
  let modelPicksPayload;
  if (!scoreGridFull.unavailable && scoreGridFull._grid) {
    modelPicksPayload = modelPicks.selectModelPicks({
      grid: scoreGridFull._grid,
      marketOdds: mOdds,
      realOdds: fixture.real_odds || null,
      curatedKey: coverage && coverage.pick_key ? coverage.pick_key : null,
    });
  } else {
    modelPicksPayload = modelPicks.unavailable(scoreGridFull && scoreGridFull.reason);
  }

  const realQuote = pickRealQuote(fixture, marketType, primary.side);
  const oddsPack = synthesizeBookmakerOdds(fixture.event_id, marketType, fairMktProb, anchorOdds, steamPct, realQuote);
  const bestOdds = oddsPack.best_odds;
  const pWin = finalProb / 100;
  const evPct = +((pWin * bestOdds - 1) * 100).toFixed(1);
  const b = Math.max(0.05, bestOdds - 1);
  const fullKelly = Math.max(0, (b * pWin - (1 - pWin)) / b);
  // Quarter-Kelly, but NEVER recommend a stake when the model sees no edge (EV <= 0).
  const kellyPct = evPct > 0 ? +Math.min(5.0, Math.max(0.5, fullKelly * 25)).toFixed(2) : 0;

  const tier =
    finalProb >= 83 ? "ELITE LOCK" : finalProb >= 76.5 ? "HIGH CONVICTION" : finalProb >= 70 ? "SOLID EDGE" : "SPECULATIVE WATCH";
  const tierCode =
    finalProb >= 83 ? "LOCK" : finalProb >= 76.5 ? "STRONG" : finalProb >= 70 ? "SOLID" : "WATCH";

  let stakeAction = "READY TO STAKE";
  let stakeTone = "emerald";
  if (sentScore <= -0.18) {
    stakeAction = "WAIT FOR STARTING XI";
    stakeTone = "amber";
  } else if (catId === "BIG_TEAMS_AVOID") {
    stakeAction = "FADE STRAIGHT WIN";
    stakeTone = "rose";
  } else if (evPct <= 0) {
    stakeAction = "NO VALUE · SKIP";
    stakeTone = "slate";
  } else if (finalProb >= 78 && evPct >= 4) {
    stakeAction = "GREEN LIGHT · STAKE NOW";
    stakeTone = "emerald";
  } else if (steamPct >= 0.025) {
    stakeAction = "ODDS SHORTENING · LOCK EARLY";
    stakeTone = "sky";
  }

  return {
    event_id: fixture.event_id,
    kickoff_utc: fixture.kickoff_utc,
    score_grid: scoreGrid,
    coverage,
    children,
    model_picks: modelPicksPayload,
    league_code: fixture.league_code,
    league_name: fixture.league_name,
    venue: fixture.venue || "",
    status_state: fixture.status_state || "pre",
    status_desc: fixture.status_desc || "Scheduled",
    home_score: toNullableScore(fixture.home_score),
    away_score: toNullableScore(fixture.away_score),
    home_team: hTeam,
    away_team: aTeam,
    home_logo: fixture.home_logo || "",
    away_logo: fixture.away_logo || "",
    home_form: fixture.home_form || "",
    away_form: fixture.away_form || "",
    home_record: fixture.home_record || "",
    away_record: fixture.away_record || "",
    category_id: catId,
    category_label: catMeta.short_label,
    category_title: catMeta.title,
    badge_color: catMeta.badge_color,
    triggered_rules: distinctCats,
    has_confluence: hasConfluence,
    pick_selection: pickSelection,
    pick_short: pickShort,
    market_type: marketType,
    win_likelihood_pct: finalProb,
    tier,
    tier_code: tierCode,
    stake_action: stakeAction,
    stake_action_tone: stakeTone,
    trap_warning: trapWarning,
    odds: oddsPack,
    ev_edge_pct: evPct,
    kelly_stake_pct: kellyPct,
    breakdown: {
      empirical_prior_pct: +(priorProb * 100).toFixed(1),
      quant_sim_pct: +(simProb * 100).toFixed(1),
      confluence_bonus_pct: +(confLogit * 18).toFixed(1),
      form_momentum_adj_pct: +(formLogit * 18).toFixed(1),
      sentiment_steam_adj_pct: +((sentLogit + congestionLogit) * 18).toFixed(1),
      quant_formula_note: quantDetail,
      tactical_note: prof.tactical_note || "",
      congestion_note: congestionNote,
      steam_note: steamNote,
      calibration_note: calNotes.length ? calNotes.join("; ") : null,
    },
    sentiment: {
      score: sentScore,
      recent_hours_activity: (sentimentBundle || {}).recent_hours_activity || 0,
      headlines: (sentimentBundle || {}).headlines || [],
    },
  };
}

function readSnapshotStore() {
  try {
    if (fs.existsSync(SNAPSHOT_FILE)) {
      return JSON.parse(fs.readFileSync(SNAPSHOT_FILE, "utf8"));
    }
  } catch (_) {}
  return {};
}

const SNAPSHOT_MAX_AGE_MS = 14 * 24 * 60 * 60 * 1000;
const SNAPSHOT_MAX_ENTRIES = 60;

function writeSnapshotStore(store) {
  try {
    // Evict stale weeks so the per-instance /tmp store cannot grow unbounded.
    const now = Date.now();
    for (const [key, val] of Object.entries(store)) {
      if (!val || typeof val.ts !== "number" || now - val.ts > SNAPSHOT_MAX_AGE_MS) {
        delete store[key];
      }
    }
    const keys = Object.keys(store);
    if (keys.length > SNAPSHOT_MAX_ENTRIES) {
      keys
        .sort((a, b) => (store[a].ts || 0) - (store[b].ts || 0))
        .slice(0, keys.length - SNAPSHOT_MAX_ENTRIES)
        .forEach((k) => delete store[k]);
    }
    fs.writeFileSync(SNAPSHOT_FILE, JSON.stringify(store));
  } catch (_) {}
}

function buildOpeningBaseline(preds) {
  const base = preds.map((p) => {
    const copy = JSON.parse(JSON.stringify(p));
    const adj = p.breakdown.sentiment_steam_adj_pct || 0;
    copy.win_likelihood_pct = +Math.max(55, Math.min(92, p.win_likelihood_pct - adj)).toFixed(1);
    copy.odds.best_odds = p.odds.opening_best_odds || p.odds.best_odds;
    return copy;
  });
  base.sort((a, b) => b.win_likelihood_pct - a.win_likelihood_pct || b.ev_edge_pct - a.ev_edge_pct);
  base.forEach((it, idx) => (it.rank = idx + 1));
  return base;
}

function computeDeltas(basePreds, currentPreds) {
  const baseMap = new Map(basePreds.map((p) => [p.event_id, p]));
  const movers = [];
  let steamCount = 0;
  let newsCount = 0;

  for (const p of currentPreds) {
    const b = baseMap.get(p.event_id);
    const probDelta = b ? +(p.win_likelihood_pct - b.win_likelihood_pct).toFixed(1) : 0;
    const rankDelta = b ? b.rank - p.rank : 0;
    const openOdds = p.odds.opening_best_odds || p.odds.best_odds;
    const currOdds = p.odds.best_odds;
    const oddsDelta = +(currOdds - openOdds).toFixed(2);
    if (Math.abs(oddsDelta) >= 0.02) steamCount++;

    const headlines = (p.sentiment || {}).headlines || [];
    const topH = headlines[0] || null;
    if (topH && topH.age_hours <= 24) newsCount++;

    p.deltas = {
      prob_delta_since_drop: probDelta,
      rank_delta_since_drop: rankDelta,
      odds_delta: oddsDelta,
      opening_best_odds: openOdds,
    };

    const reasons = [];
    if (p.breakdown.steam_note) reasons.push(p.breakdown.steam_note);
    else if (oddsDelta <= -0.03)
      reasons.push(`${p.odds.best_bookmaker} shortened price ${openOdds.toFixed(2)} → ${currOdds.toFixed(2)} (sharp money inflow)`);
    if (topH) reasons.push(`[${topH.age_label} · ${topH.source}] ${topH.title}`);
    else if (p.breakdown.congestion_note) reasons.push(p.breakdown.congestion_note);

    if (Math.abs(probDelta) >= 0.4 || Math.abs(oddsDelta) >= 0.02 || topH) {
      movers.push({
        event_id: p.event_id,
        rank: p.rank,
        match: `${p.home_team} vs ${p.away_team}`,
        league_name: p.league_name,
        pick_short: p.pick_short,
        win_likelihood_pct: p.win_likelihood_pct,
        prob_delta: probDelta,
        odds_delta: oddsDelta,
        best_bookmaker: p.odds.best_bookmaker,
        best_odds: currOdds,
        opening_odds: openOdds,
        stake_action: p.stake_action,
        reasons: reasons.slice(0, 2),
      });
    }
  }

  movers.sort(
    (a, b) =>
      Math.abs(b.prob_delta) * 2 + Math.abs(b.odds_delta) * 12 - (Math.abs(a.prob_delta) * 2 + Math.abs(a.odds_delta) * 12)
  );

  return {
    total_shifts_detected: movers.length,
    steam_moves_count: steamCount,
    recent_news_alerts_count: newsCount,
    top_movers: movers.slice(0, 8),
  };
}

async function generateOrRefreshWeek(weekId, forceRefresh = false, customStart = null, customEnd = null) {
  let weekMeta =
    WEEKLY_DROPS.find((w) => w.week_id === weekId) || resolveCurrentDrop() || WEEKLY_DROPS[0];
  if (customStart && customEnd) {
    weekMeta = {
      week_id: `CUSTOM-${customStart}`,
      label: `Custom Matchweek · ${customStart} to ${customEnd}`,
      short_label: `${customStart} → ${customEnd}`,
      start_date: customStart,
      end_date: customEnd,
      status: "CUSTOM",
    };
  }

  const store = readSnapshotStore();
  const cached = store[weekMeta.week_id];
  if (cached && !forceRefresh && Date.now() - cached.ts < 600000) {
    const deltaReport = computeDeltas(cached.base, cached.live);
    const cachedOut = formatWeekOutput(weekMeta, cached.live, deltaReport, cached.iso, cached.count || 1, false);
    cachedOut.odds_feed = {
      enabled: Boolean(process.env.ODDS_API_KEY),
      cached_snapshot: true,
      note: "Within 10-minute snapshot cache — odds reflect the last live generation.",
    };
    return cachedOut;
  }

  const fixtures = await fetchLiveWeekFixtures(weekMeta.start_date, weekMeta.end_date);
  // Rolling-strength overlay — refreshed by the nightly/maintenance cron. Best-effort:
  // absent or stale ⇒ curated snapshot stands (reported in the drawer as such).
  const ratingsOverlay = await readRatingsOverlay().catch(() => null);

  // Optional live bookmaker prices (The Odds API). No-op unless ODDS_API_KEY is set;
  // never throws — any failure degrades to model-estimated prices.
  let oddsFeed = null;
  try {
    oddsFeed = await fetchRealOddsForFixtures(fixtures);
  } catch (err) {
    console.warn(`[oddsfeed] live odds fetch failed (non-fatal): ${err && err.message ? err.message : err}`);
    oddsFeed = { enabled: true, matched: 0, errors: [String(err && err.message ? err.message : err)] };
  }

  const evaluated = [];
  for (let i = 0; i < fixtures.length; i += 14) {
    const slice = fixtures.slice(i, i + 14);
    const chunkRes = await Promise.all(
      slice.map(async (fx) => {
        const hProf = fx.home_profile;
        const aProf = fx.away_profile;
        const lgMacro = fx.league_macro;
        let catId, focus, opp, query;
        if (hProf) {
          catId = hProf.categories[0];
          focus = hProf.canonical;
          opp = fx.away_team;
          query = `"${focus}" "${fx.away_team.split(" ")[0]}"`;
        } else if (aProf) {
          catId = aProf.categories[0];
          focus = aProf.canonical;
          opp = fx.home_team;
          query = `"${focus}" "${fx.home_team.split(" ")[0]}"`;
        } else {
          catId = lgMacro ? lgMacro.category : "HIGH_CARDS_LEAGUE";
          focus = fx.home_team;
          opp = fx.away_team;
          query = `"${fx.home_team}" "${fx.away_team}"`;
        }
        const [sent, absence] = await Promise.all([
          fetchTeamNewsRss(query, catId, focus, opp),
          fetchAbsenceNewsRss(fx.home_team, fx.away_team),
        ]);
        sent.absence_headlines = absence.headlines;
        return evaluateFixturePrediction(fx, sent, ratingsOverlay);
      })
    );
    evaluated.push(...chunkRes);
  }

  evaluated.sort(
    (a, b) =>
      b.win_likelihood_pct - a.win_likelihood_pct ||
      b.ev_edge_pct - a.ev_edge_pct ||
      a.kickoff_utc.localeCompare(b.kickoff_utc)
  );
  evaluated.forEach((p, idx) => (p.rank = idx + 1));

  const basePreds = cached && cached.base ? cached.base : buildOpeningBaseline(evaluated);
  const deltaReport = computeDeltas(basePreds, evaluated);
  const nowIso = new Date().toISOString();
  const nextCount = cached ? (cached.count || 1) + 1 : 1;

  store[weekMeta.week_id] = {
    ts: Date.now(),
    iso: nowIso,
    count: nextCount,
    base: basePreds,
    live: evaluated,
  };
  writeSnapshotStore(store);

  // Best-effort mirror of this drop to Supabase (never blocks or breaks generation).
  try {
    const snapshotType = cached && cached.base ? "LIVE" : "OPENING_DROP";
    await supabaseStore.mirrorPredictions(weekMeta.week_id, snapshotType, evaluated);
  } catch (err) {
    console.warn(`[supabase] mirrorPredictions failed (non-fatal): ${err && err.message ? err.message : err}`);
  }

  const out = formatWeekOutput(weekMeta, evaluated, deltaReport, nowIso, nextCount, true);
  out.odds_feed = oddsFeed;
  return out;
}

function formatWeekOutput(weekMeta, predictions, deltaReport, iso, refreshCount, wasRefreshed) {
  const total = predictions.length;
  const locks80 = predictions.filter((p) => p.win_likelihood_pct >= 80).length;
  const confCnt = predictions.filter((p) => p.has_confluence).length;
  const avgProb = total
    ? +(predictions.reduce((s, p) => s + p.win_likelihood_pct, 0) / total).toFixed(1)
    : 0;
  const posEv = predictions.filter((p) => p.ev_edge_pct > 0);
  const avgEv = posEv.length
    ? +(posEv.reduce((s, p) => s + p.ev_edge_pct, 0) / posEv.length).toFixed(1)
    : 0;

  const catCounts = {};
  for (const p of predictions) {
    catCounts[p.category_id] = (catCounts[p.category_id] || 0) + 1;
  }

  const currentDrop = resolveCurrentDrop();
  return {
    week: { ...weekMeta, status: dropStatusFor(weekMeta) },
    current_week_id: currentDrop ? currentDrop.week_id : null,
    last_updated_utc: iso,
    refresh_count: refreshCount,
    was_live_refreshed: wasRefreshed,
    data_as_of: KB_META.as_of,
    odds_disclaimer: KB_META.disclaimer,
    kpis: {
      total_ranked_picks: total,
      elite_locks_80plus: locks80,
      double_confluence_count: confCnt,
      avg_win_likelihood_pct: avgProb,
      avg_positive_ev_pct: avgEv,
    },
    category_counts: catCounts,
    recent_hours_intel: deltaReport,
    predictions,
  };
}

async function evaluateCustomMatch(payload) {
  const homeTeam = String(payload.home_team || "").trim();
  const awayTeam = String(payload.away_team || "").trim();
  const leagueCode = payload.league_code || "eng.1";
  const customOdds = payload.custom_odds;

  const hProf = matchTeamProfile(homeTeam);
  const aProf = matchTeamProfile(awayTeam);
  let lgMacro = LEAGUE_MACRO_PROFILES[leagueCode] || null;
  if (!hProf && !aProf && !lgMacro) {
    lgMacro = {
      league_code: leagueCode,
      league_name: "Custom Fixture Analysis",
      country_flag: "⚽",
      category: "PLENTY_CORNERS_LEAGUE",
      season_hit_rate: 0.7,
      avg_cards_per_game: 4.2,
      avg_corners_per_game: 10.0,
      tactical_note: "Custom fixture evaluated using baseline Poisson/Negative Binomial priors + live news sentiment.",
    };
  }

  const mOdds = { ou_line: 2.5 };
  if (customOdds && !isNaN(parseFloat(customOdds)) && parseFloat(customOdds) > 1.01) {
    mOdds.home_curr = parseFloat(customOdds);
    mOdds.over_curr = parseFloat(customOdds);
  }

  const fx = {
    event_id: `custom-${homeTeam.slice(0, 4).toLowerCase()}-${awayTeam.slice(0, 4).toLowerCase()}`,
    kickoff_utc: new Date().toISOString(),
    league_code: leagueCode,
    league_name: (lgMacro && lgMacro.league_name) || (hProf && hProf.league_name) || (aProf && aProf.league_name) || "League Fixture",
    home_team: homeTeam,
    away_team: awayTeam,
    home_form: "WWDWW",
    away_form: "WLDWL",
    home_profile: hProf,
    away_profile: aProf,
    league_macro: lgMacro,
    market_odds: mOdds,
  };

  const ratingsOverlay = await readRatingsOverlay().catch(() => null);
  const catId = hProf ? hProf.categories[0] : aProf ? aProf.categories[0] : lgMacro.category;
  const [sent, absence] = await Promise.all([
    fetchTeamNewsRss(`"${homeTeam}" "${awayTeam}"`, catId, homeTeam, awayTeam),
    fetchAbsenceNewsRss(homeTeam, awayTeam),
  ]);
  sent.absence_headlines = absence.headlines;
  const pred = evaluateFixturePrediction(fx, sent, ratingsOverlay);
  if (customOdds && !isNaN(parseFloat(customOdds)) && parseFloat(customOdds) > 1.01) {
    const cVal = +parseFloat(customOdds).toFixed(2);
    pred.odds.best_odds = cVal;
    pred.odds.best_bookmaker = "Your Bookie";
    pred.ev_edge_pct = +(((pred.win_likelihood_pct / 100) * cVal - 1) * 100).toFixed(1);
  }
  pred.rank = 1;
  return pred;
}

module.exports = {
  MODEL_CALIBRATION,
  KB_META,
  STAT_CATEGORIES,
  TEAM_PROFILES,
  LEAGUE_MACRO_PROFILES,
  WEEKLY_DROPS,
  ESPN_LEAGUE_CODES,
  SUPPLEMENTAL_FIXTURES,
  EUROPEAN_CONGESTION_ALERTS,
  RIVALRY_KEYWORDS,
  SENTIMENT_LEXICON,
  generateOrRefreshWeek,
  evaluateCustomMatch,
  resolveCurrentDrop,
  dropStatusFor,
  todayUtcDateString,
  // Pure functions exported for unit + cross-engine parity tests.
  _internals: {
    lgamma,
    negbinProbAtLeast,
    poissonProbAtLeast,
    bttsPoissonProb,
    logit,
    sigmoid,
    matchTeamProfile,
    americanToDecimal,
    extractEspnOdds,
    dateStringsInRange,
    scoreHeadline,
    detJitter,
    synthesizeBookmakerOdds,
    parseFormScore,
    parseRecordEff,
    evaluateFixturePrediction,
    buildOpeningBaseline,
    computeDeltas,
    resolveCurrentDrop,
    dropStatusFor,
    loadCalibration,
    categoryPrior,
    leagueMean,
    teamMean,
  },
};
