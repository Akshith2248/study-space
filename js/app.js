/**
 * SemesterVerse – Main SPA Controller & Router
 * Top-navbar navigation: Home, My Subjects, My PDFs, Profile, plus guided #prep/* views.
 */

(() => {
  const {
    getActiveUser,
    loadAcademicState,
    saveAcademicState,
    logoutStudent,
    uid
  } = window.StudySpace.Data;

  const ViewsAcademic = window.StudySpace.ViewsAcademic;
  const ViewsPrep = window.StudySpace.ViewsPrep;
  const ViewsPlanner = window.StudySpace.ViewsPlanner;

  let activeProfile = null;
  let academicState = null;

  function esc(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function showToast(message, type = "success") {
    const container = document.getElementById("toastContainer");
    if (!container) return;
    const el = document.createElement("div");
    el.className = `toast ${type}`;
    el.innerHTML = `<span class="toast-dot"></span><span>${esc(message)}</span>`;
    container.appendChild(el);
    setTimeout(() => el.remove(), 3400);
  }

  function openModal(html) {
    const backdrop = document.getElementById("modalBackdrop");
    const card = document.getElementById("modalCard");
    card.innerHTML = html;
    backdrop.classList.add("show");
  }

  function closeModal() {
    document.getElementById("modalBackdrop").classList.remove("show");
  }

  function confirmAction(title, message, onConfirm) {
    openModal(`
      <div class="modal-header">
        <h3>${esc(title)}</h3>
        <button type="button" class="icon-btn" id="confirmCloseBtn">✕</button>
      </div>
      <p style="font-size: 0.9rem; color: var(--text-secondary); margin-bottom: 18px;">${esc(message)}</p>
      <div class="modal-actions">
        <button type="button" class="btn btn-secondary" id="confirmCancelBtn">Cancel</button>
        <button type="button" class="btn btn-danger" id="confirmOkBtn">Confirm</button>
      </div>
    `);
    document.getElementById("confirmCloseBtn").onclick = closeModal;
    document.getElementById("confirmCancelBtn").onclick = closeModal;
    document.getElementById("confirmOkBtn").onclick = async () => {
      closeModal();
      await onConfirm();
    };
  }

  async function mutateState(mutator) {
    await mutator(academicState);
    await saveAcademicState(activeProfile.uid, academicState);
    renderRoute();
  }

  function updateUserHeader() {
    if (!activeProfile) return;
    const avatarEl = document.getElementById("userAvatar");
    const nameEl = document.getElementById("userName");
    const yearEl = document.getElementById("userYearTag");
    if (avatarEl) avatarEl.textContent = (activeProfile.name || "S").charAt(0).toUpperCase();
    if (nameEl) nameEl.textContent = activeProfile.name;
    if (yearEl) yearEl.textContent = `B.Tech • ${activeProfile.year || "2nd Year"}`;
  }

  function navigate(route) {
    const clean = String(route || "home").replace(/^#/, "");
    window.location.hash = clean;
  }

  function getRouteParts() {
    const hash = window.location.hash.replace(/^#/, "").trim() || "home";
    return hash.split("/").filter(Boolean);
  }

  function highlightNav(baseRoute) {
    const mapped =
      baseRoute === "materials"
        ? "pdfs"
        : baseRoute === "settings" || baseRoute === "notes"
        ? "profile"
        : baseRoute === "prep"
        ? "home"
        : baseRoute;
    document.querySelectorAll(".sv-nav-link").forEach((link) => {
      link.classList.toggle("active", link.dataset.route === mapped);
    });
  }

  function openTopicNotesModal(subjectId, moduleId, topicId) {
    const subject = (academicState.subjects || []).find((s) => s.id === subjectId);
    const mod = subject?.modules?.find((m) => m.id === moduleId);
    const topic = mod?.topics?.find((t) => t.id === topicId);
    if (!topic) return;

    openModal(`
      <div class="modal-header">
        <h3>Topic Notes &amp; Revision Reminder</h3>
        <button type="button" class="icon-btn" id="tnClose">✕</button>
      </div>
      <p style="font-size: 0.84rem; color: var(--text-secondary); margin-bottom: 12px;">
        <strong>${esc(topic.name)}</strong> (${esc(subject.name)} • ${esc(mod.name)})
      </p>
      <form id="topicNotesForm">
        <div class="form-group">
          <label for="tnText">Personal Study Notes</label>
          <textarea id="tnText" class="textarea-control" rows="4" placeholder="Write key points, formulas, or exam hints...">${esc(topic.notes || "")}</textarea>
        </div>
        <div class="form-group">
          <label for="tnReminder">Revision Reminder Date</label>
          <input type="date" id="tnReminder" class="input-control" value="${esc(topic.reminderDate || "")}" />
        </div>
        <div class="modal-actions">
          <button type="button" class="btn btn-secondary" id="tnCancel">Cancel</button>
          <button type="submit" class="btn btn-primary">Save Notes</button>
        </div>
      </form>
    `);

    document.getElementById("tnClose").onclick = closeModal;
    document.getElementById("tnCancel").onclick = closeModal;
    document.getElementById("topicNotesForm").onsubmit = async (e) => {
      e.preventDefault();
      await mutateState((s) => {
        const t = s.subjects
          .find((x) => x.id === subjectId)
          ?.modules.find((m) => m.id === moduleId)
          ?.topics.find((y) => y.id === topicId);
        if (t) {
          t.notes = document.getElementById("tnText").value.trim();
          t.reminderDate = document.getElementById("tnReminder").value;
        }
      });
      closeModal();
      showToast("Notes & reminder saved!");
    };
  }

  function getContext() {
    return {
      profile: activeProfile,
      state: academicState,
      setProfile(updated) {
        activeProfile = updated;
        updateUserHeader();
      },
      esc,
      navigate,
      mutateState,
      showToast,
      openModal,
      closeModal,
      confirmAction,
      openTopicNotesModal,
      openCreateGoalModal() {
        ViewsAcademic.openAnalyzeMaterialsModal(getContext());
      },
      startTopicLearning(subjectId, moduleId, topicId) {
        ViewsAcademic.launchChatGptForTopic(getContext(), subjectId, moduleId, topicId);
      }
    };
  }

  function renderRoute() {
    const root = document.getElementById("pageContent");
    if (!root || !academicState) return;

    const parts = getRouteParts();
    const base = parts[0] || "home";
    highlightNav(base);
    const ctx = getContext();

    if (base === "home" || base === "dashboard") {
      ViewsAcademic.renderDashboardView(root, ctx);
    } else if (base === "prep") {
      const activity = parts[1] || "qa";
      const preSubjectId = parts[2] || null;
      const preModuleId = parts[3] || null;
      ViewsPrep.renderPrepView(root, ctx, activity, preSubjectId, preModuleId);
    } else if (base === "subjects") {
      if (parts[1] && parts[2] === "modules" && parts[3]) {
        ViewsAcademic.renderModuleTopicsView(root, ctx, parts[1], parts[3]);
      } else if (parts[1]) {
        ViewsAcademic.renderSubjectDetailView(root, ctx, parts[1]);
      } else {
        ViewsAcademic.renderSubjectsView(root, ctx);
      }
    } else if (base === "pdfs" || base === "materials") {
      ViewsAcademic.renderMaterialsView(root, ctx);
    } else if (base === "notes") {
      ViewsPlanner.renderNotesView(root, ctx);
    } else if (base === "profile" || base === "settings") {
      ViewsPlanner.renderSettingsView(root, ctx);
    } else {
      ViewsAcademic.renderDashboardView(root, ctx);
    }
  }

  function initShellEvents() {
    const navMenu = document.getElementById("topNavMenu");
    const mobileMenuBtn = document.getElementById("mobileMenuBtn");

    mobileMenuBtn?.addEventListener("click", () => {
      navMenu?.classList.toggle("open");
    });

    document.querySelectorAll("[data-route]").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        if (btn.tagName === "A") e.preventDefault();
        navigate(btn.dataset.route);
        navMenu?.classList.remove("open");
      });
    });

    document.getElementById("modalBackdrop")?.addEventListener("click", (e) => {
      if (e.target.id === "modalBackdrop") closeModal();
    });

    window.addEventListener("keydown", (e) => {
      if (e.key === "Escape") closeModal();
    });

    window.addEventListener("hashchange", renderRoute);
  }

  async function boot() {
    const user = await getActiveUser();
    if (!user) {
      window.location.href = "login.html";
      return;
    }

    activeProfile = user;
    updateUserHeader();
    academicState = await loadAcademicState(user.uid);
    initShellEvents();
    renderRoute();
  }

  document.addEventListener("DOMContentLoaded", boot);
})();
