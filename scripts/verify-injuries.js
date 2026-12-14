/**
 * verify:injuries — absence-inference hard gate (synthetic, offline).
 *   1. Bayern-type starter-out news from two sources raises capped pressure and
 *      flags the club inferred, through the FULL evaluator;
 *   2. below the confidence bar ⇒ ZERO pressure, signal still reported;
 *   3. stale news (>TTL) is auto-expired — nothing inferred from ancient headlines;
 *   4. with an empty verified board (repo state), inference is the ONLY thing that
 *      moves availability — flagged inferred_only, away club stays inert;
 *   5. verified board stacks: verified + inferred > verified alone (cap 1);
 *   6. determinism — identical bundles, identical cards.
 * Exit 1 on any breach. SKIP (exit 0) never — this gate can always run.
 */
const assert = require("node:assert/strict");
const { _internals } = require("../lib/quantEngine");
const availability = require("../lib/availability");
const injuryInfer = require("../lib/injuryInfer");

const CASES = require("../test/fixtures/parity_cases.json");
const fc = CASES.find((c) => c.id === "psv-ajax-goals") || CASES[0];

const mkFixture = (id) => ({
  event_id: id, kickoff_utc: "2026-12-15T15:00:00Z", league_code: fc.league_code, league_name: "Test",
  home_team: fc.home_team, away_team: fc.away_team, home_logo: "", away_logo: "",
  home_form: "", away_form: "", home_record: "", away_record: "",
  status_state: "pre", status_desc: "Scheduled", venue: "",
  home_profile: _internals.matchTeamProfile(fc.home_team),
  away_profile: _internals.matchTeamProfile(fc.away_team),
  league_macro: _internals.LEAGUE_MACRO_PROFILES ? _internals.LEAGUE_MACRO_PROFILES[fc.league_code] : null,
  market_odds: {},
});
const hl = (title, source, age_hours) => ({ title, source, age_hours, age_label: `${Math.round(age_hours)}h ago`, link: `l-${title.length}` });
const evalWith = (absenceHeadlines, id) =>
  _internals.evaluateFixturePrediction(mkFixture(id), { aggregate_sentiment: 0, steam_pct: 0, headlines: [], absence_headlines: absenceHeadlines });

(async () => {
  // 1) starter-out, two sources ⇒ applied, capped, flagged, λ moves
  const headlines = [
    hl(`${fc.home_team} star ruled out for six weeks`, "BBC Sport", 5),
    hl(`${fc.home_team} key forward set to miss out`, "The Athletic", 9),
  ];
  const clean = evalWith([], "injuries-clean");
  const inferred = evalWith(headlines, "injuries-applied");
  const home = inferred.score_grid.availability.home;
  assert.equal(home.inferred, true, "club must be flagged inferred");
  assert.ok(home.pressure > 0, "inferred starter-out must move pressure");
  assert.ok(home.pressure <= 0.3, "inferred pressure capped at max_pressure");
  assert.equal(home.source, "inferred_only", "empty verified board ⇒ inferred_only on the repo state");
  assert.ok(inferred.score_grid.availability.inference.active, "inference telemetry must be active");
  assert.ok(inferred.score_grid.lambda_home < clean.score_grid.lambda_home, "λ_home must drop for the depleted side");
  assert.equal(clean.score_grid.availability.home.pressure, 0, "no headlines ⇒ zero pressure");

  // 2) below the bar ⇒ ZERO pressure, signal reported
  const below = evalWith([hl(`${fc.home_team} forward doubtful for the weekend`, "Sky Sports", 6)], "injuries-below");
  const belowAvail = below.score_grid.availability;
  assert.equal(belowAvail.home.pressure, 0, "below-bar inference must not touch λ");
  assert.equal(belowAvail.home.inferred, false);
  assert.equal(belowAvail.inference.clubs[0].signals.length, 1, "signal still reported for transparency");
  assert.equal(belowAvail.inference.active, false);

  // 3) TTL auto-expire
  const stale = evalWith([hl(`${fc.home_team} star ruled out back in the spring`, "Old Gazette", 300)], "injuries-stale");
  assert.equal(stale.score_grid.availability.inference.headlines_seen, 0, "stale headlines never infer");
  assert.equal(stale.score_grid.availability.inference.expired_headlines, 1);
  assert.equal(stale.score_grid.availability.home.pressure, 0);

  // 4) empty verified board — away club stays inert, never claimed fit
  assert.equal(inferred.score_grid.availability.away.unavailable, true, "uninferred club on empty board stays inert");
  assert.equal(inferred.score_grid.availability.inert, true, "verified layer reported inert (none compiled)");

  // 5) verified + inferred stacks (direct module path with a compiled club)
  const avail = availability.computeAvailability({
    allEntities: [fc.home_team, fc.away_team],
    compiled: [fc.home_team],
    records: {
      [fc.home_team]: [{ entity_club: fc.home_team, player: "N. One", impact: 0.6, reason: "hamstring", status: "out", source: "club", date: "2026-12-01" }],
    },
    eventDateMs: Date.parse("2026-12-15T15:00:00Z"),
  });
  const inference = injuryInfer.inferAbsences(headlines, fc.home_team, fc.away_team);
  const merged = availability.mergeInferred({ avail, inference, homeEntity: fc.home_team, awayEntity: fc.away_team });
  assert.equal(merged.per_entity[fc.home_team].source, "verified+inferred");
  assert.ok(merged.per_entity[fc.home_team].pressure > avail.per_entity[fc.home_team].pressure, "inferred adds on top of verified");
  assert.equal(merged.per_entity[fc.away_team].source, "mean_fill");

  // 6) determinism across the full evaluator
  assert.deepEqual(evalWith(headlines, "injuries-det-a"), evalWith(headlines, "injuries-det-a"));

  console.log(`PASS verify:injuries — applied (pressure ${home.pressure}, λ ${clean.score_grid.lambda_home.toFixed(2)}→${inferred.score_grid.lambda_home.toFixed(2)}), below bar (0), TTL auto-expire, inert board → inferred_only, verified+inferred stacking, determinism`);
  process.exit(0);
})().catch((err) => {
  console.error(`FAIL verify:injuries — ${err && err.stack ? err.stack : err}`);
  process.exit(1);
});
