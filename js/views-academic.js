/**
 * SemesterVerse – Academic Workspace Views
 * 1. Dashboard (KPIs, Subject Progress, Weekly Activity, Pending Tasks, Deadlines, Recent Activity)
 * 2. Subjects & Module Tasks + Topic Task Management (with live search & filtering)
 * 3. Create Subject / Goal Modal (PDF Auto-Create & Manual)
 * 4. Study Materials Library (Drag-and-drop upload, search & filter)
 */

window.StudySpace = window.StudySpace || {};

window.StudySpace.ViewsAcademic = (() => {
  const {
    formatDisplayDate,
    getModuleStats,
    getSubjectStats,
    getTodayISO,
    openMaterialFile,
    getMaterialFileBlob,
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
  const {
    getRecentGoals,
    filterSubjects,
    filterTopics,
    filterMaterials
  } = window.StudySpace.UiHelpers;

  let subjSearchQuery = "";
  let subjStatusFilter = "all";
  let topicSearchQuery = "";
  let topicFilterMode = "all";
  let matSearchQuery = "";
  let matTypeFilter = "all";

  function priorityTagClass(imp) {
    if (imp === "High") return "red";
    if (imp === "Medium") return "amber";
    return "neutral";
  }

  function statusTagClass(status) {
    if (status === "Completed") return "green";
    if (status === "In Progress") return "indigo";
    return "neutral";
  }

  function buildAcademicTag(profile) {
    return `B.Tech · ${profile.year || "2nd Year"}`;
  }

  function renderTopbar(ctx, contextLabel, actionHtml = "") {
    return `
      <header class="workspace-topbar">
        <div class="topbar-context">
          <span>Workspace</span>
          <span class="meta-sep">/</span>
          <strong>${contextLabel}</strong>
        </div>
        <div class="topbar-actions">
          ${actionHtml}
        </div>
      </header>
    `;
  }

  function pluralize(count, singular, plural) {
    return `${count} ${count === 1 ? singular : plural || `${singular}s`}`;
  }

  const TRASH_SVG = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path><line x1="10" y1="11" x2="10" y2="17"></line><line x1="14" y1="11" x2="14" y2="17"></line></svg>`;

  /* ==========================================================================
     1. HOME / DASHBOARD VIEW (CLEAN OVERLAPPING GLASS COMPOSITION)
     ========================================================================== */
  function renderDashboardView(root, ctx) {
    const { profile, state, esc, navigate, openCreateGoalModal, openUploadPdfModal } = ctx;
    const todayISO = getTodayISO();
    const recentGoals = getRecentGoals(state, 4);
    const featuredGoal = recentGoals[0] || null;
    const otherRecent = recentGoals.slice(1);

    root.innerHTML = `
      ${renderTopbar(ctx, "Home")}

      <div class="home-glass-stage">
        <section class="home-hero-glass">
          <div class="home-hero-layer" aria-hidden="true"></div>
          <div class="home-hero-content">
            <div class="welcome-kicker">${esc(buildAcademicTag(profile))} · <span class="tabular">${esc(formatDisplayDate(todayISO))}</span></div>
            <h2>Welcome back, ${esc(profile.name)}</h2>
            <p class="welcome-meta">
              Upload a PDF to your study library or analyze a syllabus PDF to structure your next subject goal.
            </p>
            <div class="home-actions-row">
              <button type="button" class="btn btn-glass" id="dashAddPdfBtn">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path><polyline points="14 2 14 8 20 8"></polyline><line x1="12" y1="18" x2="12" y2="12"></line><polyline points="9 15 12 12 15 15"></polyline></svg>
                Add PDF
              </button>
              <button type="button" class="btn btn-primary" id="dashAnalyzePdfBtn">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path><polyline points="14 2 14 8 20 8"></polyline><circle cx="11.5" cy="14.5" r="2.5"></circle><path d="M13.3 16.3 15 18"></path></svg>
                Add PDF to Analyze
              </button>
            </div>
          </div>
        </section>

        <section class="recent-goal-overlap" aria-labelledby="recentGoalHeading">
          <div class="card-header" style="margin-bottom: 14px;">
            <div>
              <h3 class="card-title" id="recentGoalHeading">Recent Goal</h3>
              <p class="card-subtitle">Resume your latest subject progress</p>
            </div>
            ${
              featuredGoal
                ? `<span class="status-tag indigo mono">${esc(featuredGoal.code)}</span>`
                : ""
            }
          </div>

          ${
            !featuredGoal
              ? `<div class="recent-goal-empty">
                  <h4>No recent goal yet</h4>
                  <p>Use <strong>Add PDF to Analyze</strong> above to convert a syllabus PDF into module tasks and topics.</p>
                </div>`
              : `<article class="recent-goal-featured">
                  <div class="recent-goal-main">
                    <div class="recent-goal-info">
                      <h4>${esc(featuredGoal.name)}</h4>
                      <div class="meta-row">
                        <span class="tabular">${pluralize(featuredGoal.totalModules, "module")}</span>
                        <span class="meta-sep">·</span>
                        <span class="tabular">${featuredGoal.completedTopics}/${featuredGoal.totalTopics} topics completed</span>
                        ${
                          featuredGoal.latestModuleName
                            ? `<span class="meta-sep">·</span><span>${esc(featuredGoal.latestModuleName)}</span>`
                            : ""
                        }
                      </div>
                    </div>
                    <button type="button" class="btn btn-soft-blue btn-sm" data-dash-open-subj="${esc(featuredGoal.id)}">
                      Open Goal →
                    </button>
                  </div>
                  <div class="recent-goal-progress">
                    <div class="progress-bar-track" style="flex: 1;">
                      <div class="progress-bar-fill ${featuredGoal.percent === 100 && featuredGoal.totalTopics > 0 ? "green" : ""}" style="width: ${featuredGoal.percent}%;"></div>
                    </div>
                    <span class="mono recent-goal-pct">${featuredGoal.percent}%</span>
                  </div>
                </article>
                ${
                  otherRecent.length > 0
                    ? `<div class="recent-goal-more">
                        ${otherRecent
                          .map(
                            (g) => `
                            <button type="button" class="recent-goal-chip" data-dash-open-subj="${esc(g.id)}">
                              <span class="recent-goal-chip-title">${esc(g.name)}</span>
                              <span class="recent-goal-chip-meta mono">${esc(g.code)} · ${g.percent}%</span>
                            </button>`
                          )
                          .join("")}
                      </div>`
                    : ""
                }`
          }
        </section>
      </div>
    `;

    document.getElementById("dashAddPdfBtn")?.addEventListener("click", () => openUploadPdfModal());
    document.getElementById("dashAnalyzePdfBtn")?.addEventListener("click", () => openCreateGoalModal());

    root.querySelectorAll("[data-dash-open-subj]").forEach((btn) => {
      btn.addEventListener("click", () => navigate(`subjects/${btn.dataset.dashOpenSubj}`));
    });
  }

  /* ==========================================================================
     CREATE SUBJECT / GOAL MODAL (PDF AUTO-CREATE | MANUAL)
     ========================================================================== */
  function openCreateGoalModal(ctx) {
    const { profile, state, esc, openModal, closeModal, mutateState, showToast, navigate } = ctx;
    const subjects = state.subjects || [];
    const savedMaterials = state.materials || [];
    let modalExtraction = null;
    let manualModules = [];
    let pdfSourceMode = "device";

    openModal(`
      <div class="modal-header">
        <h3>Create Subject</h3>
        <button type="button" class="icon-btn" id="cgClose" aria-label="Close modal">✕</button>
      </div>

      <div class="auth-tabs" style="margin-bottom: 16px;">
        <button type="button" class="auth-tab active" id="cgTabPdf">Upload PDF (Auto-Create)</button>
        <button type="button" class="auth-tab" id="cgTabManual">Create Manually</button>
      </div>

      <!-- Tab 1: Upload PDF & Auto-Create Subject -> Module Tasks -> Topics -->
      <div id="cgPdfPane">
        <p style="font-size: 0.84rem; color: var(--text-secondary); margin-bottom: 14px;">
          Upload a Syllabus or Question Bank PDF and SemesterVerse will automatically structure the subject, module tasks, and topics.
        </p>

        <div class="form-grid">
          <div class="form-group">
            <label for="cgPdfType">PDF Type</label>
            <select id="cgPdfType" class="select-control">
              <option value="syllabus">Syllabus PDF (Auto-create Subject &amp; Modules)</option>
              <option value="question_bank">Question Bank PDF</option>
            </select>
          </div>
          <div class="form-group">
            <label for="cgPdfTarget">Save To</label>
            <select id="cgPdfTarget" class="select-control">
              <option value="__new__">Auto-Create New Subject</option>
              ${subjects.map((s) => `<option value="${esc(s.id)}">Add to: ${esc(s.name)}</option>`).join("")}
            </select>
          </div>
        </div>

        <div class="form-group">
          <label>PDF Source</label>
          <div class="auth-tabs" style="margin-bottom: 10px;">
            <button type="button" class="auth-tab active" id="cgSrcDeviceBtn">Choose from Files</button>
            <button type="button" class="auth-tab" id="cgSrcSavedBtn">Study Materials (${savedMaterials.length})</button>
          </div>

          <div id="cgDeviceBox" class="upload-box" style="padding: 14px;">
            <input type="file" id="cgPdfFile" accept=".pdf,application/pdf" class="input-control" />
          </div>

          <div id="cgSavedBox" style="display: none;">
            ${
              savedMaterials.length === 0
                ? `<div style="padding: 12px; border-radius: 10px; background: var(--bg-page); border: 1px solid var(--border); font-size: 0.82rem; color: var(--text-secondary);">
                    No PDFs saved in Study Materials yet. Switch to <strong>Choose from Files</strong> or upload one in Study Materials first.
                  </div>`
                : `<select id="cgSavedMaterialSelect" class="select-control">
                    ${savedMaterials
                      .map(
                        (m) =>
                          `<option value="${esc(m.id)}">${esc(m.filename)}${m.subjectName ? ` (${esc(m.subjectName)})` : ""}</option>`
                      )
                      .join("")}
                  </select>`
            }
          </div>
        </div>

        <div id="cgPdfPreviewArea"></div>

        <div class="modal-actions">
          <button type="button" class="btn btn-secondary" id="cgPdfCancel">Cancel</button>
          <button type="button" class="btn btn-primary" id="cgPdfAnalyzeBtn">Analyze PDF &amp; Create</button>
        </div>
      </div>

      <!-- Tab 2: Manual Subject + Module Tasks -->
      <form id="cgManualPane" style="display: none;">
        <div class="form-grid">
          <div class="form-group">
            <label for="cgManTitle">Subject Name *</label>
            <input type="text" id="cgManTitle" class="input-control" placeholder="e.g., Computer Networks" required />
          </div>
          <div class="form-group">
            <label for="cgManCode">Course Code (Optional)</label>
            <input type="text" id="cgManCode" class="input-control" placeholder="e.g., CS502" />
          </div>
        </div>

        <div class="form-group">
          <label for="cgManModInput">Add Module Tasks (Optional)</label>
          <div style="display: flex; gap: 8px;">
            <input type="text" id="cgManModInput" class="input-control" placeholder="e.g., Module 1: OSI Model & TCP/IP" />
            <button type="button" class="btn btn-soft-blue btn-sm" id="cgManAddModBtn">+ Add Module</button>
          </div>
          <div id="cgManModList" style="margin-top: 8px; display: flex; flex-direction: column; gap: 6px;"></div>
        </div>

        <div class="modal-actions">
          <button type="button" class="btn btn-secondary" id="cgManCancel">Cancel</button>
          <button type="submit" class="btn btn-primary">Save Subject</button>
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

    const srcDeviceBtn = document.getElementById("cgSrcDeviceBtn");
    const srcSavedBtn = document.getElementById("cgSrcSavedBtn");
    const deviceBox = document.getElementById("cgDeviceBox");
    const savedBox = document.getElementById("cgSavedBox");

    srcDeviceBtn.onclick = () => {
      pdfSourceMode = "device";
      srcDeviceBtn.classList.add("active");
      srcSavedBtn.classList.remove("active");
      deviceBox.style.display = "block";
      savedBox.style.display = "none";
    };

    srcSavedBtn.onclick = () => {
      pdfSourceMode = "saved";
      srcSavedBtn.classList.add("active");
      srcDeviceBtn.classList.remove("active");
      savedBox.style.display = "block";
      deviceBox.style.display = "none";
    };

    function renderManualMods() {
      const el = document.getElementById("cgManModList");
      if (!manualModules.length) {
        el.innerHTML = `<span style="font-size: 0.78rem; color: var(--text-muted);">No module tasks added yet (you can add them inside the subject anytime).</span>`;
        return;
      }
      el.innerHTML = manualModules
        .map(
          (m, i) => `
          <div class="compact-item" style="padding: 8px 10px;">
            <span style="font-size: 0.84rem; font-weight: 600;">${esc(m)}</span>
            <button type="button" class="icon-btn delete" style="width: 28px; height: 28px;" data-rm-man-mod="${i}" aria-label="Remove module ${esc(m)}">✕</button>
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
          code: code || "Subject",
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
      showToast("Subject created!");
      navigate(`subjects/${newId}`);
    };

    const analyzeBtn = document.getElementById("cgPdfAnalyzeBtn");
    analyzeBtn.onclick = async () => {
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
          const existing = targetId !== "__new__" ? s.subjects.find((x) => x.id === targetId) : null;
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
              code: modalExtraction.courseCode || "PDF",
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
        showToast("Subject, module tasks & topics created!");
        navigate(`subjects/${savedGoalId}`);
        return;
      }

      const docType = document.getElementById("cgPdfType").value;
      let pdfBlob = null;
      let pdfFilename = "document.pdf";
      let isFromSavedMaterials = false;

      if (pdfSourceMode === "saved") {
        const selectedId = document.getElementById("cgSavedMaterialSelect")?.value;
        const mat = savedMaterials.find((m) => m.id === selectedId);
        if (!mat) {
          showToast("Please select a saved PDF from Study Materials.", "warning");
          return;
        }
        analyzeBtn.disabled = true;
        analyzeBtn.textContent = "Loading Saved PDF...";
        try {
          pdfBlob = await getMaterialFileBlob(mat);
        } catch (err) {
          showToast(err.message || "Could not load saved PDF.", "warning");
          analyzeBtn.disabled = false;
          analyzeBtn.textContent = "Analyze PDF & Create";
          return;
        }
        if (!pdfBlob) {
          showToast("Saved PDF data was not found in browser storage.", "warning");
          analyzeBtn.disabled = false;
          analyzeBtn.textContent = "Analyze PDF & Create";
          return;
        }
        pdfFilename = mat.filename;
        isFromSavedMaterials = true;
      } else {
        const file = document.getElementById("cgPdfFile").files[0];
        if (!file) {
          showToast("Please select a PDF file first.", "warning");
          return;
        }
        pdfBlob = file;
        pdfFilename = file.name;
      }

      analyzeBtn.disabled = true;
      analyzeBtn.textContent = "Analyzing PDF...";

      try {
        const parsed = await extractPdfContent(pdfBlob);
        const extracted = await extractSyllabusViaBackend({
          text: parsed.text,
          filename: pdfFilename,
          docType,
          pageImages: parsed.pageImages
        });

        if (!isFromSavedMaterials) {
          const matMeta = await storeMaterialFile(
            profile.uid,
            {
              id: uid("mat"),
              filename: pdfFilename,
              docType,
              docTypeLabel: docType === "question_bank" ? "Question Bank PDF" : "Syllabus PDF",
              subjectName: extracted.subject,
              uploadedAt: getTodayISO()
            },
            pdfBlob
          );

          await mutateState((s) => {
            s.materials.unshift(matMeta);
          });
        }

        modalExtraction = extracted;
        const modCount = (extracted.modules || []).length;
        const topCount = (extracted.modules || []).reduce((acc, m) => acc + (m.topics || []).length, 0);

        document.getElementById("cgPdfPreviewArea").innerHTML = `
          <div style="padding: 14px; border-radius: 12px; background: var(--primary-soft); border: 1px solid var(--primary-border);">
            <div style="font-size: 0.82rem; font-weight: 700; color: var(--primary-hover); margin-bottom: 8px;">
              Ready to Create: ${modCount} Module Tasks · ${topCount} Topics · ${(extracted.questions || []).length} Questions
            </div>
            <div class="form-group" style="margin-bottom: 8px;">
              <label for="cgExtSubjName">Subject Name</label>
              <input type="text" id="cgExtSubjName" class="input-control" value="${esc(extracted.subject || "")}" />
            </div>
            <div style="max-height: 130px; overflow-y: auto; font-size: 0.8rem; color: var(--text-primary);">
              ${(extracted.modules || [])
                .map((m) => `<div style="margin-bottom: 4px;"><strong>${esc(m.name)}</strong> (${(m.topics || []).length} topics)</div>`)
                .join("")}
            </div>
          </div>
        `;

        analyzeBtn.disabled = false;
        analyzeBtn.textContent = "Confirm & Save Subject";
      } catch (err) {
        showToast(err.message || "Could not parse PDF.", "warning");
        analyzeBtn.disabled = false;
        analyzeBtn.textContent = "Analyze PDF & Create";
      }
    };
  }

  /* ==========================================================================
     2. SUBJECTS & TASKS VIEW
     ========================================================================== */
  function renderSubjectsView(root, ctx) {
    const { state, esc, navigate, mutateState, showToast, openCreateGoalModal } = ctx;
    const subjects = state.subjects || [];

    root.innerHTML = `
      ${renderTopbar(ctx, "Subjects & Tasks")}

      <section class="page-header">
        <div class="page-title-group">
          <h2>Subjects &amp; Tasks</h2>
          <p>Organize each subject into module tasks and track topic-level completion.</p>
        </div>
        <button type="button" class="btn btn-primary" id="addGoalMainBtn">+ Create Subject / Upload PDF</button>
      </section>

      ${
        subjects.length > 0
          ? `<div class="filter-toolbar">
              <div class="search-field">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="11" cy="11" r="8"></circle><line x1="21" y1="21" x2="16.65" y2="16.65"></line></svg>
                <input type="search" id="subjSearchInput" class="search-input" placeholder="Search subjects or course codes..." value="${esc(subjSearchQuery)}" aria-label="Search subjects" />
              </div>
              <div class="segmented-group" role="group" aria-label="Filter subjects by status">
                <button type="button" class="seg-btn ${subjStatusFilter === "all" ? "active" : ""}" data-subj-filter="all">All (${subjects.length})</button>
                <button type="button" class="seg-btn ${subjStatusFilter === "active" ? "active" : ""}" data-subj-filter="active">In Progress</button>
                <button type="button" class="seg-btn ${subjStatusFilter === "completed" ? "active" : ""}" data-subj-filter="completed">Completed</button>
              </div>
            </div>`
          : ""
      }

      <div id="subjectsGridContainer"></div>
    `;

    function renderGrid() {
      const container = document.getElementById("subjectsGridContainer");
      if (!container) return;

      if (subjects.length === 0) {
        container.innerHTML = `
          <div class="empty-state">
            <div class="empty-state-icon" aria-hidden="true">
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"></path><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"></path></svg>
            </div>
            <h4>No subjects created yet</h4>
            <p>Upload a Syllabus PDF to automatically generate module tasks and topics, or create a subject manually.</p>
            <button type="button" class="btn btn-primary btn-sm" id="emptyCreateGoalBtn">+ Create Subject / Upload PDF</button>
          </div>
        `;
        document.getElementById("emptyCreateGoalBtn")?.addEventListener("click", () => openCreateGoalModal());
        return;
      }

      const filtered = filterSubjects(subjects, subjSearchQuery, subjStatusFilter);
      if (filtered.length === 0) {
        container.innerHTML = `
          <div class="empty-state">
            <h4>No matching subjects</h4>
            <p>Try clearing your search query or switching the status filter.</p>
            <button type="button" class="btn btn-secondary btn-sm" id="resetSubjFiltersBtn">Reset Filters</button>
          </div>
        `;
        document.getElementById("resetSubjFiltersBtn")?.addEventListener("click", () => {
          subjSearchQuery = "";
          subjStatusFilter = "all";
          ctx.rerender();
        });
        return;
      }

      container.innerHTML = `
        <div class="cards-grid">
          ${filtered
            .map((subj) => {
              const st = getSubjectStats(subj);
              const isAllDone = st.totalTopics > 0 && st.percent === 100;
              return `
                <article class="card card-hover" style="display: flex; flex-direction: column; justify-content: space-between; gap: 16px;">
                  <div>
                    <div style="display: flex; justify-content: space-between; align-items: flex-start; gap: 10px; margin-bottom: 10px;">
                      <span class="mono" style="font-size: 0.78rem; font-weight: 600; color: var(--primary);">${esc(subj.code || "Subject")}</span>
                      <button type="button" class="icon-btn delete" data-del-subj="${esc(subj.id)}" title="Delete subject" aria-label="Delete ${esc(subj.name)}">
                        ${TRASH_SVG}
                      </button>
                    </div>
                    <h3 style="font-size: 1.08rem; font-weight: 700; margin-bottom: 6px; letter-spacing: -0.015em;">${esc(subj.name)}</h3>
                    <div class="meta-row">
                      <span class="tabular">${pluralize(st.totalModules, "module")}</span>
                      <span class="meta-sep">·</span>
                      <span class="tabular">${st.completedTopics}/${st.totalTopics} topics completed</span>
                    </div>
                  </div>

                  <div>
                    <div style="display: flex; justify-content: space-between; font-size: 0.8rem; font-weight: 600; margin-bottom: 6px;">
                      <span style="color: var(--text-secondary);">Progress</span>
                      <span class="mono">${st.percent}%</span>
                    </div>
                    <div class="progress-bar-track" style="margin-bottom: 14px;">
                      <div class="progress-bar-fill ${isAllDone ? "green" : ""}" style="width: ${st.percent}%;"></div>
                    </div>
                    <button type="button" class="btn btn-soft-blue" style="width: 100%;" data-open-subj="${esc(subj.id)}">
                      Open Module Tasks →
                    </button>
                  </div>
                </article>`;
            })
            .join("")}
        </div>
      `;

      container.querySelectorAll("[data-open-subj]").forEach((btn) => {
        btn.addEventListener("click", () => navigate(`subjects/${btn.dataset.openSubj}`));
      });

      container.querySelectorAll("[data-del-subj]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const sid = btn.dataset.delSubj;
          const target = subjects.find((x) => x.id === sid);
          if (!target) return;
          ctx.confirmAction("Delete Subject?", `Delete "${target.name}" and all its module tasks and topics?`, async () => {
            await mutateState((s) => {
              s.subjects = s.subjects.filter((x) => x.id !== sid);
              s.questions = s.questions.filter((q) => q.subjectId !== sid);
            });
            showToast("Subject deleted.", "warning");
          });
        });
      });
    }

    renderGrid();

    document.getElementById("addGoalTopBtn")?.addEventListener("click", () => openCreateGoalModal());
    document.getElementById("addGoalMainBtn")?.addEventListener("click", () => openCreateGoalModal());

    document.getElementById("subjSearchInput")?.addEventListener("input", (e) => {
      subjSearchQuery = e.target.value;
      renderGrid();
    });

    root.querySelectorAll("[data-subj-filter]").forEach((btn) => {
      btn.addEventListener("click", () => {
        subjStatusFilter = btn.dataset.subjFilter;
        root.querySelectorAll("[data-subj-filter]").forEach((b) => b.classList.toggle("active", b === btn));
        renderGrid();
      });
    });
  }

  /* ==========================================================================
     SUBJECT DETAIL VIEW (MODULE TASKS)
     ========================================================================== */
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
      ${renderTopbar(
        ctx,
        `<button type="button" id="topBcSubjects" style="color: var(--primary); font-weight: 600;">Subjects</button> <span class="meta-sep">/</span> <span>${esc(subject.name)}</span>`,
        `<button type="button" class="btn btn-secondary btn-sm" id="backToSubjTopBtn">← Subjects</button>`
      )}

      <section class="page-header">
        <div class="page-title-group">
          <h2>${esc(subject.name)}</h2>
          <p class="tabular">
            ${esc(subject.code || "Subject")} · ${pluralize(st.totalModules, "module task")} · ${st.completedTopics}/${st.totalTopics} topics completed (${st.percent}%)
          </p>
        </div>
        <button type="button" class="btn btn-primary" id="addModuleBtn">+ Add Module Task</button>
      </section>

      <div class="card" style="margin-bottom: 20px;">
        <div style="display: flex; justify-content: space-between; font-size: 0.86rem; font-weight: 600; margin-bottom: 8px;">
          <span>Overall Subject Progress</span>
          <span class="mono">${st.percent}%</span>
        </div>
        <div class="progress-bar-track">
          <div class="progress-bar-fill ${st.percent === 100 && st.totalTopics > 0 ? "green" : ""}" style="width: ${st.percent}%;"></div>
        </div>
      </div>

      ${
        modules.length === 0
          ? `<div class="empty-state">
              <h4>No module tasks added yet</h4>
              <p>Click "+ Add Module Task" to create a module and organize topics inside ${esc(subject.name)}.</p>
              <button type="button" class="btn btn-primary btn-sm" id="emptyAddModBtn">+ Add Module Task</button>
            </div>`
          : `<div class="cards-grid">
              ${modules
                .map((mod) => {
                  const ms = getModuleStats(mod);
                  const isDone = ms.percent === 100 && ms.total > 0;
                  const statusTone = isDone ? "green" : ms.inProgress > 0 ? "indigo" : "neutral";
                  const statusText = isDone ? "Completed" : ms.inProgress > 0 ? "In Progress" : "Module Task";
                  return `
                    <article class="card card-hover" style="display: flex; flex-direction: column; justify-content: space-between; gap: 14px;">
                      <div>
                        <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 10px;">
                          <span class="status-tag ${statusTone}">${statusText}</span>
                          <button type="button" class="icon-btn delete" data-del-mod="${esc(mod.id)}" title="Delete module task" aria-label="Delete ${esc(mod.name)}">
                            ${TRASH_SVG}
                          </button>
                        </div>
                        <h3 style="font-size: 1.02rem; font-weight: 700; margin-bottom: 6px;">${esc(mod.name)}</h3>
                        <p class="tabular" style="font-size: 0.82rem; color: var(--text-secondary);">
                          ${ms.completed} of ${ms.total} topics completed
                        </p>
                      </div>

                      <div>
                        <div style="display: flex; justify-content: space-between; font-size: 0.78rem; font-weight: 600; margin-bottom: 6px;">
                          <span style="color: var(--text-secondary);">Module Progress</span>
                          <span class="mono">${ms.percent}%</span>
                        </div>
                        <div class="progress-bar-track" style="margin-bottom: 14px;">
                          <div class="progress-bar-fill ${isDone ? "green" : "violet"}" style="width: ${ms.percent}%;"></div>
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

    const openAddModModal = () => {
      openModal(`
        <div class="modal-header">
          <h3>Add Module Task</h3>
          <button type="button" class="icon-btn" id="mClose" aria-label="Close modal">✕</button>
        </div>
        <form id="newModForm">
          <div class="form-group">
            <label for="newModName">Module Task Name *</label>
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
    };

    document.getElementById("topBcSubjects")?.addEventListener("click", () => navigate("subjects"));
    document.getElementById("backToSubjTopBtn")?.addEventListener("click", () => navigate("subjects"));
    document.getElementById("addModuleBtn").addEventListener("click", openAddModModal);
    document.getElementById("emptyAddModBtn")?.addEventListener("click", openAddModModal);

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

  /* ==========================================================================
     MODULE TOPICS VIEW (TASK MANAGEMENT + REVISION PDF)
     ========================================================================== */
  function renderModuleTopicsView(root, ctx, subjectId, moduleId) {
    const { state, esc, navigate, mutateState, openModal, closeModal, showToast, startTopicLearning } = ctx;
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
      ${renderTopbar(
        ctx,
        `<button type="button" id="topBcSubjs" style="color: var(--primary); font-weight: 600;">Subjects</button> <span class="meta-sep">/</span> <button type="button" id="topBcSubj" style="color: var(--primary); font-weight: 600;">${esc(subject.name)}</button> <span class="meta-sep">/</span> <span>${esc(mod.name)}</span>`,
        `<button type="button" class="btn btn-secondary btn-sm" id="backToSubjDetailBtn">← ${esc(subject.name)}</button>`
      )}

      <section class="page-header">
        <div class="page-title-group">
          <h2>${esc(mod.name)}</h2>
          <p class="tabular">
            ${ms.completed} of ${pluralize(ms.total, "topic")} completed (${ms.percent}%) · ${pluralize(modQuestions.length, "question bank item")} linked
          </p>
        </div>
        <div style="display: flex; gap: 10px; flex-wrap: wrap;">
          <button type="button" class="btn btn-soft-purple" id="genRevisionPdfBtn">Generate Revision PDF</button>
          <button type="button" class="btn btn-primary" id="addTopicBtn">+ Add Topic</button>
        </div>
      </section>

      <div class="card" style="margin-bottom: 20px;">
        <div style="display: flex; justify-content: space-between; font-size: 0.85rem; font-weight: 600; margin-bottom: 8px;">
          <span>Module Completion</span>
          <span class="mono">${ms.percent}% (${ms.completed}/${ms.total})</span>
        </div>
        <div class="progress-bar-track">
          <div class="progress-bar-fill green" style="width: ${ms.percent}%;"></div>
        </div>
      </div>

      ${
        topics.length > 0
          ? `<div class="filter-toolbar">
              <div class="search-field">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="11" cy="11" r="8"></circle><line x1="21" y1="21" x2="16.65" y2="16.65"></line></svg>
                <input type="search" id="topicSearchInput" class="search-input" placeholder="Search topics or subtopics..." value="${esc(topicSearchQuery)}" aria-label="Search topics" />
              </div>
              <div class="segmented-group" role="group" aria-label="Filter topics">
                <button type="button" class="seg-btn ${topicFilterMode === "all" ? "active" : ""}" data-top-filter="all">All (${topics.length})</button>
                <button type="button" class="seg-btn ${topicFilterMode === "pending" ? "active" : ""}" data-top-filter="pending">Pending</button>
                <button type="button" class="seg-btn ${topicFilterMode === "in_progress" ? "active" : ""}" data-top-filter="in_progress">In Progress</button>
                <button type="button" class="seg-btn ${topicFilterMode === "completed" ? "active" : ""}" data-top-filter="completed">Completed</button>
                <button type="button" class="seg-btn ${topicFilterMode === "high" ? "active" : ""}" data-top-filter="high">High Priority</button>
              </div>
            </div>`
          : ""
      }

      <div id="topicsListContainer"></div>
    `;

    function renderTopicsList() {
      const container = document.getElementById("topicsListContainer");
      if (!container) return;

      if (topics.length === 0) {
        container.innerHTML = `
          <div class="empty-state">
            <h4>No topics inside this module yet</h4>
            <p>Click "+ Add Topic" to add study topics, priorities, and due dates for ${esc(mod.name)}.</p>
            <button type="button" class="btn btn-primary btn-sm" id="emptyAddTopicBtn">+ Add Topic</button>
          </div>
        `;
        document.getElementById("emptyAddTopicBtn")?.addEventListener("click", openAddTopicModal);
        return;
      }

      const filtered = filterTopics(topics, topicSearchQuery, topicFilterMode);
      if (filtered.length === 0) {
        container.innerHTML = `
          <div class="empty-state">
            <h4>No matching topics</h4>
            <p>Adjust your search text or filter tabs to see topics.</p>
            <button type="button" class="btn btn-secondary btn-sm" id="resetTopicFilterBtn">Reset Filters</button>
          </div>
        `;
        document.getElementById("resetTopicFilterBtn")?.addEventListener("click", () => {
          topicSearchQuery = "";
          topicFilterMode = "all";
          ctx.rerender();
        });
        return;
      }

      container.innerHTML = `
        <div class="topic-list">
          ${filtered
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

                    <div style="min-width: 0; flex: 1;">
                      <div style="display: flex; align-items: center; gap: 8px; flex-wrap: wrap;">
                        <span class="topic-title">${esc(topic.name)}</span>
                        <span class="status-tag ${priorityTagClass(topic.importance)}">${esc(topic.importance)} priority</span>
                        <span class="status-tag ${statusTagClass(topic.status)}">${isDone ? "Completed" : esc(topic.status)}</span>
                      </div>

                      <div class="meta-row" style="margin-top: 4px;">
                        ${
                          topic.reminderDate
                            ? `<span class="tabular">Due ${esc(formatDisplayDate(topic.reminderDate))}</span>`
                            : `<span>No due date</span>`
                        }
                        ${
                          topic.subtopics?.length
                            ? `<span class="meta-sep">·</span><span>${esc(topic.subtopics.join(" · "))}</span>`
                            : ""
                        }
                      </div>

                    </div>
                  </div>

                  <div class="topic-controls">
                    <select class="compact-select" data-imp-topic="${esc(topic.id)}" aria-label="Importance level for ${esc(topic.name)}">
                      <option value="High" ${topic.importance === "High" ? "selected" : ""}>High</option>
                      <option value="Medium" ${topic.importance === "Medium" ? "selected" : ""}>Medium</option>
                      <option value="Low" ${topic.importance === "Low" ? "selected" : ""}>Low</option>
                    </select>

                    <select class="compact-select" data-status-topic="${esc(topic.id)}" aria-label="Completion status for ${esc(topic.name)}">
                      <option value="Not Started" ${topic.status === "Not Started" ? "selected" : ""}>Not Started</option>
                      <option value="In Progress" ${topic.status === "In Progress" ? "selected" : ""}>In Progress</option>
                      <option value="Completed" ${topic.status === "Completed" ? "selected" : ""}>Completed</option>
                    </select>

                    <button type="button" class="btn btn-primary btn-sm" data-start-learn="${esc(topic.id)}">Start Learning</button>
                    <button type="button" class="icon-btn delete" data-del-topic="${esc(topic.id)}" title="Delete topic" aria-label="Delete ${esc(topic.name)}">
                      ${TRASH_SVG}
                    </button>
                  </div>
                </article>`;
            })
            .join("")}
        </div>
      `;

      container.querySelectorAll("[data-toggle-topic]").forEach((btn) => {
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
          showToast("Topic progress updated!");
        });
      });

      container.querySelectorAll("[data-imp-topic]").forEach((sel) => {
        sel.addEventListener("change", async () => {
          const tid = sel.dataset.impTopic;
          await mutateState((s) => {
            const t = s.subjects.find((x) => x.id === subjectId)?.modules.find((m) => m.id === moduleId)?.topics.find((y) => y.id === tid);
            if (t) t.importance = sel.value;
          });
          showToast(`Priority set to ${sel.value}.`, "info");
        });
      });

      container.querySelectorAll("[data-status-topic]").forEach((sel) => {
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

      container.querySelectorAll("[data-start-learn]").forEach((btn) => {
        btn.addEventListener("click", () => startTopicLearning(subjectId, moduleId, btn.dataset.startLearn));
      });

      container.querySelectorAll("[data-del-topic]").forEach((btn) => {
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
    }

    function openAddTopicModal() {
      openModal(`
        <div class="modal-header">
          <h3>Add Learning Topic</h3>
          <button type="button" class="icon-btn" id="mClose" aria-label="Close modal">✕</button>
        </div>
        <form id="newTopicForm">
          <div class="form-group">
            <label for="newTopName">Topic Name *</label>
            <input type="text" id="newTopName" class="input-control" placeholder="e.g., B+ Trees Indexing" required />
          </div>
          <div class="form-group">
            <label for="newTopSubs">Subtopics (comma-separated, optional)</label>
            <input type="text" id="newTopSubs" class="input-control" placeholder="e.g., Insertion, Deletion, Search complexity" />
          </div>
          <div class="form-grid">
            <div class="form-group">
              <label for="newTopImp">Priority</label>
              <select id="newTopImp" class="select-control">
                <option value="High">High</option>
                <option value="Medium" selected>Medium</option>
                <option value="Low">Low</option>
              </select>
            </div>
            <div class="form-group">
              <label for="newTopStat">Status</label>
              <select id="newTopStat" class="select-control">
                <option value="Not Started" selected>Not Started</option>
                <option value="In Progress">In Progress</option>
                <option value="Completed">Completed</option>
              </select>
            </div>
          </div>
          <div class="form-group">
            <label for="newTopDue">Due / Revision Date (Optional)</label>
            <input type="date" id="newTopDue" class="input-control" />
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
        const reminderDate = document.getElementById("newTopDue").value;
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
              reminderDate: reminderDate || ""
            });
          }
        });
        closeModal();
        showToast("Topic added!");
      };
    }

    renderTopicsList();

    document.getElementById("topBcSubjs")?.addEventListener("click", () => navigate("subjects"));
    document.getElementById("topBcSubj")?.addEventListener("click", () => navigate(`subjects/${subjectId}`));
    document.getElementById("backToSubjDetailBtn")?.addEventListener("click", () => navigate(`subjects/${subjectId}`));
    document.getElementById("addTopicBtn").addEventListener("click", openAddTopicModal);

    document.getElementById("topicSearchInput")?.addEventListener("input", (e) => {
      topicSearchQuery = e.target.value;
      renderTopicsList();
    });

    root.querySelectorAll("[data-top-filter]").forEach((btn) => {
      btn.addEventListener("click", () => {
        topicFilterMode = btn.dataset.topFilter;
        root.querySelectorAll("[data-top-filter]").forEach((b) => b.classList.toggle("active", b === btn));
        renderTopicsList();
      });
    });

    document.getElementById("genRevisionPdfBtn").addEventListener("click", () => {
      openModal(`
        <div class="modal-header">
          <h3>Generate Revision PDF</h3>
          <button type="button" class="icon-btn" id="mClose" aria-label="Close modal">✕</button>
        </div>
        <p style="font-size: 0.88rem; color: var(--text-secondary); margin-bottom: 14px;">
          Choose how detailed your revision notes PDF for <strong>${esc(mod.name)}</strong> should be:
        </p>
        <div class="form-group">
          <label for="revModeSelect">Revision Mode</label>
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

  /* ==========================================================================
     3. STUDY MATERIALS & DIRECT PDF UPLOAD MODAL
     ========================================================================== */
  async function saveUploadedPdf(ctx, file, label = "", docType = "pdf") {
    const { profile, mutateState, showToast } = ctx;
    const matMeta = await storeMaterialFile(
      profile.uid,
      {
        id: uid("mat"),
        filename: file.name,
        docType,
        docTypeLabel:
          docType === "question_bank"
            ? "Question Bank PDF"
            : docType === "syllabus"
            ? "Syllabus PDF"
            : "PDF",
        subjectName: label,
        uploadedAt: getTodayISO()
      },
      file
    );
    await mutateState((s) => {
      s.materials.unshift(matMeta);
    });
    showToast("PDF saved to Study Materials!");
  }

  function openUploadPdfModal(ctx) {
    const { openModal, closeModal, showToast } = ctx;
    openModal(`
      <div class="modal-header">
        <h3>Add PDF</h3>
        <button type="button" class="icon-btn" id="mClose" aria-label="Close modal">✕</button>
      </div>
      <form id="simplePdfUploadForm">
        <div class="form-group">
          <label for="simplePdfFile">Choose PDF File *</label>
          <input type="file" id="simplePdfFile" accept=".pdf,application/pdf" class="input-control" required />
        </div>
        <div class="form-grid">
          <div class="form-group">
            <label for="simplePdfType">Document Type</label>
            <select id="simplePdfType" class="select-control">
              <option value="pdf">General Study PDF</option>
              <option value="syllabus">Syllabus PDF</option>
              <option value="question_bank">Question Bank PDF</option>
            </select>
          </div>
          <div class="form-group">
            <label for="simplePdfSubject">Subject / Label (Optional)</label>
            <input type="text" id="simplePdfSubject" class="input-control" placeholder="e.g., DAA, DBMS" />
          </div>
        </div>
        <div class="modal-actions">
          <button type="button" class="btn btn-secondary" id="mCancel">Cancel</button>
          <button type="submit" class="btn btn-primary" id="simplePdfSaveBtn">Upload PDF</button>
        </div>
      </form>
    `);

    document.getElementById("mClose").onclick = closeModal;
    document.getElementById("mCancel").onclick = closeModal;
    document.getElementById("simplePdfUploadForm").onsubmit = async (e) => {
      e.preventDefault();
      const file = document.getElementById("simplePdfFile").files[0];
      if (!file) {
        showToast("Please select a PDF file.", "warning");
        return;
      }
      const btn = document.getElementById("simplePdfSaveBtn");
      btn.disabled = true;
      btn.textContent = "Uploading...";
      try {
        const label = document.getElementById("simplePdfSubject").value.trim();
        const docType = document.getElementById("simplePdfType").value;
        await saveUploadedPdf(ctx, file, label, docType);
        closeModal();
      } catch (err) {
        showToast(err.message || "Could not upload PDF.", "warning");
        btn.disabled = false;
        btn.textContent = "Upload PDF";
      }
    };
  }

  function renderMaterialsView(root, ctx) {
    const { state, esc, mutateState, showToast } = ctx;
    const materials = state.materials || [];

    root.innerHTML = `
      ${renderTopbar(ctx, "Study Materials")}

      <section class="page-header">
        <div class="page-title-group">
          <h2>Study Materials</h2>
          <p>Store, filter, and open your Syllabus, Question Bank, and lecture PDFs.</p>
        </div>
        <button type="button" class="btn btn-primary" id="openUploadPdfModalBtn">+ Upload a PDF</button>
      </section>

      <section class="upload-box" id="matDropZone" style="margin-bottom: 20px;">
        <div style="display: flex; flex-direction: column; align-items: center; gap: 8px;">
          <div class="stat-icon indigo" aria-hidden="true">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path><polyline points="17 8 12 3 7 8"></polyline><line x1="12" y1="3" x2="12" y2="15"></line></svg>
          </div>
          <div style="font-weight: 600; font-size: 0.94rem; color: var(--text-primary);">
            Drag &amp; drop a PDF here, or click to upload
          </div>
          <div style="font-size: 0.82rem; color: var(--text-secondary);">
            Saved securely in your workspace for instant viewing and syllabus extraction.
          </div>
          <input type="file" id="matQuickFileInput" accept=".pdf,application/pdf" style="display: none;" />
          <button type="button" class="btn btn-soft-blue btn-sm" id="matDropBrowseBtn" style="margin-top: 4px;">Choose PDF File</button>
        </div>
      </section>

      <section class="card">
        <div class="card-header">
          <div>
            <h3 class="card-title">Saved PDFs (${materials.length})</h3>
            <p class="card-subtitle">Search by filename or subject label</p>
          </div>
        </div>

        ${
          materials.length > 0
            ? `<div class="filter-toolbar">
                <div class="search-field">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="11" cy="11" r="8"></circle><line x1="21" y1="21" x2="16.65" y2="16.65"></line></svg>
                  <input type="search" id="matSearchInput" class="search-input" placeholder="Search PDFs or subjects..." value="${esc(matSearchQuery)}" aria-label="Search study materials" />
                </div>
                <div class="segmented-group" role="group" aria-label="Filter materials by type">
                  <button type="button" class="seg-btn ${matTypeFilter === "all" ? "active" : ""}" data-mat-filter="all">All</button>
                  <button type="button" class="seg-btn ${matTypeFilter === "syllabus" ? "active" : ""}" data-mat-filter="syllabus">Syllabus</button>
                  <button type="button" class="seg-btn ${matTypeFilter === "question_bank" ? "active" : ""}" data-mat-filter="question_bank">Question Bank</button>
                  <button type="button" class="seg-btn ${matTypeFilter === "pdf" ? "active" : ""}" data-mat-filter="pdf">General</button>
                </div>
              </div>`
            : ""
        }

        <div id="materialsListContainer"></div>
      </section>
    `;

    function renderMaterialsList() {
      const container = document.getElementById("materialsListContainer");
      if (!container) return;

      if (materials.length === 0) {
        container.innerHTML = `
          <div class="empty-state" style="padding: 28px;">
            <h4>No PDFs uploaded yet</h4>
            <p>Drop a PDF above or click <strong>+ Upload a PDF</strong> to build your study materials library.</p>
            <button type="button" class="btn btn-primary btn-sm" id="emptyUploadPdfBtn">+ Upload a PDF</button>
          </div>
        `;
        document.getElementById("emptyUploadPdfBtn")?.addEventListener("click", () => openUploadPdfModal(ctx));
        return;
      }

      const filtered = filterMaterials(materials, matSearchQuery, matTypeFilter);
      if (filtered.length === 0) {
        container.innerHTML = `
          <div class="empty-state" style="padding: 24px;">
            <h4>No matching PDFs</h4>
            <p>Try a different search keyword or document type filter.</p>
            <button type="button" class="btn btn-secondary btn-sm" id="resetMatFilterBtn">Reset Filters</button>
          </div>
        `;
        document.getElementById("resetMatFilterBtn")?.addEventListener("click", () => {
          matSearchQuery = "";
          matTypeFilter = "all";
          ctx.rerender();
        });
        return;
      }

      container.innerHTML = `
        <div class="compact-list">
          ${filtered
            .map(
              (m) => `
              <div class="compact-item">
                <div style="display: flex; align-items: center; gap: 12px; min-width: 0; flex: 1;">
                  <div class="stat-icon indigo" style="width: 36px; height: 36px;" aria-hidden="true">
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path><polyline points="14 2 14 8 20 8"></polyline></svg>
                  </div>
                  <div style="min-width: 0;">
                    <div style="font-weight: 600; font-size: 0.92rem; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;">${esc(m.filename)}</div>
                    <div class="meta-row" style="margin-top: 2px;">
                      <span>${esc(m.docTypeLabel || "PDF")}</span>
                      ${m.subjectName ? `<span class="meta-sep">·</span><span>${esc(m.subjectName)}</span>` : ""}
                      <span class="meta-sep">·</span>
                      <span class="tabular">${esc(formatDisplayDate(m.uploadedAt))}</span>
                    </div>
                  </div>
                </div>
                <div style="display: flex; gap: 8px; flex-shrink: 0;">
                  <button type="button" class="btn btn-soft-blue btn-sm" data-open-mat="${esc(m.id)}">Open PDF</button>
                  <button type="button" class="icon-btn delete" data-del-mat="${esc(m.id)}" title="Delete PDF" aria-label="Delete ${esc(m.filename)}">${TRASH_SVG}</button>
                </div>
              </div>`
            )
            .join("")}
        </div>
      `;

      container.querySelectorAll("[data-open-mat]").forEach((btn) => {
        btn.addEventListener("click", async () => {
          const m = materials.find((x) => x.id === btn.dataset.openMat);
          if (!m) return;
          const ok = await openMaterialFile(m);
          if (!ok) showToast("PDF blob not available locally.", "warning");
        });
      });

      container.querySelectorAll("[data-del-mat]").forEach((btn) => {
        btn.addEventListener("click", async () => {
          const m = materials.find((x) => x.id === btn.dataset.delMat);
          if (!m) return;
          await removeMaterialFile(m);
          await mutateState((s) => {
            s.materials = s.materials.filter((x) => x.id !== m.id);
          });
          showToast("PDF deleted.", "warning");
        });
      });
    }

    renderMaterialsList();

    document.getElementById("openUploadTopBtn")?.addEventListener("click", () => openUploadPdfModal(ctx));
    document.getElementById("openUploadPdfModalBtn")?.addEventListener("click", () => openUploadPdfModal(ctx));

    const dropZone = document.getElementById("matDropZone");
    const quickInput = document.getElementById("matQuickFileInput");
    document.getElementById("matDropBrowseBtn")?.addEventListener("click", () => quickInput?.click());

    quickInput?.addEventListener("change", async (e) => {
      const file = e.target.files?.[0];
      if (file) {
        try {
          await saveUploadedPdf(ctx, file);
        } catch (err) {
          showToast(err.message || "Could not upload PDF.", "warning");
        }
      }
    });

    dropZone?.addEventListener("dragover", (e) => {
      e.preventDefault();
      dropZone.classList.add("dragover");
    });
    dropZone?.addEventListener("dragleave", () => {
      dropZone.classList.remove("dragover");
    });
    dropZone?.addEventListener("drop", async (e) => {
      e.preventDefault();
      dropZone.classList.remove("dragover");
      const file = e.dataTransfer?.files?.[0];
      if (file && (file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf"))) {
        try {
          await saveUploadedPdf(ctx, file);
        } catch (err) {
          showToast(err.message || "Could not upload PDF.", "warning");
        }
      } else if (file) {
        showToast("Please drop a valid PDF file.", "warning");
      }
    });

    document.getElementById("matSearchInput")?.addEventListener("input", (e) => {
      matSearchQuery = e.target.value;
      renderMaterialsList();
    });

    root.querySelectorAll("[data-mat-filter]").forEach((btn) => {
      btn.addEventListener("click", () => {
        matTypeFilter = btn.dataset.matFilter;
        root.querySelectorAll("[data-mat-filter]").forEach((b) => b.classList.toggle("active", b === btn));
        renderMaterialsList();
      });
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
        <h3>AI Learning Prompt Ready</h3>
        <button type="button" class="icon-btn" id="mClose" aria-label="Close modal">✕</button>
      </div>
      <p style="font-size: 0.85rem; color: var(--text-secondary); margin-bottom: 10px;">
        Opened your study prompt for <strong>${esc(topic.name)}</strong> in a new tab. You can also copy the prompt below:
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
    openUploadPdfModal,
    renderSubjectsView,
    renderSubjectDetailView,
    renderModuleTopicsView,
    renderMaterialsView,
    launchChatGptForTopic
  };
})();
