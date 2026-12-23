/**
 * SemesterVerse – Guided Module-Wise Academic Preparation Workflows
 * Priority Focus: Smart Question Bank Analysis & AI Answer Generation (qa)
 * Also supports: topics, revision, important (strictly single-module isolated).
 */

window.StudySpace = window.StudySpace || {};

window.StudySpace.ViewsPrep = (() => {
  const { buildGeneratedPdfRecord, getSubjectStats } = window.StudySpace.Data;
  const {
    generateAcademicContentViaBackend,
    generateQaQuestionsBatch,
    validateQaAnswer
  } = window.StudySpace.AiService;
  const {
    verifyDocumentQuality,
    renderAcademicPreviewHtml,
    generateAcademicPdf,
    generateCompleteSubjectQaPdf
  } = window.StudySpace.PdfGenerator;

  const ACTIVITY_META = {
    qa: { title: "Question & Answers" },
    topics: { title: "Topics" },
    revision: { title: "Revision" },
    important: { title: "Important Questions" }
  };

  let workflowState = {
    activity: "qa",
    subjectId: null,
    moduleId: null,
    qaCategory: "All Parts",
    qaDetail: "Detailed explanation",
    codingLanguage: "C",
    selectedQIds: new Set(),
    failedQIds: new Set(),
    failedMessages: {},
    batchProgress: null, // { done, total, currentLabel }
    topicChoice: "ALL",
    topicDepth: "Medium",
    revisionDepth: "Standard Revision",
    loading: false,
    generatedDoc: null
  };

  function resetIfActivityChanged(activity, preSubjectId, preModuleId) {
    if (workflowState.activity !== activity) {
      workflowState.activity = activity;
      workflowState.subjectId = preSubjectId || null;
      workflowState.moduleId = preModuleId || null;
      workflowState.selectedQIds = new Set();
      workflowState.failedQIds = new Set();
      workflowState.failedMessages = {};
      workflowState.batchProgress = null;
      workflowState.topicChoice = "ALL";
      workflowState.generatedDoc = null;
      workflowState.loading = false;
    } else {
      if (preSubjectId && workflowState.subjectId !== preSubjectId) {
        workflowState.subjectId = preSubjectId;
        workflowState.moduleId = preModuleId || null;
        workflowState.selectedQIds = new Set();
        workflowState.failedQIds = new Set();
        workflowState.generatedDoc = null;
      }
      if (preModuleId && workflowState.moduleId !== preModuleId) {
        workflowState.moduleId = preModuleId;
        workflowState.selectedQIds = new Set();
        workflowState.failedQIds = new Set();
        workflowState.generatedDoc = null;
      }
    }
  }

  function getByokButtonLabel(profile) {
    const KV = window.StudySpace.KeyVault;
    if (!KV) return "AI Settings";
    const meta = KV.getKeyMeta(profile?.uid);
    if (meta.status === "connected") return `Gemini: ${meta.model}`;
    if (meta.hasKey) return `Gemini Key (${meta.maskedKey})`;
    return "Set Gemini API Key";
  }

  function renderPrepView(root, ctx, activity, preSubjectId, preModuleId) {
    const safeActivity = ACTIVITY_META[activity] ? activity : "qa";
    resetIfActivityChanged(safeActivity, preSubjectId, preModuleId);

    const { profile, state, esc, navigate, mutateState, showToast } = ctx;
    const subjects = state.subjects || [];
    const meta = ACTIVITY_META[safeActivity];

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
          ${
            safeActivity === "qa"
              ? `<button type="button" class="btn btn-secondary btn-sm" id="prepAiSettingsBtn">${esc(getByokButtonLabel(profile))}</button>`
              : ""
          }
          <button type="button" class="btn btn-soft-blue" id="prepUploadMaterialBtn">+ Upload Materials</button>
          <button type="button" class="btn btn-secondary" id="prepSwitchHomeBtn">Home</button>
        </div>
      </section>

      <div class="sv-steps-pills">
        <span class="sv-step-pill ${stepDone1 ? "done" : "active"}">1. Subject</span>
        <span class="sv-step-pill ${stepDone2 ? "done" : stepDone1 ? "active" : ""}">2. Module</span>
        <span class="sv-step-pill ${stepDone4 ? "done" : stepDone2 ? "active" : ""}">3. Generate</span>
        <span class="sv-step-pill ${stepDone4 ? "active" : ""}">4. Preview &amp; PDF</span>
      </div>

      ${
        subjects.length === 0
          ? `<div class="card empty-state" style="padding: 32px;">
              <h4 style="margin-bottom: 14px;">No Subjects Yet</h4>
              <button type="button" class="btn btn-primary" id="emptyPrepAnalyzeBtn">Upload Question Bank</button>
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
                        <div class="sv-choice-meta">${s.code ? `${esc(s.code)} • ` : ""}${st.totalModules} Module(s) • ${qCount} Questions</div>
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
                                const doneQs = mQs.filter((q) => Boolean(q.answerResult)).length;
                                const active = selectedModule?.id === m.id;
                                return `
                                  <button type="button" class="sv-choice-card ${active ? "selected" : ""}" data-pick-mod="${esc(m.id)}">
                                    <div class="sv-choice-title">${esc(m.name)}</div>
                                    <div class="sv-choice-meta">${mQs.length} Questions${doneQs ? ` • ${doneQs} Answered` : ""} • ${(m.topics || []).length} Topics</div>
                                  </button>
                                `;
                              })
                              .join("")}
                          </div>`
                    }
                  </section>`
                : ""
            }

            <!-- STEP 3: ACTIVITY-SPECIFIC WORKSPACE -->
            ${
              selectedSubject && selectedModule
                ? renderActivitySettingsCard(safeActivity, selectedSubject, selectedModule, state, esc)
                : ""
            }

            <!-- STEP 4: PREVIEW & PDF DOWNLOAD -->
            ${
              workflowState.generatedDoc
                ? renderPreviewSection(workflowState.generatedDoc, selectedSubject, esc)
                : ""
            }
          `
      }
    `;

    // Wire Navigation & Upload triggers
    document.getElementById("prepBackHome")?.addEventListener("click", () => navigate("home"));
    document.getElementById("prepSwitchHomeBtn")?.addEventListener("click", () => navigate("home"));
    document.getElementById("prepAiSettingsBtn")?.addEventListener("click", () => {
      window.StudySpace.ViewsPlanner.openAiSettingsModal(ctx, () => {
        renderPrepView(root, ctx, safeActivity);
      });
    });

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
        workflowState.selectedQIds = new Set();
        workflowState.failedQIds = new Set();
        workflowState.topicChoice = "ALL";
        workflowState.generatedDoc = null;
        renderPrepView(root, ctx, safeActivity);
      });
    });

    // Wire Single Module cards
    root.querySelectorAll("[data-pick-mod]").forEach((btn) => {
      btn.addEventListener("click", () => {
        workflowState.moduleId = btn.dataset.pickMod;
        workflowState.selectedQIds = new Set();
        workflowState.failedQIds = new Set();
        workflowState.topicChoice = "ALL";
        workflowState.generatedDoc = null;
        renderPrepView(root, ctx, safeActivity);
      });
    });

    if (selectedSubject && selectedModule) {
      wireActivityControls(root, ctx, safeActivity, selectedSubject, selectedModule);
    }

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
        showToast("A4 PDF downloaded & saved to My PDFs!");
      });

      document.getElementById("downloadFullSubjectQaBtn")?.addEventListener("click", () => {
        if (!selectedSubject) return;
        const moduleSections = (selectedSubject.modules || [])
          .map((m) => {
            const mQs = (state.questions || []).filter(
              (q) => q.subjectId === selectedSubject.id && q.moduleId === m.id && q.answerResult
            );
            return {
              moduleName: m.name,
              items: mQs.map((q) => q.answerResult)
            };
          })
          .filter((sec) => sec.items.length > 0);

        if (!moduleSections.length) {
          showToast("Generate answers for at least one module first.", "warning");
          return;
        }
        generateCompleteSubjectQaPdf({
          subjectName: selectedSubject.name,
          subjectCode: selectedSubject.code || "",
          moduleSections
        });
        showToast(`Complete Q&A PDF exported (${moduleSections.length} module(s))!`);
      });
    }
  }

  function META_SHORT(act) {
    return ACTIVITY_META[act]?.title || "Study PDF";
  }

  function buildModuleDocFromSavedQuestions(subject, mod, qs) {
    const answeredItems = qs.filter((q) => Boolean(q.answerResult)).map((q) => q.answerResult);
    return {
      activity: "qa",
      subjectName: subject.name,
      subjectCode: subject.code || "",
      moduleName: mod.name,
      category: workflowState.qaCategory,
      detailLevel: workflowState.qaDetail,
      items: answeredItems
    };
  }

  function renderActivitySettingsCard(activity, subject, mod, state, esc) {
    const modQuestions = (state.questions || []).filter(
      (q) => q.subjectId === subject.id && q.moduleId === mod.id
    );
    const topics = mod.topics || [];

    if (activity === "qa") {
      const cat = workflowState.qaCategory;
      const filteredQs = modQuestions.filter(
        (q) => cat === "All Parts" || String(q.part || "").toLowerCase() === cat.toLowerCase()
      );
      const answeredCount = filteredQs.filter((q) => Boolean(q.answerResult)).length;
      const failedCount = filteredQs.filter((q) => workflowState.failedQIds.has(q.id)).length;
      const selectedCount = filteredQs.filter((q) => workflowState.selectedQIds.has(q.id)).length;
      const bp = workflowState.batchProgress;
      const bpPct = bp && bp.total ? Math.round((bp.done / bp.total) * 100) : 0;

      return `
        <section class="card" style="margin-bottom: 18px;">
          <div class="card-header">
            <div>
              <h3 class="card-title">Step 3: ${esc(mod.name)} — Questions (${filteredQs.length})</h3>
            </div>
            <span class="badge badge-green">${answeredCount} / ${filteredQs.length} Answered</span>
          </div>

          <div class="form-grid" style="grid-template-columns: repeat(3, minmax(0, 1fr));">
            <div class="form-group">
              <label for="qaCategorySel">Category</label>
              <select id="qaCategorySel" class="select-control">
                ${["All Parts", "Part A", "Part B", "Part C"]
                  .map((opt) => `<option value="${opt}" ${workflowState.qaCategory === opt ? "selected" : ""}>${opt}</option>`)
                  .join("")}
              </select>
            </div>
            <div class="form-group">
              <label for="qaDetailSel">Answer Style</label>
              <select id="qaDetailSel" class="select-control">
                ${["Detailed explanation", "Standard exam answer"]
                  .map((opt) => `<option value="${opt}" ${workflowState.qaDetail === opt ? "selected" : ""}>${opt}</option>`)
                  .join("")}
              </select>
            </div>
            <div class="form-group">
              <label for="qaCodingLangSel">Coding Language (if code needed)</label>
              <select id="qaCodingLangSel" class="select-control">
                ${["C", "Python", "Java", "C++"]
                  .map((lang) => `<option value="${lang}" ${workflowState.codingLanguage === lang ? "selected" : ""}>${lang}</option>`)
                  .join("")}
              </select>
            </div>
          </div>

          ${
            bp
              ? `<div class="sv-progress-wrap">
                  <div style="display: flex; justify-content: space-between; font-size: 0.82rem; font-weight: 700; margin-bottom: 6px;">
                    <span>${esc(bp.currentLabel || "Generating answers...")}</span>
                    <span>${bp.done} / ${bp.total} (${bpPct}%)</span>
                  </div>
                  <div class="progress-bar-track"><div class="progress-bar-fill purple" style="width: ${bpPct}%;"></div></div>
                </div>`
              : ""
          }

          ${
            filteredQs.length === 0
              ? `<div class="empty-state" style="padding: 20px;">
                  <h4>No Questions Found in ${esc(mod.name)} (${esc(cat)})</h4>
                  <button type="button" class="btn btn-primary btn-sm" id="qaEmptyUploadBtn" style="margin-top: 10px;">Upload Question Bank PDF</button>
                </div>`
              : `
                <div style="display: flex; gap: 8px; flex-wrap: wrap; margin-bottom: 14px;">
                  <button type="button" class="btn btn-primary" id="qaGenModuleBtn" ${workflowState.loading ? "disabled" : ""}>
                    ${workflowState.loading ? "Generating..." : "Generate Whole Module"}
                  </button>
                  <button type="button" class="btn btn-secondary" id="qaGenSelectedBtn" ${workflowState.loading || selectedCount === 0 ? "disabled" : ""}>
                    Generate Selected (${selectedCount})
                  </button>
                  ${
                    failedCount > 0
                      ? `<button type="button" class="btn btn-danger btn-sm" id="qaRetryFailedBtn" ${workflowState.loading ? "disabled" : ""}>Retry Failed (${failedCount})</button>`
                      : ""
                  }
                  ${
                    answeredCount > 0
                      ? `<button type="button" class="btn btn-secondary" id="qaPreviewModuleBtn">Preview Module PDF (${answeredCount})</button>`
                      : ""
                  }
                </div>

                <div class="sv-qa-list">
                  ${filteredQs
                    .map((q, idx) => {
                      const qNum = q.originalNumber || `Q${idx + 1}`;
                      const isDone = Boolean(q.answerResult);
                      const isFail = workflowState.failedQIds.has(q.id);
                      const val = q.answerResult?.validation;
                      const statusBadge = isFail
                        ? `<span class="badge badge-high">Failed</span>`
                        : isDone
                        ? val && !val.passed
                          ? `<span class="badge badge-medium" title="${esc((val.issues || []).join("; "))}">Flagged Review</span>`
                          : `<span class="badge badge-green">Generated</span>`
                        : `<span class="badge badge-neutral">Pending</span>`;

                      return `
                        <div class="sv-qa-row">
                          <label class="sv-qa-check">
                            <input type="checkbox" class="qa-q-chk" value="${esc(q.id)}" ${workflowState.selectedQIds.has(q.id) ? "checked" : ""} />
                          </label>
                          <div class="sv-qa-main">
                            <div class="sv-qa-meta">
                              <strong>${esc(qNum)}</strong>
                              <span class="badge badge-blue">${esc(q.marks || "5M")}</span>
                              <span class="badge badge-purple">${esc(q.part || "Part B")}</span>
                              ${q.duplicateOf ? `<span class="badge badge-medium">Refer to ${esc(q.duplicateOf)}</span>` : ""}
                              ${statusBadge}
                            </div>
                            <div class="sv-qa-text">${esc(q.question)}</div>
                            ${isFail && workflowState.failedMessages[q.id] ? `<div style="font-size: 0.76rem; color: var(--red-accent); margin-top: 3px;">${esc(workflowState.failedMessages[q.id])}</div>` : ""}
                            ${val && !val.passed ? `<div style="font-size: 0.76rem; color: var(--yellow-accent); margin-top: 3px;">Validation: ${esc((val.issues || []).join("; "))}</div>` : ""}
                          </div>
                          <div class="sv-qa-actions">
                            <button type="button" class="btn btn-secondary btn-sm" data-qa-single="${esc(q.id)}" ${workflowState.loading ? "disabled" : ""}>
                              ${isFail ? "Retry" : isDone ? "Regenerate" : "Generate"}
                            </button>
                          </div>
                        </div>`;
                    })
                    .join("")}
                </div>
              `
          }
        </section>
      `;
    }

    if (activity === "topics") {
      return `
        <section class="card" style="margin-bottom: 18px;">
          <div class="card-header">
            <div><h3 class="card-title">Step 3: Select Topic &amp; Depth (${esc(mod.name)})</h3></div>
            <span class="badge badge-purple">${topics.length} Topics</span>
          </div>
          <div class="form-grid">
            <div class="form-group">
              <label for="topicChoiceSel">Topic Scope</label>
              <select id="topicChoiceSel" class="select-control">
                <option value="ALL" ${workflowState.topicChoice === "ALL" ? "selected" : ""}>All Topics in Module (${topics.length})</option>
                ${topics
                  .map((t, i) => `<option value="${esc(t.id || t.name)}" ${workflowState.topicChoice === (t.id || t.name) ? "selected" : ""}>${i + 1}. ${esc(t.name)}</option>`)
                  .join("")}
              </select>
            </div>
            <div class="form-group">
              <label for="topicDepthSel">Explanation Depth</label>
              <select id="topicDepthSel" class="select-control">
                <option value="Basic" ${workflowState.topicDepth === "Basic" ? "selected" : ""}>Basic</option>
                <option value="Medium" ${workflowState.topicDepth === "Medium" ? "selected" : ""}>Medium</option>
                <option value="Advanced" ${workflowState.topicDepth === "Advanced" ? "selected" : ""}>Advanced</option>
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
          <div class="card-header"><h3 class="card-title">Step 3: Revision Depth (${esc(mod.name)})</h3></div>
          <div class="form-group" style="max-width: 420px;">
            <label for="revDepthSel">Revision Depth</label>
            <select id="revDepthSel" class="select-control">
              <option value="Quick Revision" ${workflowState.revisionDepth === "Quick Revision" ? "selected" : ""}>Quick Revision</option>
              <option value="Standard Revision" ${workflowState.revisionDepth === "Standard Revision" ? "selected" : ""}>Standard Revision</option>
              <option value="Detailed Revision" ${workflowState.revisionDepth === "Detailed Revision" ? "selected" : ""}>Detailed Revision</option>
            </select>
          </div>
          <button type="button" class="btn btn-primary" id="generatePrepBtn" ${workflowState.loading ? "disabled" : ""}>
            ${workflowState.loading ? "Building Revision Notes..." : "Generate Revision & Preview PDF"}
          </button>
        </section>
      `;
    }

    const partABCount = modQuestions.filter((q) => !String(q.part || "").toUpperCase().includes("PART C")).length;
    return `
      <section class="card" style="margin-bottom: 18px;">
        <div class="card-header">
          <h3 class="card-title">Step 3: Important Questions (${esc(mod.name)})</h3>
          <span class="badge badge-green">Part A &amp; B Only (${partABCount})</span>
        </div>
        <button type="button" class="btn btn-primary" id="generatePrepBtn" ${workflowState.loading ? "disabled" : ""}>
          ${workflowState.loading ? "Generating Important Questions..." : "Generate Important Questions & Preview PDF"}
        </button>
      </section>
    `;
  }

  async function runQaBatchGeneration(root, ctx, subject, mod, targetQuestions) {
    const { profile, state, mutateState, showToast } = ctx;
    if (!targetQuestions.length) return;

    // Validate BYOK key if one is saved (check non-empty decryption before starting batch)
    const KV = window.StudySpace.KeyVault;
    if (KV) {
      const meta = KV.getKeyMeta(profile.uid);
      if (meta.hasKey) {
        const plain = await KV.getDecryptedGeminiKey(profile.uid);
        if (!plain) {
          showToast("Saved Gemini API key could not be decrypted. Re-enter it in AI Settings.", "warning");
          return;
        }
      }
    }

    const modAllQuestions = (state.questions || []).filter(
      (q) => q.subjectId === subject.id && q.moduleId === mod.id
    );

    // Ensure canonical duplicate targets referenced by targetQuestions are also included if unanswered
    const batchList = [];
    const seenIds = new Set();
    for (const q of targetQuestions) {
      if (q.duplicateOf) {
        const canonical = modAllQuestions.find(
          (mq) => String(mq.originalNumber || "").toLowerCase() === String(q.duplicateOf).toLowerCase()
        );
        if (canonical && !canonical.answerResult && !seenIds.has(canonical.id)) {
          seenIds.add(canonical.id);
          batchList.push(canonical);
        }
      }
      if (!seenIds.has(q.id)) {
        seenIds.add(q.id);
        batchList.push(q);
      }
    }

    workflowState.loading = true;
    workflowState.batchProgress = { done: 0, total: batchList.length, currentLabel: "Preparing batch..." };
    renderPrepView(root, ctx, "qa");

    const BATCH_SIZE = 3;
    let successCount = 0;

    for (let start = 0; start < batchList.length; start += BATCH_SIZE) {
      const chunk = batchList.slice(start, start + BATCH_SIZE);
      workflowState.batchProgress = {
        done: start,
        total: batchList.length,
        currentLabel: `Generating ${chunk.map((c) => c.originalNumber || "Q").join(", ")}...`
      };
      renderPrepView(root, ctx, "qa");

      try {
        const res = await generateQaQuestionsBatch({
          uid: profile.uid,
          subjectName: subject.name,
          module: {
            id: mod.id,
            moduleNumber: mod.moduleNumber || "",
            name: mod.name,
            topics: mod.topics || [],
            rawExcerpt: mod.rawExcerpt || ""
          },
          questions: chunk,
          detailLevel: workflowState.qaDetail,
          codingLanguage: workflowState.codingLanguage,
          useByok: true
        });

        await mutateState((s) => {
          chunk.forEach((origQ, idx) => {
            const stQ = (s.questions || []).find((x) => x.id === origQ.id);
            const genItem = res.items?.[idx];
            if (stQ && genItem) {
              genItem.validation = validateQaAnswer(origQ, genItem, modAllQuestions);
              stQ.answerResult = genItem;
              workflowState.failedQIds.delete(origQ.id);
              delete workflowState.failedMessages[origQ.id];
              successCount += 1;
            }
          });
        });
      } catch (err) {
        chunk.forEach((q) => {
          workflowState.failedQIds.add(q.id);
          workflowState.failedMessages[q.id] = err.message || "Generation failed";
        });
      }
    }

    const updatedModQs = (state.questions || []).filter(
      (q) =>
        q.subjectId === subject.id &&
        q.moduleId === mod.id &&
        (workflowState.qaCategory === "All Parts" || String(q.part || "").toLowerCase() === workflowState.qaCategory.toLowerCase())
    );
    workflowState.loading = false;
    workflowState.batchProgress = null;
    if (successCount > 0) {
      workflowState.generatedDoc = buildModuleDocFromSavedQuestions(subject, mod, updatedModQs);
      showToast(`Generated ${successCount} answer(s)! Review preview & download PDF below.`);
    } else {
      showToast("Generation failed for selected questions. Check AI Settings or retry failed items.", "warning");
    }
    renderPrepView(root, ctx, "qa");
  }

  function wireActivityControls(root, ctx, activity, subject, mod) {
    const { state, showToast } = ctx;

    if (activity === "qa") {
      document.getElementById("qaCategorySel")?.addEventListener("change", (e) => {
        workflowState.qaCategory = e.target.value;
        workflowState.generatedDoc = null;
        renderPrepView(root, ctx, "qa");
      });
      document.getElementById("qaDetailSel")?.addEventListener("change", (e) => {
        workflowState.qaDetail = e.target.value;
      });
      document.getElementById("qaCodingLangSel")?.addEventListener("change", (e) => {
        workflowState.codingLanguage = e.target.value;
      });
      document.getElementById("qaEmptyUploadBtn")?.addEventListener("click", () => {
        window.StudySpace.ViewsAcademic.openAnalyzeMaterialsModal(ctx);
      });

      const getFilteredModQuestions = () =>
        (state.questions || []).filter(
          (q) =>
            q.subjectId === subject.id &&
            q.moduleId === mod.id &&
            (workflowState.qaCategory === "All Parts" || String(q.part || "").toLowerCase() === workflowState.qaCategory.toLowerCase())
        );

      root.querySelectorAll(".qa-q-chk").forEach((chk) => {
        chk.addEventListener("change", () => {
          if (chk.checked) workflowState.selectedQIds.add(chk.value);
          else workflowState.selectedQIds.delete(chk.value);
          const selBtn = document.getElementById("qaGenSelectedBtn");
          if (selBtn) {
            const cnt = getFilteredModQuestions().filter((q) => workflowState.selectedQIds.has(q.id)).length;
            selBtn.textContent = `Generate Selected (${cnt})`;
            selBtn.disabled = cnt === 0 || workflowState.loading;
          }
        });
      });

      document.getElementById("qaGenModuleBtn")?.addEventListener("click", () => {
        const allFiltered = getFilteredModQuestions();
        const pending = allFiltered.filter((q) => !q.answerResult || workflowState.failedQIds.has(q.id));
        const target = pending.length ? pending : allFiltered;
        runQaBatchGeneration(root, ctx, subject, mod, target);
      });

      document.getElementById("qaGenSelectedBtn")?.addEventListener("click", () => {
        const chosen = getFilteredModQuestions().filter((q) => workflowState.selectedQIds.has(q.id));
        runQaBatchGeneration(root, ctx, subject, mod, chosen);
      });

      document.getElementById("qaRetryFailedBtn")?.addEventListener("click", () => {
        const failed = getFilteredModQuestions().filter((q) => workflowState.failedQIds.has(q.id));
        runQaBatchGeneration(root, ctx, subject, mod, failed);
      });

      document.getElementById("qaPreviewModuleBtn")?.addEventListener("click", () => {
        const allFiltered = getFilteredModQuestions();
        workflowState.generatedDoc = buildModuleDocFromSavedQuestions(subject, mod, allFiltered);
        renderPrepView(root, ctx, "qa");
      });

      root.querySelectorAll("[data-qa-single]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const q = getFilteredModQuestions().find((x) => x.id === btn.dataset.qaSingle);
          if (q) runQaBatchGeneration(root, ctx, subject, mod, [q]);
        });
      });
      return;
    }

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
          topicId: workflowState.topicChoice,
          depth: activity === "topics" ? workflowState.topicDepth : workflowState.revisionDepth
        };

        const generated = await generateAcademicContentViaBackend(payload);
        generated.activity = activity;
        generated.subjectName = generated.subjectName || subject.name;
        generated.subjectCode = subject.code || "";
        generated.moduleName = generated.moduleName || mod.name;
        workflowState.generatedDoc = generated;
        showToast("Content generated! Review preview below.");
      } catch (err) {
        showToast(err.message || "Could not generate academic content.", "warning");
      } finally {
        workflowState.loading = false;
        renderPrepView(root, ctx, activity);
      }
    });
  }

  function renderPreviewSection(docData, selectedSubject, esc) {
    const qc = verifyDocumentQuality(docData);
    return `
      <section class="card">
        <div class="card-header" style="margin-bottom: 14px;">
          <div>
            <h3 class="card-title">Step 4: Preview &amp; PDF Download</h3>
          </div>
          <div style="display: flex; gap: 8px; flex-wrap: wrap;">
            <button type="button" class="btn btn-primary" id="downloadGeneratedPdfBtn">Download Module PDF</button>
            ${
              docData.activity === "qa" && selectedSubject && (selectedSubject.modules || []).length > 1
                ? `<button type="button" class="btn btn-secondary" id="downloadFullSubjectQaBtn">Download Complete Subject PDF</button>`
                : ""
            }
          </div>
        </div>

        <div class="sv-quality-bar">
          <div style="display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 8px;">
            <strong style="font-size: 0.88rem;">Quality Verification</strong>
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
