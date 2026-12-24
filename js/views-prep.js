/**
 * SemesterVerse – Guided Module-Wise Academic Preparation Workflows
 * Priority Focus: Smart Question Bank Analysis & Real Gemini Answer Generation (qa)
 * Enforces:
 *  - No placeholder/fake answers (every Q&A answer comes from a real validated Gemini call or same-module duplicate ref).
 *  - Incomplete ("Needs Review") questions are blocked from generation until verified/edited by the student.
 *  - Individual question-level Gemini requests with controlled spacing, live 5-state status badges,
 *    skip-already-generated optimization, and retry-failed-only controls.
 *  - Single Complete Module PDF (and Complete Subject PDF) assembly.
 */

window.StudySpace = window.StudySpace || {};

window.StudySpace.ViewsPrep = (() => {
  const { buildGeneratedPdfRecord, getSubjectStats } = window.StudySpace.Data;
  const {
    assessQuestionCompleteness,
    generateAcademicContentViaBackend,
    generateSingleQaQuestionWithByok,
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

  const PART_SELECTION_OPTIONS = [
    { value: "All Parts", label: "All Parts (A + B + C)" },
    { value: "Part A", label: "Part A" },
    { value: "Part B", label: "Part B" },
    { value: "Part C", label: "Part C" },
    { value: "Part A + Part B", label: "Part A + Part B" },
    { value: "Part A + Part C", label: "Part A + Part C" },
    { value: "Part B + Part C", label: "Part B + Part C" }
  ];

  function resolveSelectedParts(selection) {
    const sel = String(selection || "All Parts").trim();
    if (sel === "All Parts") return ["Part A", "Part B", "Part C"];
    const out = [];
    if (sel.includes("Part A")) out.push("Part A");
    if (sel.includes("Part B")) out.push("Part B");
    if (sel.includes("Part C")) out.push("Part C");
    return out.length ? out : ["Part A", "Part B", "Part C"];
  }

  function isPartSelected(questionPart, selection) {
    const norm = String(questionPart || "Part B").trim().toLowerCase();
    return resolveSelectedParts(selection).some((p) => p.toLowerCase() === norm);
  }

  let workflowState = {
    activity: "qa",
    subjectId: null,
    moduleId: null,
    qaCategory: "All Parts",
    qaDetail: "Detailed explanation",
    includeCode: "No",
    codingLanguage: "C",
    selectedQIds: new Set(),
    generatingQIds: new Set(),
    failedQIds: new Set(),
    failedMessages: {},
    batchProgress: null,
    batchError: "",
    streamPreview: "",
    stopRequested: false,
    abortController: null,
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
      workflowState.generatingQIds = new Set();
      workflowState.failedQIds = new Set();
      workflowState.failedMessages = {};
      workflowState.batchProgress = null;
      workflowState.batchError = "";
      workflowState.streamPreview = "";
      workflowState.stopRequested = false;
      workflowState.abortController = null;
      workflowState.topicChoice = "ALL";
      workflowState.generatedDoc = null;
      workflowState.loading = false;
    } else {
      if (preSubjectId && workflowState.subjectId !== preSubjectId) {
        workflowState.subjectId = preSubjectId;
        workflowState.moduleId = preModuleId || null;
        workflowState.selectedQIds = new Set();
        workflowState.generatingQIds = new Set();
        workflowState.failedQIds = new Set();
        workflowState.batchError = "";
        workflowState.generatedDoc = null;
      }
      if (preModuleId && workflowState.moduleId !== preModuleId) {
        workflowState.moduleId = preModuleId;
        workflowState.selectedQIds = new Set();
        workflowState.generatingQIds = new Set();
        workflowState.failedQIds = new Set();
        workflowState.batchError = "";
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
        <span class="sv-step-pill ${stepDone4 ? "done" : stepDone2 ? "active" : ""}">3. Extract &amp; Generate</span>
        <span class="sv-step-pill ${stepDone4 ? "active" : ""}">4. ${safeActivity === "qa" ? "Download PDFs" : "Preview &amp; PDF"}</span>
      </div>

      ${
        subjects.length === 0
          ? `<div class="card empty-state" style="padding: 32px;">
              <h4 style="margin-bottom: 14px;">No Subjects Yet</h4>
              <button type="button" class="btn btn-primary" id="emptyPrepAnalyzeBtn">Upload Question Bank</button>
            </div>`
          : `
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

            ${
              selectedSubject
                ? `<section class="card" style="margin-bottom: 18px;">
                    <div class="card-header">
                      <h3 class="card-title">Step 2: Select Module</h3>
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
                                    <div class="sv-choice-meta">${mQs.length} Questions${doneQs ? ` • ${doneQs} Generated` : ""} • ${(m.topics || []).length} Topics</div>
                                  </button>
                                `;
                              })
                              .join("")}
                          </div>`
                    }
                  </section>`
                : ""
            }

            ${
              selectedSubject && selectedModule
                ? renderActivitySettingsCard(safeActivity, selectedSubject, selectedModule, state, esc)
                : ""
            }

            ${
              workflowState.generatedDoc
                ? renderPreviewSection(workflowState.generatedDoc, selectedSubject, esc)
                : ""
            }
          `
      }
    `;

    document.getElementById("prepBackHome")?.addEventListener("click", () => navigate("home"));
    document.getElementById("prepSwitchHomeBtn")?.addEventListener("click", () => navigate("home"));
    document.getElementById("prepAiSettingsBtn")?.addEventListener("click", () => {
      window.StudySpace.ViewsPlanner.openAiSettingsModal(ctx, () => {
        renderPrepView(root, ctx, safeActivity);
      });
    });

    const openMaterialFlow = () => {
      window.StudySpace.ViewsAcademic.openAnalyzeMaterialsModal(ctx, (savedSubject, chosenPart) => {
        if (savedSubject) {
          workflowState.subjectId = savedSubject.id;
          workflowState.moduleId = savedSubject.modules?.[0]?.id || null;
          workflowState.generatedDoc = null;
        }
        if (chosenPart) {
          workflowState.qaCategory = chosenPart;
        }
        renderPrepView(root, ctx, safeActivity, workflowState.subjectId, workflowState.moduleId);
      });
    };

    document.getElementById("prepUploadMaterialBtn")?.addEventListener("click", openMaterialFlow);
    document.getElementById("emptyPrepAnalyzeBtn")?.addEventListener("click", openMaterialFlow);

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
        try {
          if (docData.activity === "qa" && Array.isArray(docData.partDocs) && docData.partDocs.length > 0) {
            const readyPartDocs = docData.partDocs.filter((p) => p.completedCount > 0);
            if (readyPartDocs.length === 0) {
              showToast("Generate answers for at least one question before downloading.", "warning");
              return;
            }
            const skippedParts = docData.partDocs.filter((p) => p.completedCount === 0).map((p) => p.partSection);
            const downloadedFiles = [];
            for (const pDoc of readyPartDocs) {
              const fname = await generateAcademicPdf(pDoc);
              if (fname) downloadedFiles.push(fname);
              const record = buildGeneratedPdfRecord({
                activity: "qa",
                subjectName: pDoc.subjectName,
                subjectCode: pDoc.subjectCode,
                moduleNumber: selectedModule?.moduleNumber || "",
                moduleName: `${pDoc.moduleName} (${pDoc.partSection})`,
                title: `${pDoc.subjectName} – ${pDoc.moduleName} (${pDoc.partSection})`,
                categoryLabel: pDoc.partSection,
                contentPayload: null
              });
              await mutateState((s) => {
                s.generatedPdfs = [record, ...(s.generatedPdfs || [])].slice(0, 30);
              });
              await new Promise((r) => setTimeout(r, 250));
            }
            const skippedNote = skippedParts.length ? ` (Skipped empty: ${skippedParts.join(", ")})` : "";
            showToast(`Downloaded ${downloadedFiles.join(", ")}${skippedNote}!`);
            return;
          }

          await generateAcademicPdf(docData);
          const record = buildGeneratedPdfRecord({
            activity: docData.activity,
            subjectName: docData.subjectName,
            subjectCode: docData.subjectCode,
            moduleNumber: selectedModule?.moduleNumber || "",
            moduleName: docData.moduleName,
            title: `${docData.subjectName} – ${docData.moduleName} (${META_SHORT(docData.activity)})`,
            depthLabel: docData.depth || "",
            categoryLabel: docData.category || "",
            contentPayload: docData.activity === "qa" ? null : docData
          });
          await mutateState((s) => {
            s.generatedPdfs = [record, ...(s.generatedPdfs || [])].slice(0, 30);
          });
          showToast("Complete A4 PDF downloaded & saved to My PDFs!");
        } catch (err) {
          showToast(err?.message || "PDF export failed.", "warning");
        }
      });

      root.querySelectorAll("[data-download-part]").forEach((btn) => {
        btn.addEventListener("click", async () => {
          const targetPart = btn.dataset.downloadPart;
          const partDoc = (workflowState.generatedDoc?.partDocs || []).find((p) => p.partSection === targetPart);
          if (!partDoc) return;
          if (partDoc.completedCount === 0) {
            showToast(`No generated answers in ${targetPart} yet. Generate ${targetPart} questions first.`, "warning");
            return;
          }
          try {
            const fname = await generateAcademicPdf(partDoc);
            showToast(`Downloaded ${fname || targetPart} PDF!`);
          } catch (err) {
            showToast(err?.message || `Failed to export ${targetPart} PDF.`, "warning");
          }
        });
      });
    }
  }

  function META_SHORT(act) {
    return ACTIVITY_META[act]?.title || "Study PDF";
  }

  function isValidCompletedAnswer(q) {
    if (!q || !q.answerResult || !Array.isArray(q.answerResult.answerBlocks) || q.answerResult.answerBlocks.length === 0) {
      return false;
    }
    if (q.answerResult.validation && q.answerResult.validation.passed === false) {
      return false;
    }
    return true;
  }

  function buildModuleDocFromSavedQuestions(subject, mod, qs) {
    const selectedParts = resolveSelectedParts(workflowState.qaCategory);
    const buildItemsForList = (list) =>
      list.map((q, idx) => {
        const origNum = String(q.originalNumber || `Q${idx + 1}`);
        if (isValidCompletedAnswer(q)) {
          return q.answerResult;
        }
        return {
          number: origNum,
          originalNumber: origNum,
          question: q.question,
          part: q.part || "Part B",
          marks: q.marks || (String(q.part || "").toUpperCase().includes("PART C") ? "2M" : "5M"),
          sourceRef: q.pageNumber ? `${q.sourceRef || "QB"} (p.${q.pageNumber})` : (q.sourceRef || "QB"),
          isIncompletePlaceholder: true,
          answerBlocks: [
            {
              heading: "Status",
              text: q.needsReview
                ? "Question marked Needs Review — verify extracted wording and generate."
                : workflowState.failedQIds.has(q.id)
                ? `Answer generation failed (${workflowState.failedMessages[q.id] || "Retry required"}) — not completed.`
                : "Answer not yet generated."
            }
          ]
        };
      });

    // Build separate per-part documents strictly isolating Part A (5M), Part B (5M), and Part C (2M)
    const partDocs = selectedParts
      .map((partName) => {
        const partQs = (qs || []).filter((q) => String(q.part || "Part B").toLowerCase() === partName.toLowerCase());
        if (!partQs.length) return null;
        const partCompleted = partQs.filter(isValidCompletedAnswer).length;
        return {
          activity: "qa",
          subjectName: subject.name,
          subjectCode: subject.code || "",
          moduleName: mod.name,
          partSection: partName,
          category: partName,
          outputFilename: `SemesterVerse_${partName.replace(/\s+/g, "_")}.pdf`,
          completedCount: partCompleted,
          totalQuestionsCount: partQs.length,
          items: buildItemsForList(partQs)
        };
      })
      .filter(Boolean);

    const items = buildItemsForList(qs || []);
    const completedCount = (qs || []).filter(isValidCompletedAnswer).length;
    return {
      activity: "qa",
      subjectName: subject.name,
      subjectCode: subject.code || "",
      moduleName: mod.name,
      category: workflowState.qaCategory,
      detailLevel: workflowState.qaDetail,
      completedCount,
      totalQuestionsCount: (qs || []).length,
      partDocs,
      items
    };
  }

  function renderActivitySettingsCard(activity, subject, mod, state, esc) {
    const modQuestions = (state.questions || []).filter(
      (q) => q.subjectId === subject.id && q.moduleId === mod.id
    );
    const topics = mod.topics || [];

    if (activity === "qa") {
      const cat = workflowState.qaCategory;
      const filteredQs = modQuestions.filter((q) => isPartSelected(q.part, cat));
      const answeredCount = filteredQs.filter((q) => isValidCompletedAnswer(q)).length;
      const failedCount = filteredQs.filter((q) => workflowState.failedQIds.has(q.id)).length;
      const reviewCount = filteredQs.filter((q) => Boolean(q.needsReview)).length;
      const conflictCount = modQuestions.filter((q) => Boolean(q.marksConflict)).length;
      const partACnt = modQuestions.filter((q) => String(q.part || "").toUpperCase() === "PART A").length;
      const partBCnt = modQuestions.filter((q) => String(q.part || "").toUpperCase() === "PART B").length;
      const partCCnt = modQuestions.filter((q) => String(q.part || "").toUpperCase() === "PART C").length;
      const selectedCount = filteredQs.filter((q) => workflowState.selectedQIds.has(q.id)).length;
      const bp = workflowState.batchProgress;
      const bpPct = bp && bp.total ? Math.round((bp.done / bp.total) * 100) : 0;

      return `
        <section class="card" style="margin-bottom: 18px;">
          <div class="card-header">
            <div>
              <h3 class="card-title">Step 3: ${esc(mod.name)} — Question Manifest (${filteredQs.length})</h3>
            </div>
            <div style="display: flex; gap: 6px; flex-wrap: wrap;">
              ${reviewCount ? `<span class="badge badge-medium">${reviewCount} Needs Review</span>` : ""}
              ${conflictCount ? `<span class="badge badge-medium">${conflictCount} Marks Conflict</span>` : ""}
              <span class="badge badge-green">${answeredCount} / ${filteredQs.length} Generated</span>
            </div>
          </div>

          <div style="display: flex; gap: 8px; flex-wrap: wrap; font-size: 0.78rem; color: var(--text-secondary); background: var(--bg-subtle); border: 1px solid var(--border-light); padding: 8px 12px; border-radius: 10px; margin-bottom: 12px;">
            <span><strong>Stage 1 Manifest:</strong></span>
            <span>Part A (5M): <strong>${partACnt}</strong></span>
            <span>•</span>
            <span>Part B (5M): <strong>${partBCnt}</strong></span>
            <span>•</span>
            <span>Part C (2M): <strong>${partCCnt}</strong></span>
            <span>•</span>
            <span>Ready: <strong>${modQuestions.length - reviewCount}</strong>/${modQuestions.length}</span>
          </div>

          <div class="form-grid" style="grid-template-columns: repeat(4, minmax(0, 1fr));">
            <div class="form-group">
              <label for="qaCategorySel">Select Parts (Optional)</label>
              <select id="qaCategorySel" class="select-control">
                ${PART_SELECTION_OPTIONS
                  .map((opt) => `<option value="${opt.value}" ${workflowState.qaCategory === opt.value ? "selected" : ""}>${opt.label}</option>`)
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
              <label for="qaIncludeCodeSel">Include Programming Code</label>
              <select id="qaIncludeCodeSel" class="select-control">
                <option value="No" ${workflowState.includeCode === "No" ? "selected" : ""}>No (Algorithms / Theory Only)</option>
                <option value="Yes" ${workflowState.includeCode === "Yes" ? "selected" : ""}>Yes (When Question Requires)</option>
              </select>
            </div>
            <div class="form-group">
              <label for="qaCodingLangSel">Coding Language</label>
              <select id="qaCodingLangSel" class="select-control" ${workflowState.includeCode === "No" ? "disabled" : ""}>
                ${["C", "Python", "Java", "C++"]
                  .map((lang) => `<option value="${lang}" ${workflowState.codingLanguage === lang ? "selected" : ""}>${lang}</option>`)
                  .join("")}
              </select>
            </div>
          </div>

          ${
            bp
              ? `<div class="sv-progress-wrap">
                  <div style="display: flex; justify-content: space-between; align-items: center; gap: 10px; font-size: 0.82rem; font-weight: 700; margin-bottom: 6px;">
                    <span id="qaBatchLabel">${esc(bp.currentLabel || "Generating answers...")}</span>
                    <div style="display: flex; align-items: center; gap: 8px;">
                      <span id="qaBatchCounts">${bp.done} / ${bp.total} (${bpPct}%)</span>
                      <button type="button" class="btn btn-danger btn-sm" id="qaStopBatchBtn" style="padding: 3px 10px; font-size: 0.74rem;">Stop</button>
                    </div>
                  </div>
                  <div class="progress-bar-track"><div class="progress-bar-fill purple" id="qaBatchFill" style="width: ${bpPct}%;"></div></div>
                  <div id="qaStreamPreviewLine" style="margin-top: 6px; font-size: 0.76rem; color: var(--text-secondary); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; ${workflowState.streamPreview ? "" : "display:none;"}">${esc(workflowState.streamPreview || "")}</div>
                </div>`
              : ""
          }
          ${
            workflowState.batchError
              ? `<div class="preview-notice" style="background: var(--red-bg); border-color: var(--red-mid); color: var(--red-accent); margin-bottom: 12px;">
                  <strong>Stopped:</strong> ${esc(workflowState.batchError)}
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
                    ${workflowState.loading ? "Generating..." : `Generate Selected Parts (${filteredQs.length})`}
                  </button>
                  <button type="button" class="btn btn-secondary" id="qaGenSelectedBtn" ${workflowState.loading || selectedCount === 0 ? "disabled" : ""}>
                    Generate Checked (${selectedCount})
                  </button>
                  ${
                    failedCount > 0
                      ? `<button type="button" class="btn btn-danger btn-sm" id="qaRetryFailedBtn" ${workflowState.loading ? "disabled" : ""}>Retry Failed (${failedCount})</button>`
                      : ""
                  }
                  ${
                    answeredCount > 0
                      ? `<button type="button" class="btn btn-secondary" id="qaPrepareDownloadBtn">Prepare Direct PDF Downloads (${answeredCount})</button>`
                      : ""
                  }
                </div>

                <div class="sv-qa-list">
                  ${filteredQs
                    .map((q, idx) => {
                      const qNum = q.originalNumber || `Q${idx + 1}`;
                      const isDone = isValidCompletedAnswer(q);
                      const isFlaggedAnswer = Boolean(q.answerResult) && !isDone;
                      const isGenNow = workflowState.generatingQIds.has(q.id);
                      const isFail = workflowState.failedQIds.has(q.id);
                      const needsRev = Boolean(q.needsReview);
                      const val = q.answerResult?.validation;

                      const statusBadge = isGenNow
                        ? `<span class="badge badge-blue">Generating...</span>`
                        : needsRev
                        ? `<span class="badge badge-medium">Needs Review</span>`
                        : isFail
                        ? `<span class="badge badge-high">Failed</span>`
                        : isFlaggedAnswer
                        ? `<span class="badge badge-medium" title="${esc((val?.issues || []).join("; "))}">Needs Verification</span>`
                        : isDone
                        ? `<span class="badge badge-green">Generated</span>`
                        : `<span class="badge badge-neutral">Pending</span>`;

                      return `
                        <div class="sv-qa-row" ${needsRev ? 'style="border-color: var(--yellow-mid); background: #fffdf5;"' : ""}>
                          <label class="sv-qa-check">
                            <input type="checkbox" class="qa-q-chk" value="${esc(q.id)}" ${workflowState.selectedQIds.has(q.id) ? "checked" : ""} />
                          </label>
                          <div class="sv-qa-main">
                            <div class="sv-qa-meta">
                              <strong>${esc(qNum)}</strong>
                              <span class="badge badge-blue">${esc(q.marks || (String(q.part || "").toUpperCase().includes("PART C") ? "2M" : "5M"))}</span>
                              <span class="badge badge-purple">${esc(q.part || "Part B")}</span>
                              ${q.marksConflict ? `<span class="badge badge-medium" title="${esc(q.marksConflictReason || "")}">Marks Conflict</span>` : ""}
                              ${q.pageNumber ? `<span class="badge badge-neutral">p.${esc(q.pageNumber)}</span>` : ""}
                              ${q.hasDiagram ? `<span class="badge badge-neutral">Diagram</span>` : ""}
                              ${q.relatedTo ? `<span class="badge badge-neutral">Related: ${esc(q.relatedTo)}</span>` : ""}
                              ${statusBadge}
                            </div>
                            <div class="sv-qa-text">${esc(q.question)}</div>
                            ${q.marksConflict && q.marksConflictReason ? `<div style="font-size: 0.76rem; color: var(--yellow-accent); margin-top: 3px;">${esc(q.marksConflictReason)}</div>` : ""}
                            ${needsRev && q.reviewReason ? `<div style="font-size: 0.76rem; color: var(--yellow-accent); margin-top: 3px;">${esc(q.reviewReason)}</div>` : ""}
                            ${isFail && workflowState.failedMessages[q.id] ? `<div style="font-size: 0.76rem; color: var(--red-accent); margin-top: 3px;">Error: ${esc(workflowState.failedMessages[q.id])}</div>` : ""}
                            ${val && !val.passed ? `<div style="font-size: 0.76rem; color: var(--yellow-accent); margin-top: 3px;">Validation: ${esc((val.issues || []).join("; "))}</div>` : ""}
                          </div>
                          <div class="sv-qa-actions" style="display: flex; gap: 6px; flex-wrap: wrap;">
                            <button type="button" class="btn btn-secondary btn-sm" data-qa-edit="${esc(q.id)}" ${workflowState.loading ? "disabled" : ""}>
                              ${needsRev ? "Fix / Verify" : "Edit"}
                            </button>
                            <button type="button" class="btn btn-secondary btn-sm" data-qa-single="${esc(q.id)}" ${workflowState.loading || needsRev ? "disabled" : ""}>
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

  function openEditQuestionModal(ctx, subjectId, modId, questionObj, onUpdated) {
    const { openModal, closeModal, mutateState, showToast, esc } = ctx;
    openModal(`
      <div class="modal-header">
        <h3>Verify &amp; Edit ${esc(questionObj.originalNumber || "Question")} (p.${esc(questionObj.pageNumber || 1)})</h3>
        <button type="button" class="icon-btn" id="eqClose">✕</button>
      </div>
      ${
        questionObj.reviewReason
          ? `<div class="preview-notice" style="margin-bottom: 12px;">${esc(questionObj.reviewReason)}</div>`
          : ""
      }
      <form id="editQForm">
        <div class="form-group">
          <label for="eqText">Complete Question Wording *</label>
          <textarea id="eqText" class="textarea-control" rows="4" required>${esc(questionObj.question)}</textarea>
        </div>
        <div class="form-grid">
          <div class="form-group">
            <label for="eqPart">Part</label>
            <select id="eqPart" class="select-control">
              ${["Part A", "Part B", "Part C"]
                .map((p) => `<option value="${p}" ${questionObj.part === p ? "selected" : ""}>${p}</option>`)
                .join("")}
            </select>
          </div>
          <div class="form-group">
            <label for="eqMarks">Marks (Official: Part A/B = 5M, Part C = 2M)</label>
            <select id="eqMarks" class="select-control">
              ${["5M", "2M", "10M"]
                .map((m) => `<option value="${m}" ${(questionObj.marks || "5M") === m ? "selected" : ""}>${m}</option>`)
                .join("")}
            </select>
          </div>
        </div>
        <div class="modal-actions">
          <button type="button" class="btn btn-secondary" id="eqCancel">Cancel</button>
          <button type="submit" class="btn btn-primary">Save &amp; Mark Verified</button>
        </div>
      </form>
    `);
    document.getElementById("eqClose").onclick = closeModal;
    document.getElementById("eqCancel").onclick = closeModal;
    document.getElementById("editQForm").onsubmit = async (e) => {
      e.preventDefault();
      const newText = document.getElementById("eqText").value.trim();
      const newPart = document.getElementById("eqPart").value;
      const newMarks = document.getElementById("eqMarks").value;
      const check = assessQuestionCompleteness(newText, Boolean(questionObj.hasDiagram));

      await mutateState((s) => {
        const target = (s.questions || []).find((x) => x.id === questionObj.id);
        if (target) {
          target.question = newText;
          target.part = newPart;
          target.partUncertain = false;
          target.marks = newMarks;
          const expected = String(newPart).toUpperCase().includes("PART C") ? "2M" : "5M";
          target.officialMarks = expected;
          target.marksConflict = newMarks !== expected;
          target.marksConflictReason = target.marksConflict ? `Edited marks (${newMarks}) differ from official ${newPart} = ${expected}.` : "";
          target.needsReview = check.needsReview;
          target.reviewReason = check.reviewReason;
          target.answerResult = null;
        }
      });
      closeModal();
      showToast(check.needsReview ? "Updated, but question still looks incomplete." : "Question verified and ready for Gemini!", check.needsReview ? "warning" : "success");
      if (typeof onUpdated === "function") onUpdated();
    };
  }

  async function runQaIndividualGeneration(root, ctx, subject, mod, targetQuestions, forceRegenerate = false) {
    const { profile, state, mutateState, showToast } = ctx;
    if (!targetQuestions.length) return;

    // 1. Strict BYOK validation before initiating generation
    const KV = window.StudySpace.KeyVault;
    const byokKey = KV ? await KV.getDecryptedGeminiKey(profile.uid) : "";
    if (!byokKey) {
      showToast("Google Gemini API key required. Please set and test your key in AI Settings.", "warning");
      window.StudySpace.ViewsPlanner.openAiSettingsModal(ctx, () => renderPrepView(root, ctx, "qa"));
      return;
    }

    // 2. Filter out incomplete Needs Review questions (NEVER send incomplete questions to Gemini!)
    const eligible = targetQuestions.filter((q) => !q.needsReview);
    const skippedReview = targetQuestions.length - eligible.length;
    if (skippedReview > 0) {
      showToast(`Skipped ${skippedReview} 'Needs Review' question(s). Click 'Fix / Verify' on them first.`, "warning");
    }
    if (!eligible.length) return;

    // 3. Unless explicitly regenerating 1 question, skip already-completed valid questions (resume cleanly after stop/failure)
    const eligibleToProcess = (forceRegenerate ? eligible : eligible.filter((q) => !isValidCompletedAnswer(q))).filter(
      (q) => !workflowState.generatingQIds.has(q.id)
    );
    if (!eligibleToProcess.length) {
      showToast("Selected questions are already generated or currently running. Click 'Regenerate' on an item to re-run it.", "info");
      return;
    }

    // Every question runs in clean part/question order without omitting related questions
    const orderedQueue = [];
    const queuedIds = new Set();
    for (const q of eligibleToProcess) {
      if (!queuedIds.has(q.id)) {
        queuedIds.add(q.id);
        orderedQueue.push(q);
      }
    }

    const abortController = typeof AbortController !== "undefined" ? new AbortController() : null;
    workflowState.loading = true;
    workflowState.batchError = "";
    workflowState.streamPreview = "";
    workflowState.stopRequested = false;
    workflowState.abortController = abortController;

    const AiSvc = window.StudySpace.AiService || {};
    const cfg = typeof AiSvc.getConfiguredGeminiSettings === "function" ? AiSvc.getConfiguredGeminiSettings(profile.uid) : { model: "gemini-3.5-flash-lite", timeoutMs: 120000 };
    workflowState.batchProgress = {
      done: 0,
      total: orderedQueue.length,
      currentLabel: `Verifying ${cfg.model} (${Math.round(cfg.timeoutMs / 1000)}s timeout)...`
    };
    renderPrepView(root, ctx, "qa");

    // Verify model availability once before starting batch (does NOT enforce a 12s limit!)
    if (typeof AiSvc.verifyGeminiModel === "function") {
      try {
        await AiSvc.verifyGeminiModel({
          apiKey: byokKey,
          model: cfg.model,
          timeoutMs: cfg.timeoutMs,
          abortSignal: abortController?.signal || null
        });
      } catch (err) {
        workflowState.loading = false;
        workflowState.batchProgress = null;
        workflowState.abortController = null;
        const msg = err?.category ? `[${err.category}] ${err.message}` : (err?.message || "Model verification failed.");
        workflowState.batchError = msg;
        showToast(msg, "warning");
        renderPrepView(root, ctx, "qa");
        return;
      }
    }

    let successCount = 0;
    let failCount = 0;
    let completedCount = 0;
    let fatalStopReason = "";
    let lastStreamPaintAt = 0;
    let persistQueue = Promise.resolve();

    const serializePersist = (fn) => {
      const next = persistQueue.then(fn, fn);
      persistQueue = next.catch(() => {});
      return next;
    };

    const paintStreamDom = (text) => {
      const now = Date.now();
      if (now - lastStreamPaintAt < 180) return;
      lastStreamPaintAt = now;
      workflowState.streamPreview = text;
      const el = document.getElementById("qaStreamPreviewLine");
      if (el) {
        el.style.display = text ? "block" : "none";
        el.textContent = text;
      }
    };

    const runOneQuestion = async (q) => {
      if (workflowState.stopRequested || fatalStopReason) return;
      if (workflowState.generatingQIds.has(q.id)) return;
      workflowState.generatingQIds.add(q.id);
      const qLabel = q.originalNumber || "Question";

      workflowState.batchProgress = {
        done: completedCount,
        total: orderedQueue.length,
        currentLabel: `Streaming ${qLabel} via ${cfg.model} (${completedCount + 1}/${orderedQueue.length})...`
      };
      renderPrepView(root, ctx, "qa");

      try {
        let res = await generateSingleQaQuestionWithByok({
          uid: profile.uid,
          subjectName: subject.name,
          module: {
            id: mod.id,
            moduleNumber: mod.moduleNumber || "",
            name: mod.name,
            topics: mod.topics || [],
            rawExcerpt: mod.rawExcerpt || ""
          },
          question: q,
          detailLevel: workflowState.qaDetail,
          codingLanguage: workflowState.codingLanguage,
          includeCode: workflowState.includeCode,
          moduleQuestions: (state.questions || []).filter((x) => x.subjectId === subject.id && x.moduleId === mod.id),
          abortSignal: abortController?.signal || null,
          onStreamChunk: ({ accumulatedText, elapsedMs }) => {
            const cleanSnippet = String(accumulatedText || "").replace(/\s+/g, " ").trim();
            const tail = cleanSnippet.length > 110 ? `...${cleanSnippet.slice(-110)}` : cleanSnippet;
            paintStreamDom(`${qLabel} (${(elapsedMs / 1000).toFixed(1)}s, ${accumulatedText.length} chars): ${tail}`);
          },
          onRetry: ({ nextAttempt, maxAttempts, waitMs, category }) => {
            paintStreamDom(`${qLabel} [${category}] — retrying attempt ${nextAttempt}/${maxAttempts} in ${(waitMs / 1000).toFixed(1)}s...`);
          }
        });

        // If academic answer validation failed (generic filler / missing code / short answer), regenerate ONCE with explicit feedback
        if (res?.item && res.item.validation && res.item.validation.passed === false && !workflowState.stopRequested) {
          paintStreamDom(`${qLabel} validation caught issues (${res.item.validation.issues[0]}) — regenerating once...`);
          res = await generateSingleQaQuestionWithByok({
            uid: profile.uid,
            subjectName: subject.name,
            module: {
              id: mod.id,
              moduleNumber: mod.moduleNumber || "",
              name: mod.name,
              topics: mod.topics || [],
              rawExcerpt: mod.rawExcerpt || ""
            },
            question: q,
            detailLevel: workflowState.qaDetail,
            codingLanguage: workflowState.codingLanguage,
            includeCode: workflowState.includeCode,
            moduleQuestions: (state.questions || []).filter((x) => x.subjectId === subject.id && x.moduleId === mod.id),
            abortSignal: abortController?.signal || null,
            validationFeedback: res.item.validation.issues,
            onStreamChunk: ({ accumulatedText, elapsedMs }) => {
              const cleanSnippet = String(accumulatedText || "").replace(/\s+/g, " ").trim();
              const tail = cleanSnippet.length > 110 ? `...${cleanSnippet.slice(-110)}` : cleanSnippet;
              paintStreamDom(`${qLabel} retry (${(elapsedMs / 1000).toFixed(1)}s): ${tail}`);
            }
          });
        }

        if (res?.item && res.item.validation && res.item.validation.passed === false) {
          // Never mark a generic or incomplete answer as Generated
          await serializePersist(() =>
            mutateState((s) => {
              const stQ = (s.questions || []).find((x) => x.id === q.id);
              if (stQ) stQ.answerResult = res.item;
            })
          );
          workflowState.failedQIds.add(q.id);
          workflowState.failedMessages[q.id] = `Validation failed: ${(res.item.validation.issues || []).join("; ")}`;
          failCount += 1;
        } else {
          await serializePersist(() =>
            mutateState((s) => {
              const stQ = (s.questions || []).find((x) => x.id === q.id);
              if (stQ && res.item) {
                stQ.answerResult = res.item;
              }
            })
          );
          workflowState.failedQIds.delete(q.id);
          delete workflowState.failedMessages[q.id];
          successCount += 1;
        }

        const partialFiltered = (state.questions || []).filter(
          (x) => x.subjectId === subject.id && x.moduleId === mod.id && isPartSelected(x.part, workflowState.qaCategory)
        );
        workflowState.generatedDoc = buildModuleDocFromSavedQuestions(subject, mod, partialFiltered);
      } catch (err) {
        const cat = err?.category ? `[${err.category}] ` : "";
        const errMsg = `${cat}${err?.message || "Gemini API request failed"}`;
        if (!err?.isUserCancelled) {
          workflowState.failedQIds.add(q.id);
          workflowState.failedMessages[q.id] = errMsg;
          failCount += 1;
        }
        if (err?.isUserCancelled) {
          fatalStopReason = "Generation cancelled by student. Any completed answers remain saved.";
        } else if (err?.isFatalAuth) {
          fatalStopReason = errMsg;
          abortController?.abort();
        }
      } finally {
        completedCount += 1;
        workflowState.generatingQIds.delete(q.id);
        if (workflowState.batchProgress) {
          workflowState.batchProgress.done = completedCount;
        }
      }
    };

    // Process all eligible selected-part questions sequentially (1 API request per question -> avoids rate limits & preserves Q1..Qn resume order)
    const CONCURRENCY = 1;
    let cursor = 0;
    const workers = Array.from({ length: CONCURRENCY }, async () => {
      while (cursor < orderedQueue.length && !workflowState.stopRequested && !fatalStopReason) {
        const nextIdx = cursor++;
        await runOneQuestion(orderedQueue[nextIdx]);
        if (cursor < orderedQueue.length && !workflowState.stopRequested && !fatalStopReason) {
          await new Promise((r) => setTimeout(r, 300));
        }
      }
    });
    await Promise.all(workers);

    if (fatalStopReason) {
      workflowState.batchError = fatalStopReason;
    }

    const updatedFiltered = (state.questions || []).filter(
      (q) => q.subjectId === subject.id && q.moduleId === mod.id && isPartSelected(q.part, workflowState.qaCategory)
    );
    workflowState.loading = false;
    workflowState.batchProgress = null;
    workflowState.streamPreview = "";
    workflowState.abortController = null;

    if (successCount > 0) {
      workflowState.generatedDoc = buildModuleDocFromSavedQuestions(subject, mod, updatedFiltered);
    }
    if (failCount === 0 && successCount > 0) {
      showToast(`Successfully generated ${successCount} answer(s) via Gemini! Ready for direct PDF download.`);
    } else if (successCount > 0 && failCount > 0) {
      showToast(`Generated ${successCount}, ${failCount} failed. Click 'Retry Failed' to re-run only failed items.`, "warning");
    } else if (failCount > 0) {
      showToast(`Generation failed (${failCount} item(s)). Review error messages or API Settings.`, "warning");
    } else if (fatalStopReason) {
      showToast(fatalStopReason, "info");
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
      document.getElementById("qaIncludeCodeSel")?.addEventListener("change", (e) => {
        workflowState.includeCode = e.target.value;
        const langSel = document.getElementById("qaCodingLangSel");
        if (langSel) langSel.disabled = e.target.value === "No";
      });
      document.getElementById("qaCodingLangSel")?.addEventListener("change", (e) => {
        workflowState.codingLanguage = e.target.value;
      });
      document.getElementById("qaEmptyUploadBtn")?.addEventListener("click", () => {
        window.StudySpace.ViewsAcademic.openAnalyzeMaterialsModal(ctx);
      });

      const getFilteredModQuestions = () =>
        (state.questions || []).filter(
          (q) => q.subjectId === subject.id && q.moduleId === mod.id && isPartSelected(q.part, workflowState.qaCategory)
        );

      root.querySelectorAll(".qa-q-chk").forEach((chk) => {
        chk.addEventListener("change", () => {
          if (chk.checked) workflowState.selectedQIds.add(chk.value);
          else workflowState.selectedQIds.delete(chk.value);
          const selBtn = document.getElementById("qaGenSelectedBtn");
          if (selBtn) {
            const cnt = getFilteredModQuestions().filter((q) => workflowState.selectedQIds.has(q.id)).length;
            selBtn.textContent = `Generate Checked (${cnt})`;
            selBtn.disabled = cnt === 0 || workflowState.loading;
          }
        });
      });

      document.getElementById("qaStopBatchBtn")?.addEventListener("click", () => {
        workflowState.stopRequested = true;
        workflowState.abortController?.abort();
        showToast("Cancelling active Gemini request...", "info");
      });

      document.getElementById("qaGenModuleBtn")?.addEventListener("click", () => {
        runQaIndividualGeneration(root, ctx, subject, mod, getFilteredModQuestions(), false);
      });

      document.getElementById("qaGenSelectedBtn")?.addEventListener("click", () => {
        const chosen = getFilteredModQuestions().filter((q) => workflowState.selectedQIds.has(q.id));
        runQaIndividualGeneration(root, ctx, subject, mod, chosen, false);
      });

      document.getElementById("qaRetryFailedBtn")?.addEventListener("click", () => {
        const failed = getFilteredModQuestions().filter((q) => workflowState.failedQIds.has(q.id));
        runQaIndividualGeneration(root, ctx, subject, mod, failed, true);
      });

      document.getElementById("qaPrepareDownloadBtn")?.addEventListener("click", () => {
        const allFiltered = getFilteredModQuestions();
        workflowState.generatedDoc = buildModuleDocFromSavedQuestions(subject, mod, allFiltered);
        renderPrepView(root, ctx, "qa");
      });

      root.querySelectorAll("[data-qa-edit]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const q = getFilteredModQuestions().find((x) => x.id === btn.dataset.qaEdit);
          if (q) openEditQuestionModal(ctx, subject.id, mod.id, q, () => renderPrepView(root, ctx, "qa"));
        });
      });

      root.querySelectorAll("[data-qa-single]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const q = getFilteredModQuestions().find((x) => x.id === btn.dataset.qaSingle);
          if (q) runQaIndividualGeneration(root, ctx, subject, mod, [q], true);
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
    if (docData.activity === "qa") {
      const partDocs = docData.partDocs || [];
      return `
        <section class="card">
          <div class="card-header" style="margin-bottom: 14px;">
            <div>
              <h3 class="card-title">Step 4: Direct Print-Ready PDF Download (Black &amp; White A4)</h3>
            </div>
            <div style="display: flex; gap: 8px; flex-wrap: wrap;">
              <button type="button" class="btn btn-primary" id="downloadGeneratedPdfBtn">
                ${partDocs.length > 1 ? `Download All Selected Part PDFs (${partDocs.length})` : `Download ${esc(partDocs[0]?.outputFilename || "SemesterVerse PDF")}`}
              </button>
            </div>
          </div>

          <div class="sv-quality-bar" style="margin-bottom: 12px;">
            <div style="display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 8px;">
              <strong style="font-size: 0.88rem;">Verification Summary</strong>
              <span class="badge ${qc.passed ? "badge-green" : "badge-medium"}">${qc.passed ? "Ready for Download" : "Partial / Review Required"}</span>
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

          <div class="compact-list">
            ${partDocs
              .map(
                (pDoc) => `
              <div class="compact-item">
                <div>
                  <div style="font-weight: 700; font-size: 0.9rem;">${esc(pDoc.outputFilename)}</div>
                  <div style="font-size: 0.78rem; color: var(--text-secondary);">
                    ${esc(pDoc.partSection)} • ${pDoc.completedCount} / ${pDoc.totalQuestionsCount} answered • Pure White / Black Ink A4
                  </div>
                </div>
                <button type="button" class="btn btn-secondary btn-sm" data-download-part="${esc(pDoc.partSection)}">Download ${esc(pDoc.partSection)} PDF</button>
              </div>`
              )
              .join("")}
          </div>
        </section>
      `;
    }

    return `
      <section class="card">
        <div class="card-header" style="margin-bottom: 14px;">
          <div>
            <h3 class="card-title">Step 4: Complete Module PDF Preview &amp; Download</h3>
          </div>
          <div style="display: flex; gap: 8px; flex-wrap: wrap;">
            <button type="button" class="btn btn-primary" id="downloadGeneratedPdfBtn">Download Complete Module PDF</button>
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
