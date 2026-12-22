/**
 * StudySpace – AI API Client, Offline Browser Fallback Parser & ChatGPT Prompt Builder
 * Works seamlessly both with server.py (/api/ai/*) AND directly from file:// in the folder.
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

  function clientFallbackExtractSyllabus({ text, filename, docType }) {
    const lines = String(text || "")
      .split(/\r?\n/)
      .map((l) => l.replace(/\s+/g, " ").trim())
      .filter((l) => l.length > 1);

    let subjectName = "";
    let courseCode = "";
    for (const ln of lines.slice(0, 25)) {
      const mCode = ln.match(/^(?:course\s+code|subject\s+code)\s*[:\-]?\s*([A-Z0-9\-]+)$/i);
      if (!courseCode && mCode) courseCode = mCode[1].trim().toUpperCase();
      const mSub = ln.match(/^(?:subject|course(?:\s+name|\s+title)?)\s*[:\-]?\s*(.+)$/i);
      if (!subjectName && mSub && !/^(?:coordinator|structure|objectives|outcomes|type|code)\b/i.test(mSub[1])) {
        subjectName = mSub[1].trim();
      }
    }
    if (!subjectName) {
      subjectName = String(filename || "Uploaded Subject").replace(/\.pdf$/i, "").replace(/[_\-]+/g, " ").trim() || "Uploaded Subject";
    }

    const modRe = /^(?:module|unit|chapter)\s*[-:]?\s*([0-9ivx]+)\b[:.\-\s]*(.*)$/i;
    const partRe = /^PART\s+([A-C])\b/i;
    const rowRe = /^(\d{1,2})(?:\s+(.*))?$/;
    const taxRe = /^(?:Understand|Remember|Apply|Analyze|Evaluate|Create)\b/i;
    const rubRe = /^(?:Learner\s+to\s+recal+|The\s+learner\s+|Learners\s+|CO\s*\d+|Page\s+\d+|Q\.?\s*No\b)/i;

    const modules = [];
    const questions = [];
    let currentMod = null;
    let currentPart = "A";
    let qBuf = [];
    let collectingQ = false;
    let inRubric = false;

    const isQB = docType === "question_bank" || /\b(?:PART\s+[A-C]|Learner\s+to\s+recall|QUESTION\s+BANK)\b/i.test(text || "");

    const flushQ = () => {
      if (!qBuf.length || !currentMod) {
        qBuf = [];
        collectingQ = false;
        inRubric = false;
        return;
      }
      const fullQ = qBuf.join(" ").replace(/\s+/g, " ").split(/\s+(?:Understand|Remember|Apply|Analyze|Evaluate|Create)\b/i)[0].trim();
      qBuf = [];
      collectingQ = false;
      inRubric = false;
      if (fullQ.length < 10) return;
      const cleanName = cleanQuestionPhraseClient(fullQ).slice(0, 110);
      const marks = currentPart === "B" ? "10M" : currentPart === "C" ? "3M" : "5M";
      questions.push({ question: fullQ, moduleName: currentMod.name, topicName: cleanName, marks });
      if (currentMod.topics.length < 20 && !currentMod.topics.some((t) => t.name.toLowerCase() === cleanName.toLowerCase())) {
        currentMod.topics.push({
          name: cleanName,
          subtopics: [],
          importance: currentPart === "B" ? "High" : "Medium",
          syllabusContext: fullQ.slice(0, 240)
        });
      }
    };

    for (let i = 0; i < lines.length; i++) {
      const ln = lines[i];
      const mm = ln.match(modRe);
      if (mm) {
        flushQ();
        const num = mm[1].toUpperCase();
        let title = (mm[2] || "").replace(/^[:.\-\s]+/, "").trim();
        if (!title && i + 1 < lines.length && !partRe.test(lines[i + 1]) && !rowRe.test(lines[i + 1]) && lines[i + 1].length < 80) {
          title = lines[i + 1].trim();
          i++;
        }
        currentMod = {
          name: `Module ${num}${title ? `: ${title}` : ""}`.slice(0, 120),
          topics: [],
          rawExcerpt: ln
        };
        modules.push(currentMod);
        continue;
      }

      if (!currentMod) continue;

      if (isQB) {
        const pm = ln.match(partRe);
        if (pm) {
          flushQ();
          currentPart = pm[1].toUpperCase();
          continue;
        }
        if (taxRe.test(ln) || rubRe.test(ln)) {
          flushQ();
          inRubric = true;
          continue;
        }
        const rm = ln.match(rowRe);
        if (rm && Number(rm[1]) >= 1 && Number(rm[1]) <= 30 && (!collectingQ || inRubric || (rm[2] && /^[A-Z]/.test(rm[2])))) {
          flushQ();
          collectingQ = true;
          inRubric = false;
          if (rm[2]) qBuf.push(rm[2].trim());
          continue;
        }
        if (collectingQ && !inRubric) qBuf.push(ln);
      } else {
        const cleanLn = ln.replace(/^[•\-*▪◦\d.)]+\s*/, "").trim();
        if (cleanLn.length < 4) continue;
        const parts = cleanLn.includes(";") ? cleanLn.split(";").map((p) => p.trim()).filter(Boolean) : [cleanLn];
        for (const p of parts) {
          if (currentMod.topics.length < 20 && !currentMod.topics.some((t) => t.name.toLowerCase() === p.toLowerCase())) {
            currentMod.topics.push({
              name: p.slice(0, 120),
              subtopics: [],
              importance: "Medium",
              syllabusContext: cleanLn.slice(0, 240)
            });
          }
        }
      }
    }
    flushQ();

    return {
      subject: subjectName,
      courseCode,
      modules,
      questions: questions.slice(0, 120),
      extractionSource: "browser-parser",
      notice: "Extracted directly in your browser (run Start_StudySpace.bat or server.py for AI-enhanced extraction)."
    };
  }

  function clientFallbackRevisionNotes(payload) {
    const { subjectName, moduleName, mode, topics = [], questions = [] } = payload;
    return {
      subjectName,
      moduleName,
      mode,
      generatedBy: "browser-offline",
      disclaimer: "Includes extracted syllabus/question bank content with clearly marked [AI-Generated] study templates.",
      topics: topics.map((t) => ({
        topicName: t.name,
        importance: t.importance || "Medium",
        definition: `${t.name}: Core exam concept under ${moduleName} (${subjectName}).`,
        explanation: `${t.syllabusContext ? `Syllabus context: ${t.syllabusContext}. ` : ""}[AI-Generated] Focus on definitions, labeled diagrams, and key steps for ${t.name}.`,
        keyPoints: t.subtopics?.length ? t.subtopics : [`Key principles of ${t.name}`, "Draw a labeled diagram in exam answers."],
        diagramHint: `[Flow] Input -> ${t.name} -> Result`
      })),
      importantQuestions: questions.slice(0, 12).map((q) => q.question),
      summary: `Review all ${topics.length} main topics in ${moduleName} and practice the ${questions.length} linked questions.`
    };
  }

  async function extractSyllabusViaBackend({ text, filename, docType, pageImages }) {
    try {
      const res = await fetch(`${apiBaseUrl()}/api/ai/extract-syllabus`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text, filename, docType, pageImages })
      });
      if (res.ok) return await res.json();
    } catch {
      // Fallback when opened via file:// without server.py running
    }
    return clientFallbackExtractSyllabus({ text, filename, docType });
  }

  async function generateRevisionNotesViaBackend(payload) {
    try {
      const res = await fetch(`${apiBaseUrl()}/api/ai/revision-notes`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload)
      });
      if (res.ok) return await res.json();
    } catch {
      // Fallback when opened via file:// without server.py running
    }
    return clientFallbackRevisionNotes(payload);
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
    extractSyllabusViaBackend,
    generateRevisionNotesViaBackend,
    buildChatGptLearningPrompt,
    buildChatGptUrl
  };
})();
