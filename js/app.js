/**
 * StudySpace – Clean Main Application Controller & Router (No Bloatware)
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
    el.textContent = message;
    container.appendChild(el);
    setTimeout(() => el.remove(), 3000);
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
        <button type="button" class="icon-btn" id="cClose">✕</button>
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

    const sidebar = document.getElementById("sidebar");
    const backdrop = document.getElementById("sidebarBackdrop");
    const toggleBtn = document.getElementById("menuToggle");
    const viewRoot = document.getElementById("viewRoot");

    function refreshSidebarProfile() {
      document.getElementById("sidebarUserName").textContent = profile.name || "Student";
      document.getElementById("sidebarAvatar").textContent = (profile.name || "S").charAt(0).toUpperCase();
      document.getElementById("sidebarUserMeta").textContent = `B.Tech • ${profile.year || "2nd Year"}`;
    }

    refreshSidebarProfile();

    document.getElementById("logoutBtn").addEventListener("click", logoutStudent);

    toggleBtn?.addEventListener("click", () => {
      sidebar.classList.toggle("open");
      backdrop.classList.toggle("show");
    });
    backdrop?.addEventListener("click", () => {
      sidebar.classList.remove("open");
      backdrop.classList.remove("show");
    });

    document.getElementById("appModal").addEventListener("click", (e) => {
      if (e.target.id === "appModal") closeModal();
    });

    async function mutateState(mutator) {
      mutator(state);
      state = await saveAcademicState(profile.uid, state);
      renderRoute();
    }

    function openTopicNotesModal(subjectId, moduleId, topicId) {
      const subj = state.subjects.find((s) => s.id === subjectId);
      const mod = subj?.modules.find((m) => m.id === moduleId);
      const topic = mod?.topics.find((t) => t.id === topicId);
      if (!topic) return;

      openModal(`
        <div class="modal-header">
          <h3>Notes &amp; Revision Reminder</h3>
          <button type="button" class="icon-btn" id="mClose">✕</button>
        </div>
        <p style="font-size: 0.85rem; color: var(--text-secondary); margin-bottom: 12px;">
          <strong>${escapeHTML(topic.name)}</strong> (${escapeHTML(subj.name)})
        </p>
        <form id="topicNoteForm">
          <div class="form-group">
            <label>Personal Study Notes</label>
            <textarea id="tnNotes" class="textarea-control" rows="4" placeholder="Write key formulas, exam hints, or personal notes...">${escapeHTML(topic.notes || "")}</textarea>
          </div>
          <div class="form-group">
            <label>Revision Reminder Date (Optional)</label>
            <input type="date" id="tnReminder" class="input-control" value="${escapeHTML(topic.reminderDate || "")}" />
          </div>
          <div class="modal-actions">
            <button type="button" class="btn btn-secondary" id="mCancel">Cancel</button>
            <button type="submit" class="btn btn-primary">Save Notes</button>
          </div>
        </form>
      `);
      document.getElementById("mClose").onclick = closeModal;
      document.getElementById("mCancel").onclick = closeModal;
      document.getElementById("topicNoteForm").onsubmit = async (e) => {
        e.preventDefault();
        await mutateState((s) => {
          const t = s.subjects.find((x) => x.id === subjectId)?.modules.find((m) => m.id === moduleId)?.topics.find((y) => y.id === topicId);
          if (t) {
            t.notes = document.getElementById("tnNotes").value.trim();
            t.reminderDate = document.getElementById("tnReminder").value;
          }
        });
        closeModal();
        showToast("Topic notes & reminder saved!");
      };
    }

    function navigate(route) {
      window.location.hash = `#${route}`;
      sidebar.classList.remove("open");
      backdrop.classList.remove("show");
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
      esc: escapeHTML,
      showToast,
      openModal,
      closeModal,
      confirmAction,
      mutateState,
      navigate,
      rerender: () => renderRoute(),
      openTopicNotesModal,
      openCreateGoalModal: () => Academic.openCreateGoalModal(ctx),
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
      } else if (rootRoute === "notes") {
        Planner.renderNotesView(viewRoot, ctx);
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
      root.innerHTML = `<div class="card" style="border-color: var(--red-mid); background: var(--red-bg); color: var(--red-accent);"><strong>Startup Error:</strong> ${escapeHTML(err?.message || String(err))}</div>`;
    }
  }
});
