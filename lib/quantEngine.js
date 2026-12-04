/**
 * StatEdge 70+ Quantitative Football Prediction Engine (Vercel Serverless Runtime)
 * Exact Bayesian + Poisson + Negative Binomial + Live ESPN Scoreboard/Odds + Live RSS Sentiment Engine.
 */

const crypto = require("crypto");
const fs = require("fs");
const path = require("path");

const SNAPSHOT_FILE = "/tmp/statedge_snapshots_v1.json";

const STAT_CATEGORIES = {
  INDIVIDUAL_CORNERS_5PLUS: {
    id: "INDIVIDUAL_CORNERS_5PLUS",
    short_label: "5+ Team Corners",
    title: "Teams That Consistently Get 5+ Individual Corners",
    badge_color: "sky",
    baseline_hit_rate: 0.78,
    default_market: "Team Over 4.5 Corners (5+)",
    description:
      "High wing-progression, touchline overload, and relentless shot volume generating 5+ individual team corners in 74%–86% of matches.",
  },
  GOALS_OVER_3: {
    id: "GOALS_OVER_3",
    short_label: "3+ Goals Machine",
    title: "Teams To Score / Produce More Than 3 Goals",
    badge_color: "emerald",
    baseline_hit_rate: 0.75,
    default_market: "Over 2.5 / 3.0 Match Goals",
    description:
      "Elite xG creation and high-tempo vertical transitions regularly pushing match totals past 3 goals.",
  },
  BTTS_SPECIALISTS: {
    id: "BTTS_SPECIALISTS",
    short_label: "BTTS Yes",
    title: "Teams For Both Teams To Score (BTTS)",
    badge_color: "violet",
    baseline_hit_rate: 0.76,
    default_market: "Both Teams To Score — Yes",
    description:
      "Consistent attacking output paired with high defensive line / transition exposure producing goals at both ends.",
  },
  HIGH_CARDS_LEAGUE: {
    id: "HIGH_CARDS_LEAGUE",
    short_label: "4+ Cards League",
    title: "Leagues With More Than 4 Cards Per Game",
    badge_color: "amber",
    baseline_hit_rate: 0.79,
    default_market: "Over 4.5 Total Cards",
    description:
      "Intense tactical fouling, heated regional rivalries, and strict officiating averaging 4.8–6.1 bookings per match.",
  },
  WINNING_STREAK: {
    id: "WINNING_STREAK",
    short_label: "Unstoppable Winners",
    title: "Teams Practically Winning All Their Games Right Now",
    badge_color: "green",
    baseline_hit_rate: 0.82,
    default_market: "Straight Win (1X2) / -0.5 AH",
    description:
      "Dominant points-per-game momentum, superior goal differential, and relentless winning habits across the 2026/27 campaign.",
  },
  BIG_TEAMS_AVOID: {
    id: "BIG_TEAMS_AVOID",
    short_label: "Big Team Trap (Fade)",
    title: "Big Teams To Avoid For Straight Wins",
    badge_color: "rose",
    baseline_hit_rate: 0.74,
    default_market: "Opponent Double Chance / Handicap Pivot",
    description:
      "Publicly overbacked heavyweights dropping points or failing to justify short 1X2 odds — prime candidates to fade on handicaps or pivot to goal markets.",
  },
  PLENTY_CORNERS_LEAGUE: {
    id: "PLENTY_CORNERS_LEAGUE",
    short_label: "High-Corner League",
    title: "Leagues With Plenty Of Corners",
    badge_color: "cyan",
    baseline_hit_rate: 0.75,
    default_market: "Over 9.5 Total Match Corners",
    description:
      "Direct wide play, high crossing volume, and end-to-end box entries driving 10.2–11.4 total corners per match.",
  },
};

const TEAM_PROFILES = [
  {
    canonical: "Celtic",
    aliases: ["celtic", "celtic fc", "glasgow celtic"],
    country_flag: "🏴󠁧󠁢󠁳󠁣󠁴󠁿",
    league_code: "sco.1",
    league_name: "Scottish Premiership",
    categories: ["INDIVIDUAL_CORNERS_5PLUS"],
    season_hit_rate: 0.86,
    corners_for_avg: 7.9,
    xg_for: 2.55,
    xg_against: 0.78,
    tactical_note:
      "Relentless inverted fullbacks and touchline wingers against deep Premiership low blocks; averages 8.4 corners at Celtic Park.",
  },
  {
    canonical: "Juventus",
    aliases: ["juventus", "juve"],
    country_flag: "🇮🇹",
    league_code: "ita.1",
    league_name: "Italian Serie A",
    categories: ["INDIVIDUAL_CORNERS_5PLUS"],
    season_hit_rate: 0.77,
    corners_for_avg: 6.4,
    xg_for: 1.78,
    xg_against: 0.82,
    tactical_note:
      "Heavy wide-channel progression and second-phase crosses force Serie A compact defences into repeated corner clearances.",
  },
  {
    canonical: "Rangers",
    aliases: ["rangers", "glasgow rangers", "rangers fc"],
    country_flag: "🏴󠁧󠁢󠁳󠁣󠁴󠁿",
    league_code: "sco.1",
    league_name: "Scottish Premiership",
    categories: ["INDIVIDUAL_CORNERS_5PLUS"],
    season_hit_rate: 0.84,
    corners_for_avg: 7.6,
    xg_for: 2.25,
    xg_against: 0.8,
    tactical_note:
      "High-volume overlapping fullbacks and sustained final-third territory top of the Scottish Premiership.",
  },
  {
    canonical: "Frosinone",
    aliases: ["frosinone", "frosinone calcio"],
    country_flag: "🇮🇹",
    league_code: "ita.1",
    league_name: "Italian Serie A",
    categories: ["INDIVIDUAL_CORNERS_5PLUS"],
    season_hit_rate: 0.73,
    corners_for_avg: 5.8,
    xg_for: 1.32,
    xg_against: 1.68,
    tactical_note:
      "Aggressive early-shot philosophy and direct wing transitions generate 5+ corners even as an underdog when chasing games.",
  },
  {
    canonical: "Stockport County",
    aliases: ["stockport county", "stockport"],
    country_flag: "🏴󠁧󠁢󠁥󠁮󠁧󠁿",
    league_code: "eng.3",
    league_name: "English League One",
    categories: ["INDIVIDUAL_CORNERS_5PLUS"],
    season_hit_rate: 0.81,
    corners_for_avg: 6.9,
    xg_for: 2.05,
    xg_against: 0.94,
    tactical_note:
      "1st place in League One; dominant aerial box presence and nonstop wide delivery produce elite corner counts home and away.",
  },
  {
    canonical: "FC Barcelona",
    aliases: ["barcelona", "fc barcelona", "barça", "barca"],
    country_flag: "🇪🇸",
    league_code: "esp.1",
    league_name: "Spanish La Liga",
    categories: ["GOALS_OVER_3", "WINNING_STREAK"],
    season_hit_rate: 0.84,
    corners_for_avg: 6.5,
    xg_for: 2.92,
    xg_against: 1.02,
    tactical_note:
      "Dual-Edge Monster: #1 attacking xG in Europe + ultra-high defensive line turning nearly every La Liga clash into a 3+ goal victory.",
  },
  {
    canonical: "Club Brugge",
    aliases: ["club brugge", "club brugge kv", "brugge"],
    country_flag: "🇧🇪",
    league_code: "bel.1",
    league_name: "Belgian Pro League",
    categories: ["GOALS_OVER_3"],
    season_hit_rate: 0.76,
    corners_for_avg: 6.2,
    xg_for: 2.42,
    xg_against: 1.12,
    tactical_note:
      "Relentless attacking tempo in the Belgian Pro League; routinely racks up 3–4 goals when opponents open up.",
  },
  {
    canonical: "FC Augsburg",
    aliases: ["augsburg", "fc augsburg"],
    country_flag: "🇩🇪",
    league_code: "ger.1",
    league_name: "German Bundesliga",
    categories: ["GOALS_OVER_3"],
    season_hit_rate: 0.74,
    corners_for_avg: 4.8,
    xg_for: 1.65,
    xg_against: 1.88,
    tactical_note:
      "Chaotic Bundesliga verticality — open midfield transitions turn Augsburg home fixtures into 3+ and 4+ goal shootouts.",
  },
  {
    canonical: "Ajax",
    aliases: ["ajax", "afc ajax", "ajax amsterdam"],
    country_flag: "🇳🇱",
    league_code: "ned.1",
    league_name: "Dutch Eredivisie",
    categories: ["GOALS_OVER_3"],
    season_hit_rate: 0.79,
    corners_for_avg: 6.3,
    xg_for: 2.58,
    xg_against: 1.18,
    tactical_note:
      "Johan Cruijff Arena fixtures average 3.8+ total goals with fluid positional overloads and aggressive pressing.",
  },
  {
    canonical: "PSV Eindhoven",
    aliases: ["psv", "psv eindhoven"],
    country_flag: "🇳🇱",
    league_code: "ned.1",
    league_name: "Dutch Eredivisie",
    categories: ["GOALS_OVER_3"],
    season_hit_rate: 0.83,
    corners_for_avg: 6.8,
    xg_for: 2.88,
    xg_against: 0.96,
    tactical_note:
      "Eredivisie's most clinical offense, routinely clearing Over 2.5 and Over 3.5 goals single-handedly.",
  },
  {
    canonical: "Real Madrid",
    aliases: ["real madrid", "real madrid cf"],
    country_flag: "🇪🇸",
    league_code: "esp.1",
    league_name: "Spanish La Liga",
    categories: ["BTTS_SPECIALISTS"],
    season_hit_rate: 0.76,
    corners_for_avg: 6.1,
    xg_for: 2.38,
    xg_against: 1.15,
    tactical_note:
      "World-class forward line scores in ~94% of games, while defensive injuries and attacking fullbacks give opponents clear counter-attacking xG.",
  },
  {
    canonical: "Raków Częstochowa",
    aliases: ["rakow", "raków", "raków częstochowa", "rakow czestochowa"],
    country_flag: "🇵🇱",
    league_code: "pol.1",
    league_name: "Polish Ekstraklasa",
    categories: ["BTTS_SPECIALISTS"],
    season_hit_rate: 0.74,
    corners_for_avg: 5.5,
    xg_for: 1.68,
    xg_against: 1.24,
    tactical_note:
      "Open Ekstraklasa transitions; Raków consistently finds the net away from home while conceding on set pieces and counters.",
  },
  {
    canonical: "Barnet",
    aliases: ["barnet", "barnet fc"],
    country_flag: "🏴󠁧󠁢󠁥󠁮󠁧󠁿",
    league_code: "eng.4",
    league_name: "English League Two",
    categories: ["BTTS_SPECIALISTS"],
    season_hit_rate: 0.78,
    corners_for_avg: 5.6,
    xg_for: 1.79,
    xg_against: 1.38,
    tactical_note:
      "Front-foot attacking identity in League Two & Cup play; rarely plays for 0-0, creating end-to-end BTTS cashers.",
  },
  {
    canonical: "FC Groningen",
    aliases: ["groningen", "fc groningen"],
    country_flag: "🇳🇱",
    league_code: "ned.1",
    league_name: "Dutch Eredivisie",
    categories: ["BTTS_SPECIALISTS"],
    season_hit_rate: 0.75,
    corners_for_avg: 4.9,
    xg_for: 1.48,
    xg_against: 1.56,
    tactical_note:
      "Fearless Dutch build-up ensures Groningen both scores and concedes in 3 out of every 4 Eredivisie fixtures.",
  },
  {
    canonical: "FC Utrecht",
    aliases: ["utrecht", "fc utrecht"],
    country_flag: "🇳🇱",
    league_code: "ned.1",
    league_name: "Dutch Eredivisie",
    categories: ["BTTS_SPECIALISTS"],
    season_hit_rate: 0.8,
    corners_for_avg: 5.4,
    xg_for: 1.82,
    xg_against: 1.44,
    tactical_note:
      "80% BTTS hit rate — elite set-piece and transition threat paired with an open midfield block.",
  },
  {
    canonical: "Boreham Wood",
    aliases: ["boreham wood", "boreham wood fc"],
    country_flag: "🏴󠁧󠁢󠁥󠁮󠁧󠁿",
    league_code: "eng.5",
    league_name: "English National League",
    categories: ["WINNING_STREAK"],
    season_hit_rate: 0.85,
    corners_for_avg: 6.3,
    xg_for: 2.3,
    xg_against: 0.74,
    tactical_note:
      "UNBEATEN juggernaut (17W-3D-0L, 54 pts, 16 points clear at top of National League!). Practically automatic win equity at Meadow Park.",
  },
  {
    canonical: "FC Porto",
    aliases: ["fc porto", "porto"],
    country_flag: "🇵🇹",
    league_code: "por.1",
    league_name: "Portuguese Primeira Liga",
    categories: ["WINNING_STREAK"],
    season_hit_rate: 0.92,
    corners_for_avg: 6.7,
    xg_for: 2.48,
    xg_against: 0.58,
    tactical_note:
      "12W-0D-0L (36 pts, +24 GD) in Primeira Liga after beating Sporting CP 2-0; suffocating defensive structure + clinical finishing.",
  },
  {
    canonical: "AFC Bournemouth",
    aliases: ["bournemouth", "afc bournemouth"],
    country_flag: "🏴󠁧󠁢󠁥󠁮󠁧󠁿",
    league_code: "eng.1",
    league_name: "English Premier League",
    categories: ["WINNING_STREAK"],
    season_hit_rate: 0.77,
    corners_for_avg: 5.9,
    xg_for: 1.96,
    xg_against: 1.08,
    tactical_note:
      "Red-hot Premier League surge (DWWWW recent form); high-intensity pressing swarming mid- and lower-table visitors at Vitality Stadium.",
  },
  {
    canonical: "Beerschot",
    aliases: ["beerschot", "beerschot va", "k. beerschot va"],
    country_flag: "🇧🇪",
    league_code: "bel.2",
    league_name: "Belgian First Division B",
    categories: ["WINNING_STREAK"],
    season_hit_rate: 0.91,
    corners_for_avg: 6.4,
    xg_for: 2.62,
    xg_against: 0.85,
    tactical_note:
      "11W-0D-1L (+23 GD, 33 pts) — 10 points clear atop Challenger Pro League on a 5-game winning streak scoring 3–5 goals regularly.",
  },
  {
    canonical: "Atalanta",
    aliases: ["atalanta", "atalanta bc"],
    country_flag: "🇮🇹",
    league_code: "ita.1",
    league_name: "Italian Serie A",
    categories: ["BIG_TEAMS_AVOID"],
    season_hit_rate: 0.74,
    corners_for_avg: 5.6,
    xg_for: 1.74,
    xg_against: 1.31,
    tactical_note:
      "TRAP ALERT: Heavy European rotation and man-for-man defensive lapses make short Atalanta 1X2 odds negative-EV, especially away.",
  },
  {
    canonical: "Feyenoord",
    aliases: ["feyenoord", "feyenoord rotterdam"],
    country_flag: "🇳🇱",
    league_code: "ned.1",
    league_name: "Dutch Eredivisie",
    categories: ["BIG_TEAMS_AVOID"],
    season_hit_rate: 0.72,
    corners_for_avg: 6.5,
    xg_for: 1.95,
    xg_against: 1.18,
    tactical_note:
      "TRAP ALERT: Bookies still price Feyenoord at 1.20–1.45 chalk despite frustrating draws and narrow margins — fade straight 1X2 chalk for Asian Handicap.",
  },
  {
    canonical: "Manchester City",
    aliases: ["manchester city", "man city"],
    country_flag: "🏴󠁧󠁢󠁥󠁮󠁧󠁿",
    league_code: "eng.1",
    league_name: "English Premier League",
    categories: ["BIG_TEAMS_AVOID"],
    season_hit_rate: 0.73,
    corners_for_avg: 7.1,
    xg_for: 2.02,
    xg_against: 1.28,
    tactical_note:
      "TRAP ALERT: Vulnerable to fast Premier League counter-attacks in transition; short away straight-win prices burn accumulators.",
  },
  {
    canonical: "Chelsea",
    aliases: ["chelsea", "chelsea fc"],
    country_flag: "🏴󠁧󠁢󠁥󠁮󠁧󠁿",
    league_code: "eng.1",
    league_name: "English Premier League",
    categories: ["BIG_TEAMS_AVOID"],
    season_hit_rate: 0.75,
    corners_for_avg: 5.8,
    xg_for: 1.76,
    xg_against: 1.39,
    tactical_note:
      "TRAP ALERT: Inconsistent defensive concentration against top-half Premier League sides makes Chelsea 1X2 backing high risk.",
  },
  {
    canonical: "Napoli",
    aliases: ["napoli", "ssc napoli"],
    country_flag: "🇮🇹",
    league_code: "ita.1",
    league_name: "Italian Serie A",
    categories: ["BIG_TEAMS_AVOID"],
    season_hit_rate: 0.71,
    corners_for_avg: 5.9,
    xg_for: 1.62,
    xg_against: 1.05,
    tactical_note:
      "TRAP ALERT: Struggles breaking down stubborn Serie A 5-4-1 low blocks when priced as heavy 1.30–1.55 favourites; prone to 0-0 / 1-1 stalemates.",
  },
];

const LEAGUE_MACRO_PROFILES = {
  "col.1": {
    league_code: "col.1",
    league_name: "Colombia Primera A",
    country_flag: "🇨🇴",
    category: "HIGH_CARDS_LEAGUE",
    season_hit_rate: 0.83,
    avg_cards_per_game: 5.65,
    avg_corners_per_game: 9.1,
    tactical_note:
      "Quadrangular playoff intensity and regional derbies average 5.65 yellow/red cards per game (83% clearing 4+ cards).",
  },
  "ven.1": {
    league_code: "ven.1",
    league_name: "Venezuela Primera División",
    country_flag: "🇻🇪",
    category: "HIGH_CARDS_LEAGUE",
    season_hit_rate: 0.81,
    avg_cards_per_game: 5.45,
    avg_corners_per_game: 8.9,
    tactical_note:
      "Physical midfield duels and strict CONMEBOL domestic refereeing produce 5.4+ cards per match.",
  },
  "uru.1": {
    league_code: "uru.1",
    league_name: "Uruguay Primera División",
    country_flag: "🇺🇾",
    category: "HIGH_CARDS_LEAGUE",
    season_hit_rate: 0.82,
    avg_cards_per_game: 5.55,
    avg_corners_per_game: 9.3,
    tactical_note:
      "Classic Garra Charrúa physicality; late-game time-wasting and tactical fouls push 82% of games past 4 cards.",
  },
  "arg.1": {
    league_code: "arg.1",
    league_name: "Argentina Primera División",
    country_flag: "🇦🇷",
    category: "HIGH_CARDS_LEAGUE",
    season_hit_rate: 0.8,
    avg_cards_per_game: 5.35,
    avg_corners_per_game: 9.2,
    tactical_note:
      "Torneo Clausura knockout & high-stakes fixtures officiated by strict referees (Tello, Mastrángelo) routinely hit 5–7 cards.",
  },
  "esp.2": {
    league_code: "esp.2",
    league_name: "Spain Segunda División",
    country_flag: "🇪🇸",
    category: "HIGH_CARDS_LEAGUE",
    season_hit_rate: 0.76,
    avg_cards_per_game: 5.15,
    avg_corners_per_game: 9.4,
    tactical_note:
      "Tight 1-goal margins and technical Spanish officiating standards yield over 5.1 bookings per match.",
  },
  "bra.1": {
    league_code: "bra.1",
    league_name: "Brazilian Serie A",
    country_flag: "🇧🇷",
    category: "PLENTY_CORNERS_LEAGUE",
    season_hit_rate: 0.78,
    avg_cards_per_game: 4.9,
    avg_corners_per_game: 10.95,
    tactical_note:
      "Final-round Brasileirão urgency, long-range strikes, and overlapping fullbacks average nearly 11 corners per game.",
  },
  "mex.1": {
    league_code: "mex.1",
    league_name: "Mexico Liga MX",
    country_flag: "🇲🇽",
    category: "PLENTY_CORNERS_LEAGUE",
    season_hit_rate: 0.76,
    avg_cards_per_game: 4.5,
    avg_corners_per_game: 10.55,
    tactical_note:
      "Liguilla playoff tempo and wide attacking transitions drive 10.5+ corners per match.",
  },
  "sco.1": {
    league_code: "sco.1",
    league_name: "Scottish Premiership",
    country_flag: "🏴󠁧󠁢󠁳󠁣󠁴󠁿",
    category: "PLENTY_CORNERS_LEAGUE",
    season_hit_rate: 0.79,
    avg_cards_per_game: 4.1,
    avg_corners_per_game: 10.85,
    tactical_note:
      "Direct crossing volume, set-piece emphasis, and relentless wide play make Scotland Europe's #1 corner league.",
  },
  "ger.2": {
    league_code: "ger.2",
    league_name: "German Bundesliga 2",
    country_flag: "🇩🇪",
    category: "PLENTY_CORNERS_LEAGUE",
    season_hit_rate: 0.77,
    avg_cards_per_game: 4.3,
    avg_corners_per_game: 10.65,
    tactical_note:
      "End-to-end 2. Bundesliga attacking football produces high shot-block and corner totals every weekend.",
  },
  "eng.3": {
    league_code: "eng.3",
    league_name: "English League One",
    country_flag: "🏴󠁧󠁢󠁥󠁮󠁧󠁿",
    category: "PLENTY_CORNERS_LEAGUE",
    season_hit_rate: 0.74,
    avg_cards_per_game: 3.9,
    avg_corners_per_game: 10.35,
    tactical_note:
      "Traditional touchline wing play and aerial box pressure keep League One corner averages above 10.3.",
  },
};

const ESPN_LEAGUE_CODES = [
  "eng.1", "esp.1", "ita.1", "ger.1", "ger.2", "ned.1", "por.1",
  "bel.1", "sco.1", "eng.3", "eng.4", "eng.5", "eng.fa",
  "esp.2", "col.1", "arg.1", "uru.1", "ven.1", "bra.1", "mex.1"
];

const EUROPEAN_CONGESTION_ALERTS = {
  "FC Barcelona": {
    window_start: "2026-12-04",
    window_end: "2026-12-07",
    note: "Hosts Manchester City in UEFA Champions League on Tue Dec 8 — monitor late 2nd-half attacker substitutions, though home goal expectation remains elite.",
  },
  "Manchester City": {
    window_start: "2026-12-04",
    window_end: "2026-12-07",
    note: "Travels to FC Barcelona in UCL on Tue Dec 8 just 72h after Brentford away — strongly reinforces the 'Avoid Straight Win' trap rule!",
  },
  "Real Madrid": {
    window_start: "2026-12-04",
    window_end: "2026-12-07",
    note: "Faces Arsenal away in UCL on Wed Dec 9 after San Mamés trip — defensive rotation increases Athletic Bilbao scoring chances (bullish for BTTS!).",
  },
  "FC Porto": {
    window_start: "2026-12-04",
    window_end: "2026-12-07",
    note: "Faces Liverpool at Anfield in UCL on Wed Dec 9 — expect businesslike 1-0 / 2-0 control at Santa Clara rather than overextending.",
  },
  "Celtic": {
    window_start: "2026-12-04",
    window_end: "2026-12-08",
    note: "Europa League trip to Omonia on Thu Dec 10 gives full 5-day gap after St Johnstone at Celtic Park — full-strength XI expected Saturday.",
  },
};

const SUPPLEMENTAL_FIXTURES = [
  {
    id: "supp-brugge-20261205",
    date: "2026-12-05T19:45:00Z",
    league_code: "bel.1",
    league_name: "Belgian Pro League",
    home_team: "Club Brugge",
    away_team: "KV Mechelen",
    home_record: "11-3-2",
    away_record: "7-4-5",
    home_form: "WWWDW",
    away_form: "WLWDL",
    venue: "Jan Breydel Stadion, Bruges",
    ml_home: -215,
    ml_draw: 340,
    ml_away: 490,
    open_ml_home: -195,
    ou_line: 3.0,
  },
  {
    id: "supp-brazil-20261206",
    date: "2026-12-06T19:00:00Z",
    league_code: "bra.1",
    league_name: "Brazilian Serie A / Copa",
    home_team: "Grêmio",
    away_team: "Palmeiras",
    home_record: "15-8-13",
    away_record: "21-9-6",
    home_form: "WDWLW",
    away_form: "WWWDW",
    venue: "Arena do Grêmio, Porto Alegre",
    ml_home: 215,
    ml_draw: 225,
    ml_away: 125,
    open_ml_home: 225,
    ou_line: 2.5,
  },
  {
    id: "supp-beerschot-20261205",
    date: "2026-12-05T19:00:00Z",
    league_code: "bel.2",
    league_name: "Belgian First Division B",
    home_team: "Beerschot",
    away_team: "Club Brugge NXT",
    home_record: "11-0-1",
    away_record: "3-4-4",
    home_form: "WWWWW",
    away_form: "LDWLL",
    venue: "Olympisch Stadion, Antwerp",
    ml_home: -275,
    ml_draw: 360,
    ml_away: 600,
    open_ml_home: -245,
    ou_line: 3.0,
  },
  {
    id: "supp-rakow-20261206",
    date: "2026-12-06T11:15:00Z",
    league_code: "pol.1",
    league_name: "Polish Ekstraklasa",
    home_team: "Radomiak Radom",
    away_team: "Raków Częstochowa",
    home_record: "6-3-7",
    away_record: "9-4-3",
    home_form: "WLDWL",
    away_form: "WDWWL",
    venue: "Stadion im. Braci Czachorów, Radom",
    ml_home: 240,
    ml_draw: 230,
    ml_away: 110,
    open_ml_home: 250,
    ou_line: 2.5,
  },
  {
    id: "supp-boreham-20261208",
    date: "2026-12-08T19:00:00Z",
    league_code: "eng.5",
    league_name: "English National League",
    home_team: "Boreham Wood",
    away_team: "Sutton United",
    home_record: "17-3-0",
    away_record: "8-5-7",
    home_form: "WWWWW",
    away_form: "WLDLW",
    venue: "Meadow Park, Borehamwood",
    ml_home: -210,
    ml_draw: 320,
    ml_away: 480,
    open_ml_home: -190,
    ou_line: 2.5,
  },
  {
    id: "supp-beerschot-20261212",
    date: "2026-12-12T19:00:00Z",
    league_code: "bel.2",
    league_name: "Belgian First Division B",
    home_team: "RFC Seraing",
    away_team: "Beerschot",
    home_record: "2-3-6",
    away_record: "11-0-1",
    home_form: "LLDWL",
    away_form: "WWWWW",
    venue: "Stade du Pairay, Seraing",
    ml_home: 450,
    ml_draw: 310,
    ml_away: -195,
    open_ml_home: 430,
    ou_line: 2.5,
  },
  {
    id: "supp-rakow-20261213",
    date: "2026-12-13T16:30:00Z",
    league_code: "pol.1",
    league_name: "Polish Ekstraklasa",
    home_team: "Raków Częstochowa",
    away_team: "Górnik Zabrze",
    home_record: "9-4-3",
    away_record: "7-3-6",
    home_form: "WDWWL",
    away_form: "WWLLD",
    venue: "Miejski Stadion Piłkarski Raków",
    ml_home: -135,
    ml_draw: 265,
    ml_away: 340,
    open_ml_home: -130,
    ou_line: 2.5,
  },
  {
    id: "supp-boreham-20261219",
    date: "2026-12-19T17:30:00Z",
    league_code: "eng.5",
    league_name: "English National League",
    home_team: "Altrincham",
    away_team: "Boreham Wood",
    home_record: "9-5-6",
    away_record: "17-3-0",
    home_form: "DWLDL",
    away_form: "WWWWW",
    venue: "J. Davidson Stadium, Altrincham",
    ml_home: 290,
    ml_draw: 250,
    ml_away: -125,
    open_ml_home: 275,
    ou_line: 2.5,
  },
  {
    id: "supp-boreham-20261226",
    date: "2026-12-26T15:00:00Z",
    league_code: "eng.5",
    league_name: "English National League",
    home_team: "Boreham Wood",
    away_team: "Wealdstone",
    home_record: "18-3-0",
    away_record: "6-6-9",
    home_form: "WWWWW",
    away_form: "LDLLW",
    venue: "Meadow Park, Borehamwood",
    ml_home: -225,
    ml_draw: 330,
    ml_away: 500,
    open_ml_home: -210,
    ou_line: 2.5,
  },
];

const WEEKLY_DROPS = [
  { week_id: "2026-W49", label: "Drop #1 · Dec 4 – Dec 10, 2026 (Current Matchweek)", short_label: "Dec 4–10 (Live Now)", start_date: "2026-12-04", end_date: "2026-12-10", status: "LIVE_ACTIVE" },
  { week_id: "2026-W50", label: "Drop #2 · Dec 11 – Dec 17, 2026 (Next Week)", short_label: "Dec 11–17", start_date: "2026-12-11", end_date: "2026-12-17", status: "UPCOMING" },
  { week_id: "2026-W51", label: "Drop #3 · Dec 18 – Dec 24, 2026 (Pre-Festive Round)", short_label: "Dec 18–24", start_date: "2026-12-18", end_date: "2026-12-24", status: "UPCOMING" },
  { week_id: "2026-W52", label: "Drop #4 · Dec 25 – Dec 31, 2026 (Boxing Day & Festive)", short_label: "Dec 25–31", start_date: "2026-12-25", end_date: "2026-12-31", status: "UPCOMING" },
  { week_id: "2027-W01", label: "Drop #5 · Jan 1 – Jan 7, 2027 (New Year Derby Week)", short_label: "Jan 1–7, 2027", start_date: "2027-01-01", end_date: "2027-01-07", status: "UPCOMING" },
  { week_id: "2027-W02", label: "Drop #6 · Jan 8 – Jan 14, 2027 (Winter Restart)", short_label: "Jan 8–14, 2027", start_date: "2027-01-08", end_date: "2027-01-14", status: "UPCOMING" },
  { week_id: "2027-W03", label: "Drop #7 · Jan 15 – Jan 21, 2027 (Mid-January Drop)", short_label: "Jan 15–21, 2027", start_date: "2027-01-15", end_date: "2027-01-21", status: "UPCOMING" },
  { week_id: "2027-W04", label: "Drop #8 · Jan 22 – Jan 28, 2027 (Late January Drop)", short_label: "Jan 22–28, 2027", start_date: "2027-01-22", end_date: "2027-01-28", status: "UPCOMING" },
  { week_id: "2027-W06", label: "Drop #9 · Feb 5 – Feb 11, 2027 (February Run-In)", short_label: "Feb 5–11, 2027", start_date: "2027-02-05", end_date: "2027-02-11", status: "UPCOMING" },
  { week_id: "2027-W10", label: "Drop #10 · Mar 5 – Mar 11, 2027 (Spring Title Push)", short_label: "Mar 5–11, 2027", start_date: "2027-03-05", end_date: "2027-03-11", status: "UPCOMING" },
  { week_id: "2027-W14", label: "Drop #11 · Apr 2 – Apr 8, 2027 (April Deciders)", short_label: "Apr 2–8, 2027", start_date: "2027-04-02", end_date: "2027-04-08", status: "UPCOMING" },
  { week_id: "2027-W18", label: "Drop #12 · May 7 – May 16, 2027 (Season Finale Run-In)", short_label: "May 7–16, 2027", start_date: "2027-05-07", end_date: "2027-05-16", status: "UPCOMING" },
];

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
  if ([" u21", " u23", " u19", " ii", " nxt", " reserves"].some((t) => norm.includes(t))) {
    return null;
  }
  for (const prof of TEAM_PROFILES) {
    for (const alias of prof.aliases) {
      if (norm === alias) return prof;
      if (alias.length >= 5 && norm.includes(alias)) {
        if (alias === "barcelona" && (norm.includes("guayaquil") || norm.includes("ecuador"))) continue;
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
    home_open: hOpen,
    home_curr: hCurr,
    draw_open: dOpen,
    draw_curr: dCurr,
    away_open: aOpen,
    away_curr: aCurr,
    ou_line: ouLine ? Number(ouLine) : 2.5,
    over_open: ovOpen,
    over_curr: ovCurr,
  };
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
          const resp = await fetchWithTimeout(
            `https://site.api.espn.com/apis/site/v2/sports/soccer/${lg}/scoreboard?dates=${d}`,
            5500
          );
          if (!resp.ok) return;
          const data = await resp.json();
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

  const RIVALRY_KW = [
    "cali", "nacional", "medellín", "medellin", "millonarios", "river", "boca",
    "rosario", "independiente", "peñarol", "penarol", "caracas", "tachira",
    "táchira", "racing", "deportivo", "sporting", "flamengo", "palmeiras",
    "grêmio", "américa", "america", "cruz azul", "monterrey", "st. pauli",
    "hannover", "hertha", "kaiserslautern", "hearts", "hibernian", "aberdeen"
  ];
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
const INJURY_TERMS = {
  "ruled out": -0.38, injured: -0.32, injury: -0.28, hamstring: -0.34,
  suspended: -0.35, suspension: -0.35, doubt: -0.22, doubtful: -0.24,
  sidelined: -0.32, misses: -0.3, blow: -0.25, rotation: -0.2, rested: -0.24,
  crisis: -0.3, struggling: -0.22, winless: -0.26,
};
const BULLISH_TERMS = {
  boost: 0.28, returns: 0.24, fit: 0.22, "full strength": 0.32, unbeaten: 0.3,
  "winning streak": 0.34, dominant: 0.26, clinical: 0.26, confident: 0.2,
  "hat-trick": 0.28, momentum: 0.22,
};
const CHAOS_TERMS = {
  derby: 0.28, "clásico": 0.32, clasico: 0.32, rivalry: 0.28, showdown: 0.22,
  "semi-final": 0.25, knockout: 0.24, "must-win": 0.22, fiery: 0.3, heated: 0.28,
  thriller: 0.26, attacking: 0.2, "title race": 0.2,
};

function decodeEntities(str) {
  return String(str || "")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">");
}

function scoreHeadline(headline, categoryId, focusTeam, oppTeam) {
  const low = headline.toLowerCase();
  const focusLow = (focusTeam || "").toLowerCase();
  const oppLow = (oppTeam || "").toLowerCase();

  let inj = 0, bull = 0, chaos = 0;
  for (const [k, v] of Object.entries(INJURY_TERMS)) if (low.includes(k)) inj += v;
  for (const [k, v] of Object.entries(BULLISH_TERMS)) if (low.includes(k)) bull += v;
  for (const [k, v] of Object.entries(CHAOS_TERMS)) if (low.includes(k)) chaos += v;

  const mentionsOppOnly = oppLow && low.includes(oppLow) && !(focusLow && low.includes(focusLow));
  let raw = 0;
  if (categoryId === "WINNING_STREAK") {
    raw = mentionsOppOnly ? -0.6 * inj + 0.3 * bull : inj + bull;
  } else if (categoryId === "BIG_TEAMS_AVOID") {
    raw = !mentionsOppOnly ? -0.85 * inj + 0.35 * chaos - 0.35 * bull : 0.5 * bull + 0.4 * inj;
  } else if (categoryId === "GOALS_OVER_3" || categoryId === "BTTS_SPECIALISTS") {
    raw = 0.45 * bull + 0.55 * chaos + 0.25 * Math.abs(inj);
  } else if (categoryId === "HIGH_CARDS_LEAGUE") {
    raw = 0.85 * chaos + 0.2 * Math.abs(inj);
  } else {
    raw = 0.5 * bull + 0.45 * chaos + 0.45 * inj;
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
        const ageHours = !isNaN(pubMs) ? Math.max(0.1, (nowMs - pubMs) / 3600000) : 36.0;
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

function detJitter(seedKey, scale = 0.03) {
  const hex = crypto.createHash("md5").update(seedKey).digest("hex").slice(0, 8);
  const num = parseInt(hex, 16);
  return ((num % 1000) / 500 - 1) * scale;
}

function synthesizeBookmakerOdds(eventId, marketType, fairProb, anchorOdds, steamPct = 0) {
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
  return {
    books,
    best_bookmaker: bestBook,
    best_odds: bestOdds,
    opening_best_odds: openBest,
  };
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

function evaluateFixturePrediction(fixture, sentimentBundle) {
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

  const priorProb = Number(prof.season_hit_rate || catMeta.baseline_hit_rate);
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
    const mu = prof.corners_for_avg * (isHome ? 1.09 : 0.94) * lgBoost;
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
    const mu = Number(prof.avg_cards_per_game) + dBoost + tBoost;
    simProb = negbinProbAtLeast(5, mu, 0.14);
    pickSelection = "Over 4.5 Total Cards (Bookings)";
    pickShort = "Over 4.5 Cards";
    marketType = "CARDS";
    fairMktProb = Math.min(0.76, Math.max(0.6, (simProb * 0.45 + priorProb * 0.55) * 0.91));
    quantDetail = `Cards Intensity(μ=${mu.toFixed(2)} expected bookings in ${prof.league_name}) → ${(simProb * 100).toFixed(1)}% 5+ cards`;
  } else {
    let mu = Number(prof.avg_corners_per_game);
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

  const oddsPack = synthesizeBookmakerOdds(fixture.event_id, marketType, fairMktProb, anchorOdds, steamPct);
  const bestOdds = oddsPack.best_odds;
  const pWin = finalProb / 100;
  const evPct = +((pWin * bestOdds - 1) * 100).toFixed(1);
  const b = Math.max(0.05, bestOdds - 1);
  const fullKelly = Math.max(0, (b * pWin - (1 - pWin)) / b);
  const kellyPct = evPct > 0 ? +Math.min(5.0, Math.max(0.5, fullKelly * 25)).toFixed(2) : 0.5;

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
    league_code: fixture.league_code,
    league_name: fixture.league_name,
    venue: fixture.venue || "",
    status_state: fixture.status_state || "pre",
    status_desc: fixture.status_desc || "Scheduled",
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

function writeSnapshotStore(store) {
  try {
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
  let weekMeta = WEEKLY_DROPS.find((w) => w.week_id === weekId) || WEEKLY_DROPS[0];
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
    return formatWeekOutput(weekMeta, cached.live, deltaReport, cached.iso, cached.count || 1, false);
  }

  const fixtures = await fetchLiveWeekFixtures(weekMeta.start_date, weekMeta.end_date);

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
        const sent = await fetchTeamNewsRss(query, catId, focus, opp);
        return evaluateFixturePrediction(fx, sent);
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

  return formatWeekOutput(weekMeta, evaluated, deltaReport, nowIso, nextCount, true);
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

  return {
    week: weekMeta,
    last_updated_utc: iso,
    refresh_count: refreshCount,
    was_live_refreshed: wasRefreshed,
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

  const catId = hProf ? hProf.categories[0] : aProf ? aProf.categories[0] : lgMacro.category;
  const sent = await fetchTeamNewsRss(`"${homeTeam}" "${awayTeam}"`, catId, homeTeam, awayTeam);
  const pred = evaluateFixturePrediction(fx, sent);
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
  STAT_CATEGORIES,
  TEAM_PROFILES,
  LEAGUE_MACRO_PROFILES,
  WEEKLY_DROPS,
  generateOrRefreshWeek,
  evaluateCustomMatch,
};
