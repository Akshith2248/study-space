/**
 * SemesterVerse – Multi-Format Academic Document Extraction Service
 * Supports PDF (with page markers + multi-column Question Bank reconstruction + scanned OCR fallback),
 * DOCX, PPTX (via JSZip), TXT, and best-effort DOC/PPT extraction cleanly in the browser.
 */

window.StudySpace = window.StudySpace || {};

window.StudySpace.PdfService = (() => {
  const SUPPORTED_EXTS = new Set(["pdf", "docx", "doc", "pptx", "ppt", "txt"]);

  function getFileExtension(filename) {
    const parts = String(filename || "").toLowerCase().split(".");
    return parts.length > 1 ? parts.pop() : "";
  }

  function decodeXmlEntities(str) {
    return String(str || "")
      .replace(/&amp;/g, "&")
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&quot;/g, '"')
      .replace(/&apos;/g, "'")
      .replace(/&#(\d+);/g, (_, num) => String.fromCharCode(Number(num) || 32));
  }

  function extractXmlParagraphs(xmlText) {
    const blocks = String(xmlText || "")
      .replace(/<w:p\b[^>]*>/gi, "\n")
      .replace(/<a:p\b[^>]*>/gi, "\n")
      .replace(/<w:tab\b[^>]*\/>/gi, " ")
      .replace(/<w:br\b[^>]*\/>/gi, "\n")
      .replace(/<a:br\b[^>]*\/>/gi, "\n")
      .replace(/<[^>]+>/g, " ");
    return decodeXmlEntities(blocks)
      .split(/\r?\n/)
      .map((line) => line.replace(/\s+/g, " ").trim())
      .filter(Boolean)
      .join("\n");
  }

  function extractBinaryPrintableStrings(arrayBuffer) {
    const bytes = new Uint8Array(arrayBuffer);
    const chunks = [];
    let current = "";
    for (let i = 0; i < bytes.length; i++) {
      const b = bytes[i];
      if ((b >= 32 && b <= 126) || b === 10 || b === 13 || b === 9) {
        current += String.fromCharCode(b);
      } else {
        if (current.trim().length >= 5) {
          chunks.push(current.trim());
        }
        current = "";
      }
    }
    if (current.trim().length >= 5) chunks.push(current.trim());

    // Filter out binary metadata boilerplate while keeping readable sentences/headings
    const cleaned = chunks
      .join("\n")
      .split(/\r?\n/)
      .map((l) => l.replace(/\s+/g, " ").trim())
      .filter((l) => l.length >= 4 && /[A-Za-z]{3,}/.test(l) && !/^(?:Root Entry|WordDocument|SummaryInformation|DocumentSummaryInformation|CompObj|Microsoft)/i.test(l));

    return cleaned.join("\n");
  }

  async function extractDocxContent(file) {
    const arrayBuffer = await file.arrayBuffer();
    if (!window.JSZip) {
      return {
        text: await extractBinaryPrintableStrings(arrayBuffer),
        pageCount: 1,
        pageImages: [],
        isScanned: false,
        format: "docx"
      };
    }
    const zip = await window.JSZip.loadAsync(arrayBuffer);
    const docEntry = zip.file("word/document.xml");
    if (!docEntry) {
      return { text: "", pageCount: 1, pageImages: [], isScanned: false, format: "docx" };
    }
    const xml = await docEntry.async("string");
    const text = extractXmlParagraphs(xml);
    return {
      text: `=== Page 1 ===\n${text}`,
      pageCount: Math.max(1, Math.ceil(text.length / 2600)),
      pageImages: [],
      isScanned: false,
      format: "docx"
    };
  }

  async function extractPptxContent(file) {
    const arrayBuffer = await file.arrayBuffer();
    if (!window.JSZip) {
      return {
        text: await extractBinaryPrintableStrings(arrayBuffer),
        pageCount: 1,
        pageImages: [],
        isScanned: false,
        format: "pptx"
      };
    }
    const zip = await window.JSZip.loadAsync(arrayBuffer);
    const slideFiles = Object.keys(zip.files)
      .filter((name) => /^ppt\/slides\/slide\d+\.xml$/i.test(name))
      .sort((a, b) => {
        const na = Number((a.match(/slide(\d+)/i) || [])[1] || 0);
        const nb = Number((b.match(/slide(\d+)/i) || [])[1] || 0);
        return na - nb;
      });

    const pages = [];
    for (let i = 0; i < slideFiles.length; i++) {
      const xml = await zip.file(slideFiles[i]).async("string");
      const slideText = extractXmlParagraphs(xml);
      if (slideText) {
        pages.push(`=== Page ${i + 1} ===\n${slideText}`);
      }
    }
    return {
      text: pages.join("\n"),
      pageCount: Math.max(1, slideFiles.length),
      pageImages: [],
      isScanned: false,
      format: "pptx"
    };
  }

  async function extractPdfFromArrayBuffer(arrayBuffer, fallbackFile) {
    const pdfjsLib = window.pdfjsLib;

    if (!pdfjsLib) {
      const fallbackText = fallbackFile ? await fallbackFile.text().catch(() => "") : "";
      return {
        text: fallbackText,
        pageCount: 1,
        pageImages: [],
        isScanned: false,
        format: "pdf"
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
        /^(?:Taxonomy|Understand|Remember|Apply|Analyze|Evaluate|Create)$/i.test(it.str)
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
            (it) => it.x >= questionColCutoff && /^(?:Understand|Remember|Apply|Analyze|Evaluate|Create)$/i.test(it.str)
          );
          if (leftText) lines.push(leftText);
          if (hasTaxMarker) lines.push("Understand");
        } else {
          lines.push(fullLine);
        }
      }

      pageTexts.push(`=== Page ${p} ===\n${lines.filter(Boolean).join("\n")}`);
    }

    const rawBody = pageTexts.map((t) => t.replace(/^=== Page \d+ ===\n?/, "")).join("\n").trim();
    const combinedText = pageTexts.join("\n").trim();
    const isScanned = rawBody.length < 120;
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
      isScanned,
      format: "pdf"
    };
  }

  async function extractPdfContent(file) {
    const arrayBuffer = await file.arrayBuffer();
    return extractPdfFromArrayBuffer(arrayBuffer, file);
  }

  async function extractDocumentContent(file) {
    const ext = getFileExtension(file?.name);
    if (!SUPPORTED_EXTS.has(ext)) {
      throw new Error(`Unsupported file format ".${ext || "unknown"}". Supported formats: PDF, DOCX, DOC, PPTX, PPT, TXT.`);
    }

    if (ext === "pdf") {
      return extractPdfContent(file);
    }
    if (ext === "docx") {
      return extractDocxContent(file);
    }
    if (ext === "pptx") {
      return extractPptxContent(file);
    }
    if (ext === "txt") {
      const rawText = await file.text();
      return {
        text: `=== Page 1 ===\n${rawText.trim()}`,
        pageCount: Math.max(1, Math.ceil(rawText.length / 2600)),
        pageImages: [],
        isScanned: false,
        format: "txt"
      };
    }

    // Legacy binary .doc / .ppt best-effort extraction
    const arrayBuffer = await file.arrayBuffer();
    const extracted = extractBinaryPrintableStrings(arrayBuffer);
    return {
      text: extracted ? `=== Page 1 ===\n${extracted}` : "",
      pageCount: 1,
      pageImages: [],
      isScanned: false,
      format: ext
    };
  }

  function base64ToBlob(base64, mimeType = "application/pdf") {
    const bin = atob(base64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) {
      bytes[i] = bin.charCodeAt(i);
    }
    return new Blob([bytes], { type: mimeType });
  }

  async function extractFromBase64Pdf(base64, filename = "linked-document.pdf") {
    const blob = base64ToBlob(base64, "application/pdf");
    const file = new File([blob], filename, { type: "application/pdf" });
    const parsed = await extractPdfContent(file);
    return { ...parsed, file };
  }

  return {
    extractPdfContent,
    extractDocumentContent,
    extractFromBase64Pdf,
    SUPPORTED_EXTS
  };
})();
