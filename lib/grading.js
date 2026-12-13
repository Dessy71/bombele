/**
 * Post-match grading core (Node mirror of local_python/engine/grader.py).
 *
 * Pulls finished fixtures + stat lines from ESPN and grades stored predictions
 * (HIT / MISS / VOID). Used by /api/grade on the Vercel deployment; the Python
 * server has its own implementation (kept 1:1 by design — both write the same
 * row shapes into SQLite / Supabase).
 *
 * Everything here is network-best-effort: unreachable ESPN ⇒ no finished
 * fixtures (reported, not thrown). Cards/corners markets grade VOID when the
 * stat line is unpublished.
 */

const { ESPN_LEAGUE_CODES, _internals } = require("./quantEngine");
const { settles } = require("./matchGrid");
const matchTeamProfile =
  (_internals && _internals.matchTeamProfile) ||
  function () {
    return null;
  };

const HEADERS = {
  "User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/126.0 Safari/537.36",
};
const SUMMARY_URL = "https://site.api.espn.com/apis/site/v2/sports/soccer/{league}/summary?event={num_id}";
const DAY_CAP = 10;

function dateStrings(startDate, endDate) {
  const out = [];
  const curr = new Date(`${startDate}T00:00:00Z`);
  const end = new Date(`${endDate}T00:00:00Z`);
  if (isNaN(curr) || isNaN(end)) return out;
  while (curr <= end && out.length < DAY_CAP) {
    out.push(curr.toISOString().slice(0, 10).replace(/-/g, ""));
    curr.setUTCDate(curr.getUTCDate() + 1);
  }
  return out;
}

async function pool(limit, items, worker) {
  const results = new Array(items.length);
  let idx = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (idx < items.length) {
      const i = idx++;
      results[i] = await worker(items[i], i);
    }
  });
  await Promise.all(runners);
  return results;
}

async function fetchFinishedMatches(startDate, endDate) {
  const days = dateStrings(startDate, endDate);
  const raw = new Map();
  const jobs = [];
  for (const lg of ESPN_LEAGUE_CODES) {
    for (const d of days) jobs.push([lg, d]);
  }
  await pool(28, jobs, async ([lg, day]) => {
    const url = `https://site.api.espn.com/apis/site/v2/sports/soccer/${lg}/scoreboard?dates=${day}`;
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 6500);
      let resp;
      try {
        resp = await fetch(url, { headers: HEADERS, signal: ctrl.signal });
      } finally {
        clearTimeout(timer);
      }
      if (!resp.ok) return;
      const data = await resp.json();
      const lgDisplay = (((data.leagues || [])[0] || {}).name) || lg;
      for (const ev of data.events || []) {
        const evId = String(ev.id || "");
        const comp = (ev.competitions || [])[0];
        if (!comp || !evId) continue;
        const state = ((ev.status || {}).type || {}).state || "pre";
        if (state !== "post") continue;
        const competitors = comp.competitors || [];
        if (competitors.length < 2) continue;
        const homeC = competitors.find((c) => c.homeAway === "home") || competitors[0];
        const awayC = competitors.find((c) => c.homeAway === "away") || competitors[1];
        const parseScore = (c) => {
          const n = Number(c && c.score);
          return Number.isFinite(n) ? Math.trunc(n) : null;
        };
        raw.set(`espn-${evId}`, {
          event_id: `espn-${evId}`,
          espn_num_id: evId,
          kickoff_utc: ev.date || `${day.slice(0, 4)}-${day.slice(4, 6)}-${day.slice(6, 8)}T00:00:00Z`,
          league_code: lg,
          league_name: lgDisplay,
          home_team: (homeC.team || {}).displayName || "",
          away_team: (awayC.team || {}).displayName || "",
          home_score: parseScore(homeC),
          away_score: parseScore(awayC),
          status_state: state,
          status_desc: ((ev.status || {}).type || {}).description || "Final",
          match_source: "espn",
        });
      }
    } catch {
      /* unreachable / malformed — skip */
    }
  });
  return Array.from(raw.values());
}

const STAT_KEY_MAP = {
  cornerkicks: "corners",
  corners: "corners",
  totalcorners: "corners",
  yellowcards: "yellow",
  redcards: "red",
  foulscommitted: "fouls",
  fouls: "fouls",
  possessionpct: "possession",
  shotsontarget: "shots_on_target",
  totalshots: "shots",
  shots: "shots",
};

function leadingNumber(value) {
  if (value === null || value === undefined) return null;
  const m = String(value).replace(/,/g, "").match(/-?\d+(?:\.\d+)?/);
  return m ? Number(m[0]) : null;
}

function parseSummaryStats(payload) {
  const stats = { home: {}, away: {} };
  let teams = (payload && payload.boxscore && payload.boxscore.teams) || [];
  if (!Array.isArray(teams)) teams = Object.values(teams || {});
  teams = teams.filter((t) => t && typeof t === "object");
  let unidentified = 0;
  for (const side of teams) {
    let sideKey = String(side.homeAway || "").toLowerCase();
    if (sideKey !== "home" && sideKey !== "away") {
      sideKey = unidentified === 0 ? "home" : "away";
      unidentified += 1;
    }
    const sideStats = stats[sideKey];
    for (const item of side.statistics || []) {
      const norm = String(item.name || "").toLowerCase().replace(/[^a-z0-9]/g, "");
      const key = STAT_KEY_MAP[norm];
      if (!key) continue;
      const val = leadingNumber(item.displayValue != null ? item.displayValue : item.value);
      if (val !== null) sideStats[key] = val;
    }
  }
  return stats;
}

async function fetchMatchStats(match) {
  const numId = match && match.espn_num_id;
  const lg = match && match.league_code;
  if (!numId || !lg) return {};
  const url = SUMMARY_URL.replace("{league}", lg).replace("{num_id}", numId);
  let payload;
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 6500);
    let resp;
    try {
      resp = await fetch(url, { headers: HEADERS, signal: ctrl.signal });
    } finally {
      clearTimeout(timer);
    }
    if (!resp.ok) return {};
    payload = await resp.json();
  } catch {
    return {};
  }
  const sides = parseSummaryStats(payload);
  const h = sides.home || {};
  const a = sides.away || {};
  const hy = h.yellow || 0;
  const ay = a.yellow || 0;
  const hr = h.red || 0;
  const ar = a.red || 0;
  const hasCards = hy > 0 || ay > 0 || hr > 0;
  const hc = h.corners;
  const ac = a.corners;
  return {
    home_corners: hc ?? null,
    away_corners: ac ?? null,
    total_corners: hc != null || ac != null ? (hc || 0) + (ac || 0) : null,
    total_yellows: hy + ay > 0 ? hy + ay : null,
    total_reds: hr + ar > 0 ? hr + ar : null,
    total_cards: hasCards ? hy + ay + hr + ar : null,
  };
}

function teamTokens(name) {
  return String(name || "").toLowerCase().split(/[^a-z0-9]+/).filter((t) => t.length >= 4);
}

function tokenOverlap(a, b) {
  const ta = new Set(teamTokens(a));
  return teamTokens(b).filter((t) => ta.has(t)).length;
}

function focusSide(pred, match) {
  const pick = String(pred.pick_selection || "").toLowerCase();
  const short = String(pred.pick_short || "").toLowerCase();
  const haystack = `${pick} ${short}`;
  const hTokens = teamTokens(match.home_team);
  const aTokens = teamTokens(match.away_team);
  const hHits = hTokens.filter((t) => haystack.includes(t)).length;
  const aHits = aTokens.filter((t) => haystack.includes(t)).length;
  const hProf = matchTeamProfile(match.home_team || "");
  const aProf = matchTeamProfile(match.away_team || "");
  if (hProf && hProf.canonical && haystack.includes(hProf.canonical.toLowerCase())) return "home";
  if (aProf && aProf.canonical && haystack.includes(aProf.canonical.toLowerCase())) return "away";
  if (hHits > aHits) return "home";
  if (aHits > hHits) return "away";
  return null;
}

function gradePrediction(pred, match) {
  const homeScore = match.home_score;
  const awayScore = match.away_score;
  if (homeScore === null || homeScore === undefined || awayScore === null || awayScore === undefined) {
    return { hit: null, void_reason: "no_score_final", total_goals: null };
  }
  const totalGoals = homeScore + awayScore;
  const market = pred.market_type;
  const cat = pred.category_id;
  const stats = match.stats || {};
  const focus = focusSide(pred, match);
  const focusCorners = focus === "home" ? stats.home_corners ?? null : focus === "away" ? stats.away_corners ?? null : null;

  let hit = null;
  let voidReason = null;

  // Scoreline markets are graded through the SAME settles() that priced them
  // (lib/matchGrid.js). Cards/corners remain stat-settled (not scoreline markets).
  if (market === "GOALS") {
    hit = settles("ou:2.5:over", homeScore, awayScore) ? 1 : 0;
  } else if (market === "BTTS") {
    hit = settles("btts:yes", homeScore, awayScore) ? 1 : 0;
  } else if (market === "STREAK_WIN") {
    if (!focus) {
      voidReason = "focus_side_unresolved";
    } else {
      hit = settles(focus === "home" ? "1x2:home" : "1x2:away", homeScore, awayScore) ? 1 : 0;
    }
  } else if (market === "FADE") {
    const pick = String(pred.pick_selection || "").toLowerCase();
    const hProf = matchTeamProfile(match.home_team || "");
    const aProf = matchTeamProfile(match.away_team || "");
    let bigSide = null;
    if (hProf && (hProf.categories || []).includes("BIG_TEAMS_AVOID")) bigSide = "home";
    if (aProf && (aProf.categories || []).includes("BIG_TEAMS_AVOID")) {
      if (bigSide === null) bigSide = "away";
      else if (pick.includes(aProf.canonical.toLowerCase()) && !pick.includes(hProf.canonical.toLowerCase())) bigSide = "away";
    }
    if (bigSide === null) {
      voidReason = "big_team_side_unresolved";
    } else {
      const bigWon = bigSide === "home" ? homeScore > awayScore : awayScore > homeScore;
      const oppSide = bigSide === "home" ? "away" : "home";
      if (pick.includes("double chance")) {
        hit = settles(oppSide === "away" ? "dc:X2" : "dc:1X", homeScore, awayScore) ? 1 : 0;
      } else if (pick.includes("handicap")) {
        let lineM = pick.match(/([+-]?\d+(?:\.\d+)?)\s*handicap/) || pick.match(/handicap\s*([+-]?\d+(?:\.\d+)?)/);
        if (!lineM) lineM = pick.match(/([+-]\d+(?:\.\d+)?)/);
        if (!lineM) {
          voidReason = "handicap_line_unparseable";
        } else {
          const line = Math.abs(Number(lineM[1]));
          if (!Number.isFinite(line)) {
            voidReason = "handicap_line_unparseable";
          } else {
            // settles() handles arbitrary lines (ah:side:+X.Y), strict > semantics
            hit = settles(`ah:${oppSide}:+${line}`, homeScore, awayScore) ? 1 : 0;
          }
        }
      } else {
        hit = bigWon ? 0 : 1;
      }
    }
  } else if (market === "CARDS") {
    if (stats.total_cards === null || stats.total_cards === undefined) {
      voidReason = "stats_unavailable";
    } else {
      hit = stats.total_cards >= 5 ? 1 : 0;
    }
  } else if (market === "CORNERS") {
    if (cat === "INDIVIDUAL_CORNERS_5PLUS") {
      if (!focus) voidReason = "focus_side_unresolved";
      else if (focusCorners === null || focusCorners === undefined) voidReason = "stats_unavailable";
      else hit = focusCorners >= 5 ? 1 : 0;
    } else {
      if (stats.total_corners === null || stats.total_corners === undefined) voidReason = "stats_unavailable";
      else hit = stats.total_corners >= 10 ? 1 : 0;
    }
  } else {
    voidReason = `unsupported_market:${market}`;
  }

  return {
    hit,
    void_reason: voidReason,
    focus_side: focus,
    focus_team_corners: focusCorners,
    total_goals: totalGoals,
    home_score: homeScore,
    away_score: awayScore,
    total_corners: stats.total_corners ?? null,
    total_cards: stats.total_cards ?? null,
  };
}

function fuzzyMatch(pred, finished) {
  const kick = String(pred.kickoff_utc || "").slice(0, 10);
  let best = null;
  let bestScore = 0;
  for (const m of finished) {
    const mDate = String(m.kickoff_utc || "").slice(0, 10);
    if (kick && mDate && kick !== mDate) continue;
    const score = tokenOverlap(pred.home_team, m.home_team) + tokenOverlap(pred.away_team, m.away_team);
    if (score > bestScore) {
      best = m;
      bestScore = score;
    }
  }
  return bestScore >= 2 ? best : null;
}

function pickKeyOf(pred) {
  return `${pred.category_id}|${pred.market_type}|${pred.pick_selection}`;
}

module.exports = {
  fetchFinishedMatches,
  fetchMatchStats,
  parseSummaryStats,
  gradePrediction,
  focusSide,
  fuzzyMatch,
  tokenOverlap,
  dateStrings,
  pool,
  pickKeyOf,
};
