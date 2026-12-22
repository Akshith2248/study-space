/**
 * SemesterVerse – AI Academic Extraction, URL Fetcher, Content Generation & Offline Fallback Service
 * Works with Vercel / Python backend (/api/*) and supports browser-offline fallbacks for file:// usage.
 * Keeps all AI provider keys strictly on the backend.
 */

window.StudySpace = window.StudySpace || {};

window.StudySpace.AiService = (() => {
  function apiBaseUrl() {
    if (window.location.protocol === "file:") {
      return "http://127.0.0.1:8000";
    }
    return "";
  }

  async function checkBackendHealth() {
    try {
      const res = await fetch(`${apiBaseUrl()}/api/health`);
      if (!res.ok) return { ok: false, aiConfigured: false, provider: "browser-offline" };
      return await res.json();
    } catch {
      return { ok: false, aiConfigured: false, provider: "browser-offline" };
    }
  }

  async function fetchUrlViaBackend(url) {
    const cleanUrl = String(url || "").trim();
    if (!cleanUrl) {
      return { ok: false, error: "Please enter a valid website or PDF URL starting with https:// or http://." };
    }
    try {
      const res = await fetch(`${apiBaseUrl()}/api/fetch-url`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: cleanUrl })
      });
      const data = await res.json().catch(() => null);
      if (!data) {
        return { ok: false, error: `Server returned an invalid response (HTTP ${res.status}).` };
      }
      if (!res.ok || !data.ok) {
        return { ok: false, error: data.error || `Could not fetch URL (HTTP ${res.status}).` };
      }
      return data;
    } catch (err) {
      return {
        ok: false,
        error: "Could not reach the backend server to fetch this website URL. Start the server or open the deployed SemesterVerse app, or upload the downloaded PDF/DOCX file directly."
      };
    }
  }

  function cleanQuestionPhraseClient(qText) {
    let text = String(qText || "").replace(/\s+/g, " ").trim();
    text = text.split(/\s+(?:Understand|Remember|Apply|Analyze|Evaluate|Create)\b/i)[0].trim();
    text = text.replace(/\btropic\s+levels?\b/gi, "trophic levels");
    text = text.replace(/\bphosphorous\b/gi, "phosphorus");
    text = text.replace(/\beco\s+system\b/gi, "ecosystem");
    text = text.replace(/\brain\s+harvesting(\s+plant)?\b/gi, "rainwater harvesting");

    const first = text.split(/(?:\?|\.(?!\s*\d))\s+/)[0].replace(/[?.!,;:]+$/, "").trim();
    if (first.length >= 12) text = first;

    const leadPatterns = [
      /^(?:q\.?\s*\d+[.:)]?|\d+[.)]|\(\d+\))\s*/i,
      /^(?:explain|discuss|describe|define|list|enumerate|mention|state|name|relate|classify|compare|differentiate|write|give|how\s+can|how\s+does|how\s+do|why\s+are|why\s+is|what\s+are|what\s+is|what\s+services\s+do|what\s+kind\s+of)\s+/i,
      /^(?:briefly|in\s+detail|about|out|all|among|between|the\s+main|the\s+major|the\s+various|the\s+different|the\s+meaning\s+of|meant\s+by|a\s+short\s+note\s+on|a\s+note\s+on|short\s+notes\s+on)\s+/i,
      /^(?:the|an|a)\s+/i
    ];
    for (let k = 0; k < 4; k++) {
      for (const pat of leadPatterns) text = text.replace(pat, "").trim();
    }
    text = text.replace(/^\d+\.\s*/, "").replace(/\s+\d+\.\s*/g, " and ");
    text = text.replace(/\s+with\s+(?:the\s+help\s+of\s+a\s+diagram|relevant\s+examples?|practical\s+examples?|examples?).*$/i, "");
    text = text.replace(/\s+and\s+(?:briefly\s+)?(?:describe|explain|discuss|give|write).*$/i, "").replace(/[?.!,;:]+$/, "").trim();
    if (!text || text.length < 3) return "Core Topic";
    return text.charAt(0).toUpperCase() + text.slice(1);
  }

  function normalizeRoman(numStr) {
    const map = { i: 1, ii: 2, iii: 3, iv: 4, v: 5, vi: 6, vii: 7, viii: 8 };
    const low = String(numStr || "").toLowerCase().trim();
    if (map[low]) return String(map[low]);
    const n = parseInt(low, 10);
    return Number.isNaN(n) ? "1" : String(n);
  }

  function questionFingerprint(qText) {
    const stop = new Set(["the", "a", "an", "of", "in", "on", "to", "for", "and", "or", "with", "what", "is", "are", "explain", "describe", "discuss", "define", "write", "short", "notes", "note", "briefly", "detail", "differentiate", "between", "compare", "list", "state", "give"]);
    const tokens = String(qText || "")
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, " ")
      .split(/\s+/)
      .filter((w) => w.length > 2 && !stop.has(w));
    return tokens.sort().join(" ");
  }

  function extractSingleSourceClient({ text, filename, docType }) {
    const lines = String(text || "")
      .split(/\r?\n/)
      .map((l) => l.replace(/\s+/g, " ").trim())
      .filter((l) => l.length > 1);

    let subjectName = "";
    let subjectCode = "";
    for (const ln of lines.slice(0, 35)) {
      const mCode = ln.match(/(?:course\s+code|subject\s+code)\s*[:\-]?\s*([A-Z0-9\-]{4,12})/i);
      if (!subjectCode && mCode) subjectCode = mCode[1].trim().toUpperCase();
      const mSub = ln.match(/^(?:subject|course(?:\s+name|\s+title)?)\s*[:\-]?\s*(.+)$/i);
      if (!subjectName && mSub && !/^(?:coordinator|structure|objectives|outcomes|type|code)\b/i.test(mSub[1])) {
        subjectName = mSub[1].trim();
      }
    }
    if (!subjectCode) {
      const fnCode = String(filename || "").match(/\b([A-Z]{2,5}\d{2,4})\b/i);
      if (fnCode) subjectCode = fnCode[1].toUpperCase();
    }
    if (!subjectName) {
      subjectName = String(filename || "Uploaded Subject").replace(/\.(?:pdf|docx?|pptx?|txt)$/i, "").replace(/[_\-]+/g, " ").trim() || "Uploaded Subject";
    }

    const pageRe = /^===\s*Page\s+(\d+)\s*===$/i;
    const modRe = /^(?:module|unit|chapter)\s*[-:]?\s*([0-9ivx]+)\b[:.\-\s]*(.*)$/i;
    const partRe = /^PART\s+([A-C])\b/i;
    const rowRe = /^(\d{1,2})[.)]?\s+(.+)$/;
    const taxRe = /^(?:Understand|Remember|Apply|Analyze|Evaluate|Create)\b/i;
    const rubRe = /^(?:Learner\s+to\s+recal+|The\s+learner\s+|Learners\s+|CO\s*\d+|Page\s+\d+|Q\.?\s*No\b)/i;

    const modulesMap = new Map();
    const questions = [];
    let currentMod = null;
    let currentPart = "A";
    let currentPage = 1;
    let qBuf = [];
    let collectingQ = false;
    let inRubric = false;

    const ensureModule = (num, title) => {
      const key = normalizeRoman(num);
      if (!modulesMap.has(key)) {
        const cleanTitle = String(title || "").replace(/^[:.\-\s]+/, "").trim() || `Module ${key}`;
        modulesMap.set(key, {
          moduleNumber: key,
          name: `Module ${key}: ${cleanTitle}`,
          title: cleanTitle,
          topics: [],
          formulas: [],
          algorithms: [],
          diagrams: [],
          excerptLines: []
        });
      } else if (title && modulesMap.get(key).title === `Module ${key}`) {
        const cleanTitle = String(title || "").replace(/^[:.\-\s]+/, "").trim();
        if (cleanTitle) {
          modulesMap.get(key).title = cleanTitle;
          modulesMap.get(key).name = `Module ${key}: ${cleanTitle}`;
        }
      }
      return modulesMap.get(key);
    };

    const isQB = docType === "question_bank" || docType === "past_paper" || /\b(?:PART\s+[A-C]|Learner\s+to\s+recall|QUESTION\s+BANK)\b/i.test(text || "");

    const flushQ = () => {
      if (!qBuf.length) {
        qBuf = [];
        collectingQ = false;
        inRubric = false;
        return;
      }
      if (!currentMod) currentMod = ensureModule("1", `${subjectName} Overview`);
      const fullRaw = qBuf.join(" ").replace(/\s+/g, " ").trim();
      const marksMatch = fullRaw.match(/(\d{1,2})\s*(?:marks?|m)\b/i) || fullRaw.match(/\[(\d{1,2})\]/);
      const marks = marksMatch ? `${marksMatch[1]}M` : (currentPart === "A" ? "2M" : currentPart === "C" ? "10M" : "5M");
      const fullQ = fullRaw.split(/\s+(?:Understand|Remember|Apply|Analyze|Evaluate|Create)\b/i)[0].trim();
      qBuf = [];
      collectingQ = false;
      inRubric = false;
      if (fullQ.length < 10) return;

      const tName = cleanQuestionPhraseClient(fullQ);
      if (currentMod.topics.length < 20 && !currentMod.topics.some((t) => t.name.toLowerCase() === tName.toLowerCase())) {
        currentMod.topics.push({
          name: tName,
          importance: currentPart === "B" || currentPart === "C" ? "High" : "Medium",
          subtopics: [],
          syllabusContext: `${fullQ} (${filename} p.${currentPage})`,
          sourceRef: `${filename} (p.${currentPage})`
        });
      }
      questions.push({
        question: fullQ,
        part: `Part ${currentPart}`,
        marks,
        moduleNumber: currentMod.moduleNumber,
        moduleName: currentMod.name,
        topicName: tName,
        sourceRef: filename,
        pageNumber: currentPage
      });
    };

    for (const ln of lines) {
      const pMatch = ln.match(pageRe);
      if (pMatch) {
        currentPage = Number(pMatch[1]) || currentPage;
        continue;
      }

      const mm = ln.match(modRe);
      if (mm) {
        flushQ();
        currentMod = ensureModule(mm[1], mm[2]);
        continue;
      }

      const pm = ln.match(partRe);
      if (pm) {
        flushQ();
        currentPart = pm[1].toUpperCase();
        continue;
      }

      if (/^(?:Course\s+(?:Code|Title|Objectives|Outcomes)|Module\s+Name|TEXT\s+BOOKS|REFERENCE\s+BOOKS)/i.test(ln)) {
        flushQ();
        continue;
      }

      if (!currentMod) continue;

      if (currentMod.excerptLines.length < 40) {
        currentMod.excerptLines.push(ln);
      }

      if (/\b(?:algorithm|pseudocode|procedure|complexity|O\([^)]+\))\b/i.test(ln) && currentMod.algorithms.length < 8) {
        currentMod.algorithms.push(ln.slice(0, 180));
      } else if ((/[=+\-*/^∑√]|formula/i.test(ln)) && ln.length < 160 && currentMod.formulas.length < 8) {
        currentMod.formulas.push(ln);
      } else if (/\b(?:diagram|flowchart|architecture|block diagram|figure)\b/i.test(ln) && currentMod.diagrams.length < 8) {
        currentMod.diagrams.push(ln.slice(0, 160));
      }

      if (isQB) {
        const rm = ln.match(rowRe);
        if (rm && rm[2].trim().length > 4) {
          flushQ();
          collectingQ = true;
          qBuf.push(rm[2].trim());
          continue;
        }
        if (taxRe.test(ln)) {
          inRubric = true;
          continue;
        }
        if (rubRe.test(ln)) {
          inRubric = true;
          continue;
        }
        if (collectingQ && !inRubric) {
          qBuf.push(ln);
        }
      } else {
        const parts = ln.split(/[;•]+|,\s+(?=[A-Z0-9])/);
        for (const p of parts) {
          const clean = p.replace(/^[\d.)\-–\s]+/, "").replace(/[.,;:]+$/, "").trim();
          if (clean.length >= 4 && clean.length <= 110 && currentMod.topics.length < 20) {
            if (!currentMod.topics.some((t) => t.name.toLowerCase() === clean.toLowerCase())) {
              currentMod.topics.push({
                name: clean,
                importance: currentMod.topics.length < 8 ? "High" : "Medium",
                subtopics: [],
                syllabusContext: `${ln} (${filename} p.${currentPage})`,
                sourceRef: `${filename} (p.${currentPage})`
              });
            }
          }
        }
      }
    }
    flushQ();

    const modules = Array.from(modulesMap.values()).map((m) => ({
      moduleNumber: m.moduleNumber,
      name: m.name,
      title: m.title,
      topics: m.topics,
      formulas: m.formulas,
      algorithms: m.algorithms,
      diagrams: m.diagrams,
      rawExcerpt: m.excerptLines.join("\n"),
      topicCount: m.topics.length,
      questionCount: questions.filter((q) => q.moduleNumber === m.moduleNumber).length
    }));

    return { subjectName, subjectCode, modules, questions };
  }

  function clientFallbackExtractMaterials(sources) {
    const priorityOrder = { syllabus: 1, question_bank: 2, past_paper: 3, material: 4, url: 5, auto: 4 };
    const sorted = [...(sources || [])].sort(
      (a, b) => (priorityOrder[a.docType] || 4) - (priorityOrder[b.docType] || 4)
    );

    const seenFileText = new Set();
    const duplicateFiles = [];
    const mergedModules = new Map();
    const mergedQuestions = [];
    const seenQ = new Set();
    let bestSubject = "";
    let bestCode = "";

    for (const src of sorted) {
      const txtNorm = String(src.text || "").replace(/\s+/g, " ").trim().slice(0, 600).toLowerCase();
      if (txtNorm && seenFileText.has(txtNorm)) {
        duplicateFiles.push(src.filename || "Duplicate Document");
        continue;
      }
      if (txtNorm) seenFileText.add(txtNorm);

      const parsed = extractSingleSourceClient(src);
      if (!bestSubject && parsed.subjectName && !/^uploaded subject/i.test(parsed.subjectName)) {
        bestSubject = parsed.subjectName;
      }
      if (!bestCode && parsed.subjectCode) bestCode = parsed.subjectCode;

      for (const mod of parsed.modules) {
        if (!mergedModules.has(mod.moduleNumber)) {
          mergedModules.set(mod.moduleNumber, { ...mod, topics: [...mod.topics] });
        } else {
          const existing = mergedModules.get(mod.moduleNumber);
          if (src.docType === "syllabus" && mod.title && mod.title !== `Module ${mod.moduleNumber}`) {
            existing.title = mod.title;
            existing.name = `Module ${mod.moduleNumber}: ${mod.title}`;
          }
          for (const t of mod.topics) {
            if (existing.topics.length < 20 && !existing.topics.some((et) => et.name.toLowerCase() === t.name.toLowerCase())) {
              existing.topics.push(t);
            }
          }
          existing.formulas = [...new Set([...(existing.formulas || []), ...(mod.formulas || [])])].slice(0, 10);
          existing.algorithms = [...new Set([...(existing.algorithms || []), ...(mod.algorithms || [])])].slice(0, 10);
          existing.diagrams = [...new Set([...(existing.diagrams || []), ...(mod.diagrams || [])])].slice(0, 10);
          if (mod.rawExcerpt) {
            existing.rawExcerpt = [existing.rawExcerpt, mod.rawExcerpt].filter(Boolean).join("\n").slice(0, 2600);
          }
        }
      }

      for (const q of parsed.questions) {
        const fp = questionFingerprint(q.question);
        if (fp && seenQ.has(fp)) continue;
        if (fp) seenQ.add(fp);
        mergedQuestions.push(q);
      }
    }

    const modules = Array.from(mergedModules.values())
      .sort((a, b) => Number(a.moduleNumber) - Number(b.moduleNumber))
      .map((m) => ({
        ...m,
        topicCount: m.topics.length,
        questionCount: mergedQuestions.filter((q) => q.moduleNumber === m.moduleNumber).length
      }));

    return {
      subjectName: bestSubject || "Academic Subject",
      subjectCode: bestCode,
      modules,
      questions: mergedQuestions,
      duplicateFiles,
      extractionSource: "browser-offline",
      notice: modules.length
        ? "Analyzed directly in browser. Review and adjust detected module mappings before saving."
        : "No explicit Module headings were found in these files. Check formatting or add modules manually during review."
    };
  }

  function clientFallbackGenerateContent(payload) {
    const { activity, subjectName, module = {}, questions = [], depth, category, detailLevel, topicId } = payload;
    const moduleName = module.name || "Selected Module";
    const topics = Array.isArray(module.topics) ? module.topics : [];

    if (activity === "qa") {
      const cat = String(category || "All Parts");
      let filtered = questions.filter((q) => {
        if (cat === "All Parts") return true;
        return String(q.part || "").toLowerCase() === cat.toLowerCase();
      });
      if (!filtered.length && questions.length) {
        filtered = questions;
      }
      if (!filtered.length) {
        return {
          activity: "qa",
          subjectName,
          moduleName,
          category: cat,
          detailLevel,
          generatedBy: "browser-offline",
          missingNotice: `No extracted Question Bank questions matched ${cat} in ${moduleName}. Upload a Question Bank for original university questions.`,
          items: topics.slice(0, 6).map((t, idx) => ({
            number: idx + 1,
            question: `Explain ${t.name} with suitable examples.`,
            part: cat === "All Parts" ? "Part B" : cat,
            marks: cat === "Part A" ? "2M" : cat === "Part C" ? "10M" : "5M",
            sourceRef: t.sourceRef || "Syllabus Topic",
            answerBlocks: [
              { heading: "Definition", text: `${t.name} is a core academic concept covered under ${moduleName} in ${subjectName}.` },
              { heading: "Explanation", text: t.syllabusContext ? `${t.syllabusContext} [AI-Generated offline summary]: Study key principles, workflow steps, and diagram labels.` : `[AI-Generated offline summary]: Explain step-by-step principles and real-world relevance of ${t.name}.` }
            ]
          }))
        };
      }

      return {
        activity: "qa",
        subjectName,
        moduleName,
        category: cat,
        detailLevel,
        generatedBy: "browser-offline",
        items: filtered.map((q, idx) => {
          const marksNum = parseInt(q.marks, 10) || (q.part === "Part A" ? 2 : q.part === "Part C" ? 10 : 5);
          const blocks = [];
          if (marksNum <= 3) {
            blocks.push({ heading: "Direct Answer", text: `[Source-grounded template for ${marksNum}M] Define the core term clearly and state 2 concise key points related to ${q.topicName || moduleName}.` });
          } else if (marksNum <= 7) {
            blocks.push({ heading: "Definition", text: `State the formal definition connected to "${q.topicName || q.question}".` });
            blocks.push({ heading: "Explanation & Key Points", text: `Break down the core mechanism, equations, or steps clearly in 4–5 structured bullet points.` });
            blocks.push({ heading: "Example", text: `Provide one clean university-exam example illustrating this concept.` });
          } else {
            blocks.push({ heading: "Introduction & Definition", text: `Introduce "${q.topicName || q.question}" within ${moduleName} and state its formal definition.` });
            blocks.push({ heading: "Detailed Explanation & Steps", text: `Present structured subheadings, mathematical relations or workflow steps (${detailLevel || "Detailed"}).` });
            blocks.push({ heading: "Diagram / Architecture", text: `[Labeled Block Diagram / Flow: Input -> Processing Stage -> Output for ${q.topicName || moduleName}]` });
            blocks.push({ heading: "Examples & Conclusion", text: `Include 1–2 concrete worked examples, advantages/limitations, and a concise exam conclusion.` });
          }
          return {
            number: idx + 1,
            question: q.question,
            part: q.part || "Part B",
            marks: q.marks || `${marksNum}M`,
            sourceRef: q.pageNumber ? `${q.sourceRef || "QB"} (p.${q.pageNumber})` : (q.sourceRef || "Question Bank"),
            answerBlocks: blocks
          };
        })
      };
    }

    if (activity === "topics") {
      const selectedTopics = topicId && topicId !== "ALL" ? topics.filter((t) => t.id === topicId || t.name === topicId) : topics;
      const targetTopics = selectedTopics.length ? selectedTopics : topics;
      const depthName = depth || "Medium";
      return {
        activity: "topics",
        subjectName,
        moduleName,
        depth: depthName,
        generatedBy: "browser-offline",
        topics: targetTopics.map((t) => ({
          name: t.name,
          subtopics: t.subtopics || [],
          importance: t.importance || "Medium",
          introduction: `${t.name} is an essential concept in ${moduleName} (${subjectName}), studied at ${depthName} examination depth.`,
          definition: `Formal Definition: ${t.name} refers to the foundational principles and mechanisms described in ${moduleName}. ${t.syllabusContext ? `(${t.syllabusContext})` : ""}`,
          detailedExplanation: `[${depthName} Depth] Connect backend server with AI key for full professor-grade derivation; locally grounded syllabus notes highlight the core terminology, classification, and exam structure of ${t.name}.`,
          stepByStepWorking: [
            `Identify the inputs and core components involved in ${t.name}.`,
            "Analyze the governing rules, transformations, or formulas step by step.",
            "Verify outputs or boundary conditions for university problem-solving."
          ],
          examples: [`Standard textbook / lab scenario applying ${t.name} in ${subjectName}.`],
          diagram: `[Concept Flow] Input / Premise --> [ ${t.name} ] --> Exam / Practical Output`,
          prosAndCons: {
            advantages: [`Enables structured analysis of ${t.name}.`, "Frequently appears in university assessments."],
            disadvantages: ["Requires careful attention to constraints and edge assumptions."]
          },
          applications: [`Practical system / domain usage in ${subjectName}.`],
          examPoints: [
            "Always write the formal definition and draw a clean labeled diagram.",
            `Relate ${t.name} back to ${moduleName} learning outcomes.`
          ],
          summary: `Key takeaway: Master the definition, working steps, and labeled diagram of ${t.name}.`
        }))
      };
    }

    if (activity === "revision") {
      const revDepth = depth || "Standard Revision";
      return {
        activity: "revision",
        subjectName,
        moduleName,
        depth: revDepth,
        generatedBy: "browser-offline",
        mainTopics: topics.map((t) => t.name),
        importantConcepts: topics.slice(0, 12).map((t) => `${t.name}${t.syllabusContext ? ` — ${t.syllabusContext.slice(0, 110)}` : ""}`),
        definitions: topics.slice(0, 8).map((t) => ({ term: t.name, definition: t.syllabusContext || `Core exam term in ${moduleName}.` })),
        formulas: (module.formulas && module.formulas.length) ? module.formulas : ["No explicit symbolic formulas extracted in offline mode; review uploaded material equations."],
        algorithms: (module.algorithms && module.algorithms.length) ? module.algorithms : ["No explicit algorithms extracted from uploaded text for this module."],
        diagrams: (module.diagrams && module.diagrams.length) ? module.diagrams : topics.slice(0, 3).map((t) => `[Flow] Input -> ${t.name} -> Result`),
        importantDifferences: [
          {
            aspect: "Focus Area",
            itemA: topics[0]?.name || "Concept A",
            itemB: topics[1]?.name || "Concept B"
          }
        ],
        frequentlyTested: questions.slice(0, 6).map((q) => `${q.question} (${q.marks || "5M"})`),
        shortRevisionPoints: topics.slice(0, 10).map((t) => `Review definition, key working, and 2M/5M framing for ${t.name}.`),
        finalSummary: `${moduleName} covers ${topics.length} detected topics (${revDepth}). Prioritize High-importance topics and verify diagrams before the exam.`
      };
    }

    // activity === "important" — STRICTLY Part A & Part B only, NEVER Part C, deduplicated
    const seenFp = new Set();
    const importantItems = [];
    for (const q of questions) {
      if (String(q.part || "").toUpperCase() === "PART C") continue;
      const fp = questionFingerprint(q.question);
      if (fp && seenFp.has(fp)) continue;
      if (fp) seenFp.add(fp);

      const part = String(q.part || "").toUpperCase() === "PART A" ? "Part A" : "Part B";
      const marks = q.marks || (part === "Part A" ? "2M" : "5M");
      importantItems.push({
        question: q.question,
        part,
        marks,
        priority: part === "Part B" ? "High" : "Medium",
        evidence: q.pageNumber ? `Question Bank (${q.sourceRef || "QB"} p.${q.pageNumber}) • ${part}` : `Question Bank (${part})`,
        answer: `[${marks} Answer Outline] Define ${q.topicName || "the core concept"}, present clear structured exam points, include formula/example if applicable, and add a clean labeled diagram for ${marks}.`,
        sourceRef: q.sourceRef || "Question Bank",
        pageNumber: q.pageNumber || null
      });
    }

    return {
      activity: "important",
      subjectName,
      moduleName,
      generatedBy: "browser-offline",
      missingNotice: importantItems.length ? "" : `No Part A or Part B questions were detected for ${moduleName}. Upload a Question Bank or Past Paper containing Part A / Part B questions.`,
      items: importantItems
    };
  }

  async function extractMaterialsViaBackend({ sources }) {
    try {
      const res = await fetch(`${apiBaseUrl()}/api/ai/extract-material`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sources })
      });
      if (res.ok) return await res.json();
    } catch {
      // Offline fallback below
    }
    return clientFallbackExtractMaterials(sources);
  }

  async function generateAcademicContentViaBackend(payload) {
    try {
      const res = await fetch(`${apiBaseUrl()}/api/ai/generate-content`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload)
      });
      if (res.ok) return await res.json();
    } catch {
      // Offline fallback below
    }
    return clientFallbackGenerateContent(payload);
  }

  // Legacy wrappers preserved for backwards compatibility
  async function extractSyllabusViaBackend({ text, filename, docType, pageImages }) {
    return extractMaterialsViaBackend({
      sources: [{ text, filename, docType, pageImages }]
    });
  }

  async function generateRevisionNotesViaBackend(payload) {
    return generateAcademicContentViaBackend({
      activity: "revision",
      subjectName: payload.subjectName,
      module: { name: payload.moduleName, topics: payload.topics || [] },
      depth: payload.mode === "detailed" ? "Detailed Revision" : "Quick Revision",
      questions: payload.questions || []
    });
  }

  function buildChatGptLearningPrompt({
    profile,
    subjectName,
    moduleName,
    topic,
    questions = []
  }) {
    const eduLabel =
      profile?.educationType === "B.Tech"
        ? `a B.Tech (${profile.branch || "Engineering"}, ${profile.year || ""} ${profile.semester || ""}) student`
        : `a ${profile?.educationType || "college"} student`;

    const syllabusLines = [];
    if (Array.isArray(topic.subtopics) && topic.subtopics.length > 0) {
      syllabusLines.push(`Subtopics to cover deeply: ${topic.subtopics.join(", ")}`);
    }
    if (topic.syllabusContext) {
      syllabusLines.push(`Full syllabus context: ${topic.syllabusContext}`);
    }

    const questionSection =
      questions.length > 0
        ? `\nUploaded Question Bank Questions for this topic:\n${questions
            .slice(0, 6)
            .map((q, idx) => `${idx + 1}. ${q.question} (${q.marks || "5M"})`)
            .join("\n")}\n`
        : "";

    return `Act as a friendly and experienced college professor. I am ${eduLabel} learning this topic for my semester examinations.

Subject: ${subjectName}
Module: ${moduleName}
Topic: ${topic.name}
${syllabusLines.length ? syllabusLines.join("\n") + "\n" : ""}${questionSection}
Teach me this topic in a very simple and understandable way.

Follow these instructions:

1. Start with a simple introduction.
2. Explain the concept step by step using easy language.
3. Give a simple real-life example.
4. Include diagrams or flowcharts wherever useful.
5. Explain important definitions, formulas, and key points.
6. Give an exam-oriented 5-mark answer.
7. Include relevant questions from my uploaded question bank if provided.
8. Give two practice questions to check my understanding.
9. Explain difficult concepts again in simpler words if needed.
10. At the end, provide short revision notes.

Teach only this topic. Do not move to another topic until I am ready.

Make the explanation suitable for a ${profile?.educationType || "B.Tech"} student preparing for semester examinations.`;
  }

  function buildChatGptUrl(promptText) {
    return `https://chatgpt.com/?q=${encodeURIComponent(promptText)}`;
  }

  return {
    checkBackendHealth,
    fetchUrlViaBackend,
    extractMaterialsViaBackend,
    generateAcademicContentViaBackend,
    extractSyllabusViaBackend,
    generateRevisionNotesViaBackend,
    buildChatGptLearningPrompt,
    buildChatGptUrl
  };
})();
