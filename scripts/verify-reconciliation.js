/**
 * verify:reconciliation — grade reconstructed results against the official
 * published table. Catches transposed scores that still balance arithmetically.
 * Needs data/results_history.json (reconstructed from feeds) AND
 * data/official_table.json ({"TeamName": {"played": n, "won": n, "drawn": n, "lost": n, "goals_for": n, "goals_against": n}}).
 * Either file missing ⇒ SKIP (never a fake pass). Exit 1 on any disagreement.
 */
const fs = require("fs");

if (!fs.existsSync("data/results_history.json") || !fs.existsSync("data/official_table.json")) {
  console.log("SKIP verify:reconciliation — needs data/results_history.json AND data/official_table.json (official published standings). Not shipped in-repo; run scripts/fetch-history.js where ESPN is reachable, then drop the official table in.");
  process.exit(0);
}
const events = JSON.parse(fs.readFileSync("data/results_history.json", "utf8"));
const official = JSON.parse(fs.readFileSync("data/official_table.json", "utf8"));
const table = {};
for (const e of events) {
  if (!Number.isFinite(e.home_score) || !Number.isFinite(e.away_score)) continue;
  for (const [team, gf, ga] of [[e.home_team, e.home_score, e.away_score], [e.away_team, e.away_score, e.home_score]]) {
    const t = (table[team] = table[team] || { played: 0, won: 0, drawn: 0, lost: 0, goals_for: 0, goals_against: 0 });
    t.played += 1; t.goals_for += gf; t.goals_against += ga;
    if (gf > ga) t.won += 1; else if (gf === ga) t.drawn += 1; else t.lost += 1;
  }
}
let mismatches = 0;
for (const [team, off] of Object.entries(official)) {
  const got = table[team];
  if (!got) { console.error(`  MISSING in reconstruction: ${team}`); mismatches++; continue; }
  for (const key of ["played", "won", "drawn", "lost", "goals_for", "goals_against"]) {
    if (got[key] !== off[key]) {
      console.error(`  MISMATCH ${team}.${key}: reconstructed ${got[key]} vs official ${off[key]} (transposed/misread score somewhere upstream)`);
      mismatches++;
    }
  }
}
if (mismatches) {
  console.error(`FAIL verify:reconciliation — ${mismatches} disagreement(s) with the official table`);
  process.exit(1);
}
console.log(`PASS verify:reconciliation — reconstructed table agrees with the official table (${Object.keys(official).length} clubs)`);
process.exit(0);
