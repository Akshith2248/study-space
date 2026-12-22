/**
 * SemesterVerse – Settings & Workspace Appearance View
 */

window.StudySpace = window.StudySpace || {};

window.StudySpace.ViewsPlanner = (() => {
  const {
    isFirebaseMode,
    updateStudentProfile
  } = window.StudySpace.Data;
  const { checkBackendHealth } = window.StudySpace.AiService;

  async function renderSettingsView(root, ctx) {
    const { profile, esc, mutateState, showToast, theme, setTheme } = ctx;
    const health = await checkBackendHealth();
    let savedFb = {};
    try {
      savedFb = JSON.parse(localStorage.getItem("studyspace_firebase_config") || "{}") || {};
    } catch {
      savedFb = {};
    }

    root.innerHTML = `
      <header class="workspace-topbar">
        <div class="topbar-context">
          <span>Workspace</span>
          <span class="meta-sep">/</span>
          <strong>Settings</strong>
        </div>
        <div class="topbar-actions"></div>
      </header>

      <section class="page-header">
        <div class="page-title-group">
          <h2>Settings</h2>
          <p>Manage your theme appearance, student profile, storage mode, and optional Firebase synchronization.</p>
        </div>
      </section>

      <section class="grid-equal-2">
        <div class="card">
          <div class="card-header">
            <div>
              <h3 class="card-title">Student Profile</h3>
              <p class="card-subtitle">Displayed across your workspace and sidebar</p>
            </div>
          </div>
          <form id="profileForm">
            <div class="form-group">
              <label for="profName">Username</label>
              <input type="text" id="profName" class="input-control" value="${esc(profile.name)}" required />
            </div>
            <div class="form-group">
              <label for="profYear">B.Tech Year</label>
              <select id="profYear" class="select-control">
                <option value="1st Year" ${profile.year === "1st Year" ? "selected" : ""}>1st Year</option>
                <option value="2nd Year" ${profile.year === "2nd Year" ? "selected" : ""}>2nd Year</option>
                <option value="3rd Year" ${profile.year === "3rd Year" ? "selected" : ""}>3rd Year</option>
                <option value="4th Year" ${profile.year === "4th Year" ? "selected" : ""}>4th Year</option>
              </select>
            </div>
            <button type="submit" class="btn btn-primary">Save Profile</button>
          </form>
        </div>

        <div class="card">
          <div class="card-header">
            <div>
              <h3 class="card-title">Appearance &amp; Workspace</h3>
              <p class="card-subtitle">Theme preference, parser status, and persistence layer</p>
            </div>
          </div>
          <div class="compact-list" style="margin-bottom: 18px;">
            <div class="compact-item">
              <span style="font-weight: 500;">Theme Mode</span>
              <div class="segmented-group" role="group" aria-label="Color theme mode">
                <button type="button" class="seg-btn ${theme === "light" ? "active" : ""}" id="settingsThemeLight">Light</button>
                <button type="button" class="seg-btn ${theme === "dark" ? "active" : ""}" id="settingsThemeDark">Dark</button>
              </div>
            </div>
            <div class="compact-item">
              <span style="font-weight: 500;">PDF &amp; AI Extraction</span>
              <span class="status-tag ${health.aiConfigured ? "green" : "indigo"}">
                ${health.ok ? (health.aiConfigured ? `AI Active (${esc(health.provider)})` : "Local Parser Active") : "Browser Parser"}
              </span>
            </div>
            <div class="compact-item">
              <span style="font-weight: 500;">Storage Mode</span>
              <span class="status-tag ${isFirebaseMode() ? "green" : "violet"}">
                ${isFirebaseMode() ? "Firebase Cloud" : "Local Browser"}
              </span>
            </div>
          </div>

          <button type="button" class="btn btn-danger btn-sm" id="clearAllBtn">Clear All Workspace Data</button>
        </div>
      </section>

      <section class="card">
        <div class="card-header">
          <div>
            <h3 class="card-title">Firebase Configuration (Optional)</h3>
            <p class="card-subtitle">Connect your own Firebase project whenever you want cloud sync across devices</p>
          </div>
        </div>
        <form id="fbConfigForm">
          <div class="form-grid">
            <div class="form-group"><label for="fbApiKey">apiKey</label><input type="text" id="fbApiKey" class="input-control" value="${esc(savedFb.apiKey || "")}" /></div>
            <div class="form-group"><label for="fbAuthDomain">authDomain</label><input type="text" id="fbAuthDomain" class="input-control" value="${esc(savedFb.authDomain || "")}" /></div>
            <div class="form-group"><label for="fbProjectId">projectId</label><input type="text" id="fbProjectId" class="input-control" value="${esc(savedFb.projectId || "")}" /></div>
            <div class="form-group"><label for="fbBucket">storageBucket</label><input type="text" id="fbBucket" class="input-control" value="${esc(savedFb.storageBucket || "")}" /></div>
          </div>
          <div style="display: flex; gap: 10px; flex-wrap: wrap;">
            <button type="submit" class="btn btn-primary btn-sm">Save Firebase Config</button>
            <button type="button" class="btn btn-secondary btn-sm" id="resetFbBtn">Use Local Mode</button>
          </div>
        </form>
      </section>
    `;

    document.getElementById("settingsThemeLight")?.addEventListener("click", () => setTheme("light"));
    document.getElementById("settingsThemeDark")?.addEventListener("click", () => setTheme("dark"));

    document.getElementById("profileForm").onsubmit = async (e) => {
      e.preventDefault();
      const updated = await updateStudentProfile(profile.uid, {
        name: document.getElementById("profName").value.trim() || profile.name,
        year: document.getElementById("profYear").value
      });
      if (updated) {
        ctx.setProfile(updated);
        showToast("Profile updated!");
      }
    };

    document.getElementById("clearAllBtn").onclick = () => {
      ctx.confirmAction("Clear All Data?", "This will remove all your subjects, modules, topics, and saved resources.", async () => {
        await mutateState((s) => {
          s.subjects = [];
          s.questions = [];
          s.resources = [];
        });
        showToast("Workspace cleared.", "warning");
      });
    };

    document.getElementById("fbConfigForm").onsubmit = (e) => {
      e.preventDefault();
      const cfg = {
        apiKey: document.getElementById("fbApiKey").value.trim(),
        authDomain: document.getElementById("fbAuthDomain").value.trim(),
        projectId: document.getElementById("fbProjectId").value.trim(),
        storageBucket: document.getElementById("fbBucket").value.trim()
      };
      localStorage.setItem("studyspace_firebase_config", JSON.stringify(cfg));
      showToast("Firebase config saved. Reloading...", "info");
      setTimeout(() => (window.location.href = "login.html"), 800);
    };

    document.getElementById("resetFbBtn").onclick = () => {
      localStorage.removeItem("studyspace_firebase_config");
      showToast("Switched to Local Mode.", "info");
      setTimeout(() => (window.location.href = "login.html"), 800);
    };
  }

  return {
    renderSettingsView
  };
})();
