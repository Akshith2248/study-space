/**
 * SemesterVerse – Guided Module-Wise Academic Preparation Workflows
 * Supports the 4 core Home options:
 *   1. qa        – Question & Answers
 *   2. topics    – Topics (adjustable depth, individual or module-wide PDF)
 *   3. revision  – Revision (Quick / Standard / Detailed)
 *   4. important – Important Questions (Strictly Part A & Part B, deduplicated)
 * Strict rule: Every option operates on ONE selected subject & ONE selected module only.
 */

window.StudySpace = window.StudySpace || {};

window.StudySpace.ViewsPrep = (() => {
  const { buildGeneratedPdfRecord, getSubjectStats } = window.StudySpace.Data;
  const { generateAcademicContentViaBackend } = window.StudySpace.AiService;
  const {
    verifyDocumentQuality,
    renderAcademicPreviewHtml,
    generateAcademicPdf
  } = window.StudySpace.PdfGenerator;

  const ACTIVITY_META = {
    qa: {
      title: "Question & Answers",
      subtitle: "Get complete marks-oriented answers from your university Question Bank.",
      accent: "blue"
    },
    topics: {
      title: "Topics",
      subtitle: "Understand module-wise concepts step by step with adjustable explanation depth.",
      accent: "purple"
    },
    revision: {
      title: "Revision",
      subtitle: "Definitions, concepts, formulas, algorithms, diagrams & differences for one module.",
      accent: "green"
    },
    important: {
      title: "Important Questions",
      subtitle: "Carefully selected, non-repeated Part A & Part B examination questions (Part C excluded).",
      accent: "indigo"
    }
  };

  let workflowState = {
    activity: "qa",
    subjectId: null,
    moduleId: null,
    // Q&A settings
    qaCategory: "All Parts",
    qaDetail: "Detailed explanation",
    // Topics settings
    topicChoice: "ALL",
    topicDepth: "Medium",
    // Revision settings
    revisionDepth: "Standard Revision",
    // Generated result
    loading: false,
    generatedDoc: null
  };

  function resetIfActivityChanged(activity, preSubjectId, preModuleId) {
    if (workflowState.activity !== activity) {
      workflowState.activity = activity;
      workflowState.subjectId = preSubjectId || null;
      workflowState.moduleId = preModuleId || null;
      workflowState.topicChoice = "ALL";
      workflowState.generatedDoc = null;
      workflowState.loading = false;
    } else {
      if (preSubjectId && workflowState.subjectId !== preSubjectId) {
        workflowState.subjectId = preSubjectId;
        workflowState.moduleId = preModuleId || null;
        workflowState.generatedDoc = null;
      }
      if (preModuleId && workflowState.moduleId !== preModuleId) {
        workflowState.moduleId = preModuleId;
        workflowState.generatedDoc = null;
      }
    }
  }

  function renderPrepView(root, ctx, activity, preSubjectId, preModuleId) {
    const safeActivity = ACTIVITY_META[activity] ? activity : "qa";
    resetIfActivityChanged(safeActivity, preSubjectId, preModuleId);

    const { state, esc, navigate, mutateState, showToast } = ctx;
    const subjects = state.subjects || [];
    const meta = ACTIVITY_META[safeActivity];

    // Validate selected subject & module still exist
    let selectedSubject = subjects.find((s) => s.id === workflowState.subjectId) || null;
    if (!selectedSubject && subjects.length === 1 && !workflowState.subjectId) {
      selectedSubject = subjects[0];
      workflowState.subjectId = selectedSubject.id;
    }
    const modules = selectedSubject?.modules || [];
    let selectedModule = modules.find((m) => m.id === workflowState.moduleId) || null;
    if (!selectedModule && workflowState.moduleId) {
      workflowState.moduleId = null;
    }

    const stepDone1 = Boolean(selectedSubject);
    const stepDone2 = Boolean(selectedModule);
    const stepDone4 = Boolean(workflowState.generatedDoc);

    root.innerHTML = `
      <div class="breadcrumb">
        <button type="button" id="prepBackHome">Home</button>
        <span>/</span>
        <span>${esc(meta.title)}</span>
      </div>

      <section class="sv-workflow-bar">
        <div>
          <h2 style="font-size: 1.35rem; font-weight: 800; color: var(--text-primary);">${esc(meta.title)}</h2>
        </div>
        <div style="display: flex; gap: 10px; flex-wrap: wrap;">
          <button type="button" class="btn btn-soft-blue" id="prepUploadMaterialBtn">+ Upload Materials</button>
          <button type="button" class="btn btn-secondary" id="prepSwitchHomeBtn">Home</button>
        </div>
      </section>

      <div class="sv-steps-pills">
        <span class="sv-step-pill ${stepDone1 ? "done" : "active"}">1. Subject</span>
        <span class="sv-step-pill ${stepDone2 ? "done" : stepDone1 ? "active" : ""}">2. Module</span>
        <span class="sv-step-pill ${stepDone4 ? "done" : stepDone2 ? "active" : ""}">3. Settings</span>
        <span class="sv-step-pill ${stepDone4 ? "active" : ""}">4. Preview &amp; PDF</span>
      </div>

      ${
        subjects.length === 0
          ? `<div class="card empty-state" style="padding: 32px;">
              <h4 style="margin-bottom: 14px;">No Subjects Yet</h4>
              <button type="button" class="btn btn-primary" id="emptyPrepAnalyzeBtn">Upload Study Material</button>
            </div>`
          : `
            <!-- STEP 1: SUBJECT SELECTION -->
            <section class="card" style="margin-bottom: 18px;">
              <div class="card-header">
                <h3 class="card-title">Step 1: Select Subject</h3>
                <span class="badge badge-purple">${subjects.length} Available</span>
              </div>
              <div class="sv-select-grid">
                ${subjects
                  .map((s) => {
                    const st = getSubjectStats(s);
                    const qCount = (state.questions || []).filter((q) => q.subjectId === s.id).length;
                    const active = selectedSubject?.id === s.id;
                    return `
                      <button type="button" class="sv-choice-card ${active ? "selected" : ""}" data-pick-subj="${esc(s.id)}">
                        <div class="sv-choice-title">${esc(s.name)}</div>
                        <div class="sv-choice-meta">${s.code ? `${esc(s.code)} • ` : ""}${st.totalModules} Module(s) • ${qCount} QB Questions</div>
                      </button>
                    `;
                  })
                  .join("")}
              </div>
            </section>

            <!-- STEP 2: STRICT SINGLE MODULE SELECTION -->
            ${
              selectedSubject
                ? `<section class="card" style="margin-bottom: 18px;">
                    <div class="card-header">
                      <div>
                        <h3 class="card-title">Step 2: Select Module</h3>
                      </div>
                      <span class="badge badge-blue">${modules.length} Module(s)</span>
                    </div>
                    ${
                      modules.length === 0
                        ? `<p style="font-size: 0.88rem; color: var(--text-secondary);">No modules found for ${esc(selectedSubject.name)}.</p>`
                        : `<div class="sv-select-grid">
                            ${modules
                              .map((m) => {
                                const mQs = (state.questions || []).filter(
                                  (q) => q.subjectId === selectedSubject.id && q.moduleId === m.id
                                );
                                const active = selectedModule?.id === m.id;
                                return `
                                  <button type="button" class="sv-choice-card ${active ? "selected" : ""}" data-pick-mod="${esc(m.id)}">
                                    <div class="sv-choice-title">${esc(m.name)}</div>
                                    <div class="sv-choice-meta">${(m.topics || []).length} Topics • ${mQs.length} QB Questions</div>
                                  </button>
                                `;
                              })
                              .join("")}
                          </div>`
                    }
                  </section>`
                : ""
            }

            <!-- STEP 3: ACTIVITY-SPECIFIC SETTINGS -->
            ${
              selectedSubject && selectedModule
                ? renderActivitySettingsCard(safeActivity, selectedSubject, selectedModule, state, esc)
                : ""
            }

            <!-- STEP 4: PREVIEW, QUALITY CHECK & DOWNLOAD -->
            ${
              workflowState.generatedDoc
                ? renderPreviewSection(workflowState.generatedDoc, esc)
                : ""
            }
          `
      }
    `;

    // Wire Navigation & Upload triggers
    document.getElementById("prepBackHome")?.addEventListener("click", () => navigate("home"));
    document.getElementById("prepSwitchHomeBtn")?.addEventListener("click", () => navigate("home"));

    const openMaterialFlow = () => {
      window.StudySpace.ViewsAcademic.openAnalyzeMaterialsModal(ctx, (savedSubject) => {
        if (savedSubject) {
          workflowState.subjectId = savedSubject.id;
          workflowState.moduleId = savedSubject.modules?.[0]?.id || null;
          workflowState.generatedDoc = null;
        }
        renderPrepView(root, ctx, safeActivity, workflowState.subjectId, workflowState.moduleId);
      });
    };

    document.getElementById("prepUploadMaterialBtn")?.addEventListener("click", openMaterialFlow);
    document.getElementById("emptyPrepAnalyzeBtn")?.addEventListener("click", openMaterialFlow);

    // Wire Subject cards
    root.querySelectorAll("[data-pick-subj]").forEach((btn) => {
      btn.addEventListener("click", () => {
        workflowState.subjectId = btn.dataset.pickSubj;
        workflowState.moduleId = null;
        workflowState.topicChoice = "ALL";
        workflowState.generatedDoc = null;
        renderPrepView(root, ctx, safeActivity);
      });
    });

    // Wire Single Module cards
    root.querySelectorAll("[data-pick-mod]").forEach((btn) => {
      btn.addEventListener("click", () => {
        workflowState.moduleId = btn.dataset.pickMod;
        workflowState.topicChoice = "ALL";
        workflowState.generatedDoc = null;
        renderPrepView(root, ctx, safeActivity);
      });
    });

    // Wire Activity Controls & Generation
    if (selectedSubject && selectedModule) {
      wireActivityControls(root, ctx, safeActivity, selectedSubject, selectedModule);
    }

    // Wire Preview & Download actions
    if (workflowState.generatedDoc) {
      document.getElementById("downloadGeneratedPdfBtn")?.addEventListener("click", async () => {
        const docData = workflowState.generatedDoc;
        generateAcademicPdf(docData);
        const record = buildGeneratedPdfRecord({
          activity: docData.activity,
          subjectName: docData.subjectName,
          subjectCode: docData.subjectCode,
          moduleNumber: selectedModule?.moduleNumber || "",
          moduleName: docData.moduleName,
          title: `${docData.subjectName} – ${docData.moduleName} (${META_SHORT(docData.activity)})`,
          depthLabel: docData.depth || "",
          categoryLabel: docData.category || "",
          contentPayload: docData
        });
        await mutateState((s) => {
          s.generatedPdfs = [record, ...(s.generatedPdfs || [])].slice(0, 30);
        });
        showToast("Professional A4 PDF downloaded & saved to My Recent Study Materials!");
      });
    }
  }

  function META_SHORT(act) {
    return ACTIVITY_META[act]?.title || "Study PDF";
  }

  function renderActivitySettingsCard(activity, subject, mod, state, esc) {
    const modQuestions = (state.questions || []).filter(
      (q) => q.subjectId === subject.id && q.moduleId === mod.id
    );
    const topics = mod.topics || [];

    if (activity === "qa") {
      return `
        <section class="card" style="margin-bottom: 18px;">
          <div class="card-header">
            <div>
              <h3 class="card-title">Step 3: Settings (${esc(mod.name)})</h3>
            </div>
            <span class="badge badge-blue">${modQuestions.length} Questions</span>
          </div>
          <div class="form-grid">
            <div class="form-group">
              <label for="qaCategorySel">Question Category</label>
              <select id="qaCategorySel" class="select-control">
                ${["All Parts", "Part A", "Part B", "Part C"]
                  .map((opt) => `<option value="${opt}" ${workflowState.qaCategory === opt ? "selected" : ""}>${opt}</option>`)
                  .join("")}
              </select>
            </div>
            <div class="form-group">
              <label for="qaDetailSel">Answer Detail Level</label>
              <select id="qaDetailSel" class="select-control">
                ${["Standard exam answer", "Detailed explanation"]
                  .map((opt) => `<option value="${opt}" ${workflowState.qaDetail === opt ? "selected" : ""}>${opt}</option>`)
                  .join("")}
              </select>
            </div>
          </div>
          <button type="button" class="btn btn-primary" id="generatePrepBtn" ${workflowState.loading ? "disabled" : ""}>
            ${workflowState.loading ? "Generating Answers..." : "Generate Answers & Preview PDF"}
          </button>
        </section>
      `;
    }

    if (activity === "topics") {
      return `
        <section class="card" style="margin-bottom: 18px;">
          <div class="card-header">
            <div>
              <h3 class="card-title">Step 3: Select Topic &amp; Depth (${esc(mod.name)})</h3>
            </div>
            <span class="badge badge-purple">${topics.length} Topics</span>
          </div>
          <div class="form-grid">
            <div class="form-group">
              <label for="topicChoiceSel">Topic Scope</label>
              <select id="topicChoiceSel" class="select-control">
                <option value="ALL" ${workflowState.topicChoice === "ALL" ? "selected" : ""}>All Topics in Selected Module (${topics.length})</option>
                ${topics
                  .map((t, i) => `<option value="${esc(t.id || t.name)}" ${workflowState.topicChoice === (t.id || t.name) ? "selected" : ""}>${i + 1}. ${esc(t.name)}</option>`)
                  .join("")}
              </select>
            </div>
            <div class="form-group">
              <label for="topicDepthSel">Explanation Depth</label>
              <select id="topicDepthSel" class="select-control">
                <option value="Basic" ${workflowState.topicDepth === "Basic" ? "selected" : ""}>Basic — Beginner-friendly explanation</option>
                <option value="Medium" ${workflowState.topicDepth === "Medium" ? "selected" : ""}>Medium — University-level detailed explanation</option>
                <option value="Advanced" ${workflowState.topicDepth === "Advanced" ? "selected" : ""}>Advanced — Deep technical &amp; practical applications</option>
              </select>
            </div>
          </div>
          <button type="button" class="btn btn-primary" id="generatePrepBtn" ${workflowState.loading ? "disabled" : ""}>
            ${workflowState.loading ? "Generating Topic Guide..." : "Generate Topics Guide & Preview PDF"}
          </button>
        </section>
      `;
    }

    if (activity === "revision") {
      return `
        <section class="card" style="margin-bottom: 18px;">
          <div class="card-header">
            <div>
              <h3 class="card-title">Step 3: Revision Depth (${esc(mod.name)})</h3>
            </div>
          </div>
          <div class="form-group" style="max-width: 420px;">
            <label for="revDepthSel">Select Revision Depth</label>
            <select id="revDepthSel" class="select-control">
              <option value="Quick Revision" ${workflowState.revisionDepth === "Quick Revision" ? "selected" : ""}>Quick Revision — High-yield concise exam points</option>
              <option value="Standard Revision" ${workflowState.revisionDepth === "Standard Revision" ? "selected" : ""}>Standard Revision — Balanced concepts, formulas &amp; diagrams</option>
              <option value="Detailed Revision" ${workflowState.revisionDepth === "Detailed Revision" ? "selected" : ""}>Detailed Revision — Complete pre-exam revision pack</option>
            </select>
          </div>
          <button type="button" class="btn btn-primary" id="generatePrepBtn" ${workflowState.loading ? "disabled" : ""}>
            ${workflowState.loading ? "Building Revision Notes..." : "Generate Module Revision & Preview PDF"}
          </button>
        </section>
      `;
    }

    // important
    const partABCount = modQuestions.filter((q) => !String(q.part || "").toUpperCase().includes("PART C")).length;
    return `
      <section class="card" style="margin-bottom: 18px;">
        <div class="card-header">
          <div>
            <h3 class="card-title">Step 3: Important Questions (${esc(mod.name)})</h3>
          </div>
          <span class="badge badge-green">Part A &amp; B Only (${partABCount})</span>
        </div>
        <button type="button" class="btn btn-primary" id="generatePrepBtn" ${workflowState.loading ? "disabled" : ""}>
          ${workflowState.loading ? "Filtering & Answering Important Questions..." : "Generate Important Questions & Preview PDF"}
        </button>
      </section>
    `;
  }

  function wireActivityControls(root, ctx, activity, subject, mod) {
    const { state, showToast } = ctx;

    document.getElementById("qaCategorySel")?.addEventListener("change", (e) => {
      workflowState.qaCategory = e.target.value;
    });
    document.getElementById("qaDetailSel")?.addEventListener("change", (e) => {
      workflowState.qaDetail = e.target.value;
    });
    document.getElementById("topicChoiceSel")?.addEventListener("change", (e) => {
      workflowState.topicChoice = e.target.value;
    });
    document.getElementById("topicDepthSel")?.addEventListener("change", (e) => {
      workflowState.topicDepth = e.target.value;
    });
    document.getElementById("revDepthSel")?.addEventListener("change", (e) => {
      workflowState.revisionDepth = e.target.value;
    });

    document.getElementById("generatePrepBtn")?.addEventListener("click", async () => {
      workflowState.loading = true;
      renderPrepView(root, ctx, activity);

      try {
        const modQuestions = (state.questions || []).filter(
          (q) => q.subjectId === subject.id && q.moduleId === mod.id
        );
        const payload = {
          activity,
          subjectName: subject.name,
          subjectCode: subject.code || "",
          module: {
            id: mod.id,
            moduleNumber: mod.moduleNumber || "",
            name: mod.name,
            topics: mod.topics || [],
            formulas: mod.formulas || [],
            algorithms: mod.algorithms || [],
            diagrams: mod.diagrams || [],
            rawExcerpt: mod.rawExcerpt || ""
          },
          questions: modQuestions,
          category: workflowState.qaCategory,
          detailLevel: workflowState.qaDetail,
          topicId: workflowState.topicChoice,
          depth: activity === "topics" ? workflowState.topicDepth : workflowState.revisionDepth
        };

        const generated = await generateAcademicContentViaBackend(payload);
        generated.activity = activity;
        generated.subjectName = generated.subjectName || subject.name;
        generated.subjectCode = subject.code || "";
        generated.moduleName = generated.moduleName || mod.name;
        workflowState.generatedDoc = generated;
        showToast("Content generated! Review quality checks & preview below.");
      } catch (err) {
        showToast(err.message || "Could not generate academic content.", "warning");
      } finally {
        workflowState.loading = false;
        renderPrepView(root, ctx, activity);
      }
    });
  }

  function renderPreviewSection(docData, esc) {
    const qc = verifyDocumentQuality(docData);
    return `
      <section class="card">
        <div class="card-header" style="margin-bottom: 14px;">
          <div>
            <h3 class="card-title">Step 4: Preview &amp; PDF Download</h3>
          </div>
          <button type="button" class="btn btn-primary" id="downloadGeneratedPdfBtn">Download A4 PDF</button>
        </div>

        <div class="sv-quality-bar">
          <div style="display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 8px;">
            <strong style="font-size: 0.88rem;">Pre-Download Quality Verification</strong>
            <span class="badge ${qc.passed ? "badge-green" : "badge-medium"}">${qc.passed ? "All Checks Passed" : "Review Warnings"}</span>
          </div>
          <div class="sv-quality-grid">
            ${qc.checks
              .map(
                (c) => `
              <div class="sv-quality-item">
                <div style="font-weight: 700; color: ${c.ok ? "var(--green-accent)" : "var(--yellow-accent)"};">
                  ${c.ok ? "✓" : "!"} ${esc(c.label)}
                </div>
                <div style="color: var(--text-secondary); margin-top: 2px;">${esc(c.detail)}</div>
              </div>`
              )
              .join("")}
          </div>
        </div>

        ${renderAcademicPreviewHtml(docData, esc)}
      </section>
    `;
  }

  function openPreviewModal(docData, ctx) {
    const { openModal, closeModal, showToast, esc } = ctx;
    const qc = verifyDocumentQuality(docData);
    openModal(`
      <div class="modal-header">
        <div>
          <h3>${esc(docData.subjectName || "Subject")} — ${esc(docData.moduleName || "Module")}</h3>
          <p style="font-size: 0.8rem; color: var(--text-secondary);">${qc.passed ? "Quality verified" : "Check notices below"}</p>
        </div>
        <button type="button" class="icon-btn" id="pvClose">✕</button>
      </div>
      <div style="max-height: 62vh; overflow-y: auto; padding-right: 4px;">
        ${renderAcademicPreviewHtml(docData, esc)}
      </div>
      <div class="modal-actions">
        <button type="button" class="btn btn-secondary" id="pvCancel">Close</button>
        <button type="button" class="btn btn-primary" id="pvDownload">Download A4 PDF</button>
      </div>
    `);
    document.getElementById("pvClose").onclick = closeModal;
    document.getElementById("pvCancel").onclick = closeModal;
    document.getElementById("pvDownload").onclick = () => {
      generateAcademicPdf(docData);
      showToast("A4 PDF downloaded!");
    };
  }

  return {
    renderPrepView,
    openPreviewModal
  };
})();
