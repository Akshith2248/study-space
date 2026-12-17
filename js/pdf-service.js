/**
 * StudySpace – Client-Side PDF Parsing & OCR Page Rendering
 * Uses PDF.js (loaded via CDN in index.html) to extract selectable text,
 * reconstructs multi-column Question Bank tables cleanly without mixing columns,
 * and renders scanned pages to JPEG images for backend AI OCR when needed.
 */

window.StudySpace = window.StudySpace || {};

window.StudySpace.PdfService = (() => {
  async function extractPdfContent(file) {
    const arrayBuffer = await file.arrayBuffer();
    const pdfjsLib = window.pdfjsLib;

    if (!pdfjsLib) {
      const fallbackText = await file.text().catch(() => "");
      return {
        text: fallbackText,
        pageCount: 1,
        pageImages: [],
        isScanned: false
      };
    }

    if (!pdfjsLib.GlobalWorkerOptions.workerSrc) {
      pdfjsLib.GlobalWorkerOptions.workerSrc =
        "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js";
    }

    const loadingTask = pdfjsLib.getDocument({ data: arrayBuffer });
    const pdf = await loadingTask.promise;

    const pageTexts = [];
    for (let p = 1; p <= pdf.numPages; p++) {
      const page = await pdf.getPage(p);
      const content = await page.getTextContent();

      const items = content.items
        .filter((it) => it.str && it.str.trim())
        .map((it) => ({
          str: it.str.trim(),
          x: it.transform ? it.transform[4] : 0,
          y: it.transform ? Math.round(it.transform[5]) : 0
        }));

      const taxMatches = items.filter((it) =>
        /^(?:Taxonomy|Understand|Remember|Apply|Analyze)$/i.test(it.str)
      );
      let questionColCutoff = null;
      if (taxMatches.length >= 2) {
        const xs = taxMatches.map((it) => it.x).sort((a, b) => a - b);
        const medianTaxX = xs[Math.floor(xs.length / 2)];
        if (medianTaxX > 180) {
          questionColCutoff = medianTaxX - 10;
        }
      }

      items.sort((a, b) => b.y - a.y || a.x - b.x);
      const rows = [];
      for (const it of items) {
        const lastRow = rows[rows.length - 1];
        if (lastRow && Math.abs(lastRow.y - it.y) <= 4) {
          lastRow.items.push(it);
        } else {
          rows.push({ y: it.y, items: [it] });
        }
      }

      const lines = [];
      for (const row of rows) {
        row.items.sort((a, b) => a.x - b.x);
        const fullLine = row.items.map((it) => it.str).join(" ").trim();

        if (/^(?:MODULE|UNIT|CHAPTER|PART\s+[A-C]|Course\s+Title|Course\s+Code|Subject|QUESTION\s+BANK)/i.test(fullLine)) {
          lines.push(fullLine);
          continue;
        }

        if (questionColCutoff !== null) {
          const leftText = row.items
            .filter((it) => it.x < questionColCutoff)
            .map((it) => it.str)
            .join(" ")
            .trim();
          const hasTaxMarker = row.items.some(
            (it) => it.x >= questionColCutoff && /^(?:Understand|Remember|Apply|Analyze)$/i.test(it.str)
          );
          if (leftText) lines.push(leftText);
          if (hasTaxMarker) lines.push("Understand");
        } else {
          lines.push(fullLine);
        }
      }

      pageTexts.push(lines.filter(Boolean).join("\n"));
    }

    const combinedText = pageTexts.join("\n").trim();
    const isScanned = combinedText.length < 120;
    const pageImages = [];

    if (isScanned) {
      const limit = Math.min(pdf.numPages, 4);
      for (let p = 1; p <= limit; p++) {
        const page = await pdf.getPage(p);
        const viewport = page.getViewport({ scale: 1.4 });
        const canvas = document.createElement("canvas");
        const ctx = canvas.getContext("2d");
        canvas.width = viewport.width;
        canvas.height = viewport.height;
        await page.render({ canvasContext: ctx, viewport }).promise;
        pageImages.push(canvas.toDataURL("image/jpeg", 0.78));
      }
    }

    return {
      text: combinedText,
      pageCount: pdf.numPages,
      pageImages,
      isScanned
    };
  }

  return { extractPdfContent };
})();
