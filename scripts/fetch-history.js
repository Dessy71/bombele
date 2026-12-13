/**
 * Build data/results_history.json from ESPN's public scoreboard API.
 * Run WHERE ESPN IS REACHABLE (e.g. your machine or Vercel) — the sandboxed
 * build environment cannot reach it. One request per league per day; ~20 leagues
 * × N days — mind the politeness budget.
 *
 *   node scripts/fetch-history.js --from 2025-08-01 --to 2026-05-24 [--leagues eng.1,ger.1]
 *
 * Output rows: { event_id, kickoff_utc, league_code, league_name, home_team,
 *                away_team, home_score, away_score } — finished matches only.
 */
const fs = require("fs");
const path = require("path");
const { ESPN_LEAGUE_CODES } = require("../lib/quantEngine");

const args = process.argv.slice(2);
const arg = (k, dflt) => {
  const i = args.indexOf(`--${k}`);
  return i >= 0 ? args[i + 1] : dflt;
};
const FROM = arg("from", null);
const TO = arg("to", null);
const LEAGUES = (arg("leagues", null) || ESPN_LEAGUE_CODES.join(",")).split(",");
if (!FROM || !TO) {
  console.error("Usage: node scripts/fetch-history.js --from YYYY-MM-DD --to YYYY-MM-DD [--leagues eng.1,ger.1]");
  process.exit(2);
}
const DAY_MS = 86400000;
const days = [];
for (let d = Date.parse(`${FROM}T00:00:00Z`), end = Date.parse(`${TO}T00:00:00Z`); d <= end; d += DAY_MS) {
  days.push(new Date(d).toISOString().slice(0, 10).replace(/-/g, ""));
}
(async () => {
  const rows = [];
  let done = 0, failed = 0;
  const jobs = [];
  for (const lg of LEAGUES) for (const day of days) jobs.push([lg, day]);
  console.error(`fetch-history: ${jobs.length} requests (${LEAGUES.length} leagues × ${days.length} days)…`);
  for (let i = 0; i < jobs.length; i += 10) {
    await Promise.all(jobs.slice(i, i + 10).map(async ([lg, day]) => {
      try {
        const resp = await fetch(`https://site.api.espn.com/apis/site/v2/sports/soccer/${lg}/scoreboard?dates=${day}`, {
          headers: { "User-Agent": "Mozilla/5.0 Chrome/126.0" },
        });
        if (!resp.ok) { failed += 1; return; }
        const data = await resp.json();
        const lgName = (((data.leagues || [])[0] || {}).name) || lg;
        for (const ev of data.events || []) {
          const comp = (ev.competitions || [])[0];
          const st = ((ev.status || {}).type || {}).state;
          if (st !== "post" || !comp) continue;
          const cs = comp.competitors || [];
          const home = cs.find((c) => c.homeAway === "home") || cs[0];
          const away = cs.find((c) => c.homeAway === "away") || cs[1];
          const hs = Number(home && home.score), as = Number(away && away.score);
          if (!Number.isFinite(hs) || !Number.isFinite(as)) continue;
          rows.push({
            event_id: `espn-${ev.id}`,
            kickoff_utc: ev.date,
            league_code: lg,
            league_name: lgName,
            home_team: (home.team || {}).displayName || "",
            away_team: (away.team || {}).displayName || "",
            home_score: hs,
            away_score: as,
          });
        }
      } catch { failed += 1; }
      done += 1;
    }));
    if (done % 100 === 0) console.error(`  ${done}/${jobs.length} (failed ${failed})`);
  }
  rows.sort((a, b) => Date.parse(a.kickoff_utc) - Date.parse(b.kickoff_utc));
  fs.writeFileSync("data/results_history.json", JSON.stringify(rows, null, 1));
  console.error(`fetch-history: wrote ${rows.length} finished matches to data/results_history.json (${failed} requests failed)`);
})();
