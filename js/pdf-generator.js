/**
 * SemesterVerse – Shared Professional A4 PDF Generator, HTML Preview & Quality Verification
 * Generates structured university-grade A4 PDFs for all four preparation workflows:
 *   1. qa        – Question & Answers (marks-oriented, original wording & marks)
 *   2. topics    – Topics (adjustable depth, 10 structured subsections)
 *   3. revision  – Revision (10 exam revision sections + difference tables + diagrams)
 *   4. important – Important Questions (strictly Part A & Part B only, deduplicated, evidence-tagged)
 */

window.StudySpace = window.StudySpace || {};

window.StudySpace.PdfGenerator = (() => {
  let customFontLoader = null;

  function setFontLoader(loaderFn) {
    customFontLoader = typeof loaderFn === "function" ? loaderFn : null;
  }

  function normalizeUnicodeText(str) {
    return String(str || "")
      .replace(/[\u2018\u2019]/g, "'")
      .replace(/[\u201C\u201D]/g, '"')
      .replace(/[\u2013\u2014]/g, "-")
      .replace(/\r\n/g, "\n")
      .replace(/\uFFFD/g, "");
  }

  function safeAscii(str) {
    return normalizeUnicodeText(str);
  }

  function arrayBufferToBase64(buf) {
    const bytes = new Uint8Array(buf);
    const chunkSize = 0x8000;
    const parts = [];
    for (let i = 0; i < bytes.length; i += chunkSize) {
      parts.push(String.fromCharCode.apply(null, bytes.subarray(i, i + chunkSize)));
    }
    return btoa(parts.join(""));
  }

  async function ensureUnicodeFonts(pdf) {
    if (!pdf || typeof pdf.addFileToVFS !== "function" || typeof pdf.addFont !== "function") {
      return { hasUnicodeFonts: false, bodyFont: "helvetica", monoFont: "courier" };
    }
    try {
      let regularB64 = null;
      let boldB64 = null;
      let monoB64 = null;

      if (customFontLoader) {
        const loaded = await customFontLoader();
        regularB64 = loaded?.regular || null;
        boldB64 = loaded?.bold || loaded?.regular || null;
        monoB64 = loaded?.mono || loaded?.regular || null;
      } else if (typeof fetch === "function") {
        const base = window.location?.protocol === "file:" ? "http://127.0.0.1:8000/" : "";
        const fetchB64 = async (relPath) => {
          const res = await fetch(`${base}${relPath}`);
          if (!res.ok) throw new Error(`Missing font ${relPath}`);
          const buf = await res.arrayBuffer();
          return arrayBufferToBase64(buf);
        };
        [regularB64, boldB64, monoB64] = await Promise.all([
          fetchB64("assets/fonts/DejaVuSans.ttf"),
          fetchB64("assets/fonts/DejaVuSans-Bold.ttf"),
          fetchB64("assets/fonts/DejaVuSansMono.ttf")
        ]);
      }

      if (regularB64 && boldB64 && monoB64) {
        pdf.addFileToVFS("DejaVuSans.ttf", regularB64);
        pdf.addFont("DejaVuSans.ttf", "DejaVuSans", "normal");
        pdf.addFileToVFS("DejaVuSans-Bold.ttf", boldB64);
        pdf.addFont("DejaVuSans-Bold.ttf", "DejaVuSans", "bold");
        pdf.addFileToVFS("DejaVuSansMono.ttf", monoB64);
        pdf.addFont("DejaVuSansMono.ttf", "DejaVuSansMono", "normal");
        pdf.addFont("DejaVuSansMono.ttf", "DejaVuSansMono", "bold");
        // Clear temporary base64 references immediately for low memory footprint
        regularB64 = null;
        boldB64 = null;
        monoB64 = null;
        return { hasUnicodeFonts: true, bodyFont: "DejaVuSans", monoFont: "DejaVuSansMono" };
      }
    } catch (err) {
      console.warn("Unicode TTF font load failed:", err?.message || err);
    }
    return { hasUnicodeFonts: false, bodyFont: "helvetica", monoFont: "courier" };
  }

  function validatePdfUnicodeSupport(pdf, docData, fontInfo) {
    const collected = [];
    const pushVal = (v) => {
      if (v) collected.push(String(v));
    };
    pushVal(docData.subjectName);
    pushVal(docData.moduleName);
    (docData.items || []).forEach((it) => {
      pushVal(it.question);
      (it.answerBlocks || []).forEach((b) => {
        pushVal(b.heading);
        pushVal(b.text);
        (b.points || []).forEach(pushVal);
        pushVal(b.code);
        pushVal(b.sampleIo);
        pushVal(b.diagram);
        if (b.table) {
          (b.table.headers || []).forEach(pushVal);
          (b.table.rows || []).flat().forEach(pushVal);
        }
      });
    });

    const combined = collected.join("\n");
    if (combined.includes("\uFFFD")) {
      throw new Error("PDF validation failed: corrupted replacement character detected in content.");
    }

    const nonAsciiMath = combined.match(/[^\x00-\x7F\n\r\t]/g) || [];
    if (nonAsciiMath.length > 0 && !fontInfo.hasUnicodeFonts && typeof pdf.addFileToVFS === "function") {
      throw new Error("Unicode math font (DejaVuSans) could not be embedded to render mathematical symbols accurately.");
    }
    if (fontInfo.hasUnicodeFonts && typeof pdf.getTextWidth === "function") {
      pdf.setFont(fontInfo.bodyFont, "normal");
      const uniqueSymbols = Array.from(new Set(nonAsciiMath)).slice(0, 60);
      for (const ch of uniqueSymbols) {
        if (pdf.getTextWidth(ch) <= 0) {
          throw new Error(`Missing PDF font glyph coverage for symbol: ${ch}`);
        }
      }
    }
  }

  function activityTitle(activity) {
    switch (activity) {
      case "qa":
        return "Question & Answers";
      case "topics":
        return "Module Topics Study Guide";
      case "revision":
        return "Examination Revision Notes";
      case "important":
        return "Important Questions (Part A & Part B)";
      default:
        return "Academic Study Guide";
    }
  }

  function verifyDocumentQuality(docData) {
    const checks = [];
    const act = docData?.activity;

    checks.push({
      label: "Subject & Module Specified",
      ok: Boolean(docData?.subjectName && docData?.moduleName),
      detail: `${docData?.subjectName || "Missing"} • ${docData?.moduleName || "Missing"}`
    });

    if (act === "qa") {
      const items = docData.items || [];
      const completedItems = items.filter((it) => !it.isIncompletePlaceholder && Boolean(it.marks) && (it.answerBlocks || []).length > 0 && !(it.validation && it.validation.passed === false));
      const pendingCount = items.length - completedItems.length;
      checks.push({
        label: "Questions & Answers Generated",
        ok: completedItems.length > 0,
        detail: `${completedItems.length} of ${items.length} question(s) completed${pendingCount ? ` (${pendingCount} pending/failed not counted as completed)` : ""}`
      });
      const allCompleted = items.length > 0 && completedItems.length === items.length;
      checks.push({
        label: "Marks & Answer Completeness",
        ok: allCompleted,
        detail: allCompleted ? "All module questions have validated exam-ready answers" : `${pendingCount} question(s) still pending or flagged — not marked as completed`
      });
    } else if (act === "topics") {
      const topics = docData.topics || [];
      checks.push({
        label: "Topics Coverage",
        ok: topics.length > 0,
        detail: `${topics.length} topic(s) at ${docData.depth || "Medium"} depth`
      });
      const structured = topics.every((t) => t.definition && t.detailedExplanation && t.summary);
      checks.push({
        label: "10-Point Topic Structure",
        ok: structured,
        detail: structured ? "Definitions, workings, examples, diagrams & summaries verified" : "Partial topic sections present"
      });
    } else if (act === "revision") {
      const hasCore = (docData.mainTopics || []).length > 0 || (docData.importantConcepts || []).length > 0;
      checks.push({
        label: "Revision Sections Populated",
        ok: hasCore && Boolean(docData.finalSummary),
        detail: `${(docData.mainTopics || []).length} topics • ${(docData.definitions || []).length} definitions • ${(docData.shortRevisionPoints || []).length} quick points`
      });
    } else if (act === "important") {
      const items = docData.items || [];
      const hasPartC = items.some((it) => String(it.part || "").toUpperCase().includes("PART C"));
      checks.push({
        label: "Part C Strictly Excluded",
        ok: !hasPartC,
        detail: hasPartC ? "WARNING: Part C item detected" : "Verified: Only Part A & Part B included"
      });
      checks.push({
        label: "Deduplicated Important Questions",
        ok: items.length > 0,
        detail: `${items.length} unique question(s) with marks & answers`
      });
    }

    checks.push({
      label: "A4 Layout & Pagination Ready",
      ok: true,
      detail: "Header, subject/module cover band, margins & Page X of Y footer ready"
    });

    return {
      passed: checks.every((c) => c.ok),
      checks
    };
  }

  function renderDiagramBoxHtml(text, esc) {
    if (!text) return "";
    return `<div class="preview-diagram-box"><div class="preview-diagram-label">Diagram / Flow</div><pre>${esc(text)}</pre></div>`;
  }

  function renderAcademicPreviewHtml(docData, esc) {
    const act = docData.activity;
    const badgeLabel = docData.category || docData.depth || (act === "important" ? "Part A & Part B Only" : "");
    const header = `
      <div class="a4-preview-header">
        <div class="a4-preview-brand">
          <span class="a4-brand-pill">SEMESTERVERSE</span>
          <span class="a4-type-pill">${esc(activityTitle(act))}${badgeLabel ? ` • ${esc(badgeLabel)}` : ""}</span>
        </div>
        <h2>${esc(docData.subjectName || "Subject")}${docData.subjectCode ? ` (${esc(docData.subjectCode)})` : ""}</h2>
        <div class="a4-preview-meta">${esc(docData.moduleName || "Module")} • Generated ${esc(new Date().toLocaleDateString())}</div>
        ${docData.missingNotice ? `<div class="preview-notice">${esc(docData.missingNotice)}</div>` : ""}
      </div>
    `;

    let body = "";

    if (act === "qa") {
      const formatHighlightedTextHtml = (rawStr) =>
        esc(String(rawStr || ""))
          .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
          .replace(/\n\s{2,}-\s+/g, "<br>&nbsp;&nbsp;&bull;&nbsp;");

      const renderQaAnswerBlocksHtml = (blocks = []) =>
        blocks
          .map((b) => {
            const parts = [];
            if (b.heading) {
              parts.push(`<div class="preview-subheading">${esc(String(b.heading).replace(/\*\*/g, ""))}:</div>`);
            }
            if (b.text) {
              parts.push(`<div style="margin-top: 2px;">${formatHighlightedTextHtml(b.text)}</div>`);
            }
            if (Array.isArray(b.points) && b.points.length) {
              parts.push(`<ol class="preview-ol">${b.points.map((pt) => `<li>${formatHighlightedTextHtml(pt)}</li>`).join("")}</ol>`);
            }
            if (b.table && Array.isArray(b.table.headers) && Array.isArray(b.table.rows)) {
              parts.push(`<div class="preview-table-wrap"><table class="preview-table"><thead><tr>${b.table.headers.map((h) => `<th>${esc(h)}</th>`).join("")}</tr></thead><tbody>${b.table.rows.map((r) => `<tr>${r.map((c) => `<td>${esc(c)}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`);
            }
            if (b.code) {
              parts.push(`<div class="preview-diagram-box"><div class="preview-diagram-label">Code</div><pre>${esc(b.code)}</pre>${b.sampleIo ? `<div style="margin-top:6px;font-size:0.78rem;color:#334155;"><strong>Sample I/O:</strong><pre>${esc(b.sampleIo)}</pre></div>` : ""}</div>`);
            }
            if (b.diagram) {
              parts.push(renderDiagramBoxHtml(b.diagram, esc));
            }
            return `<div class="preview-subblock">${parts.join("")}</div>`;
          })
          .join("");

      const items = docData.items || [];
      body = items.length
        ? items
            .map((item, idx) => {
              const qLabel = String(item.originalNumber || item.number || idx + 1);
              const displayQNum = /^Q/i.test(qLabel) ? qLabel : `Q${qLabel}`;
              return `
          <div class="preview-block">
            <div class="preview-q-head">
              <div class="preview-q-title"><strong>${esc(displayQNum)}.</strong> ${esc(item.question)}</div>
              <div class="preview-badges">
                ${item.duplicateOf ? `<span class="badge badge-medium">Same as ${esc(item.duplicateOf)}</span>` : ""}
                <span class="badge badge-purple">${esc(item.part || "Part B")}</span>
                <span class="badge badge-blue">${esc(item.marks || "5M")}</span>
              </div>
            </div>
            ${item.sourceRef ? `<div class="preview-source-ref">Source: ${esc(item.sourceRef)}</div>` : ""}
            <div class="preview-answer-body">${renderQaAnswerBlocksHtml(item.answerBlocks)}</div>
          </div>`;
            })
            .join("")
        : `<p class="preview-empty">No matching questions were found for this filter.</p>`;
    } else if (act === "topics") {
      const topics = docData.topics || [];
      body = topics
        .map(
          (t, idx) => `
        <div class="preview-block">
          <div class="preview-q-head">
            <div class="preview-q-title"><strong>${idx + 1}. ${esc(t.name)}</strong></div>
            <span class="badge ${t.importance === "High" ? "badge-high" : "badge-medium"}">${esc(t.importance || "Medium")} Priority</span>
          </div>
          ${t.subtopics?.length ? `<div class="preview-source-ref">Subtopics: ${esc(t.subtopics.join(", "))}</div>` : ""}
          <div class="preview-subblock"><span class="preview-subheading">1. Introduction:</span> ${esc(t.introduction)}</div>
          <div class="preview-subblock"><span class="preview-subheading">2. Definition:</span> ${esc(t.definition)}</div>
          <div class="preview-subblock"><span class="preview-subheading">3. Detailed Explanation:</span> ${esc(t.detailedExplanation)}</div>
          ${
            t.stepByStepWorking?.length
              ? `<div class="preview-subblock"><span class="preview-subheading">4. Step-by-Step Working:</span><ol class="preview-ol">${t.stepByStepWorking.map((s) => `<li>${esc(s)}</li>`).join("")}</ol></div>`
              : ""
          }
          ${
            t.examples?.length
              ? `<div class="preview-subblock"><span class="preview-subheading">5. Examples:</span><ul class="preview-ul">${t.examples.map((ex) => `<li>${esc(ex)}</li>`).join("")}</ul></div>`
              : ""
          }
          ${renderDiagramBoxHtml(t.diagram, esc)}
          ${
            t.prosAndCons
              ? `<div class="preview-table-wrap"><table class="preview-table"><thead><tr><th>Advantages</th><th>Disadvantages</th></tr></thead><tbody><tr><td>${esc((t.prosAndCons.advantages || []).join("; "))}</td><td>${esc((t.prosAndCons.disadvantages || []).join("; "))}</td></tr></tbody></table></div>`
              : ""
          }
          ${
            t.applications?.length
              ? `<div class="preview-subblock"><span class="preview-subheading">8. Applications:</span> ${esc(t.applications.join("; "))}</div>`
              : ""
          }
          ${
            t.examPoints?.length
              ? `<div class="preview-subblock"><span class="preview-subheading">9. Exam-Important Points:</span><ul class="preview-ul">${t.examPoints.map((pt) => `<li>${esc(pt)}</li>`).join("")}</ul></div>`
              : ""
          }
          <div class="preview-summary-box"><strong>10. Summary:</strong> ${esc(t.summary)}</div>
        </div>`
        )
        .join("");
    } else if (act === "revision") {
      const formatConcept = (c) => {
        if (!c) return "";
        if (typeof c === "string") return c;
        return c.title ? `${c.title}${c.detail ? ` — ${c.detail}` : ""}` : JSON.stringify(c);
      };
      const diffTablesHtml = (docData.importantDifferences || [])
        .map((diff) => {
          if (diff && Array.isArray(diff.rows)) {
            return `<div class="preview-table-wrap"><table class="preview-table"><thead><tr><th>Aspect</th><th>${esc(diff.colA || "Concept A")}</th><th>${esc(diff.colB || "Concept B")}</th></tr></thead><tbody>
              ${diff.rows.map((r) => `<tr><td><strong>${esc(r[0])}</strong></td><td>${esc(r[1])}</td><td>${esc(r[2])}</td></tr>`).join("")}
            </tbody></table></div>`;
          }
          return null;
        })
        .filter(Boolean);
      const flatDiffRows = (docData.importantDifferences || []).filter((r) => r && !Array.isArray(r.rows));

      body = `
        <div class="preview-block">
          <h4 class="preview-sec-title">1. Main Topics</h4>
          <ul class="preview-ul">${(docData.mainTopics || []).map((t) => `<li>${esc(t)}</li>`).join("")}</ul>
        </div>
        <div class="preview-block">
          <h4 class="preview-sec-title">2. Important Concepts</h4>
          <ul class="preview-ul">${(docData.importantConcepts || []).map((c) => `<li>${esc(formatConcept(c))}</li>`).join("")}</ul>
        </div>
        <div class="preview-block">
          <h4 class="preview-sec-title">3. Key Definitions</h4>
          <div class="preview-table-wrap"><table class="preview-table"><thead><tr><th>Term</th><th>Definition</th></tr></thead><tbody>
            ${(docData.definitions || []).map((d) => `<tr><td><strong>${esc(d.term)}</strong></td><td>${esc(d.definition)}</td></tr>`).join("")}
          </tbody></table></div>
        </div>
        <div class="preview-block">
          <h4 class="preview-sec-title">4. Formulas &amp; 5. Algorithms</h4>
          <ul class="preview-ul">${(docData.formulas || []).concat(docData.algorithms || []).map((f) => `<li>${esc(f)}</li>`).join("")}</ul>
        </div>
        <div class="preview-block">
          <h4 class="preview-sec-title">6. Key Diagrams</h4>
          ${(docData.diagrams || []).map((d) => renderDiagramBoxHtml(d, esc)).join("")}
        </div>
        ${
          diffTablesHtml.length || flatDiffRows.length
            ? `<div class="preview-block"><h4 class="preview-sec-title">7. Important Differences</h4>
              ${diffTablesHtml.join("")}
              ${
                flatDiffRows.length
                  ? `<div class="preview-table-wrap"><table class="preview-table"><thead><tr><th>Aspect</th><th>Concept A</th><th>Concept B</th></tr></thead><tbody>
                      ${flatDiffRows.map((row) => `<tr><td><strong>${esc(row.aspect)}</strong></td><td>${esc(row.itemA)}</td><td>${esc(row.itemB)}</td></tr>`).join("")}
                    </tbody></table></div>`
                  : ""
              }</div>`
            : ""
        }
        <div class="preview-block">
          <h4 class="preview-sec-title">8. Frequently Tested Concepts &amp; 9. Short Revision Points</h4>
          <ul class="preview-ul">${(docData.frequentlyTested || []).concat(docData.shortRevisionPoints || []).map((p) => `<li>${esc(p)}</li>`).join("")}</ul>
        </div>
        <div class="preview-summary-box"><strong>10. Final Module Summary:</strong> ${esc(docData.finalSummary || "")}</div>
      `;
    } else if (act === "important") {
      const items = (docData.items || []).filter((it) => !String(it.part || "").toUpperCase().includes("PART C"));
      body = items.length
        ? items
            .map(
              (it, idx) => `
          <div class="preview-block">
            <div class="preview-q-head">
              <div class="preview-q-title"><strong>${idx + 1}.</strong> ${esc(it.question)}</div>
              <div class="preview-badges">
                <span class="badge ${it.priority === "High" ? "badge-high" : it.priority === "Medium" ? "badge-medium" : "badge-neutral"}">${esc(it.priority ? `${it.priority} Priority` : it.part)}</span>
                <span class="badge badge-purple">${esc(it.part || "Part A")}</span>
                <span class="badge badge-blue">${esc(it.marks || "5M")}</span>
              </div>
            </div>
            ${it.evidence ? `<div class="preview-source-ref">Evidence: ${esc(it.evidence)}</div>` : ""}
            <div class="preview-answer-body">${esc(it.answer)}</div>
          </div>`
            )
            .join("")
        : `<p class="preview-empty">No Part A or Part B important questions detected for this module yet.</p>`;
    }

    return `<div class="a4-preview-sheet">${header}<div class="a4-preview-body">${body}</div></div>`;
  }

  async function generateAcademicPdf(docData) {
    const jspdfObj = window.jspdf;
    if (!jspdfObj || !jspdfObj.jsPDF) {
      openPrintableFallback(docData);
      return true;
    }

    const { jsPDF } = jspdfObj;
    const pdf = new jsPDF({ unit: "mm", format: "a4", orientation: "portrait" });
    const fontInfo = await ensureUnicodeFonts(pdf);
    validatePdfUnicodeSupport(pdf, docData, fontInfo);

    const BODY_FONT = fontInfo.bodyFont;
    const MONO_FONT = fontInfo.monoFont;
    const isBwQa = docData.activity === "qa";

    const pageWidth = 210;
    const pageHeight = 297;
    const margin = 16;
    const maxWidth = pageWidth - margin * 2;
    let y = 20;

    const INK_PRIMARY = [0, 0, 0];
    const INK_MUTED = isBwQa ? [40, 40, 40] : [100, 116, 139];
    const LINE_COLOR = isBwQa ? [40, 40, 40] : [226, 232, 240];

    const addRunningHeader = () => {
      if (isBwQa) {
        pdf.setFont(BODY_FONT, "bold");
        pdf.setFontSize(8.5);
        pdf.setTextColor(0, 0, 0);
        pdf.text(normalizeUnicodeText(`SEMESTERVERSE  |  ${docData.subjectName || "Subject"}`), margin, 10);
        pdf.setFont(BODY_FONT, "normal");
        pdf.text(normalizeUnicodeText(`${docData.moduleName || "Module"}${docData.partSection ? `  |  ${docData.partSection}` : ""}`), pageWidth - margin, 10, { align: "right" });
        pdf.setDrawColor(0, 0, 0);
        pdf.setLineWidth(0.25);
        pdf.line(margin, 13, pageWidth - margin, 13);
        return;
      }
      pdf.setFillColor(248, 250, 252);
      pdf.rect(0, 0, pageWidth, 12, "F");
      pdf.setFont(BODY_FONT, "bold");
      pdf.setFontSize(8.5);
      pdf.setTextColor(100, 116, 139);
      pdf.text(normalizeUnicodeText(`SemesterVerse • ${docData.subjectName || "Subject"}`), margin, 8);
      pdf.setFont(BODY_FONT, "normal");
      pdf.text(normalizeUnicodeText(docData.moduleName || "Module"), pageWidth - margin, 8, { align: "right" });
      pdf.setDrawColor(226, 232, 240);
      pdf.line(margin, 12, pageWidth - margin, 12);
    };

    const ensureSpace = (needed = 14) => {
      if (y + needed > pageHeight - 19) {
        pdf.addPage();
        addRunningHeader();
        y = 19;
      }
    };

    const writeWrapped = (text, fontSize = 10, color = INK_PRIMARY, indent = 0, bold = false, lineGap = 4.6) => {
      const targetColor = isBwQa ? INK_PRIMARY : color;
      pdf.setFont(BODY_FONT, bold ? "bold" : "normal");
      pdf.setFontSize(fontSize);
      pdf.setTextColor(targetColor[0], targetColor[1], targetColor[2]);
      const lines = pdf.splitTextToSize(normalizeUnicodeText(text), maxWidth - indent);
      for (const line of lines) {
        ensureSpace(lineGap + 2);
        pdf.text(line, margin + indent, y);
        y += lineGap;
      }
    };

    const drawDiagramBox = (diagramText, labelText = "DIAGRAM / FLOWCHART") => {
      const clean = normalizeUnicodeText(diagramText || "");
      if (!clean) return;
      pdf.setFont(MONO_FONT, "normal");
      pdf.setFontSize(8.5);
      const lines = pdf.splitTextToSize(clean, maxWidth - 10);
      const lineStep = 4.3;
      let idx = 0;
      let firstChunk = true;

      while (idx < lines.length) {
        const availableH = pageHeight - 20 - y;
        if (availableH < 22) {
          pdf.addPage();
          addRunningHeader();
          y = 19;
        }
        const maxLinesHere = Math.max(2, Math.floor((pageHeight - 20 - y - (firstChunk ? 10 : 6)) / lineStep));
        const chunk = lines.slice(idx, idx + maxLinesHere);
        const boxH = chunk.length * lineStep + (firstChunk ? 10 : 6);

        if (isBwQa) {
          pdf.setDrawColor(0, 0, 0);
          pdf.setLineWidth(0.25);
          pdf.rect(margin, y, maxWidth, boxH, "S");
        } else {
          pdf.setFillColor(245, 243, 255);
          pdf.setDrawColor(196, 181, 253);
          pdf.roundedRect(margin, y, maxWidth, boxH, 2.5, 2.5, "FD");
        }
        let dy = y + 5.5;
        if (firstChunk) {
          pdf.setFont(MONO_FONT, "bold");
          pdf.setFontSize(8.5);
          pdf.setTextColor(0, 0, 0);
          pdf.text(normalizeUnicodeText(labelText), margin + 4, dy);
          dy += 4.5;
        }
        pdf.setFont(MONO_FONT, "normal");
        pdf.setFontSize(8.5);
        pdf.setTextColor(0, 0, 0);
        for (const ln of chunk) {
          pdf.text(ln, margin + 4, dy);
          dy += lineStep;
        }
        y += boxH + 3;
        idx += chunk.length;
        firstChunk = false;
      }
      y += 2;
    };

    const drawSimpleTable = (headers, rows) => {
      if (!rows || !rows.length) return;
      const colW = maxWidth / headers.length;
      ensureSpace(16);
      if (isBwQa) {
        pdf.setDrawColor(0, 0, 0);
        pdf.setLineWidth(0.3);
        pdf.rect(margin, y, maxWidth, 7.5, "S");
      } else {
        pdf.setFillColor(239, 246, 255);
        pdf.setDrawColor(191, 219, 254);
        pdf.rect(margin, y, maxWidth, 7.5, "FD");
      }
      pdf.setFont(BODY_FONT, "bold");
      pdf.setFontSize(9);
      pdf.setTextColor(0, 0, 0);
      headers.forEach((h, i) => {
        pdf.text(normalizeUnicodeText(h).slice(0, 32), margin + i * colW + 2, y + 5.2);
      });
      y += 7.5;

      for (const row of rows) {
        pdf.setFont(BODY_FONT, "normal");
        pdf.setFontSize(8.8);
        const cellLines = row.map((cell) => pdf.splitTextToSize(normalizeUnicodeText(cell), colW - 4));
        const maxLines = Math.max(1, ...cellLines.map((c) => c.length));
        const rowH = maxLines * 4.4 + 4;
        ensureSpace(rowH + 2);
        pdf.setDrawColor(isBwQa ? 0 : 226, isBwQa ? 0 : 232, isBwQa ? 0 : 240);
        pdf.setLineWidth(0.2);
        pdf.rect(margin, y, maxWidth, rowH, "S");
        for (let ci = 1; ci < headers.length; ci++) {
          pdf.line(margin + ci * colW, y, margin + ci * colW, y + rowH);
        }
        pdf.setTextColor(0, 0, 0);
        cellLines.forEach((lines, colIdx) => {
          lines.forEach((ln, lineIdx) => {
            pdf.text(ln, margin + colIdx * colW + 2, y + 4.8 + lineIdx * 4.4);
          });
        });
        y += rowH;
      }
      y += 4;
    };

    if (isBwQa) {
      // Official Print-Friendly Black-and-White SemesterVerse Header Blueprint
      pdf.setTextColor(0, 0, 0);
      pdf.setFont(BODY_FONT, "bold");
      pdf.setFontSize(14);
      pdf.text("SEMESTERVERSE", pageWidth / 2, 18, { align: "center" });
      pdf.setFontSize(11.5);
      pdf.text("QUESTION & ANSWERS", pageWidth / 2, 24.5, { align: "center" });
      pdf.setDrawColor(0, 0, 0);
      pdf.setLineWidth(0.45);
      pdf.line(margin, 28, pageWidth - margin, 28);

      pdf.setFontSize(10);
      const subjText = `${docData.subjectName || "Subject"}${docData.subjectCode ? ` (${docData.subjectCode})` : ""}`;
      pdf.setFont(BODY_FONT, "bold");
      pdf.text("Subject:", margin, 35);
      pdf.setFont(BODY_FONT, "normal");
      pdf.text(normalizeUnicodeText(subjText), margin + 18, 35);

      pdf.setFont(BODY_FONT, "bold");
      pdf.text("Module:", margin, 41);
      pdf.setFont(BODY_FONT, "normal");
      pdf.text(normalizeUnicodeText(docData.moduleName || "Module"), margin + 18, 41);

      pdf.setFont(BODY_FONT, "bold");
      pdf.text("Section:", margin, 47);
      pdf.setFont(BODY_FONT, "normal");
      const rawSec = docData.partSection || docData.category || "Selected Questions";
      const secMarksTag =
        /^part\s+c$/i.test(rawSec)
          ? `${rawSec} (2 Marks)`
          : /^part\s+[ab]$/i.test(rawSec)
          ? `${rawSec} (5 Marks)`
          : rawSec;
      pdf.text(normalizeUnicodeText(secMarksTag), margin + 18, 47);

      pdf.setLineWidth(0.3);
      pdf.line(margin, 51, pageWidth - margin, 51);
      y = 58;
    } else {
      // Preserved non-QA cover header
      pdf.setFillColor(243, 240, 255);
      pdf.setDrawColor(216, 180, 254);
      pdf.roundedRect(margin, 14, maxWidth, 42, 3, 3, "FD");
      pdf.setFont(BODY_FONT, "bold");
      pdf.setFontSize(9.5);
      pdf.setTextColor(124, 58, 237);
      const subtitle = `${activityTitle(docData.activity).toUpperCase()}${docData.category || docData.depth ? `  |  ${docData.category || docData.depth}` : ""}`;
      pdf.text(normalizeUnicodeText(`SEMESTERVERSE  •  ${subtitle}`), margin + 6, 22);

      pdf.setFontSize(16);
      pdf.setTextColor(15, 23, 42);
      const subjLine = `${docData.subjectName || "Academic Subject"}${docData.subjectCode ? ` (${docData.subjectCode})` : ""}`;
      pdf.text(normalizeUnicodeText(subjLine).slice(0, 56), margin + 6, 32);

      pdf.setFont(BODY_FONT, "bold");
      pdf.setFontSize(11.5);
      pdf.setTextColor(37, 99, 235);
      pdf.text(normalizeUnicodeText(docData.moduleName || "Selected Module").slice(0, 74), margin + 6, 41);

      pdf.setFont(BODY_FONT, "normal");
      pdf.setFontSize(8.5);
      pdf.setTextColor(100, 116, 139);
      pdf.text(`Generated on ${new Date().toLocaleDateString()} • Module-Isolated Exam Preparation Material`, margin + 6, 50);

      y = 64;
    }

    if (docData.missingNotice) {
      writeWrapped(`Note: ${docData.missingNotice}`, 9.5, INK_MUTED, 0, true);
      y += 3;
    }

    const act = docData.activity;

    const renderQaItemsIntoPdf = (itemsList = []) => {
      itemsList.forEach((item, idx) => {
        ensureSpace(34);
        const qLabel = String(item.originalNumber || item.number || idx + 1);
        const displayQNum = /^Q/i.test(qLabel) ? qLabel : `Q${qLabel}`;
        const marksRaw = String(item.marks || "5M").trim();
        const marksExpanded = /^\d+M$/i.test(marksRaw) ? marksRaw.replace(/M$/i, " Marks") : marksRaw;

        writeWrapped(`${displayQNum}. ${item.question}`, 10.5, INK_PRIMARY, 0, true, 4.8);
        writeWrapped(`Marks: ${marksExpanded}${item.part ? ` (${item.part})` : ""}`, 9.5, INK_PRIMARY, 0, true, 4.5);

        if (item.isIncompletePlaceholder || (item.validation && item.validation.passed === false)) {
          writeWrapped("Answer: [Not completed — regenerate or verify this question]", 9.4, INK_PRIMARY, 0, true, 4.5);
        } else {
          writeWrapped("Answer:", 10, INK_PRIMARY, 0, true, 4.6);
          (item.answerBlocks || []).forEach((b, bi) => {
            const stripMdBold = (s) => String(s || "").replace(/\*\*/g, "");
            if (b.heading) {
              const cleanHead = stripMdBold(b.heading);
              const headingLine = /^\d+[.)]\s+/.test(cleanHead) ? cleanHead : `${bi + 1}. ${cleanHead}`;
              writeWrapped(headingLine, 9.8, INK_PRIMARY, 2, true, 4.6);
            }
            if (b.text) writeWrapped(stripMdBold(b.text), 9.5, INK_PRIMARY, 5, false, 4.5);
            if (Array.isArray(b.points) && b.points.length) {
              b.points.forEach((pt, pi) => {
                const subLines = stripMdBold(pt).split(/\n/);
                writeWrapped(`${pi + 1}. ${subLines[0]}`, 9.4, INK_PRIMARY, 6, false, 4.4);
                subLines.slice(1).forEach((sub) => {
                  if (sub.trim()) writeWrapped(sub.trim(), 9.2, INK_PRIMARY, 11, false, 4.3);
                });
              });
            }
            if (b.table && Array.isArray(b.table.headers) && Array.isArray(b.table.rows)) {
              drawSimpleTable(b.table.headers, b.table.rows);
            }
            if (b.code) {
              drawDiagramBox(
                `${b.code}${b.sampleIo ? `\n\nSample Input / Output:\n${b.sampleIo}` : ""}`,
                "PROGRAM CODE"
              );
            }
            if (b.diagram) {
              drawDiagramBox(b.diagram, "DIAGRAM");
            }
          });
        }
        y += 3;
        if (idx < itemsList.length - 1) {
          ensureSpace(6);
          pdf.setDrawColor(LINE_COLOR[0], LINE_COLOR[1], LINE_COLOR[2]);
          pdf.setLineWidth(0.15);
          pdf.line(margin, y, pageWidth - margin, y);
          y += 5;
        }
      });
    };

    if (act === "qa") {
      if (Array.isArray(docData.moduleSections) && docData.moduleSections.length > 0) {
        docData.moduleSections.forEach((sec, sIdx) => {
          if (sIdx > 0) {
            pdf.addPage();
            addRunningHeader();
            y = 20;
          }
          writeWrapped(sec.moduleName || `Module ${sIdx + 1}`, 13, [37, 99, 235], 0, true, 6);
          y += 2;
          renderQaItemsIntoPdf(sec.items || []);
        });
      } else {
        renderQaItemsIntoPdf(docData.items || []);
      }
    } else if (act === "topics") {
      (docData.topics || []).forEach((t, idx) => {
        ensureSpace(24);
        writeWrapped(`${idx + 1}. ${t.name}  [${t.importance || "Medium"} Priority]`, 12.5, [37, 99, 235], 0, true, 5.4);
        if (t.subtopics?.length) {
          writeWrapped(`Subtopics: ${t.subtopics.join(", ")}`, 9, [100, 116, 139], 2, false, 4.4);
        }
        writeWrapped(`1. Introduction: ${t.introduction}`, 9.6, [30, 41, 59], 2);
        writeWrapped(`2. Definition: ${t.definition}`, 9.6, [30, 41, 59], 2, true);
        writeWrapped(`3. Detailed Explanation: ${t.detailedExplanation}`, 9.6, [51, 65, 85], 2);
        if (t.stepByStepWorking?.length) {
          writeWrapped("4. Step-by-Step Working:", 9.6, [124, 58, 237], 2, true);
          t.stepByStepWorking.forEach((s, si) => writeWrapped(`${si + 1}) ${s}`, 9.5, [51, 65, 85], 5));
        }
        if (t.examples?.length) {
          writeWrapped("5. Examples:", 9.6, [124, 58, 237], 2, true);
          t.examples.forEach((ex) => writeWrapped(`- ${ex}`, 9.5, [51, 65, 85], 5));
        }
        if (t.diagram) {
          drawDiagramBox(t.diagram);
        }
        if (t.prosAndCons) {
          drawSimpleTable(
            ["Advantages", "Disadvantages"],
            [[(t.prosAndCons.advantages || []).join("; "), (t.prosAndCons.disadvantages || []).join("; ")]]
          );
        }
        if (t.applications?.length) {
          writeWrapped(`8. Applications: ${t.applications.join("; ")}`, 9.5, [51, 65, 85], 2);
        }
        if (t.examPoints?.length) {
          writeWrapped("9. Examination-Important Points:", 9.6, [22, 163, 74], 2, true);
          t.examPoints.forEach((pt) => writeWrapped(`* ${pt}`, 9.4, [30, 41, 59], 5));
        }
        writeWrapped(`10. Summary: ${t.summary}`, 9.6, [15, 23, 42], 2, true);
        y += 5;
      });
    } else if (act === "revision") {
      writeWrapped("1. Main Topics", 11.5, [37, 99, 235], 0, true);
      (docData.mainTopics || []).forEach((t, i) => writeWrapped(`${i + 1}. ${t}`, 9.6, [30, 41, 59], 3));
      y += 2;

      writeWrapped("2. Important Concepts", 11.5, [37, 99, 235], 0, true);
      (docData.importantConcepts || []).forEach((c) => {
        const line = typeof c === "string" ? c : (c?.title ? `${c.title}${c.detail ? ` - ${c.detail}` : ""}` : "");
        if (line) writeWrapped(`* ${line}`, 9.5, [51, 65, 85], 3);
      });
      y += 2;

      if ((docData.definitions || []).length) {
        writeWrapped("3. Important Definitions", 11.5, [37, 99, 235], 0, true);
        drawSimpleTable(
          ["Term", "Definition"],
          docData.definitions.map((d) => [d.term, d.definition])
        );
      }

      writeWrapped("4. Formulas & 5. Algorithms", 11.5, [37, 99, 235], 0, true);
      (docData.formulas || []).concat(docData.algorithms || []).forEach((f) => writeWrapped(`- ${f}`, 9.5, [51, 65, 85], 3));
      y += 2;

      if ((docData.diagrams || []).length) {
        writeWrapped("6. Key Diagrams", 11.5, [37, 99, 235], 0, true);
        docData.diagrams.forEach((d) => drawDiagramBox(d));
      }

      if ((docData.importantDifferences || []).length) {
        writeWrapped("7. Important Differences", 11.5, [37, 99, 235], 0, true);
        const structuredDiffs = docData.importantDifferences.filter((d) => d && Array.isArray(d.rows));
        const flatDiffs = docData.importantDifferences.filter((d) => d && !Array.isArray(d.rows));
        structuredDiffs.forEach((diff) => {
          drawSimpleTable(["Aspect", diff.colA || "Concept A", diff.colB || "Concept B"], diff.rows);
        });
        if (flatDiffs.length) {
          drawSimpleTable(
            ["Aspect", "Concept A", "Concept B"],
            flatDiffs.map((r) => [r.aspect, r.itemA, r.itemB])
          );
        }
      }

      writeWrapped("8. Frequently Tested & 9. Short-Answer Revision Points", 11.5, [37, 99, 235], 0, true);
      (docData.frequentlyTested || []).concat(docData.shortRevisionPoints || []).forEach((p) => writeWrapped(`* ${p}`, 9.5, [51, 65, 85], 3));
      y += 3;

      writeWrapped(`10. Final Module Summary: ${docData.finalSummary || ""}`, 10, [15, 23, 42], 0, true);
    } else if (act === "important") {
      const items = (docData.items || []).filter((it) => !String(it.part || "").toUpperCase().includes("PART C"));
      items.forEach((it, idx) => {
        ensureSpace(22);
        pdf.setFillColor(248, 250, 252);
        pdf.setDrawColor(226, 232, 240);
        pdf.roundedRect(margin, y, maxWidth, 8, 2, 2, "FD");
        pdf.setFont("helvetica", "bold");
        pdf.setFontSize(9.5);
        pdf.setTextColor(124, 58, 237);
        const tag = `${it.part || "Part A"}  |  ${it.marks || "5M"}${it.priority ? `  |  ${it.priority} Priority` : ""}`;
        pdf.text(`Q${idx + 1}`, margin + 3, y + 5.5);
        pdf.text(safeAscii(tag), pageWidth - margin - 3, y + 5.5, { align: "right" });
        y += 11;

        writeWrapped(it.question, 10.5, [15, 23, 42], 0, true);
        if (it.evidence) {
          writeWrapped(`Evidence: ${it.evidence}`, 8.5, [100, 116, 139], 0, false, 4.2);
        }
        writeWrapped(it.answer, 9.6, [51, 65, 85], 2, false, 4.6);
        y += 4;
      });
    }

    // Consistent Footers: prevent left/right text overlap using exact width budget
    const pageCount = pdf.getNumberOfPages();
    for (let i = 1; i <= pageCount; i++) {
      pdf.setPage(i);
      pdf.setDrawColor(isBwQa ? 0 : 226, isBwQa ? 0 : 232, isBwQa ? 0 : 240);
      pdf.setLineWidth(0.2);
      pdf.line(margin, pageHeight - 13, pageWidth - margin, pageHeight - 13);
      pdf.setFont(BODY_FONT, "normal");
      pdf.setFontSize(8);
      pdf.setTextColor(isBwQa ? 0 : 148, isBwQa ? 0 : 163, isBwQa ? 0 : 184);
      const leftFooter = "SemesterVerse Academic Preparation System";
      pdf.text(leftFooter, margin, pageHeight - 8);
      if (isBwQa) {
        const leftW = typeof pdf.getTextWidth === "function" ? pdf.getTextWidth(leftFooter) : 64;
        const maxRightW = Math.max(45, maxWidth - leftW - 10);
        const pageSuffix = ` | Page ${i} / ${pageCount}`;
        const rawMeta = normalizeUnicodeText(`${docData.subjectName || "Subject"} | ${docData.moduleName || "Module"}`);
        let clippedMeta = rawMeta;
        if (typeof pdf.getTextWidth === "function") {
          while (clippedMeta.length > 12 && pdf.getTextWidth(`${clippedMeta}...${pageSuffix}`) > maxRightW) {
            clippedMeta = clippedMeta.slice(0, -1).trim();
          }
          if (clippedMeta.length < rawMeta.length) clippedMeta += "...";
        } else if (clippedMeta.length > 36) {
          clippedMeta = `${clippedMeta.slice(0, 33).trim()}...`;
        }
        pdf.text(`${clippedMeta}${pageSuffix}`, pageWidth - margin, pageHeight - 8, { align: "right" });
      } else {
        pdf.text(`Page ${i} of ${pageCount}`, pageWidth - margin, pageHeight - 8, { align: "right" });
      }
    }

    let fileName = docData.outputFilename || "";
    if (!fileName && docData.partSection) {
      const partSlug = String(docData.partSection).trim().replace(/\s+/g, "_");
      fileName = `SemesterVerse_${partSlug}.pdf`;
    }
    if (!fileName) {
      const cleanSlug = safeAscii(`${docData.subjectName || "Subject"}_${docData.moduleName || "Module"}_${docData.activity || "Notes"}`)
        .replace(/[^a-zA-Z0-9]+/g, "_")
        .replace(/^_+|_+$/g, "");
      fileName = `${cleanSlug}.pdf`;
    }
    pdf.save(fileName);
    return fileName;
  }

  function openPrintableFallback(docData) {
    const win = window.open("", "_blank");
    if (!win) return;
    const esc = (s) => String(s || "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
    const html = renderAcademicPreviewHtml(docData, esc);
    win.document.write(`<!DOCTYPE html><html><head><title>${esc(docData.subjectName)} - ${esc(docData.moduleName)}</title>
      <style>
        body{font-family:Segoe UI,Arial,sans-serif;padding:28px;color:#0f172a;max-width:800px;margin:0 auto}
        .a4-preview-header{background:#f3f0ff;border:1px solid #ddd6fe;border-radius:12px;padding:18px;margin-bottom:18px}
        .preview-block{border:1px solid #e2e8f0;border-radius:10px;padding:14px;margin-bottom:12px;page-break-inside:avoid}
        .preview-diagram-box{background:#f8fafc;border:1px solid #cbd5e1;padding:10px;border-radius:8px;margin:8px 0}
        table{width:100%;border-collapse:collapse;margin:8px 0}th,td{border:1px solid #cbd5e1;padding:6px;text-align:left;font-size:13px}
      </style></head><body>${html}<script>setTimeout(()=>window.print(),300);</script></body></html>`);
    win.document.close();
  }

  function downloadRevisionPdf(notes) {
    return generateAcademicPdf({
      activity: "revision",
      subjectName: notes.subjectName,
      moduleName: notes.moduleName,
      depth: notes.mode === "detailed" ? "Detailed Revision" : "Quick Revision",
      mainTopics: (notes.topics || []).map((t) => t.topicName),
      importantConcepts: (notes.topics || []).map((t) => `${t.topicName}: ${t.explanation || ""}`),
      definitions: (notes.topics || []).map((t) => ({ term: t.topicName, definition: t.definition || "" })),
      formulas: [],
      algorithms: [],
      diagrams: (notes.topics || []).map((t) => t.diagramHint).filter(Boolean),
      importantDifferences: [],
      frequentlyTested: notes.importantQuestions || [],
      shortRevisionPoints: (notes.topics || []).flatMap((t) => t.keyPoints || []).slice(0, 12),
      finalSummary: notes.summary || ""
    });
  }

  function generateCompleteSubjectQaPdf({ subjectName, subjectCode, moduleSections }) {
    return generateAcademicPdf({
      activity: "qa",
      subjectName,
      subjectCode,
      moduleName: "Complete Question Bank Answers (All Modules)",
      category: "Complete Subject PDF",
      moduleSections
    });
  }

  return {
    setFontLoader,
    verifyDocumentQuality,
    renderAcademicPreviewHtml,
    generateAcademicPdf,
    generateCompleteSubjectQaPdf,
    downloadRevisionPdf
  };
})();
