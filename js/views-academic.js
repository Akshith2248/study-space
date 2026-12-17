/**
 * StudySpace – Unified Academic Views
 * 1. Simple Home Dashboard
 * 2. Goals & Tasks (Goal = Subject -> Tasks = Modules -> Topics inside each Task)
 * 3. Create Goal Modal with built-in PDF Upload to auto-create Goals, Module Tasks & Topics
 * 4. Study Materials Library
 */

window.StudySpace = window.StudySpace || {};

window.StudySpace.ViewsAcademic = (() => {
  const {
    computeOverallAnalytics,
    formatDisplayDate,
    getModuleStats,
    getSubjectStats,
    getTodayISO,
    openMaterialFile,
    removeMaterialFile,
    storeMaterialFile,
    uid
  } = window.StudySpace.Data;
  const { extractPdfContent } = window.StudySpace.PdfService;
  const {
    buildChatGptLearningPrompt,
    buildChatGptUrl,
    extractSyllabusViaBackend,
    generateRevisionNotesViaBackend
  } = window.StudySpace.AiService;
  const { downloadRevisionPdf } = window.StudySpace.PdfGenerator;

const QUOTES = [
  { text: "Success is the sum of small efforts, repeated day in and day out.", author: "Robert Collier" },
  { text: "The secret of getting ahead is getting started.", author: "Mark Twain" },
  { text: "Small daily improvements over time lead to stunning exam results.", author: "Robin Sharma" },
  { text: "Focus on understanding one concept deeply before moving to the next.", author: "StudySpace" }
];

let quoteIdx = 0;
let pendingExtraction = null;

function impBadgeClass(imp) {
  if (imp === "High") return "badge-high";
  if (imp === "Medium") return "badge-medium";
  return "badge-low";
}

function statusBadgeClass(status) {
  if (status === "Completed") return "badge-green";
  if (status === "In Progress") return "badge-blue";
  return "badge-neutral";
}

function buildAcademicTag(profile) {
  if (profile.educationType === "B.Tech") {
    return [profile.educationType, profile.branch, profile.year, profile.semester].filter(Boolean).join(" • ");
  }
  return profile.educationType || "College Student";
}

/* ============================================================================
   1. SIMPLE HOME DASHBOARD
   ============================================================================ */
function renderDashboardView(root, ctx) {
  const { profile, state, esc, navigate, startTopicLearning, updateRing, openCreateGoalModal } = ctx;
  const stats = computeOverallAnalytics(state);
  const quote = QUOTES[quoteIdx % QUOTES.length];

  root.innerHTML = `
    <section class="page-header">
      <div class="page-title-group">
        <h2>Welcome back, ${esc(profile.name)}!</h2>
        <p>${esc(buildAcademicTag(profile))} • ${esc(formatDisplayDate(getTodayISO()))}</p>
      </div>
      <div style="display: flex; gap: 10px; flex-wrap: wrap;">
        <button type="button" class="btn btn-primary" id="dashCreateGoalBtn">+ Create Goal / Upload PDF</button>
        <button type="button" class="btn btn-soft-blue" id="dashGoalsBtn">Open Goals &amp; Tasks</button>
      </div>
    </section>

    <section class="stats-grid" style="grid-template-columns: repeat(3, minmax(0, 1fr));">
      <div class="stat-card">
        <div class="stat-icon purple"><strong>G</strong></div>
        <div>
          <div class="stat-label">Goals (Subjects)</div>
          <div class="stat-value">${stats.totalSubjects}</div>
        </div>
      </div>
      <div class="stat-card">
        <div class="stat-icon blue"><strong>T</strong></div>
        <div>
          <div class="stat-label">Tasks (Modules)</div>
          <div class="stat-value">${stats.totalModules}</div>
        </div>
      </div>
      <div class="stat-card">
        <div class="stat-icon green"><strong>✓</strong></div>
        <div>
          <div class="stat-label">Topics Completed</div>
          <div class="stat-value">${stats.completedTopics} / ${stats.totalTopics}</div>
        </div>
      </div>
    </section>

    <section class="grid-2">
      <!-- Overall Progress Ring -->
      <div class="card" style="display: flex; align-items: center; justify-content: space-between; gap: 18px;">
        <div>
          <span class="badge badge-purple" style="margin-bottom: 10px;">Overall Study Progress</span>
          <h3 style="font-size: 1.12rem; margin-bottom: 6px;">${stats.overallPercent}% Complete</h3>
          <p style="color: var(--text-secondary); font-size: 0.86rem; margin-bottom: 14px;">
            ${
              stats.totalSubjects === 0
                ? "Create a Goal or upload your Syllabus PDF to start tracking."
                : `${stats.remainingTopics} topics left across ${stats.totalSubjects} goals.`
            }
          </p>
          <button type="button" class="btn btn-soft-purple btn-sm" id="dashProgressBtn">View Progress →</button>
        </div>
        <div class="progress-ring-wrap">
          <svg class="progress-ring-svg" viewBox="0 0 140 140">
            <circle class="progress-ring-bg" cx="70" cy="70" r="58"></circle>
            <circle class="progress-ring-fill" id="dashRingCircle" cx="70" cy="70" r="58"></circle>
          </svg>
          <div class="progress-ring-center">
            <span class="progress-ring-percent" id="dashRingPercent">0%</span>
            <span class="progress-ring-caption">Done</span>
          </div>
        </div>
      </div>

      <!-- Continue Learning (Clean 3 items max) -->
      <div class="card">
        <div class="card-header">
          <h3 class="card-title">Continue Learning</h3>
          <button type="button" class="btn btn-secondary btn-sm" id="dashAllSubjectsBtn">Goals &amp; Tasks →</button>
        </div>
        ${
          stats.continueLearning.length === 0
            ? `<p style="color: var(--text-secondary); font-size: 0.86rem;">No pending topics right now. Click <strong>+ Create Goal / Upload PDF</strong> to begin.</p>`
            : `<div class="compact-list">
                ${stats.continueLearning
                  .slice(0, 3)
                  .map(
                    (entry) => `
                  <div class="compact-item">
                    <div style="min-width: 0;">
                      <div style="font-weight: 700; font-size: 0.88rem; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;">${esc(entry.topic.name)}</div>
                      <div style="font-size: 0.75rem; color: var(--text-secondary);">${esc(entry.subjectName)} • ${esc(entry.moduleName)}</div>
                    </div>
                    <button type="button" class="btn btn-primary btn-sm" data-learn-topic="${esc(entry.subjectId)}|${esc(entry.moduleId)}|${esc(entry.topic.id)}">Start Learning</button>
                  </div>`
                  )
                  .join("")}
              </div>`
        }
      </div>
    </section>

    <!-- Compact Motivational Quote Bar -->
    <section class="card" style="padding: 16px 20px; display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 12px; border-left: 4px solid var(--purple-mid);">
      <div>
        <span style="font-size: 0.9rem; font-weight: 500;">"${esc(quote.text)}"</span>
        <span style="font-size: 0.82rem; color: var(--text-secondary); margin-left: 8px;">— ${esc(quote.author)}</span>
      </div>
      <button type="button" class="btn btn-secondary btn-sm" id="refreshQuoteBtn">New Quote</button>
    </section>
  `;

  updateRing(document.getElementById("dashRingCircle"), document.getElementById("dashRingPercent"), stats.overallPercent);

  document.getElementById("dashCreateGoalBtn")?.addEventListener("click", () => openCreateGoalModal());
  document.getElementById("dashGoalsBtn")?.addEventListener("click", () => navigate("subjects"));
  document.getElementById("dashAllSubjectsBtn")?.addEventListener("click", () => navigate("subjects"));
  document.getElementById("dashProgressBtn")?.addEventListener("click", () => navigate("progress"));
  document.getElementById("refreshQuoteBtn")?.addEventListener("click", () => {
    quoteIdx = (quoteIdx + 1) % QUOTES.length;
    ctx.rerender();
  });

  root.querySelectorAll("[data-learn-topic]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const [sid, mid, tid] = btn.dataset.learnTopic.split("|");
      startTopicLearning(sid, mid, tid);
    });
  });
}

/* ============================================================================
   CREATE GOAL MODAL (OPTION 1: UPLOAD PDF AUTO-CREATE | OPTION 2: MANUAL)
   ============================================================================ */
function openCreateGoalModal(ctx) {
  const { profile, state, esc, openModal, closeModal, mutateState, showToast, navigate } = ctx;
  const subjects = state.subjects || [];
  let modalExtraction = null;
  let manualModules = [];

  openModal(`
    <div class="modal-header">
      <h3>Create Goal (Subject)</h3>
      <button type="button" class="icon-btn" id="cgClose">✕</button>
    </div>

    <div class="auth-tabs" style="margin-bottom: 16px;">
      <button type="button" class="auth-tab active" id="cgTabPdf">Upload PDF (Auto-Create)</button>
      <button type="button" class="auth-tab" id="cgTabManual">Create Manually</button>
    </div>

    <!-- Tab 1: Upload PDF & Auto-Create Goal -> Module Tasks -> Topics -->
    <div id="cgPdfPane">
      <p style="font-size: 0.84rem; color: var(--text-secondary); margin-bottom: 12px;">
        Upload your Syllabus or Question Bank PDF and StudySpace will automatically create the <strong>Goal (Subject)</strong>, <strong>Module Tasks</strong>, and <strong>Topics</strong> inside it.
      </p>

      <div class="form-grid">
        <div class="form-group">
          <label>PDF Type</label>
          <select id="cgPdfType" class="select-control">
            <option value="syllabus">Syllabus PDF (Auto-create Goal &amp; Modules)</option>
            <option value="question_bank">Question Bank PDF</option>
          </select>
        </div>
        <div class="form-group">
          <label>Save To</label>
          <select id="cgPdfTarget" class="select-control">
            <option value="__new__">Auto-Create New Goal (Subject)</option>
            ${subjects.map((s) => `<option value="${esc(s.id)}">Add to Goal: ${esc(s.name)}</option>`).join("")}
          </select>
        </div>
      </div>

      <div class="upload-box" style="padding: 16px; margin-bottom: 12px;">
        <input type="file" id="cgPdfFile" accept=".pdf,application/pdf" class="input-control" />
      </div>

      <div id="cgPdfPreviewArea"></div>

      <div class="modal-actions">
        <button type="button" class="btn btn-secondary" id="cgPdfCancel">Cancel</button>
        <button type="button" class="btn btn-primary" id="cgPdfAnalyzeBtn">Analyze PDF &amp; Create Goal</button>
      </div>
    </div>

    <!-- Tab 2: Manual Goal + Module Tasks -->
    <form id="cgManualPane" style="display: none;">
      <div class="form-grid">
        <div class="form-group">
          <label>Goal / Subject Name *</label>
          <input type="text" id="cgManTitle" class="input-control" placeholder="e.g., Computer Networks" required />
        </div>
        <div class="form-group">
          <label>Course Code / Target (Optional)</label>
          <input type="text" id="cgManCode" class="input-control" placeholder="e.g., CS502" />
        </div>
      </div>

      <div class="form-group">
        <label>Add Module Tasks inside this Goal (Optional)</label>
        <div style="display: flex; gap: 8px;">
          <input type="text" id="cgManModInput" class="input-control" placeholder="e.g., Module 1: OSI Model & TCP/IP" />
          <button type="button" class="btn btn-soft-blue btn-sm" id="cgManAddModBtn">+ Add Task</button>
        </div>
        <div id="cgManModList" style="margin-top: 8px; display: flex; flex-direction: column; gap: 6px;"></div>
      </div>

      <div class="modal-actions">
        <button type="button" class="btn btn-secondary" id="cgManCancel">Cancel</button>
        <button type="submit" class="btn btn-primary">Save Goal</button>
      </div>
    </form>
  `);

  const tabPdf = document.getElementById("cgTabPdf");
  const tabManual = document.getElementById("cgTabManual");
  const pdfPane = document.getElementById("cgPdfPane");
  const manPane = document.getElementById("cgManualPane");

  document.getElementById("cgClose").onclick = closeModal;
  document.getElementById("cgPdfCancel").onclick = closeModal;
  document.getElementById("cgManCancel").onclick = closeModal;

  tabPdf.onclick = () => {
    tabPdf.classList.add("active");
    tabManual.classList.remove("active");
    pdfPane.style.display = "block";
    manPane.style.display = "none";
  };

  tabManual.onclick = () => {
    tabManual.classList.add("active");
    tabPdf.classList.remove("active");
    manPane.style.display = "block";
    pdfPane.style.display = "none";
  };

  // Manual Module List Helpers
  function renderManualMods() {
    const el = document.getElementById("cgManModList");
    if (!manualModules.length) {
      el.innerHTML = `<span style="font-size: 0.78rem; color: var(--text-muted);">No module tasks added yet (you can add them inside the goal anytime).</span>`;
      return;
    }
    el.innerHTML = manualModules
      .map(
        (m, i) => `
        <div class="compact-item" style="padding: 7px 10px;">
          <span style="font-size: 0.84rem; font-weight: 600;">${esc(m)}</span>
          <button type="button" class="icon-btn delete" style="width: 26px; height: 26px;" data-rm-man-mod="${i}">✕</button>
        </div>`
      )
      .join("");
    el.querySelectorAll("[data-rm-man-mod]").forEach((b) => {
      b.onclick = () => {
        manualModules.splice(Number(b.dataset.rmManMod), 1);
        renderManualMods();
      };
    });
  }
  renderManualMods();

  document.getElementById("cgManAddModBtn").onclick = () => {
    const inp = document.getElementById("cgManModInput");
    const val = inp.value.trim();
    if (!val) return;
    manualModules.push(val);
    inp.value = "";
    renderManualMods();
  };

  manPane.onsubmit = async (e) => {
    e.preventDefault();
    const title = document.getElementById("cgManTitle").value.trim();
    const code = document.getElementById("cgManCode").value.trim();
    const extraMod = document.getElementById("cgManModInput").value.trim();
    if (extraMod) manualModules.push(extraMod);
    if (!title) return;

    const newId = uid("subj");
    await mutateState((s) => {
      s.isSampleData = false;
      s.subjects.unshift({
        id: newId,
        name: title,
        code: code || "Goal",
        createdAt: getTodayISO(),
        modules: manualModules.map((mName) => ({
          id: uid("mod"),
          name: mName,
          rawExcerpt: "",
          topics: []
        }))
      });
    });
    closeModal();
    showToast("Goal created!");
    navigate(`subjects/${newId}`);
  };

  // PDF Analyze -> Auto-Create Goal
  const analyzeBtn = document.getElementById("cgPdfAnalyzeBtn");
  analyzeBtn.onclick = async () => {
    // Step 2: Confirm & Save extracted goal if already analyzed
    if (modalExtraction) {
      const finalName = document.getElementById("cgExtSubjName")?.value.trim() || modalExtraction.subject;
      const targetId = document.getElementById("cgPdfTarget").value;
      const replaceSample = document.getElementById("cgReplaceSample")?.checked;

      const preparedModules = (modalExtraction.modules || [])
        .filter((m) => m.name && m.name.trim())
        .map((m) => ({
          id: uid("mod"),
          name: m.name.trim(),
          rawExcerpt: m.rawExcerpt || "",
          topics: (m.topics || [])
            .filter((t) => t.name && t.name.trim())
            .slice(0, 20)
            .map((t) => ({
              id: uid("top"),
              name: t.name.trim(),
              subtopics: t.subtopics || [],
              importance: t.importance || "Medium",
              status: "Not Started",
              completedAt: null,
              syllabusContext: t.syllabusContext || "",
              notes: "",
              reminderDate: ""
            }))
        }));

      let savedGoalId = targetId;
      await mutateState((s) => {
        if (replaceSample && s.isSampleData) {
          s.subjects = s.subjects.filter((x) => !x.isSample);
          s.questions = s.questions.filter((q) => !q.id.startsWith("q_sample_"));
          s.isSampleData = false;
        }
        let existing = targetId !== "__new__" ? s.subjects.find((x) => x.id === targetId) : null;
        if (existing) {
          preparedModules.forEach((pm) => {
            const match = existing.modules.find((em) => em.name.toLowerCase() === pm.name.toLowerCase());
            if (match) {
              pm.topics.forEach((pt) => {
                if (!match.topics.some((et) => et.name.toLowerCase() === pt.name.toLowerCase())) {
                  match.topics.push(pt);
                }
              });
            } else {
              existing.modules.push(pm);
            }
          });
          savedGoalId = existing.id;
        } else {
          savedGoalId = uid("subj");
          s.subjects.unshift({
            id: savedGoalId,
            name: finalName,
            code: modalExtraction.courseCode || "PDF Goal",
            createdAt: getTodayISO(),
            modules: preparedModules
          });
        }

        const goalObj = s.subjects.find((x) => x.id === savedGoalId);
        (modalExtraction.questions || []).forEach((q) => {
          const matchedMod = goalObj?.modules.find(
            (m) => m.name.toLowerCase().includes((q.moduleName || "").toLowerCase().slice(0, 10))
          );
          s.questions.push({
            id: uid("q"),
            subjectId: savedGoalId,
            moduleId: matchedMod?.id || goalObj?.modules[0]?.id || "",
            topicName: q.topicName || "General",
            question: q.question,
            marks: q.marks || "5M"
          });
        });
      });

      closeModal();
      showToast("Goal, Module Tasks & Topics created automatically!");
      navigate(`subjects/${savedGoalId}`);
      return;
    }

    // Step 1: Parse PDF & call backend AI extraction
    const file = document.getElementById("cgPdfFile").files[0];
    if (!file) {
      showToast("Please select a PDF file first.", "warning");
      return;
    }

    const docType = document.getElementById("cgPdfType").value;
    analyzeBtn.disabled = true;
    analyzeBtn.textContent = "Analyzing PDF...";

    try {
      const parsed = await extractPdfContent(file);
      const extracted = await extractSyllabusViaBackend({
        text: parsed.text,
        filename: file.name,
        docType,
        pageImages: parsed.pageImages
      });

      const matMeta = await storeMaterialFile(
        profile.uid,
        {
          id: uid("mat"),
          filename: file.name,
          docType,
          docTypeLabel: docType === "question_bank" ? "Question Bank PDF" : "Syllabus PDF",
          subjectName: extracted.subject,
          uploadedAt: getTodayISO()
        },
        file
      );

      await mutateState((s) => {
        s.materials.unshift(matMeta);
      });

      modalExtraction = extracted;
      const modCount = (extracted.modules || []).length;
      const topCount = (extracted.modules || []).reduce((acc, m) => acc + (m.topics || []).length, 0);

      document.getElementById("cgPdfPreviewArea").innerHTML = `
        <div style="padding: 12px; border-radius: 12px; background: var(--purple-bg); border: 1px solid var(--purple-mid);">
          <div style="font-size: 0.82rem; font-weight: 700; color: var(--purple-accent); margin-bottom: 8px;">
            Ready to Create Goal: ${modCount} Module Tasks • ${topCount} Topics • ${(extracted.questions || []).length} Questions
          </div>
          <div class="form-group" style="margin-bottom: 8px;">
            <label>Goal (Subject) Name</label>
            <input type="text" id="cgExtSubjName" class="input-control" value="${esc(extracted.subject || "")}" />
          </div>
          <div style="max-height: 130px; overflow-y: auto; font-size: 0.8rem; color: var(--text-primary);">
            ${(extracted.modules || [])
              .map((m) => `<div style="margin-bottom: 4px;"><strong>${esc(m.name)}</strong> (${(m.topics || []).length} topics)</div>`)
              .join("")}
          </div>
          <label style="display: flex; align-items: center; gap: 6px; font-size: 0.78rem; color: var(--text-secondary); margin-top: 8px;">
            <input type="checkbox" id="cgReplaceSample" checked />
            <span>Replace initial sample demo subjects</span>
          </label>
        </div>
      `;

      analyzeBtn.disabled = false;
      analyzeBtn.textContent = "Confirm & Save Goal";
    } catch (err) {
      showToast(err.message || "Could not parse PDF.", "warning");
      analyzeBtn.disabled = false;
      analyzeBtn.textContent = "Analyze PDF & Create Goal";
    }
  };
}

/* ============================================================================
   2. GOALS & TASKS UNIFIED FLOW
      Level 1: Goals (Subjects)
      Level 2: Tasks inside a Goal (Modules)
      Level 3: Topics inside a Task (Module Topics)
   ============================================================================ */
function renderSubjectsView(root, ctx) {
  const { state, esc, navigate, mutateState, showToast, openCreateGoalModal } = ctx;
  const subjects = state.subjects || [];

  root.innerHTML = `
    <section class="page-header">
      <div class="page-title-group">
        <h2>Goals &amp; Tasks</h2>
        <p>Each <strong>Goal</strong> is a Subject. Inside each Goal are its <strong>Module Tasks</strong>, and inside each Module Task are its <strong>Topics</strong>.</p>
      </div>
      <button type="button" class="btn btn-primary" id="addGoalMainBtn">+ Create Goal / Upload PDF</button>
    </section>

    ${
      subjects.length === 0
        ? `<div class="empty-state">
            <h4>No Goals (Subjects) created yet</h4>
            <p>Upload a Syllabus PDF to automatically create your Goal, Module Tasks, and Topics—or create one manually.</p>
            <button type="button" class="btn btn-primary btn-sm" id="emptyCreateGoalBtn">+ Create Goal / Upload PDF</button>
          </div>`
        : `<div class="cards-grid">
            ${subjects
              .map((subj) => {
                const st = getSubjectStats(subj);
                return `
                  <article class="card card-hover" style="display: flex; flex-direction: column; justify-content: space-between; gap: 14px;">
                    <div>
                      <div style="display: flex; justify-content: space-between; align-items: flex-start; gap: 10px; margin-bottom: 10px;">
                        <span class="badge badge-purple">Goal • ${esc(subj.code || "Subject")}</span>
                        <button type="button" class="icon-btn delete" data-del-subj="${esc(subj.id)}" title="Delete Goal">
                          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"></path></svg>
                        </button>
                      </div>
                      <h3 style="font-size: 1.08rem; font-weight: 700; margin-bottom: 6px;">${esc(subj.name)}</h3>
                      <p style="font-size: 0.84rem; color: var(--text-secondary);">
                        ${st.totalModules} Module Tasks • ${st.completedTopics}/${st.totalTopics} Topics Done
                      </p>
                    </div>

                    <div>
                      <div style="display: flex; justify-content: space-between; font-size: 0.8rem; font-weight: 600; margin-bottom: 6px;">
                        <span>Goal Progress</span>
                        <span>${st.percent}%</span>
                      </div>
                      <div class="progress-bar-track" style="margin-bottom: 14px;">
                        <div class="progress-bar-fill purple" style="width: ${st.percent}%;"></div>
                      </div>
                      <button type="button" class="btn btn-soft-blue" style="width: 100%;" data-open-subj="${esc(subj.id)}">
                        Open Module Tasks →
                      </button>
                    </div>
                  </article>`;
              })
              .join("")}
          </div>`
    }
  `;

  document.getElementById("addGoalMainBtn")?.addEventListener("click", () => openCreateGoalModal());
  document.getElementById("emptyCreateGoalBtn")?.addEventListener("click", () => openCreateGoalModal());

  root.querySelectorAll("[data-open-subj]").forEach((btn) => {
    btn.addEventListener("click", () => navigate(`subjects/${btn.dataset.openSubj}`));
  });

  root.querySelectorAll("[data-del-subj]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const sid = btn.dataset.delSubj;
      const target = subjects.find((x) => x.id === sid);
      if (!target) return;
      ctx.confirmAction("Delete Goal?", `Delete "${target.name}" and all its module tasks and topics?`, async () => {
        await mutateState((s) => {
          s.subjects = s.subjects.filter((x) => x.id !== sid);
          s.questions = s.questions.filter((q) => q.subjectId !== sid);
        });
        showToast("Goal deleted.", "warning");
      });
    });
  });
}

function renderSubjectDetailView(root, ctx, subjectId) {
  const { state, esc, navigate, mutateState, openModal, closeModal, showToast } = ctx;
  const subject = (state.subjects || []).find((s) => s.id === subjectId);

  if (!subject) {
    navigate("subjects");
    return;
  }

  const st = getSubjectStats(subject);
  const modules = subject.modules || [];

  root.innerHTML = `
    <div class="breadcrumb">
      <button type="button" id="bcSubjects">Goals &amp; Tasks</button>
      <span>/</span>
      <span>${esc(subject.name)}</span>
    </div>

    <section class="page-header">
      <div class="page-title-group">
        <h2>${esc(subject.name)}</h2>
        <p>Goal Tasks (Modules): ${st.totalModules} • Topics Completed: ${st.completedTopics}/${st.totalTopics} (${st.percent}%)</p>
      </div>
      <button type="button" class="btn btn-primary" id="addModuleBtn">+ Add Module Task</button>
    </section>

    <div class="card" style="margin-bottom: 20px;">
      <div style="display: flex; justify-content: space-between; font-size: 0.86rem; font-weight: 600; margin-bottom: 8px;">
        <span>Goal Progress</span>
        <span>${st.percent}%</span>
      </div>
      <div class="progress-bar-track">
        <div class="progress-bar-fill purple" style="width: ${st.percent}%;"></div>
      </div>
    </div>

    ${
      modules.length === 0
        ? `<div class="empty-state">
            <h4>No Module Tasks inside this Goal yet</h4>
            <p>Click "+ Add Module Task" to add a module and its topics.</p>
          </div>`
        : `<div class="cards-grid">
            ${modules
              .map((mod) => {
                const ms = getModuleStats(mod);
                return `
                  <article class="card card-hover" style="display: flex; flex-direction: column; justify-content: space-between; gap: 14px;">
                    <div>
                      <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px;">
                        <span class="badge ${ms.percent === 100 && ms.total > 0 ? "badge-green" : "badge-blue"}">
                          ${ms.percent === 100 && ms.total > 0 ? "✓ Task Completed" : "Module Task"}
                        </span>
                        <button type="button" class="icon-btn delete" data-del-mod="${esc(mod.id)}" title="Delete Module Task">
                          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"></path></svg>
                        </button>
                      </div>
                      <h3 style="font-size: 1.02rem; font-weight: 700; margin-bottom: 6px;">${esc(mod.name)}</h3>
                      <p style="font-size: 0.82rem; color: var(--text-secondary);">
                        ${ms.completed} of ${ms.total} topics completed
                      </p>
                    </div>

                    <div>
                      <div style="display: flex; justify-content: space-between; font-size: 0.78rem; font-weight: 600; margin-bottom: 6px;">
                        <span>Module Progress</span>
                        <span>${ms.percent}%</span>
                      </div>
                      <div class="progress-bar-track" style="margin-bottom: 14px;">
                        <div class="progress-bar-fill" style="width: ${ms.percent}%;"></div>
                      </div>
                      <button type="button" class="btn btn-soft-purple" style="width: 100%;" data-open-mod="${esc(mod.id)}">
                        Open Topics (${ms.total}) →
                      </button>
                    </div>
                  </article>`;
              })
              .join("")}
          </div>`
    }
  `;

  document.getElementById("bcSubjects").addEventListener("click", () => navigate("subjects"));

  document.getElementById("addModuleBtn").addEventListener("click", () => {
    openModal(`
      <div class="modal-header">
        <h3>Add Module Task</h3>
        <button type="button" class="icon-btn" id="mClose">✕</button>
      </div>
      <form id="newModForm">
        <div class="form-group">
          <label>Module Task Name *</label>
          <input type="text" id="newModName" class="input-control" placeholder="e.g., Module 3: Transactions & Concurrency" required />
        </div>
        <div class="modal-actions">
          <button type="button" class="btn btn-secondary" id="mCancel">Cancel</button>
          <button type="submit" class="btn btn-primary">Add Module Task</button>
        </div>
      </form>
    `);
    document.getElementById("mClose").onclick = closeModal;
    document.getElementById("mCancel").onclick = closeModal;
    document.getElementById("newModForm").onsubmit = async (e) => {
      e.preventDefault();
      const name = document.getElementById("newModName").value.trim();
      if (!name) return;
      await mutateState((s) => {
        const sub = s.subjects.find((x) => x.id === subjectId);
        if (sub) {
          sub.modules.push({ id: uid("mod"), name, rawExcerpt: "", topics: [] });
        }
      });
      closeModal();
      showToast("Module task added!");
    };
  });

  root.querySelectorAll("[data-open-mod]").forEach((btn) => {
    btn.addEventListener("click", () => navigate(`subjects/${subjectId}/modules/${btn.dataset.openMod}`));
  });

  root.querySelectorAll("[data-del-mod]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const mid = btn.dataset.delMod;
      ctx.confirmAction("Delete Module Task?", "Remove this module task and all its topics?", async () => {
        await mutateState((s) => {
          const sub = s.subjects.find((x) => x.id === subjectId);
          if (sub) sub.modules = sub.modules.filter((m) => m.id !== mid);
        });
        showToast("Module task deleted.", "warning");
      });
    });
  });
}

function renderModuleTopicsView(root, ctx, subjectId, moduleId) {
  const { state, esc, navigate, mutateState, openModal, closeModal, showToast, startTopicLearning, openTopicNotesModal } = ctx;
  const subject = (state.subjects || []).find((s) => s.id === subjectId);
  const mod = subject?.modules?.find((m) => m.id === moduleId);

  if (!subject || !mod) {
    navigate("subjects");
    return;
  }

  const ms = getModuleStats(mod);
  const topics = mod.topics || [];
  const modQuestions = (state.questions || []).filter(
    (q) => q.subjectId === subjectId && (!q.moduleId || q.moduleId === moduleId)
  );

  root.innerHTML = `
    <div class="breadcrumb">
      <button type="button" id="bcSubjects">Goals &amp; Tasks</button>
      <span>/</span>
      <button type="button" id="bcSubject">${esc(subject.name)}</button>
      <span>/</span>
      <span>${esc(mod.name)}</span>
    </div>

    <section class="page-header">
      <div class="page-title-group">
        <h2>${esc(mod.name)}</h2>
        <p>${ms.completed} of ${ms.total} topics completed (${ms.percent}%) • ${modQuestions.length} question bank items linked</p>
      </div>
      <div style="display: flex; gap: 10px; flex-wrap: wrap;">
        <button type="button" class="btn btn-soft-purple" id="genRevisionPdfBtn">Generate Quick Revision PDF</button>
        <button type="button" class="btn btn-primary" id="addTopicBtn">+ Add Topic</button>
      </div>
    </section>

    <div class="card" style="margin-bottom: 20px;">
      <div style="display: flex; justify-content: space-between; font-size: 0.85rem; font-weight: 600; margin-bottom: 8px;">
        <span>Module Task Completion</span>
        <span>${ms.percent}% (${ms.completed}/${ms.total})</span>
      </div>
      <div class="progress-bar-track">
        <div class="progress-bar-fill green" style="width: ${ms.percent}%;"></div>
      </div>
    </div>

    ${
      topics.length === 0
        ? `<div class="empty-state">
            <h4>No topics inside this Module Task yet</h4>
            <p>Click "+ Add Topic" to add learning topics for ${esc(mod.name)}.</p>
          </div>`
        : `<div class="topic-list">
            ${topics
              .map((topic) => {
                const isDone = topic.status === "Completed";
                return `
                  <article class="topic-card ${isDone ? "completed" : ""}">
                    <div class="topic-main">
                      <button
                        type="button"
                        class="check-btn ${isDone ? "checked" : ""}"
                        data-toggle-topic="${esc(topic.id)}"
                        title="Mark as Completed"
                        aria-label="Mark ${esc(topic.name)} as completed"
                      >
                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3"><polyline points="20 6 9 17 4 12"></polyline></svg>
                      </button>

                      <div>
                        <div style="display: flex; align-items: center; gap: 8px; flex-wrap: wrap;">
                          <span class="topic-title">${esc(topic.name)}</span>
                          <span class="badge ${impBadgeClass(topic.importance)}">${esc(topic.importance)}</span>
                          <span class="badge ${statusBadgeClass(topic.status)}">${isDone ? "✓ Completed" : esc(topic.status)}</span>
                          ${topic.reminderDate ? `<span class="badge badge-purple">Revise: ${esc(formatDisplayDate(topic.reminderDate))}</span>` : ""}
                        </div>
                        ${
                          topic.subtopics?.length
                            ? `<div class="topic-subtopics">Subtopics: ${esc(topic.subtopics.join(" • "))}</div>`
                            : ""
                        }
                        ${
                          topic.notes
                            ? `<div class="topic-subtopics" style="color: var(--blue-accent);">Note: ${esc(topic.notes)}</div>`
                            : ""
                        }
                      </div>
                    </div>

                    <div class="topic-controls">
                      <select class="compact-select" data-imp-topic="${esc(topic.id)}" aria-label="Importance level">
                        <option value="High" ${topic.importance === "High" ? "selected" : ""}>High</option>
                        <option value="Medium" ${topic.importance === "Medium" ? "selected" : ""}>Medium</option>
                        <option value="Low" ${topic.importance === "Low" ? "selected" : ""}>Low</option>
                      </select>

                      <select class="compact-select" data-status-topic="${esc(topic.id)}" aria-label="Completion status">
                        <option value="Not Started" ${topic.status === "Not Started" ? "selected" : ""}>Not Started</option>
                        <option value="In Progress" ${topic.status === "In Progress" ? "selected" : ""}>In Progress</option>
                        <option value="Completed" ${topic.status === "Completed" ? "selected" : ""}>Completed</option>
                      </select>

                      <button type="button" class="btn btn-secondary btn-sm" data-note-topic="${esc(topic.id)}">Notes</button>
                      <button type="button" class="btn btn-primary btn-sm" data-start-learn="${esc(topic.id)}">Start Learning</button>
                      <button type="button" class="icon-btn delete" data-del-topic="${esc(topic.id)}" title="Delete topic">
                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"></path></svg>
                      </button>
                    </div>
                  </article>`;
              })
              .join("")}
          </div>`
    }
  `;

  document.getElementById("bcSubjects").addEventListener("click", () => navigate("subjects"));
  document.getElementById("bcSubject").addEventListener("click", () => navigate(`subjects/${subjectId}`));

  root.querySelectorAll("[data-toggle-topic]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const tid = btn.dataset.toggleTopic;
      await mutateState((s) => {
        const t = s.subjects.find((x) => x.id === subjectId)?.modules.find((m) => m.id === moduleId)?.topics.find((y) => y.id === tid);
        if (t) {
          const nextDone = t.status !== "Completed";
          t.status = nextDone ? "Completed" : "Not Started";
          t.completedAt = nextDone ? getTodayISO() : null;
        }
      });
      showToast("Topic completed — module task & goal progress updated!");
    });
  });

  root.querySelectorAll("[data-imp-topic]").forEach((sel) => {
    sel.addEventListener("change", async () => {
      const tid = sel.dataset.impTopic;
      await mutateState((s) => {
        const t = s.subjects.find((x) => x.id === subjectId)?.modules.find((m) => m.id === moduleId)?.topics.find((y) => y.id === tid);
        if (t) t.importance = sel.value;
      });
      showToast(`Importance set to ${sel.value}.`, "info");
    });
  });

  root.querySelectorAll("[data-status-topic]").forEach((sel) => {
    sel.addEventListener("change", async () => {
      const tid = sel.dataset.statusTopic;
      await mutateState((s) => {
        const t = s.subjects.find((x) => x.id === subjectId)?.modules.find((m) => m.id === moduleId)?.topics.find((y) => y.id === tid);
        if (t) {
          t.status = sel.value;
          t.completedAt = sel.value === "Completed" ? getTodayISO() : null;
        }
      });
      showToast(`Status updated to ${sel.value}.`);
    });
  });

  root.querySelectorAll("[data-start-learn]").forEach((btn) => {
    btn.addEventListener("click", () => startTopicLearning(subjectId, moduleId, btn.dataset.startLearn));
  });

  root.querySelectorAll("[data-note-topic]").forEach((btn) => {
    btn.addEventListener("click", () => openTopicNotesModal(subjectId, moduleId, btn.dataset.noteTopic));
  });

  root.querySelectorAll("[data-del-topic]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const tid = btn.dataset.delTopic;
      ctx.confirmAction("Delete Topic?", "Remove this topic from the module task?", async () => {
        await mutateState((s) => {
          const m = s.subjects.find((x) => x.id === subjectId)?.modules.find((y) => y.id === moduleId);
          if (m) m.topics = m.topics.filter((t) => t.id !== tid);
        });
        showToast("Topic deleted.", "warning");
      });
    });
  });

  document.getElementById("addTopicBtn").addEventListener("click", () => {
    openModal(`
      <div class="modal-header">
        <h3>Add Learning Topic</h3>
        <button type="button" class="icon-btn" id="mClose">✕</button>
      </div>
      <form id="newTopicForm">
        <div class="form-group">
          <label>Topic Name *</label>
          <input type="text" id="newTopName" class="input-control" placeholder="e.g., B+ Trees Indexing" required />
        </div>
        <div class="form-group">
          <label>Subtopics (comma-separated, optional)</label>
          <input type="text" id="newTopSubs" class="input-control" placeholder="e.g., Insertion, Deletion, Search complexity" />
        </div>
        <div class="form-grid">
          <div class="form-group">
            <label>Importance</label>
            <select id="newTopImp" class="select-control">
              <option value="High">High</option>
              <option value="Medium" selected>Medium</option>
              <option value="Low">Low</option>
            </select>
          </div>
          <div class="form-group">
            <label>Status</label>
            <select id="newTopStat" class="select-control">
              <option value="Not Started" selected>Not Started</option>
              <option value="In Progress">In Progress</option>
              <option value="Completed">Completed</option>
            </select>
          </div>
        </div>
        <div class="modal-actions">
          <button type="button" class="btn btn-secondary" id="mCancel">Cancel</button>
          <button type="submit" class="btn btn-primary">Save Topic</button>
        </div>
      </form>
    `);
    document.getElementById("mClose").onclick = closeModal;
    document.getElementById("mCancel").onclick = closeModal;
    document.getElementById("newTopicForm").onsubmit = async (e) => {
      e.preventDefault();
      const name = document.getElementById("newTopName").value.trim();
      if (!name) return;
      const subs = document.getElementById("newTopSubs").value.split(",").map((s) => s.trim()).filter(Boolean);
      const imp = document.getElementById("newTopImp").value;
      const status = document.getElementById("newTopStat").value;
      await mutateState((s) => {
        const m = s.subjects.find((x) => x.id === subjectId)?.modules.find((y) => y.id === moduleId);
        if (m) {
          m.topics.push({
            id: uid("top"),
            name,
            subtopics: subs,
            importance: imp,
            status,
            completedAt: status === "Completed" ? getTodayISO() : null,
            syllabusContext: "",
            notes: "",
            reminderDate: ""
          });
        }
      });
      closeModal();
      showToast("Topic added!");
    };
  });

  document.getElementById("genRevisionPdfBtn").addEventListener("click", () => {
    openModal(`
      <div class="modal-header">
        <h3>Generate Revision PDF</h3>
        <button type="button" class="icon-btn" id="mClose">✕</button>
      </div>
      <p style="font-size: 0.88rem; color: var(--text-secondary); margin-bottom: 14px;">
        Choose how detailed your revision notes PDF for <strong>${esc(mod.name)}</strong> should be:
      </p>
      <div class="form-group">
        <label>Revision Mode</label>
        <select id="revModeSelect" class="select-control">
          <option value="quick">Quick Revision — Short notes for last-minute preparation</option>
          <option value="detailed">Detailed Revision — Complete topic-wise notes, formulas &amp; examples</option>
        </select>
      </div>
      <div class="modal-actions">
        <button type="button" class="btn btn-secondary" id="mCancel">Cancel</button>
        <button type="button" class="btn btn-primary" id="runRevPdfBtn">Generate &amp; Download PDF</button>
      </div>
    `);
    document.getElementById("mClose").onclick = closeModal;
    document.getElementById("mCancel").onclick = closeModal;
    document.getElementById("runRevPdfBtn").onclick = async () => {
      const btn = document.getElementById("runRevPdfBtn");
      const mode = document.getElementById("revModeSelect").value;
      btn.disabled = true;
      btn.textContent = "Generating Notes...";
      try {
        const notesData = await generateRevisionNotesViaBackend({
          subjectName: subject.name,
          moduleName: mod.name,
          mode,
          topics: mod.topics,
          questions: modQuestions,
          syllabusExcerpt: mod.rawExcerpt || ""
        });
        downloadRevisionPdf(notesData);
        closeModal();
        showToast("Revision PDF downloaded!");
      } catch (err) {
        showToast(err.message || "Could not generate PDF.", "warning");
        btn.disabled = false;
        btn.textContent = "Generate & Download PDF";
      }
    };
  });
}

/* ============================================================================
   3. MY STUDY MATERIALS (PDF LIBRARY + EXTRA UPLOAD)
   ============================================================================ */
function renderMaterialsView(root, ctx) {
  const { profile, state, esc, mutateState, showToast, navigate, openCreateGoalModal } = ctx;
  const materials = state.materials || [];
  const subjects = state.subjects || [];

  root.innerHTML = `
    <section class="page-header">
      <div class="page-title-group">
        <h2>Study Materials</h2>
        <p>Your uploaded Syllabus PDFs, Question Bank PDFs, and reference study PDFs.</p>
      </div>
      <button type="button" class="btn btn-primary" id="matAutoCreateBtn">+ Upload PDF &amp; Auto-Create Goal</button>
    </section>

    <section class="card" style="margin-bottom: 22px;">
      <div class="card-header">
        <h3 class="card-title">Upload &amp; Extract Another PDF</h3>
        <span class="badge badge-purple">PDF Parsing + AI</span>
      </div>

      <form id="uploadMaterialForm">
        <div class="form-grid">
          <div class="form-group">
            <label for="matDocType">Document Type *</label>
            <select id="matDocType" class="select-control">
              <option value="syllabus">Syllabus PDF</option>
              <option value="question_bank">Question Bank PDF</option>
              <option value="study_material">Other Study Material PDF</option>
            </select>
          </div>

          <div class="form-group">
            <label for="matTargetSubject">Target Goal (Subject)</label>
            <select id="matTargetSubject" class="select-control">
              <option value="__new__">Auto-Create New Goal (Subject)</option>
              ${subjects.map((s) => `<option value="${esc(s.id)}">Attach to: ${esc(s.name)}</option>`).join("")}
            </select>
          </div>
        </div>

        <div class="upload-box" style="margin-bottom: 14px;">
          <input type="file" id="matFileInput" accept=".pdf,application/pdf" class="input-control" style="max-width: 420px; margin: 0 auto 10px;" required />
          <p style="font-size: 0.8rem; color: var(--text-secondary);">
            Automatically extracts Goal (Subject) → Module Tasks → Topics and Question Bank questions.
          </p>
        </div>

        <button type="submit" class="btn btn-primary" id="analyzePdfBtn">Upload &amp; Extract</button>
      </form>
    </section>

    ${pendingExtraction ? renderExtractionReviewHTML(pendingExtraction, subjects, esc) : ""}

    <section class="card">
      <div class="card-header">
        <h3 class="card-title">Saved PDFs (${materials.length})</h3>
      </div>
      ${
        materials.length === 0
          ? `<div class="empty-state" style="padding: 24px;">
              <h4>No PDFs uploaded yet</h4>
              <p style="margin-bottom: 0;">Upload a syllabus or question bank PDF above to save and auto-organize it.</p>
            </div>`
          : `<div class="compact-list">
              ${materials
                .map(
                  (m) => `
                  <div class="compact-item">
                    <div>
                      <div style="font-weight: 700; font-size: 0.9rem;">${esc(m.filename)}</div>
                      <div style="font-size: 0.78rem; color: var(--text-secondary);">
                        <span class="badge badge-blue">${esc(m.docTypeLabel)}</span>
                        <span>${esc(m.subjectName || "Extracted")} • ${esc(formatDisplayDate(m.uploadedAt))}</span>
                      </div>
                    </div>
                    <div style="display: flex; gap: 8px;">
                      <button type="button" class="btn btn-soft-blue btn-sm" data-open-mat="${esc(m.id)}">Open PDF</button>
                      <button type="button" class="icon-btn delete" data-del-mat="${esc(m.id)}" title="Delete">✕</button>
                    </div>
                  </div>`
                )
                .join("")}
            </div>`
      }
    </section>
  `;

  document.getElementById("matAutoCreateBtn")?.addEventListener("click", () => openCreateGoalModal());

  document.getElementById("uploadMaterialForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const file = document.getElementById("matFileInput").files[0];
    if (!file) {
      showToast("Please choose a PDF file first.", "warning");
      return;
    }

    const docType = document.getElementById("matDocType").value;
    const targetSubjectId = document.getElementById("matTargetSubject").value;
    const btn = document.getElementById("analyzePdfBtn");
    btn.disabled = true;
    btn.textContent = "Extracting...";

    try {
      const parsedPdf = await extractPdfContent(file);
      const extracted = await extractSyllabusViaBackend({
        text: parsedPdf.text,
        filename: file.name,
        docType,
        pageImages: parsedPdf.pageImages
      });

      const docTypeLabel =
        docType === "syllabus" ? "Syllabus PDF" : docType === "question_bank" ? "Question Bank PDF" : "Study Material PDF";

      const matMeta = await storeMaterialFile(
        profile.uid,
        {
          id: uid("mat"),
          filename: file.name,
          docType,
          docTypeLabel,
          subjectName: extracted.subject,
          uploadedAt: getTodayISO()
        },
        file
      );

      await mutateState((s) => {
        s.materials.unshift(matMeta);
      });

      pendingExtraction = {
        ...extracted,
        docType,
        targetSubjectId,
        materialId: matMeta.id
      };

      showToast("PDF analyzed! Confirm below to save.", "info");
      ctx.rerender();
    } catch (err) {
      showToast(err.message || "PDF analysis failed.", "warning");
      btn.disabled = false;
      btn.textContent = "Upload & Extract";
    }
  });

  if (pendingExtraction) {
    wireExtractionReviewEvents(root, ctx, navigate);
  }

  root.querySelectorAll("[data-open-mat]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const m = materials.find((x) => x.id === btn.dataset.openMat);
      if (!m) return;
      const ok = await openMaterialFile(m);
      if (!ok) showToast("PDF blob not available locally.", "warning");
    });
  });

  root.querySelectorAll("[data-del-mat]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const m = materials.find((x) => x.id === btn.dataset.delMat);
      if (!m) return;
      await removeMaterialFile(m);
      await mutateState((s) => {
        s.materials = s.materials.filter((x) => x.id !== m.id);
      });
      showToast("Study material deleted.", "warning");
    });
  });
}

function renderExtractionReviewHTML(ext, subjects, esc) {
  return `
    <section class="card" style="margin-bottom: 22px; border: 1.5px solid var(--purple-mid);">
      <div class="card-header">
        <div>
          <h3 class="card-title">Review Extracted Goal &amp; Module Tasks</h3>
          <p style="font-size: 0.82rem; color: var(--text-secondary); margin-top: 2px;">${esc(ext.notice || "Review before saving.")}</p>
        </div>
        <button type="button" class="btn btn-secondary btn-sm" id="discardExtBtn">Discard</button>
      </div>

      <div class="form-grid">
        <div class="form-group">
          <label>Goal (Subject) Name</label>
          <input type="text" id="revSubjName" class="input-control" value="${esc(ext.subject || "")}" />
        </div>
        <div class="form-group">
          <label>Save Mode</label>
          <select id="revSaveTarget" class="select-control">
            <option value="__new__" ${ext.targetSubjectId === "__new__" ? "selected" : ""}>Create New Goal</option>
            ${subjects.map((s) => `<option value="${esc(s.id)}" ${ext.targetSubjectId === s.id ? "selected" : ""}>Merge into: ${esc(s.name)}</option>`).join("")}
          </select>
        </div>
      </div>

      <div id="revModulesContainer">
        ${(ext.modules || [])
          .map(
            (m, mi) => `
          <div class="review-module-box">
            <div style="display: flex; gap: 8px; align-items: center; margin-bottom: 10px;">
              <input type="text" class="input-control" data-rev-mod="${mi}" value="${esc(m.name)}" style="font-weight: 700;" />
              <button type="button" class="btn btn-danger btn-sm" data-del-rev-mod="${mi}">Remove</button>
            </div>
            <div style="display: flex; flex-direction: column; gap: 6px;">
              ${(m.topics || [])
                .map(
                  (t, ti) => `
                <div style="display: flex; gap: 8px; align-items: center;">
                  <input type="text" class="input-control" data-rev-topic="${mi}|${ti}" value="${esc(t.name)}" />
                  <select class="compact-select" data-rev-imp="${mi}|${ti}">
                    <option value="High" ${t.importance === "High" ? "selected" : ""}>High</option>
                    <option value="Medium" ${t.importance === "Medium" ? "selected" : ""}>Medium</option>
                    <option value="Low" ${t.importance === "Low" ? "selected" : ""}>Low</option>
                  </select>
                  <button type="button" class="icon-btn delete" data-del-rev-topic="${mi}|${ti}">✕</button>
                </div>`
                )
                .join("")}
            </div>
            <button type="button" class="btn btn-secondary btn-sm" style="margin-top: 8px;" data-add-rev-topic="${mi}">+ Add Topic</button>
          </div>`
          )
          .join("")}
      </div>

      <div style="display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 10px; margin-top: 16px;">
        <label style="font-size: 0.82rem; color: var(--text-secondary); display: flex; align-items: center; gap: 6px;">
          <input type="checkbox" id="replaceSampleChk" checked />
          <span>Replace initial sample demo subjects</span>
        </label>
        <div style="display: flex; gap: 8px;">
          <button type="button" class="btn btn-secondary" id="addRevModuleBtn">+ Add Module Task</button>
          <button type="button" class="btn btn-primary" id="confirmSaveExtBtn">Confirm &amp; Save Goal</button>
        </div>
      </div>
    </section>
  `;
}

function wireExtractionReviewEvents(root, ctx, navigate) {
  const { mutateState, showToast } = ctx;

  const syncInputsToPending = () => {
    pendingExtraction.subject = document.getElementById("revSubjName")?.value.trim() || pendingExtraction.subject;
    pendingExtraction.targetSubjectId = document.getElementById("revSaveTarget")?.value || "__new__";
    root.querySelectorAll("[data-rev-mod]").forEach((inp) => {
      const mi = Number(inp.dataset.revMod);
      if (pendingExtraction.modules[mi]) pendingExtraction.modules[mi].name = inp.value;
    });
    root.querySelectorAll("[data-rev-topic]").forEach((inp) => {
      const [mi, ti] = inp.dataset.revTopic.split("|").map(Number);
      if (pendingExtraction.modules[mi]?.topics[ti]) pendingExtraction.modules[mi].topics[ti].name = inp.value;
    });
    root.querySelectorAll("[data-rev-imp]").forEach((sel) => {
      const [mi, ti] = sel.dataset.revImp.split("|").map(Number);
      if (pendingExtraction.modules[mi]?.topics[ti]) pendingExtraction.modules[mi].topics[ti].importance = sel.value;
    });
  };

  document.getElementById("discardExtBtn")?.addEventListener("click", () => {
    pendingExtraction = null;
    ctx.rerender();
  });

  document.getElementById("addRevModuleBtn")?.addEventListener("click", () => {
    syncInputsToPending();
    pendingExtraction.modules.push({
      name: `Module ${pendingExtraction.modules.length + 1}: New Module`,
      rawExcerpt: "",
      topics: [{ name: "New Topic", subtopics: [], importance: "Medium", syllabusContext: "" }]
    });
    ctx.rerender();
  });

  root.querySelectorAll("[data-del-rev-mod]").forEach((btn) => {
    btn.addEventListener("click", () => {
      syncInputsToPending();
      pendingExtraction.modules.splice(Number(btn.dataset.delRevMod), 1);
      ctx.rerender();
    });
  });

  root.querySelectorAll("[data-add-rev-topic]").forEach((btn) => {
    btn.addEventListener("click", () => {
      syncInputsToPending();
      const mi = Number(btn.dataset.addRevTopic);
      pendingExtraction.modules[mi].topics.push({
        name: "New Topic",
        subtopics: [],
        importance: "Medium",
        syllabusContext: ""
      });
      ctx.rerender();
    });
  });

  root.querySelectorAll("[data-del-rev-topic]").forEach((btn) => {
    btn.addEventListener("click", () => {
      syncInputsToPending();
      const [mi, ti] = btn.dataset.delRevTopic.split("|").map(Number);
      pendingExtraction.modules[mi].topics.splice(ti, 1);
      ctx.rerender();
    });
  });

  document.getElementById("confirmSaveExtBtn")?.addEventListener("click", async () => {
    syncInputsToPending();
    const replaceSample = document.getElementById("replaceSampleChk")?.checked;
    const subjTitle = pendingExtraction.subject || "Uploaded Goal";
    const targetId = pendingExtraction.targetSubjectId;

    const preparedModules = (pendingExtraction.modules || [])
      .filter((m) => m.name && m.name.trim())
      .map((m) => ({
        id: uid("mod"),
        name: m.name.trim(),
        rawExcerpt: m.rawExcerpt || "",
        topics: (m.topics || [])
          .filter((t) => t.name && t.name.trim())
          .slice(0, 20)
          .map((t) => ({
            id: uid("top"),
            name: t.name.trim(),
            subtopics: t.subtopics || [],
            importance: t.importance || "Medium",
            status: "Not Started",
            completedAt: null,
            syllabusContext: t.syllabusContext || "",
            notes: "",
            reminderDate: ""
          }))
      }));

    let savedSubjId = targetId;

    await mutateState((s) => {
      if (replaceSample && s.isSampleData) {
        s.subjects = s.subjects.filter((x) => !x.isSample);
        s.questions = s.questions.filter((q) => !q.id.startsWith("q_sample_"));
        s.isSampleData = false;
      }

      let existingSubj = targetId !== "__new__" ? s.subjects.find((x) => x.id === targetId) : null;
      if (existingSubj) {
        preparedModules.forEach((pm) => {
          const sameMod = existingSubj.modules.find((em) => em.name.toLowerCase() === pm.name.toLowerCase());
          if (sameMod) {
            pm.topics.forEach((pt) => {
              if (!sameMod.topics.some((et) => et.name.toLowerCase() === pt.name.toLowerCase())) {
                sameMod.topics.push(pt);
              }
            });
          } else {
            existingSubj.modules.push(pm);
          }
        });
        savedSubjId = existingSubj.id;
      } else {
        savedSubjId = uid("subj");
        s.subjects.unshift({
          id: savedSubjId,
          name: subjTitle,
          code: pendingExtraction.courseCode || "PDF Goal",
          createdAt: getTodayISO(),
          modules: preparedModules
        });
      }

      const targetSubjObj = s.subjects.find((x) => x.id === savedSubjId);
      (pendingExtraction.questions || []).forEach((q) => {
        const matchedMod = targetSubjObj?.modules.find(
          (m) => m.name.toLowerCase().includes((q.moduleName || "").toLowerCase().slice(0, 10))
        );
        s.questions.push({
          id: uid("q"),
          subjectId: savedSubjId,
          moduleId: matchedMod?.id || targetSubjObj?.modules[0]?.id || "",
          topicName: q.topicName || "General",
          question: q.question,
          marks: q.marks || "5M"
        });
      });
    });

    pendingExtraction = null;
    showToast("Goal, Module Tasks & Topics saved!");
    navigate(`subjects/${savedSubjId}`);
  });
}

function launchChatGptForTopic(ctx, subjectId, moduleId, topicId) {
  const { profile, state, openModal, closeModal, showToast, esc } = ctx;
  const subject = (state.subjects || []).find((s) => s.id === subjectId);
  const mod = subject?.modules?.find((m) => m.id === moduleId);
  const topic = mod?.topics?.find((t) => t.id === topicId);
  if (!subject || !mod || !topic) return;

  const matchingQuestions = (state.questions || []).filter(
    (q) =>
      q.subjectId === subjectId &&
      ((q.moduleId && q.moduleId === moduleId) ||
        (q.topicName && q.topicName.toLowerCase().includes(topic.name.toLowerCase().slice(0, 12))))
  );

  const promptText = buildChatGptLearningPrompt({
    profile,
    subjectName: subject.name,
    moduleName: mod.name,
    topic,
    questions: matchingQuestions
  });

  const url = buildChatGptUrl(promptText);
  window.open(url, "_blank", "noopener,noreferrer");

  openModal(`
    <div class="modal-header">
      <h3>ChatGPT Learning Prompt Ready</h3>
      <button type="button" class="icon-btn" id="mClose">✕</button>
    </div>
    <p style="font-size: 0.85rem; color: var(--text-secondary); margin-bottom: 10px;">
      Opened ChatGPT in a new tab with your topic-specific prompt for <strong>${esc(topic.name)}</strong>. If ChatGPT asks you to sign in first, you can copy and paste the prompt below:
    </p>
    <textarea class="textarea-control" rows="8" readonly id="promptCopyArea">${esc(promptText)}</textarea>
    <div class="modal-actions">
      <button type="button" class="btn btn-secondary" id="mCancel">Close</button>
      <button type="button" class="btn btn-primary" id="copyPromptBtn">Copy Prompt</button>
    </div>
  `);
  document.getElementById("mClose").onclick = closeModal;
  document.getElementById("mCancel").onclick = closeModal;
  document.getElementById("copyPromptBtn").onclick = async () => {
    try {
      await navigator.clipboard.writeText(promptText);
      showToast("Prompt copied to clipboard!");
    } catch {
      document.getElementById("promptCopyArea").select();
      showToast("Select and copy the prompt text.", "info");
    }
  };
}

  return {
    renderDashboardView,
    openCreateGoalModal,
    renderSubjectsView,
    renderSubjectDetailView,
    renderModuleTopicsView,
    renderMaterialsView,
    launchChatGptForTopic
  };
})();
