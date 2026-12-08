/**
 * Optional live bookmaker odds adapter — The Odds API (https://the-odds-api.com).
 *
 * DISABLED by default: nothing is fetched unless `ODDS_API_KEY` is set in the
 * environment. When enabled it replaces the model-estimated bookmaker prices for
 * the two markets the feed actually serves (h2h moneyline and totals over/under)
 * with real quotes from a fixed set of EU/UK bookmakers, and leaves every other
 * market (BTTS, corners, cards, double-chance fades) on the clearly-labeled
 * model-estimate path.
 *
 * Free-tier friendly design (~500 requests/month):
 *   - `/v4/sports` is free (does not count against quota) and is used to skip
 *     leagues that are not in season or have no matching Odds API sport key.
 *   - Odds calls pass a fixed `bookmakers` list of 10 books, which counts as
 *     ONE region per market, and request only `markets=h2h,totals`
 *     → ~2 requests per in-season league per refresh.
 *   - A module-level TTL cache (default 6h, override with `ODDS_CACHE_TTL_MS`)
 *     means warm serverless instances reuse one payload across page loads.
 *   - Response quota headers (`x-requests-remaining` / `x-requests-used`) are
 *     captured and surfaced as `odds_feed.quota` in the API payload.
 *
 * NO network access happens at import time. All fetch logic is inside
 * `fetchRealOddsForFixtures`, and every pure transform is exported under
 * `_internals` for the offline test suite (no live calls in tests).
 */

const ODDS_API_BASE = "https://api.the-odds-api.com";
const FETCH_TIMEOUT_MS = 6000;
const DEFAULT_CACHE_TTL_MS = 6 * 60 * 60 * 1000; // 6h
const FAILED_CACHE_TTL_MS = 5 * 60 * 1000; // back off 5 min after a hard failure

// ESPN league code (as used by the scoreboard crawler) → The Odds API sport key.
// Keys are verified at runtime against the free /v4/sports endpoint; unknown or
// out-of-season keys are skipped rather than burning quota. `eng.5` has no
// reliable Odds API equivalent and is intentionally unmapped.
const SPORT_KEY_MAP = {
  "eng.1": "soccer_epl",
  "esp.1": "soccer_spain_laliga",
  "ita.1": "soccer_italy_serie_a",
  "ger.1": "soccer_germany_bundesliga",
  "ger.2": "soccer_germany_bundesliga2",
  "ned.1": "soccer_netherlands_eredivisie",
  "por.1": "soccer_portugal_primeira_liga",
  "bel.1": "soccer_belgium_first_div",
  "sco.1": "soccer_scotland_premiership",
  "eng.3": "soccer_england_league1",
  "eng.4": "soccer_england_league2",
  "eng.fa": "soccer_fa_cup",
  "esp.2": "soccer_spain_segunda_division",
  "col.1": "soccer_colombia_primera_a",
  "arg.1": "soccer_argentina_primera_division",
  "uru.1": "soccer_uruguay_primera_division",
  "ven.1": "soccer_venezuela_primera_division",
  "bra.1": "soccer_brazil_campeonato",
  "mex.1": "soccer_mexico_ligamx",
};

// Exactly 10 bookmakers → counts as a single region per market. Mix of the
// strongest EU and UK soccer books available on the free tier.
const FEED_BOOKMAKER_KEYS = [
  "pinnacle",
  "onexbet",
  "betway",
  "williamhill",
  "betvictor",
  "betsson",
  "marathonbet",
  "skybet",
  "ladbrokes_uk",
  "paddypower",
];

const BOOK_KEY_TO_NAME = {
  pinnacle: "Pinnacle",
  onexbet: "1xBet",
  betway: "Betway",
  williamhill: "William Hill",
  betvictor: "Bet Victor",
  betsson: "Betsson",
  marathonbet: "Marathonbet",
  skybet: "Sky Bet",
  ladbrokes_uk: "Ladbrokes",
  paddypower: "Paddy Power",
};

// Display / iteration order for the 4-cell grid (best known + sharp books first).
const BOOK_DISPLAY_PREFERENCE = [
  "Pinnacle",
  "1xBet",
  "Betway",
  "William Hill",
  "Bet Victor",
  "Betsson",
  "Marathonbet",
  "Sky Bet",
  "Ladbrokes",
  "Paddy Power",
];

let oddsCache = {
  at: 0,
  byLeague: null,
  quota: null,
  fetchedAt: null,
  error: null,
};

function cacheTtlMs() {
  const fromEnv = Number(process.env.ODDS_CACHE_TTL_MS);
  return Number.isFinite(fromEnv) && fromEnv > 0 ? fromEnv : DEFAULT_CACHE_TTL_MS;
}

function bookSortIndex(name) {
  const i = BOOK_DISPLAY_PREFERENCE.indexOf(name);
  return i === -1 ? BOOK_DISPLAY_PREFERENCE.length : i;
}

function normalizeTeamName(name) {
  return String(name || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    // strip common club affixes consistently on both sides of the comparison
    .replace(
      /\b(fc|cf|afc|sc|ac|as|sv|fk|sk|bk|aa|ss|ud|cd|ca|sd|calcio|cp|if|ik|gk|club|de|\d{3,4})\b/g,
      " "
    )
    .replace(/[^a-z0-9 ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function teamMatchScore(a, b) {
  if (!a || !b) return 0;
  if (a === b) return 1;
  if (a.length >= 5 && b.includes(a)) return 0.9;
  if (b.length >= 5 && a.includes(b)) return 0.9;
  const ta = a.split(" ").filter(Boolean);
  const tb = new Set(b.split(" ").filter(Boolean));
  if (!ta.length || !tb.size) return 0;
  let inter = 0;
  for (const t of ta) if (tb.has(t)) inter += 1;
  const union = new Set([...ta, ...tb]).size;
  return union ? inter / union : 0;
}

function matchEventToFixture(fixture, events) {
  const h = normalizeTeamName(fixture && fixture.home_team);
  const a = normalizeTeamName(fixture && fixture.away_team);
  if (!h || !a) return null;
  const kick = Date.parse((fixture && fixture.kickoff_utc) || "") || 0;
  let best = null;
  for (const ev of events || []) {
    const hs = teamMatchScore(h, normalizeTeamName(ev && ev.home_team));
    const as = teamMatchScore(a, normalizeTeamName(ev && ev.away_team));
    const minTeam = Math.min(hs, as);
    if (minTeam < 0.6) continue;
    const evKick = Date.parse((ev && ev.commence_time) || "") || 0;
    const dtHours = kick && evKick ? Math.abs(kick - evKick) / 3600000 : 999;
    const timeScore = dtHours <= 6 ? 1 : dtHours <= 24 ? 0.8 : dtHours <= 96 ? 0.5 : 0.2;
    const total = minTeam * (0.6 + 0.4 * timeScore);
    if (!best || total > best.total) best = { event: ev, total, dtHours, minTeamScore: minTeam };
  }
  // Team identity must be solid; kickoff time only breaks ties.
  return best && best.minTeamScore >= 0.75 ? best : null;
}

function decimalPrice(value) {
  const n = Number(value);
  return Number.isFinite(n) && n > 1.01 && n <= 60 ? +n.toFixed(2) : null;
}

/**
 * Pull the usable prices out of one Odds API event object.
 * Returns per-book decimal prices (h2h home/draw/away; totals at each book's
 * own line; a 2.5-only totals view). Book insertion order follows
 * BOOK_DISPLAY_PREFERENCE so downstream UI can slice the first 4 cells.
 */
function buildRealOddsFromEvent(event, fetchedAt) {
  const h2hBooks = {};
  const totalsBooks = {};
  for (const bk of (event && event.bookmakers) || []) {
    const name = BOOK_KEY_TO_NAME[bk.key] || bk.title || bk.key || "Unknown";
    const markets = bk.markets || [];
    const h2h = markets.find((m) => m.key === "h2h");
    if (h2h) {
      const byName = {};
      for (const out of h2h.outcomes || []) byName[String(out.name)] = decimalPrice(out.price);
      const home = byName[event.home_team] != null ? byName[event.home_team] : null;
      const away = byName[event.away_team] != null ? byName[event.away_team] : null;
      const draw = byName.Draw != null ? byName.Draw : decimalPrice(byName["draw"]);
      if (home && away) h2hBooks[name] = { home, draw: draw || null, away };
    }
    const tot = markets.find((m) => m.key === "totals");
    if (tot) {
      const outs = tot.outcomes || [];
      const over = outs.find((o) => String(o.name).toLowerCase() === "over");
      const under = outs.find((o) => String(o.name).toLowerCase() === "under");
      const overP = over && decimalPrice(over.price);
      const underP = under && decimalPrice(under.price);
      const point = over && over.point != null ? Number(over.point) : null;
      if (overP && Number.isFinite(point)) {
        totalsBooks[name] = { point, over: overP, under: underP || null };
      }
    }
  }
  const order = (obj) => {
    const sorted = {};
    for (const name of Object.keys(obj).sort((x, y) => bookSortIndex(x) - bookSortIndex(y))) {
      sorted[name] = obj[name];
    }
    return sorted;
  };
  const totalsAt25 = {};
  for (const [name, q] of Object.entries(totalsBooks)) {
    if (Number(q.point) === 2.5) totalsAt25[name] = q;
  }
  return {
    source: "the_odds_api",
    fetched_at: fetchedAt || null,
    odds_api_event_id: event.id || null,
    odds_api_home_team: event.home_team || null,
    odds_api_away_team: event.away_team || null,
    commence_time: event.commence_time || null,
    h2h: order(h2hBooks),
    totals_2_5: order(totalsAt25),
    totals_any_line: order(totalsBooks),
  };
}

/**
 * Select the real per-book prices for a prediction market, if any exist.
 * side: "home" | "away" (only used for h2h-style STREAK_WIN picks).
 * Returns { books: {<display name>: <decimal price>}, market, fetched_at } or null.
 */
function pickRealQuote(fixture, marketType, side) {
  const ro = fixture && fixture.real_odds;
  if (!ro) return null;
  if (marketType === "STREAK_WIN") {
    const books = {};
    for (const [name, q] of Object.entries(ro.h2h || {})) {
      const price = side === "away" ? q.away : q.home;
      if (decimalPrice(price)) books[name] = decimalPrice(price);
    }
    if (Object.keys(books).length) {
      return { books, market: "h2h", fetched_at: ro.fetched_at || null };
    }
    return null;
  }
  if (marketType === "GOALS") {
    const books = {};
    for (const [name, q] of Object.entries(ro.totals_2_5 || {})) {
      if (decimalPrice(q.over)) books[name] = decimalPrice(q.over);
    }
    if (Object.keys(books).length) {
      return { books, market: "totals_over_2_5", fetched_at: ro.fetched_at || null };
    }
    return null;
  }
  return null;
}

async function fetchJsonWithHeaders(url, timeoutMs) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const resp = await fetch(url, {
      signal: ctrl.signal,
      headers: { "User-Agent": "StatEdgeQuant/1.0 (+https://bombele-ten.vercel.app)", Accept: "application/json" },
    });
    let body = null;
    try {
      body = await resp.json();
    } catch (_) {
      body = null;
    }
    return {
      ok: resp.ok,
      status: resp.status,
      body,
      quota: {
        remaining: headerInt(resp.headers, "x-requests-remaining"),
        used: headerInt(resp.headers, "x-requests-used"),
        last: headerInt(resp.headers, "x-requests-last"),
      },
    };
  } finally {
    clearTimeout(timer);
  }
}

function headerInt(headers, name) {
  try {
    const v = headers && typeof headers.get === "function" ? headers.get(name) : null;
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  } catch (_) {
    return null;
  }
}

/**
 * Attach live quotes to fixtures (mutated in place) when ODDS_API_KEY is set.
 * Always resolves to a status object suitable for the API payload. Never throws:
 * any feed failure falls back to model-estimated prices with an explicit note.
 */
async function fetchRealOddsForFixtures(fixtures) {
  const apiKey = process.env.ODDS_API_KEY;
  const list = Array.isArray(fixtures) ? fixtures : [];
  if (!apiKey) {
    return {
      enabled: false,
      matched: 0,
      note: "ODDS_API_KEY not configured — bookmaker prices are model-derived estimates. See README to enable live quotes.",
    };
  }

  const ttl = cacheTtlMs();
  const now = Date.now();
  if (oddsCache.byLeague && now - oddsCache.at < (oddsCache.error ? FAILED_CACHE_TTL_MS : ttl)) {
    return applyCachedOdds(list, oddsCache.byLeague, oddsCache.quota, oddsCache.fetchedAt, {
      cache_hit: true,
      last_error: oddsCache.error || null,
    });
  }

  const quota = { remaining: null, used: null, last: null };
  const status = {
    enabled: true,
    matched: 0,
    quota,
    fetched_at: null,
    leagues_requested: [],
    leagues_skipped: [],
    errors: [],
  };

  // 1) Free call — which sports/leagues are in season and have an Odds API key?
  let activeKeys = null;
  try {
    const sports = await fetchJsonWithHeaders(`${ODDS_API_BASE}/v4/sports?all=true&apiKey=${encodeURIComponent(apiKey)}`, FETCH_TIMEOUT_MS);
    if (sports.ok && Array.isArray(sports.body)) {
      activeKeys = new Set(sports.body.filter((s) => s && s.key && s.active).map((s) => s.key));
    } else if (sports.status === 401) {
      status.errors.push("sports list rejected the API key (401) — falling back to estimates");
    }
  } catch (err) {
    status.errors.push(`sports list fetch failed: ${err && err.message ? err.message : String(err)}`);
  }

  // 2) Odds per in-season league present in this fixture set.
  const leagueCodes = [...new Set(list.map((f) => f && f.league_code).filter(Boolean))];
  const byLeague = {};
  for (const code of leagueCodes) {
    const sportKey = SPORT_KEY_MAP[code];
    if (!sportKey) {
      status.leagues_skipped.push({ league_code: code, reason: "no odds api sport key" });
      continue;
    }
    if (activeKeys && !activeKeys.has(sportKey)) {
      status.leagues_skipped.push({ league_code: code, reason: "not in season on The Odds API" });
      continue;
    }
    try {
      const url = `${ODDS_API_BASE}/v4/sports/${encodeURIComponent(sportKey)}/odds?apiKey=${encodeURIComponent(
        apiKey
      )}&bookmakers=${FEED_BOOKMAKER_KEYS.join(",")}&markets=h2h,totals&oddsFormat=decimal`;
      const resp = await fetchJsonWithHeaders(url, FETCH_TIMEOUT_MS);
      if (resp.quota.remaining != null) quota.remaining = resp.quota.remaining;
      if (resp.quota.used != null) quota.used = resp.quota.used;
      if (resp.quota.last != null) quota.last = resp.quota.last;
      if (resp.status === 401) {
        status.errors.push("odds request rejected the API key (401) — aborting further league fetches");
        break;
      }
      if (resp.status === 429 || (resp.quota.remaining != null && resp.quota.remaining <= 0)) {
        status.errors.push("odds quota exhausted (429 / remaining=0) — aborting further league fetches");
        break;
      }
      if (!resp.ok || !Array.isArray(resp.body)) {
        status.errors.push(`odds fetch for ${code} failed (HTTP ${resp.status})`);
        continue;
      }
      byLeague[code] = resp.body;
      status.leagues_requested.push(code);
    } catch (err) {
      status.errors.push(`odds fetch for ${code} failed: ${err && err.message ? err.message : String(err)}`);
    }
  }

  const fetchedAt = new Date().toISOString();
  oddsCache = {
    at: now,
    byLeague,
    quota,
    fetchedAt,
    error: status.errors.length && !status.leagues_requested.length ? status.errors[0] : null,
  };
  return applyCachedOdds(list, byLeague, quota, fetchedAt, status);
}

function applyCachedOdds(list, byLeague, quota, fetchedAt, status) {
  let matched = 0;
  for (const fx of list) {
    const events = fx && fx.league_code ? byLeague[fx.league_code] : null;
    if (!events || !events.length) continue;
    const m = matchEventToFixture(fx, events);
    if (m) {
      fx.real_odds = buildRealOddsFromEvent(m.event, fetchedAt);
      matched += 1;
    }
  }
  return {
    enabled: true,
    matched,
    quota: quota || { remaining: null, used: null, last: null },
    fetched_at: fetchedAt || null,
    leagues_requested: (status && status.leagues_requested) || Object.keys(byLeague || {}),
    leagues_skipped: (status && status.leagues_skipped) || [],
    errors: (status && status.errors) || [],
    cache_hit: Boolean(status && status.cache_hit),
    last_error: (status && status.last_error) || null,
    note:
      matched > 0
        ? `Live quotes matched for ${matched}/${list.length} fixtures (eu/uk books via The Odds API).`
        : "Odds feed configured but no fixture could be matched to a listed event — prices fall back to model estimates.",
  };
}

module.exports = {
  fetchRealOddsForFixtures,
  pickRealQuote,
  BOOK_DISPLAY_PREFERENCE,
  _internals: {
    SPORT_KEY_MAP,
    FEED_BOOKMAKER_KEYS,
    BOOK_KEY_TO_NAME,
    BOOK_DISPLAY_PREFERENCE,
    normalizeTeamName,
    teamMatchScore,
    matchEventToFixture,
    buildRealOddsFromEvent,
    pickRealQuote,
    decimalPrice,
  },
};
