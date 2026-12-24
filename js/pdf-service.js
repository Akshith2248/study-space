/**
 * SemesterVerse – Reliable Multi-Format Document & Question Bank Extractor
 * Fixes:
 *  - Reconstructs multi-line Question Bank table rows cleanly WITHOUT breaking questions when right-side
 *    Taxonomy/CO/BT columns appear on the first line.
 *  - Detects right-hand Marks / CO / BT columns accurately and appends explicit marks where present.
 *  - Detects pages containing embedded images/diagrams (via PDF.js getOperatorList) + captures scanned/diagram
 *    page JPEG snapshots for Gemini Vision OCR.
 *  - Supports PDF, DOCX, DOC, PPTX, PPT, TXT.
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
        if (current.trim().length >= 5) chunks.push(current.trim());
        current = "";
      }
    }
    if (current.trim().length >= 5) chunks.push(current.trim());

    return chunks
      .join("\n")
      .split(/\r?\n/)
      .map((l) => l.replace(/\s+/g, " ").trim())
      .filter((l) => l.length >= 4 && /[A-Za-z]{3,}/.test(l) && !/^(?:Root Entry|WordDocument|SummaryInformation|DocumentSummaryInformation|CompObj|Microsoft)/i.test(l))
      .join("\n");
  }

  async function extractDocxContent(file) {
    const arrayBuffer = await file.arrayBuffer();
    if (!window.JSZip) {
      return {
        text: extractBinaryPrintableStrings(arrayBuffer),
        pageCount: 1,
        pageImages: [],
        diagramPages: [],
        isScanned: false,
        format: "docx"
      };
    }
    const zip = await window.JSZip.loadAsync(arrayBuffer);
    const docEntry = zip.file("word/document.xml");
    if (!docEntry) {
      return { text: "", pageCount: 1, pageImages: [], diagramPages: [], isScanned: false, format: "docx" };
    }
    const xml = await docEntry.async("string");
    const text = extractXmlParagraphs(xml);
    return {
      text: `=== Page 1 ===\n${text}`,
      pageCount: Math.max(1, Math.ceil(text.length / 2600)),
      pageImages: [],
      diagramPages: [],
      isScanned: false,
      format: "docx"
    };
  }

  async function extractPptxContent(file) {
    const arrayBuffer = await file.arrayBuffer();
    if (!window.JSZip) {
      return {
        text: extractBinaryPrintableStrings(arrayBuffer),
        pageCount: 1,
        pageImages: [],
        diagramPages: [],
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
      if (slideText) pages.push(`=== Page ${i + 1} ===\n${slideText}`);
    }
    return {
      text: pages.join("\n"),
      pageCount: Math.max(1, slideFiles.length),
      pageImages: [],
      diagramPages: [],
      isScanned: false,
      format: "pptx"
    };
  }

  async function renderPageToJpeg(page) {
    const viewport = page.getViewport({ scale: 1.45 });
    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d");
    canvas.width = viewport.width;
    canvas.height = viewport.height;
    await page.render({ canvasContext: ctx, viewport }).promise;
    return canvas.toDataURL("image/jpeg", 0.8);
  }

  async function detectPageHasGraphics(page, pdfjsLib) {
    try {
      const opList = await page.getOperatorList();
      const OPS = pdfjsLib.OPS || {};
      let imageOps = 0;
      for (const fn of opList.fnArray || []) {
        if (fn === OPS.paintImageXObject || fn === OPS.paintInlineImageXObject || fn === OPS.paintImageMaskXObject) {
          imageOps += 1;
        }
      }
      return imageOps > 0;
    } catch {
      return false;
    }
  }

  async function extractPdfFromArrayBuffer(arrayBuffer, fallbackFile) {
    const pdfjsLib = window.pdfjsLib;

    if (!pdfjsLib) {
      const fallbackText = fallbackFile ? await fallbackFile.text().catch(() => "") : "";
      return {
        text: fallbackText,
        pageCount: 1,
        pageImages: [],
        diagramPages: [],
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
    const scannedPageNums = [];
    const diagramPages = [];

    for (let p = 1; p <= pdf.numPages; p++) {
      const page = await pdf.getPage(p);
      const content = await page.getTextContent();
      const hasGraphic = await detectPageHasGraphics(page, pdfjsLib);
      if (hasGraphic) diagramPages.push(p);

      const items = content.items
        .filter((it) => it.str && it.str.trim())
        .map((it) => ({
          str: it.str.trim(),
          x: it.transform ? it.transform[4] : 0,
          y: it.transform ? Math.round(it.transform[5]) : 0,
          w: it.width || 0
        }));

      // Identify right-side Taxonomy / CO / Marks metadata column X cutoff cleanly (handles x > 220 without false mid-question triggers)
      const explicitColHeaders = items.filter(
        (it) =>
          it.x > 215 &&
          /^(?:Taxonomy|BTL|Blooms?(?:\s+Level)?|Course\s+Outcome|CO'?s?|How\s+does|Marks?)$/i.test(it.str)
      );
      const bloomCoTokens = items.filter(
        (it) =>
          it.x > 225 &&
          /^(?:Understand|Remember|Apply|Analyze|Evaluate|Create|BT[1-6]|L[1-6]|CO\s*-?\d+)$/i.test(it.str)
      );
      let rightMetaCutoff = null;
      if (explicitColHeaders.length >= 1) {
        const xs = explicitColHeaders.map((it) => it.x).sort((a, b) => a - b);
        rightMetaCutoff = xs[0] - 8;
      } else if (bloomCoTokens.length >= 2) {
        // Confirm repeated vertical column alignment (>= 2 items at similar X on this page)
        const sortedBs = [...bloomCoTokens].sort((a, b) => a.x - b.x);
        for (let bi = 0; bi < sortedBs.length; bi++) {
          const anchor = sortedBs[bi].x;
          const clusterCount = sortedBs.filter((t) => Math.abs(t.x - anchor) <= 22).length;
          if (clusterCount >= 2) {
            rightMetaCutoff = anchor - 8;
            break;
          }
        }
      }

      items.sort((a, b) => b.y - a.y || a.x - b.x);
      const rows = [];
      for (const it of items) {
        const lastRow = rows[rows.length - 1];
        if (lastRow && Math.abs(lastRow.y - it.y) <= 5) {
          lastRow.items.push(it);
        } else {
          rows.push({ y: it.y, items: [it] });
        }
      }

      const lines = [];
      for (const row of rows) {
        row.items.sort((a, b) => a.x - b.x);
        const fullLine = row.items.map((it) => it.str).join(" ").trim();

        // Drop running page footers/headers so page breaks never chop a question mid-sentence
        if (
          /^(?:Page\s+\d+(?:\s+of\s+\d+)?|\d+\s*\/\s*\d+|Q\.?\s*No\.?\s+(?:Questions?|Topics?)|S\.?\s*No\.?\s+Questions?)/i.test(fullLine)
        ) {
          continue;
        }

        // Keep section headings & headers intact
        if (/^(?:MODULE|UNIT|CHAPTER|PART\s*[-–—:.]?\s*[A-C]|SECTION\s*[-–—:.]?\s*[A-C]|Course\s+Title|Course\s+Code|Subject|QUESTION\s+BANK)/i.test(fullLine)) {
          lines.push(fullLine);
          continue;
        }

        if (rightMetaCutoff !== null) {
          const leftItems = row.items.filter((it) => it.x < rightMetaCutoff);
          const rightItems = row.items.filter((it) => it.x >= rightMetaCutoff);

          const leftText = leftItems.map((it) => it.str).join(" ").trim();
          const rightText = rightItems.map((it) => it.str).join(" ").trim();

          // Extract marks badge from right metadata columns if present (e.g. "5M", "[10]", "5 Marks", or numeric Marks column)
          let rightMarksTag = "";
          const rm = rightText.match(/\b(\d{1,2})\s*(?:M|Marks?)\b/i) || (/^(?:[235]|10)$/.test(rightText) ? [rightText, rightText] : null);
          if (rm) {
            rightMarksTag = ` (${rm[1]}M)`;
          }

          if (leftText) {
            // Do NOT emit standalone Taxonomy words like "Understand" mid-question!
            lines.push(`${leftText}${rightMarksTag}`);
          }
        } else {
          // Even without explicit right column, strip standalone trailing Bloom taxonomy word on a question row
          const cleanedLine = fullLine.replace(/\s+(?:Understand|Remember|Apply|Analyze|Evaluate|Create)(?:\s+CO\d+)?$/i, "").trim();
          if (cleanedLine) lines.push(cleanedLine);
        }
      }

      const pageBody = lines.filter(Boolean).join("\n");
      if (pageBody.trim().length < 60) {
        scannedPageNums.push(p);
      }
      pageTexts.push(`=== Page ${p} ===${hasGraphic ? "\n[Page contains embedded diagram/image]" : ""}\n${pageBody}`);
      page.cleanup?.();
    }

    const rawBody = pageTexts.map((t) => t.replace(/^=== Page \d+ ===(?:\n\[Page contains embedded diagram\/image\])?\n?/i, "")).join("\n").trim();
    // Guard against re-uploading previously generated SemesterVerse Answer PDFs as original Question Banks
    if (/SemesterVerse\s+Academic\s+Preparation\s+System/i.test(rawBody.slice(0, 1500)) || (/\bSEMESTERVERSE\b/.test(rawBody.slice(0, 1500)) && /QUESTION\s*&\s*ANSWERS/i.test(rawBody.slice(0, 1500)))) {
      throw new Error("This file appears to be a previously generated SemesterVerse Answer PDF. Please upload the original Question Bank PDF instead.");
    }

    const combinedText = pageTexts.join("\n").trim();
    const mostlyEmptyPages = scannedPageNums.length >= Math.max(2, Math.ceil(pdf.numPages * 0.5));
    const isScanned = rawBody.length < 300 || mostlyEmptyPages;
    const pageImages = [];

    if (scannedPageNums.length > 0 || rawBody.length < 300) {
      const targetPages = scannedPageNums.length ? scannedPageNums.slice(0, 8) : Array.from({ length: Math.min(pdf.numPages, 6) }, (_, i) => i + 1);
      for (const pNum of targetPages) {
        const page = await pdf.getPage(pNum);
        const jpeg = await renderPageToJpeg(page);
        pageImages.push({ pageNumber: pNum, dataUrl: jpeg });
        page.cleanup?.();
      }
    }

    await pdf.cleanup?.();
    await pdf.destroy?.();

    return {
      text: combinedText,
      pageCount: pdf.numPages,
      pageImages,
      diagramPages,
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
    if (ext === "pdf") return extractPdfContent(file);
    if (ext === "docx") return extractDocxContent(file);
    if (ext === "pptx") return extractPptxContent(file);
    if (ext === "txt") {
      const rawText = await file.text();
      return {
        text: `=== Page 1 ===\n${rawText.trim()}`,
        pageCount: Math.max(1, Math.ceil(rawText.length / 2600)),
        pageImages: [],
        diagramPages: [],
        isScanned: false,
        format: "txt"
      };
    }

    const arrayBuffer = await file.arrayBuffer();
    const extracted = extractBinaryPrintableStrings(arrayBuffer);
    return {
      text: extracted ? `=== Page 1 ===\n${extracted}` : "",
      pageCount: 1,
      pageImages: [],
      diagramPages: [],
      isScanned: false,
      format: ext
    };
  }

  function base64ToBlob(base64, mimeType = "application/pdf") {
    const bin = atob(base64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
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
