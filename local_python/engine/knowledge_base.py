"""
Core Knowledge Base encoding the user's 7 empirical football stat edges (70%+ season hit rates),
team tactical profiles, league macro profiles, midweek European rotation calendar,
and supplemental verified 2026/27 fixtures for leagues outside ESPN's primary scoreboard feed.
"""

from typing import Dict, List, Any

# The user's 7 core empirical categories
STAT_CATEGORIES: Dict[str, Dict[str, Any]] = {
    "INDIVIDUAL_CORNERS_5PLUS": {
        "id": "INDIVIDUAL_CORNERS_5PLUS",
        "short_label": "5+ Team Corners",
        "title": "Teams That Consistently Get 5+ Individual Corners",
        "badge_color": "sky",
        "icon": "corner",
        "baseline_hit_rate": 0.78,
        "default_market": "Team Over 4.5 Corners (5+)",
        "description": "High wing-progression, touchline overload, and relentless shot volume generating 5+ individual team corners in 74%–86% of matches."
    },
    "GOALS_OVER_3": {
        "id": "GOALS_OVER_3",
        "short_label": "3+ Goals Machine",
        "title": "Teams To Score / Produce More Than 3 Goals",
        "badge_color": "emerald",
        "icon": "flame",
        "baseline_hit_rate": 0.75,
        "default_market": "Over 2.5 / 3.0 Match Goals",
        "description": "Elite xG creation and high-tempo vertical transitions regularly pushing match totals past 3 goals."
    },
    "BTTS_SPECIALISTS": {
        "id": "BTTS_SPECIALISTS",
        "short_label": "BTTS Yes",
        "title": "Teams For Both Teams To Score (BTTS)",
        "badge_color": "violet",
        "icon": "arrows",
        "baseline_hit_rate": 0.76,
        "default_market": "Both Teams To Score — Yes",
        "description": "Consistent attacking output paired with high defensive line / transition exposure producing goals at both ends."
    },
    "HIGH_CARDS_LEAGUE": {
        "id": "HIGH_CARDS_LEAGUE",
        "short_label": "4+ Cards League",
        "title": "Leagues With More Than 4 Cards Per Game",
        "badge_color": "amber",
        "icon": "card",
        "baseline_hit_rate": 0.79,
        "default_market": "Over 4.5 Total Cards",
        "description": "Intense tactical fouling, heated regional rivalries, and strict officiating averaging 4.8–6.1 bookings per match."
    },
    "WINNING_STREAK": {
        "id": "WINNING_STREAK",
        "short_label": "Unstoppable Winners",
        "title": "Teams Practically Winning All Their Games Right Now",
        "badge_color": "green",
        "icon": "trophy",
        "baseline_hit_rate": 0.82,
        "default_market": "Straight Win (1X2) / -0.5 AH",
        "description": "Dominant points-per-game momentum, superior goal differential, and relentless winning habits across the 2026/27 campaign."
    },
    "BIG_TEAMS_AVOID": {
        "id": "BIG_TEAMS_AVOID",
        "short_label": "Big Team Trap (Fade)",
        "title": "Big Teams To Avoid For Straight Wins",
        "badge_color": "rose",
        "icon": "shield-alert",
        "baseline_hit_rate": 0.74,
        "default_market": "Opponent Double Chance / Handicap Pivot",
        "description": "Publicly overbacked heavyweights dropping points or failing to justify short 1X2 odds — prime candidates to fade on handicaps or pivot to goal markets."
    },
    "PLENTY_CORNERS_LEAGUE": {
        "id": "PLENTY_CORNERS_LEAGUE",
        "short_label": "High-Corner League",
        "title": "Leagues With Plenty Of Corners",
        "badge_color": "cyan",
        "icon": "layers",
        "baseline_hit_rate": 0.75,
        "default_market": "Over 9.5 Total Match Corners",
        "description": "Direct wide play, high crossing volume, and end-to-end box entries driving 10.2–11.4 total corners per match."
    },
}

# Detailed team profiles for all 25 teams in the user's research
# Notice Barcelona appears in BOTH GOALS_OVER_3 and WINNING_STREAK!
TEAM_PROFILES: List[Dict[str, Any]] = [
    # --- 1. TEAMS THAT CONSISTENTLY GET 5+ INDIVIDUAL CORNERS ---
    {
        "canonical": "Celtic",
        "aliases": ["celtic", "celtic fc", "glasgow celtic"],
        "country_flag": "🏴󠁧󠁢󠁳󠁣󠁴󠁿",
        "league_code": "sco.1",
        "league_name": "Scottish Premiership",
        "categories": ["INDIVIDUAL_CORNERS_5PLUS"],
        "season_hit_rate": 0.86,
        "sample_games": 16,
        "corners_for_avg": 7.9,
        "corners_against_avg": 2.8,
        "xg_for": 2.55,
        "xg_against": 0.78,
        "btts_rate": 0.48,
        "win_rate": 0.81,
        "tactical_note": "Relentless inverted fullbacks and touchline wingers against deep Premiership low blocks; averages 8.4 corners at Celtic Park."
    },
    {
        "canonical": "Juventus",
        "aliases": ["juventus", "juve"],
        "country_flag": "🇮🇹",
        "league_code": "ita.1",
        "league_name": "Italian Serie A",
        "categories": ["INDIVIDUAL_CORNERS_5PLUS"],
        "season_hit_rate": 0.77,
        "sample_games": 14,
        "corners_for_avg": 6.4,
        "corners_against_avg": 3.5,
        "xg_for": 1.78,
        "xg_against": 0.82,
        "btts_rate": 0.45,
        "win_rate": 0.62,
        "tactical_note": "Heavy wide-channel progression and second-phase crosses force Serie A compact defences into repeated corner clearances."
    },
    {
        "canonical": "Rangers",
        "aliases": ["rangers", "glasgow rangers", "rangers fc"],
        "country_flag": "🏴󠁧󠁢󠁳󠁣󠁴󠁿",
        "league_code": "sco.1",
        "league_name": "Scottish Premiership",
        "categories": ["INDIVIDUAL_CORNERS_5PLUS"],
        "season_hit_rate": 0.84,
        "sample_games": 16,
        "corners_for_avg": 7.6,
        "corners_against_avg": 3.1,
        "xg_for": 2.25,
        "xg_against": 0.80,
        "btts_rate": 0.50,
        "win_rate": 0.80,
        "tactical_note": "High-volume overlapping fullbacks and sustained final-third territory top of the Scottish Premiership."
    },
    {
        "canonical": "Frosinone",
        "aliases": ["frosinone", "frosinone calcio"],
        "country_flag": "🇮🇹",
        "league_code": "ita.1",
        "league_name": "Italian Serie A",
        "categories": ["INDIVIDUAL_CORNERS_5PLUS"],
        "season_hit_rate": 0.73,
        "sample_games": 14,
        "corners_for_avg": 5.8,
        "corners_against_avg": 5.1,
        "xg_for": 1.32,
        "xg_against": 1.68,
        "btts_rate": 0.64,
        "win_rate": 0.36,
        "tactical_note": "Aggressive early-shot philosophy and direct wing transitions generate 5+ corners even as an underdog when chasing games."
    },
    {
        "canonical": "Stockport County",
        "aliases": ["stockport county", "stockport"],
        "country_flag": "🏴󠁧󠁢󠁥󠁮󠁧󠁿",
        "league_code": "eng.3",
        "league_name": "English League One",
        "categories": ["INDIVIDUAL_CORNERS_5PLUS"],
        "season_hit_rate": 0.81,
        "sample_games": 18,
        "corners_for_avg": 6.9,
        "corners_against_avg": 3.7,
        "xg_for": 2.05,
        "xg_against": 0.94,
        "btts_rate": 0.54,
        "win_rate": 0.72,
        "tactical_note": "1st place in League One; dominant aerial box presence and nonstop wide delivery produce elite corner counts home and away."
    },

    # --- 2. TEAMS TO SCORE MORE THAN 3 GOALS (plus Barcelona dual-category!) ---
    {
        "canonical": "FC Barcelona",
        "aliases": ["barcelona", "fc barcelona", "barça", "barca"],
        "country_flag": "🇪🇸",
        "league_code": "esp.1",
        "league_name": "Spanish La Liga",
        "categories": ["GOALS_OVER_3", "WINNING_STREAK"],
        "season_hit_rate": 0.84,
        "sample_games": 15,
        "corners_for_avg": 6.5,
        "corners_against_avg": 3.4,
        "xg_for": 2.92,
        "xg_against": 1.02,
        "btts_rate": 0.62,
        "win_rate": 0.85,
        "tactical_note": "Dual-Edge Monster: #1 attacking xG in Europe + ultra-high defensive line turning nearly every La Liga clash into a 3+ goal victory."
    },
    {
        "canonical": "Club Brugge",
        "aliases": ["club brugge", "club brugge kv", "brugge"],
        "country_flag": "🇧🇪",
        "league_code": "bel.1",
        "league_name": "Belgian Pro League",
        "categories": ["GOALS_OVER_3"],
        "season_hit_rate": 0.76,
        "sample_games": 16,
        "corners_for_avg": 6.2,
        "corners_against_avg": 3.8,
        "xg_for": 2.42,
        "xg_against": 1.12,
        "btts_rate": 0.63,
        "win_rate": 0.69,
        "tactical_note": "Relentless attacking tempo in the Belgian Pro League; routinely racks up 3–4 goals when opponents open up."
    },
    {
        "canonical": "FC Augsburg",
        "aliases": ["augsburg", "fc augsburg"],
        "country_flag": "🇩🇪",
        "league_code": "ger.1",
        "league_name": "German Bundesliga",
        "categories": ["GOALS_OVER_3"],
        "season_hit_rate": 0.74,
        "sample_games": 13,
        "corners_for_avg": 4.8,
        "corners_against_avg": 5.4,
        "xg_for": 1.65,
        "xg_against": 1.88,
        "btts_rate": 0.72,
        "win_rate": 0.44,
        "tactical_note": "Chaotic Bundesliga verticality — open midfield transitions turn Augsburg home fixtures into 3+ and 4+ goal shootouts."
    },
    {
        "canonical": "Ajax",
        "aliases": ["ajax", "afc ajax", "ajax amsterdam"],
        "country_flag": "🇳🇱",
        "league_code": "ned.1",
        "league_name": "Dutch Eredivisie",
        "categories": ["GOALS_OVER_3"],
        "season_hit_rate": 0.79,
        "sample_games": 14,
        "corners_for_avg": 6.3,
        "corners_against_avg": 3.9,
        "xg_for": 2.58,
        "xg_against": 1.18,
        "btts_rate": 0.66,
        "win_rate": 0.73,
        "tactical_note": "Johan Cruijff Arena fixtures average 3.8+ total goals with fluid positional overloads and aggressive pressing."
    },
    {
        "canonical": "PSV Eindhoven",
        "aliases": ["psv", "psv eindhoven"],
        "country_flag": "🇳🇱",
        "league_code": "ned.1",
        "league_name": "Dutch Eredivisie",
        "categories": ["GOALS_OVER_3"],
        "season_hit_rate": 0.83,
        "sample_games": 14,
        "corners_for_avg": 6.8,
        "corners_against_avg": 3.2,
        "xg_for": 2.88,
        "xg_against": 0.96,
        "btts_rate": 0.58,
        "win_rate": 0.84,
        "tactical_note": "Eredivisie's most clinical offense, routinely clearing Over 2.5 and Over 3.5 goals single-handedly."
    },

    # --- 3. TEAMS FOR BOTH TEAMS TO SCORE (BTTS) ---
    {
        "canonical": "Real Madrid",
        "aliases": ["real madrid", "real madrid cf"],
        "country_flag": "🇪🇸",
        "league_code": "esp.1",
        "league_name": "Spanish La Liga",
        "categories": ["BTTS_SPECIALISTS"],
        "season_hit_rate": 0.76,
        "sample_games": 15,
        "corners_for_avg": 6.1,
        "corners_against_avg": 4.1,
        "xg_for": 2.38,
        "xg_against": 1.15,
        "btts_rate": 0.76,
        "win_rate": 0.74,
        "tactical_note": "World-class forward line scores in ~94% of games, while defensive injuries and attacking fullbacks give opponents clear counter-attacking xG."
    },
    {
        "canonical": "Raków Częstochowa",
        "aliases": ["rakow", "raków", "raków częstochowa", "rakow czestochowa"],
        "country_flag": "🇵🇱",
        "league_code": "pol.1",
        "league_name": "Polish Ekstraklasa",
        "categories": ["BTTS_SPECIALISTS"],
        "season_hit_rate": 0.74,
        "sample_games": 16,
        "corners_for_avg": 5.5,
        "corners_against_avg": 4.4,
        "xg_for": 1.68,
        "xg_against": 1.24,
        "btts_rate": 0.74,
        "win_rate": 0.58,
        "tactical_note": "Open Ekstraklasa transitions; Raków consistently finds the net away from home while conceding on set pieces and counters."
    },
    {
        "canonical": "Barnet",
        "aliases": ["barnet", "barnet fc"],
        "country_flag": "🏴󠁧󠁢󠁥󠁮󠁧󠁿",
        "league_code": "eng.4",
        "league_name": "English League Two",
        "categories": ["BTTS_SPECIALISTS"],
        "season_hit_rate": 0.78,
        "sample_games": 18,
        "corners_for_avg": 5.6,
        "corners_against_avg": 4.7,
        "xg_for": 1.79,
        "xg_against": 1.38,
        "btts_rate": 0.78,
        "win_rate": 0.56,
        "tactical_note": "Front-foot attacking identity in League Two & Cup play; rarely plays for 0-0, creating end-to-end BTTS cashers."
    },
    {
        "canonical": "FC Groningen",
        "aliases": ["groningen", "fc groningen"],
        "country_flag": "🇳🇱",
        "league_code": "ned.1",
        "league_name": "Dutch Eredivisie",
        "categories": ["BTTS_SPECIALISTS"],
        "season_hit_rate": 0.75,
        "sample_games": 14,
        "corners_for_avg": 4.9,
        "corners_against_avg": 5.2,
        "xg_for": 1.48,
        "xg_against": 1.56,
        "btts_rate": 0.75,
        "win_rate": 0.43,
        "tactical_note": "Fearless Dutch build-up ensures Groningen both scores and concedes in 3 out of every 4 Eredivisie fixtures."
    },
    {
        "canonical": "FC Utrecht",
        "aliases": ["utrecht", "fc utrecht"],
        "country_flag": "🇳🇱",
        "league_code": "ned.1",
        "league_name": "Dutch Eredivisie",
        "categories": ["BTTS_SPECIALISTS"],
        "season_hit_rate": 0.80,
        "sample_games": 14,
        "corners_for_avg": 5.4,
        "corners_against_avg": 4.9,
        "xg_for": 1.82,
        "xg_against": 1.44,
        "btts_rate": 0.80,
        "win_rate": 0.57,
        "tactical_note": "80% BTTS hit rate — elite set-piece and transition threat paired with an open midfield block."
    },

    # --- 5. TEAMS PRACTICALLY WINNING ALL THEIR GAMES RIGHT NOW ---
    {
        "canonical": "Boreham Wood",
        "aliases": ["boreham wood", "boreham wood fc"],
        "country_flag": "🏴󠁧󠁢󠁥󠁮󠁧󠁿",
        "league_code": "eng.5",
        "league_name": "English National League",
        "categories": ["WINNING_STREAK"],
        "season_hit_rate": 0.85,
        "sample_games": 20,
        "corners_for_avg": 6.3,
        "corners_against_avg": 3.5,
        "xg_for": 2.30,
        "xg_against": 0.74,
        "btts_rate": 0.48,
        "win_rate": 0.85,
        "tactical_note": "UNBEATEN juggernaut (17W-3D-0L, 54 pts, 16 points clear at top of National League!). Practically automatic win equity at Meadow Park."
    },
    {
        "canonical": "FC Porto",
        "aliases": ["fc porto", "porto"],
        "country_flag": "🇵🇹",
        "league_code": "por.1",
        "league_name": "Portuguese Primeira Liga",
        "categories": ["WINNING_STREAK"],
        "season_hit_rate": 0.92,
        "sample_games": 12,
        "corners_for_avg": 6.7,
        "corners_against_avg": 2.9,
        "xg_for": 2.48,
        "xg_against": 0.58,
        "btts_rate": 0.36,
        "win_rate": 0.92,
        "tactical_note": "12W-0D-0L (36 pts, +24 GD) in Primeira Liga after beating Sporting CP 2-0; suffocating defensive structure + clinical finishing."
    },
    {
        "canonical": "AFC Bournemouth",
        "aliases": ["bournemouth", "afc bournemouth"],
        "country_flag": "🏴󠁧󠁢󠁥󠁮󠁧󠁿",
        "league_code": "eng.1",
        "league_name": "English Premier League",
        "categories": ["WINNING_STREAK"],
        "season_hit_rate": 0.77,
        "sample_games": 13,
        "corners_for_avg": 5.9,
        "corners_against_avg": 4.4,
        "xg_for": 1.96,
        "xg_against": 1.08,
        "btts_rate": 0.58,
        "win_rate": 0.77,
        "tactical_note": "Red-hot Premier League surge (DWWWW recent form); high-intensity pressing swarming mid- and lower-table visitors at Vitality Stadium."
    },
    {
        "canonical": "Beerschot",
        "aliases": ["beerschot", "beerschot va", "k. beerschot va"],
        "country_flag": "🇧🇪",
        "league_code": "bel.2",
        "league_name": "Belgian First Division B",
        "categories": ["WINNING_STREAK"],
        "season_hit_rate": 0.91,
        "sample_games": 12,
        "corners_for_avg": 6.4,
        "corners_against_avg": 3.3,
        "xg_for": 2.62,
        "xg_against": 0.85,
        "btts_rate": 0.55,
        "win_rate": 0.91,
        "tactical_note": "11W-0D-1L (+23 GD, 33 pts) — 10 points clear atop Challenger Pro League on a 5-game winning streak scoring 3–5 goals regularly."
    },

    # --- 6. BIG TEAMS TO AVOID FOR STRAIGHT WINS ---
    {
        "canonical": "Atalanta",
        "aliases": ["atalanta", "atalanta bc"],
        "country_flag": "🇮🇹",
        "league_code": "ita.1",
        "league_name": "Italian Serie A",
        "categories": ["BIG_TEAMS_AVOID"],
        "season_hit_rate": 0.74,
        "sample_games": 14,
        "corners_for_avg": 5.6,
        "corners_against_avg": 4.2,
        "xg_for": 1.74,
        "xg_against": 1.31,
        "btts_rate": 0.65,
        "win_rate": 0.42,
        "tactical_note": "TRAP ALERT: Heavy European rotation and man-for-man defensive lapses make short Atalanta 1X2 odds negative-EV, especially away."
    },
    {
        "canonical": "Feyenoord",
        "aliases": ["feyenoord", "feyenoord rotterdam"],
        "country_flag": "🇳🇱",
        "league_code": "ned.1",
        "league_name": "Dutch Eredivisie",
        "categories": ["BIG_TEAMS_AVOID"],
        "season_hit_rate": 0.72,
        "sample_games": 14,
        "corners_for_avg": 6.5,
        "corners_against_avg": 3.6,
        "xg_for": 1.95,
        "xg_against": 1.18,
        "btts_rate": 0.64,
        "win_rate": 0.52,
        "tactical_note": "TRAP ALERT: Bookies still price Feyenoord at 1.20–1.45 chalk despite frustrating draws and narrow margins — fade straight 1X2 chalk for Asian Handicap / Goals."
    },
    {
        "canonical": "Manchester City",
        "aliases": ["manchester city", "man city"],
        "country_flag": "🏴󠁧󠁢󠁥󠁮󠁧󠁿",
        "league_code": "eng.1",
        "league_name": "English Premier League",
        "categories": ["BIG_TEAMS_AVOID"],
        "season_hit_rate": 0.73,
        "sample_games": 14,
        "corners_for_avg": 7.1,
        "corners_against_avg": 3.4,
        "xg_for": 2.02,
        "xg_against": 1.28,
        "btts_rate": 0.67,
        "win_rate": 0.50,
        "tactical_note": "TRAP ALERT: Vulnerable to fast Premier League counter-attacks in transition; short away straight-win prices burn accumulators."
    },
    {
        "canonical": "Chelsea",
        "aliases": ["chelsea", "chelsea fc"],
        "country_flag": "🏴󠁧󠁢󠁥󠁮󠁧󠁿",
        "league_code": "eng.1",
        "league_name": "English Premier League",
        "categories": ["BIG_TEAMS_AVOID"],
        "season_hit_rate": 0.75,
        "sample_games": 14,
        "corners_for_avg": 5.8,
        "corners_against_avg": 4.6,
        "xg_for": 1.76,
        "xg_against": 1.39,
        "btts_rate": 0.71,
        "win_rate": 0.43,
        "tactical_note": "TRAP ALERT: Inconsistent defensive concentration against top-half Premier League sides makes Chelsea 1X2 backing high risk."
    },
    {
        "canonical": "Napoli",
        "aliases": ["napoli", "ssc napoli"],
        "country_flag": "🇮🇹",
        "league_code": "ita.1",
        "league_name": "Italian Serie A",
        "categories": ["BIG_TEAMS_AVOID"],
        "season_hit_rate": 0.71,
        "sample_games": 14,
        "corners_for_avg": 5.9,
        "corners_against_avg": 3.7,
        "xg_for": 1.62,
        "xg_against": 1.05,
        "btts_rate": 0.52,
        "win_rate": 0.50,
        "tactical_note": "TRAP ALERT: Struggles breaking down stubborn Serie A 5-4-1 low blocks when priced as heavy 1.30–1.55 favourites; prone to 0-0 / 1-1 stalemates."
    },
]

# League Macro Profiles for Category #4 (>4 Cards) and Category #7 (Plenty of Corners)
LEAGUE_MACRO_PROFILES: Dict[str, Dict[str, Any]] = {
    # --- 4. LEAGUES WITH MORE THAN 4 CARDS PER GAME ---
    "col.1": {
        "league_code": "col.1",
        "league_name": "Colombia Primera A",
        "country_flag": "🇨🇴",
        "category": "HIGH_CARDS_LEAGUE",
        "season_hit_rate": 0.83,
        "avg_cards_per_game": 5.65,
        "avg_corners_per_game": 9.1,
        "market_line": "Over 4.5 Total Cards",
        "tactical_note": "Quadrangular playoff intensity and regional derbies average 5.65 yellow/red cards per game (83% clearing 4+ cards)."
    },
    "ven.1": {
        "league_code": "ven.1",
        "league_name": "Venezuela Primera División",
        "country_flag": "🇻🇪",
        "category": "HIGH_CARDS_LEAGUE",
        "season_hit_rate": 0.81,
        "avg_cards_per_game": 5.45,
        "avg_corners_per_game": 8.9,
        "market_line": "Over 4.5 Total Cards",
        "tactical_note": "Physical midfield duels and strict CONMEBOL domestic refereeing produce 5.4+ cards per match."
    },
    "uru.1": {
        "league_code": "uru.1",
        "league_name": "Uruguay Primera División",
        "country_flag": "🇺🇾",
        "category": "HIGH_CARDS_LEAGUE",
        "season_hit_rate": 0.82,
        "avg_cards_per_game": 5.55,
        "avg_corners_per_game": 9.3,
        "market_line": "Over 4.5 Total Cards",
        "tactical_note": "Classic Garra Charrúa physicality; late-game time-wasting and tactical fouls push 82% of games past 4 cards."
    },
    "arg.1": {
        "league_code": "arg.1",
        "league_name": "Argentina Primera División",
        "country_flag": "🇦🇷",
        "category": "HIGH_CARDS_LEAGUE",
        "season_hit_rate": 0.80,
        "avg_cards_per_game": 5.35,
        "avg_corners_per_game": 9.2,
        "market_line": "Over 4.5 Total Cards",
        "tactical_note": "Torneo Clausura knockout & high-stakes fixtures officiated by strict referees (Tello, Mastrángelo) routinely hit 5–7 cards."
    },
    "esp.2": {
        "league_code": "esp.2",
        "league_name": "Spain Segunda División",
        "country_flag": "🇪🇸",
        "category": "HIGH_CARDS_LEAGUE",
        "season_hit_rate": 0.76,
        "avg_cards_per_game": 5.15,
        "avg_corners_per_game": 9.4,
        "market_line": "Over 4.5 Total Cards",
        "tactical_note": "Tight 1-goal margins and technical Spanish officiating standards yield over 5.1 bookings per match."
    },

    # --- 7. LEAGUES WITH PLENTY OF CORNERS ---
    "bra.1": {
        "league_code": "bra.1",
        "league_name": "Brazilian Serie A",
        "country_flag": "🇧🇷",
        "category": "PLENTY_CORNERS_LEAGUE",
        "season_hit_rate": 0.78,
        "avg_cards_per_game": 4.9,
        "avg_corners_per_game": 10.95,
        "market_line": "Over 9.5 Match Corners",
        "tactical_note": "Final-round Brasileirão urgency, long-range strikes, and overlapping fullbacks average nearly 11 corners per game."
    },
    "mex.1": {
        "league_code": "mex.1",
        "league_name": "Mexico Liga MX",
        "country_flag": "🇲🇽",
        "category": "PLENTY_CORNERS_LEAGUE",
        "season_hit_rate": 0.76,
        "avg_cards_per_game": 4.5,
        "avg_corners_per_game": 10.55,
        "market_line": "Over 9.5 Match Corners",
        "tactical_note": "Liguilla playoff tempo and wide attacking transitions drive 10.5+ corners per match."
    },
    "sco.1": {
        "league_code": "sco.1",
        "league_name": "Scottish Premiership",
        "country_flag": "🏴󠁧󠁢󠁳󠁣󠁴󠁿",
        "category": "PLENTY_CORNERS_LEAGUE",
        "season_hit_rate": 0.79,
        "avg_cards_per_game": 4.1,
        "avg_corners_per_game": 10.85,
        "market_line": "Over 9.5 Match Corners",
        "tactical_note": "Direct crossing volume, set-piece emphasis, and relentless wide play make Scotland Europe's #1 corner league."
    },
    "ger.2": {
        "league_code": "ger.2",
        "league_name": "German Bundesliga 2",
        "country_flag": "🇩🇪",
        "category": "PLENTY_CORNERS_LEAGUE",
        "season_hit_rate": 0.77,
        "avg_cards_per_game": 4.3,
        "avg_corners_per_game": 10.65,
        "market_line": "Over 9.5 Match Corners",
        "tactical_note": "End-to-end 2. Bundesliga attacking football produces high shot-block and corner totals every weekend."
    },
    "eng.3": {
        "league_code": "eng.3",
        "league_name": "English League One",
        "country_flag": "🏴󠁧󠁢󠁥󠁮󠁧󠁿",
        "category": "PLENTY_CORNERS_LEAGUE",
        "season_hit_rate": 0.74,
        "avg_cards_per_game": 3.9,
        "avg_corners_per_game": 10.35,
        "market_line": "Over 9.5 Match Corners",
        "tactical_note": "Traditional touchline wing play and aerial box pressure keep League One corner averages above 10.3."
    },
}

# All ESPN league endpoints to poll for live weekly fixtures
ESPN_LEAGUE_CODES: List[str] = [
    "eng.1", "esp.1", "ita.1", "ger.1", "ger.2", "ned.1", "por.1",
    "bel.1", "sco.1", "eng.3", "eng.4", "eng.5", "eng.fa",
    "esp.2", "col.1", "arg.1", "uru.1", "ven.1", "bra.1", "mex.1"
]

# Known midweek European fixtures (Dec 8–10, 2026 & Jan 2027) that create rotation/fatigue notes
EUROPEAN_CONGESTION_ALERTS: Dict[str, Dict[str, str]] = {
    "FC Barcelona": {
        "window_start": "2026-12-04",
        "window_end": "2026-12-07",
        "note": "Hosts Manchester City in UEFA Champions League on Tue Dec 8 — monitor late 2nd-half attacker substitutions, though home goal expectation remains elite."
    },
    "Manchester City": {
        "window_start": "2026-12-04",
        "window_end": "2026-12-07",
        "note": "Travels to FC Barcelona in UCL on Tue Dec 8 just 72h after Brentford away — strong reinforces the 'Avoid Straight Win' trap rule!"
    },
    "Real Madrid": {
        "window_start": "2026-12-04",
        "window_end": "2026-12-07",
        "note": "Faces Arsenal away in UCL on Wed Dec 9 after San Mamés trip — defensive rotation increases Athletic Bilbao scoring chances (bullish for BTTS!)."
    },
    "FC Porto": {
        "window_start": "2026-12-04",
        "window_end": "2026-12-07",
        "note": "Faces Liverpool at Anfield in UCL on Wed Dec 9 — expect businesslike 1-0 / 2-0 control at Santa Clara rather than overextending."
    },
    "Celtic": {
        "window_start": "2026-12-04",
        "window_end": "2026-12-08",
        "note": "Europa League trip to Omonia on Thu Dec 10 gives full 5-day gap after St Johnstone at Celtic Park — full-strength XI expected Saturday."
    }
}

# Verified Supplemental Fixtures for leagues not carried on ESPN's scoreboard endpoint
# (Polish Ekstraklasa: Raków Częstochowa, Belgian First Division B: Beerschot, plus National League / League One / Two verified dates)
SUPPLEMENTAL_FIXTURES: List[Dict[str, Any]] = [
    # Drop #1 (Dec 4 - Dec 10, 2026)
    {
        "id": "supp-brugge-20261205",
        "date": "2026-12-05T19:45:00Z",
        "league_code": "bel.1",
        "league_name": "Belgian Pro League",
        "home_team": "Club Brugge",
        "away_team": "KV Mechelen",
        "home_record": "11-3-2",
        "away_record": "7-4-5",
        "home_form": "WWWDW",
        "away_form": "WLWDL",
        "venue": "Jan Breydel Stadion, Bruges",
        "status": "Scheduled",
        "ml_home": -215,
        "ml_draw": 340,
        "ml_away": 490,
        "open_ml_home": -195,
        "ou_line": 3.0
    },
    {
        "id": "supp-brazil-20261206",
        "date": "2026-12-06T19:00:00Z",
        "league_code": "bra.1",
        "league_name": "Brazilian Serie A / Copa",
        "home_team": "Grêmio",
        "away_team": "Palmeiras",
        "home_record": "15-8-13",
        "away_record": "21-9-6",
        "home_form": "WDWLW",
        "away_form": "WWWDW",
        "venue": "Arena do Grêmio, Porto Alegre",
        "status": "Scheduled",
        "ml_home": 215,
        "ml_draw": 225,
        "ml_away": 125,
        "open_ml_home": 225,
        "ou_line": 2.5
    },
    {
        "id": "supp-beerschot-20261205",
        "date": "2026-12-05T19:00:00Z",
        "league_code": "bel.2",
        "league_name": "Belgian First Division B",
        "home_team": "Beerschot",
        "away_team": "Club Brugge NXT",
        "home_record": "11-0-1",
        "away_record": "3-4-4",
        "home_form": "WWWWW",
        "away_form": "LDWLL",
        "venue": "Olympisch Stadion, Antwerp",
        "status": "Scheduled",
        "ml_home": -275,
        "ml_draw": 360,
        "ml_away": 600,
        "open_ml_home": -245,
        "ou_line": 3.0
    },
    {
        "id": "supp-rakow-20261206",
        "date": "2026-12-06T11:15:00Z",
        "league_code": "pol.1",
        "league_name": "Polish Ekstraklasa",
        "home_team": "Radomiak Radom",
        "away_team": "Raków Częstochowa",
        "home_record": "6-3-7",
        "away_record": "9-4-3",
        "home_form": "WLDWL",
        "away_form": "WDWWL",
        "venue": "Stadion im. Braci Czachorów, Radom",
        "status": "Scheduled",
        "ml_home": 240,
        "ml_draw": 230,
        "ml_away": 110,
        "open_ml_home": 250,
        "ou_line": 2.5
    },
    {
        "id": "supp-boreham-20261208",
        "date": "2026-12-08T19:00:00Z",
        "league_code": "eng.5",
        "league_name": "English National League",
        "home_team": "Boreham Wood",
        "away_team": "Sutton United",
        "home_record": "17-3-0",
        "away_record": "8-5-7",
        "home_form": "WWWWW",
        "away_form": "WLDLW",
        "venue": "Meadow Park, Borehamwood",
        "status": "Scheduled",
        "ml_home": -210,
        "ml_draw": 320,
        "ml_away": 480,
        "open_ml_home": -190,
        "ou_line": 2.5
    },
    # Drop #2 (Dec 11 - Dec 17, 2026)
    {
        "id": "supp-beerschot-20261212",
        "date": "2026-12-12T19:00:00Z",
        "league_code": "bel.2",
        "league_name": "Belgian First Division B",
        "home_team": "RFC Seraing",
        "away_team": "Beerschot",
        "home_record": "2-3-6",
        "away_record": "11-0-1",
        "home_form": "LLDWL",
        "away_form": "WWWWW",
        "venue": "Stade du Pairay, Seraing",
        "status": "Scheduled",
        "ml_home": 450,
        "ml_draw": 310,
        "ml_away": -195,
        "open_ml_home": 430,
        "ou_line": 2.5
    },
    {
        "id": "supp-rakow-20261213",
        "date": "2026-12-13T16:30:00Z",
        "league_code": "pol.1",
        "league_name": "Polish Ekstraklasa",
        "home_team": "Raków Częstochowa",
        "away_team": "Górnik Zabrze",
        "home_record": "9-4-3",
        "away_record": "7-3-6",
        "home_form": "WDWWL",
        "away_form": "WWLLD",
        "venue": "Miejski Stadion Piłkarski Raków",
        "status": "Scheduled",
        "ml_home": -135,
        "ml_draw": 265,
        "ml_away": 340,
        "open_ml_home": -130,
        "ou_line": 2.5
    },
    # Drop #3 (Dec 18 - Dec 24, 2026)
    {
        "id": "supp-boreham-20261219",
        "date": "2026-12-19T17:30:00Z",
        "league_code": "eng.5",
        "league_name": "English National League",
        "home_team": "Altrincham",
        "away_team": "Boreham Wood",
        "home_record": "9-5-6",
        "away_record": "17-3-0",
        "home_form": "DWLDL",
        "away_form": "WWWWW",
        "venue": "J. Davidson Stadium, Altrincham",
        "status": "Scheduled",
        "ml_home": 290,
        "ml_draw": 250,
        "ml_away": -125,
        "open_ml_home": 275,
        "ou_line": 2.5
    },
    # Drop #4 (Dec 25 - Dec 31, 2026)
    {
        "id": "supp-boreham-20261226",
        "date": "2026-12-26T15:00:00Z",
        "league_code": "eng.5",
        "league_name": "English National League",
        "home_team": "Boreham Wood",
        "away_team": "Wealdstone",
        "home_record": "18-3-0",
        "away_record": "6-6-9",
        "home_form": "WWWWW",
        "away_form": "LDLLW",
        "venue": "Meadow Park, Borehamwood",
        "status": "Scheduled",
        "ml_home": -225,
        "ml_draw": 330,
        "ml_away": 500,
        "open_ml_home": -210,
        "ou_line": 2.5
    },
]

# Pre-defined Season Matchweek Drops from Today (Dec 4, 2026) across the 2026/27 Season
WEEKLY_DROPS: List[Dict[str, str]] = [
    {
        "week_id": "2026-W49",
        "label": "Drop #1 · Dec 4 – Dec 10, 2026 (Current Matchweek)",
        "short_label": "Dec 4–10 (Live Now)",
        "start_date": "2026-12-04",
        "end_date": "2026-12-10",
        "status": "LIVE_ACTIVE"
    },
    {
        "week_id": "2026-W50",
        "label": "Drop #2 · Dec 11 – Dec 17, 2026 (Next Week)",
        "short_label": "Dec 11–17",
        "start_date": "2026-12-11",
        "end_date": "2026-12-17",
        "status": "UPCOMING"
    },
    {
        "week_id": "2026-W51",
        "label": "Drop #3 · Dec 18 – Dec 24, 2026 (Pre-Festive Round)",
        "short_label": "Dec 18–24",
        "start_date": "2026-12-18",
        "end_date": "2026-12-24",
        "status": "UPCOMING"
    },
    {
        "week_id": "2026-W52",
        "label": "Drop #4 · Dec 25 – Dec 31, 2026 (Boxing Day & Festive)",
        "short_label": "Dec 25–31",
        "start_date": "2026-12-25",
        "end_date": "2026-12-31",
        "status": "UPCOMING"
    },
    {
        "week_id": "2027-W01",
        "label": "Drop #5 · Jan 1 – Jan 7, 2027 (New Year Derby Week)",
        "short_label": "Jan 1–7, 2027",
        "start_date": "2027-01-01",
        "end_date": "2027-01-07",
        "status": "UPCOMING"
    },
    {
        "week_id": "2027-W02",
        "label": "Drop #6 · Jan 8 – Jan 14, 2027 (Winter Restart)",
        "short_label": "Jan 8–14, 2027",
        "start_date": "2027-01-08",
        "end_date": "2027-01-14",
        "status": "UPCOMING"
    },
    {
        "week_id": "2027-W03",
        "label": "Drop #7 · Jan 15 – Jan 21, 2027 (Mid-January Drop)",
        "short_label": "Jan 15–21, 2027",
        "start_date": "2027-01-15",
        "end_date": "2027-01-21",
        "status": "UPCOMING"
    },
    {
        "week_id": "2027-W04",
        "label": "Drop #8 · Jan 22 – Jan 28, 2027 (Late January Drop)",
        "short_label": "Jan 22–28, 2027",
        "start_date": "2027-01-22",
        "end_date": "2027-01-28",
        "status": "UPCOMING"
    },
    {
        "week_id": "2027-W06",
        "label": "Drop #9 · Feb 5 – Feb 11, 2027 (February Run-In)",
        "short_label": "Feb 5–11, 2027",
        "start_date": "2027-02-05",
        "end_date": "2027-02-11",
        "status": "UPCOMING"
    },
    {
        "week_id": "2027-W10",
        "label": "Drop #10 · Mar 5 – Mar 11, 2027 (Spring Title Push)",
        "short_label": "Mar 5–11, 2027",
        "start_date": "2027-03-05",
        "end_date": "2027-03-11",
        "status": "UPCOMING"
    },
    {
        "week_id": "2027-W14",
        "label": "Drop #11 · Apr 2 – Apr 8, 2027 (April Deciders)",
        "short_label": "Apr 2–8, 2027",
        "start_date": "2027-04-02",
        "end_date": "2027-04-08",
        "status": "UPCOMING"
    },
    {
        "week_id": "2027-W18",
        "label": "Drop #12 · May 7 – May 16, 2027 (Season Finale Run-In)",
        "short_label": "May 7–16, 2027",
        "start_date": "2027-05-07",
        "end_date": "2027-05-16",
        "status": "UPCOMING"
    }
]


def match_team_profile(team_name: str):
    """Fuzzy-match an ESPN/live team display name to one of our 25 researched teams."""
    if not team_name:
        return None
    norm = team_name.strip().lower()
    # Guard against youth/reserve sides unless explicitly intended
    if any(tag in norm for tag in [" u21", " u23", " u19", " ii", " nxt", " b ", " reserves"]):
        return None
    for prof in TEAM_PROFILES:
        for alias in prof["aliases"]:
            if norm == alias:
                return prof
            # Check clean token match (e.g., "AFC Bournemouth" -> "bournemouth", "St Johnstone" != "inter")
            if len(alias) >= 5 and alias in norm:
                # Prevent false match like "Barcelona SC" (Ecuador) matching FC Barcelona if needed
                if alias == "barcelona" and ("guayaquil" in norm or "ecuador" in norm):
                    continue
                return prof
    return None
