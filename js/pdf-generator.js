/**
 * StudySpace – Quick & Detailed Revision PDF Generator
 * Uses jsPDF (via CDN) to build clean downloadable study PDFs,
 * with a browser print-to-PDF fallback if offline.
 */

window.StudySpace = window.StudySpace || {};

window.StudySpace.PdfGenerator = (() => {
  function openPrintableRevisionWindow(notesData) {
    const esc = (s) =>
      String(s || "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;");

    const win = window.open("", "_blank");
    if (!win) return;
    win.document.write(`
      <!DOCTYPE html>
      <html>
      <head>
        <title>${esc(notesData.subjectName)} - ${esc(notesData.moduleName)}</title>
        <style>
          body { font-family: system-ui, sans-serif; padding: 36px; color: #1e293b; max-width: 820px; margin: 0 auto; }
          h1 { color: #6d28d9; margin-bottom: 4px; }
          .meta { color: #64748b; margin-bottom: 18px; }
          .topic { border-top: 1px solid #e2e8f0; padding-top: 14px; margin-top: 16px; }
          .topic h3 { color: #2563eb; margin: 0 0 6px; }
        </style>
      </head>
      <body>
        <h1>${esc(notesData.moduleName)} (${esc(notesData.mode)} Revision)</h1>
        <div class="meta">${esc(notesData.subjectName)} • ${esc(notesData.disclaimer)}</div>
        ${(notesData.topics || [])
          .map(
            (t, i) => `
            <div class="topic">
              <h3>${i + 1}. ${esc(t.topicName)} [${esc(t.importance)}]</h3>
              <p><strong>Definition:</strong> ${esc(t.definition)}</p>
              <p>${esc(t.explanation)}</p>
              <ul>${(t.keyPoints || []).map((k) => `<li>${esc(k)}</li>`).join("")}</ul>
              <p><em>Diagram / Formula:</em> ${esc(t.diagramHint)}</p>
            </div>`
          )
          .join("")}
        <h3>Summary</h3>
        <p>${esc(notesData.summary)}</p>
        <script>window.print();</script>
      </body>
      </html>
    `);
    win.document.close();
  }

  function downloadRevisionPdf(notesData) {
    const jsPDFClass = window.jspdf?.jsPDF;

    if (!jsPDFClass) {
      openPrintableRevisionWindow(notesData);
      return { method: "print" };
    }

    const doc = new jsPDFClass({ unit: "pt", format: "a4" });
    const pageWidth = doc.internal.pageSize.getWidth();
    const pageHeight = doc.internal.pageSize.getHeight();
    const margin = 44;
    const maxWidth = pageWidth - margin * 2;
    let y = 52;

    const ensureSpace = (needed = 40) => {
      if (y + needed > pageHeight - 44) {
        doc.addPage();
        y = 48;
      }
    };

    const addWrappedText = (text, fontSize, color = [30, 41, 59], isBold = false, lineHeight = 1.4) => {
      doc.setFont("helvetica", isBold ? "bold" : "normal");
      doc.setFontSize(fontSize);
      doc.setTextColor(...color);
      const lines = doc.splitTextToSize(String(text || ""), maxWidth);
      const step = fontSize * lineHeight;
      for (const line of lines) {
        ensureSpace(step + 4);
        doc.text(line, margin, y);
        y += step;
      }
    };

    doc.setFillColor(243, 240, 255);
    doc.roundedRect(margin, y - 18, maxWidth, 72, 10, 10, "F");

    doc.setFont("helvetica", "bold");
    doc.setFontSize(17);
    doc.setTextColor(109, 40, 217);
    doc.text(`StudySpace ${notesData.mode === "detailed" ? "Detailed" : "Quick"} Revision Notes`, margin + 14, y + 6);

    doc.setFont("helvetica", "normal");
    doc.setFontSize(11);
    doc.setTextColor(30, 41, 59);
    doc.text(`${notesData.subjectName}  •  ${notesData.moduleName}`, margin + 14, y + 26);

    doc.setFontSize(9);
    doc.setTextColor(100, 116, 139);
    doc.text(`Source: ${notesData.generatedBy || "StudySpace"}  |  Includes uploaded syllabus & labeled [AI-Generated] notes`, margin + 14, y + 42);

    y += 74;

    if (notesData.disclaimer) {
      addWrappedText(notesData.disclaimer, 9.5, [100, 116, 139], false, 1.35);
      y += 10;
    }

    for (let i = 0; i < (notesData.topics || []).length; i++) {
      const t = notesData.topics[i];
      ensureSpace(80);
      doc.setDrawColor(226, 232, 240);
      doc.line(margin, y, pageWidth - margin, y);
      y += 16;

      addWrappedText(`${i + 1}. ${t.topicName}  [${t.importance || "Medium"} Importance]`, 13, [37, 99, 235], true, 1.35);
      y += 4;

      if (t.definition) {
        addWrappedText(`Definition: ${t.definition}`, 10.5, [30, 41, 59], true, 1.4);
        y += 3;
      }
      if (t.explanation) {
        addWrappedText(t.explanation, 10, [51, 65, 85], false, 1.42);
        y += 4;
      }
      if (Array.isArray(t.keyPoints) && t.keyPoints.length) {
        for (const kp of t.keyPoints) {
          addWrappedText(`• ${kp}`, 10, [30, 41, 59], false, 1.38);
        }
        y += 4;
      }
      if (t.diagramHint) {
        addWrappedText(`Diagram / Formula: ${t.diagramHint}`, 9.5, [109, 40, 217], false, 1.38);
        y += 8;
      }
    }

    if (Array.isArray(notesData.importantQuestions) && notesData.importantQuestions.length) {
      ensureSpace(70);
      y += 8;
      addWrappedText("Important Question Bank Questions", 13, [109, 40, 217], true, 1.4);
      y += 4;
      notesData.importantQuestions.forEach((q, idx) => {
        addWrappedText(`${idx + 1}. ${q}`, 10, [30, 41, 59], false, 1.4);
      });
      y += 8;
    }

    if (notesData.summary) {
      ensureSpace(65);
      y += 6;
      addWrappedText("Short Revision Summary", 13, [22, 163, 74], true, 1.4);
      y += 4;
      addWrappedText(notesData.summary, 10, [30, 41, 59], false, 1.42);
    }

    const safeSlug = `${notesData.subjectName}_${notesData.moduleName}_${notesData.mode}`
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_|_$/g, "")
      .slice(0, 60);

    doc.save(`${safeSlug || "studyspace_revision"}.pdf`);
    return { method: "jspdf" };
  }

  return { downloadRevisionPdf };
})();
