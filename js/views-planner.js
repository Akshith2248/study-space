/**
 * StudySpace – Planner, Progress, Notes/Questions/Reminders & Settings Views
 */

window.StudySpace = window.StudySpace || {};

window.StudySpace.ViewsPlanner = (() => {
  const {
    computeOverallAnalytics,
    formatDisplayDate,
    getModuleStats,
    getSubjectStats,
    getTodayISO,
    getRelativeDateISO,
    isFirebaseMode,
    uid,
    updateStudentProfile
  } = window.StudySpace.Data;
  const { buildSampleAcademicState } = window.StudySpace.SampleData;
  const { checkBackendHealth } = window.StudySpace.AiService;

/* ============================================================================
   4. TODAY'S TASKS + FOCUS TIMER
   ============================================================================ */
function renderTodayTasksView(root, ctx) {
  const { state, esc, mutateState, showToast } = ctx;
  const tasks = state.tasks || [];
  const subjects = state.subjects || [];
  const today = getTodayISO();

  root.innerHTML = `
    <section class="page-header">
      <div class="page-title-group">
        <h2>Today's Tasks &amp; Study Plan</h2>
        <p>Plan daily study tasks, set priorities, and stay focused with the built-in 25-minute timer.</p>
      </div>
    </section>

    <section class="grid-2">
      <!-- Add Daily Task -->
      <div class="card">
        <div class="card-header">
          <h3 class="card-title">Add Study Task</h3>
        </div>
        <form id="todayTaskForm">
          <div class="form-group">
            <label>Task Title *</label>
            <input type="text" id="tTitle" class="input-control" placeholder="e.g., Revise SQL Normalization 3NF" required />
          </div>
          <div class="form-grid">
            <div class="form-group">
              <label>Date *</label>
              <input type="date" id="tDate" class="input-control" value="${esc(today)}" required />
            </div>
            <div class="form-group">
              <label>Priority</label>
              <select id="tPriority" class="select-control">
                <option value="High">High</option>
                <option value="Medium" selected>Medium</option>
                <option value="Low">Low</option>
              </select>
            </div>
          </div>
          <div class="form-group">
            <label>Subject (Optional)</label>
            <select id="tSubj" class="select-control">
              <option value="">General</option>
              ${subjects.map((s) => `<option value="${esc(s.id)}">${esc(s.name)}</option>`).join("")}
            </select>
          </div>
          <button type="submit" class="btn btn-primary">+ Add to Study Plan</button>
        </form>
      </div>

      <!-- Focus Timer Card -->
      <div class="card" style="text-align: center; display: flex; flex-direction: column; justify-content: center; gap: 14px;">
        <span class="badge badge-purple" style="margin: 0 auto;">Focus Timer</span>
        <div style="font-size: 2.8rem; font-weight: 700; letter-spacing: 0.02em; color: var(--purple-accent);" id="bigTimerDisplay">
          ${ctx.timer.getFormatted()}
        </div>
        <p style="font-size: 0.84rem; color: var(--text-secondary);">25-minute focused study sprint</p>
        <div style="display: flex; justify-content: center; gap: 8px; flex-wrap: wrap;">
          <button type="button" class="btn btn-primary btn-sm" id="bigTimerToggle">${ctx.timer.isRunning() ? "Pause" : "Start Focus"}</button>
          <button type="button" class="btn btn-secondary btn-sm" id="bigTimer25">25m</button>
          <button type="button" class="btn btn-secondary btn-sm" id="bigTimer50">50m</button>
          <button type="button" class="btn btn-secondary btn-sm" id="bigTimerReset">Reset</button>
        </div>
      </div>
    </section>

    <section class="card">
      <div class="card-header">
        <h3 class="card-title">Daily Study Tasks (${tasks.length})</h3>
      </div>
      ${
        tasks.length === 0
          ? `<div class="empty-state" style="padding: 24px;">
              <h4>No daily study tasks yet</h4>
              <p style="margin-bottom: 0;">Add a task above to plan your study session for today.</p>
            </div>`
          : `<div class="topic-list">
              ${tasks
                .map((t) => {
                  const subjName = subjects.find((s) => s.id === t.subjectId)?.name || "General";
                  const priClass = t.priority === "High" ? "badge-high" : t.priority === "Medium" ? "badge-medium" : "badge-low";
                  return `
                    <div class="topic-card ${t.completed ? "completed" : ""}">
                      <div class="topic-main">
                        <button type="button" class="check-btn ${t.completed ? "checked" : ""}" data-toggle-daily="${esc(t.id)}">
                          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3"><polyline points="20 6 9 17 4 12"></polyline></svg>
                        </button>
                        <div>
                          <div class="topic-title" style="${t.completed ? "text-decoration: line-through;" : ""}">${esc(t.title)}</div>
                          <div class="topic-subtopics">${esc(subjName)} • Due: ${esc(formatDisplayDate(t.dueDate))}</div>
                        </div>
                      </div>
                      <div class="topic-controls">
                        <span class="badge ${priClass}">${esc(t.priority)}</span>
                        <span class="badge ${t.completed ? "badge-green" : "badge-neutral"}">${t.completed ? "Completed" : "Pending"}</span>
                        <button type="button" class="icon-btn delete" data-del-daily="${esc(t.id)}">✕</button>
                      </div>
                    </div>`;
                })
                .join("")}
            </div>`
      }
    </section>
  `;

  document.getElementById("todayTaskForm").onsubmit = async (e) => {
    e.preventDefault();
    const title = document.getElementById("tTitle").value.trim();
    const dueDate = document.getElementById("tDate").value;
    const priority = document.getElementById("tPriority").value;
    const subjectId = document.getElementById("tSubj").value;
    if (!title || !dueDate) return;

    await mutateState((s) => {
      s.tasks.unshift({
        id: uid("task"),
        title,
        dueDate,
        priority,
        subjectId,
        completed: false,
        completedAt: null
      });
    });
    showToast("Task added to Today's Study Plan!");
  };

  root.querySelectorAll("[data-toggle-daily]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const tid = btn.dataset.toggleDaily;
      await mutateState((s) => {
        const t = s.tasks.find((x) => x.id === tid);
        if (t) {
          t.completed = !t.completed;
          t.completedAt = t.completed ? getTodayISO() : null;
        }
      });
      showToast("Task status updated!");
    });
  });

  root.querySelectorAll("[data-del-daily]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const tid = btn.dataset.delDaily;
      await mutateState((s) => {
        s.tasks = s.tasks.filter((x) => x.id !== tid);
      });
      showToast("Task removed.", "warning");
    });
  });

  document.getElementById("bigTimerToggle").onclick = () => {
    ctx.timer.toggle();
    ctx.rerender();
  };
  document.getElementById("bigTimer25").onclick = () => {
    ctx.timer.setMinutes(25);
    ctx.rerender();
  };
  document.getElementById("bigTimer50").onclick = () => {
    ctx.timer.setMinutes(50);
    ctx.rerender();
  };
  document.getElementById("bigTimerReset").onclick = () => {
    ctx.timer.reset();
    ctx.rerender();
  };
}

/* ============================================================================
   5. STUDY GOALS (WEEKLY & MONTHLY)
   ============================================================================ */
function renderGoalsView(root, ctx) {
  const { state, esc, mutateState, openModal, closeModal, showToast } = ctx;
  const goals = state.goals || [];
  const active = goals.filter((g) => !g.completed);
  const completed = goals.filter((g) => g.completed);

  root.innerHTML = `
    <section class="page-header">
      <div class="page-title-group">
        <h2>Study Goals</h2>
        <p>Set weekly and monthly academic goals and track your completion progress.</p>
      </div>
      <button type="button" class="btn btn-primary" id="addGoalBtn">+ New Study Goal</button>
    </section>

    <h3 style="font-size: 1.05rem; margin-bottom: 12px;">Active Goals (${active.length})</h3>
    ${
      active.length === 0
        ? `<div class="empty-state" style="margin-bottom: 24px;">
            <h4>No active goals yet</h4>
            <p>Create a Weekly or Monthly goal to keep your semester targets clear.</p>
          </div>`
        : `<div class="cards-grid" style="margin-bottom: 28px;">
            ${active
              .map(
                (g) => `
              <article class="card">
                <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px;">
                  <span class="badge ${g.timeframe === "Weekly" ? "badge-blue" : "badge-purple"}">${esc(g.timeframe)} Goal</span>
                  <button type="button" class="icon-btn delete" data-del-goal="${esc(g.id)}">✕</button>
                </div>
                <h3 style="font-size: 1rem; margin-bottom: 10px;">${esc(g.title)}</h3>
                <div style="display: flex; justify-content: space-between; font-size: 0.8rem; font-weight: 600; margin-bottom: 6px;">
                  <span>Progress</span>
                  <span>${g.progress}%</span>
                </div>
                <div class="progress-bar-track" style="margin-bottom: 8px;">
                  <div class="progress-bar-fill purple" style="width: ${g.progress}%;"></div>
                </div>
                <input type="range" min="0" max="100" step="5" value="${g.progress}" data-slide-goal="${esc(g.id)}" style="width: 100%; accent-color: var(--purple-accent); margin-bottom: 10px;" />
                <div style="display: flex; justify-content: space-between; align-items: center;">
                  <span style="font-size: 0.78rem; color: var(--text-secondary);">Target: ${esc(formatDisplayDate(g.targetDate))}</span>
                  <button type="button" class="btn btn-green btn-sm" data-done-goal="${esc(g.id)}">Complete</button>
                </div>
              </article>`
              )
              .join("")}
          </div>`
    }

    <h3 style="font-size: 1.05rem; margin-bottom: 12px;">Completed Goals (${completed.length})</h3>
    ${
      completed.length === 0
        ? `<div class="empty-state" style="padding: 24px;"><p style="margin-bottom: 0;">Completed goals appear here once they reach 100%.</p></div>`
        : `<div class="cards-grid">
            ${completed
              .map(
                (g) => `
              <article class="card" style="border-color: var(--green-mid);">
                <div style="display: flex; justify-content: space-between; margin-bottom: 8px;">
                  <span class="badge badge-green">✓ Completed (${esc(g.timeframe)})</span>
                  <button type="button" class="icon-btn delete" data-del-goal="${esc(g.id)}">✕</button>
                </div>
                <h3 style="font-size: 1rem;">${esc(g.title)}</h3>
              </article>`
              )
              .join("")}
          </div>`
    }
  `;

  document.getElementById("addGoalBtn").onclick = () => {
    openModal(`
      <div class="modal-header">
        <h3>Add Weekly / Monthly Study Goal</h3>
        <button type="button" class="icon-btn" id="mClose">✕</button>
      </div>
      <form id="newGoalForm">
        <div class="form-group">
          <label>Goal Title *</label>
          <input type="text" id="gTitle" class="input-control" placeholder="e.g., Complete DBMS Module 1 & 2" required />
        </div>
        <div class="form-grid">
          <div class="form-group">
            <label>Timeframe</label>
            <select id="gTimeframe" class="select-control">
              <option value="Weekly">Weekly</option>
              <option value="Monthly">Monthly</option>
            </select>
          </div>
          <div class="form-group">
            <label>Target Date *</label>
            <input type="date" id="gDate" class="input-control" value="${esc(getRelativeDateISO(7))}" required />
          </div>
        </div>
        <div class="modal-actions">
          <button type="button" class="btn btn-secondary" id="mCancel">Cancel</button>
          <button type="submit" class="btn btn-primary">Save Goal</button>
        </div>
      </form>
    `);
    document.getElementById("mClose").onclick = closeModal;
    document.getElementById("mCancel").onclick = closeModal;
    document.getElementById("newGoalForm").onsubmit = async (e) => {
      e.preventDefault();
      const title = document.getElementById("gTitle").value.trim();
      const timeframe = document.getElementById("gTimeframe").value;
      const targetDate = document.getElementById("gDate").value;
      if (!title || !targetDate) return;
      await mutateState((s) => {
        s.goals.unshift({ id: uid("goal"), title, timeframe, targetDate, progress: 0, completed: false });
      });
      closeModal();
      showToast("Study goal added!");
    };
  };

  root.querySelectorAll("[data-slide-goal]").forEach((slider) => {
    slider.addEventListener("change", async () => {
      const gid = slider.dataset.slideGoal;
      const val = Number(slider.value);
      await mutateState((s) => {
        const g = s.goals.find((x) => x.id === gid);
        if (g) {
          g.progress = val;
          g.completed = val === 100;
        }
      });
      showToast(`Goal progress updated to ${val}%`);
    });
  });

  root.querySelectorAll("[data-done-goal]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const gid = btn.dataset.doneGoal;
      await mutateState((s) => {
        const g = s.goals.find((x) => x.id === gid);
        if (g) {
          g.progress = 100;
          g.completed = true;
        }
      });
      showToast("Goal marked completed!");
    });
  });

  root.querySelectorAll("[data-del-goal]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const gid = btn.dataset.delGoal;
      await mutateState((s) => {
        s.goals = s.goals.filter((x) => x.id !== gid);
      });
      showToast("Goal deleted.", "warning");
    });
  });
}

/* ============================================================================
   6. PROGRESS PAGE
   ============================================================================ */
function renderProgressView(root, ctx) {
  const { state, esc, updateRing } = ctx;
  const stats = computeOverallAnalytics(state);
  const subjects = state.subjects || [];
  const maxWeekly = Math.max(1, ...stats.weeklyActivity.map((d) => d.count));

  root.innerHTML = `
    <section class="page-header">
      <div class="page-title-group">
        <h2>Academic Progress</h2>
        <p>Live tracking across all subjects, modules, and learning topics.</p>
      </div>
    </section>

    <section class="stats-grid">
      <div class="stat-card">
        <div class="stat-icon purple"><strong>%</strong></div>
        <div><div class="stat-label">Overall Progress</div><div class="stat-value">${stats.overallPercent}%</div></div>
      </div>
      <div class="stat-card">
        <div class="stat-icon green"><strong>✓</strong></div>
        <div><div class="stat-label">Completed Topics</div><div class="stat-value">${stats.completedTopics}</div></div>
      </div>
      <div class="stat-card">
        <div class="stat-icon blue"><strong>…</strong></div>
        <div><div class="stat-label">Topics Remaining</div><div class="stat-value">${stats.remainingTopics}</div></div>
      </div>
      <div class="stat-card">
        <div class="stat-icon purple"><strong>▶</strong></div>
        <div><div class="stat-label">In Progress</div><div class="stat-value">${stats.inProgressTopics}</div></div>
      </div>
    </section>

    <section class="grid-2">
      <div class="card">
        <div class="card-header">
          <h3 class="card-title">Weekly Study Activity</h3>
          <span style="font-size: 0.8rem; color: var(--text-secondary);">Completed topics &amp; tasks</span>
        </div>
        <div class="chart-bars">
          ${stats.weeklyActivity
            .map((d) => {
              const h = d.count === 0 ? 6 : Math.max(18, Math.round((d.count / maxWeekly) * 100));
              return `
                <div class="chart-col ${d.isToday ? "today" : ""}">
                  <span style="font-size: 0.74rem; font-weight: 700; color: var(--text-secondary);">${d.count}</span>
                  <div class="chart-bar-bg">
                    <div class="chart-bar-fill" style="height: ${h}%;"></div>
                  </div>
                  <span class="chart-day">${esc(d.dayLabel)}</span>
                </div>`;
            })
            .join("")}
        </div>
      </div>

      <div class="card" style="display: flex; align-items: center; justify-content: space-around; gap: 16px;">
        <div class="progress-ring-wrap">
          <svg class="progress-ring-svg" viewBox="0 0 140 140">
            <circle class="progress-ring-bg" cx="70" cy="70" r="58"></circle>
            <circle class="progress-ring-fill blue" id="progRingCircle" cx="70" cy="70" r="58"></circle>
          </svg>
          <div class="progress-ring-center">
            <span class="progress-ring-percent" id="progRingPercent">0%</span>
            <span class="progress-ring-caption">Topics</span>
          </div>
        </div>
        <div>
          <h3 style="font-size: 1.05rem; margin-bottom: 8px;">Topic-wise Breakdown</h3>
          <p style="font-size: 0.85rem; color: var(--text-secondary);">Completed: <strong>${stats.completedTopics}</strong></p>
          <p style="font-size: 0.85rem; color: var(--text-secondary);">In Progress: <strong>${stats.inProgressTopics}</strong></p>
          <p style="font-size: 0.85rem; color: var(--text-secondary);">Not Started: <strong>${stats.totalTopics - stats.completedTopics - stats.inProgressTopics}</strong></p>
        </div>
      </div>
    </section>

    <section class="grid-equal-2">
      <div class="card">
        <div class="card-header"><h3 class="card-title">Subject-Wise Completion</h3></div>
        ${
          subjects.length === 0
            ? `<p style="color: var(--text-secondary); font-size: 0.86rem;">No subjects yet.</p>`
            : `<div class="compact-list">
                ${subjects
                  .map((subj) => {
                    const st = getSubjectStats(subj);
                    return `
                      <div>
                        <div style="display: flex; justify-content: space-between; font-size: 0.84rem; font-weight: 600; margin-bottom: 5px;">
                          <span>${esc(subj.name)}</span>
                          <span>${st.completedTopics}/${st.totalTopics} (${st.percent}%)</span>
                        </div>
                        <div class="progress-bar-track"><div class="progress-bar-fill purple" style="width: ${st.percent}%;"></div></div>
                      </div>`;
                  })
                  .join("")}
              </div>`
        }
      </div>

      <div class="card">
        <div class="card-header"><h3 class="card-title">Module-Wise Completion</h3></div>
        ${
          subjects.length === 0
            ? `<p style="color: var(--text-secondary); font-size: 0.86rem;">No modules yet.</p>`
            : `<div class="compact-list">
                ${subjects
                  .flatMap((subj) =>
                    (subj.modules || []).map((mod) => {
                      const ms = getModuleStats(mod);
                      return `
                        <div>
                          <div style="display: flex; justify-content: space-between; font-size: 0.82rem; font-weight: 600; margin-bottom: 5px;">
                            <span>${esc(subj.name)} — ${esc(mod.name)}</span>
                            <span>${ms.percent}%</span>
                          </div>
                          <div class="progress-bar-track"><div class="progress-bar-fill" style="width: ${ms.percent}%;"></div></div>
                        </div>`;
                    })
                  )
                  .join("")}
              </div>`
        }
      </div>
    </section>
  `;

  updateRing(document.getElementById("progRingCircle"), document.getElementById("progRingPercent"), stats.overallPercent);
}

/* ============================================================================
   7. NOTES, PRACTICE QUESTIONS, RESOURCES & REVISION REMINDERS
   ============================================================================ */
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
        <h2>Notes, Practice Questions &amp; Reminders</h2>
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
              ? `<p style="font-size: 0.86rem; color: var(--text-secondary);">Open any module topic and click "Notes / Remind" to attach personal study notes.</p>`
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
            ? `<div class="empty-state" style="padding: 24px;"><h4>No practice questions yet</h4><p style="margin-bottom: 0;">Upload a Question Bank PDF in Study Materials to extract and organize exam questions here.</p></div>`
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
            ? `<div class="empty-state" style="padding: 24px;"><h4>No revision reminders set</h4><p style="margin-bottom: 0;">Click "Notes / Remind" on any topic inside a module to schedule a revision date.</p></div>`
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

/* ============================================================================
   8. SETTINGS (PROFILE, FIREBASE CONFIG, BACKEND AI STATUS, SAMPLE DATA)
   ============================================================================ */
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
        <h2>Settings &amp; Profile</h2>
        <p>Manage your academic details, sample data, and optional Firebase / AI backend connections.</p>
      </div>
    </section>

    <section class="grid-equal-2">
      <!-- Academic Profile -->
      <div class="card">
        <div class="card-header"><h3 class="card-title">Student Academic Profile</h3></div>
        <form id="profileForm">
          <div class="form-group">
            <label>Name</label>
            <input type="text" id="profName" class="input-control" value="${esc(profile.name)}" required />
          </div>
          <div class="form-group">
            <label>Education Type</label>
            <select id="profEdu" class="select-control">
              <option value="B.Tech" ${profile.educationType === "B.Tech" ? "selected" : ""}>B.Tech</option>
              <option value="Degree" ${profile.educationType === "Degree" ? "selected" : ""}>Degree</option>
              <option value="Diploma" ${profile.educationType === "Diploma" ? "selected" : ""}>Diploma</option>
              <option value="Other" ${profile.educationType === "Other" ? "selected" : ""}>Other</option>
            </select>
          </div>
          <div id="profBtech" style="display: ${profile.educationType === "B.Tech" ? "block" : "none"};">
            <div class="form-grid">
              <div class="form-group">
                <label>Branch</label>
                <input type="text" id="profBranch" class="input-control" value="${esc(profile.branch || "CSE")}" />
              </div>
              <div class="form-group">
                <label>Year</label>
                <input type="text" id="profYear" class="input-control" value="${esc(profile.year || "2nd Year")}" />
              </div>
            </div>
            <div class="form-group">
              <label>Semester</label>
              <input type="text" id="profSem" class="input-control" value="${esc(profile.semester || "Semester 4")}" />
            </div>
          </div>
          <button type="submit" class="btn btn-primary">Save Profile</button>
        </form>
      </div>

      <!-- System & Data Management -->
      <div class="card">
        <div class="card-header"><h3 class="card-title">Backend AI &amp; Workspace Data</h3></div>
        <div class="compact-list" style="margin-bottom: 16px;">
          <div class="compact-item">
            <span>Backend AI Server (/api/health)</span>
            <span class="badge ${health.aiConfigured ? "badge-green" : "badge-blue"}">
              ${health.ok ? (health.aiConfigured ? `AI Active (${health.provider})` : "Local Parser Active") : "Static Only"}
            </span>
          </div>
          <div class="compact-item">
            <span>Storage Mode</span>
            <span class="badge ${isFirebaseMode() ? "badge-green" : "badge-purple"}">
              ${isFirebaseMode() ? "Firebase Cloud" : "Local Workspace"}
            </span>
          </div>
        </div>

        <p style="font-size: 0.82rem; color: var(--text-secondary); margin-bottom: 12px;">
          To enable Gemini or OpenAI PDF extraction, add <code>GEMINI_API_KEY</code> or <code>OPENAI_API_KEY</code> to <code>.env</code> and restart <code>python server.py</code>.
        </p>

        <div style="display: flex; gap: 8px; flex-wrap: wrap;">
          <button type="button" class="btn btn-soft-blue btn-sm" id="loadSampleBtn">Load Sample Demo Data</button>
          <button type="button" class="btn btn-danger btn-sm" id="clearAllBtn">Clear All Workspace Data</button>
        </div>
      </div>
    </section>

    <!-- Optional Firebase Config -->
    <section class="card">
      <div class="card-header">
        <h3 class="card-title">Firebase Configuration (Optional Cloud Sync)</h3>
      </div>
      <p style="font-size: 0.83rem; color: var(--text-secondary); margin-bottom: 14px;">
        Enter your Firebase Web App public config to enable Firebase Authentication, Firestore, and Storage (leave empty for Local Workspace Mode).
      </p>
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

  document.getElementById("profEdu").onchange = (e) => {
    document.getElementById("profBtech").style.display = e.target.value === "B.Tech" ? "block" : "none";
  };

  document.getElementById("profileForm").onsubmit = async (e) => {
    e.preventDefault();
    const educationType = document.getElementById("profEdu").value;
    const updated = await updateStudentProfile(profile.uid, {
      name: document.getElementById("profName").value.trim() || profile.name,
      educationType,
      branch: educationType === "B.Tech" ? document.getElementById("profBranch").value.trim() : "",
      year: educationType === "B.Tech" ? document.getElementById("profYear").value.trim() : "",
      semester: educationType === "B.Tech" ? document.getElementById("profSem").value.trim() : ""
    });
    if (updated) {
      ctx.setProfile(updated);
      showToast("Student profile saved!");
    }
  };

  document.getElementById("loadSampleBtn").onclick = async () => {
    const sample = buildSampleAcademicState(getTodayISO(), getRelativeDateISO);
    await mutateState((s) => {
      Object.assign(s, sample);
    });
    showToast("Sample B.Tech CSE data loaded!");
  };

  document.getElementById("clearAllBtn").onclick = () => {
    ctx.confirmAction("Clear All Data?", "This will clear your subjects, modules, topics, tasks, and goals.", async () => {
      await mutateState((s) => {
        s.isSampleData = false;
        s.subjects = [];
        s.questions = [];
        s.tasks = [];
        s.goals = [];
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
    setTimeout(() => window.location.href = "login.html", 800);
  };

  document.getElementById("resetFbBtn").onclick = () => {
    localStorage.removeItem("studyspace_firebase_config");
    showToast("Switched to Local Workspace Mode.", "info");
    setTimeout(() => window.location.href = "login.html", 800);
  };
}

  return {
    renderTodayTasksView,
    renderGoalsView,
    renderProgressView,
    renderNotesView,
    renderSettingsView
  };
})();
