(() => {
  const state = {
    weeks: [],
    categories: {},
    teams: [],
    macroLeagues: [],
    activeWeekId: "2026-W49",
    customStart: null,
    customEnd: null,
    predictions: [],
    categoryCounts: {},
    recentIntel: null,
    selectedCategory: "ALL",
    minProb: 0,
    searchQuery: "",
    currency: "₵",
    bankroll: 1000,
    expandedIds: new Set(),
    intelOpen: true,
    justRefreshed: false,
  };

  const els = {
    weekSelector: document.getElementById("weekSelector"),
    refreshBtn: document.getElementById("refreshBtn"),
    refreshIcon: document.getElementById("refreshIcon"),
    refreshBtnText: document.getElementById("refreshBtnText"),
    activeDropLabel: document.getElementById("activeDropLabel"),
    lastUpdatedLabel: document.getElementById("lastUpdatedLabel"),
    currencySelect: document.getElementById("currencySelect"),
    bankrollInput: document.getElementById("bankrollInput"),
    kpiTotalPicks: document.getElementById("kpiTotalPicks"),
    kpiEliteLocks: document.getElementById("kpiEliteLocks"),
    kpiConfluenceSub: document.getElementById("kpiConfluenceSub"),
    kpiAvgProb: document.getElementById("kpiAvgProb"),
    kpiAvgEvSub: document.getElementById("kpiAvgEvSub"),
    kpiRecentShifts: document.getElementById("kpiRecentShifts"),
    kpiSteamNewsSub: document.getElementById("kpiSteamNewsSub"),
    intelToggleHeader: document.getElementById("intelToggleHeader"),
    intelToggleCaret: document.getElementById("intelToggleCaret"),
    intelChipCount: document.getElementById("intelChipCount"),
    intelMoversGrid: document.getElementById("intelMoversGrid"),
    categoryPills: document.getElementById("categoryPills"),
    searchInput: document.getElementById("searchInput"),
    predictionsContainer: document.getElementById("predictionsContainer"),
    customWeekBtn: document.getElementById("customWeekBtn"),
    customWeekModal: document.getElementById("customWeekModal"),
    customStartDate: document.getElementById("customStartDate"),
    customEndDate: document.getElementById("customEndDate"),
    runCustomWeekBtn: document.getElementById("runCustomWeekBtn"),
    matchLabBtn: document.getElementById("matchLabBtn"),
    matchLabModal: document.getElementById("matchLabModal"),
    labHomeTeam: document.getElementById("labHomeTeam"),
    labAwayTeam: document.getElementById("labAwayTeam"),
    labLeagueCode: document.getElementById("labLeagueCode"),
    labCustomOdds: document.getElementById("labCustomOdds"),
    runLabBtn: document.getElementById("runLabBtn"),
    labResultBox: document.getElementById("labResultBox"),
    rulesModalBtn: document.getElementById("rulesModalBtn"),
    rulesModal: document.getElementById("rulesModal"),
    rulesModalContent: document.getElementById("rulesModalContent"),
  };

  function escapeHtml(str) {
    return String(str || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function formatKickoff(isoStr) {
    if (!isoStr) return "";
    try {
      const d = new Date(isoStr);
      return d.toLocaleString("en-GB", {
        weekday: "short",
        day: "numeric",
        month: "short",
        hour: "2-digit",
        minute: "2-digit",
        timeZone: "UTC",
      }) + " UTC";
    } catch {
      return isoStr;
    }
  }

  function formatTimestamp(isoStr) {
    if (!isoStr) return "--";
    try {
      const d = new Date(isoStr);
      return d.toLocaleTimeString("en-GB", {
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
        timeZone: "UTC",
      }) + " UTC";
    } catch {
      return isoStr;
    }
  }

  function renderFormDots(formStr) {
    if (!formStr) return "";
    const chars = formStr.toUpperCase().split("").filter((c) => ["W", "D", "L"].includes(c)).slice(-5);
    if (!chars.length) return "";
    return `<span class="form-dots">${chars
      .map((c) => `<span class="f-dot f-${c}">${c}</span>`)
      .join("")}</span>`;
  }

  function renderTeamLogo(logoUrl, teamName) {
    const initials = (teamName || "FC")
      .split(" ")
      .map((w) => w[0])
      .join("")
      .slice(0, 2)
      .toUpperCase();
    if (logoUrl) {
      return `<img src="${escapeHtml(logoUrl)}" alt="" class="team-logo" onerror="this.style.display='none';this.nextElementSibling.style.display='inline-flex';" /><span class="team-logo-fallback" style="display:none;">${escapeHtml(initials)}</span>`;
    }
    return `<span class="team-logo-fallback">${escapeHtml(initials)}</span>`;
  }

  async function init() {
    bindEvents();
    const metaResp = await fetch("/api/weeks");
    const meta = await metaResp.json();
    state.weeks = meta.weeks || [];
    state.categories = meta.categories || {};
    state.teams = meta.teams || [];
    state.macroLeagues = meta.macro_leagues || [];

    els.weekSelector.innerHTML = state.weeks
      .map(
        (w) =>
          `<option value="${escapeHtml(w.week_id)}" ${
            w.week_id === state.activeWeekId ? "selected" : ""
          }>${escapeHtml(w.label)}</option>`
      )
      .join("");

    populateRulesModal();
    await loadPredictions(false);
  }

  function bindEvents() {
    els.weekSelector.addEventListener("change", async (e) => {
      state.activeWeekId = e.target.value;
      state.customStart = null;
      state.customEnd = null;
      await loadPredictions(false);
    });

    els.refreshBtn.addEventListener("click", async () => {
      await loadPredictions(true);
    });

    els.currencySelect.addEventListener("change", (e) => {
      state.currency = e.target.value;
      renderPredictions();
    });

    els.bankrollInput.addEventListener("input", (e) => {
      const val = parseFloat(e.target.value);
      if (!isNaN(val) && val > 0) {
        state.bankroll = val;
        renderPredictions();
      }
    });

    els.intelToggleHeader.addEventListener("click", () => {
      state.intelOpen = !state.intelOpen;
      els.intelMoversGrid.classList.toggle("collapsed", !state.intelOpen);
      els.intelToggleCaret.textContent = state.intelOpen ? "Hide ▲" : "Show ▼";
    });

    document.querySelectorAll(".prob-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        document.querySelectorAll(".prob-btn").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        state.minProb = parseFloat(btn.dataset.minprob || "0");
        renderPredictions();
      });
    });

    els.searchInput.addEventListener("input", (e) => {
      state.searchQuery = e.target.value.trim().toLowerCase();
      renderPredictions();
    });

    // Modals
    els.customWeekBtn.addEventListener("click", () => els.customWeekModal.classList.add("open"));
    els.matchLabBtn.addEventListener("click", () => els.matchLabModal.classList.add("open"));
    els.rulesModalBtn.addEventListener("click", () => els.rulesModal.classList.add("open"));

    document.querySelectorAll(".close-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const target = document.getElementById(btn.dataset.close);
        if (target) target.classList.remove("open");
      });
    });

    document.querySelectorAll(".modal-backdrop").forEach((backdrop) => {
      backdrop.addEventListener("click", (e) => {
        if (e.target === backdrop) backdrop.classList.remove("open");
      });
    });

    els.runCustomWeekBtn.addEventListener("click", async () => {
      const s = els.customStartDate.value;
      const e = els.customEndDate.value;
      if (!s || !e) return;
      state.customStart = s;
      state.customEnd = e;
      els.customWeekModal.classList.remove("open");
      await loadPredictions(true);
    });

    els.runLabBtn.addEventListener("click", runMatchLab);
  }

  async function loadPredictions(isForceRefresh) {
    els.refreshBtn.disabled = true;
    els.refreshIcon.classList.add("spin");
    els.refreshBtnText.textContent = isForceRefresh
      ? "Scanning Live Odds & News..."
      : "Loading Drop...";

    if (!state.predictions.length) {
      els.predictionsContainer.innerHTML =
        `<div class="empty-state">Polling 20 global football leagues, SportyBet / 1xBet / Betway / Bet365 markets &amp; live news feeds...</div>`;
    }

    try {
      let resp;
      if (isForceRefresh) {
        resp = await fetch("/api/refresh", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            week_id: state.activeWeekId,
            start_date: state.customStart,
            end_date: state.customEnd,
          }),
        });
      } else {
        const params = new URLSearchParams({ week_id: state.activeWeekId });
        if (state.customStart && state.customEnd) {
          params.set("start_date", state.customStart);
          params.set("end_date", state.customEnd);
        }
        resp = await fetch(`/api/predictions?${params.toString()}`);
      }

      const data = await resp.json();
      state.predictions = data.predictions || [];
      state.categoryCounts = data.category_counts || {};
      state.recentIntel = data.recent_hours_intel || {};
      state.justRefreshed = isForceRefresh;

      // Expand #1 pick automatically on first load so user sees deep dive
      if (state.expandedIds.size === 0 && state.predictions.length > 0) {
        state.expandedIds.add(state.predictions[0].event_id);
      }

      els.activeDropLabel.textContent = (data.week && data.week.label) || state.activeWeekId;
      els.lastUpdatedLabel.textContent = formatTimestamp(data.last_updated_utc);

      const k = data.kpis || {};
      els.kpiTotalPicks.textContent = k.total_ranked_picks ?? 0;
      els.kpiEliteLocks.textContent = k.elite_locks_80plus ?? 0;
      els.kpiConfluenceSub.textContent = `${k.double_confluence_count ?? 0} Double-Edge Confluence matches`;
      els.kpiAvgProb.textContent = `${k.avg_win_likelihood_pct ?? 0}%`;
      els.kpiAvgEvSub.textContent = `Avg Value Edge: +${k.avg_positive_ev_pct ?? 0}% EV vs Best Bookie`;

      const ri = state.recentIntel;
      els.kpiRecentShifts.textContent = ri.total_shifts_detected ?? 0;
      els.kpiSteamNewsSub.textContent = `${ri.steam_moves_count ?? 0} odds steam · ${ri.recent_news_alerts_count ?? 0} live news signals`;

      renderIntelMovers();
      renderCategoryPills();
      renderPredictions();
    } catch (err) {
      els.predictionsContainer.innerHTML = `<div class="empty-state">Error fetching live prediction drop: ${escapeHtml(err.message)}</div>`;
    } finally {
      els.refreshBtn.disabled = false;
      els.refreshIcon.classList.remove("spin");
      els.refreshBtnText.textContent = "Refresh Pre-Stake Intel";
      setTimeout(() => {
        state.justRefreshed = false;
      }, 1500);
    }
  }

  function renderIntelMovers() {
    const ri = state.recentIntel || {};
    const movers = ri.top_movers || [];
    els.intelChipCount.textContent = `${movers.length} Key Pre-Stake Alerts`;

    if (!movers.length) {
      els.intelMoversGrid.innerHTML = `<div style="color: var(--text-secondary); font-size: 13px;">No major market steam or injury shocks detected in recent hours — baseline probabilities remain stable.</div>`;
      return;
    }

    els.intelMoversGrid.innerHTML = movers
      .map((m) => {
        const pDelta = m.prob_delta || 0;
        const deltaSign = pDelta > 0 ? `+${pDelta.toFixed(1)}%` : `${pDelta.toFixed(1)}%`;
        const cls = pDelta > 0.2 ? "delta-up" : pDelta < -0.2 ? "delta-down" : "delta-neutral";
        const oddsMove =
          m.odds_delta && Math.abs(m.odds_delta) >= 0.02
            ? ` · ${escapeHtml(m.best_bookmaker)}: ${m.opening_odds.toFixed(2)} → ${m.best_odds.toFixed(2)}`
            : ` · Best: ${escapeHtml(m.best_bookmaker)} @ ${m.best_odds.toFixed(2)}`;
        const reasonText = (m.reasons && m.reasons[0]) || "Line & sentiment verified.";

        return `
          <div class="mover-card" data-jump="${escapeHtml(m.event_id)}">
            <div class="mover-top">
              <span class="mover-match">#${m.rank} ${escapeHtml(m.match)}</span>
              <span class="delta-badge tabular ${cls}">${deltaSign} → ${m.win_likelihood_pct}%</span>
            </div>
            <div class="mover-pick tabular">${escapeHtml(m.pick_short)}${oddsMove}</div>
            <div class="mover-reason">${escapeHtml(reasonText)}</div>
          </div>
        `;
      })
      .join("");

    els.intelMoversGrid.querySelectorAll(".mover-card").forEach((card) => {
      card.addEventListener("click", () => {
        const eid = card.dataset.jump;
        state.selectedCategory = "ALL";
        state.minProb = 0;
        state.searchQuery = "";
        els.searchInput.value = "";
        state.expandedIds.add(eid);
        renderCategoryPills();
        renderPredictions();
        const rowEl = document.getElementById(`pred-${eid}`);
        if (rowEl) {
          rowEl.scrollIntoView({ behavior: "smooth", block: "center" });
          rowEl.classList.add("flash-update");
        }
      });
    });
  }

  function renderCategoryPills() {
    const total = state.predictions.length;
    const pills = [
      { id: "ALL", label: "All Ranked Picks", count: total },
      { id: "WINNING_STREAK", label: "🔥 Unstoppable Winners", count: state.categoryCounts["WINNING_STREAK"] || 0 },
      { id: "INDIVIDUAL_CORNERS_5PLUS", label: "🚩 5+ Team Corners", count: state.categoryCounts["INDIVIDUAL_CORNERS_5PLUS"] || 0 },
      { id: "GOALS_OVER_3", label: "⚽ 3+ Goals Machine", count: state.categoryCounts["GOALS_OVER_3"] || 0 },
      { id: "BTTS_SPECIALISTS", label: "🔁 BTTS (GG)", count: state.categoryCounts["BTTS_SPECIALISTS"] || 0 },
      { id: "HIGH_CARDS_LEAGUE", label: "🟨 4+ Cards Leagues", count: state.categoryCounts["HIGH_CARDS_LEAGUE"] || 0 },
      { id: "BIG_TEAMS_AVOID", label: "⚠️ Big Team Traps (Fade)", count: state.categoryCounts["BIG_TEAMS_AVOID"] || 0 },
      { id: "PLENTY_CORNERS_LEAGUE", label: "📐 High-Corner Leagues", count: state.categoryCounts["PLENTY_CORNERS_LEAGUE"] || 0 },
    ];

    els.categoryPills.innerHTML = pills
      .map(
        (p) => `
        <button class="cat-pill ${state.selectedCategory === p.id ? "active" : ""}" data-cat="${p.id}">
          <span>${escapeHtml(p.label)}</span>
          <span class="cat-count tabular">${p.count}</span>
        </button>
      `
      )
      .join("");

    els.categoryPills.querySelectorAll(".cat-pill").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.selectedCategory = btn.dataset.cat;
        renderCategoryPills();
        renderPredictions();
      });
    });
  }

  function renderPredictionCardHtml(p, isStandalone = false) {
    const isExpanded = isStandalone || state.expandedIds.has(p.event_id);
    const isTrap = p.category_id === "BIG_TEAMS_AVOID";
    const prob = p.win_likelihood_pct;
    const probClass = prob >= 80 ? "prob-high" : prob >= 73 ? "prob-mid" : "prob-base";
    const barColor = prob >= 80 ? "var(--emerald)" : prob >= 73 ? "var(--sky)" : "var(--violet)";

    const pDelta = (p.deltas && p.deltas.prob_delta_since_drop) || 0;
    const deltaHtml =
      Math.abs(pDelta) >= 0.2
        ? `<span class="tabular" style="font-size:10.5px; font-weight:700; color:${
            pDelta > 0 ? "var(--emerald)" : "var(--amber)"
          };">${pDelta > 0 ? "▲ +" : "▼ "}${pDelta.toFixed(1)}% (recent hrs)</span>`
        : `<span style="font-size:10.5px; color:var(--text-muted);">${escapeHtml(p.tier)}</span>`;

    const books = (p.odds && p.odds.books) || {};
    const bestBook = p.odds && p.odds.best_bookmaker;
    const bookOrder = ["SportyBet", "1xBet", "Betway", "Bet365"];

    const stakeCash = Math.round((state.bankroll * (p.kelly_stake_pct || 1.0)) / 100);

    const bd = p.breakdown || {};
    const headlines = (p.sentiment && p.sentiment.headlines) || [];

    return `
      <article id="pred-${escapeHtml(p.event_id)}" class="pred-card tier-${escapeHtml(p.tier_code)} ${
      isTrap ? "is-trap" : ""
    } ${isExpanded ? "expanded" : ""} ${state.justRefreshed ? "flash-update" : ""}">
        <div class="pred-main" data-toggle="${escapeHtml(p.event_id)}">
          <!-- Col 1: Rank & Win Likelihood -->
          <div class="pred-rank-col">
            <div class="rank-num tabular">RANK #${p.rank}</div>
            <div class="prob-big tabular ${probClass}">${prob.toFixed(1)}%</div>
            <div class="prob-bar-track">
              <div class="prob-bar-fill" style="width:${Math.min(100, prob)}%; background:${barColor};"></div>
            </div>
            ${deltaHtml}
          </div>

          <!-- Col 2: Match, Records & Form -->
          <div class="pred-match-col">
            <div class="match-meta-row">
              <span class="league-tag">${escapeHtml(p.league_name)}</span>
              <span>•</span>
              <span class="tabular">${escapeHtml(formatKickoff(p.kickoff_utc))}</span>
              ${
                p.has_confluence
                  ? `<span class="confluence-badge">⚡ 2x STAT CONFLUENCE</span>`
                  : ""
              }
            </div>

            <div class="teams-stack">
              <div class="team-line">
                <div class="team-name-wrap">
                  ${renderTeamLogo(p.home_logo, p.home_team)}
                  <span>${escapeHtml(p.home_team)}</span>
                </div>
                <div class="team-rec-form">
                  ${p.home_record ? `<span class="rec-text tabular">${escapeHtml(p.home_record)}</span>` : ""}
                  ${renderFormDots(p.home_form)}
                </div>
              </div>

              <div class="team-line">
                <div class="team-name-wrap">
                  ${renderTeamLogo(p.away_logo, p.away_team)}
                  <span>${escapeHtml(p.away_team)}</span>
                </div>
                <div class="team-rec-form">
                  ${p.away_record ? `<span class="rec-text tabular">${escapeHtml(p.away_record)}</span>` : ""}
                  ${renderFormDots(p.away_form)}
                </div>
              </div>
            </div>
          </div>

          <!-- Col 3: Triggered Stat Rule & Single Prediction -->
          <div class="pred-pick-col">
            <div class="rule-badges-row">
              <span class="cat-badge badge-${escapeHtml(p.badge_color)}">${escapeHtml(p.category_label)}</span>
              ${
                p.triggered_rules && p.triggered_rules.length > 1
                  ? `<span style="font-size:11px; color:var(--text-secondary);">+${p.triggered_rules.length - 1} more edge</span>`
                  : ""
              }
            </div>

            <div class="pick-box">
              <div class="pick-title">${escapeHtml(p.pick_selection)}</div>
              ${
                p.trap_warning
                  ? `<div class="trap-banner">⚠️ ${escapeHtml(p.trap_warning)}</div>`
                  : ""
              }
            </div>

            <div class="action-row">
              <span class="stake-verdict tone-${escapeHtml(p.stake_action_tone)}">● ${escapeHtml(p.stake_action)}</span>
              <span style="color:var(--text-muted); font-size:11px;">${isExpanded ? "Hide Intel ▲" : "Deep Dive ▼"}</span>
            </div>
          </div>

          <!-- Col 4: 4-Bookmaker Live Odds Comparison -->
          <div class="pred-odds-col">
            <div class="bookies-grid">
              ${bookOrder
                .map((bName) => {
                  const price = books[bName];
                  const isBest = bName === bestBook;
                  return `
                    <div class="bookie-cell ${isBest ? "best-price" : ""}">
                      <span class="bookie-name">${escapeHtml(bName)}</span>
                      <span class="bookie-odd tabular">${price ? price.toFixed(2) : "--"}</span>
                    </div>
                  `;
                })
                .join("")}
            </div>

            <div class="ev-stake-strip tabular">
              <span>Edge: <span class="ev-pill">${p.ev_edge_pct >= 0 ? "+" : ""}${p.ev_edge_pct.toFixed(1)}% EV</span></span>
              <span>Rec Stake: <span class="stake-amt">${escapeHtml(state.currency)}${stakeCash.toLocaleString()} (${p.kelly_stake_pct}%)</span></span>
            </div>
          </div>
        </div>

        <!-- Deep-Dive Pre-Stake Drawer -->
        <div class="pred-drawer">
          <div>
            <div class="drawer-section-title">Quantitative Model Decomposition</div>
            <div class="factor-bars tabular">
              <div class="factor-row">
                <span>1. Empirical 70%+ Season Stat Prior</span>
                <strong>${bd.empirical_prior_pct}%</strong>
              </div>
              <div class="factor-row">
                <span>2. Match Poisson / NegBin Simulation</span>
                <strong>${bd.quant_sim_pct}%</strong>
              </div>
              <div class="factor-row">
                <span>3. Triggered Stat Rules</span>
                <strong style="color:var(--sky); text-align:right;">${escapeHtml((p.triggered_rules || []).join("  +  "))}</strong>
              </div>
              <div class="factor-row">
                <span>4. Recent-Hours Sentiment &amp; Line Steam Impact</span>
                <strong style="color:${bd.sentiment_steam_adj_pct >= 0 ? "var(--emerald)" : "var(--amber)"};">
                  ${bd.sentiment_steam_adj_pct >= 0 ? "+" : ""}${bd.sentiment_steam_adj_pct}%
                </strong>
              </div>
            </div>

            <div class="tactical-box">
              <div style="margin-bottom:5px;"><strong>Quant Engine:</strong> ${escapeHtml(bd.quant_formula_note)}</div>
              <div><strong>Tactical Edge:</strong> ${escapeHtml(bd.tactical_note)}</div>
              ${
                bd.congestion_note
                  ? `<div style="margin-top:6px; color:var(--amber);"><strong>🗓️ Schedule Alert:</strong> ${escapeHtml(bd.congestion_note)}</div>`
                  : ""
              }
              ${
                bd.steam_note
                  ? `<div style="margin-top:6px; color:var(--sky);"><strong>📈 Bookmaker Line Move:</strong> ${escapeHtml(bd.steam_note)}</div>`
                  : ""
              }
            </div>
          </div>

          <div>
            <div class="drawer-section-title">Live News &amp; Pre-Stake Sentiment Feed</div>
            <div class="news-list">
              ${
                headlines.length
                  ? headlines
                      .map(
                        (h) => `
                    <div class="news-item">
                      <div class="news-meta">
                        <span>${escapeHtml(h.source)} · <strong>${escapeHtml(h.age_label)}</strong></span>
                        <span class="delta-badge ${
                          h.tag === "BULLISH" ? "delta-up" : h.tag === "CAUTION" ? "delta-down" : "delta-neutral"
                        }">${escapeHtml(h.tag)} (${h.sentiment_score >= 0 ? "+" : ""}${h.sentiment_score})</span>
                      </div>
                      <a href="${escapeHtml(h.link)}" target="_blank" rel="noopener noreferrer" class="news-link">${escapeHtml(h.title)}</a>
                    </div>
                  `
                      )
                      .join("")
                  : `<div class="tactical-box" style="color:var(--text-secondary);">No adverse injury or suspension headlines flagged in the past 48 hours. Clean pre-stake status.</div>`
              }
            </div>
          </div>
        </div>
      </article>
    `;
  }

  function renderPredictions() {
    const filtered = state.predictions.filter((p) => {
      if (state.selectedCategory !== "ALL" && p.category_id !== state.selectedCategory) {
        return false;
      }
      if (p.win_likelihood_pct < state.minProb) {
        return false;
      }
      if (state.searchQuery) {
        const hay = `${p.home_team} ${p.away_team} ${p.league_name} ${p.pick_selection} ${p.category_label}`.toLowerCase();
        if (!hay.includes(state.searchQuery)) return false;
      }
      return true;
    });

    if (!filtered.length) {
      els.predictionsContainer.innerHTML = `<div class="empty-state">No matches in this Weekly Drop match your active filters. Try lowering Min Win Likelihood or selecting "All Ranked Picks".</div>`;
      return;
    }

    els.predictionsContainer.innerHTML = filtered.map((p) => renderPredictionCardHtml(p, false)).join("");

    els.predictionsContainer.querySelectorAll("[data-toggle]").forEach((el) => {
      el.addEventListener("click", (e) => {
        if (e.target.tagName === "A") return;
        const eid = el.dataset.toggle;
        if (state.expandedIds.has(eid)) {
          state.expandedIds.delete(eid);
        } else {
          state.expandedIds.add(eid);
        }
        renderPredictions();
      });
    });
  }

  async function runMatchLab() {
    const home_team = els.labHomeTeam.value.trim();
    const away_team = els.labAwayTeam.value.trim();
    const league_code = els.labLeagueCode.value;
    const custom_odds = els.labCustomOdds.value.trim();
    if (!home_team || !away_team) return;

    els.runLabBtn.disabled = true;
    els.runLabBtn.textContent = "Evaluating Quant + Live Sentiment...";
    els.labResultBox.innerHTML = "";

    try {
      const resp = await fetch("/api/custom-predict", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ home_team, away_team, league_code, custom_odds }),
      });
      const data = await resp.json();
      if (data.prediction) {
        els.labResultBox.innerHTML = renderPredictionCardHtml(data.prediction, true);
      }
    } catch (err) {
      els.labResultBox.innerHTML = `<div class="empty-state">Failed to evaluate match: ${escapeHtml(err.message)}</div>`;
    } finally {
      els.runLabBtn.disabled = false;
      els.runLabBtn.textContent = "Run Live Quant & Sentiment Check";
    }
  }

  function populateRulesModal() {
    const cats = Object.values(state.categories || {});
    els.rulesModalContent.innerHTML = `
      <div class="tactical-box">
        <strong>How Win Likelihood (%) Is Computed:</strong><br/>
        <code>Logit(P_win) = 0.52·Logit(Season_70%+_Prior) + 0.48·Logit(Poisson/NegBin_Sim) + Confluence_Boost + Form_Momentum + Live_Sentiment_&_Steam</code>
        <br/><br/>
        Every individual match is strictly ranked from <strong>#1 Highest Win Likelihood</strong> down, cross-checked against <strong>SportyBet, 1xBet, Betway, and Bet365</strong> for positive Expected Value (+EV) and Quarter-Kelly staking discipline.
      </div>
      ${cats
        .map(
          (c) => `
          <div class="factor-row" style="flex-direction:column; align-items:flex-start; gap:4px;">
            <div style="display:flex; justify-content:space-between; width:100%;">
              <strong style="color:var(--text-primary);">${escapeHtml(c.title)}</strong>
              <span class="cat-badge badge-${escapeHtml(c.badge_color)}">Base ${(c.baseline_hit_rate * 100).toFixed(0)}%+ Hit Rate</span>
            </div>
            <div style="font-size:12px; color:var(--text-secondary);">${escapeHtml(c.description)}</div>
          </div>
        `
        )
        .join("")}
    `;
  }

  init();
})();
