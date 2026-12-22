/**
 * SemesterVerse – Main Application Controller & Router
 */

window.StudySpace = window.StudySpace || {};

document.addEventListener("DOMContentLoaded", async () => {
  const {
    getActiveUser,
    loadAcademicState,
    logoutStudent,
    saveAcademicState
  } = window.StudySpace.Data;
  const Academic = window.StudySpace.ViewsAcademic;
  const Planner = window.StudySpace.ViewsPlanner;

  const SIDEBAR_COLLAPSED_KEY = "semesterverse_sidebar_collapsed";
  const THEME_KEY = "semesterverse_theme";

  function getCurrentTheme() {
    return document.documentElement.classList.contains("dark") ? "dark" : "light";
  }

  function applyTheme(theme) {
    const isDark = theme === "dark";
    document.documentElement.classList.toggle("dark", isDark);
    try {
      localStorage.setItem(THEME_KEY, isDark ? "dark" : "light");
    } catch {
      // ignore storage access issues
    }
    const label = document.getElementById("themeToggleLabel");
    const sideBtn = document.getElementById("themeToggleBtn");
    const mobBtn = document.getElementById("mobileThemeToggle");
    if (label) label.textContent = isDark ? "Light Mode" : "Dark Mode";
    if (sideBtn) {
      const nextMsg = isDark ? "Switch to light mode" : "Switch to dark mode";
      sideBtn.setAttribute("aria-label", nextMsg);
      sideBtn.setAttribute("title", nextMsg);
    }
    if (mobBtn) {
      mobBtn.setAttribute("aria-label", isDark ? "Switch to light mode" : "Switch to dark mode");
    }
  }

  function escapeHTML(str) {
    const d = document.createElement("div");
    d.textContent = str == null ? "" : String(str);
    return d.innerHTML;
  }

  function showToast(message, type = "success") {
    const container = document.getElementById("toastContainer");
    if (!container) return;
    const el = document.createElement("div");
    el.className = `toast ${type}`;
    const dot = document.createElement("span");
    dot.className = "toast-dot";
    dot.setAttribute("aria-hidden", "true");
    const text = document.createElement("span");
    text.textContent = message;
    el.appendChild(dot);
    el.appendChild(text);
    container.appendChild(el);
    setTimeout(() => el.remove(), 3200);
  }

  function openModal(html) {
    const overlay = document.getElementById("appModal");
    const body = document.getElementById("appModalBody");
    body.innerHTML = html;
    overlay.classList.add("open");
  }

  function closeModal() {
    document.getElementById("appModal")?.classList.remove("open");
  }

  function confirmAction(title, message, onConfirm) {
    openModal(`
      <div class="modal-header">
        <h3>${escapeHTML(title)}</h3>
        <button type="button" class="icon-btn" id="cClose" aria-label="Close modal">✕</button>
      </div>
      <p style="font-size: 0.9rem; color: var(--text-secondary);">${escapeHTML(message)}</p>
      <div class="modal-actions">
        <button type="button" class="btn btn-secondary" id="cCancel">Cancel</button>
        <button type="button" class="btn btn-danger" id="cProceed">Confirm</button>
      </div>
    `);
    document.getElementById("cClose").onclick = closeModal;
    document.getElementById("cCancel").onclick = closeModal;
    document.getElementById("cProceed").onclick = async () => {
      closeModal();
      await onConfirm();
    };
  }

  try {
    let profile = await getActiveUser();
    if (!profile) {
      window.location.replace("login.html");
      return;
    }

    let state = await loadAcademicState(profile.uid);

    const appLayout = document.getElementById("appLayout");
    const sidebar = document.getElementById("sidebar");
    const backdrop = document.getElementById("sidebarBackdrop");
    const toggleBtn = document.getElementById("menuToggle");
    const collapseBtn = document.getElementById("sidebarCollapseBtn");
    const viewRoot = document.getElementById("viewRoot");

    // Restore desktop sidebar collapsed state
    try {
      if (localStorage.getItem(SIDEBAR_COLLAPSED_KEY) === "1") {
        appLayout?.classList.add("sidebar-collapsed");
        collapseBtn?.setAttribute("aria-label", "Expand sidebar");
        collapseBtn?.setAttribute("title", "Expand sidebar");
      }
    } catch {
      // ignore storage access issues
    }

    collapseBtn?.addEventListener("click", () => {
      const collapsed = appLayout?.classList.toggle("sidebar-collapsed");
      collapseBtn.setAttribute("aria-label", collapsed ? "Expand sidebar" : "Collapse sidebar");
      collapseBtn.setAttribute("title", collapsed ? "Expand sidebar" : "Collapse sidebar");
      try {
        localStorage.setItem(SIDEBAR_COLLAPSED_KEY, collapsed ? "1" : "0");
      } catch {
        // ignore storage errors
      }
    });

    function refreshSidebarProfile() {
      document.getElementById("sidebarUserName").textContent = profile.name || "Student";
      document.getElementById("sidebarAvatar").textContent = (profile.name || "S").charAt(0).toUpperCase();
      document.getElementById("sidebarUserMeta").textContent = `B.Tech · ${profile.year || "2nd Year"}`;
    }

    refreshSidebarProfile();

    applyTheme(getCurrentTheme());
    const toggleTheme = (explicitTheme) => {
      const next = explicitTheme || (getCurrentTheme() === "dark" ? "light" : "dark");
      applyTheme(next);
      if ((window.location.hash || "").startsWith("#settings")) {
        renderRoute();
      }
    };

    document.getElementById("themeToggleBtn")?.addEventListener("click", () => toggleTheme());
    document.getElementById("mobileThemeToggle")?.addEventListener("click", () => toggleTheme());
    document.getElementById("logoutBtn").addEventListener("click", logoutStudent);

    function closeMobileDrawer() {
      sidebar?.classList.remove("open");
      backdrop?.classList.remove("show");
      toggleBtn?.setAttribute("aria-expanded", "false");
    }

    toggleBtn?.addEventListener("click", () => {
      const isOpen = sidebar?.classList.toggle("open");
      backdrop?.classList.toggle("show", Boolean(isOpen));
      toggleBtn.setAttribute("aria-expanded", isOpen ? "true" : "false");
    });

    backdrop?.addEventListener("click", closeMobileDrawer);

    document.getElementById("appModal").addEventListener("click", (e) => {
      if (e.target.id === "appModal") closeModal();
    });

    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        closeModal();
        closeMobileDrawer();
      }
    });

    async function mutateState(mutator) {
      mutator(state);
      state = await saveAcademicState(profile.uid, state);
      renderRoute();
    }

    function navigate(route) {
      window.location.hash = `#${route}`;
      closeMobileDrawer();
    }

    const ctx = {
      get profile() {
        return profile;
      },
      setProfile(next) {
        profile = next;
        refreshSidebarProfile();
        renderRoute();
      },
      get state() {
        return state;
      },
      get theme() {
        return getCurrentTheme();
      },
      setTheme: (next) => toggleTheme(next),
      toggleTheme: () => toggleTheme(),
      esc: escapeHTML,
      showToast,
      openModal,
      closeModal,
      confirmAction,
      mutateState,
      navigate,
      rerender: () => renderRoute(),
      openCreateGoalModal: () => Academic.openCreateGoalModal(ctx),
      openUploadPdfModal: () => Academic.openUploadPdfModal(ctx),
      startTopicLearning: (sid, mid, tid) => Academic.launchChatGptForTopic(ctx, sid, mid, tid)
    };

    function setActiveNav(baseRoute) {
      document.querySelectorAll(".nav-link").forEach((btn) => {
        btn.classList.toggle("active", btn.dataset.route === baseRoute);
      });
    }

    function renderRoute() {
      const hash = (window.location.hash || "#dashboard").replace(/^#/, "");
      const parts = hash.split("/").filter(Boolean);
      const rootRoute = parts[0] || "dashboard";

      setActiveNav(rootRoute);

      if (rootRoute === "subjects") {
        if (parts.length >= 4 && parts[2] === "modules") {
          Academic.renderModuleTopicsView(viewRoot, ctx, parts[1], parts[3]);
        } else if (parts.length >= 2) {
          Academic.renderSubjectDetailView(viewRoot, ctx, parts[1]);
        } else {
          Academic.renderSubjectsView(viewRoot, ctx);
        }
        return;
      }

      if (rootRoute === "materials") {
        Academic.renderMaterialsView(viewRoot, ctx);
      } else if (rootRoute === "settings") {
        Planner.renderSettingsView(viewRoot, ctx);
      } else {
        setActiveNav("dashboard");
        Academic.renderDashboardView(viewRoot, ctx);
      }
    }

    document.querySelectorAll(".nav-link").forEach((btn) => {
      btn.addEventListener("click", () => navigate(btn.dataset.route));
    });

    window.addEventListener("hashchange", renderRoute);
    renderRoute();
  } catch (err) {
    console.error(err);
    const root = document.getElementById("viewRoot");
    if (root) {
      root.innerHTML = `<div class="card" style="border-color: var(--red-border); background: var(--red-bg); color: var(--red-accent);"><strong>Startup Error:</strong> ${escapeHTML(err?.message || String(err))}</div>`;
    }
  }
});
