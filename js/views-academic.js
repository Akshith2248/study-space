/**
 * SemesterVerse – Core Academic Views
 * 1. Home Page ("What do you want to study today?" + 4 Interactive Prep Cards + Recent Study PDFs + Academic Resources)
 * 2. Common Academic Material Upload & Analysis System (Device Multi-File, Website URL, Existing Resources + Editable Analysis Screen)
 * 3. My Subjects Drill-Down (Subjects -> Modules -> Topics + ChatGPT Learning + Notes)
 * 4. My PDFs Library (Generated PDFs + Uploaded Academic Materials)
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
  const { extractDocumentContent, extractFromBase64Pdf } = window.StudySpace.PdfService;
  const {
    buildChatGptLearningPrompt,
    buildChatGptUrl,
    extractMaterialsViaBackend,
    fetchUrlViaBackend
  } = window.StudySpace.AiService;
  const { generateAcademicPdf } = window.StudySpace.PdfGenerator;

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

  function activityBadgeLabel(act) {
    if (act === "qa") return "Question & Answers";
    if (act === "topics") return "Topics";
    if (act === "revision") return "Revision";
    if (act === "important") return "Important Questions";
    return "Study PDF";
  }

  function docTypeBadgeLabel(dt) {
    if (dt === "question_bank") return "Question Bank";
    if (dt === "syllabus") return "Official Syllabus";
    if (dt === "past_paper") return "Previous Exam Paper";
    if (dt === "url") return "Web Resource";
    return "Study Material";
  }

  /* ============================================================================
     1. HOME PAGE REDESIGN ("WHAT DO YOU WANT TO STUDY TODAY?")
     ============================================================================ */
  function renderDashboardView(root, ctx) {
    const { profile, state, esc, navigate, mutateState, showToast } = ctx;
    const recentPdfs = (state.generatedPdfs || []).slice(0, 5);
    const materials = (state.materials || []).slice(0, 6);

    root.innerHTML = `
      <!-- Welcome Section -->
      <section class="sv-hero">
        <div>
          <span class="sv-hero-greeting">Welcome back, ${esc(profile.name)} • B.Tech ${esc(profile.year || "Student")}</span>
          <h1>What do you want to study today?</h1>
          <p>Analyze your syllabus, Question Bank, and study notes once — then prepare strictly module-by-module and download structured exam-ready PDFs.</p>
        </div>
        <div class="sv-hero-actions">
          <button type="button" class="btn btn-primary" id="homeAnalyzeBtn">+ Upload &amp; Analyze Materials</button>
          <button type="button" class="btn btn-soft-blue" id="homeSubjectsBtn">My Subjects (${(state.subjects || []).length})</button>
        </div>
      </section>

      <!-- Four Main Academic Preparation Cards -->
      <section class="sv-prep-grid" aria-label="Academic Preparation Options">
        <button type="button" class="sv-prep-card accent-blue" data-go-prep="qa">
          <div>
            <div class="sv-prep-card-top">
              <div class="sv-prep-icon blue" aria-hidden="true">
                <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                  <path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z"></path>
                  <path d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z"></path>
                </svg>
              </div>
              <span class="sv-prep-tag">Module-Wise QB</span>
            </div>
            <h3 style="margin-top: 14px;">QUESTION &amp; ANSWERS</h3>
            <div class="sv-prep-subtitle">Get complete answers from your university Question Bank.</div>
            <p class="sv-prep-desc">Generate detailed, marks-oriented answers (2M, 5M, 10M) strictly for your chosen module and Part A / B / C category.</p>
          </div>
          <div class="sv-prep-footer">
            <span>Open Question &amp; Answers</span>
            <span>→</span>
          </div>
        </button>

        <button type="button" class="sv-prep-card accent-purple" data-go-prep="topics">
          <div>
            <div class="sv-prep-card-top">
              <div class="sv-prep-icon purple" aria-hidden="true">
                <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                  <path d="M22 10v6M2 10l10-5 10 5-10 5z"></path>
                  <path d="M6 12v5c3 3 9 3 12 0v-5"></path>
                </svg>
              </div>
              <span class="sv-prep-tag">Basic • Medium • Advanced</span>
            </div>
            <h3 style="margin-top: 14px;">TOPICS</h3>
            <div class="sv-prep-subtitle">Understand every concept, step by step.</div>
            <p class="sv-prep-desc">Learn module-wise topics with adjustable explanation depth, structured workings, examples, diagrams, and exam points.</p>
          </div>
          <div class="sv-prep-footer">
            <span>Explore Module Topics</span>
            <span>→</span>
          </div>
        </button>

        <button type="button" class="sv-prep-card accent-green" data-go-prep="revision">
          <div>
            <div class="sv-prep-card-top">
              <div class="sv-prep-icon green" aria-hidden="true">
                <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                  <path d="M12 20h9"></path>
                  <path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"></path>
                </svg>
              </div>
              <span class="sv-prep-tag">Quick • Standard • Detailed</span>
            </div>
            <h3 style="margin-top: 14px;">REVISION</h3>
            <div class="sv-prep-subtitle">Prepare smarter for your examinations.</div>
            <p class="sv-prep-desc">Get important definitions, concepts, formulas, algorithms, diagrams, and concise revision notes for one selected module.</p>
          </div>
          <div class="sv-prep-footer">
            <span>Build Module Revision</span>
            <span>→</span>
          </div>
        </button>

        <button type="button" class="sv-prep-card accent-indigo" data-go-prep="important">
          <div>
            <div class="sv-prep-card-top">
              <div class="sv-prep-icon indigo" aria-hidden="true">
                <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                  <circle cx="12" cy="12" r="10"></circle>
                  <circle cx="12" cy="12" r="6"></circle>
                  <circle cx="12" cy="12" r="2"></circle>
                </svg>
              </div>
              <span class="sv-prep-tag">Part A &amp; Part B Only</span>
            </div>
            <h3 style="margin-top: 14px;">IMPORTANT QUESTIONS</h3>
            <div class="sv-prep-subtitle">Focus on the most important examination questions.</div>
            <p class="sv-prep-desc">Get carefully selected, non-repeated Part A and Part B questions with marks-aligned answers (Part C strictly excluded).</p>
          </div>
          <div class="sv-prep-footer">
            <span>View Important Questions</span>
            <span>→</span>
          </div>
        </button>
      </section>

      <!-- Lower Section: My Recent Study Materials + My Academic Resources -->
      <section class="sv-home-lower">
        <div class="card">
          <div class="card-header">
            <div>
              <h3 class="card-title">My Recent Study Materials</h3>
              <p class="card-subtitle">Recently generated module PDFs ready to preview or download.</p>
            </div>
            <button type="button" class="btn btn-secondary btn-sm" id="viewAllPdfsBtn">All PDFs</button>
          </div>
          ${
            recentPdfs.length === 0
              ? `<div class="empty-state" style="padding: 24px 14px;">
                  <p style="font-size: 0.86rem; color: var(--text-secondary);">No generated PDFs yet. Choose any of the four cards above to generate your first module PDF.</p>
                </div>`
              : `<div class="compact-list">
                  ${recentPdfs
                    .map(
                      (p) => `
                    <div class="compact-item">
                      <div style="min-width: 0;">
                        <div style="font-weight: 700; font-size: 0.87rem;">${esc(p.subjectName)} • ${esc(p.moduleName)}</div>
                        <div style="display: flex; gap: 6px; flex-wrap: wrap; align-items: center; margin-top: 3px;">
                          <span class="badge badge-purple">${esc(activityBadgeLabel(p.activity))}</span>
                          <span style="font-size: 0.75rem; color: var(--text-secondary);">${esc(formatDisplayDate(p.generatedAt))}</span>
                        </div>
                      </div>
                      <div style="display: flex; gap: 6px; flex-shrink: 0;">
                        ${p.contentPayload ? `<button type="button" class="btn btn-secondary btn-sm" data-prev-pdf="${esc(p.id)}">Preview</button>` : ""}
                        ${p.contentPayload ? `<button type="button" class="btn btn-soft-blue btn-sm" data-dl-pdf="${esc(p.id)}">Download</button>` : ""}
                      </div>
                    </div>`
                    )
                    .join("")}
                </div>`
          }
        </div>

        <div class="card">
          <div class="card-header">
            <div>
              <h3 class="card-title">My Academic Resources</h3>
              <p class="card-subtitle">Uploaded Question Banks, Syllabus files &amp; links.</p>
            </div>
            <button type="button" class="btn btn-soft-blue btn-sm" id="homeAddResourceBtn">+ Add Resource</button>
          </div>
          ${
            materials.length === 0
              ? `<div class="empty-state" style="padding: 24px 14px;">
                  <p style="font-size: 0.86rem; color: var(--text-secondary);">Upload PDF, DOCX, PPTX, TXT files or paste an academic URL to build your reusable study library.</p>
                </div>`
              : `<div class="compact-list">
                  ${materials
                    .map(
                      (m) => `
                    <div class="compact-item">
                      <div style="min-width: 0;">
                        <div style="font-weight: 700; font-size: 0.86rem; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">${esc(m.filename)}</div>
                        <div style="display: flex; gap: 6px; align-items: center; margin-top: 3px;">
                          <span class="badge badge-blue">${esc(docTypeBadgeLabel(m.docType))}</span>
                          <span style="font-size: 0.74rem; color: var(--text-secondary);">${esc(m.subjectName || "General")}</span>
                        </div>
                      </div>
                      <div style="display: flex; gap: 6px; flex-shrink: 0;">
                        <button type="button" class="btn btn-secondary btn-sm" data-open-home-mat="${esc(m.id)}">Open</button>
                        <button type="button" class="icon-btn delete" style="width: 30px; height: 30px;" data-del-home-mat="${esc(m.id)}" title="Delete">✕</button>
                      </div>
                    </div>`
                    )
                    .join("")}
                </div>`
          }
        </div>
      </section>
    `;

    root.querySelectorAll("[data-go-prep]").forEach((card) => {
      card.addEventListener("click", () => navigate(`prep/${card.dataset.goPrep}`));
    });

    document.getElementById("homeAnalyzeBtn")?.addEventListener("click", () => openAnalyzeMaterialsModal(ctx));
    document.getElementById("homeAddResourceBtn")?.addEventListener("click", () => openAnalyzeMaterialsModal(ctx));
    document.getElementById("homeSubjectsBtn")?.addEventListener("click", () => navigate("subjects"));
    document.getElementById("viewAllPdfsBtn")?.addEventListener("click", () => navigate("pdfs"));

    root.querySelectorAll("[data-prev-pdf]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const rec = (state.generatedPdfs || []).find((x) => x.id === btn.dataset.prevPdf);
        if (rec?.contentPayload) window.StudySpace.ViewsPrep.openPreviewModal(rec.contentPayload, ctx);
      });
    });

    root.querySelectorAll("[data-dl-pdf]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const rec = (state.generatedPdfs || []).find((x) => x.id === btn.dataset.dlPdf);
        if (rec?.contentPayload) {
          generateAcademicPdf(rec.contentPayload);
          showToast("Downloaded A4 PDF!");
        }
      });
    });

    root.querySelectorAll("[data-open-home-mat]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const m = (state.materials || []).find((x) => x.id === btn.dataset.openHomeMat);
        if (!m) return;
        if (m.sourceUrl && !m.localStored && !m.storagePath) {
          window.open(m.sourceUrl, "_blank", "noopener,noreferrer");
          return;
        }
        const ok = await openMaterialFile(m);
        if (!ok) showToast("File preview not available locally; re-upload if needed.", "warning");
      });
    });

    root.querySelectorAll("[data-del-home-mat]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const m = (state.materials || []).find((x) => x.id === btn.dataset.delHomeMat);
        if (!m) return;
        await removeMaterialFile(m);
        await mutateState((s) => {
          s.materials = (s.materials || []).filter((x) => x.id !== m.id);
        });
        showToast("Resource removed.", "warning");
      });
    });
  }

  /* ============================================================================
     2. COMMON ACADEMIC MATERIAL UPLOAD & ANALYSIS SYSTEM
     ============================================================================ */
  function normalizeQuestionFp(qText) {
    return String(qText || "")
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, " ")
      .replace(/\b(?:explain|discuss|describe|define|write|what|is|are|the|a|an|of|in|to|for|with|and|or)\b/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  function openAnalyzeMaterialsModal(ctx, onSavedCallback) {
    const { state, openModal, closeModal, showToast, mutateState, esc } = ctx;
    const savedMaterials = state.materials || [];
    let activeTab = "device"; // device | url | existing
    let pendingSources = [];

    openModal(`
      <div class="modal-header">
        <div>
          <h3>Academic Material Upload &amp; AI Analysis</h3>
          <p style="font-size: 0.82rem; color: var(--text-secondary);">Provide Syllabus, Question Bank, or Notes via file upload, URL, or saved resources.</p>
        </div>
        <button type="button" class="icon-btn" id="amClose">✕</button>
      </div>

      <div class="tabs-bar" style="margin-bottom: 14px;">
        <button type="button" class="tab-btn active" id="amTabDevice">Upload from Device</button>
        <button type="button" class="tab-btn" id="amTabUrl">Website URL</button>
        <button type="button" class="tab-btn" id="amTabExisting">Saved Resources (${savedMaterials.length})</button>
      </div>

      <!-- Option A: Device Upload -->
      <div id="amPaneDevice">
        <div class="form-group">
          <label for="amDocTypeDevice">Document Role</label>
          <select id="amDocTypeDevice" class="select-control">
            <option value="auto">Auto-detect (Syllabus / Question Bank / Notes)</option>
            <option value="syllabus">Official University Syllabus (Highest priority for modules)</option>
            <option value="question_bank">Question Bank (Original questions &amp; marks)</option>
            <option value="material">Study Material / Lecture Notes</option>
            <option value="past_paper">Previous Examination Paper</option>
          </select>
        </div>
        <div class="form-group">
          <label for="amMultiFiles">Select File(s) — PDF, DOCX, DOC, PPTX, PPT, TXT</label>
          <div class="upload-dropzone" style="padding: 18px;">
            <input type="file" id="amMultiFiles" accept=".pdf,.docx,.doc,.pptx,.ppt,.txt" multiple class="input-control" />
            <p style="font-size: 0.8rem; color: var(--text-secondary); margin-top: 8px;">Select one or multiple files together (e.g., Syllabus PDF + QB PDF) for unified module extraction.</p>
          </div>
        </div>
        <div style="display: flex; gap: 10px; justify-content: flex-end;">
          <button type="button" class="btn btn-secondary" id="amCancelA">Cancel</button>
          <button type="button" class="btn btn-primary" id="amAnalyzeDeviceBtn">Extract &amp; Analyze Materials</button>
        </div>
      </div>

      <!-- Option B: Website URL -->
      <div id="amPaneUrl" style="display: none;">
        <div class="form-group">
          <label for="amUrlInput">Public Study URL or PDF Link *</label>
          <input type="url" id="amUrlInput" class="input-control" placeholder="https://university.edu/syllabus.pdf or notes link" />
        </div>
        <div class="form-group">
          <label for="amUrlDocType">Content Type</label>
          <select id="amUrlDocType" class="select-control">
            <option value="url">Online Notes / Educational Article</option>
            <option value="syllabus">Official Syllabus Link</option>
            <option value="question_bank">Question Bank Link</option>
          </select>
        </div>
        <div id="amUrlError" class="auth-alert" style="margin-bottom: 12px;"></div>
        <div style="display: flex; gap: 10px; justify-content: flex-end;">
          <button type="button" class="btn btn-secondary" id="amCancelB">Cancel</button>
          <button type="button" class="btn btn-primary" id="amFetchUrlBtn">Fetch &amp; Analyze URL</button>
        </div>
      </div>

      <!-- Option C: Existing Saved Resources -->
      <div id="amPaneExisting" style="display: none;">
        ${
          savedMaterials.length === 0
            ? `<div class="empty-state" style="padding: 20px;"><p>No saved resources yet. Upload a document or fetch a URL first.</p></div>`
            : `<div class="compact-list" style="max-height: 240px; overflow-y: auto; margin-bottom: 14px;">
                ${savedMaterials
                  .map(
                    (m, idx) => `
                  <label class="compact-item" style="cursor: pointer;">
                    <div style="display: flex; align-items: center; gap: 10px;">
                      <input type="checkbox" class="am-saved-chk" value="${esc(m.id)}" ${idx === 0 ? "checked" : ""} />
                      <div>
                        <div style="font-weight: 700; font-size: 0.86rem;">${esc(m.filename)}</div>
                        <div style="font-size: 0.75rem; color: var(--text-secondary);">${esc(docTypeBadgeLabel(m.docType))} • ${esc(m.subjectName || "General")}</div>
                      </div>
                    </div>
                  </label>`
                  )
                  .join("")}
              </div>
              <div style="display: flex; gap: 10px; justify-content: flex-end;">
                <button type="button" class="btn btn-secondary" id="amCancelC">Cancel</button>
                <button type="button" class="btn btn-primary" id="amAnalyzeSavedBtn">Analyze Selected Resources</button>
              </div>`
        }
      </div>

      <div id="amStatusText" style="display: none; margin-top: 12px; font-size: 0.85rem; font-weight: 600; color: var(--purple-accent);"></div>
    `);

    const switchTab = (t) => {
      activeTab = t;
      document.getElementById("amTabDevice").classList.toggle("active", t === "device");
      document.getElementById("amTabUrl").classList.toggle("active", t === "url");
      document.getElementById("amTabExisting").classList.toggle("active", t === "existing");
      document.getElementById("amPaneDevice").style.display = t === "device" ? "block" : "none";
      document.getElementById("amPaneUrl").style.display = t === "url" ? "block" : "none";
      document.getElementById("amPaneExisting").style.display = t === "existing" ? "block" : "none";
    };

    document.getElementById("amTabDevice").onclick = () => switchTab("device");
    document.getElementById("amTabUrl").onclick = () => switchTab("url");
    document.getElementById("amTabExisting").onclick = () => switchTab("existing");
    document.getElementById("amClose").onclick = closeModal;
    document.getElementById("amCancelA")?.addEventListener("click", closeModal);
    document.getElementById("amCancelB")?.addEventListener("click", closeModal);
    document.getElementById("amCancelC")?.addEventListener("click", closeModal);

    const setStatus = (msg) => {
      const el = document.getElementById("amStatusText");
      if (!el) return;
      el.style.display = msg ? "block" : "none";
      el.textContent = msg || "";
    };

    const runAnalysisAndShowReview = async (sources, newlyCreatedMaterials) => {
      setStatus("Analyzing document structure, module boundaries, topics, and questions...");
      const analysis = await extractMaterialsViaBackend({ sources });

      // Persist newly uploaded materials cleanly
      if (newlyCreatedMaterials.length) {
        await mutateState((s) => {
          for (const mat of newlyCreatedMaterials) {
            mat.subjectName = analysis.subjectName || mat.subjectName;
            s.materials = [mat, ...(s.materials || []).filter((x) => x.id !== mat.id)];
          }
        });
      }

      renderAnalysisReviewScreen(ctx, analysis, onSavedCallback);
    };

    // Option A handler
    document.getElementById("amAnalyzeDeviceBtn").onclick = async () => {
      const files = Array.from(document.getElementById("amMultiFiles").files || []);
      if (!files.length) {
        showToast("Select at least one file (PDF, DOCX, DOC, PPTX, PPT, TXT).", "warning");
        return;
      }
      const btn = document.getElementById("amAnalyzeDeviceBtn");
      const docType = document.getElementById("amDocTypeDevice").value;
      btn.disabled = true;

      try {
        const sources = [];
        const newMats = [];
        for (const file of files) {
          setStatus(`Extracting text from ${file.name}...`);
          const parsed = await extractDocumentContent(file);
          const matId = uid("mat");
          const matMeta = await storeMaterialFile(
            {
              id: matId,
              filename: file.name,
              docType,
              subjectName: "Analyzing...",
              extractedText: parsed.text.slice(0, 18000),
              uploadedAt: new Date().toISOString()
            },
            file
          );
          newMats.push(matMeta);
          sources.push({
            text: parsed.text,
            filename: file.name,
            docType,
            pageImages: parsed.pageImages || []
          });
        }
        await runAnalysisAndShowReview(sources, newMats);
      } catch (err) {
        btn.disabled = false;
        setStatus("");
        showToast(err.message || "Could not extract file content.", "warning");
      }
    };

    // Option B handler (Website URL)
    document.getElementById("amFetchUrlBtn").onclick = async () => {
      const urlVal = document.getElementById("amUrlInput").value.trim();
      const docType = document.getElementById("amUrlDocType").value;
      const errBox = document.getElementById("amUrlError");
      const btn = document.getElementById("amFetchUrlBtn");
      errBox.classList.remove("show");
      errBox.textContent = "";

      if (!urlVal) {
        errBox.textContent = "Please enter a public website URL.";
        errBox.classList.add("show");
        return;
      }

      btn.disabled = true;
      setStatus("Fetching academic URL safely via backend...");
      const fetched = await fetchUrlViaBackend(urlVal);

      if (!fetched.ok) {
        btn.disabled = false;
        setStatus("");
        errBox.textContent = fetched.error || "Unable to access or parse this URL.";
        errBox.classList.add("show");
        return;
      }

      try {
        let extractedText = "";
        let filename = fetched.filename || fetched.title || urlVal;
        let storedFile = null;

        if (fetched.kind === "pdf" && fetched.pdfBase64) {
          setStatus(`Parsing linked PDF (${filename})...`);
          const parsedPdf = await extractFromBase64Pdf(fetched.pdfBase64, filename);
          extractedText = parsedPdf.text;
          storedFile = parsedPdf.file;
        } else {
          extractedText = fetched.text || "";
        }

        if (!extractedText || extractedText.trim().length < 25) {
          btn.disabled = false;
          setStatus("");
          errBox.textContent = "The URL loaded but yielded too little readable text (it may require JavaScript login or contain only images). Please download and upload the file directly.";
          errBox.classList.add("show");
          return;
        }

        const matMeta = await storeMaterialFile(
          {
            id: uid("mat"),
            filename,
            docType,
            sourceUrl: fetched.sourceUrl || urlVal,
            subjectName: "Web Resource",
            extractedText: extractedText.slice(0, 18000),
            uploadedAt: new Date().toISOString()
          },
          storedFile
        );

        await runAnalysisAndShowReview(
          [{ text: extractedText, filename, docType, pageImages: [] }],
          [matMeta]
        );
      } catch (err) {
        btn.disabled = false;
        setStatus("");
        errBox.textContent = err.message || "Failed to analyze fetched URL content.";
        errBox.classList.add("show");
      }
    };

    // Option C handler (Saved Resources)
    document.getElementById("amAnalyzeSavedBtn")?.addEventListener("click", async () => {
      const checkedIds = Array.from(document.querySelectorAll(".am-saved-chk:checked")).map((c) => c.value);
      if (!checkedIds.length) {
        showToast("Select at least one saved resource.", "warning");
        return;
      }
      const btn = document.getElementById("amAnalyzeSavedBtn");
      btn.disabled = true;

      try {
        const sources = [];
        for (const mid of checkedIds) {
          const mat = savedMaterials.find((x) => x.id === mid);
          if (!mat) continue;
          let text = mat.extractedText || "";
          let pageImages = [];
          if (!text) {
            const blob = await getMaterialFileBlob(mat.id);
            if (blob) {
              const file = new File([blob], mat.filename, { type: blob.type || "application/pdf" });
              const parsed = await extractDocumentContent(file);
              text = parsed.text;
              pageImages = parsed.pageImages || [];
            }
          }
          if (text) {
            sources.push({
              text,
              filename: mat.filename,
              docType: mat.docType || "auto",
              pageImages
            });
          }
        }

        if (!sources.length) {
          btn.disabled = false;
          showToast("No readable text found in selected saved files. Re-upload them if stored on another browser.", "warning");
          return;
        }
        await runAnalysisAndShowReview(sources, []);
      } catch (err) {
        btn.disabled = false;
        setStatus("");
        showToast(err.message || "Could not analyze saved files.", "warning");
      }
    });
  }

  function renderAnalysisReviewScreen(ctx, analysis, onSavedCallback) {
    const { openModal, closeModal, mutateState, showToast, esc, navigate } = ctx;
    let modules = (analysis.modules || []).map((m, idx) => ({
      moduleNumber: String(m.moduleNumber || idx + 1),
      title: m.title || m.name || `Module ${idx + 1}`,
      name: m.name || `Module ${m.moduleNumber || idx + 1}: ${m.title || `Module ${idx + 1}`}`,
      topics: Array.isArray(m.topics) ? m.topics : [],
      formulas: m.formulas || [],
      algorithms: m.algorithms || [],
      diagrams: m.diagrams || [],
      rawExcerpt: m.rawExcerpt || "",
      questionCount: m.questionCount || 0
    }));
    const questions = analysis.questions || [];
    const dupFiles = analysis.duplicateFiles || [];

    const drawReview = () => {
      openModal(`
        <div class="modal-header">
          <div>
            <h3>Academic Material Analysis Review</h3>
            <p style="font-size: 0.82rem; color: var(--text-secondary);">Verify detected subject, module boundaries, topics &amp; Question Bank items before saving.</p>
          </div>
          <button type="button" class="icon-btn" id="arClose">✕</button>
        </div>

        ${
          dupFiles.length
            ? `<div class="preview-notice" style="margin-bottom: 12px;">Duplicate document skipped: ${esc(dupFiles.join(", "))}</div>`
            : ""
        }
        ${
          analysis.notice
            ? `<div style="font-size: 0.82rem; color: var(--blue-accent); background: var(--blue-bg); border: 1px solid var(--blue-mid); padding: 9px 12px; border-radius: 9px; margin-bottom: 12px;">${esc(analysis.notice)}</div>`
            : ""
        }

        <div class="form-grid" style="margin-bottom: 12px;">
          <div class="form-group">
            <label for="arSubjectName">Detected Subject Name *</label>
            <input type="text" id="arSubjectName" class="input-control" value="${esc(analysis.subjectName || "")}" required />
          </div>
          <div class="form-group">
            <label for="arSubjectCode">Subject Code</label>
            <input type="text" id="arSubjectCode" class="input-control" value="${esc(analysis.subjectCode || "")}" placeholder="e.g., CS301" />
          </div>
        </div>

        <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px;">
          <strong style="font-size: 0.9rem;">Detected Modules (${modules.length}) • ${questions.length} Extracted Questions</strong>
          <button type="button" class="btn btn-soft-blue btn-sm" id="arAddModBtn">+ Add Module</button>
        </div>

        <div style="max-height: 44vh; overflow-y: auto; padding-right: 4px;">
          ${
            modules.length === 0
              ? `<div class="empty-state" style="padding: 18px;"><p>No modules detected automatically from headings. Click "+ Add Module" to define your module structure cleanly.</p></div>`
              : modules
                  .map(
                    (m, idx) => `
                <div class="sv-analysis-mod">
                  <div style="display: flex; gap: 8px; align-items: center; flex-wrap: wrap;">
                    <input type="text" class="input-control" style="width: 72px;" data-ar-mnum="${idx}" value="${esc(m.moduleNumber)}" title="Module Number" />
                    <input type="text" class="input-control" style="flex: 1; min-width: 180px;" data-ar-mtitle="${idx}" value="${esc(m.title)}" title="Module Title" />
                    <span class="badge badge-purple">${m.topics.length} Topics</span>
                    <span class="badge badge-blue">${m.questionCount || questions.filter((q) => String(q.moduleNumber) === String(m.moduleNumber)).length} Questions</span>
                    <button type="button" class="icon-btn delete" style="width: 30px; height: 30px;" data-ar-delmod="${idx}" title="Remove false module">✕</button>
                  </div>
                  <div class="sv-chip-list">
                    ${m.topics
                      .slice(0, 12)
                      .map((t) => `<span class="sv-chip">${esc(t.name)}</span>`)
                      .join("")}
                    ${m.topics.length > 12 ? `<span class="sv-chip">+${m.topics.length - 12} more</span>` : ""}
                  </div>
                </div>`
                  )
                  .join("")
          }
        </div>

        <div class="modal-actions">
          <button type="button" class="btn btn-secondary" id="arCancel">Cancel</button>
          <button type="button" class="btn btn-primary" id="arSaveBtn">Save Structured Subject</button>
        </div>
      `);

      document.getElementById("arClose").onclick = closeModal;
      document.getElementById("arCancel").onclick = closeModal;

      document.querySelectorAll("[data-ar-mnum]").forEach((inp) => {
        inp.oninput = () => {
          const i = Number(inp.dataset.arMnum);
          modules[i].moduleNumber = inp.value.trim();
        };
      });
      document.querySelectorAll("[data-ar-mtitle]").forEach((inp) => {
        inp.oninput = () => {
          const i = Number(inp.dataset.arMtitle);
          modules[i].title = inp.value.trim();
        };
      });
      document.querySelectorAll("[data-ar-delmod]").forEach((btn) => {
        btn.onclick = () => {
          modules.splice(Number(btn.dataset.arDelmod), 1);
          drawReview();
        };
      });
      document.getElementById("arAddModBtn").onclick = () => {
        const nextNum = String(modules.length + 1);
        modules.push({
          moduleNumber: nextNum,
          title: `Module ${nextNum} Topics`,
          topics: [],
          formulas: [],
          algorithms: [],
          diagrams: [],
          rawExcerpt: "",
          questionCount: 0
        });
        drawReview();
      };

      document.getElementById("arSaveBtn").onclick = async () => {
        const subjName = document.getElementById("arSubjectName").value.trim();
        const subjCode = document.getElementById("arSubjectCode").value.trim();
        if (!subjName) {
          showToast("Please enter a subject name.", "warning");
          return;
        }

        let savedSubjectRef = null;
        await mutateState((s) => {
          let targetSub = (s.subjects || []).find(
            (x) =>
              x.name.toLowerCase() === subjName.toLowerCase() ||
              (subjCode && x.code && x.code.toLowerCase() === subjCode.toLowerCase())
          );
          if (!targetSub) {
            targetSub = {
              id: uid("subj"),
              name: subjName,
              code: subjCode,
              createdAt: new Date().toISOString(),
              modules: []
            };
            s.subjects.push(targetSub);
          } else if (subjCode && !targetSub.code) {
            targetSub.code = subjCode;
          }

          const modIdByNum = new Map();
          for (const rm of modules) {
            const mNum = String(rm.moduleNumber || "").trim();
            const cleanTitle = String(rm.title || "").trim() || `Module ${mNum || "1"}`;
            const fullName = cleanTitle.toLowerCase().startsWith("module")
              ? cleanTitle
              : `Module ${mNum}: ${cleanTitle}`;

            let existingMod = targetSub.modules.find(
              (em) =>
                (mNum && String(em.moduleNumber) === mNum) ||
                em.name.toLowerCase() === fullName.toLowerCase()
            );

            if (!existingMod) {
              existingMod = {
                id: uid("mod"),
                moduleNumber: mNum,
                name: fullName,
                rawExcerpt: rm.rawExcerpt || "",
                formulas: rm.formulas || [],
                algorithms: rm.algorithms || [],
                diagrams: rm.diagrams || [],
                topics: []
              };
              targetSub.modules.push(existingMod);
            } else {
              existingMod.formulas = [...new Set([...(existingMod.formulas || []), ...(rm.formulas || [])])];
              existingMod.algorithms = [...new Set([...(existingMod.algorithms || []), ...(rm.algorithms || [])])];
              existingMod.diagrams = [...new Set([...(existingMod.diagrams || []), ...(rm.diagrams || [])])];
            }

            modIdByNum.set(mNum, existingMod.id);

            for (const rt of rm.topics || []) {
              const tName = typeof rt === "string" ? rt : rt.name;
              if (!tName || existingMod.topics.length >= 25) continue;
              const dupT = existingMod.topics.some((et) => et.name.toLowerCase() === tName.toLowerCase());
              if (!dupT) {
                existingMod.topics.push({
                  id: uid("top"),
                  name: tName,
                  importance: rt.importance || "Medium",
                  status: "Not Started",
                  subtopics: Array.isArray(rt.subtopics) ? rt.subtopics : [],
                  syllabusContext: rt.syllabusContext || "",
                  sourceRef: rt.sourceRef || "",
                  notes: "",
                  reminderDate: ""
                });
              }
            }
          }

          // Merge extracted questions with deduplication
          const existingFp = new Set((s.questions || []).map((q) => normalizeQuestionFp(q.question)));
          for (const q of questions) {
            const fp = normalizeQuestionFp(q.question);
            if (!fp || existingFp.has(fp)) continue;
            existingFp.add(fp);
            const matchedModId = modIdByNum.get(String(q.moduleNumber || "")) || targetSub.modules[0]?.id || "";
            s.questions.push({
              id: uid("q"),
              subjectId: targetSub.id,
              moduleId: matchedModId,
              moduleNumber: q.moduleNumber || "",
              moduleName: q.moduleName || "",
              topicName: q.topicName || "",
              question: q.question,
              part: q.part || "Part B",
              marks: q.marks || "5M",
              sourceRef: q.sourceRef || "",
              pageNumber: q.pageNumber || null,
              frequency: q.frequency || 1
            });
          }
          savedSubjectRef = targetSub;
        });

        closeModal();
        showToast(`Saved "${subjName}" with ${modules.length} module(s) & ${questions.length} questions!`);
        if (typeof onSavedCallback === "function") {
          onSavedCallback(savedSubjectRef);
        } else {
          navigate(`subjects/${savedSubjectRef.id}`);
        }
      };
    };

    drawReview();
  }

  function openCreateGoalModal(ctx) {
    openAnalyzeMaterialsModal(ctx);
  }

  /* ============================================================================
     3. MY SUBJECTS DRILL-DOWN & CHATGPT LEARNING
     ============================================================================ */
  function renderSubjectsView(root, ctx) {
    const { state, esc, navigate, mutateState, showToast } = ctx;
    const subjects = state.subjects || [];

    root.innerHTML = `
      <section class="page-header">
        <div class="page-title-group">
          <h2>My Subjects</h2>
          <p>Select a subject to inspect module boundaries, track topic progress, or launch exam preparation workflows.</p>
        </div>
        <button type="button" class="btn btn-primary" id="subjAnalyzeBtn">+ Upload &amp; Analyze Materials</button>
      </section>

      ${
        subjects.length === 0
          ? `<div class="card empty-state" style="padding: 36px;">
              <h4>No Subjects Added Yet</h4>
              <p style="margin-bottom: 16px;">Upload your Syllabus PDF, Question Bank, or Notes to automatically structure your subjects &amp; modules.</p>
              <button type="button" class="btn btn-primary" id="emptySubjBtn">Upload &amp; Analyze Materials</button>
            </div>`
          : `<div class="cards-grid">
              ${subjects
                .map((s) => {
                  const st = getSubjectStats(s);
                  const qCount = (state.questions || []).filter((q) => q.subjectId === s.id).length;
                  return `
                    <article class="card">
                      <div class="card-header">
                        <div>
                          <h3 class="card-title">${esc(s.name)}</h3>
                          <span class="card-subtitle">${s.code ? `${esc(s.code)} • ` : ""}${st.totalModules} Modules • ${qCount} QB Questions</span>
                        </div>
                        <span class="badge badge-purple">${st.percent}%</span>
                      </div>
                      <div class="progress-bar-track" style="margin-bottom: 14px;">
                        <div class="progress-bar-fill purple" style="width: ${st.percent}%;"></div>
                      </div>
                      <div style="display: flex; justify-content: space-between; font-size: 0.82rem; color: var(--text-secondary); margin-bottom: 14px;">
                        <span>${st.completedTopics} / ${st.totalTopics} Topics Done</span>
                      </div>
                      <div style="display: flex; gap: 8px;">
                        <button type="button" class="btn btn-primary btn-sm" style="flex: 1;" data-open-subj="${esc(s.id)}">Open Modules</button>
                        <button type="button" class="icon-btn delete" data-del-subj="${esc(s.id)}" title="Delete subject">✕</button>
                      </div>
                    </article>`;
                })
                .join("")}
            </div>`
      }
    `;

    document.getElementById("subjAnalyzeBtn")?.addEventListener("click", () => openAnalyzeMaterialsModal(ctx));
    document.getElementById("emptySubjBtn")?.addEventListener("click", () => openAnalyzeMaterialsModal(ctx));

    root.querySelectorAll("[data-open-subj]").forEach((b) => {
      b.addEventListener("click", () => navigate(`subjects/${b.dataset.openSubj}`));
    });
    root.querySelectorAll("[data-del-subj]").forEach((b) => {
      b.addEventListener("click", () => {
        const sid = b.dataset.delSubj;
        ctx.confirmAction("Delete Subject?", "This deletes all modules, topics, and linked questions for this subject.", async () => {
          await mutateState((s) => {
            s.subjects = s.subjects.filter((x) => x.id !== sid);
            s.questions = (s.questions || []).filter((q) => q.subjectId !== sid);
          });
          showToast("Subject removed.", "warning");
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
        <button type="button" id="bcAllSubj">My Subjects</button>
        <span>/</span>
        <span>${esc(subject.name)}</span>
      </div>

      <section class="page-header">
        <div class="page-title-group">
          <h2>${esc(subject.name)}${subject.code ? ` (${esc(subject.code)})` : ""}</h2>
          <p>${st.totalModules} Module(s) • ${st.completedTopics}/${st.totalTopics} Topics Completed (${st.percent}%)</p>
        </div>
        <div style="display: flex; gap: 10px; flex-wrap: wrap;">
          <button type="button" class="btn btn-soft-blue" id="sdAnalyzeBtn">+ Add Material to Subject</button>
          <button type="button" class="btn btn-primary" id="sdAddModBtn">+ Add Module</button>
        </div>
      </section>

      ${
        modules.length === 0
          ? `<div class="card empty-state" style="padding: 30px;"><p>No modules yet. Add a module manually or analyze a syllabus PDF.</p></div>`
          : `<div class="cards-grid">
              ${modules
                .map((m) => {
                  const ms = getModuleStats(m);
                  const mQs = (state.questions || []).filter((q) => q.subjectId === subject.id && q.moduleId === m.id).length;
                  return `
                    <article class="card">
                      <div class="card-header">
                        <div>
                          <h3 class="card-title">${esc(m.name)}</h3>
                          <span class="card-subtitle">${ms.total} Topics • ${mQs} QB Questions</span>
                        </div>
                        <span class="badge badge-green">${ms.percent}%</span>
                      </div>
                      <div class="progress-bar-track" style="margin-bottom: 12px;">
                        <div class="progress-bar-fill green" style="width: ${ms.percent}%;"></div>
                      </div>
                      <div style="display: flex; gap: 6px; flex-wrap: wrap; margin-bottom: 12px;">
                        <button type="button" class="btn btn-soft-blue btn-sm" data-prep-mod="qa|${esc(m.id)}">Q&amp;A</button>
                        <button type="button" class="btn btn-soft-purple btn-sm" data-prep-mod="topics|${esc(m.id)}">Topics</button>
                        <button type="button" class="btn btn-secondary btn-sm" data-prep-mod="revision|${esc(m.id)}">Revision</button>
                        <button type="button" class="btn btn-secondary btn-sm" data-prep-mod="important|${esc(m.id)}">Imp. Qs</button>
                      </div>
                      <div style="display: flex; gap: 8px;">
                        <button type="button" class="btn btn-primary btn-sm" style="flex: 1;" data-open-mod="${esc(m.id)}">View Topic Checklist</button>
                        <button type="button" class="icon-btn delete" data-del-mod="${esc(m.id)}" title="Delete module">✕</button>
                      </div>
                    </article>`;
                })
                .join("")}
            </div>`
      }
    `;

    document.getElementById("bcAllSubj")?.addEventListener("click", () => navigate("subjects"));
    document.getElementById("sdAnalyzeBtn")?.addEventListener("click", () => openAnalyzeMaterialsModal(ctx));

    document.getElementById("sdAddModBtn")?.addEventListener("click", () => {
      openModal(`
        <div class="modal-header">
          <h3>Add Module to ${esc(subject.name)}</h3>
          <button type="button" class="icon-btn" id="mClose">✕</button>
        </div>
        <form id="newModForm">
          <div class="form-group">
            <label for="newModName">Module Name *</label>
            <input type="text" id="newModName" class="input-control" placeholder="e.g., Module 1: Relational Model" required />
          </div>
          <div class="modal-actions">
            <button type="button" class="btn btn-secondary" id="mCancel">Cancel</button>
            <button type="submit" class="btn btn-primary">Add Module</button>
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
            sub.modules.push({ id: uid("mod"), moduleNumber: String(sub.modules.length + 1), name, rawExcerpt: "", topics: [] });
          }
        });
        closeModal();
        showToast("Module added!");
      };
    });

    root.querySelectorAll("[data-open-mod]").forEach((btn) => {
      btn.addEventListener("click", () => navigate(`subjects/${subjectId}/modules/${btn.dataset.openMod}`));
    });

    root.querySelectorAll("[data-prep-mod]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const [act, modId] = btn.dataset.prepMod.split("|");
        navigate(`prep/${act}/${subjectId}/${modId}`);
      });
    });

    root.querySelectorAll("[data-del-mod]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const mid = btn.dataset.delMod;
        ctx.confirmAction("Delete Module?", "Remove this module and all its topics?", async () => {
          await mutateState((s) => {
            const sub = s.subjects.find((x) => x.id === subjectId);
            if (sub) sub.modules = sub.modules.filter((m) => m.id !== mid);
          });
          showToast("Module deleted.", "warning");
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
    const modQuestions = (state.questions || []).filter((q) => q.subjectId === subjectId && q.moduleId === moduleId);

    root.innerHTML = `
      <div class="breadcrumb">
        <button type="button" id="bcSubjects">My Subjects</button>
        <span>/</span>
        <button type="button" id="bcSubject">${esc(subject.name)}</button>
        <span>/</span>
        <span>${esc(mod.name)}</span>
      </div>

      <section class="page-header">
        <div class="page-title-group">
          <h2>${esc(mod.name)}</h2>
          <p>${ms.completed} of ${ms.total} topics completed (${ms.percent}%) • ${modQuestions.length} Question Bank items</p>
        </div>
        <div style="display: flex; gap: 10px; flex-wrap: wrap;">
          <button type="button" class="btn btn-soft-purple" id="modGoRevisionBtn">Open Revision PDF</button>
          <button type="button" class="btn btn-primary" id="addTopicBtn">+ Add Topic</button>
        </div>
      </section>

      ${
        topics.length === 0
          ? `<div class="empty-state">
              <h4>No topics inside this module yet</h4>
              <p>Click "+ Add Topic" to add topics for ${esc(mod.name)}.</p>
            </div>`
          : `<div class="topic-list">
              ${topics
                .map((topic) => {
                  const isDone = topic.status === "Completed";
                  return `
                    <article class="topic-card ${isDone ? "completed" : ""}">
                      <div class="topic-main">
                        <button type="button" class="check-btn ${isDone ? "checked" : ""}" data-toggle-topic="${esc(topic.id)}" title="Mark as Completed">
                          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3"><polyline points="20 6 9 17 4 12"></polyline></svg>
                        </button>
                        <div>
                          <div style="display: flex; align-items: center; gap: 8px; flex-wrap: wrap;">
                            <span class="topic-title">${esc(topic.name)}</span>
                            <span class="badge ${impBadgeClass(topic.importance)}">${esc(topic.importance)}</span>
                            <span class="badge ${statusBadgeClass(topic.status)}">${isDone ? "✓ Completed" : esc(topic.status)}</span>
                            ${topic.reminderDate ? `<span class="badge badge-purple">Revise: ${esc(formatDisplayDate(topic.reminderDate))}</span>` : ""}
                          </div>
                          ${topic.subtopics?.length ? `<div class="topic-subtopics">Subtopics: ${esc(topic.subtopics.join(" • "))}</div>` : ""}
                          ${topic.notes ? `<div class="topic-subtopics" style="color: var(--blue-accent);">Note: ${esc(topic.notes)}</div>` : ""}
                        </div>
                      </div>
                      <div class="topic-controls">
                        <select class="compact-select" data-imp-topic="${esc(topic.id)}">
                          <option value="High" ${topic.importance === "High" ? "selected" : ""}>High</option>
                          <option value="Medium" ${topic.importance === "Medium" ? "selected" : ""}>Medium</option>
                          <option value="Low" ${topic.importance === "Low" ? "selected" : ""}>Low</option>
                        </select>
                        <select class="compact-select" data-status-topic="${esc(topic.id)}">
                          <option value="Not Started" ${topic.status === "Not Started" ? "selected" : ""}>Not Started</option>
                          <option value="In Progress" ${topic.status === "In Progress" ? "selected" : ""}>In Progress</option>
                          <option value="Completed" ${topic.status === "Completed" ? "selected" : ""}>Completed</option>
                        </select>
                        <button type="button" class="btn btn-secondary btn-sm" data-note-topic="${esc(topic.id)}">Notes</button>
                        <button type="button" class="btn btn-primary btn-sm" data-start-learn="${esc(topic.id)}">ChatGPT</button>
                        <button type="button" class="icon-btn delete" data-del-topic="${esc(topic.id)}" title="Delete">✕</button>
                      </div>
                    </article>`;
                })
                .join("")}
            </div>`
      }
    `;

    document.getElementById("bcSubjects").addEventListener("click", () => navigate("subjects"));
    document.getElementById("bcSubject").addEventListener("click", () => navigate(`subjects/${subjectId}`));
    document.getElementById("modGoRevisionBtn").addEventListener("click", () => navigate(`prep/revision/${subjectId}/${moduleId}`));

    document.getElementById("addTopicBtn").addEventListener("click", () => {
      openModal(`
        <div class="modal-header">
          <h3>Add Topic</h3>
          <button type="button" class="icon-btn" id="tClose">✕</button>
        </div>
        <form id="newTopicForm">
          <div class="form-group">
            <label for="newTopicName">Topic Name *</label>
            <input type="text" id="newTopicName" class="input-control" required />
          </div>
          <div class="form-group">
            <label for="newTopicImp">Importance</label>
            <select id="newTopicImp" class="select-control">
              <option value="High">High</option>
              <option value="Medium" selected>Medium</option>
              <option value="Low">Low</option>
            </select>
          </div>
          <div class="modal-actions">
            <button type="button" class="btn btn-secondary" id="tCancel">Cancel</button>
            <button type="submit" class="btn btn-primary">Save Topic</button>
          </div>
        </form>
      `);
      document.getElementById("tClose").onclick = closeModal;
      document.getElementById("tCancel").onclick = closeModal;
      document.getElementById("newTopicForm").onsubmit = async (e) => {
        e.preventDefault();
        const name = document.getElementById("newTopicName").value.trim();
        const importance = document.getElementById("newTopicImp").value;
        if (!name) return;
        await mutateState((s) => {
          const targetMod = s.subjects.find((x) => x.id === subjectId)?.modules.find((m) => m.id === moduleId);
          if (targetMod) {
            targetMod.topics.push({
              id: uid("top"),
              name,
              importance,
              status: "Not Started",
              subtopics: [],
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
        showToast("Topic progress updated!");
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
        ctx.confirmAction("Delete Topic?", "Remove this topic from the module?", async () => {
          await mutateState((s) => {
            const targetMod = s.subjects.find((x) => x.id === subjectId)?.modules.find((m) => m.id === moduleId);
            if (targetMod) targetMod.topics = targetMod.topics.filter((t) => t.id !== tid);
          });
          showToast("Topic deleted.", "warning");
        });
      });
    });
  }

  /* ============================================================================
     4. MY PDFs (GENERATED STUDY PDFs + UPLOADED ACADEMIC RESOURCES)
     ============================================================================ */
  function renderMaterialsView(root, ctx) {
    const { state, esc, mutateState, showToast } = ctx;
    const materials = state.materials || [];
    const generatedPdfs = state.generatedPdfs || [];

    root.innerHTML = `
      <section class="page-header">
        <div class="page-title-group">
          <h2>My PDFs &amp; Academic Resources</h2>
          <p>Access generated module preparation PDFs and manage uploaded Syllabus, Question Bank &amp; Notes files.</p>
        </div>
        <button type="button" class="btn btn-primary" id="openUploadPdfModalBtn">+ Upload &amp; Analyze Materials</button>
      </section>

      <section class="card" style="margin-bottom: 20px;">
        <div class="card-header">
          <h3 class="card-title">Generated Study PDFs (${generatedPdfs.length})</h3>
        </div>
        ${
          generatedPdfs.length === 0
            ? `<div class="empty-state" style="padding: 24px;"><p>No generated PDFs yet. Open Q&amp;A, Topics, Revision, or Important Questions from Home to create module PDFs.</p></div>`
            : `<div class="compact-list">
                ${generatedPdfs
                  .map(
                    (p) => `
                  <div class="compact-item">
                    <div>
                      <div style="font-weight: 700; font-size: 0.9rem;">${esc(p.title)}</div>
                      <div style="display: flex; gap: 8px; flex-wrap: wrap; align-items: center; margin-top: 4px;">
                        <span class="badge badge-purple">${esc(activityBadgeLabel(p.activity))}</span>
                        <span style="font-size: 0.78rem; color: var(--text-secondary);">${esc(p.subjectName)} • ${esc(p.moduleName)} • ${esc(formatDisplayDate(p.generatedAt))}</span>
                      </div>
                    </div>
                    <div style="display: flex; gap: 8px;">
                      ${p.contentPayload ? `<button type="button" class="btn btn-secondary btn-sm" data-lib-prev="${esc(p.id)}">Preview</button>` : ""}
                      ${p.contentPayload ? `<button type="button" class="btn btn-soft-blue btn-sm" data-lib-dl="${esc(p.id)}">Download</button>` : ""}
                      <button type="button" class="icon-btn delete" style="width: 32px; height: 32px;" data-lib-delpdf="${esc(p.id)}" title="Delete">✕</button>
                    </div>
                  </div>`
                  )
                  .join("")}
              </div>`
        }
      </section>

      <section class="card">
        <div class="card-header">
          <h3 class="card-title">Uploaded Academic Resources (${materials.length})</h3>
        </div>
        ${
          materials.length === 0
            ? `<div class="empty-state" style="padding: 24px;"><p>No uploaded files or web resources yet.</p></div>`
            : `<div class="compact-list">
                ${materials
                  .map(
                    (m) => `
                  <div class="compact-item">
                    <div>
                      <div style="font-weight: 700; font-size: 0.9rem;">${esc(m.filename)}</div>
                      <div style="display: flex; gap: 8px; align-items: center; margin-top: 4px;">
                        <span class="badge badge-blue">${esc(docTypeBadgeLabel(m.docType))}</span>
                        <span style="font-size: 0.78rem; color: var(--text-secondary);">${esc(m.subjectName || "General")} • ${esc(formatDisplayDate(m.uploadedAt))}</span>
                      </div>
                    </div>
                    <div style="display: flex; gap: 8px;">
                      <button type="button" class="btn btn-soft-blue btn-sm" data-open-mat="${esc(m.id)}">Open</button>
                      <button type="button" class="icon-btn delete" style="width: 32px; height: 32px;" data-del-mat="${esc(m.id)}" title="Delete">✕</button>
                    </div>
                  </div>`
                  )
                  .join("")}
              </div>`
        }
      </section>
    `;

    document.getElementById("openUploadPdfModalBtn")?.addEventListener("click", () => openAnalyzeMaterialsModal(ctx));

    root.querySelectorAll("[data-lib-prev]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const rec = generatedPdfs.find((x) => x.id === btn.dataset.libPrev);
        if (rec?.contentPayload) window.StudySpace.ViewsPrep.openPreviewModal(rec.contentPayload, ctx);
      });
    });

    root.querySelectorAll("[data-lib-dl]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const rec = generatedPdfs.find((x) => x.id === btn.dataset.libDl);
        if (rec?.contentPayload) {
          generateAcademicPdf(rec.contentPayload);
          showToast("Downloaded A4 PDF!");
        }
      });
    });

    root.querySelectorAll("[data-lib-delpdf]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const pid = btn.dataset.libDelpdf;
        await mutateState((s) => {
          s.generatedPdfs = (s.generatedPdfs || []).filter((x) => x.id !== pid);
        });
        showToast("PDF entry deleted.", "warning");
      });
    });

    root.querySelectorAll("[data-open-mat]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const m = materials.find((x) => x.id === btn.dataset.openMat);
        if (!m) return;
        if (m.sourceUrl && !m.localStored && !m.storagePath) {
          window.open(m.sourceUrl, "_blank", "noopener,noreferrer");
          return;
        }
        const ok = await openMaterialFile(m);
        if (!ok) showToast("File blob not available locally.", "warning");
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
        showToast("Resource deleted.", "warning");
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
        <h3>ChatGPT Learning Prompt Ready</h3>
        <button type="button" class="icon-btn" id="mClose">✕</button>
      </div>
      <p style="font-size: 0.85rem; color: var(--text-secondary); margin-bottom: 10px;">
        Opened ChatGPT in a new tab with your topic-specific prompt for <strong>${esc(topic.name)}</strong>.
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
    openAnalyzeMaterialsModal,
    openCreateGoalModal,
    renderSubjectsView,
    renderSubjectDetailView,
    renderModuleTopicsView,
    renderMaterialsView,
    launchChatGptForTopic
  };
})();
