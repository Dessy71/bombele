(() => {
  const state = {
    weeks: [],
    categories: {},
    teams: [],
    macroLeagues: [],
    activeWeekId: null,
    customStart: null,
    customEnd: null,
    predictions: [],
    categoryCounts: {},
    recentIntel: null,
    selectedCategory: "ALL",
    minProb: 0,
    kickoffDay: "ALL",
    searchQuery: "",
    currency: "₵",
    bankroll: 1000,
    oddsFeed: null,
    verdictMap: {},
    expandedIds: new Set(),
    intelOpen: true,
    resultsOpen: true,
    justRefreshed: false,
    bookingSlip: [],
    slipBookie: "SportyBet",
    slipStake: 50,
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
    oddsModeLabel: document.getElementById("oddsModeLabel"),
    kickoffDayFilter: document.getElementById("kickoffDayFilter"),
    intelToggleHeader: document.getElementById("intelToggleHeader"),
    intelToggleCaret: document.getElementById("intelToggleCaret"),
    intelChipCount: document.getElementById("intelChipCount"),
    intelMoversGrid: document.getElementById("intelMoversGrid"),
    resultsToggleHeader: document.getElementById("resultsToggleHeader"),
    resultsToggleCaret: document.getElementById("resultsToggleCaret"),
    resultsChipCount: document.getElementById("resultsChipCount"),
    resultsBody: document.getElementById("resultsBody"),
    gradeBtn: document.getElementById("gradeBtn"),
    resultsNavBtn: document.getElementById("resultsNavBtn"),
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
    slipFab: document.getElementById("slipFab"),
    slipFabCount: document.getElementById("slipFabCount"),
    slipFabOdds: document.getElementById("slipFabOdds"),
    bookingSlipModal: document.getElementById("bookingSlipModal"),
    slipBookieSelect: document.getElementById("slipBookieSelect"),
    slipStakeInput: document.getElementById("slipStakeInput"),
    slipCurrencyLabel: document.getElementById("slipCurrencyLabel"),
    slipItemsList: document.getElementById("slipItemsList"),
    slipTotalSelections: document.getElementById("slipTotalSelections"),
    slipCombinedOdds: document.getElementById("slipCombinedOdds"),
    slipPotentialPayout: document.getElementById("slipPotentialPayout"),
    clearSlipBtn: document.getElementById("clearSlipBtn"),
    copySlipBtn: document.getElementById("copySlipBtn"),
    printSlipBtn: document.getElementById("printSlipBtn"),
    printableSlip: document.getElementById("printableSlip"),
  };

  function escapeHtml(str) {
    return String(str || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  // Only allow http(s) destinations for externally-sourced links (news headlines).
  function safeUrl(url) {
    try {
      const parsed = new URL(String(url || ""), window.location.origin);
      return parsed.protocol === "http:" || parsed.protocol === "https:" ? parsed.href : "#";
    } catch {
      return "#";
    }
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
    try {
      const metaResp = await fetch("/api/weeks");
      if (!metaResp.ok) throw new Error(`/api/weeks responded ${metaResp.status}`);
      const meta = await metaResp.json();
      state.weeks = meta.weeks || [];
      state.categories = meta.categories || {};
      state.teams = meta.teams || [];
      state.macroLeagues = meta.macro_leagues || [];

      // The current drop is resolved by the server from today's date (never from the
      // hand-maintained status flag in knowledge_base.json, which goes stale).
      state.activeWeekId =
        meta.current_week_id ||
        (state.weeks.find((w) => w.status === "LIVE_ACTIVE") || state.weeks[0] || {}).week_id ||
        null;

      els.weekSelector.innerHTML = state.weeks
        .map(
          (w) =>
            `<option value="${escapeHtml(w.week_id)}" ${
              w.week_id === state.activeWeekId ? "selected" : ""
            }>${w.week_id === meta.current_week_id ? "● " : ""}${escapeHtml(w.label)}</option>`
        )
        .join("");

      populateRulesModal();
      await loadPredictions(false);
    } catch (err) {
      console.error("StatEdge init failed:", err);
      els.predictionsContainer.innerHTML = `<div class="empty-state">Could not load dashboard data (${escapeHtml(err.message)}). Check the API deployment, then reload the page.</div>`;
    }
  }

  let lastFocusedEl = null;
  function openModal(modal) {
    lastFocusedEl = document.activeElement;
    modal.classList.add("open");
    const focusable = modal.querySelector("input, select, button");
    if (focusable) focusable.focus();
  }

  function bindEvents() {
    els.weekSelector.addEventListener("change", async (e) => {
      state.activeWeekId = e.target.value;
      state.customStart = null;
      state.customEnd = null;
      state.kickoffDay = "ALL";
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

    if (els.resultsToggleHeader) {
      els.resultsToggleHeader.addEventListener("click", () => {
        state.resultsOpen = !state.resultsOpen;
        els.resultsBody.classList.toggle("collapsed", !state.resultsOpen);
        els.resultsToggleCaret.textContent = state.resultsOpen ? "Hide ▲" : "Show ▼";
      });
    }

    if (els.gradeBtn) {
      els.gradeBtn.addEventListener("click", gradeCompletedGames);
    }

    if (els.resultsNavBtn) {
      els.resultsNavBtn.addEventListener("click", () => scrollToResultsPanel());
    }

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
    els.customWeekBtn.addEventListener("click", () => openModal(els.customWeekModal));
    els.matchLabBtn.addEventListener("click", () => openModal(els.matchLabModal));
    els.rulesModalBtn.addEventListener("click", () => openModal(els.rulesModal));

    // Escape closes any open modal.
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        document.querySelectorAll(".modal-backdrop.open").forEach((m) => m.classList.remove("open"));
      }
    });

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
      state.kickoffDay = "ALL";
      els.customWeekModal.classList.remove("open");
      await loadPredictions(true);
    });

    els.runLabBtn.addEventListener("click", runMatchLab);
  }

  // Reflect where the displayed prices come from: live (The Odds API, matched fixtures)
  // vs model-derived estimates. Driven entirely by the server-side odds_feed block.
  function updateOddsPricesLabel() {
    if (!els.oddsModeLabel) return;
    const feed = state.oddsFeed;
    if (feed && feed.matched > 0) {
      const quota = feed.quota && feed.quota.remaining != null ? ` · ${feed.quota.remaining} Odds API requests left` : "";
      els.oddsModeLabel.textContent = `live quotes (The Odds API, ${feed.matched} matched${quota}) · markets without coverage show estimates`;
      els.oddsModeLabel.title = feed.note || "Live EU/UK bookmaker prices via The Odds API";
      els.oddsModeLabel.classList.add("text-emerald");
    } else if (feed && feed.enabled) {
      els.oddsModeLabel.textContent = "model-estimated (live feed configured but no fixtures matched — verify before staking)";
      els.oddsModeLabel.title = feed.note || "Odds feed returned no matches for this window";
      els.oddsModeLabel.classList.remove("text-emerald");
    } else {
      els.oddsModeLabel.textContent = "model-estimated (set ODDS_API_KEY for live quotes — see README)";
      els.oddsModeLabel.title = "Prices are model-derived estimates anchored to a single market feed — verify with your bookmaker";
      els.oddsModeLabel.classList.remove("text-emerald");
    }
  }

  async function loadPredictions(isForceRefresh) {
    els.refreshBtn.disabled = true;
    els.refreshIcon.classList.add("spin");
    els.refreshBtnText.textContent = isForceRefresh
      ? "Scanning Live Odds & News..."
      : "Loading Drop...";

    if (!state.predictions.length) {
      els.predictionsContainer.innerHTML =
        `<div class="empty-state">Polling 20 global football leagues, bookmaker markets &amp; live news feeds...</div>`;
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
      state.oddsFeed = data.odds_feed || null;
      state.justRefreshed = isForceRefresh;
      // Normalize the kickoff-day filter against the freshly loaded drop.
      if (
        state.kickoffDay !== "ALL" &&
        !state.predictions.some((p) => (p.kickoff_utc || "").slice(0, 10) === state.kickoffDay)
      ) {
        state.kickoffDay = "ALL";
      }
      updateOddsPricesLabel();

      // Expand #1 pick automatically on first load so user sees deep dive
      if (state.expandedIds.size === 0 && state.predictions.length > 0) {
        state.expandedIds.add(state.predictions[0].event_id);
      }

      const weekLabel = (data.week && data.week.label) || state.activeWeekId;
      els.activeDropLabel.textContent = (data.week && data.week.window_truncated ? "⚠️ " : "") + weekLabel;
      els.activeDropLabel.title = (data.week && data.week.window_note) || "";
      els.lastUpdatedLabel.textContent = formatTimestamp(data.last_updated_utc);

      const k = data.kpis || {};
      els.kpiTotalPicks.textContent = k.total_ranked_picks ?? 0;
      els.kpiEliteLocks.textContent = k.elite_locks_80plus ?? 0;
      els.kpiConfluenceSub.textContent = `${k.double_confluence_count ?? 0} Double-Edge Confluence matches`;
      els.kpiAvgProb.textContent = `${k.avg_win_likelihood_pct ?? 0}%`;
      els.kpiAvgEvSub.textContent = `Avg Value Edge: +${k.avg_positive_ev_pct ?? 0}% EV vs Best ${state.oddsFeed && state.oddsFeed.matched > 0 ? "Live (Odds API)" : "Estimated"} Price`;

      const ri = state.recentIntel;
      els.kpiRecentShifts.textContent = ri.total_shifts_detected ?? 0;
      els.kpiSteamNewsSub.textContent = `${ri.steam_moves_count ?? 0} odds steam · ${ri.recent_news_alerts_count ?? 0} live news signals`;

      refreshSlipFromPredictions();
      renderIntelMovers();
      renderCategoryPills();
      renderKickoffFilter();
      renderPredictions();
      loadResults();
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

  async function loadResults() {
    try {
      const params = new URLSearchParams({ week_id: state.activeWeekId });
      const resp = await fetch(`/api/results?${params.toString()}`);
      if (resp.status === 404) {
        // Endpoint absent on this deployment — fall back to the committed calibration summary.
        const calResp = await fetch("/api/calibration");
        if (calResp.ok) {
          renderResultsCalibrationOnly(await calResp.json());
          state.verdictMap = {};
          renderPredictions();
          return;
        }
        throw new Error("results API unavailable");
      }
      if (!resp.ok) throw new Error(`/api/results responded ${resp.status}`);
      const data = await resp.json();
      state.results = data;
      state.verdictMap = buildVerdictMap(data.rows || []);
      renderResults(data);
      // Verdicts may repaint already-rendered pick cards (HIT/MISS fade + slip lock).
      renderPredictions();
    } catch (err) {
      state.verdictMap = {};
      renderPredictions();
      els.resultsChipCount.textContent = "Not available here";
      els.resultsBody.innerHTML = `<div class="results-empty">Results &amp; calibration telemetry are served from Supabase on this deployment (<code>POST /api/grade</code>, then this panel fills in). If you self-host, run <code>local_python/server.py</code> instead — both mirror the same store.</div>`;
    }
  }

  async function gradeCompletedGames() {
    if (!els.gradeBtn || els.gradeBtn.disabled) return;
    const btn = els.gradeBtn;
    const original = btn.textContent;
    btn.disabled = true;
    btn.textContent = "Grading…";
    try {
      const resp = await fetch("/api/grade", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          week_id: state.activeWeekId,
          start_date: state.customStart,
          end_date: state.customEnd,
        }),
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) throw new Error(data.error || `grader responded ${resp.status}`);
      await loadResults();
      scrollToResultsPanel();
    } catch (err) {
      els.resultsBody.innerHTML = `<div class="results-empty error">Grading could not run: ${escapeHtml(err.message)} — usually ESPN is unreachable from this host, or no stored predictions exist for this window yet.</div>`;
    } finally {
      btn.disabled = false;
      btn.textContent = original;
    }
  }

  function scrollToResultsPanel() {
    const panel = document.getElementById("resultsPanel");
    if (!panel) return;
    if (state.resultsOpen === false) {
      state.resultsOpen = true;
      els.resultsBody.classList.remove("collapsed");
      if (els.resultsToggleCaret) els.resultsToggleCaret.textContent = "Hide ▲";
    }
    panel.scrollIntoView({ behavior: "smooth", block: "start" });
    panel.classList.remove("flash");
    // Force reflow so re-adding the class restarts the animation.
    void panel.offsetWidth;
    panel.classList.add("flash");
    window.setTimeout(() => panel.classList.remove("flash"), 1600);
  }

  function catLabel(catId) {
    return (state.categories[catId] && state.categories[catId].short_label) || catId;
  }

  function resultsRowHtml(r) {
    const verdict = r.hit === 1
      ? '<span class="verdict verdict-hit">HIT</span>'
      : r.hit === 0
        ? '<span class="verdict verdict-miss">MISS</span>'
        : '<span class="verdict verdict-void" title="' + escapeHtml(r.void_reason || "Stats unavailable") + '">VOID</span>';
    const score = r.home_score != null && r.away_score != null ? `${r.home_score}–${r.away_score}` : "–";
    const extras = [];
    if (r.total_goals != null) extras.push(`${r.total_goals} goals`);
    if (r.total_corners != null) extras.push(`${r.total_corners} corners`);
    if (r.total_cards != null) extras.push(`${r.total_cards} cards`);
    const prob = r.predicted_prob != null ? `${Number(r.predicted_prob).toFixed(1)}% model` : "";
    return `
      <div class="results-row">
        <div class="verdict-cell">${verdict}</div>
        <div>
          <div class="results-match">${escapeHtml(r.home_team || "?")} ${score} ${escapeHtml(r.away_team || "")}</div>
          <div class="results-meta">${escapeHtml(r.league_name || r.league_code || "")} · ${escapeHtml(prob)}${extras.length ? " · " + escapeHtml(extras.join(" · ")) : ""}</div>
          <div class="results-pick">${escapeHtml(r.pick_selection || "")}</div>
        </div>
        <div class="results-meta" style="text-align: right;">${escapeHtml(catLabel(r.category_id || ""))}</div>
      </div>`;
  }

  function renderResults(data) {
    const rows = data.rows || [];
    const s = data.summary || {};
    const decided = s.n || 0;
    const hits = s.hits || 0;
    els.resultsChipCount.textContent = decided
      ? `${hits}/${decided} hits · ${(s.hit_rate * 100).toFixed(0)}%`
      : rows.length
        ? `${rows.length} graded · all VOID`
        : "Not graded yet";

    const cal = data.calibration || {};
    const catBits = Object.entries(s.by_category || {})
      .map(([cat, c]) => {
        const cls = c.hit_rate == null ? "" : c.hit_rate >= 0.6 ? "good" : "bad";
        const rate = c.hit_rate == null ? "—" : `${(c.hit_rate * 100).toFixed(0)}%`;
        return `<span class="res-chip ${cls}">${escapeHtml(catLabel(cat))}: ${c.hits}/${c.n} · ${rate}</span>`;
      })
      .join("");

    let html = `<div class="results-cal-note">Engine re-weighted from <strong>${cal.total_graded ?? 0}</strong> graded decisions${cal.as_of ? ` · last calibrated ${escapeHtml(formatTimestamp(cal.as_of))}` : ""}. Hits/misses flow back into the Beta priors (n0=8) and league/team corner &amp; card averages, so future drops reflect what actually happened.</div>`;
    const avgPred = Number(s.avg_predicted);
    if (decided > 0 && Number.isFinite(avgPred)) {
      const expected = (decided * avgPred) / 100;
      const gap = hits - expected;
      const gapCls = gap < 0 ? "gap-bad" : "gap-good";
      html += `<div class="results-cal-note calibration-gap ${gapCls}">Honesty check — model vs its own expectation: <strong>${hits}</strong> hits vs <strong>${expected.toFixed(1)}</strong> expected from its own probabilities (<strong>${gap >= 0 ? "+" : ""}${gap.toFixed(1)}</strong>). ${gap < 0 ? "Running BELOW its expected hit rate — over-confident; treat edges with extra suspicion." : "At or above expectation — gap still shrinks as n grows."}</div>`;
    }
    html += catBits ? `<div class="results-chip-row">${catBits}</div>` : "";
    html += rows.length
      ? `<div class="results-list">${rows.slice(0, 80).map(resultsRowHtml).join("")}</div>`
      : `<div class="results-empty">No games graded yet for this week — the scorecard fills itself in one click. Weekend fixtures from this drop have already finished. Click <strong>Grade Completed Games</strong> above: the engine pulls final scores &amp; stats (goals, corners, cards) from ESPN, matches them to this drop's stored predictions, and stamps each <strong>HIT / MISS / VOID</strong> next to the model's probability and price. If no match from this window has finished, it stays quietly empty — nothing to report yet.</div>`;
    els.resultsBody.innerHTML = html;
  }

  function renderResultsCalibrationOnly(data) {
    const cal = data.calibration || {};
    els.resultsChipCount.textContent = `${cal.total_graded ?? 0} graded decisions baked in`;
    const catBits = Object.entries(cal.categories || {})
      .map(([cat, c]) => {
        const cls = c.hit_rate == null ? "" : c.hit_rate >= 0.6 ? "good" : "bad";
        const rate = c.hit_rate == null ? "—" : `${Math.round(c.hit_rate * 100)}%`;
        return `<span class="res-chip ${cls}">${escapeHtml(catLabel(cat))}: ${c.hits}/${c.n} · ${rate}</span>`;
      })
      .join("");
    els.resultsBody.innerHTML =
      `<div class="results-cal-note">Committed calibration overlay (<code>data/model_calibration.json</code>${cal.as_of ? ` · updated ${escapeHtml(formatTimestamp(cal.as_of))}` : ""}). It already shapes every price on this site — per-pick verdicts are stored in Supabase once games are graded (<code>POST /api/grade</code>).</div>` +
      (catBits ? `<div class="results-chip-row">${catBits}</div>` : `<div class="results-empty">No graded data committed yet. Grade matches on the self-hosted server, then commit the regenerated <code>data/model_calibration.json</code>.</div>`);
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
        state.kickoffDay = "ALL";
        els.searchInput.value = "";
        state.expandedIds.add(eid);
        renderCategoryPills();
        renderKickoffFilter();
        renderPredictions();
        const rowEl = document.getElementById(`pred-${eid}`);
        if (rowEl) {
          rowEl.scrollIntoView({ behavior: "smooth", block: "center" });
          rowEl.classList.add("flash-update");
        }
      });
    });
  }

  const buildVerdictMap = (rows) => globalThis.StatEdgeOutcome.buildVerdictMap(rows);
  const toScore = (v) => globalThis.StatEdgeOutcome.toScore(v);

  // Games whose kickoff has passed (or that the feed reports as in-play/finished)
  // are "taken effect": the odds grid fades with a result-tinted sweep and staking
  // is locked. Precedence: graded verdict > score-derived provisional (goals/BTTS/
  // straight wins) > live/awaiting-grade state. Shared implementation lives in
  // static/outcome.js so it is unit-testable offline.
  function predictionOutcome(p) {
    return globalThis.StatEdgeOutcome.predictionOutcome(state.verdictMap || {}, p);
  }

  function predictionStarted(p) {
    return predictionOutcome(p) !== null;
  }

  function renderKickoffFilter() {
    if (!els.kickoffDayFilter) return;
    const total = state.predictions.length;
    const counts = new Map();
    for (const p of state.predictions) {
      const d = (p.kickoff_utc || "").slice(0, 10);
      if (d) counts.set(d, (counts.get(d) || 0) + 1);
    }
    if (!counts.size) {
      els.kickoffDayFilter.innerHTML = "";
      return;
    }
    const days = [...counts.keys()].sort();
    const pillFor = (value, label, count) => `
      <button class="cat-pill ${state.kickoffDay === value ? "active" : ""}" data-kickday="${escapeHtml(value)}">
        <span>${escapeHtml(label)}</span>
        <span class="cat-count tabular">${count}</span>
      </button>`;
    const pills = [pillFor("ALL", "All days", total)];
    for (const d of days) {
      const dt = new Date(`${d}T00:00:00Z`);
      const label = dt.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
      pills.push(pillFor(d, label, counts.get(d)));
    }
    els.kickoffDayFilter.innerHTML = `<span class="kickoff-filter-label">🗓 Kickoff (UTC):</span>` + pills.join("");
    els.kickoffDayFilter.querySelectorAll("[data-kickday]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.kickoffDay = btn.dataset.kickday;
        renderKickoffFilter();
        renderPredictions();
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

  // §3–§6 — one-matrix (Dixon–Coles) honesty section + coverage spread.
  // Absent in drops generated before this shipped; says so rather than faking it.
  function buildOneMatrixHtml(p) {
    const sg = p.score_grid;
    if (!sg) {
      return `<div class="drawer-fullwidth one-matrix"><div class="drawer-section-title">One Matrix — Dixon–Coles (pricing ≡ grading)</div><div class="om-note">This drop was generated before the one-matrix engine shipped. Regenerate the drop to see per-card grid prices here.</div></div>`;
    }
    if (sg.unavailable) {
      return `<div class="drawer-fullwidth one-matrix"><div class="drawer-section-title">One Matrix — Dixon–Coles (pricing ≡ grading)</div><div class="om-note">Unavailable — ${escapeHtml(sg.reason || "insufficient team data")}. The card above still settles by its own market rules; no grid prices are claimed.</div></div>`;
    }
    const pct = (v) => `${(Number(v || 0) * 100).toFixed(1)}%`;
    const mk = sg.markets || {};
    const av = sg.availability || {};
    const avHtml = av.inert
      ? `<div class="om-avail om-avail-inert">Team news: <strong>not compiled</strong> — availability layer inert (NOT claimed fit). ${av.coverage ? `${av.coverage.compiled} of ${av.coverage.total} tracked clubs have compiled news` : ""}</div>`
      : `<div class="om-avail">Team news: home ${escapeHtml(((av.home || {}).entity) || "")} <strong>${escapeHtml((av.home || {}).band || "?")}</strong> (λ ×${Number((av.home || {}).multiplier ?? 1).toFixed(2)}) · away ${escapeHtml(((av.away || {}).entity) || "")} <strong>${escapeHtml((av.away || {}).band || "?")}</strong> (λ ×${Number((av.away || {}).multiplier ?? 1).toFixed(2)}) — ${av.coverage ? `${av.coverage.compiled}/${av.coverage.total} clubs compiled` : ""}${av.coverage && av.coverage.uncovered && av.coverage.uncovered.length ? ` · uncovered: ${escapeHtml(av.coverage.uncovered.slice(0, 6).join(", "))}${av.coverage.uncovered.length > 6 ? "…" : ""} (mean-fill, never 1.0)` : ""}</div>`;
    const inf = av.inference;
    const infClubs = (inf && Array.isArray(inf.clubs)) ? inf.clubs : [];
    const appliedClubs = infClubs.filter((c) => c && c.applied);
    const infHtml = !inf
      ? ""
      : inf.headlines_seen === 0
        ? `<div class="om-infer om-infer-none">Absence news: ${inf.expired_headlines ? `${inf.expired_headlines} stale headline(s) auto-expired (&gt;${inf.ttl_hours || 240}h) — ` : ""}none scanned this fetch — availability NOT claimed clear (news unavailable or no absence coverage).</div>`
        : appliedClubs.length
          ? `<div class="om-infer om-infer-active"><span class="om-infer-badge">INFERRED · unverified</span> ${appliedClubs.map((c) => `${escapeHtml(c.club)}: ${escapeHtml((c.signals && c.signals[0] && c.signals[0].keyword) || "absence")} (${escapeHtml(c.sources && c.sources[0] || "")}${c.source_count > 1 ? ` +${c.source_count - 1}` : ""}) · conf ${Number(c.confidence || 0).toFixed(2)} · λ pressure +${Number(c.pressure || 0).toFixed(2)} · expires ~${Math.round(Number(c.expires_in_hours || 0))}h`).join(" — ")}. Inference only, capped — never treated as verified absence.</div>`
          : `<div class="om-infer om-infer-below"><span class="om-infer-badge om-infer-badge-dim">INFERRED · below bar</span> ${inf.headlines_seen} absence signal(s) scanned — none cleared the confidence bar (needs ≥2 sources or a strong single source & fresh news). ZERO pressure applied.</div>`;
    const mass = Number(sg.grid_mass);
    const massOk = Math.abs(mass - 1) < 1e-6;
    const chips = [
      ["1 (Home)", mk["1x2:home"]], ["X (Draw)", mk["1x2:draw"]], ["2 (Away)", mk["1x2:away"]],
      ["Over 2.5", mk["ou:2.5:over"]], ["Under 2.5", mk["ou:2.5:under"]],
      ["BTTS Yes", mk["btts:yes"]], ["BTTS No", mk["btts:no"]],
      ["1X (DC)", mk["dc:1X"]], ["X2 (DC)", mk["dc:X2"]],
    ].map(([label, v]) => `<span class="om-chip"><span class="om-chip-label">${escapeHtml(label)}</span><span class="om-chip-val tabular">${pct(v)}</span></span>`).join("");
    const sent = sg.sentiment || {};
    return `<div class="drawer-fullwidth one-matrix">
      <div class="drawer-section-title">One Matrix — Dixon–Coles <span class="om-mass ${massOk ? "ok" : "bad"}" title="The whole joint distribution sums to 1 — every market on this card is read off the same grid">grid mass ${Number.isFinite(mass) ? mass.toFixed(6) : "?"}${massOk ? " ✓" : " ✗"}</span></div>
      <div class="om-meta">λ home ${Number(sg.lambda_home).toFixed(2)} · λ away ${Number(sg.lambda_away).toFixed(2)} · ρ ${sg.rho} · home factor ×${sg.home_advantage_factor} · built from ${escapeHtml(String(sg.data_source || "unknown").replace(/_/g, " "))} (season snapshot, not live xG) · Elo ${sg.elo_used ? "applied" : "unavailable — flat 1500 collapse"} · attack/defence shrunk toward league average (n-eff home ${sg.shrink_home ?? "?"}, away ${sg.shrink_away ?? "?"})</div>
      <div class="om-chips">${chips}</div>
      ${avHtml}
      ${infHtml}
      <div class="om-sentiment">Sentiment as a capped ±5% drift on the DIFFERENCE (never one side): home ${Number(sent.home || 0).toFixed(2)} · away ${Number(sent.away || 0).toFixed(2)} → λ drift ${Number(sent.drift_pct || 0) >= 0 ? "+" : ""}${Number(sent.drift_pct || 0).toFixed(2)}%. Availability and sentiment are shown separately on purpose — when they disagree, that disagreement is the signal.</div>
      ${buildCoverageHtml(p)}
    </div>`;
  }

  function buildCoverageHtml(p) {
    const cov = p.coverage;
    if (!cov) return ""; // non-scoreline market — no spread, honestly
    const pct = (v) => `${(Number(v) * 100).toFixed(1)}%`;
    const pts = (v) => `${Number(v) >= 0 ? "+" : ""}${(Number(v) * 100).toFixed(1)}pt`;
    const clsLabel = { reinforcing: "REINFORCING", entailed: "ENTAILED (already implied — do not double-buy)", independent: "INDEPENDENT", conflicting: "CONFLICTING (needs the pick to FAIL)" };
    const legs = cov.legs || [];
    const shown = legs.slice(0, 8);
    const legHtml = shown.map((l) => `
      <div class="cov-leg cov-${escapeHtml(l.cls)}" title="${escapeHtml(clsLabel[l.cls] || l.cls)}">
        <span class="cov-cls cov-cls-${escapeHtml(l.cls)}">${escapeHtml((l.cls || "").toUpperCase())}</span>
        <span class="cov-label">${escapeHtml(l.label)}</span>
        <span class="cov-nums tabular">cond ${pct(l.conditional)} · lift ${pts(l.lift)}</span>
      </div>`).join("");
    return `<div class="coverage-block">
      <div class="drawer-section-title" style="margin-top:14px;">Coverage Spread — companions implied by the pick <span class="cov-pick">pick: ${escapeHtml(cov.pick_key)} (mass ${pct(cov.pick_mass)})</span></div>
      <div class="cov-legs">${legHtml}</div>
      ${legs.length > shown.length ? `<div class="om-note">+${legs.length - shown.length} more legs (independent/conflicting remainder)</div>` : ""}
      <div class="cov-honesty">Entailed legs are already implied by the pick — buying them is paying twice for one opinion. Correlated legs are ONE position, not several; this spread can never be more reliable than the price it conditions on.</div>
    </div>`;
  }

  // §6b — Children markets: the SUBSET of markets settled by the pick's
  // scorelines. Every child hits if the pick hits — but any child can hit while
  // the pick misses (2:0 vs a BTTS Yes pick). Pre-game only; absent in drops
  // generated before this shipped (says nothing rather than faking it).
  function buildChildrenRow(p, started) {
    if (started) return "";
    const c = p.children;
    if (!c) return "";
    const kids = Array.isArray(c.legs) ? c.legs : [];
    const pct = (v) => `${(Number(v || 0) * 100).toFixed(0)}%`;
    if (!kids.length) {
      return `<div class="children-row children-empty" title="No subset market is settled by this pick in every scoreline — nothing is guaranteed beyond the pick itself.">
        <span class="children-label">CHILDREN</span>
        <span class="children-none">None — no companion market is guaranteed by this pick</span>
      </div>`;
    }
    const chips = kids
      .map(
        (l) =>
          `<span class="children-chip tabular" title="${escapeHtml(l.key)} — conditional 100% given the pick settles. One correlated position, not extra value.">${escapeHtml(l.label)} <b>${pct(l.prob)}</b></span>`
      )
      .join("");
    return `<div class="children-row" title="Children are subset markets settled by the pick's scorelines. All hit if the pick hits; any can hit while the pick misses.">
      <span class="children-label" title="Joint mass == pick mass — conditional equals 1, not merely correlated">CHILDREN · ALL HIT IF PICK HITS</span>
      <span class="children-chips">${chips}</span>
      <span class="children-note">Subsets — safer prices, still one correlated position.</span>
    </div>`;
  }

  // §6c — MODEL ANALYSIS LANES: the model's own opinion off the same grid —
  // FAVOURITE (most likely) and VALUE (best EV vs externally observable prices).
  // Independent of the curated premises, correlated with each other, never
  // fabricated: no grid ⇒ the unavailable reason is shown instead of numbers.
  function buildModelLanesBlock(p, started) {
    const pct1 = (v) => `${(Number(v || 0) * 100).toFixed(1)}%`;
    const kidsPct = (v) => `${(Number(v || 0) * 100).toFixed(0)}%`;
    const mp = p.model_picks;
    if (!mp) return ""; // drops generated before this shipped — says nothing rather than faking it
    if (!mp.available) {
      return `<div class="model-lanes model-lanes-unavailable" title="The model lanes need the one-matrix grid — when it cannot be built, the reason is shown instead of a fabricated pick.">
        <span class="model-badge model-badge-dim">MODEL ANALYSIS</span>
        <span class="model-unavailable-reason">${escapeHtml(mp.reason || "Unavailable — grid could not be built for this fixture.")}</span>
      </div>`;
    }

    const inSlip = (lane) => slipContains(p.event_id, lane === "favourite" ? "model_favourite" : "model_value");

    const laneHtml = (sub, lane) => {
      if (!sub) return "";
      const price = sub.price;
      const evHtml =
        sub.ev_pct === null || sub.ev_pct === undefined
          ? `<span class="model-lane-ev model-ev-none" title="No external price exists for this market — fair odds shown; EV is never scored against a self-synthesised line.">no book price — fair only</span>`
          : `<span class="model-lane-ev ${sub.ev_pct >= 0 ? "model-ev-pos" : "model-ev-neg"}" title="EV = grid probability × best available price − 1. Prices come from ${escapeHtml(
              price ? (price.source === "the_odds_api" ? "The Odds API (live)" : "market odds consensus") : "unknown"
            )} — always verify before staking.">EV ${sub.ev_pct >= 0 ? "+" : ""}${Number(sub.ev_pct).toFixed(1)}%${price ? ` @ ${escapeHtml(price.provider || "")} ${Number(price.decimal).toFixed(2)}` : ""}</span>`;
      const coinc = sub.coincidence
        ? `<span class="model-coincide" title="The model's pick for this lane matches the curated premise above — one opinion shown twice, not two independent confirmations.">coincides with curated pick</span>`
        : "";
      const kidLegs = sub.children && Array.isArray(sub.children.legs) ? sub.children.legs : [];
      const kidChips = kidLegs.length
        ? `<div class="model-kids" title="Subset markets settled by every scoreline of this pick. All hit if the pick hits; any can hit while the pick misses.">
             <span class="model-kids-label">CHILDREN</span>
             ${kidLegs
               .map(
                 (l) =>
                   `<span class="children-chip tabular" title="${escapeHtml(l.key)} — conditional 100% given this pick settles. One correlated position.">${escapeHtml(l.label)} <b>${kidsPct(l.prob)}</b></span>`
               )
               .join("")}
           </div>`
        : `<div class="model-kids model-kids-empty"><span class="model-kids-label">CHILDREN</span><span class="children-none">None — no companion market is guaranteed by this pick</span></div>`;
      const kind = lane === "favourite" ? "model_favourite" : "model_value";
      const button = started
        ? `<button type="button" class="btn-slip-mini btn-slip-mini-locked" disabled aria-disabled="true" title="Game has started — staking is closed">🔒 Started</button>`
        : `<button type="button" class="btn-slip-mini ${inSlip(lane) ? "in-slip" : ""}" data-slip-model="${escapeHtml(
            kind
          )}" data-slip-event="${escapeHtml(p.event_id)}" title="Add this model-lane selection to your slip as a separate pick with its own stake control">${
            inSlip(lane) ? "✓ In Slip" : "+ Slip"
          }</button>`;
      return `<div class="model-lane">
        <div class="model-lane-top">
          <span class="model-lane-tag ${lane === "value" ? "model-tag-value" : ""}">${lane === "favourite" ? "FAVOURITE · MOST LIKELY" : "VALUE · BEST EDGE"}</span>
          <span class="model-lane-pick">${escapeHtml(sub.label)}</span>
          <span class="model-lane-prob tabular" title="Grid probability for this market">${pct1(sub.prob)}</span>
          ${button}
        </div>
        <div class="model-lane-meta tabular">fair ${sub.fair_odds ? Number(sub.fair_odds).toFixed(2) : "—"} ${evHtml} ${coinc}</div>
        ${kidChips}
      </div>`;
    };

    const favHtml = laneHtml(mp.favourite, "favourite");
    const valueHtml = mp.value
      ? laneHtml(mp.value, "value")
      : `<div class="model-lane model-lane-pass">
          <div class="model-lane-top">
            <span class="model-lane-tag model-tag-value">VALUE · BEST EDGE</span>
            <span class="model-lane-pick model-pass">No bet — ${escapeHtml(mp.value_reason || "no positive edge at available prices.")}</span>
          </div>
        </div>`;

    return `<div class="model-lanes">
      <div class="model-lanes-head">
        <span class="model-badge">MODEL ANALYSIS</span>
        <span class="model-lanes-title">The model's own call — off the same grid, not the curated premises above</span>
      </div>
      ${favHtml}
      ${valueHtml}
      <div class="model-lanes-note">Both lanes are one correlated view (same grid) — never independent confirmation · not yet graded on real results · curated premises keep the track record &amp; the slip by default.</div>
    </div>`;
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
    const isLiveOdds = p.odds && p.odds.source === "the_odds_api";
    // Data-driven grid: live feeds may return >4 books; show up to 4, always
    // keeping the best-priced book visible. Estimate path keeps legacy order.
    let bookOrder = Object.keys(books).slice(0, 4);
    if (bestBook && !bookOrder.includes(bestBook)) {
      bookOrder = [...bookOrder.slice(0, 3), bestBook];
    }
    const oddsNote = isLiveOdds
      ? `Live quotes via The Odds API${p.odds.fetched_at ? ` · fetched ${escapeHtml(String(p.odds.fetched_at).slice(11, 16))} UTC` : ""} — prices move; verify before staking.`
      : "Model-estimated prices — not live bookmaker quotes. Verify before staking.";
    const evTitle = isLiveOdds
      ? "Expected value vs the best live price on The Odds API"
      : "Expected value vs the model-estimated best price";

    const noEdge = !(p.kelly_stake_pct > 0);
    const stakeCash = noEdge ? 0 : Math.round((state.bankroll * p.kelly_stake_pct) / 100);
    const stakeHtml = noEdge
      ? `<span>Rec Stake: <span class="stake-amt" style="color:var(--amber);">No stake · no model edge</span></span>`
      : `<span>Rec Stake: <span class="stake-amt">${escapeHtml(state.currency)}${stakeCash.toLocaleString()} (${p.kelly_stake_pct}%)</span></span>`;

    const bd = p.breakdown || {};
    const headlines = (p.sentiment && p.sentiment.headlines) || [];
    // Taken effect? (kickoff passed / live / finished / graded) — locks staking and fades the grid.
    const outcome = predictionOutcome(p);
    const started = outcome !== null;
    const inSlip = slipContains(p.event_id, "curated");
    const statusChip = started
      ? `<span class="status-chip tabular" title="${escapeHtml(outcome.title)}">${escapeHtml(p.status_desc || (p.status_state === "in" ? "In Play" : "Taken Effect"))}</span>`
      : "";
    const hsScore = toScore(p.home_score);
    const asScore = toScore(p.away_score);
    const scoreChip =
      hsScore !== null && asScore !== null
        ? `<span class="status-chip tabular" style="color:var(--text-primary); border-color:var(--border-strong); font-size:10.5px; padding:1px 9px;" title="Match score">${hsScore} - ${asScore}</span>`
        : "";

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
              ${statusChip}
              ${scoreChip}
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

          <!-- Col 3: Triggered Stat Rule & Curated Premise (+ model analysis lanes beneath) -->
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

            ${buildChildrenRow(p, started)}

            ${buildModelLanesBlock(p, started)}

            <div class="action-row">
              <span class="stake-verdict tone-${escapeHtml(p.stake_action_tone)}">● ${escapeHtml(p.stake_action)}</span>
              <span style="color:var(--text-muted); font-size:11px;">${isExpanded ? "Hide Intel ▲" : "Deep Dive ▼"}</span>
            </div>
          </div>

          <!-- Col 4: Bookmaker Odds Comparison -->
          <div class="pred-odds-col ${started ? "has-outcome" : ""}">
            ${
              outcome
                ? `<div class="outcome-fade outcome-${outcome.kind}" title="${escapeHtml(outcome.title)}"><span class="outcome-tag outcome-tag-${outcome.kind}">${escapeHtml(outcome.label)}</span></div>`
                : ""
            }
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

            <div class="odds-note">${oddsNote}</div>
            <div class="ev-stake-strip tabular">
              <span>Edge: <span class="ev-pill" title="${evTitle}">${p.ev_edge_pct >= 0 ? "+" : ""}${p.ev_edge_pct.toFixed(1)}% EV</span></span>
              ${stakeHtml}
              ${
                started
                  ? inSlip
                    ? `<button
                        type="button"
                        class="btn-slip in-slip"
                        data-slip-id="${escapeHtml(p.event_id)}"
                        title="Game already started — click to remove from your slip"
                      >✓ In Slip</button>`
                    : `<button
                        type="button"
                        class="btn-slip btn-slip-locked"
                        disabled
                        aria-disabled="true"
                        title="This game has already kicked off — staking is closed"
                      >🔒 Game started</button>`
                  : `<button
                        type="button"
                        class="btn-slip ${inSlip ? "in-slip" : ""}"
                        data-slip-id="${escapeHtml(p.event_id)}"
                      >${inSlip ? "✓ In Slip" : "+ Add to Slip"}</button>`
              }
            </div>
          </div>
        </div>

        <!-- Deep-Dive Pre-Stake Drawer -->
        <div class="pred-drawer">
          ${buildOneMatrixHtml(p)}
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
                      <a href="${escapeHtml(safeUrl(h.link))}" target="_blank" rel="noopener noreferrer" class="news-link">${escapeHtml(h.title)}</a>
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
      if (state.kickoffDay !== "ALL" && (p.kickoff_utc || "").slice(0, 10) !== state.kickoffDay) {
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
      els.predictionsContainer.innerHTML = `<div class="empty-state">No picks match your filters for this drop. Try "All days" kickoff, "All Ranked Picks", or a lower Min Win Likelihood.</div>`;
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

  function oddsTransparencyBlock() {
    const feed = state.oddsFeed;
    const live = feed && feed.matched > 0;
    if (live) {
      const quota = feed.quota && feed.quota.remaining != null ? ` Quota remaining this month: <strong>${escapeHtml(String(feed.quota.remaining))}</strong> requests.` : "";
      return `
      <div class="tactical-box" style="border-color: var(--emerald-border, rgba(16,185,129,0.35));">
        <strong>✅ Live odds feed:</strong> Prices for <strong>h2h (straight win) and Over 2.5 Goals</strong> picks are
        <strong>live quotes from The Odds API</strong> (Pinnacle, 1xBet, Betway, William Hill and other EU/UK books,
        fetched ${feed.fetched_at ? escapeHtml(String(feed.fetched_at).replace("T", " ").slice(0, 16)) + " UTC" : "recently"},
        ${feed.matched} fixture${feed.matched === 1 ? "" : "s"} matched). Other markets — BTTS, corners, cards, double-chance fades — are
        <strong>model-derived estimates</strong> anchored to the market feed and are labeled as such on each pick.
        EV and stake suggestions use the best displayed price. Prices move constantly — verify with your bookmaker
        before staking. Research/education use only · 18+ / play responsibly.${quota}
      </div>`;
    }
    return `
      <div class="tactical-box" style="border-color: var(--amber-border, rgba(245,158,11,0.35));">
        <strong>⚠️ Odds transparency:</strong> The prices shown are
        <strong>model-derived estimates</strong> anchored to a single market feed — not live bookmaker quotes.
        (Set <code>ODDS_API_KEY</code> on the server to switch straight-win and Over 2.5 picks to live quotes from The Odds API.)
        EV and stake suggestions are calculated against those estimates. Verify real prices and terms with your
        bookmaker before staking. Research/education use only · 18+ / play responsibly.
      </div>`;
  }

  function populateRulesModal() {
    const cats = Object.values(state.categories || {});
    els.rulesModalContent.innerHTML = `
      ${oddsTransparencyBlock()}
      <div class="tactical-box">
        <strong>How Win Likelihood (%) Is Computed:</strong><br/>
        <code>Logit(P_win) = 0.52·Logit(Season_70%+_Prior) + 0.48·Logit(Poisson/NegBin_Sim) + Confluence_Boost + Form_Momentum + Live_Sentiment_&_Steam</code>
        <br/><br/>
        Every individual match is strictly ranked from <strong>#1 Highest Win Likelihood</strong> down, cross-checked against the displayed bookmaker set — live EU/UK quotes via The Odds API for straight-win and Over 2.5 markets when the server key is configured, otherwise model-derived estimates — for positive Expected Value (+EV) and Quarter-Kelly staking discipline.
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

  function slipIdFor(eventId, kind) {
    return `${eventId}:${kind || "curated"}`;
  }

  function itemSlipId(item) {
    return (item && item.slip_id) || slipIdFor(item && item.event_id, (item && item.pick_kind) || "curated");
  }

  function slipContains(eventId, kind) {
    const slipId = slipIdFor(eventId, kind);
    return state.bookingSlip.some((x) => itemSlipId(x) === slipId);
  }

  function loadBookingSlip() {
    try {
      const raw = localStorage.getItem("statedge_booking_slip");
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          // Migrate legacy items (pre model-lanes): event-scoped slip entries
          // become explicit 'curated' selections with a composite slip_id.
          state.bookingSlip = parsed.map((item) => {
            if (item && !item.pick_kind) {
              return { ...item, pick_kind: "curated", slip_id: slipIdFor(item.event_id, "curated") };
            }
            if (item && !item.slip_id) return { ...item, slip_id: slipIdFor(item.event_id, item.pick_kind) };
            return item;
          });
        }
      }
    } catch {}
    renderBookingSlip();
  }

  function saveBookingSlip() {
    try {
      localStorage.setItem("statedge_booking_slip", JSON.stringify(state.bookingSlip));
    } catch {}
  }

  function getSlipItemPick(item) {
    if (item.pick_selection) return item.pick_selection;
    if (item.recommended_market) return item.recommended_market;
    const live = state.predictions.find((p) => p.event_id === item.event_id);
    return (live && live.pick_selection) || "Selection";
  }

  function getSlipCombinedOdds() {
    if (!state.bookingSlip.length) return 1;
    return state.bookingSlip.reduce((acc, item) => acc * (Number(item.best_odds) || 1), 1);
  }

  function buildSlipItemFromPrediction(pred, kind) {
    if (kind === "curated") {
      // NOTE: prediction payloads use win_likelihood_pct and nest odds under pred.odds —
      // reading top-level best_odds/win_probability_pct (as an earlier version did)
      // silently wrote 1.50 / 0.0% into every slip item.
      const predOdds = pred.odds && typeof pred.odds.best_odds === "number" ? pred.odds.best_odds : null;
      return {
        slip_id: slipIdFor(pred.event_id, "curated"),
        pick_kind: "curated",
        event_id: pred.event_id,
        home_team: pred.home_team,
        away_team: pred.away_team,
        league_name: pred.league_name,
        kickoff_utc: pred.kickoff_utc,
        recommended_market: pred.pick_selection || "",
        win_probability_pct: typeof pred.win_likelihood_pct === "number" ? pred.win_likelihood_pct : 0,
        best_bookie: (pred.odds && pred.odds.best_bookmaker) || "Best Available",
        best_odds: predOdds != null ? predOdds : 0,
        odds_source: (pred.odds && pred.odds.source) || "model_estimate",
        ev_edge_pct: pred.ev_edge_pct,
        stake_action: pred.stake_action,
      };
    }
    const which = kind === "model_favourite" ? "favourite" : "value";
    const sub = pred.model_picks && pred.model_picks.available ? pred.model_picks[which] : null;
    if (!sub) return null; // grid unavailable or pass — nothing to add, never fabricated
    const price = sub.price || null;
    const oddsSource = price ? price.source : "model_fair";
    return {
      slip_id: slipIdFor(pred.event_id, kind),
      pick_kind: kind,
      event_id: pred.event_id,
      home_team: pred.home_team,
      away_team: pred.away_team,
      league_name: pred.league_name,
      kickoff_utc: pred.kickoff_utc,
      recommended_market: sub.label,
      win_probability_pct: +(Number(sub.prob || 0) * 100).toFixed(1),
      best_bookie: price ? price.provider || (price.source === "the_odds_api" ? "The Odds API" : "Market Consensus") : "Model fair price",
      best_odds: price ? Number(price.decimal) : Number(sub.fair_odds) || 0,
      odds_source: oddsSource,
      ev_edge_pct: sub.ev_pct === null || sub.ev_pct === undefined ? null : sub.ev_pct,
      stake_action: sub.ev_pct != null && sub.ev_pct > 0 ? "MODEL VALUE" : "MODEL · NO EDGE",
      model_key: sub.key,
      model_lane: which,
      coincidence: !!sub.coincidence,
    };
  }

  function toggleSlipItem(eventId, kind = "curated") {
    const slipId = slipIdFor(eventId, kind);
    const existingIdx = state.bookingSlip.findIndex((x) => itemSlipId(x) === slipId);
    if (existingIdx >= 0) {
      state.bookingSlip.splice(existingIdx, 1);
    } else {
      const pred = state.predictions.find((p) => p.event_id === eventId);
      if (!pred) return;
      // Staking is closed once the game has taken effect.
      if (predictionStarted(pred)) return;
      const item = buildSlipItemFromPrediction(pred, kind);
      if (item) state.bookingSlip.push(item);
    }
    saveBookingSlip();
    renderBookingSlip();
    renderPredictions();
  }

  function removeSlipItemById(slipId) {
    const idx = state.bookingSlip.findIndex((x) => itemSlipId(x) === slipId);
    if (idx >= 0) {
      state.bookingSlip.splice(idx, 1);
      saveBookingSlip();
      renderBookingSlip();
      renderPredictions();
    }
  }

    // Repair slip items saved by older versions (or refreshed predictions) by
    // re-deriving odds/probability/bookmaker from the live prediction payloads.
    function refreshSlipFromPredictions() {
      if (!state.bookingSlip.length || !state.predictions.length) return;
      let changed = false;
      for (const item of state.bookingSlip) {
        const pred = state.predictions.find((p) => p.event_id === item.event_id);
        if (!pred) continue;
        if (item.pick_kind && item.pick_kind !== "curated") {
          const which = item.pick_kind === "model_favourite" ? "favourite" : "value";
          const sub = pred.model_picks && pred.model_picks.available ? pred.model_picks[which] : null;
          if (!sub) continue; // grid unavailable on this refresh — keep the item, flag nothing (honest: stale)
          const price = sub.price || null;
          const nextOdds = price ? Number(price.decimal) : Number(sub.fair_odds) || 0;
          const nextProb = +(Number(sub.prob || 0) * 100).toFixed(1);
          const nextSource = price ? price.source : "model_fair";
          const nextBookie = price ? price.provider || "Market Consensus" : "Model fair price";
          if (nextOdds && Number(item.best_odds) !== nextOdds) { item.best_odds = nextOdds; changed = true; }
          if (Number(item.win_probability_pct) !== nextProb) { item.win_probability_pct = nextProb; changed = true; }
          if (item.best_bookie !== nextBookie) { item.best_bookie = nextBookie; changed = true; }
          if (item.odds_source !== nextSource) { item.odds_source = nextSource; changed = true; }
          if (item.recommended_market !== sub.label) { item.recommended_market = sub.label; changed = true; }
          const nextEv = sub.ev_pct === null || sub.ev_pct === undefined ? null : sub.ev_pct;
          if (item.ev_edge_pct !== nextEv) { item.ev_edge_pct = nextEv; changed = true; }
          continue;
        }
        const odds = pred.odds && typeof pred.odds.best_odds === "number" ? pred.odds.best_odds : null;
        if (odds != null && Number(item.best_odds) !== odds) {
          item.best_odds = odds;
          changed = true;
        }
        if (typeof pred.win_likelihood_pct === "number" && Number(item.win_probability_pct) !== pred.win_likelihood_pct) {
          item.win_probability_pct = pred.win_likelihood_pct;
          changed = true;
        }
        const bookie = (pred.odds && pred.odds.best_bookmaker) || null;
        if (bookie && item.best_bookie !== bookie) {
          item.best_bookie = bookie;
          changed = true;
        }
        const src = (pred.odds && pred.odds.source) || null;
        if (src && item.odds_source !== src) {
          item.odds_source = src;
          changed = true;
        }
        if (pred.pick_selection && item.recommended_market !== pred.pick_selection) {
          item.recommended_market = pred.pick_selection;
          changed = true;
        }
      }
      if (changed) {
        saveBookingSlip();
        renderBookingSlip();
      }
    }

  function renderBookingSlip() {
    const count = state.bookingSlip.length;
    const combinedOdds = getSlipCombinedOdds();
    const stake = Number(state.slipStake) || 0;
    const payout = stake * combinedOdds;

    if (els.slipFabCount) els.slipFabCount.textContent = String(count);
    if (els.slipFabOdds) els.slipFabOdds.textContent = `${combinedOdds.toFixed(2)}x`;
    if (els.slipCurrencyLabel) els.slipCurrencyLabel.textContent = state.currency;
    if (els.slipTotalSelections) els.slipTotalSelections.textContent = String(count);
    if (els.slipCombinedOdds) els.slipCombinedOdds.textContent = combinedOdds.toFixed(2);
    if (els.slipPotentialPayout) {
      els.slipPotentialPayout.textContent = `${state.currency}${payout.toLocaleString(undefined, {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      })}`;
    }

    if (!els.slipItemsList) return;
    if (!count) {
      els.slipItemsList.innerHTML = `<div class="empty-state" style="padding:24px 16px;">No picks in your booking slip yet. Click <strong>+ Add to Slip</strong> on any prediction card.</div>`;
      return;
    }

    const KIND_LABEL = { curated: "CURATED", model_favourite: "MODEL · FAV", model_value: "MODEL · VALUE" };
    const SOURCE_LABEL = {
      the_odds_api: "Live quote",
      market_odds: "Market consensus",
      model_estimate: "Model estimate",
      model_fair: "Model fair odds — not bookable",
    };
    const anyFair = state.bookingSlip.some((x) => x.odds_source === "model_fair");
    const fairNote = anyFair
      ? `<div class="slip-fairnote">Includes selections priced at <b>model fair odds</b> — no bookmaker offers them; the combined price is indicative only. Verify every leg before staking.</div>`
      : "";

    els.slipItemsList.innerHTML =
      state.bookingSlip
        .map(
          (item) => `
        <div class="slip-item">
          <div class="slip-item-main">
            <div class="slip-item-match">${escapeHtml(item.home_team)} vs ${escapeHtml(item.away_team)}</div>
            <div class="slip-item-meta">${escapeHtml(item.league_name)} · ${escapeHtml(formatKickoff(item.kickoff_utc))} · ${escapeHtml(
              SOURCE_LABEL[item.odds_source] || item.odds_source || ""
            )}</div>
            <div class="slip-item-pick"><span class="slip-kind slip-kind-${escapeHtml(item.pick_kind || "curated")}">${escapeHtml(
              KIND_LABEL[item.pick_kind || "curated"]
            )}</span> ${escapeHtml(item.pick_selection || item.recommended_market || "Selection")} (${Number(item.win_probability_pct || 0).toFixed(1)}%)</div>
          </div>
          <div class="slip-item-right">
            <span class="slip-item-odds tabular">${Number(item.best_odds).toFixed(2)}</span>
            <button type="button" class="slip-remove-btn" data-remove-slip="${escapeHtml(itemSlipId(item))}" title="Remove">&times;</button>
          </div>
        </div>
      `
        )
        .join("") + fairNote;
  }

  function printBookingSlip() {
    if (!state.bookingSlip.length) {
      alert("Add at least one prediction to your booking slip before printing.");
      return;
    }
    const combinedOdds = getSlipCombinedOdds();
    const stake = Number(state.slipStake) || 0;
    const payout = stake * combinedOdds;
    const slipRef = `SE70-${Date.now().toString(36).toUpperCase().slice(-6)}`;
    const nowStr = new Date().toLocaleString("en-GB", { timeZone: "UTC" }) + " UTC";

    els.printableSlip.innerHTML = `
      <div class="print-header">
        <div class="print-title">BOMBELE SLIP</div>
        <div class="print-sub">Bookmaker: <strong>${escapeHtml(state.slipBookie)}</strong> · Ref: ${slipRef}</div>
        <div class="print-sub">Generated: ${escapeHtml(nowStr)}</div>
      </div>
      ${state.bookingSlip
        .map(
          (item, i) => `
          <div class="print-row">
            <div class="print-row-top">
              <span>${i + 1}. ${escapeHtml(item.home_team)} vs ${escapeHtml(item.away_team)}</span>
              <span>@${Number(item.best_odds).toFixed(2)}</span>
            </div>
            <div class="print-row-pick">Pick: ${escapeHtml(item.pick_selection || item.recommended_market || "Selection")} <span style="opacity:0.72;">[${escapeHtml(
              { curated: "CURATED", model_favourite: "MODEL · FAV", model_value: "MODEL · VALUE" }[item.pick_kind || "curated"]
            )}]</span></div>
            <div class="print-row-meta">${escapeHtml(item.league_name)} · ${escapeHtml(formatKickoff(item.kickoff_utc))} · Model: ${Number(item.win_probability_pct || 0).toFixed(1)}% · ${escapeHtml(
              { the_odds_api: "live quote", market_odds: "market consensus", model_estimate: "model estimate", model_fair: "MODEL FAIR ODDS — not bookable" }[item.odds_source] || item.odds_source || ""
            )}</div>
          </div>
        `
        )
        .join("")}
      <div class="print-summary">
        <div class="print-summary-line"><span>Selections:</span><strong>${state.bookingSlip.length}</strong></div>
        <div class="print-summary-line"><span>Combined Odds:</span><strong>${combinedOdds.toFixed(2)}</strong></div>
        <div class="print-summary-line"><span>Total Stake:</span><strong>${escapeHtml(state.currency)}${stake.toFixed(2)}</strong></div>
        <div class="print-summary-line"><span>Potential Payout:</span><strong>${escapeHtml(state.currency)}${payout.toFixed(2)}</strong></div>
      </div>
      <div class="print-footer">Take this slip to ${escapeHtml(state.slipBookie)} to place your bet.</div>
      <div class="print-footer" style="margin-top:4px;">${
        state.bookingSlip.some((x) => x.odds_source === "model_fair")
          ? "Some selections are priced at model fair odds, which no bookmaker offers — the combined price is indicative only; verify each leg with your bookmaker before staking."
          : state.bookingSlip.every((x) => x.odds_source === "the_odds_api")
            ? `Prices are live quotes from The Odds API (snapshot at fetch time) — confirm they still stand with ${escapeHtml(state.slipBookie)} before staking.`
            : `Prices are model estimates — confirm the actual price and terms with ${escapeHtml(state.slipBookie)} before staking.`
      } 18+ / play responsibly.</div>
    `;
    window.print();
  }

  async function copyBookingSlip() {
    if (!state.bookingSlip.length) return;
    const combinedOdds = getSlipCombinedOdds();
    const stake = Number(state.slipStake) || 0;
    const payout = stake * combinedOdds;
    const slipOddsLive =
      state.bookingSlip.length > 0 && state.bookingSlip.every((x) => x.odds_source === "the_odds_api");
    const slipHasFair = state.bookingSlip.some((x) => x.odds_source === "model_fair");
    const slipOddsNote = slipHasFair
      ? "Note: some selections are model fair odds — no bookmaker offers them; combined price is indicative only."
      : slipOddsLive
        ? "Note: prices were live via The Odds API when fetched — verify they are still available before placing your bet."
        : "Note: odds are model estimates — verify the actual price with your bookmaker before staking.";
    const lines = [
      `BOMBELE SLIP (${state.slipBookie})`,
      ...state.bookingSlip.map(
        (item, i) =>
          `${i + 1}. [${{ curated: "CURATED", model_favourite: "MODEL · FAV", model_value: "MODEL · VALUE" }[item.pick_kind || "curated"]}] ${item.home_team} vs ${item.away_team} — ${getSlipItemPick(item)} @ ${Number(item.best_odds).toFixed(2)} (${Number(item.win_probability_pct || 0).toFixed(1)}%)`
      ),
      `Selections: ${state.bookingSlip.length} | Combined Odds: ${combinedOdds.toFixed(2)} | Stake: ${state.currency}${stake.toFixed(2)} | Potential Payout: ${state.currency}${payout.toFixed(2)}`,
      slipOddsNote,
    ];
    try {
      await navigator.clipboard.writeText(lines.join("\n"));
      const orig = els.copySlipBtn.textContent;
      els.copySlipBtn.textContent = "✓ Copied!";
      setTimeout(() => {
        els.copySlipBtn.textContent = orig;
      }, 1500);
    } catch {}
  }

  document.addEventListener("click", (e) => {
    const addBtn = e.target.closest("[data-slip-id]");
    if (addBtn) {
      e.stopPropagation();
      toggleSlipItem(addBtn.getAttribute("data-slip-id"), "curated");
      return;
    }
    const modelBtn = e.target.closest("[data-slip-model]");
    if (modelBtn) {
      e.stopPropagation();
      toggleSlipItem(modelBtn.getAttribute("data-slip-event"), modelBtn.getAttribute("data-slip-model"));
      return;
    }
    const remBtn = e.target.closest("[data-remove-slip]");
    if (remBtn) {
      e.stopPropagation();
      removeSlipItemById(remBtn.getAttribute("data-remove-slip"));
      return;
    }
  });

  if (els.slipFab) {
    els.slipFab.addEventListener("click", () => {
      openModal(els.bookingSlipModal);
      renderBookingSlip();
    });
  }
  if (els.slipBookieSelect) {
    els.slipBookieSelect.addEventListener("change", (e) => {
      state.slipBookie = e.target.value;
    });
  }
  if (els.slipStakeInput) {
    els.slipStakeInput.addEventListener("input", (e) => {
      state.slipStake = Math.max(0, Number(e.target.value) || 0);
      renderBookingSlip();
    });
  }
  if (els.clearSlipBtn) {
    els.clearSlipBtn.addEventListener("click", () => {
      state.bookingSlip = [];
      saveBookingSlip();
      renderBookingSlip();
      renderPredictions();
    });
  }
  if (els.copySlipBtn) els.copySlipBtn.addEventListener("click", copyBookingSlip);
  if (els.printSlipBtn) els.printSlipBtn.addEventListener("click", printBookingSlip);

  loadBookingSlip();
  init();
})();
