/**
 * Ziddi Web Coach Dashboard Controller
 * Web-only portal for approved coaches (users.is_coach === true && approved Trainer).
 * Connects to /api/v1/coach/**, /api/v1/coaching/**, /api/v1/exercises, /api/v1/recipes, /api/v1/injuries.
 */

const ZiddiCoach = {
  coachUser: null,
  trainerProfile: null,
  trainees: [],
  filteredSearch: "",
  rosterFilter: "all", // all | injury | pending | active_today

  selectedClientId: null,
  selectedEnrollment: null,
  activeTab: "gym", // gym | recovery | diet | logbook | qa

  // Active trainee fetched payloads
  overviewData: null,
  gymData: null,
  dietData: null,
  recoveryData: null,
  logbookData: null,
  heatmapData: [],
  balanceData: null,
  qaData: [],

  // Editable drafts
  gymDraft: null,
  activeGymDay: 1,
  recoveryDraft: null,
  dietDraft: null,
  activeDietDay: 1,

  // Logbook filter state
  logFilterType: "all",
  logFilterPreset: "30d", // 7d | 30d | all | custom
  logStartDate: "",
  logEndDate: "",
  logSearchQuery: "",

  // Cached catalogs for pickers
  exercisesCatalog: null,
  recipesCatalog: null,
  injuriesCatalog: null,

  // Picker modal callbacks
  exercisePickerCtx: null,
  recipePickerCtx: null,
  _isVerifying: false,
  _lastVerifiedUserId: null,

  // ---------------------------------------------------------------------------
  // Utilities & Formatting
  // ---------------------------------------------------------------------------
  escapeHtml(val) {
    if (val === null || val === undefined) return "";
    return String(val)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  },

  formatDate(dateStr) {
    if (!dateStr) return "—";
    try {
      const d = new Date(dateStr.length === 10 ? `${dateStr}T00:00:00` : dateStr);
      if (isNaN(d.getTime())) return String(dateStr);
      return d.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
    } catch (e) {
      return String(dateStr);
    }
  },

  formatDateTime(dtStr) {
    if (!dtStr) return "—";
    try {
      const d = new Date(dtStr);
      if (isNaN(d.getTime())) return String(dtStr);
      return d.toLocaleString("en-IN", {
        day: "numeric",
        month: "short",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit"
      });
    } catch (e) {
      return String(dtStr);
    }
  },

  formatTimeOnly(dtStr) {
    if (!dtStr) return "";
    try {
      const d = new Date(dtStr);
      if (isNaN(d.getTime())) return "";
      return d.toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" });
    } catch (e) {
      return "";
    }
  },

  formatDuration(secs) {
    if (!secs && secs !== 0) return "—";
    const s = Number(secs);
    if (s < 60) return `${s}s`;
    const mins = Math.floor(s / 60);
    const rem = s % 60;
    return rem > 0 ? `${mins}m ${rem}s` : `${mins}m`;
  },

  getInitials(name) {
    const clean = (name || "A").trim();
    const parts = clean.split(/\s+/);
    if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
    return clean.substring(0, 2).toUpperCase();
  },

  showToast(message, isError = false) {
    const el = document.getElementById("coachToast");
    if (!el) return;
    el.textContent = message;
    el.className = `coach-toast show${isError ? " error" : ""}`;
    clearTimeout(this._toastTimer);
    this._toastTimer = setTimeout(() => {
      el.classList.remove("show");
    }, 4000);
  },

  async apiJson(url, options = {}) {
    const res = await fetch(url, {
      headers: { "Content-Type": "application/json", ...(options.headers || {}) },
      ...options
    });
    const text = await res.text();
    let json = {};
    try {
      json = text ? JSON.parse(text) : {};
    } catch (e) {
      json = { message: text };
    }
    if (!res.ok || json.status === "error") {
      throw new Error(json.message || `Request failed (${res.status})`);
    }
    return json;
  },

  getQueryParam(name) {
    try {
      return new URL(window.location.href).searchParams.get(name);
    } catch (e) {
      return null;
    }
  },

  setQueryParam(name, value) {
    try {
      const url = new URL(window.location.href);
      if (value) url.searchParams.set(name, value);
      else url.searchParams.delete(name);
      window.history.replaceState({}, "", url.toString());
    } catch (e) {}
  },

  // ---------------------------------------------------------------------------
  // Bootstrapping & Auth Gate
  // ---------------------------------------------------------------------------
  init() {
    this.verifyAndRender(true);
  },

  onAuthChanged() {
    const current = typeof ZiddiAuth !== "undefined" ? ZiddiAuth.getUser() : null;
    const currentId = current ? current.id : null;
    if (this._isVerifying && currentId === this._lastVerifiedUserId) {
      return;
    }
    if (currentId !== this._lastVerifiedUserId) {
      this.selectedClientId = null;
      this.trainees = [];
      this.verifyAndRender(false);
    } else {
      this.renderHeaderAuth();
    }
  },

  renderHeaderAuth() {
    const el = document.getElementById("coachHeaderAuthContainer");
    if (!el) return;
    const user = typeof ZiddiAuth !== "undefined" ? ZiddiAuth.getUser() : null;
    if (user) {
      const shortName = (user.name || user.first_name || user.username || "Coach").split(" ")[0];
      el.innerHTML = `
        <button onclick="if(confirm('Sign out of Ziddi Coach Portal?')) ZiddiAuth.logout();" class="header-founders-btn" style="border-color: rgba(255,255,255,0.18); color: #E2E8F0; cursor: pointer;">
          👤 ${this.escapeHtml(shortName)} (Logout)
        </button>
      `;
    } else {
      el.innerHTML = `
        <button onclick="ZiddiAuth.openModal('signin')" class="header-founders-btn" style="background: linear-gradient(135deg, #10B981 0%, #059669 100%); color: #FFF; border: none; cursor: pointer;">
          🔐 Coach Sign In
        </button>
      `;
    }
  },

  async verifyAndRender(useUrlClient = false) {
    const mount = document.getElementById("coachAppMount");
    if (!mount) return;

    this.renderHeaderAuth();
    const storedUser = typeof ZiddiAuth !== "undefined" ? ZiddiAuth.getUser() : null;

    if (!storedUser || !storedUser.id || String(storedUser.id).startsWith("google-") || String(storedUser.id).startsWith("apple-")) {
      this._lastVerifiedUserId = null;
      this.coachUser = null;
      this.trainerProfile = null;
      this.renderLoginGate(mount);
      return;
    }

    this._isVerifying = true;
    this._lastVerifiedUserId = storedUser.id;
    mount.innerHTML = `
      <div class="coach-gate-card">
        <div style="font-size: 36px; margin-bottom: 12px;">🛡️</div>
        <h2 style="font-size: 22px; font-weight: 800; margin-bottom: 8px;">Verifying Coach Credentials...</h2>
        <p style="color: #94A3B8; font-size: 14px;">Checking coach role &amp; fetching your enrolled athlete roster.</p>
      </div>
    `;

    try {
      const userJson = await this.apiJson(`${ZIDDI_API_BASE}/api/v1/users/${storedUser.id}`);
      const freshUser = userJson.data || userJson;
      this.coachUser = freshUser;
      this._lastVerifiedUserId = freshUser.id;

      // Quietly update cached session only if key fields changed (without triggering re-entry)
      localStorage.setItem("ziddi_user", JSON.stringify(freshUser));
      if (typeof ZiddiAuth !== "undefined") {
        ZiddiAuth.setCookie("ziddi_user", JSON.stringify(freshUser), 30);
      }
      this.renderHeaderAuth();

      let trainer = null;
      try {
        const trainerJson = await this.apiJson(`${ZIDDI_API_BASE}/api/v1/coaching/trainers/user/${freshUser.id}`);
        trainer = trainerJson.data || null;
      } catch (e) {
        trainer = null;
      }
      this.trainerProfile = trainer;

      const isAuthorizedCoach =
        Boolean(freshUser.is_coach) &&
        trainer &&
        String(trainer.status || "").toLowerCase() === "approved";

      if (!isAuthorizedCoach) {
        this.renderRestrictedAccess(mount, freshUser, trainer);
        return;
      }

      // Load trainees roster
      await this.loadRoster();

      const urlClientId = useUrlClient ? this.getQueryParam("clientId") : null;
      if (urlClientId && this.trainees.some(t => t.client && t.client.id === urlClientId)) {
        await this.openTraineeWorkspace(urlClientId);
      } else {
        this.setQueryParam("clientId", null);
        this.renderRosterView();
      }
    } catch (err) {
      console.error("Coach verification failed:", err);
      mount.innerHTML = `
        <div class="coach-gate-card restricted">
          <div class="coach-badge-pill red">Connection Error</div>
          <h2 style="font-size: 24px; font-weight: 800; margin-bottom: 10px;">Unable to Load Coach Dashboard</h2>
          <p style="color: #94A3B8; font-size: 14px; margin-bottom: 22px;">${this.escapeHtml(err.message)}</p>
          <div style="display: flex; gap: 12px; justify-content: center; flex-wrap: wrap;">
            <button onclick="ZiddiCoach.verifyAndRender(true)" class="coach-btn-primary">Retry</button>
            <button onclick="ZiddiAuth.logout()" class="coach-btn-secondary">Sign Out</button>
          </div>
        </div>
      `;
    } finally {
      this._isVerifying = false;
    }
  },

  renderLoginGate(mount) {
    mount.innerHTML = `
      <div class="coach-gate-card">
        <div class="coach-badge-pill">📋 ZIDDI COACH PORTAL</div>
        <h1 style="font-size: 32px; font-weight: 900; margin-bottom: 12px;">Sign In as an Approved Coach</h1>
        <p style="font-size: 15px; color: #94A3B8; line-height: 1.65; margin-bottom: 28px;">
          Manage your enrolled athletes, review and edit their gym splits, injury rehab protocols, and 7-day diet plans, and inspect timestamped training &amp; nutrition logbooks.
        </p>
        <div style="display: flex; flex-direction: column; gap: 12px; max-width: 360px; margin: 0 auto;">
          <button onclick="ZiddiAuth.openModal('signin')" class="coach-btn-primary" style="width: 100%; padding: 15px;">
            <span>Sign In with Email / Password</span>
          </button>
          <button onclick="ZiddiAuth.loginWithGoogle()" class="coach-btn-secondary" style="width: 100%; padding: 14px; background: #FFF; color: #111827; font-weight: 800;">
            <span>🔵 Continue with Google</span>
          </button>
        </div>
        <p style="font-size: 12.5px; color: #64748B; margin-top: 22px;">
          Only accounts verified as Ziddi Coaches can access trainee workspaces.
        </p>
      </div>
    `;
  },

  renderRestrictedAccess(mount, user, trainer) {
    const statusText = trainer && trainer.status
      ? `Your trainer application status is currently: <strong>${this.escapeHtml(trainer.status.toUpperCase())}</strong>.`
      : "Your account is currently an athlete account without approved coach permissions.";

    mount.innerHTML = `
      <div class="coach-gate-card restricted">
        <div class="coach-badge-pill amber">🔒 COACHES ONLY</div>
        <h2 style="font-size: 28px; font-weight: 900; margin-bottom: 10px;">Coach Access Required</h2>
        <p style="color: #CBD5E1; font-size: 14.5px; line-height: 1.6; margin-bottom: 10px;">
          Signed in as <strong>${this.escapeHtml(user.name || user.username)}</strong> (${this.escapeHtml(user.email)}).
        </p>
        <p style="color: #94A3B8; font-size: 14px; line-height: 1.6; margin-bottom: 26px;">
          ${statusText} Contact the Ziddi admin team or apply through the Ziddi mobile app to become an approved coach.
        </p>
        <div style="display: flex; gap: 12px; justify-content: center; flex-wrap: wrap;">
          <a href="/" class="coach-btn-secondary">← Back to Home</a>
          <button onclick="ZiddiAuth.logout(); setTimeout(() => ZiddiAuth.openModal('signin'), 150);" class="coach-btn-purple">
            Switch Coach Account
          </button>
        </div>
      </div>
    `;
  },

  // ---------------------------------------------------------------------------
  // Roster View
  // ---------------------------------------------------------------------------
  async loadRoster() {
    const res = await this.apiJson(`${ZIDDI_API_BASE}/api/v1/coach/${this.coachUser.id}/trainees`);
    this.trainees = Array.isArray(res.data) ? res.data : [];
  },

  getFilteredTrainees() {
    const q = this.filteredSearch.trim().toLowerCase();
    return this.trainees.filter(t => {
      const c = t.client || {};
      if (q) {
        const hay = `${c.name || ""} ${c.username || ""} ${c.email || ""} ${c.primary_sport || ""} ${c.fitness_goal || ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      if (this.rosterFilter === "injury" && !t.active_injury) return false;
      if (this.rosterFilter === "pending") {
        const hasPending =
          (t.active_gym_split && t.active_gym_split.coach_review_status === "pending_review") ||
          (t.active_diet_plan && t.active_diet_plan.coach_review_status === "pending_review") ||
          (t.active_recovery_plan && t.active_recovery_plan.coach_review_status === "pending_review") ||
          (t.pending_questions_count || 0) > 0;
        if (!hasPending) return false;
      }
      if (this.rosterFilter === "active_today") {
        const todayStr = new Date().toISOString().slice(0, 10);
        if (t.last_activity_date !== todayStr) return false;
      }
      return true;
    });
  },

  renderRosterView() {
    const mount = document.getElementById("coachAppMount");
    if (!mount) return;

    const coachName = this.coachUser.name || this.coachUser.first_name || this.coachUser.username || "Coach";
    const trainer = this.trainerProfile || {};
    const injuryCount = this.trainees.filter(t => Boolean(t.active_injury)).length;
    const pendingReviewsCount = this.trainees.filter(t =>
      (t.active_gym_split && t.active_gym_split.coach_review_status === "pending_review") ||
      (t.active_diet_plan && t.active_diet_plan.coach_review_status === "pending_review") ||
      (t.active_recovery_plan && t.active_recovery_plan.coach_review_status === "pending_review")
    ).length;
    const pendingQaCount = this.trainees.reduce((acc, t) => acc + (t.pending_questions_count || 0), 0);

    const filtered = this.getFilteredTrainees();

    mount.innerHTML = `
      <!-- Coach Top Hero -->
      <div class="coach-top-hero">
        <div class="coach-profile-block">
          ${this.coachUser.profile_picture_url
            ? `<img src="${this.escapeHtml(this.coachUser.profile_picture_url)}" alt="${this.escapeHtml(coachName)}" class="coach-avatar">`
            : `<div class="coach-avatar">${this.escapeHtml(this.getInitials(coachName))}</div>`}
          <div>
            <div style="display: flex; align-items: center; gap: 10px; flex-wrap: wrap;">
              <h1 style="font-size: 26px; font-weight: 900; margin: 0;">Coach ${this.escapeHtml(coachName)}</h1>
              <span class="coach-badge-pill" style="margin: 0;">✓ APPROVED COACH</span>
            </div>
            <p style="font-size: 13.5px; color: #94A3B8; margin: 4px 0 0 0;">
              ${this.escapeHtml(trainer.specialization || "Strength, Conditioning & Recovery")}
              · Capacity: <strong style="color:#FFF;">${this.trainees.length} / ${trainer.max_trainees || 20}</strong> Athletes
              ${trainer.rating_count ? `· ⭐ ${trainer.rating_avg} (${trainer.rating_count})` : ""}
            </p>
          </div>
        </div>

        <div style="display: flex; gap: 10px; flex-wrap: wrap;">
          <button onclick="ZiddiCoach.openInviteModal()" class="coach-btn-primary">➕ Invite Athlete</button>
          <button onclick="ZiddiCoach.refreshRoster()" class="coach-btn-secondary">🔄 Refresh</button>
        </div>
      </div>

      <!-- KPI Cards -->
      <div class="coach-kpi-grid">
        <div class="coach-kpi-card">
          <div class="coach-kpi-label">Active Athletes</div>
          <div class="coach-kpi-value" style="color: #34D399;">${this.trainees.length}</div>
        </div>
        <div class="coach-kpi-card">
          <div class="coach-kpi-label">Active Injuries / Rehab</div>
          <div class="coach-kpi-value" style="color: ${injuryCount > 0 ? '#FCA5A5' : '#CBD5E1'};">${injuryCount}</div>
        </div>
        <div class="coach-kpi-card">
          <div class="coach-kpi-label">Pending Plan Reviews</div>
          <div class="coach-kpi-value" style="color: ${pendingReviewsCount > 0 ? '#FBBF24' : '#CBD5E1'};">${pendingReviewsCount}</div>
        </div>
        <div class="coach-kpi-card">
          <div class="coach-kpi-label">Unanswered Athlete Q&amp;A</div>
          <div class="coach-kpi-value" style="color: ${pendingQaCount > 0 ? '#C084FC' : '#CBD5E1'};">${pendingQaCount}</div>
        </div>
      </div>

      <!-- Search & Filters -->
      <div class="coach-toolbar">
        <div class="coach-search-wrap">
          <span style="position: absolute; left: 14px; top: 50%; transform: translateY(-50%); opacity: 0.7;">🔍</span>
          <input
            type="text"
            class="coach-search-input"
            placeholder="Search athletes by name, @username, email, or sport..."
            value="${this.escapeHtml(this.filteredSearch)}"
            oninput="ZiddiCoach.setSearch(this.value)"
          >
        </div>
        <div class="coach-filter-row">
          <button onclick="ZiddiCoach.setRosterFilter('all')" class="coach-filter-pill ${this.rosterFilter === 'all' ? 'active' : ''}">All (${this.trainees.length})</button>
          <button onclick="ZiddiCoach.setRosterFilter('injury')" class="coach-filter-pill ${this.rosterFilter === 'injury' ? 'active' : ''}">🩹 Active Injury (${injuryCount})</button>
          <button onclick="ZiddiCoach.setRosterFilter('pending')" class="coach-filter-pill ${this.rosterFilter === 'pending' ? 'active' : ''}">⏳ Needs Attention (${pendingReviewsCount})</button>
          <button onclick="ZiddiCoach.setRosterFilter('active_today')" class="coach-filter-pill ${this.rosterFilter === 'active_today' ? 'active' : ''}">⚡ Logged Today</button>
        </div>
      </div>

      <!-- Roster Grid -->
      ${filtered.length === 0 ? `
        <div class="coach-panel" style="text-align: center; padding: 50px 24px;">
          <div style="font-size: 40px; margin-bottom: 10px;">🏋️</div>
          <h3 style="font-size: 20px; font-weight: 800; margin-bottom: 8px;">No Matching Athletes Found</h3>
          <p style="color: #94A3B8; font-size: 14px; max-width: 480px; margin: 0 auto 20px auto;">
            ${this.trainees.length === 0
              ? "You don't have any active enrolled athletes yet. Invite an athlete by email or username to start managing their plans and logbooks."
              : "Try clearing your search or filter selection."}
          </p>
          ${this.trainees.length === 0 ? `<button onclick="ZiddiCoach.openInviteModal()" class="coach-btn-primary">➕ Invite First Athlete</button>` : ""}
        </div>
      ` : `
        <div class="coach-roster-grid">
          ${filtered.map(t => this.renderTraineeCard(t)).join("")}
        </div>
      `}
    `;
  },

  renderTraineeCard(t) {
    const c = t.client || {};
    const name = c.name || c.username || "Athlete";
    const gym = t.active_gym_split;
    const diet = t.active_diet_plan;
    const inj = t.active_injury;
    const rec = t.active_recovery_plan;

    return `
      <div class="trainee-card" onclick="ZiddiCoach.openTraineeWorkspace('${this.escapeHtml(c.id)}')">
        <div class="trainee-card-head">
          ${c.profile_picture_url
            ? `<img src="${this.escapeHtml(c.profile_picture_url)}" alt="${this.escapeHtml(name)}" class="trainee-avatar">`
            : `<div class="trainee-avatar">${this.escapeHtml(this.getInitials(name))}</div>`}
          <div style="flex: 1; min-width: 0;">
            <div style="display: flex; align-items: center; justify-content: space-between; gap: 8px;">
              <h3 style="font-size: 17px; font-weight: 800; margin: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;">${this.escapeHtml(name)}</h3>
              ${(t.pending_questions_count || 0) > 0
                ? `<span class="coach-chip purple">💬 ${t.pending_questions_count} Q</span>`
                : ""}
            </div>
            <div style="font-size: 12.5px; color: #94A3B8; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;">
              @${this.escapeHtml(c.username || "user")} ${c.primary_sport ? `· 🏅 ${this.escapeHtml(c.primary_sport)}` : ""}
            </div>
          </div>
        </div>

        <div class="trainee-meta-chips">
          ${c.fitness_goal ? `<span class="coach-chip">🎯 ${this.escapeHtml(c.fitness_goal.replace(/_/g, " "))}</span>` : ""}
          <span class="coach-chip">🔥 ${c.login_streak ?? 0}d streak</span>
          ${inj
            ? `<span class="coach-chip red">🩹 ${this.escapeHtml(inj.injury_name || "Active Injury")} ${inj.cleared_by_doctor ? "(Cleared)" : ""}</span>`
            : `<span class="coach-chip green">✅ No Active Injury</span>`}
        </div>

        <div style="display: flex; flex-direction: column; gap: 6px; font-size: 12.5px; color: #CBD5E1; background: rgba(255,255,255,0.025); padding: 12px; border-radius: 14px; border: 1px solid rgba(255,255,255,0.05);">
          <div style="display: flex; justify-content: space-between; gap: 8px;">
            <span style="color: #94A3B8;">🏋️ Gym:</span>
            <strong style="text-align: right;">${gym ? `${this.escapeHtml(gym.name)} (Day ${gym.current_day_number || 1}/${gym.number_of_days || 1})` : "Not assigned"}</strong>
          </div>
          <div style="display: flex; justify-content: space-between; gap: 8px;">
            <span style="color: #94A3B8;">🥗 Diet:</span>
            <strong style="text-align: right;">${diet ? `${this.escapeHtml(diet.name)} (${diet.calorie_tier || "—"} kcal)` : "Not assigned"}</strong>
          </div>
          <div style="display: flex; justify-content: space-between; gap: 8px;">
            <span style="color: #94A3B8;">🩹 Recovery:</span>
            <strong style="text-align: right;">${rec ? this.escapeHtml(rec.title) : (inj ? "Needs Custom Rehab Plan" : "Standard Mobility")}</strong>
          </div>
        </div>

        <div class="trainee-card-footer">
          <span>Last activity: <strong style="color:#FFF;">${this.formatDate(t.last_activity_date)}</strong></span>
          <span style="color: #34D399; font-weight: 800;">Open Workspace →</span>
        </div>
      </div>
    `;
  },

  setSearch(val) {
    this.filteredSearch = val;
    const grid = document.querySelector(".coach-roster-grid");
    if (grid) {
      this.renderRosterView();
      const inp = document.querySelector(".coach-search-input");
      if (inp) {
        inp.focus();
        inp.setSelectionRange(inp.value.length, inp.value.length);
      }
    } else {
      this.renderRosterView();
    }
  },

  setRosterFilter(filter) {
    this.rosterFilter = filter;
    this.renderRosterView();
  },

  async refreshRoster() {
    try {
      await this.loadRoster();
      this.renderRosterView();
      this.showToast("Roster refreshed.");
    } catch (e) {
      this.showToast(e.message, true);
    }
  },

  // ---------------------------------------------------------------------------
  // Offline Invite Modal
  // ---------------------------------------------------------------------------
  openInviteModal() {
    const m = document.getElementById("coachInviteModal");
    const err = document.getElementById("inviteModalError");
    const inp = document.getElementById("inviteIdentifierInput");
    if (err) err.style.display = "none";
    if (inp) inp.value = "";
    if (m) m.classList.add("open");
  },

  closeInviteModal() {
    const m = document.getElementById("coachInviteModal");
    if (m) m.classList.remove("open");
  },

  async submitOfflineInvite(e) {
    if (e) e.preventDefault();
    const inp = document.getElementById("inviteIdentifierInput");
    const err = document.getElementById("inviteModalError");
    const btn = document.getElementById("inviteSubmitBtn");
    const raw = (inp ? inp.value : "").trim();
    if (!raw) return;

    if (err) err.style.display = "none";
    if (btn) {
      btn.disabled = true;
      btn.textContent = "Sending...";
    }

    try {
      const payload = { coach_user_id: this.coachUser.id };
      if (raw.includes("@")) payload.client_email = raw;
      else payload.client_username = raw.replace(/^@/, "");

      await this.apiJson(`${ZIDDI_API_BASE}/api/v1/coaching/enrollments/offline-invite`, {
        method: "POST",
        body: JSON.stringify(payload)
      });

      this.closeInviteModal();
      this.showToast("Invitation sent to athlete! Once they accept in-app, they'll appear in your active roster.");
    } catch (error) {
      if (err) {
        err.style.display = "block";
        err.textContent = error.message;
      }
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.textContent = "Send Invitation";
      }
    }
  },

  // ---------------------------------------------------------------------------
  // Athlete 360° Workspace Loading
  // ---------------------------------------------------------------------------
  async openTraineeWorkspace(clientUserId, tab = null) {
    this.selectedClientId = clientUserId;
    this.selectedEnrollment = this.trainees.find(t => t.client && t.client.id === clientUserId) || null;
    if (tab) this.activeTab = tab;
    this.setQueryParam("clientId", clientUserId);

    // Initialize default 30d logbook filter dates
    if (!this.logStartDate && !this.logEndDate && this.logFilterPreset !== "all") {
      this.applyLogPresetDates(this.logFilterPreset, false);
    }

    const mount = document.getElementById("coachAppMount");
    if (mount) {
      mount.innerHTML = `
        <div class="coach-gate-card">
          <div style="font-size: 34px; margin-bottom: 10px;">📊</div>
          <h2 style="font-size: 20px; font-weight: 800; margin-bottom: 6px;">Loading Athlete 360° Workspace...</h2>
          <p style="color: #94A3B8; font-size: 13.5px;">Fetching plans, preferences, injuries, and historical logbooks.</p>
        </div>
      `;
    }

    const coachId = this.coachUser.id;
    const enrollmentId = this.selectedEnrollment ? this.selectedEnrollment.enrollment_id : null;
    const logQuery = this.buildLogbookQueryString();

    const [overviewRes, gymRes, dietRes, recoveryRes, logRes, heatRes, balRes, qaRes] = await Promise.allSettled([
      this.apiJson(`${ZIDDI_API_BASE}/api/v1/coach/${coachId}/trainees/${clientUserId}/overview`),
      this.apiJson(`${ZIDDI_API_BASE}/api/v1/coach/${coachId}/trainees/${clientUserId}/gym-plan`),
      this.apiJson(`${ZIDDI_API_BASE}/api/v1/coach/${coachId}/trainees/${clientUserId}/diet-plan`),
      this.apiJson(`${ZIDDI_API_BASE}/api/v1/coach/${coachId}/trainees/${clientUserId}/recovery-plan`),
      this.apiJson(`${ZIDDI_API_BASE}/api/v1/coach/${coachId}/trainees/${clientUserId}/logbook${logQuery}`),
      this.apiJson(`${ZIDDI_API_BASE}/api/v1/statistics/heatmap?userId=${clientUserId}`),
      this.apiJson(`${ZIDDI_API_BASE}/api/v1/statistics/balance?userId=${clientUserId}&timeRange=30d`),
      enrollmentId ? this.apiJson(`${ZIDDI_API_BASE}/api/v1/coaching/questions/enrollment/${enrollmentId}`) : Promise.resolve({ data: [] })
    ]);

    if (overviewRes.status === "rejected") {
      this.showToast(overviewRes.reason?.message || "Failed to load athlete overview", true);
      this.backToRoster();
      return;
    }

    this.overviewData = overviewRes.value.data || {};
    this.gymData = gymRes.status === "fulfilled" ? (gymRes.value.data || {}) : {};
    this.dietData = dietRes.status === "fulfilled" ? (dietRes.value.data || {}) : {};
    this.recoveryData = recoveryRes.status === "fulfilled" ? (recoveryRes.value.data || {}) : {};
    this.logbookData = logRes.status === "fulfilled" ? (logRes.value.data || {}) : {};
    this.heatmapData = heatRes.status === "fulfilled" ? (heatRes.value.data || []) : [];
    this.balanceData = balRes.status === "fulfilled" ? (balRes.value.data || null) : null;
    this.qaData = qaRes.status === "fulfilled" ? (qaRes.value.data || []) : [];

    this.initGymDraft();
    this.initRecoveryDraft();
    this.initDietDraft();

    this.renderWorkspace();
  },

  backToRoster() {
    this.selectedClientId = null;
    this.setQueryParam("clientId", null);
    this.renderRosterView();
  },

  switchWorkspaceTab(tab) {
    this.activeTab = tab;
    this.renderWorkspace();
  },

  renderWorkspace() {
    const mount = document.getElementById("coachAppMount");
    if (!mount || !this.overviewData) return;

    const u = this.overviewData.user || {};
    const gymPrefs = this.overviewData.gym_preferences || {};
    const dietPrefs = this.overviewData.diet_preferences || {};
    const tdee = this.overviewData.latest_tdee || null;
    const activeInjury = this.overviewData.active_injury || null;
    const name = u.name || `${u.first_name || ""} ${u.last_name || ""}`.trim() || u.username || "Athlete";

    const age = u.date_of_birth ? Math.max(0, new Date().getFullYear() - new Date(u.date_of_birth).getFullYear()) : null;

    mount.innerHTML = `
      <div style="display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; margin-bottom: 16px;">
        <button onclick="ZiddiCoach.backToRoster()" class="coach-btn-secondary">← Back to All Athletes</button>
        <div style="display: flex; gap: 8px; flex-wrap: wrap;">
          ${this.selectedEnrollment ? `<span class="coach-chip">📅 Enrolled ${this.formatDate(this.selectedEnrollment.started_at)} → ${this.formatDate(this.selectedEnrollment.expires_at)}</span>` : ""}
          <button onclick="ZiddiCoach.openTraineeWorkspace('${this.escapeHtml(u.id)}')" class="coach-btn-secondary">🔄 Reload Athlete</button>
        </div>
      </div>

      <!-- Athlete Header Telemetry Card -->
      <div class="workspace-header-card">
        <div style="display: flex; justify-content: space-between; align-items: flex-start; gap: 16px; flex-wrap: wrap;">
          <div style="display: flex; align-items: center; gap: 16px;">
            ${u.profile_picture_url
              ? `<img src="${this.escapeHtml(u.profile_picture_url)}" alt="${this.escapeHtml(name)}" class="trainee-avatar" style="width: 64px; height: 64px;">`
              : `<div class="trainee-avatar" style="width: 64px; height: 64px; font-size: 22px;">${this.escapeHtml(this.getInitials(name))}</div>`}
            <div>
              <div style="display: flex; align-items: center; gap: 10px; flex-wrap: wrap;">
                <h1 style="font-size: 26px; font-weight: 900; margin: 0;">${this.escapeHtml(name)}</h1>
                ${u.is_premium ? `<span class="coach-chip amber">👑 PREMIUM</span>` : `<span class="coach-chip">FREE TIER</span>`}
                ${activeInjury ? `<span class="coach-chip red">🩹 Active Injury: ${this.escapeHtml(activeInjury.injury_name || "Injury")}</span>` : `<span class="coach-chip green">✅ Injury-Free</span>`}
              </div>
              <div style="font-size: 13.5px; color: #94A3B8; margin-top: 4px;">
                @${this.escapeHtml(u.username || "")} · ${this.escapeHtml(u.email || "")}
                ${u.phone ? `· 📞 ${this.escapeHtml(u.phone)}` : ""}
              </div>
            </div>
          </div>

          <div style="display: flex; gap: 8px; flex-wrap: wrap;">
            ${u.primary_sport ? `<span class="coach-chip purple">🏅 Sport: ${this.escapeHtml(u.primary_sport)}</span>` : ""}
            ${u.fitness_goal ? `<span class="coach-chip purple">🎯 Goal: ${this.escapeHtml(u.fitness_goal.replace(/_/g, " "))}</span>` : ""}
          </div>
        </div>

        <div class="workspace-telemetry-grid">
          <div class="telemetry-box">
            <div class="telemetry-lbl">Body Stats</div>
            <div class="telemetry-val">${u.height_cm ? `${u.height_cm} cm` : "—"} · ${u.weight_kg ? `${u.weight_kg} kg` : "—"}</div>
          </div>
          <div class="telemetry-box">
            <div class="telemetry-lbl">Age / Gender</div>
            <div class="telemetry-val">${age ? `${age}y` : "—"} · ${this.escapeHtml(u.gender || "—")}</div>
          </div>
          <div class="telemetry-box">
            <div class="telemetry-lbl">Streak / Coins</div>
            <div class="telemetry-val">🔥 ${u.login_streak ?? 0}d · 🪙 ${u.ziddi_coins ?? 0}</div>
          </div>
          <div class="telemetry-box">
            <div class="telemetry-lbl">Training Prefs</div>
            <div class="telemetry-val">${this.escapeHtml(gymPrefs.workout_type || "gym")} · ${gymPrefs.days_per_week || "—"}d/wk · ${this.escapeHtml(gymPrefs.fitness_level || "—")}</div>
          </div>
          <div class="telemetry-box">
            <div class="telemetry-lbl">Daily Diet Target</div>
            <div class="telemetry-val">${dietPrefs.target_calories || (tdee ? tdee.target_calories : "—")} kcal · ${this.escapeHtml(dietPrefs.diet_type || "veg")}</div>
          </div>
          <div class="telemetry-box">
            <div class="telemetry-lbl">BMR / TDEE</div>
            <div class="telemetry-val">${tdee ? `${Math.round(tdee.bmr || 0)} / ${Math.round(tdee.tdee || 0)}` : "—"}</div>
          </div>
        </div>
      </div>

      <!-- Workspace Navigation Tabs -->
      <div class="workspace-tabs">
        <button onclick="ZiddiCoach.switchWorkspaceTab('gym')" class="workspace-tab-btn ${this.activeTab === 'gym' ? 'active' : ''}">
          🏋️ Gym Plan
        </button>
        <button onclick="ZiddiCoach.switchWorkspaceTab('recovery')" class="workspace-tab-btn ${this.activeTab === 'recovery' ? 'active' : ''}">
          🩹 Recovery Plan
        </button>
        <button onclick="ZiddiCoach.switchWorkspaceTab('diet')" class="workspace-tab-btn ${this.activeTab === 'diet' ? 'active' : ''}">
          🥗 Diet Plan
        </button>
        <button onclick="ZiddiCoach.switchWorkspaceTab('logbook')" class="workspace-tab-btn ${this.activeTab === 'logbook' ? 'active' : ''}">
          📒 Activity Logbook
        </button>
        <button onclick="ZiddiCoach.switchWorkspaceTab('qa')" class="workspace-tab-btn ${this.activeTab === 'qa' ? 'active' : ''}">
          💬 Q&amp;A &amp; Profile (${this.qaData.filter(q => q.status === 'pending').length})
        </button>
      </div>

      <div id="workspaceTabMount">
        ${this.renderActiveTabContent()}
      </div>
    `;
  },

  renderActiveTabContent() {
    switch (this.activeTab) {
      case "gym": return this.renderGymTab();
      case "recovery": return this.renderRecoveryTab();
      case "diet": return this.renderDietTab();
      case "logbook": return this.renderLogbookTab();
      case "qa": return this.renderQaTab();
      default: return this.renderGymTab();
    }
  },

  // ---------------------------------------------------------------------------
  // TAB 1: Gym Plan Viewer & Editor
  // ---------------------------------------------------------------------------
  initGymDraft() {
    const split = (this.gymData && this.gymData.gym_split) || null;
    const rawDays = (this.gymData && Array.isArray(this.gymData.days)) ? this.gymData.days : [];
    const u = (this.overviewData && this.overviewData.user) || {};
    const gymPrefs = (this.overviewData && this.overviewData.gym_preferences) || {};

    const daysMap = new Map();
    rawDays.forEach(row => {
      const dn = row.day_number || 1;
      if (!daysMap.has(dn)) {
        daysMap.set(dn, {
          day_number: dn,
          day_label: row.day_label || `Day ${dn}`,
          is_rest_day: Boolean(row.is_rest_day),
          items: []
        });
      }
      if (!row.is_rest_day && row.exercise) {
        daysMap.get(dn).items.push({
          exercise_id: row.exercise.id,
          exercise_name: row.exercise.name,
          muscle_group: row.exercise.muscle_group || "",
          alternate_exercise_id: row.alternate_exercise ? row.alternate_exercise.id : null,
          alternate_exercise_name: row.alternate_exercise ? row.alternate_exercise.name : "",
          target_sets: row.target_sets || 3,
          notes: row.notes || ""
        });
      }
    });

    const maxDay = Math.max(split && split.number_of_days ? split.number_of_days : 0, ...daysMap.keys(), 3);
    const days = [];
    for (let d = 1; d <= maxDay; d++) {
      days.push(daysMap.get(d) || { day_number: d, day_label: `Day ${d}`, is_rest_day: false, items: [] });
    }

    this.gymDraft = {
      name: split ? split.name : `${u.first_name || "Athlete"}'s Custom Training Split`,
      description: split ? (split.description || "") : "Sport-specific strength & conditioning split tailored by Coach.",
      workout_type: (split && split.workout_type) || gymPrefs.workout_type || "gym",
      target_goal: (split && split.target_goal) || u.fitness_goal || "muscle_building",
      coach_notes: (split && split.coach_notes) || "",
      days
    };
    this.activeGymDay = 1;
  },

  renderGymTab() {
    const split = (this.gymData && this.gymData.gym_split) || null;
    const assign = (this.gymData && this.gymData.assignment) || null;
    const d = this.gymDraft;
    const currentDayObj = d.days.find(x => x.day_number === this.activeGymDay) || d.days[0];

    return `
      <div class="coach-panel">
        <div style="display: flex; justify-content: space-between; align-items: center; gap: 12px; flex-wrap: wrap; margin-bottom: 18px;">
          <div>
            <h2 style="font-size: 20px; font-weight: 800; margin: 0;">🏋️ Gym / Training Split Plan</h2>
            <p style="font-size: 13px; color: #94A3B8; margin: 4px 0 0 0;">
              ${split
                ? `Active Split: <strong style="color:#FFF;">${this.escapeHtml(split.name)}</strong> · Progress: Day ${assign ? (assign.current_day_number || 1) : 1} of ${split.number_of_days || d.days.length} · Status: <strong style="color:${split.coach_review_status === 'approved' ? '#34D399' : '#FBBF24'};">${this.escapeHtml(split.coach_review_status || 'catalog')}</strong>`
                : "No gym split assigned yet. Build and save a custom split below to assign it immediately."}
            </p>
          </div>
          <button onclick="ZiddiCoach.saveGymPlan()" id="saveGymBtn" class="coach-btn-primary">💾 Save &amp; Approve Gym Plan</button>
        </div>

        <div class="coach-form-grid">
          <div class="coach-field">
            <label>Plan Name</label>
            <input type="text" class="coach-input" value="${this.escapeHtml(d.name)}" oninput="ZiddiCoach.gymDraft.name = this.value">
          </div>
          <div class="coach-field">
            <label>Workout Environment</label>
            <select class="coach-select" onchange="ZiddiCoach.gymDraft.workout_type = this.value">
              ${["gym", "home", "park", "hiit", "yoga"].map(wt => `<option value="${wt}" ${d.workout_type === wt ? "selected" : ""}>${wt.toUpperCase()}</option>`).join("")}
            </select>
          </div>
          <div class="coach-field">
            <label>Target Goal</label>
            <select class="coach-select" onchange="ZiddiCoach.gymDraft.target_goal = this.value">
              ${["muscle_building", "weight_loss", "weight_gain", "strength", "endurance", "athletic_performance"].map(g => `<option value="${g}" ${d.target_goal === g ? "selected" : ""}>${g.replace(/_/g, " ")}</option>`).join("")}
            </select>
          </div>
        </div>

        <div class="coach-form-grid">
          <div class="coach-field">
            <label>Split Description</label>
            <textarea rows="2" class="coach-textarea" oninput="ZiddiCoach.gymDraft.description = this.value">${this.escapeHtml(d.description)}</textarea>
          </div>
          <div class="coach-field">
            <label>Coach Notes (Visible to Athlete)</label>
            <textarea rows="2" class="coach-textarea" placeholder="Cues on intensity, progression, or recovery..." oninput="ZiddiCoach.gymDraft.coach_notes = this.value">${this.escapeHtml(d.coach_notes)}</textarea>
          </div>
        </div>
      </div>

      <!-- Day-by-Day Split Builder -->
      <div class="coach-panel">
        <div class="day-tabs-strip">
          ${d.days.map(day => `
            <button onclick="ZiddiCoach.selectGymDay(${day.day_number})" class="day-pill-btn ${this.activeGymDay === day.day_number ? "active" : ""}">
              Day ${day.day_number}${day.is_rest_day ? " (Rest)" : ` (${day.items.length})`}
            </button>
          `).join("")}
          <button onclick="ZiddiCoach.addGymDay()" class="coach-btn-secondary" style="padding: 8px 12px; font-size: 12.5px;">+ Add Day</button>
          ${d.days.length > 1 ? `<button onclick="ZiddiCoach.removeGymDay(${currentDayObj.day_number})" class="coach-btn-danger">Remove Day ${currentDayObj.day_number}</button>` : ""}
        </div>

        <div class="coach-form-grid" style="align-items: end; margin-bottom: 18px;">
          <div class="coach-field">
            <label>Day ${currentDayObj.day_number} Label</label>
            <input type="text" class="coach-input" value="${this.escapeHtml(currentDayObj.day_label)}" placeholder="e.g. Upper Body Power & Rotator Prehab" oninput="ZiddiCoach.updateCurrentGymDayField('day_label', this.value)">
          </div>
          <div class="coach-field">
            <label style="display: flex; align-items: center; gap: 10px; cursor: pointer; text-transform: none; font-size: 14px; color: #FFF; padding: 10px 14px; background: rgba(255,255,255,0.04); border-radius: 12px; border: 1px solid rgba(255,255,255,0.1);">
              <input type="checkbox" ${currentDayObj.is_rest_day ? "checked" : ""} onchange="ZiddiCoach.toggleGymRestDay(this.checked)" style="width: 18px; height: 18px; accent-color: #7C3AED;">
              <span>Mark Day ${currentDayObj.day_number} as Rest / Active Recovery Day</span>
            </label>
          </div>
        </div>

        ${currentDayObj.is_rest_day ? `
          <div style="text-align: center; padding: 34px 20px; background: rgba(255,255,255,0.02); border-radius: 16px; border: 1px dashed rgba(255,255,255,0.12); color: #94A3B8;">
            🛌 <strong>Rest Day Configured</strong> — Uncheck above if you want to assign exercises to Day ${currentDayObj.day_number}.
          </div>
        ` : `
          ${currentDayObj.items.length === 0 ? `
            <div style="text-align: center; padding: 28px; background: rgba(255,255,255,0.02); border-radius: 16px; border: 1px dashed rgba(255,255,255,0.12); color: #94A3B8; margin-bottom: 14px;">
              No exercises configured for Day ${currentDayObj.day_number} yet.
            </div>
          ` : currentDayObj.items.map((item, idx) => `
            <div class="editor-item-row">
              <div style="display: flex; justify-content: space-between; align-items: center; gap: 10px; flex-wrap: wrap; margin-bottom: 12px;">
                <div style="display: flex; align-items: center; gap: 10px; flex-wrap: wrap;">
                  <span class="coach-chip purple">#${idx + 1}</span>
                  <strong style="font-size: 15.5px; color: #FFF;">${this.escapeHtml(item.exercise_name)}</strong>
                  ${item.muscle_group ? `<span class="coach-chip">${this.escapeHtml(item.muscle_group)}</span>` : ""}
                </div>
                <div style="display: flex; gap: 6px; flex-wrap: wrap;">
                  <button onclick="ZiddiCoach.openExercisePicker('gym_replace', ${idx})" class="coach-btn-secondary" style="padding: 6px 10px; font-size: 12px;">Change Exercise</button>
                  <button onclick="ZiddiCoach.openExercisePicker('gym_alt', ${idx})" class="coach-btn-secondary" style="padding: 6px 10px; font-size: 12px;">${item.alternate_exercise_id ? `Alt: ${this.escapeHtml(item.alternate_exercise_name)}` : "+ Alternate"}</button>
                  ${idx > 0 ? `<button onclick="ZiddiCoach.moveGymExercise(${idx}, -1)" class="coach-btn-secondary" style="padding: 6px 10px; font-size: 12px;">↑</button>` : ""}
                  ${idx < currentDayObj.items.length - 1 ? `<button onclick="ZiddiCoach.moveGymExercise(${idx}, 1)" class="coach-btn-secondary" style="padding: 6px 10px; font-size: 12px;">↓</button>` : ""}
                  <button onclick="ZiddiCoach.removeGymExercise(${idx})" class="coach-btn-danger" style="padding: 6px 10px;">🗑</button>
                </div>
              </div>
              <div class="coach-form-grid" style="margin-bottom: 0;">
                <div class="coach-field">
                  <label>Target Sets</label>
                  <input type="number" min="1" max="15" class="coach-input" value="${item.target_sets || 3}" onchange="ZiddiCoach.updateGymExercise(${idx}, 'target_sets', parseInt(this.value || 3, 10))">
                </div>
                <div class="coach-field" style="grid-column: span 2;">
                  <label>Coaching Notes / Tempo / Rep Target</label>
                  <input type="text" class="coach-input" value="${this.escapeHtml(item.notes)}" placeholder="e.g. 8-10 reps, 3s eccentric, leave 2 RIR" oninput="ZiddiCoach.updateGymExercise(${idx}, 'notes', this.value)">
                </div>
              </div>
            </div>
          `).join("")}

          <button onclick="ZiddiCoach.openExercisePicker('gym_add')" class="coach-btn-purple" style="margin-top: 8px;">+ Add Exercise to Day ${currentDayObj.day_number}</button>
        `}
      </div>
    `;
  },

  selectGymDay(dayNum) {
    this.activeGymDay = dayNum;
    this.renderWorkspace();
  },

  updateCurrentGymDayField(field, value) {
    const dayObj = this.gymDraft.days.find(d => d.day_number === this.activeGymDay);
    if (dayObj) dayObj[field] = value;
  },

  toggleGymRestDay(checked) {
    const dayObj = this.gymDraft.days.find(d => d.day_number === this.activeGymDay);
    if (dayObj) {
      dayObj.is_rest_day = checked;
      this.renderWorkspace();
    }
  },

  addGymDay() {
    const nextNum = this.gymDraft.days.length + 1;
    this.gymDraft.days.push({
      day_number: nextNum,
      day_label: `Day ${nextNum}`,
      is_rest_day: false,
      items: []
    });
    this.activeGymDay = nextNum;
    this.renderWorkspace();
  },

  removeGymDay(dayNum) {
    if (this.gymDraft.days.length <= 1) return;
    this.gymDraft.days = this.gymDraft.days
      .filter(d => d.day_number !== dayNum)
      .map((d, idx) => ({ ...d, day_number: idx + 1 }));
    this.activeGymDay = Math.min(this.activeGymDay, this.gymDraft.days.length);
    this.renderWorkspace();
  },

  moveGymExercise(idx, dir) {
    const dayObj = this.gymDraft.days.find(d => d.day_number === this.activeGymDay);
    if (!dayObj) return;
    const targetIdx = idx + dir;
    if (targetIdx < 0 || targetIdx >= dayObj.items.length) return;
    const [moved] = dayObj.items.splice(idx, 1);
    dayObj.items.splice(targetIdx, 0, moved);
    this.renderWorkspace();
  },

  removeGymExercise(idx) {
    const dayObj = this.gymDraft.days.find(d => d.day_number === this.activeGymDay);
    if (!dayObj) return;
    dayObj.items.splice(idx, 1);
    this.renderWorkspace();
  },

  updateGymExercise(idx, field, val) {
    const dayObj = this.gymDraft.days.find(d => d.day_number === this.activeGymDay);
    if (dayObj && dayObj.items[idx]) {
      dayObj.items[idx][field] = val;
    }
  },

  async saveGymPlan() {
    const btn = document.getElementById("saveGymBtn");
    const exercisesPayload = [];

    for (const day of this.gymDraft.days) {
      if (day.is_rest_day || day.items.length === 0) {
        exercisesPayload.push({
          day_number: day.day_number,
          order_index: 1,
          day_label: day.day_label || `Day ${day.day_number}`,
          is_rest_day: true,
          exercise_id: null
        });
      } else {
        day.items.forEach((item, idx) => {
          exercisesPayload.push({
            day_number: day.day_number,
            order_index: idx + 1,
            exercise_id: item.exercise_id,
            alternate_exercise_id: item.alternate_exercise_id || null,
            target_sets: Number(item.target_sets || 3),
            notes: item.notes || "",
            day_label: day.day_label || `Day ${day.day_number}`,
            is_rest_day: false
          });
        });
      }
    }

    if (btn) {
      btn.disabled = true;
      btn.textContent = "Saving & Approving...";
    }

    try {
      const res = await this.apiJson(
        `${ZIDDI_API_BASE}/api/v1/coach/${this.coachUser.id}/trainees/${this.selectedClientId}/gym-plan`,
        {
          method: "PUT",
          body: JSON.stringify({
            name: this.gymDraft.name,
            description: this.gymDraft.description,
            workout_type: this.gymDraft.workout_type,
            target_goal: this.gymDraft.target_goal,
            coach_notes: this.gymDraft.coach_notes,
            exercises: exercisesPayload
          })
        }
      );
      this.gymData = res.data || {};
      this.initGymDraft();
      await this.loadRoster();
      this.renderWorkspace();
      this.showToast("Gym split saved, approved, and athlete notified!");
    } catch (e) {
      this.showToast(e.message, true);
      if (btn) {
        btn.disabled = false;
        btn.textContent = "💾 Save & Approve Gym Plan";
      }
    }
  },

  // ---------------------------------------------------------------------------
  // TAB 2: Recovery & Rehab Plan Viewer & Editor
  // ---------------------------------------------------------------------------
  initRecoveryDraft() {
    const rPlan = (this.recoveryData && this.recoveryData.recovery_plan) || null;
    const rawEx = (this.recoveryData && Array.isArray(this.recoveryData.exercises)) ? this.recoveryData.exercises : [];
    const activeInj = (this.recoveryData && this.recoveryData.active_injury) || null;

    this.recoveryDraft = {
      title: rPlan ? rPlan.title : (activeInj ? `${activeInj.injury_name || "Injury"} Rehab Plan` : "Athlete Mobility & Recovery Plan"),
      description: rPlan ? (rPlan.description || "") : "Structured recovery protocol customized by Coach.",
      rehab_phase: (rPlan && rPlan.rehab_phase) || "mobility",
      user_injury_id: (rPlan && rPlan.user_injury_id) || (activeInj ? activeInj.id : null),
      injury_id: (rPlan && rPlan.injury_id) || (activeInj ? activeInj.injury_id : null),
      yoga_plan_id: (rPlan && rPlan.yoga_plan_id) || null,
      cleared_by_doctor: activeInj ? Boolean(activeInj.cleared_by_doctor) : false,
      injury_notes: (this.recoveryData && this.recoveryData.injury_notes) || "",
      coach_notes: (rPlan && rPlan.coach_notes) || "",
      exercises: rawEx.map(item => ({
        day_number: item.day_number || 1,
        exercise_id: item.exercise_id || (item.exercise ? item.exercise.id : null),
        exercise_name: (item.exercise && item.exercise.name) || `Exercise #${item.exercise_id}`,
        muscle_group: (item.exercise && item.exercise.muscle_group) || "",
        target_sets: item.target_sets || 3,
        target_reps: item.target_reps || "",
        duration_secs: item.duration_secs || "",
        frequency_per_week: item.frequency_per_week || 3,
        notes: item.notes || ""
      }))
    };
  },

  renderRecoveryTab() {
    const activeInj = (this.recoveryData && this.recoveryData.active_injury) || null;
    const baseline = (this.recoveryData && this.recoveryData.baseline_injury_exercises) || [];
    const yogaPlans = (this.recoveryData && this.recoveryData.yoga_plans) || [];
    const history = (this.overviewData && this.overviewData.injury_history) || [];
    const recoveryLogs = (this.logbookData && this.logbookData.recovery_logs) || [];
    const r = this.recoveryDraft;

    return `
      <!-- Active Injury Summary Card -->
      <div class="coach-panel" style="border-color: ${activeInj ? "rgba(239,68,68,0.35)" : "rgba(16,185,129,0.25)"};">
        <div style="display: flex; justify-content: space-between; align-items: flex-start; gap: 14px; flex-wrap: wrap;">
          <div>
            <h2 style="font-size: 20px; font-weight: 800; margin: 0;">🩹 Injury &amp; Recovery Status</h2>
            ${activeInj ? `
              <p style="font-size: 14px; color: #FECACA; margin: 6px 0 0 0;">
                Active Episode: <strong>${this.escapeHtml(activeInj.injury_name)}</strong> (${this.escapeHtml(activeInj.injury_area || "General")}) · Severity: ${this.escapeHtml(activeInj.severity || "—")} · Since ${this.formatDate(activeInj.injury_date)}
              </p>
            ` : `
              <p style="font-size: 14px; color: #A7F3D0; margin: 6px 0 0 0;">
                No active injury episode logged. You can still assign preventive mobility, recovery, or yoga protocols below.
              </p>
            `}
          </div>
          <div style="display: flex; gap: 8px; flex-wrap: wrap;">
            ${baseline.length > 0 ? `<button onclick="ZiddiCoach.loadBaselineRecoveryExercises()" class="coach-btn-secondary">📥 Load Injury Baseline (${baseline.length})</button>` : ""}
            ${activeInj ? `<button onclick="ZiddiCoach.resolveActiveInjury('${this.escapeHtml(activeInj.id)}')" class="coach-btn-danger">✓ Mark Injury Resolved</button>` : ""}
          </div>
        </div>

        ${recoveryLogs.length > 0 ? `
          <div style="margin-top: 16px;">
            <div style="font-size: 12px; font-weight: 800; color: #94A3B8; text-transform: uppercase; margin-bottom: 8px;">Recent Pain Trend Logs</div>
            <div style="display: flex; gap: 8px; flex-wrap: wrap;">
              ${recoveryLogs.slice(0, 6).map(rl => `
                <div class="coach-chip ${Number(rl.pain_level_after) <= Number(rl.pain_level_before) ? "green" : "red"}">
                  ${this.formatDate(rl.logged_date)}: Pain ${rl.pain_level_before}/10 → ${rl.pain_level_after}/10
                </div>
              `).join("")}
            </div>
          </div>
        ` : ""}

        ${history.length > 0 ? `
          <details style="margin-top: 14px; font-size: 13px; color: #94A3B8;">
            <summary style="cursor: pointer; font-weight: 700; color: #CBD5E1;">View Injury History (${history.length} total episodes)</summary>
            <div style="margin-top: 10px; display: flex; flex-direction: column; gap: 6px;">
              ${history.map(h => `
                <div style="padding: 8px 12px; border-radius: 10px; background: rgba(255,255,255,0.03); display: flex; justify-content: space-between; flex-wrap: wrap; gap: 8px;">
                  <span><strong>${this.escapeHtml(h.injury_name || `Injury #${h.injury_id}`)}</strong> (${this.escapeHtml(h.injury_area || "")}) · ${this.formatDate(h.injury_date)}</span>
                  <span class="coach-chip ${h.status === 'active' ? 'red' : 'green'}">${this.escapeHtml(h.status)}</span>
                </div>
              `).join("")}
            </div>
          </details>
        ` : ""}
      </div>

      <!-- Recovery Plan Editor -->
      <div class="coach-panel">
        <div style="display: flex; justify-content: space-between; align-items: center; gap: 12px; flex-wrap: wrap; margin-bottom: 18px;">
          <h3 style="font-size: 18px; font-weight: 800; margin: 0;">Custom Rehab &amp; Recovery Protocol</h3>
          <button onclick="ZiddiCoach.saveRecoveryPlan()" id="saveRecoveryBtn" class="coach-btn-primary">💾 Save &amp; Approve Recovery Plan</button>
        </div>

        <div class="coach-form-grid">
          <div class="coach-field">
            <label>Protocol Title</label>
            <input type="text" class="coach-input" value="${this.escapeHtml(r.title)}" oninput="ZiddiCoach.recoveryDraft.title = this.value">
          </div>
          <div class="coach-field">
            <label>Rehab Phase</label>
            <select class="coach-select" onchange="ZiddiCoach.recoveryDraft.rehab_phase = this.value">
              ${["acute", "mobility", "strengthening", "return_to_sport"].map(ph => `<option value="${ph}" ${r.rehab_phase === ph ? "selected" : ""}>${ph.replace(/_/g, " ").toUpperCase()}</option>`).join("")}
            </select>
          </div>
          <div class="coach-field">
            <label>Linked Yoga / Mobility Flow</label>
            <select class="coach-select" onchange="ZiddiCoach.recoveryDraft.yoga_plan_id = this.value ? parseInt(this.value, 10) : null">
              <option value="">None</option>
              ${yogaPlans.map(yp => `<option value="${yp.id}" ${Number(r.yoga_plan_id) === Number(yp.id) ? "selected" : ""}>${this.escapeHtml(yp.name)} (${yp.duration_minutes || 15}m)</option>`).join("")}
            </select>
          </div>
        </div>

        <div class="coach-form-grid">
          <div class="coach-field">
            <label>Description</label>
            <textarea rows="2" class="coach-textarea" oninput="ZiddiCoach.recoveryDraft.description = this.value">${this.escapeHtml(r.description)}</textarea>
          </div>
          <div class="coach-field">
            <label>Athlete Injury Notes (Gym Prefs)</label>
            <textarea rows="2" class="coach-textarea" oninput="ZiddiCoach.recoveryDraft.injury_notes = this.value">${this.escapeHtml(r.injury_notes)}</textarea>
          </div>
          <div class="coach-field">
            <label>Coach / Physio Guidance Notes</label>
            <textarea rows="2" class="coach-textarea" oninput="ZiddiCoach.recoveryDraft.coach_notes = this.value">${this.escapeHtml(r.coach_notes)}</textarea>
          </div>
        </div>

        ${activeInj ? `
          <div style="margin-bottom: 18px;">
            <label style="display: inline-flex; align-items: center; gap: 10px; cursor: pointer; font-size: 14px; font-weight: 700; color: #A7F3D0; background: rgba(16,185,129,0.1); border: 1px solid rgba(16,185,129,0.3); padding: 10px 14px; border-radius: 12px;">
              <input type="checkbox" ${r.cleared_by_doctor ? "checked" : ""} onchange="ZiddiCoach.recoveryDraft.cleared_by_doctor = this.checked" style="width: 18px; height: 18px; accent-color: #10B981;">
              <span>Doctor / Physio Clearance Granted for Active Injury</span>
            </label>
          </div>
        ` : ""}

        <div style="margin-top: 10px;">
          <h4 style="font-size: 14px; font-weight: 800; color: #CBD5E1; margin-bottom: 12px;">Assigned Rehab &amp; Mobility Exercises (${r.exercises.length})</h4>
          ${r.exercises.length === 0 ? `
            <div style="text-align: center; padding: 28px; background: rgba(255,255,255,0.02); border-radius: 14px; border: 1px dashed rgba(255,255,255,0.12); color: #94A3B8; margin-bottom: 14px;">
              No custom rehab exercises added yet. Add exercises below or load the injury's baseline protocol.
            </div>
          ` : r.exercises.map((item, idx) => `
            <div class="editor-item-row">
              <div style="display: flex; justify-content: space-between; align-items: center; gap: 10px; flex-wrap: wrap; margin-bottom: 10px;">
                <div style="display: flex; align-items: center; gap: 10px;">
                  <span class="coach-chip green">#${idx + 1}</span>
                  <strong style="font-size: 15px;">${this.escapeHtml(item.exercise_name)}</strong>
                  ${item.muscle_group ? `<span class="coach-chip">${this.escapeHtml(item.muscle_group)}</span>` : ""}
                </div>
                <div style="display: flex; gap: 6px;">
                  <button onclick="ZiddiCoach.openExercisePicker('recovery_replace', ${idx})" class="coach-btn-secondary" style="padding: 6px 10px; font-size: 12px;">Change Exercise</button>
                  <button onclick="ZiddiCoach.removeRecoveryExercise(${idx})" class="coach-btn-danger" style="padding: 6px 10px;">🗑</button>
                </div>
              </div>
              <div class="coach-form-grid" style="margin-bottom: 8px;">
                <div class="coach-field">
                  <label>Sets</label>
                  <input type="number" min="1" class="coach-input" value="${item.target_sets || 3}" onchange="ZiddiCoach.updateRecoveryExercise(${idx}, 'target_sets', parseInt(this.value || 3, 10))">
                </div>
                <div class="coach-field">
                  <label>Target Reps</label>
                  <input type="number" min="0" class="coach-input" value="${this.escapeHtml(item.target_reps)}" placeholder="e.g. 12" onchange="ZiddiCoach.updateRecoveryExercise(${idx}, 'target_reps', this.value ? parseInt(this.value, 10) : null)">
                </div>
                <div class="coach-field">
                  <label>Hold / Duration (sec)</label>
                  <input type="number" min="0" class="coach-input" value="${this.escapeHtml(item.duration_secs)}" placeholder="e.g. 45" onchange="ZiddiCoach.updateRecoveryExercise(${idx}, 'duration_secs', this.value ? parseInt(this.value, 10) : null)">
                </div>
                <div class="coach-field">
                  <label>Days / Week</label>
                  <input type="number" min="1" max="7" class="coach-input" value="${item.frequency_per_week || 3}" onchange="ZiddiCoach.updateRecoveryExercise(${idx}, 'frequency_per_week', parseInt(this.value || 3, 10))">
                </div>
              </div>
              <div class="coach-field">
                <label>Rehab Cues / Pain Guardrail</label>
                <input type="text" class="coach-input" value="${this.escapeHtml(item.notes)}" placeholder="Stop if pain exceeds 3/10..." oninput="ZiddiCoach.updateRecoveryExercise(${idx}, 'notes', this.value)">
              </div>
            </div>
          `).join("")}

          <button onclick="ZiddiCoach.openExercisePicker('recovery_add')" class="coach-btn-purple">+ Add Rehab / Mobility Exercise</button>
        </div>
      </div>
    `;
  },

  loadBaselineRecoveryExercises() {
    const baseline = (this.recoveryData && this.recoveryData.baseline_injury_exercises) || [];
    if (!baseline.length) return;
    this.recoveryDraft.exercises = baseline.map((b, idx) => ({
      day_number: 1,
      exercise_id: b.id,
      exercise_name: b.name,
      muscle_group: b.muscle_group || "",
      target_sets: 3,
      target_reps: 12,
      duration_secs: 30,
      frequency_per_week: 4,
      notes: b.notes_override || ""
    }));
    this.renderWorkspace();
    this.showToast(`Loaded ${baseline.length} baseline rehab exercises. Remember to save!`);
  },

  removeRecoveryExercise(idx) {
    this.recoveryDraft.exercises.splice(idx, 1);
    this.renderWorkspace();
  },

  updateRecoveryExercise(idx, field, val) {
    if (this.recoveryDraft.exercises[idx]) {
      this.recoveryDraft.exercises[idx][field] = val;
    }
  },

  async resolveActiveInjury(userInjuryId) {
    if (!confirm("Mark this active injury episode as resolved/recovered?")) return;
    try {
      await this.apiJson(`${ZIDDI_API_BASE}/api/v1/user-injuries/${userInjuryId}/resolve`, { method: "PATCH" });
      await this.openTraineeWorkspace(this.selectedClientId, "recovery");
      this.showToast("Injury marked as resolved!");
    } catch (e) {
      this.showToast(e.message, true);
    }
  },

  async saveRecoveryPlan() {
    const btn = document.getElementById("saveRecoveryBtn");
    if (btn) {
      btn.disabled = true;
      btn.textContent = "Saving Recovery Plan...";
    }

    try {
      const payload = {
        title: this.recoveryDraft.title,
        description: this.recoveryDraft.description,
        rehab_phase: this.recoveryDraft.rehab_phase,
        user_injury_id: this.recoveryDraft.user_injury_id || null,
        injury_id: this.recoveryDraft.injury_id || null,
        yoga_plan_id: this.recoveryDraft.yoga_plan_id || null,
        cleared_by_doctor: this.recoveryDraft.cleared_by_doctor,
        injury_notes: this.recoveryDraft.injury_notes,
        coach_notes: this.recoveryDraft.coach_notes,
        exercises: this.recoveryDraft.exercises.map((item, idx) => ({
          day_number: item.day_number || 1,
          order_index: idx + 1,
          exercise_id: item.exercise_id,
          target_sets: Number(item.target_sets || 3),
          target_reps: item.target_reps ? Number(item.target_reps) : null,
          duration_secs: item.duration_secs ? Number(item.duration_secs) : null,
          frequency_per_week: item.frequency_per_week ? Number(item.frequency_per_week) : 3,
          notes: item.notes || ""
        }))
      };

      const res = await this.apiJson(
        `${ZIDDI_API_BASE}/api/v1/coach/${this.coachUser.id}/trainees/${this.selectedClientId}/recovery-plan`,
        { method: "PUT", body: JSON.stringify(payload) }
      );
      this.recoveryData = res.data || {};
      this.initRecoveryDraft();
      await this.loadRoster();
      this.renderWorkspace();
      this.showToast("Recovery plan saved, approved, and athlete notified!");
    } catch (e) {
      this.showToast(e.message, true);
      if (btn) {
        btn.disabled = false;
        btn.textContent = "💾 Save & Approve Recovery Plan";
      }
    }
  },

  // ---------------------------------------------------------------------------
  // TAB 3: Diet Plan & Macros Viewer & Editor
  // ---------------------------------------------------------------------------
  parseFoodItemsInput(raw) {
    if (!raw) return "";
    if (Array.isArray(raw)) return raw.map(x => (typeof x === "string" ? x : JSON.stringify(x))).join(", ");
    if (typeof raw === "string") {
      try {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          return parsed.map(x => (typeof x === "string" ? x : (x.name ? `${x.name}${x.qty ? ` (${x.qty})` : ""}` : JSON.stringify(x)))).join(", ");
        }
      } catch (e) {}
      return raw;
    }
    return "";
  },

  serializeFoodItemsInput(str) {
    const clean = (str || "").trim();
    if (!clean) return [];
    if (clean.startsWith("[")) {
      try {
        const parsed = JSON.parse(clean);
        if (Array.isArray(parsed)) return parsed;
      } catch (e) {}
    }
    return clean.split(",").map(s => s.trim()).filter(Boolean);
  },

  initDietDraft() {
    const dp = (this.dietData && this.dietData.diet_plan) || null;
    const prefs = (this.dietData && this.dietData.diet_preferences) || {};
    const daysPayload = (this.dietData && this.dietData.days) || {};
    const u = (this.overviewData && this.overviewData.user) || {};

    const days = {};
    for (let d = 1; d <= 7; d++) {
      const list = Array.isArray(daysPayload[d]) ? daysPayload[d] : (Array.isArray(daysPayload[String(d)]) ? daysPayload[String(d)] : []);
      days[d] = list.map((slot, idx) => ({
        meal_type: slot.meal_type || "snack",
        order_index: slot.order_index || idx + 1,
        primary_recipe_id: slot.primary_recipe ? slot.primary_recipe.id : null,
        primary_recipe_name: slot.primary_recipe ? slot.primary_recipe.dish : "",
        alternate_recipe_id: slot.alternate_recipe ? slot.alternate_recipe.id : null,
        alternate_recipe_name: slot.alternate_recipe ? slot.alternate_recipe.dish : "",
        portion_multiplier: slot.portion_multiplier != null ? Number(slot.portion_multiplier) : 1.0,
        meal_title: slot.meal_title || "",
        meal_description: slot.meal_description || "",
        target_calories: slot.target_calories ?? "",
        target_protein_g: slot.target_protein_g ?? "",
        target_carbs_g: slot.target_carbs_g ?? "",
        target_fats_g: slot.target_fats_g ?? "",
        food_items_text: this.parseFoodItemsInput(slot.food_items),
        notes: slot.notes || ""
      }));
    }

    this.dietDraft = {
      name: dp ? dp.name : `${u.first_name || "Athlete"}'s Custom Nutrition Plan`,
      description: dp ? (dp.description || "") : "Macro-balanced diet plan personalized by Coach.",
      calorie_tier: (dp && dp.calorie_tier) || prefs.target_calories || 2000,
      diet_type: (dp && dp.diet_type) || prefs.diet_type || "veg",
      meals_per_day: (dp && dp.meals_per_day) || prefs.meals_per_day || 4,
      coach_notes: (dp && dp.coach_notes) || "",
      target_calories: prefs.target_calories ?? (dp ? dp.calorie_tier : 2000),
      target_protein_g: prefs.target_protein_g ?? "",
      target_carbs_g: prefs.target_carbs_g ?? "",
      target_fats_g: prefs.target_fats_g ?? "",
      days
    };
    this.activeDietDay = 1;
  },

  renderDietTab() {
    const dp = (this.dietData && this.dietData.diet_plan) || null;
    const prefs = (this.dietData && this.dietData.diet_preferences) || {};
    const d = this.dietDraft;
    const dayMeals = d.days[this.activeDietDay] || [];

    const allergies = Array.isArray(prefs.allergies) ? prefs.allergies : [];
    const disliked = Array.isArray(prefs.disliked_foods) ? prefs.disliked_foods : [];

    return `
      <!-- Athlete Dietary Constraints & Targets -->
      <div class="coach-panel">
        <div style="display: flex; justify-content: space-between; align-items: center; gap: 12px; flex-wrap: wrap; margin-bottom: 16px;">
          <div>
            <h2 style="font-size: 20px; font-weight: 800; margin: 0;">🥗 Diet Plan &amp; Daily Macro Targets</h2>
            <p style="font-size: 13px; color: #94A3B8; margin: 4px 0 0 0;">
              ${dp
                ? `Active Plan: <strong style="color:#FFF;">${this.escapeHtml(dp.name)}</strong> · Style: ${this.escapeHtml(prefs.diet_plan_style || "standard")} · Status: <strong style="color:${dp.coach_review_status === 'approved' ? '#34D399' : '#FBBF24'};">${this.escapeHtml(dp.coach_review_status || "catalog")}</strong>`
                : "No diet plan assigned yet. Build a 7-day nutrition plan below and save to activate."}
            </p>
          </div>
          <button onclick="ZiddiCoach.saveDietPlan()" id="saveDietBtn" class="coach-btn-primary">💾 Save &amp; Approve Diet Plan</button>
        </div>

        ${(allergies.length || disliked.length || prefs.medical_conditions) ? `
          <div style="background: rgba(245, 158, 11, 0.1); border: 1px solid rgba(245, 158, 11, 0.35); border-radius: 14px; padding: 12px 16px; margin-bottom: 18px; font-size: 13px; color: #FDE68A;">
            <strong>⚠️ Athlete Constraints:</strong>
            ${allergies.length ? `Allergies: <strong>${this.escapeHtml(allergies.join(", "))}</strong> · ` : ""}
            ${disliked.length ? `Dislikes: <strong>${this.escapeHtml(disliked.join(", "))}</strong> · ` : ""}
            ${prefs.medical_conditions ? `Medical Notes: <strong>${this.escapeHtml(prefs.medical_conditions)}</strong>` : ""}
          </div>
        ` : ""}

        <div class="coach-form-grid">
          <div class="coach-field">
            <label>Plan Name</label>
            <input type="text" class="coach-input" value="${this.escapeHtml(d.name)}" oninput="ZiddiCoach.dietDraft.name = this.value">
          </div>
          <div class="coach-field">
            <label>Diet Type</label>
            <select class="coach-select" onchange="ZiddiCoach.dietDraft.diet_type = this.value">
              ${["veg", "nonveg", "eggitarian", "vegan"].map(dt => `<option value="${dt}" ${d.diet_type === dt ? "selected" : ""}>${dt.toUpperCase()}</option>`).join("")}
            </select>
          </div>
          <div class="coach-field">
            <label>Target Daily Calories (kcal)</label>
            <input type="number" class="coach-input" value="${this.escapeHtml(d.target_calories)}" oninput="ZiddiCoach.dietDraft.target_calories = this.value; ZiddiCoach.dietDraft.calorie_tier = this.value;">
          </div>
          <div class="coach-field">
            <label>Target Protein (g)</label>
            <input type="number" step="0.5" class="coach-input" value="${this.escapeHtml(d.target_protein_g)}" oninput="ZiddiCoach.dietDraft.target_protein_g = this.value">
          </div>
          <div class="coach-field">
            <label>Target Carbs (g)</label>
            <input type="number" step="0.5" class="coach-input" value="${this.escapeHtml(d.target_carbs_g)}" oninput="ZiddiCoach.dietDraft.target_carbs_g = this.value">
          </div>
          <div class="coach-field">
            <label>Target Fats (g)</label>
            <input type="number" step="0.5" class="coach-input" value="${this.escapeHtml(d.target_fats_g)}" oninput="ZiddiCoach.dietDraft.target_fats_g = this.value">
          </div>
        </div>

        <div class="coach-form-grid">
          <div class="coach-field">
            <label>Description</label>
            <textarea rows="2" class="coach-textarea" oninput="ZiddiCoach.dietDraft.description = this.value">${this.escapeHtml(d.description)}</textarea>
          </div>
          <div class="coach-field">
            <label>Coach / Nutritionist Notes</label>
            <textarea rows="2" class="coach-textarea" placeholder="Hydration, pre/post-workout timing, supplement notes..." oninput="ZiddiCoach.dietDraft.coach_notes = this.value">${this.escapeHtml(d.coach_notes)}</textarea>
          </div>
        </div>
      </div>

      <!-- 7-Day Meal Plan Editor -->
      <div class="coach-panel">
        <div class="day-tabs-strip">
          ${[1, 2, 3, 4, 5, 6, 7].map(dayNum => `
            <button onclick="ZiddiCoach.selectDietDay(${dayNum})" class="day-pill-btn amber ${this.activeDietDay === dayNum ? "active" : ""}">
              Day ${dayNum} (${(d.days[dayNum] || []).length})
            </button>
          `).join("")}
          <button onclick="ZiddiCoach.copyDietDayToAll(${this.activeDietDay})" class="coach-btn-secondary" style="margin-left: auto; font-size: 12px;">📋 Copy Day ${this.activeDietDay} to All 7 Days</button>
        </div>

        ${dayMeals.length === 0 ? `
          <div style="text-align: center; padding: 30px; background: rgba(255,255,255,0.02); border-radius: 14px; border: 1px dashed rgba(255,255,255,0.12); color: #94A3B8; margin-bottom: 14px;">
            No meals configured for Day ${this.activeDietDay}. Click "+ Add Meal Slot" to build this day's menu.
          </div>
        ` : dayMeals.map((meal, idx) => `
          <div class="editor-item-row">
            <div style="display: flex; justify-content: space-between; align-items: center; gap: 10px; flex-wrap: wrap; margin-bottom: 12px;">
              <div style="display: flex; align-items: center; gap: 8px; flex-wrap: wrap;">
                <span class="coach-chip amber">${this.escapeHtml((meal.meal_type || "meal").toUpperCase())}</span>
                <strong style="font-size: 15px;">${this.escapeHtml(meal.meal_title || meal.primary_recipe_name || "Untitled Meal")}</strong>
              </div>
              <div style="display: flex; gap: 6px; flex-wrap: wrap;">
                <button onclick="ZiddiCoach.openRecipePicker('primary', ${idx})" class="coach-btn-secondary" style="padding: 6px 10px; font-size: 12px;">
                  ${meal.primary_recipe_id ? `🍲 Recipe: ${this.escapeHtml(meal.primary_recipe_name)}` : "🍲 Pick Recipe"}
                </button>
                <button onclick="ZiddiCoach.openRecipePicker('alternate', ${idx})" class="coach-btn-secondary" style="padding: 6px 10px; font-size: 12px;">
                  ${meal.alternate_recipe_id ? `🔁 Alt: ${this.escapeHtml(meal.alternate_recipe_name)}` : "+ Alt Recipe"}
                </button>
                <button onclick="ZiddiCoach.removeDietMeal(${idx})" class="coach-btn-danger" style="padding: 6px 10px;">🗑</button>
              </div>
            </div>

            <div class="coach-form-grid">
              <div class="coach-field">
                <label>Meal Slot</label>
                <select class="coach-select" onchange="ZiddiCoach.updateDietMeal(${idx}, 'meal_type', this.value)">
                  ${["breakfast", "lunch", "dinner", "snack"].map(mt => `<option value="${mt}" ${meal.meal_type === mt ? "selected" : ""}>${mt.toUpperCase()}</option>`).join("")}
                </select>
              </div>
              <div class="coach-field">
                <label>Meal Title</label>
                <input type="text" class="coach-input" value="${this.escapeHtml(meal.meal_title)}" placeholder="e.g. High-Protein Paneer Bhurji & Oats" oninput="ZiddiCoach.updateDietMeal(${idx}, 'meal_title', this.value)">
              </div>
              <div class="coach-field">
                <label>Portion Multiplier</label>
                <input type="number" step="0.25" min="0.25" class="coach-input" value="${meal.portion_multiplier || 1}" onchange="ZiddiCoach.updateDietMeal(${idx}, 'portion_multiplier', parseFloat(this.value || 1))">
              </div>
            </div>

            <div class="coach-form-grid">
              <div class="coach-field">
                <label>Calories (kcal)</label>
                <input type="number" class="coach-input" value="${this.escapeHtml(meal.target_calories)}" oninput="ZiddiCoach.updateDietMeal(${idx}, 'target_calories', this.value)">
              </div>
              <div class="coach-field">
                <label>Protein (g)</label>
                <input type="number" step="0.5" class="coach-input" value="${this.escapeHtml(meal.target_protein_g)}" oninput="ZiddiCoach.updateDietMeal(${idx}, 'target_protein_g', this.value)">
              </div>
              <div class="coach-field">
                <label>Carbs (g)</label>
                <input type="number" step="0.5" class="coach-input" value="${this.escapeHtml(meal.target_carbs_g)}" oninput="ZiddiCoach.updateDietMeal(${idx}, 'target_carbs_g', this.value)">
              </div>
              <div class="coach-field">
                <label>Fats (g)</label>
                <input type="number" step="0.5" class="coach-input" value="${this.escapeHtml(meal.target_fats_g)}" oninput="ZiddiCoach.updateDietMeal(${idx}, 'target_fats_g', this.value)">
              </div>
            </div>

            <div class="coach-form-grid" style="margin-bottom: 0;">
              <div class="coach-field">
                <label>Food Items (comma separated)</label>
                <input type="text" class="coach-input" value="${this.escapeHtml(meal.food_items_text)}" placeholder="e.g. 150g Paneer, 2 Multigrain Rotis, Salad" oninput="ZiddiCoach.updateDietMeal(${idx}, 'food_items_text', this.value)">
              </div>
              <div class="coach-field">
                <label>Description / Prep Notes</label>
                <input type="text" class="coach-input" value="${this.escapeHtml(meal.meal_description || meal.notes)}" placeholder="Timing or prep instructions..." oninput="ZiddiCoach.updateDietMeal(${idx}, 'meal_description', this.value)">
              </div>
            </div>
          </div>
        `).join("")}

        <button onclick="ZiddiCoach.addDietMeal()" class="coach-btn-purple">+ Add Meal Slot to Day ${this.activeDietDay}</button>
      </div>
    `;
  },

  selectDietDay(dayNum) {
    this.activeDietDay = dayNum;
    this.renderWorkspace();
  },

  addDietMeal() {
    if (!this.dietDraft.days[this.activeDietDay]) this.dietDraft.days[this.activeDietDay] = [];
    const list = this.dietDraft.days[this.activeDietDay];
    const defaultType = ["breakfast", "lunch", "snack", "dinner"][list.length % 4];
    list.push({
      meal_type: defaultType,
      order_index: list.length + 1,
      primary_recipe_id: null,
      primary_recipe_name: "",
      alternate_recipe_id: null,
      alternate_recipe_name: "",
      portion_multiplier: 1.0,
      meal_title: "",
      meal_description: "",
      target_calories: "",
      target_protein_g: "",
      target_carbs_g: "",
      target_fats_g: "",
      food_items_text: "",
      notes: ""
    });
    this.renderWorkspace();
  },

  removeDietMeal(idx) {
    this.dietDraft.days[this.activeDietDay].splice(idx, 1);
    this.renderWorkspace();
  },

  updateDietMeal(idx, field, val) {
    const meal = this.dietDraft.days[this.activeDietDay][idx];
    if (meal) meal[field] = val;
  },

  copyDietDayToAll(sourceDay) {
    const src = this.dietDraft.days[sourceDay] || [];
    for (let d = 1; d <= 7; d++) {
      if (d === sourceDay) continue;
      this.dietDraft.days[d] = src.map(m => ({ ...m }));
    }
    this.renderWorkspace();
    this.showToast(`Copied Day ${sourceDay} meals to all 7 days.`);
  },

  async saveDietPlan() {
    const btn = document.getElementById("saveDietBtn");
    if (btn) {
      btn.disabled = true;
      btn.textContent = "Saving Diet Plan...";
    }

    const mealsPayload = [];
    for (let dayNum = 1; dayNum <= 7; dayNum++) {
      const slots = this.dietDraft.days[dayNum] || [];
      slots.forEach((m, idx) => {
        mealsPayload.push({
          day_number: dayNum,
          meal_type: m.meal_type || "snack",
          order_index: idx + 1,
          primary_recipe_id: m.primary_recipe_id || null,
          alternate_recipe_id: m.alternate_recipe_id || null,
          portion_multiplier: m.portion_multiplier ? Number(m.portion_multiplier) : 1.0,
          meal_title: m.meal_title || m.primary_recipe_name || m.meal_type,
          meal_description: m.meal_description || "",
          target_calories: m.target_calories !== "" && m.target_calories != null ? parseInt(m.target_calories, 10) : null,
          target_protein_g: m.target_protein_g !== "" && m.target_protein_g != null ? Number(m.target_protein_g) : null,
          target_carbs_g: m.target_carbs_g !== "" && m.target_carbs_g != null ? Number(m.target_carbs_g) : null,
          target_fats_g: m.target_fats_g !== "" && m.target_fats_g != null ? Number(m.target_fats_g) : null,
          food_items: this.serializeFoodItemsInput(m.food_items_text),
          notes: m.notes || ""
        });
      });
    }

    try {
      const payload = {
        name: this.dietDraft.name,
        description: this.dietDraft.description,
        calorie_tier: this.dietDraft.calorie_tier ? parseInt(this.dietDraft.calorie_tier, 10) : 2000,
        diet_type: this.dietDraft.diet_type,
        meals_per_day: Number(this.dietDraft.meals_per_day || 4),
        coach_notes: this.dietDraft.coach_notes,
        target_calories: this.dietDraft.target_calories !== "" ? parseInt(this.dietDraft.target_calories, 10) : null,
        target_protein_g: this.dietDraft.target_protein_g !== "" ? Number(this.dietDraft.target_protein_g) : null,
        target_carbs_g: this.dietDraft.target_carbs_g !== "" ? Number(this.dietDraft.target_carbs_g) : null,
        target_fats_g: this.dietDraft.target_fats_g !== "" ? Number(this.dietDraft.target_fats_g) : null,
        meals: mealsPayload
      };

      const res = await this.apiJson(
        `${ZIDDI_API_BASE}/api/v1/coach/${this.coachUser.id}/trainees/${this.selectedClientId}/diet-plan`,
        { method: "PUT", body: JSON.stringify(payload) }
      );
      this.dietData = res.data || {};
      this.initDietDraft();
      await this.loadRoster();
      this.renderWorkspace();
      this.showToast("Diet plan & macro targets saved, approved, and athlete notified!");
    } catch (e) {
      this.showToast(e.message, true);
      if (btn) {
        btn.disabled = false;
        btn.textContent = "💾 Save & Approve Diet Plan";
      }
    }
  },

  // ---------------------------------------------------------------------------
  // TAB 4: Unified Activity Logbook (With Exact Date & Timestamp)
  // ---------------------------------------------------------------------------
  applyLogPresetDates(preset, reload = true) {
    this.logFilterPreset = preset;
    const today = new Date();
    const fmt = d => d.toISOString().slice(0, 10);

    if (preset === "7d") {
      const start = new Date(today);
      start.setDate(today.getDate() - 6);
      this.logStartDate = fmt(start);
      this.logEndDate = fmt(today);
    } else if (preset === "30d") {
      const start = new Date(today);
      start.setDate(today.getDate() - 29);
      this.logStartDate = fmt(start);
      this.logEndDate = fmt(today);
    } else if (preset === "all") {
      this.logStartDate = "";
      this.logEndDate = "";
    }
    if (reload) this.reloadLogbook();
  },

  buildLogbookQueryString() {
    const params = new URLSearchParams();
    if (this.logStartDate) params.set("startDate", this.logStartDate);
    if (this.logEndDate) params.set("endDate", this.logEndDate);
    if (this.logFilterType && this.logFilterType !== "all") params.set("type", this.logFilterType);
    const qs = params.toString();
    return qs ? `?${qs}` : "";
  },

  async reloadLogbook() {
    if (!this.selectedClientId) return;
    try {
      const res = await this.apiJson(
        `${ZIDDI_API_BASE}/api/v1/coach/${this.coachUser.id}/trainees/${this.selectedClientId}/logbook${this.buildLogbookQueryString()}`
      );
      this.logbookData = res.data || {};
      this.renderWorkspace();
    } catch (e) {
      this.showToast(e.message, true);
    }
  },

  setLogTypeFilter(t) {
    this.logFilterType = t;
    this.reloadLogbook();
  },

  buildNormalizedTimeline() {
    const lb = this.logbookData || {};
    const q = this.logSearchQuery.trim().toLowerCase();
    const events = [];

    (lb.strength_logs || []).forEach(s => {
      const exName = (s.exercise && s.exercise.name) || `Exercise #${s.exercise_id}`;
      const muscle = (s.exercise && s.exercise.muscle_group) || "";
      events.push({
        type: "strength",
        badge: "🏋️ Strength",
        badgeStyle: "background: rgba(124,58,237,0.2); color: #DDD6FE;",
        title: exName,
        subtitle: `Set #${s.set_number || 1} · ${s.weight_kg != null ? `${s.weight_kg} kg` : "Bodyweight"} × ${s.reps != null ? `${s.reps} reps` : this.formatDuration(s.duration_secs)}`,
        extra: [muscle ? `Muscle: ${muscle}` : "", s.notes || ""].filter(Boolean).join(" · "),
        is_pr: Boolean(s.is_pr),
        logged_date: s.logged_date || (s.created_at ? String(s.created_at).slice(0, 10) : ""),
        created_at: s.created_at || ""
      });
    });

    (lb.cardio_logs || []).forEach(c => {
      const exName = (c.exercise && c.exercise.name) || `Cardio #${c.exercise_id}`;
      const parts = [];
      if (c.duration_secs) parts.push(`Duration: ${this.formatDuration(c.duration_secs)}`);
      if (c.distance_meters) parts.push(`Distance: ${(Number(c.distance_meters) / 1000).toFixed(2)} km`);
      if (c.calories_burned) parts.push(`${c.calories_burned} kcal`);
      if (c.avg_heart_rate) parts.push(`♥ ${c.avg_heart_rate} bpm`);
      events.push({
        type: "cardio",
        badge: "🏃 Cardio",
        badgeStyle: "background: rgba(59,130,246,0.2); color: #BFDBFE;",
        title: exName,
        subtitle: parts.join(" · ") || "Completed cardio session",
        extra: c.notes || "",
        is_pr: Boolean(c.is_pr),
        logged_date: c.logged_date || (c.created_at ? String(c.created_at).slice(0, 10) : ""),
        created_at: c.created_at || ""
      });
    });

    (lb.yoga_logs || []).forEach(y => {
      const label = y.exercise_name || (y.session_type === "meditation" ? "Guided Meditation" : "Yoga / Mobility Session");
      events.push({
        type: "yoga",
        badge: y.session_type === "meditation" ? "🧘 Meditation" : "🤸 Yoga / Mobility",
        badgeStyle: "background: rgba(16,185,129,0.2); color: #A7F3D0;",
        title: label,
        subtitle: `Duration: ${this.formatDuration(y.duration_secs)}${y.muscle_group ? ` · Focus: ${y.muscle_group}` : ""}`,
        extra: y.notes || "",
        is_pr: Boolean(y.is_pr),
        logged_date: y.logged_date || (y.created_at ? String(y.created_at).slice(0, 10) : ""),
        created_at: y.created_at || ""
      });
    });

    (lb.recovery_logs || []).forEach(r => {
      events.push({
        type: "recovery",
        badge: "🩹 Rehab Log",
        badgeStyle: "background: rgba(239,68,68,0.2); color: #FECACA;",
        title: r.injury_name ? `${r.injury_name} Recovery` : "Injury Recovery Session",
        subtitle: `Pain Before: ${r.pain_level_before}/10 → After: ${r.pain_level_after}/10 (Day ${r.days_since_injury} post-injury)`,
        extra: r.injury_area ? `Area: ${r.injury_area}` : "",
        is_pr: false,
        logged_date: r.logged_date || (r.created_at ? String(r.created_at).slice(0, 10) : ""),
        created_at: r.created_at || ""
      });
    });

    (lb.food_logs || []).forEach(f => {
      events.push({
        type: "food",
        badge: `🥗 ${(f.meal_type || "Meal").toUpperCase()}`,
        badgeStyle: "background: rgba(245,158,11,0.2); color: #FDE68A;",
        title: f.food_name || "Logged Meal",
        subtitle: `${f.calories || 0} kcal · P ${f.protein_g || 0}g · C ${f.carbs_g || 0}g · F ${f.fats_g || 0}g`,
        extra: [f.source ? `Source: ${f.source}` : "", f.notes || ""].filter(Boolean).join(" · "),
        is_pr: false,
        image_url: f.image_url || null,
        logged_date: f.logged_date || (f.created_at ? String(f.created_at).slice(0, 10) : ""),
        created_at: f.created_at || ""
      });
    });

    return events
      .filter(ev => {
        if (!q) return true;
        return `${ev.title} ${ev.subtitle} ${ev.extra} ${ev.badge}`.toLowerCase().includes(q);
      })
      .sort((a, b) => {
        const dCmp = String(b.logged_date).localeCompare(String(a.logged_date));
        if (dCmp !== 0) return dCmp;
        return String(b.created_at).localeCompare(String(a.created_at));
      });
  },

  renderLogbookTab() {
    const lb = this.logbookData || {};
    const events = this.buildNormalizedTimeline();
    const prs = (this.overviewData && this.overviewData.personal_records) || [];
    const weightLogs = (this.overviewData && this.overviewData.weight_logs) || [];

    // Group events by logged_date
    const grouped = new Map();
    events.forEach(ev => {
      const key = ev.logged_date || "Unknown Date";
      if (!grouped.has(key)) grouped.set(key, []);
      grouped.get(key).push(ev);
    });

    return `
      <!-- Filter & Summary Strip -->
      <div class="coach-panel">
        <div style="display: flex; justify-content: space-between; align-items: center; gap: 12px; flex-wrap: wrap; margin-bottom: 16px;">
          <h2 style="font-size: 20px; font-weight: 800; margin: 0;">📒 Complete Exercise, Recovery &amp; Nutrition Logbook</h2>
          <div style="display: flex; gap: 6px; flex-wrap: wrap;">
            <button onclick="ZiddiCoach.applyLogPresetDates('7d')" class="coach-filter-pill ${this.logFilterPreset === '7d' ? 'active' : ''}">7 Days</button>
            <button onclick="ZiddiCoach.applyLogPresetDates('30d')" class="coach-filter-pill ${this.logFilterPreset === '30d' ? 'active' : ''}">30 Days</button>
            <button onclick="ZiddiCoach.applyLogPresetDates('all')" class="coach-filter-pill ${this.logFilterPreset === 'all' ? 'active' : ''}">All Time</button>
          </div>
        </div>

        <div class="coach-form-grid" style="align-items: end; margin-bottom: 16px;">
          <div class="coach-field">
            <label>Category</label>
            <select class="coach-select" onchange="ZiddiCoach.setLogTypeFilter(this.value)">
              <option value="all" ${this.logFilterType === "all" ? "selected" : ""}>All Activity</option>
              <option value="strength" ${this.logFilterType === "strength" ? "selected" : ""}>Strength Sets</option>
              <option value="cardio" ${this.logFilterType === "cardio" ? "selected" : ""}>Cardio</option>
              <option value="yoga" ${this.logFilterType === "yoga" ? "selected" : ""}>Yoga &amp; Meditation</option>
              <option value="recovery" ${this.logFilterType === "recovery" ? "selected" : ""}>Injury Recovery Pain Logs</option>
              <option value="food" ${this.logFilterType === "food" ? "selected" : ""}>Food / Meal Logs</option>
            </select>
          </div>
          <div class="coach-field">
            <label>Start Date</label>
            <input type="date" class="coach-input" value="${this.escapeHtml(this.logStartDate)}" onchange="ZiddiCoach.logFilterPreset='custom'; ZiddiCoach.logStartDate=this.value; ZiddiCoach.reloadLogbook();">
          </div>
          <div class="coach-field">
            <label>End Date</label>
            <input type="date" class="coach-input" value="${this.escapeHtml(this.logEndDate)}" onchange="ZiddiCoach.logFilterPreset='custom'; ZiddiCoach.logEndDate=this.value; ZiddiCoach.reloadLogbook();">
          </div>
          <div class="coach-field">
            <label>Filter Exercise / Meal</label>
            <input type="text" class="coach-input" value="${this.escapeHtml(this.logSearchQuery)}" placeholder="Search exercise or food..." oninput="ZiddiCoach.logSearchQuery = this.value; ZiddiCoach.renderLogbookListOnly();">
          </div>
        </div>

        <div class="trainee-meta-chips">
          <span class="coach-chip purple">🏋️ Strength Sets: ${(lb.strength_logs || []).length}</span>
          <span class="coach-chip">🏃 Cardio: ${(lb.cardio_logs || []).length}</span>
          <span class="coach-chip green">🧘 Yoga/Mind: ${(lb.yoga_logs || []).length}</span>
          <span class="coach-chip red">🩹 Recovery Logs: ${(lb.recovery_logs || []).length}</span>
          <span class="coach-chip amber">🥗 Food Logs: ${(lb.food_logs || []).length}</span>
          <span class="coach-chip">🏆 PRs Set: ${events.filter(e => e.is_pr).length}</span>
        </div>
      </div>

      <!-- Heatmap, PRs & Weight Logs Summary -->
      ${(this.heatmapData.length > 0 || prs.length > 0 || weightLogs.length > 0) ? `
        <div class="coach-panel">
          <div class="coach-form-grid">
            ${this.heatmapData.length > 0 ? `
              <div>
                <h4 style="font-size: 13px; font-weight: 800; color: #A7F3D0; text-transform: uppercase; margin-bottom: 10px;">30-Day Consistency Heatmap</h4>
                <div class="coach-heatmap-strip">
                  ${this.heatmapData.map(h => {
                    const lvl = Math.min(3, Math.max(0, Number(h.level || 0)));
                    const dayLbl = h.date ? String(h.date).slice(8, 10) : "";
                    return `<div class="heatmap-cell ${lvl > 0 ? `lvl-${lvl}` : ""}" title="${this.escapeHtml(h.date || "")}: ${h.count || 0} activities">${this.escapeHtml(dayLbl)}</div>`;
                  }).join("")}
                </div>
              </div>
            ` : ""}
            ${prs.length > 0 ? `
              <div>
                <h4 style="font-size: 13px; font-weight: 800; color: #FDE68A; text-transform: uppercase; margin-bottom: 10px;">Top Personal Records (${prs.length})</h4>
                <div style="display: flex; flex-direction: column; gap: 6px; max-height: 150px; overflow-y: auto;">
                  ${prs.slice(0, 6).map(pr => `
                    <div style="font-size: 12.5px; color: #E2E8F0; display: flex; justify-content: space-between; background: rgba(255,255,255,0.03); padding: 6px 10px; border-radius: 8px;">
                      <span>🏆 ${this.escapeHtml((pr.exercise && pr.exercise.name) || pr.record_type || "PR")}</span>
                      <strong>${this.escapeHtml(pr.value != null ? pr.value : "")} ${this.escapeHtml(pr.unit || "")} (${this.formatDate(pr.achieved_at)})</strong>
                    </div>
                  `).join("")}
                </div>
              </div>
            ` : ""}
            ${weightLogs.length > 0 ? `
              <div>
                <h4 style="font-size: 13px; font-weight: 800; color: #C4B5FD; text-transform: uppercase; margin-bottom: 10px;">Recent Body Weight Logs</h4>
                <div style="display: flex; flex-direction: column; gap: 6px; max-height: 150px; overflow-y: auto;">
                  ${weightLogs.slice(0, 5).map(w => `
                    <div style="font-size: 12.5px; color: #E2E8F0; display: flex; justify-content: space-between; background: rgba(255,255,255,0.03); padding: 6px 10px; border-radius: 8px;">
                      <span>⚖️ ${w.weight_kg} kg</span>
                      <span style="color:#94A3B8;">${this.formatDate(w.recorded_at)}</span>
                    </div>
                  `).join("")}
                </div>
              </div>
            ` : ""}
          </div>
        </div>
      ` : ""}

      <!-- Chronological Activity Feed -->
      <div class="coach-panel" id="logbookEntriesContainer">
        ${this.renderLogbookEntriesHtml(grouped)}
      </div>
    `;
  },

  renderLogbookListOnly() {
    const container = document.getElementById("logbookEntriesContainer");
    if (!container) return;
    const events = this.buildNormalizedTimeline();
    const grouped = new Map();
    events.forEach(ev => {
      const key = ev.logged_date || "Unknown Date";
      if (!grouped.has(key)) grouped.set(key, []);
      grouped.get(key).push(ev);
    });
    container.innerHTML = this.renderLogbookEntriesHtml(grouped);
  },

  renderLogbookEntriesHtml(groupedMap) {
    if (!groupedMap || groupedMap.size === 0) {
      return `
        <div style="text-align: center; padding: 40px 20px; color: #94A3B8;">
          <div style="font-size: 36px; margin-bottom: 10px;">📭</div>
          <h3 style="font-size: 18px; font-weight: 800; color: #FFF; margin-bottom: 6px;">No Activity Logs Found</h3>
          <p style="font-size: 13.5px;">Try expanding the date range to "All Time" or switching the category filter.</p>
        </div>
      `;
    }

    let html = "";
    groupedMap.forEach((items, dateKey) => {
      html += `
        <div class="logbook-day-group">
          <div class="logbook-day-header">
            <span>📅 ${this.formatDate(dateKey)}</span>
            <span style="font-size: 12px; color: #94A3B8;">${items.length} entr${items.length === 1 ? "y" : "ies"}</span>
          </div>
          ${items.map(ev => `
            <div class="logbook-entry-card">
              <div style="flex: 1; min-width: 220px;">
                <div style="display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin-bottom: 4px;">
                  <span class="logbook-type-badge" style="${ev.badgeStyle}">${ev.badge}</span>
                  <strong style="font-size: 15px; color: #FFF;">${this.escapeHtml(ev.title)}</strong>
                  ${ev.is_pr ? `<span class="coach-chip amber">🏆 PR</span>` : ""}
                </div>
                <div style="font-size: 13.5px; color: #E2E8F0;">${this.escapeHtml(ev.subtitle)}</div>
                ${ev.extra ? `<div style="font-size: 12px; color: #94A3B8; margin-top: 3px;">${this.escapeHtml(ev.extra)}</div>` : ""}
              </div>
              <div style="display: flex; align-items: center; gap: 10px;">
                ${ev.image_url ? `<a href="${this.escapeHtml(ev.image_url)}" target="_blank" rel="noopener noreferrer"><img src="${this.escapeHtml(ev.image_url)}" alt="Meal" style="width: 44px; height: 44px; border-radius: 10px; object-fit: cover; border: 1px solid rgba(255,255,255,0.15);"></a>` : ""}
                <div style="text-align: right; font-size: 12px; color: #94A3B8;">
                  <div style="color: #CBD5E1; font-weight: 700;">🕒 ${this.escapeHtml(this.formatTimeOnly(ev.created_at) || "Logged")}</div>
                  <div>${this.escapeHtml(ev.logged_date)}</div>
                </div>
              </div>
            </div>
          `).join("")}
        </div>
      `;
    });
    return html;
  },

  // ---------------------------------------------------------------------------
  // TAB 5: Athlete Q&A & Enrollment Management
  // ---------------------------------------------------------------------------
  renderQaTab() {
    const questions = this.qaData || [];
    return `
      <div class="coach-panel">
        <div style="display: flex; justify-content: space-between; align-items: center; gap: 12px; flex-wrap: wrap; margin-bottom: 16px;">
          <div>
            <h2 style="font-size: 20px; font-weight: 800; margin: 0;">💬 Athlete Questions &amp; Coaching Thread</h2>
            <p style="font-size: 13px; color: #94A3B8; margin: 4px 0 0 0;">Answer direct questions sent by this athlete from the mobile app.</p>
          </div>
          ${this.selectedEnrollment ? `<button onclick="ZiddiCoach.cancelEnrollment('${this.escapeHtml(this.selectedEnrollment.enrollment_id)}')" class="coach-btn-danger">End Coaching Enrollment</button>` : ""}
        </div>

        ${questions.length === 0 ? `
          <div style="text-align: center; padding: 36px 20px; color: #94A3B8; background: rgba(255,255,255,0.02); border-radius: 14px;">
            No coaching questions submitted by this athlete yet.
          </div>
        ` : questions.map(q => `
          <div class="editor-item-row">
            <div style="display: flex; justify-content: space-between; align-items: center; gap: 8px; margin-bottom: 8px; flex-wrap: wrap;">
              <span class="coach-chip ${q.status === 'pending' ? 'amber' : 'green'}">${q.status === 'pending' ? "⏳ Pending Reply" : "✓ Answered"}</span>
              <span style="font-size: 12px; color: #94A3B8;">Asked ${this.formatDateTime(q.asked_at)}</span>
            </div>
            <p style="font-size: 14.5px; color: #FFF; font-weight: 600; margin-bottom: 10px;">“${this.escapeHtml(q.question_text)}”</p>
            ${q.status === "answered" ? `
              <div style="background: rgba(16,185,129,0.1); border: 1px solid rgba(16,185,129,0.3); border-radius: 12px; padding: 12px; font-size: 13.5px; color: #D1FAE5;">
                <strong>Your Reply (${this.formatDateTime(q.answered_at)}):</strong><br>
                ${this.escapeHtml(q.answer_text)}
              </div>
            ` : `
              <div style="display: flex; gap: 10px; flex-wrap: wrap; align-items: flex-start;">
                <textarea id="qaReplyInput_${this.escapeHtml(q.id)}" rows="2" class="coach-textarea" style="flex: 1; min-width: 240px;" placeholder="Write your coaching answer..."></textarea>
                <button onclick="ZiddiCoach.submitQaReply('${this.escapeHtml(q.id)}')" class="coach-btn-primary">Send Reply</button>
              </div>
            `}
          </div>
        `).join("")}
      </div>
    `;
  },

  async submitQaReply(questionId) {
    const inp = document.getElementById(`qaReplyInput_${questionId}`);
    const answerText = (inp ? inp.value : "").trim();
    if (!answerText) return;

    try {
      await this.apiJson(`${ZIDDI_API_BASE}/api/v1/coaching/questions/answer`, {
        method: "POST",
        body: JSON.stringify({
          coach_user_id: this.coachUser.id,
          question_id: questionId,
          answer_text: answerText
        })
      });
      await this.openTraineeWorkspace(this.selectedClientId, "qa");
      this.showToast("Reply sent to athlete!");
    } catch (e) {
      this.showToast(e.message, true);
    }
  },

  async cancelEnrollment(enrollmentId) {
    if (!confirm("Cancel this athlete's active coaching enrollment? They will be removed from your active roster.")) return;
    try {
      await this.apiJson(`${ZIDDI_API_BASE}/api/v1/coaching/enrollments/${enrollmentId}/cancel?clientUserId=${this.coachUser.id}`, {
        method: "POST"
      });
      await this.loadRoster();
      this.backToRoster();
      this.showToast("Coaching enrollment cancelled.");
    } catch (e) {
      this.showToast(e.message, true);
    }
  },

  // ---------------------------------------------------------------------------
  // Exercise Picker Modal
  // ---------------------------------------------------------------------------
  async openExercisePicker(mode, targetIdx = null) {
    this.exercisePickerCtx = { mode, targetIdx };
    const modal = document.getElementById("coachExercisePickerModal");
    const listEl = document.getElementById("exercisePickerList");
    const searchEl = document.getElementById("exercisePickerSearch");
    const catEl = document.getElementById("exercisePickerCategory");
    const titleEl = document.getElementById("exercisePickerTitle");

    if (titleEl) {
      titleEl.textContent = mode === "gym_alt" ? "Select Alternate Exercise" : mode.startsWith("recovery") ? "Select Recovery / Mobility Exercise" : "Select Exercise";
    }
    if (searchEl) searchEl.value = "";
    if (catEl) catEl.value = mode.startsWith("recovery") ? "all" : "all";
    if (modal) modal.classList.add("open");

    if (!this.exercisesCatalog) {
      if (listEl) listEl.innerHTML = `<div style="padding: 20px; text-align: center; color: #94A3B8;">Loading Ziddi Exercise Library...</div>`;
      try {
        const res = await this.apiJson(`${ZIDDI_API_BASE}/api/v1/exercises`);
        this.exercisesCatalog = Array.isArray(res.data) ? res.data : [];
      } catch (e) {
        if (listEl) listEl.innerHTML = `<div style="padding: 20px; color: #FCA5A5;">${this.escapeHtml(e.message)}</div>`;
        return;
      }
    }
    this.filterExercisePicker();
    if (searchEl) searchEl.focus();
  },

  closeExercisePicker() {
    const modal = document.getElementById("coachExercisePickerModal");
    if (modal) modal.classList.remove("open");
  },

  filterExercisePicker() {
    const listEl = document.getElementById("exercisePickerList");
    const searchEl = document.getElementById("exercisePickerSearch");
    const catEl = document.getElementById("exercisePickerCategory");
    if (!listEl || !this.exercisesCatalog) return;

    const q = (searchEl ? searchEl.value : "").trim().toLowerCase();
    const cat = catEl ? catEl.value : "all";

    const matches = this.exercisesCatalog
      .filter(ex => {
        if (cat !== "all" && String(ex.category || "").toLowerCase() !== cat) return false;
        if (q) {
          const hay = `${ex.name || ""} ${ex.muscle_group || ""} ${ex.category || ""} ${ex.exercise_type || ""}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .slice(0, 80);

    if (matches.length === 0) {
      listEl.innerHTML = `<div style="padding: 20px; text-align: center; color: #94A3B8;">No matching exercises found.</div>`;
      return;
    }

    listEl.innerHTML = matches.map(ex => `
      <div class="coach-picker-item" onclick="ZiddiCoach.pickExercise(${ex.id})">
        <div>
          <strong style="font-size: 14.5px; color: #FFF;">${this.escapeHtml(ex.name)}</strong>
          <div style="font-size: 12px; color: #94A3B8;">
            ${this.escapeHtml(ex.category || "")} ${ex.muscle_group ? `· ${this.escapeHtml(ex.muscle_group)}` : ""} ${ex.exercise_type ? `· ${this.escapeHtml(ex.exercise_type)}` : ""}
          </div>
        </div>
        <span style="color: #34D399; font-weight: 800; font-size: 13px;">Select +</span>
      </div>
    `).join("");
  },

  pickExercise(exerciseId) {
    const ex = (this.exercisesCatalog || []).find(e => e.id === exerciseId);
    const ctx = this.exercisePickerCtx;
    if (!ex || !ctx) return;

    if (ctx.mode === "gym_add") {
      const dayObj = this.gymDraft.days.find(d => d.day_number === this.activeGymDay);
      if (dayObj) {
        dayObj.is_rest_day = false;
        dayObj.items.push({
          exercise_id: ex.id,
          exercise_name: ex.name,
          muscle_group: ex.muscle_group || "",
          alternate_exercise_id: null,
          alternate_exercise_name: "",
          target_sets: 3,
          notes: ""
        });
      }
    } else if (ctx.mode === "gym_replace") {
      const dayObj = this.gymDraft.days.find(d => d.day_number === this.activeGymDay);
      if (dayObj && dayObj.items[ctx.targetIdx]) {
        dayObj.items[ctx.targetIdx].exercise_id = ex.id;
        dayObj.items[ctx.targetIdx].exercise_name = ex.name;
        dayObj.items[ctx.targetIdx].muscle_group = ex.muscle_group || "";
      }
    } else if (ctx.mode === "gym_alt") {
      const dayObj = this.gymDraft.days.find(d => d.day_number === this.activeGymDay);
      if (dayObj && dayObj.items[ctx.targetIdx]) {
        dayObj.items[ctx.targetIdx].alternate_exercise_id = ex.id;
        dayObj.items[ctx.targetIdx].alternate_exercise_name = ex.name;
      }
    } else if (ctx.mode === "recovery_add") {
      this.recoveryDraft.exercises.push({
        day_number: 1,
        exercise_id: ex.id,
        exercise_name: ex.name,
        muscle_group: ex.muscle_group || "",
        target_sets: 3,
        target_reps: 12,
        duration_secs: 30,
        frequency_per_week: 4,
        notes: ""
      });
    } else if (ctx.mode === "recovery_replace") {
      const item = this.recoveryDraft.exercises[ctx.targetIdx];
      if (item) {
        item.exercise_id = ex.id;
        item.exercise_name = ex.name;
        item.muscle_group = ex.muscle_group || "";
      }
    }

    this.closeExercisePicker();
    this.renderWorkspace();
  },

  // ---------------------------------------------------------------------------
  // Recipe Picker Modal
  // ---------------------------------------------------------------------------
  async openRecipePicker(slotRole, mealIdx) {
    this.recipePickerCtx = { slotRole, mealIdx };
    const modal = document.getElementById("coachRecipePickerModal");
    const listEl = document.getElementById("recipePickerList");
    const searchEl = document.getElementById("recipePickerSearch");
    const titleEl = document.getElementById("recipePickerTitle");

    if (titleEl) titleEl.textContent = slotRole === "alternate" ? "Select Alternate Recipe" : "Select Primary Recipe";
    if (searchEl) searchEl.value = "";
    if (modal) modal.classList.add("open");

    if (!this.recipesCatalog) {
      if (listEl) listEl.innerHTML = `<div style="padding: 20px; text-align: center; color: #94A3B8;">Loading 400+ Macro-Defined Recipes...</div>`;
      try {
        const res = await this.apiJson(`${ZIDDI_API_BASE}/api/v1/recipes`);
        this.recipesCatalog = Array.isArray(res.data) ? res.data : [];
      } catch (e) {
        if (listEl) listEl.innerHTML = `<div style="padding: 20px; color: #FCA5A5;">${this.escapeHtml(e.message)}</div>`;
        return;
      }
    }
    this.filterRecipePicker();
    if (searchEl) searchEl.focus();
  },

  closeRecipePicker() {
    const modal = document.getElementById("coachRecipePickerModal");
    if (modal) modal.classList.remove("open");
  },

  filterRecipePicker() {
    const listEl = document.getElementById("recipePickerList");
    const searchEl = document.getElementById("recipePickerSearch");
    const vegEl = document.getElementById("recipePickerVeg");
    if (!listEl || !this.recipesCatalog) return;

    const q = (searchEl ? searchEl.value : "").trim().toLowerCase();
    const vegFilter = vegEl ? vegEl.value : "all";

    const matches = this.recipesCatalog
      .filter(r => {
        if (vegFilter === "veg" && r.veg !== true) return false;
        if (vegFilter === "nonveg" && r.veg !== false) return false;
        if (q) {
          const hay = `${r.dish || ""} ${r.cuisine || ""} ${r.description || ""}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .slice(0, 80);

    if (matches.length === 0) {
      listEl.innerHTML = `<div style="padding: 20px; text-align: center; color: #94A3B8;">No matching recipes found.</div>`;
      return;
    }

    listEl.innerHTML = matches.map(r => `
      <div class="coach-picker-item" onclick="ZiddiCoach.pickRecipe(${r.id})">
        <div>
          <strong style="font-size: 14.5px; color: #FFF;">${this.escapeHtml(r.dish)}</strong>
          <div style="font-size: 12px; color: #94A3B8;">
            ${r.veg ? "🟢 Veg" : "🔴 Non-Veg"} · ${r.cals || 0} kcal · P ${r.protein || 0}g · C ${r.carbs || 0}g · F ${r.fats || 0}g
          </div>
        </div>
        <span style="color: #FBBF24; font-weight: 800; font-size: 13px;">Select +</span>
      </div>
    `).join("");
  },

  pickRecipe(recipeId) {
    const r = (this.recipesCatalog || []).find(item => item.id === recipeId);
    const ctx = this.recipePickerCtx;
    if (!r || !ctx) return;

    const meal = (this.dietDraft.days[this.activeDietDay] || [])[ctx.mealIdx];
    if (meal) {
      if (ctx.slotRole === "alternate") {
        meal.alternate_recipe_id = r.id;
        meal.alternate_recipe_name = r.dish;
      } else {
        meal.primary_recipe_id = r.id;
        meal.primary_recipe_name = r.dish;
        if (!meal.meal_title) meal.meal_title = r.dish;
        if (!meal.meal_description && r.description) meal.meal_description = r.description;
        if (meal.target_calories === "" || meal.target_calories == null) meal.target_calories = r.cals ?? "";
        if (meal.target_protein_g === "" || meal.target_protein_g == null) meal.target_protein_g = r.protein ?? "";
        if (meal.target_carbs_g === "" || meal.target_carbs_g == null) meal.target_carbs_g = r.carbs ?? "";
        if (meal.target_fats_g === "" || meal.target_fats_g == null) meal.target_fats_g = r.fats ?? "";
      }
    }

    this.closeRecipePicker();
    this.renderWorkspace();
  }
};

window.ZiddiCoach = ZiddiCoach;

window.addEventListener("ziddi_auth_changed", () => {
  ZiddiCoach.onAuthChanged();
});

document.addEventListener("DOMContentLoaded", () => {
  ZiddiCoach.init();
});
