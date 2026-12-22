/**
 * StudySpace – Notes, Practice Questions, Revision Reminders & Clean Settings Views
 */

window.StudySpace = window.StudySpace || {};

window.StudySpace.ViewsPlanner = (() => {
  const {
    computeOverallAnalytics,
    formatDisplayDate,
    isFirebaseMode,
    uid,
    updateStudentProfile
  } = window.StudySpace.Data;
  const { checkBackendHealth } = window.StudySpace.AiService;

  let activeNotesTab = "notes";

  function renderNotesView(root, ctx) {
    const { state, esc, mutateState, showToast, openTopicNotesModal } = ctx;
    const stats = computeOverallAnalytics(state);
    const notedTopics = stats.allTopicEntries.filter((e) => e.topic.notes);
    const reminderTopics = stats.allTopicEntries.filter((e) => e.topic.reminderDate);
    const questions = state.questions || [];
    const resources = state.resources || [];
    const subjects = state.subjects || [];

    root.innerHTML = `
      <section class="page-header">
        <div class="page-title-group">
          <h2>Notes &amp; Practice Questions</h2>
          <p>Personal topic notes, extracted Question Bank items, extra resources, and revision reminders.</p>
        </div>
      </section>

      <div class="tabs-bar">
        <button type="button" class="tab-btn ${activeNotesTab === "notes" ? "active" : ""}" data-ntab="notes">Topic Notes &amp; Resources</button>
        <button type="button" class="tab-btn ${activeNotesTab === "questions" ? "active" : ""}" data-ntab="questions">Practice Questions (${questions.length})</button>
        <button type="button" class="tab-btn ${activeNotesTab === "reminders" ? "active" : ""}" data-ntab="reminders">Revision Reminders (${reminderTopics.length})</button>
      </div>

      <div id="notesTabBody"></div>
    `;

    const bodyEl = document.getElementById("notesTabBody");

    if (activeNotesTab === "notes") {
      bodyEl.innerHTML = `
        <div class="grid-equal-2">
          <div class="card">
            <div class="card-header"><h3 class="card-title">Personal Topic Notes (${notedTopics.length})</h3></div>
            ${
              notedTopics.length === 0
                ? `<p style="font-size: 0.86rem; color: var(--text-secondary);">Open any module topic and click "Notes" to attach personal study notes.</p>`
                : `<div class="compact-list">
                    ${notedTopics
                      .map(
                        (e) => `
                        <div class="compact-item">
                          <div>
                            <div style="font-weight: 700; font-size: 0.88rem;">${esc(e.topic.name)}</div>
                            <div style="font-size: 0.76rem; color: var(--text-secondary);">${esc(e.subjectName)} • ${esc(e.moduleName)}</div>
                            <div style="font-size: 0.83rem; margin-top: 4px;">${esc(e.topic.notes)}</div>
                          </div>
                          <button type="button" class="btn btn-secondary btn-sm" data-edit-note="${esc(e.subjectId)}|${esc(e.moduleId)}|${esc(e.topic.id)}">Edit</button>
                        </div>`
                      )
                      .join("")}
                  </div>`
            }
          </div>

          <div class="card">
            <div class="card-header"><h3 class="card-title">Additional Study Resources (${resources.length})</h3></div>
            <form id="addResForm" style="margin-bottom: 14px;">
              <div class="form-group">
                <label>Resource Title *</label>
                <input type="text" id="resTitle" class="input-control" placeholder="e.g., GeeksforGeeks B+ Tree Notes" required />
              </div>
              <div class="form-grid">
                <div class="form-group">
                  <label>URL *</label>
                  <input type="url" id="resUrl" class="input-control" placeholder="https://..." required />
                </div>
                <div class="form-group">
                  <label>Subject</label>
                  <select id="resSubj" class="select-control">
                    <option value="">General</option>
                    ${subjects.map((s) => `<option value="${esc(s.id)}">${esc(s.name)}</option>`).join("")}
                  </select>
                </div>
              </div>
              <button type="submit" class="btn btn-soft-blue btn-sm">+ Save Resource Link</button>
            </form>

            <div class="compact-list">
              ${resources
                .map(
                  (r) => `
                  <div class="compact-item">
                    <div style="min-width: 0;">
                      <div style="font-weight: 600; font-size: 0.86rem;">${esc(r.title)}</div>
                      <div style="font-size: 0.75rem; color: var(--text-muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">${esc(r.url)}</div>
                    </div>
                    <div style="display: flex; gap: 6px;">
                      <a href="${esc(r.url)}" target="_blank" rel="noopener noreferrer" class="btn btn-soft-purple btn-sm">Open</a>
                      <button type="button" class="icon-btn delete" data-del-res="${esc(r.id)}">✕</button>
                    </div>
                  </div>`
                )
                .join("")}
            </div>
          </div>
        </div>
      `;

      bodyEl.querySelectorAll("[data-edit-note]").forEach((b) => {
        b.onclick = () => {
          const [sid, mid, tid] = b.dataset.editNote.split("|");
          openTopicNotesModal(sid, mid, tid);
        };
      });

      document.getElementById("addResForm").onsubmit = async (e) => {
        e.preventDefault();
        const title = document.getElementById("resTitle").value.trim();
        const url = document.getElementById("resUrl").value.trim();
        const subjectId = document.getElementById("resSubj").value;
        if (!title || !/^https?:\/\/.+/i.test(url)) {
          showToast("Please enter a valid title and https:// URL.", "warning");
          return;
        }
        await mutateState((s) => {
          s.resources.unshift({ id: uid("res"), title, url, subjectId, notes: "" });
        });
        showToast("Resource link saved!");
      };

      bodyEl.querySelectorAll("[data-del-res]").forEach((b) => {
        b.onclick = async () => {
          await mutateState((s) => {
            s.resources = s.resources.filter((r) => r.id !== b.dataset.delRes);
          });
          showToast("Resource removed.", "warning");
        };
      });
    } else if (activeNotesTab === "questions") {
      bodyEl.innerHTML = `
        <div class="card">
          <div class="card-header"><h3 class="card-title">Extracted Question Bank Questions</h3></div>
          ${
            questions.length === 0
              ? `<div class="empty-state" style="padding: 24px;"><h4>No practice questions yet</h4><p style="margin-bottom: 0;">Upload a Question Bank PDF to extract and organize exam questions here.</p></div>`
              : `<div class="compact-list">
                  ${questions
                    .map((q) => {
                      const subjName = subjects.find((s) => s.id === q.subjectId)?.name || "Subject";
                      const modName = subjects.find((s) => s.id === q.subjectId)?.modules?.find((m) => m.id === q.moduleId)?.name || "";
                      return `
                        <div class="compact-item">
                          <div>
                            <div style="font-weight: 600; font-size: 0.9rem;">${esc(q.question)}</div>
                            <div style="font-size: 0.76rem; color: var(--text-secondary); margin-top: 3px;">
                              ${esc(subjName)}${modName ? ` • ${esc(modName)}` : ""}${q.topicName ? ` • ${esc(q.topicName)}` : ""}
                            </div>
                          </div>
                          <span class="badge badge-purple">${esc(q.marks || "5M")}</span>
                        </div>`;
                    })
                    .join("")}
                </div>`
          }
        </div>
      `;
    } else {
      bodyEl.innerHTML = `
        <div class="card">
          <div class="card-header"><h3 class="card-title">Topic Revision Reminders</h3></div>
          ${
            reminderTopics.length === 0
              ? `<div class="empty-state" style="padding: 24px;"><h4>No revision reminders set</h4><p style="margin-bottom: 0;">Click "Notes" on any topic inside a module to schedule a revision date.</p></div>`
              : `<div class="compact-list">
                  ${reminderTopics
                    .map(
                      (e) => `
                      <div class="compact-item">
                        <div>
                          <div style="font-weight: 700; font-size: 0.88rem;">${esc(e.topic.name)}</div>
                          <div style="font-size: 0.76rem; color: var(--text-secondary);">${esc(e.subjectName)} • ${esc(e.moduleName)}</div>
                        </div>
                        <div style="display: flex; gap: 8px; align-items: center;">
                          <span class="badge badge-purple">${esc(formatDisplayDate(e.topic.reminderDate))}</span>
                          <button type="button" class="btn btn-secondary btn-sm" data-clear-rem="${esc(e.subjectId)}|${esc(e.moduleId)}|${esc(e.topic.id)}">Clear</button>
                        </div>
                      </div>`
                    )
                    .join("")}
                </div>`
          }
        </div>
      `;

      bodyEl.querySelectorAll("[data-clear-rem]").forEach((b) => {
        b.onclick = async () => {
          const [sid, mid, tid] = b.dataset.clearRem.split("|");
          await mutateState((s) => {
            const t = s.subjects.find((x) => x.id === sid)?.modules.find((m) => m.id === mid)?.topics.find((y) => y.id === tid);
            if (t) t.reminderDate = "";
          });
          showToast("Reminder cleared.", "info");
        };
      });
    }

    root.querySelectorAll("[data-ntab]").forEach((btn) => {
      btn.onclick = () => {
        activeNotesTab = btn.dataset.ntab;
        ctx.rerender();
      };
    });
  }

  async function renderSettingsView(root, ctx) {
    const { profile, esc, mutateState, showToast } = ctx;
    const health = await checkBackendHealth();
    let savedFb = {};
    try {
      savedFb = JSON.parse(localStorage.getItem("studyspace_firebase_config") || "{}") || {};
    } catch {
      savedFb = {};
    }

    root.innerHTML = `
      <section class="page-header">
        <div class="page-title-group">
          <h2>Student Profile &amp; Account Settings</h2>
          <p>Update your academic profile, manage your notes &amp; workspace data, or sign out.</p>
        </div>
        <div style="display: flex; gap: 8px; flex-wrap: wrap;">
          <button type="button" class="btn btn-secondary btn-sm" id="profOpenNotesBtn">Topic Notes &amp; Reminders</button>
          <button type="button" class="btn btn-danger btn-sm" id="profLogoutBtn">Log Out</button>
        </div>
      </section>

      <section class="grid-equal-2">
        <div class="card">
          <div class="card-header"><h3 class="card-title">Student Profile</h3></div>
          <form id="profileForm">
            <div class="form-group">
              <label>Username</label>
              <input type="text" id="profName" class="input-control" value="${esc(profile.name)}" required />
            </div>
            <div class="form-group">
              <label>B.Tech Year</label>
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
          <div class="card-header"><h3 class="card-title">System &amp; Data</h3></div>
          <div class="compact-list" style="margin-bottom: 16px;">
            <div class="compact-item">
              <span>PDF &amp; AI Extraction</span>
              <span class="badge ${health.aiConfigured ? "badge-green" : "badge-blue"}">
                ${health.ok ? (health.aiConfigured ? `AI Active (${health.provider})` : "Local Parser Active") : "Browser Parser"}
              </span>
            </div>
            <div class="compact-item">
              <span>Storage</span>
              <span class="badge ${isFirebaseMode() ? "badge-green" : "badge-purple"}">
                ${isFirebaseMode() ? "Firebase Cloud" : "Local Browser"}
              </span>
            </div>
          </div>

          <button type="button" class="btn btn-danger btn-sm" id="clearAllBtn">Clear All Workspace Data</button>
        </div>
      </section>

      <section class="card">
        <div class="card-header">
          <h3 class="card-title">Firebase Configuration (Optional)</h3>
        </div>
        <form id="fbConfigForm">
          <div class="form-grid">
            <div class="form-group"><label>apiKey</label><input type="text" id="fbApiKey" class="input-control" value="${esc(savedFb.apiKey || "")}" /></div>
            <div class="form-group"><label>authDomain</label><input type="text" id="fbAuthDomain" class="input-control" value="${esc(savedFb.authDomain || "")}" /></div>
            <div class="form-group"><label>projectId</label><input type="text" id="fbProjectId" class="input-control" value="${esc(savedFb.projectId || "")}" /></div>
            <div class="form-group"><label>storageBucket</label><input type="text" id="fbBucket" class="input-control" value="${esc(savedFb.storageBucket || "")}" /></div>
          </div>
          <div style="display: flex; gap: 8px;">
            <button type="submit" class="btn btn-primary btn-sm">Save Firebase Config</button>
            <button type="button" class="btn btn-secondary btn-sm" id="resetFbBtn">Use Local Mode</button>
          </div>
        </form>
      </section>
    `;

    document.getElementById("profOpenNotesBtn")?.addEventListener("click", () => {
      ctx.navigate("notes");
    });

    document.getElementById("profLogoutBtn")?.addEventListener("click", async () => {
      await window.StudySpace.Data.logoutStudent();
      window.location.href = "login.html";
    });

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
      ctx.confirmAction("Clear All Data?", "This will remove all your goals, modules, topics, and saved resources.", async () => {
        await mutateState((s) => {
          s.subjects = [];
          s.questions = [];
          s.resources = [];
          s.generatedPdfs = [];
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
    renderNotesView,
    renderSettingsView
  };
})();
