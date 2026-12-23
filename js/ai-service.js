/**
 * SemesterVerse – AI Academic Extraction, BYOK Gemini Client, Batch Q&A Engine & Quality Validator
 * Supports:
 *  - Server API (/api/*) with built-in/env-configured AI
 *  - Encrypted client-side BYOK Google Gemini via v1beta/interactions (header x-goog-api-key only, NEVER in URL)
 *  - Browser-offline multi-format extraction & source-grounded fallback (works via file:// too)
 */

window.StudySpace = window.StudySpace || {};

window.StudySpace.AiService = (() => {
  function apiBaseUrl() {
    if (window.location.protocol === "file:") {
      return "http://127.0.0.1:8000";
    }
    return "";
  }

  function safeRedact(msg, secretKey) {
    if (window.StudySpace.KeyVault) {
      return window.StudySpace.KeyVault.redactSecrets(msg, secretKey);
    }
    return String(msg || "");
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
    } catch {
      return {
        ok: false,
        error: "Could not reach the backend server to fetch this website URL. Start the server or open the deployed SemesterVerse app, or upload the file directly."
      };
    }
  }

  function parseJsonFromLlm(rawText) {
    let txt = String(rawText || "").trim();
    const fence = txt.match(/```(?:json)?\s*([\s\S]*?)```/i);
    if (fence) txt = fence[1].trim();
    try {
      return JSON.parse(txt);
    } catch {
      const s = txt.indexOf("{");
      const e = txt.lastIndexOf("}");
      if (s !== -1 && e > s) {
        try {
          return JSON.parse(txt.slice(s, e + 1));
        } catch {
          return null;
        }
      }
      return null;
    }
  }

  /* ============================================================================
     BYOK GOOGLE GEMINI CLIENT (Official v1beta generateContent + interactions fallback)
     Security: Key passed strictly in x-goog-api-key header, NEVER in URL or logs.
     ============================================================================ */
  function buildGeminiFriendlyError(status, rawMsg, cleanKey) {
    const cleanMsg = safeRedact(rawMsg || `Gemini HTTP ${status}`, cleanKey);
    const low = cleanMsg.toLowerCase();
    const isAqKey = cleanKey.startsWith("AQ.");

    let friendly = cleanMsg;
    let isFatalAuth = false;
    let isRateLimit = status === 429;

    if (low.includes("reported as leaked") || low.includes("leaked")) {
      isFatalAuth = true;
      friendly = "This Google Gemini API key was blocked because Google detected it as leaked/exposed. Generate a brand-new private key in Google AI Studio and never share it.";
    } else if (
      status === 401 ||
      status === 403 ||
      low.includes("api key not valid") ||
      low.includes("api_key_invalid") ||
      low.includes("permission_denied") ||
      low.includes("unauthenticated") ||
      low.includes("access_token_type_unsupported")
    ) {
      isFatalAuth = true;
      friendly = isAqKey
        ? `${cleanMsg}. Note: Brand-new AI Studio authorization keys (AQ...) can take ~60 seconds to activate, and keys shared publicly are auto-blocked by Google.`
        : `${cleanMsg}. Please check your key in Google AI Studio (Profile -> AI Settings).`;
    } else if (status === 404 || low.includes("not found for api version")) {
      isFatalAuth = true;
      friendly = `Selected Gemini model is unavailable for this key (${cleanMsg}). Try switching to Gemini 3.8 Flash or Gemini 3.5 Flash-Lite in AI Settings.`;
    } else if (status === 429 || low.includes("quota") || low.includes("resource_exhausted") || low.includes("rate limit")) {
      isRateLimit = true;
      friendly = `Gemini rate limit / quota reached (${cleanMsg}). Wait 30–60s or switch to Gemini 3.5 Flash-Lite for higher free-tier RPM.`;
    }

    const err = new Error(friendly);
    err.status = status;
    err.isFatalAuth = isFatalAuth;
    err.isRateLimit = isRateLimit;
    return err;
  }

  async function fetchWithTimeout(url, options, timeoutMs = 28000) {
    const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
    try {
      return await fetch(url, controller ? { ...options, signal: controller.signal } : options);
    } catch (err) {
      if (err && err.name === "AbortError") {
        const timeoutErr = new Error(`Gemini request timed out after ${Math.round(timeoutMs / 1000)}s. Check network speed or switch to Gemini 3.5 Flash-Lite.`);
        timeoutErr.isTimeout = true;
        throw timeoutErr;
      }
      throw err;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  function buildThinkingConfigForModel(modelId) {
    const m = String(modelId || "").toLowerCase();
    if (m.includes("3.5-flash-lite") || m.includes("3.1-flash-lite") || m.includes("3-flash")) {
      return { thinkingLevel: "MINIMAL" };
    }
    if (m.includes("3.8-flash") || m.includes("3.6-flash") || m.includes("gemini-4")) {
      return { thinkingLevel: "LOW" };
    }
    if (m.includes("2.5-flash")) {
      return { thinkingBudget: 0 };
    }
    return null;
  }

  async function invokeGeminiDirect({
    apiKey,
    model = "gemini-3.8-flash",
    promptText,
    imagesB64 = [],
    expectJson = false,
    timeoutMs = 28000
  }) {
    const cleanKey = String(apiKey || "").trim();
    if (!cleanKey) {
      const e = new Error("Gemini API key is required.");
      e.isFatalAuth = true;
      throw e;
    }

    const cleanModel = String(model || "gemini-3.8-flash").trim();

    const buildParts = () => {
      const parts = [{ text: promptText }];
      for (const img of (imagesB64 || []).slice(0, 8)) {
        const rawImg = typeof img === "object" && img !== null ? img.dataUrl || "" : String(img);
        const cleanImg = rawImg.split(",").pop();
        if (cleanImg) {
          parts.push({
            inlineData: { mimeType: "image/jpeg", data: cleanImg }
          });
        }
      }
      return parts;
    };

    const runGenerateContent = async (includeThinkingConfig = true) => {
      const generationConfig = {};
      if (expectJson) generationConfig.responseMimeType = "application/json";
      if (includeThinkingConfig) {
        const tc = buildThinkingConfigForModel(cleanModel);
        if (tc) generationConfig.thinkingConfig = tc;
      }

      const bodyObj = { contents: [{ parts: buildParts() }] };
      if (Object.keys(generationConfig).length > 0) {
        bodyObj.generationConfig = generationConfig;
      }

      const res = await fetchWithTimeout(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(cleanModel)}:generateContent`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-goog-api-key": cleanKey
          },
          body: JSON.stringify(bodyObj)
        },
        timeoutMs
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        const retryAfterRaw = res.headers?.get?.("retry-after");
        const err = buildGeminiFriendlyError(res.status, data?.error?.message || `Gemini HTTP ${res.status}`, cleanKey);
        if (retryAfterRaw) {
          const sec = parseInt(retryAfterRaw, 10);
          if (!Number.isNaN(sec) && sec > 0) err.retryAfterMs = Math.min(8000, Math.max(2000, sec * 1000));
        }
        throw err;
      }
      const txt = (data.candidates?.[0]?.content?.parts || [])
        .filter((p) => !p.thought && typeof p.text === "string")
        .map((p) => p.text)
        .join("\n")
        .trim();
      if (!txt) {
        const reason = data.candidates?.[0]?.finishReason || data.promptFeedback?.blockReason || "empty response";
        throw new Error(`Gemini returned no text (${reason}). Please retry.`);
      }
      return txt;
    };

    const runInteractionsFallback = async () => {
      let inputPayload = promptText;
      if (Array.isArray(imagesB64) && imagesB64.length > 0) {
        inputPayload = [{ type: "text", text: promptText }];
        for (const img of imagesB64.slice(0, 8)) {
          const rawImg = typeof img === "object" && img !== null ? img.dataUrl || "" : String(img);
          const cleanImg = rawImg.split(",").pop();
          if (cleanImg) {
            inputPayload.push({ type: "image", data: cleanImg, mime_type: "image/jpeg" });
          }
        }
      }
      const res = await fetchWithTimeout(
        "https://generativelanguage.googleapis.com/v1beta/interactions",
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-goog-api-key": cleanKey
          },
          body: JSON.stringify({
            model: cleanModel,
            input: inputPayload,
            generation_config: { thinking_level: "low" },
            store: false
          })
        },
        timeoutMs
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw buildGeminiFriendlyError(res.status, data?.error?.message || `Gemini HTTP ${res.status}`, cleanKey);
      }
      const chunks = [];
      if (typeof data.output_text === "string" && data.output_text.trim()) {
        chunks.push(data.output_text.trim());
      }
      if (!chunks.length) {
        for (const step of data.steps || []) {
          if (step.type === "model_output") {
            for (const item of step.content || []) {
              if (item.type === "text" && item.text) chunks.push(item.text);
            }
          }
        }
      }
      if (!chunks.length) {
        for (const out of data.outputs || []) {
          if ((out.type === "text" || (!out.type && out.text)) && out.text) chunks.push(out.text);
        }
      }
      const txt = chunks.join("\n").trim();
      if (!txt) {
        throw new Error("Gemini Interactions API returned an empty output.");
      }
      return txt;
    };

    try {
      return await runGenerateContent(true);
    } catch (err) {
      if (err.isFatalAuth || err.isTimeout) throw err;

      if (err.isRateLimit) {
        const waitMs = err.retryAfterMs || 4000;
        await new Promise((r) => setTimeout(r, waitMs));
        return await runGenerateContent(true);
      }

      // If thinkingConfig isn't recognized by a specific preview/model version, retry plain generateContent, then interactions
      if (err.status === 400 && /thinking|generationConfig|unknown name/i.test(err.message || "")) {
        try {
          return await runGenerateContent(false);
        } catch (err2) {
          if (err2.isFatalAuth) throw err2;
          return await runInteractionsFallback();
        }
      }
      throw err;
    }
  }

  async function testGeminiConnection(uid, rawKeyOptional, modelId) {
    const KV = window.StudySpace.KeyVault;
    const key = String(rawKeyOptional || (KV ? await KV.getDecryptedGeminiKey(uid) : "")).trim();
    const targetModel = modelId || KV?.getKeyMeta(uid)?.model || "gemini-3.8-flash";
    if (!key) {
      return { ok: false, isFatalAuth: true, message: "No Gemini API key provided." };
    }
    try {
      const reply = await invokeGeminiDirect({
        apiKey: key,
        model: targetModel,
        promptText: "Reply with the single word OK.",
        expectJson: false,
        timeoutMs: 12000
      });
      if (KV) {
        KV.updateKeyMetadata(uid, { status: "connected", model: targetModel, lastTestedAt: new Date().toISOString() });
      }
      return { ok: Boolean(reply), model: targetModel, message: `Connected to ${targetModel}` };
    } catch (err) {
      if (KV) {
        KV.updateKeyMetadata(uid, { status: "error" });
      }
      return {
        ok: false,
        model: targetModel,
        isFatalAuth: Boolean(err.isFatalAuth),
        isRateLimit: Boolean(err.isRateLimit),
        message: safeRedact(err.message || "Connection test failed.", key)
      };
    }
  }

  /* ============================================================================
     ACADEMIC PARSING, PRESERVED QUESTION NUMBERS & SEMANTIC DUPLICATES
     ============================================================================ */
  function cleanQuestionPhraseClient(qText) {
    let text = String(qText || "").replace(/\s+/g, " ").trim();
    text = text.split(/\s+(?:Understand|Remember|Apply|Analyze|Evaluate|Create)\b/i)[0].trim();
    text = text.replace(/\btropic\s+levels?\b/gi, "trophic levels");
    text = text.replace(/\bphosphorous\b/gi, "phosphorus");
    text = text.replace(/\beco\s+system\b/gi, "ecosystem");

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
    const syn = {
      properties: "characteristic",
      characteristics: "characteristic",
      features: "characteristic",
      attributes: "characteristic",
      merits: "advantage",
      advantages: "advantage",
      benefits: "advantage",
      demerits: "disadvantage",
      disadvantages: "disadvantage",
      limitations: "disadvantage",
      drawbacks: "disadvantage",
      uses: "application",
      applications: "application",
      compare: "difference",
      differentiate: "difference",
      distinguish: "difference",
      differences: "difference",
      working: "operation",
      functioning: "operation"
    };
    const stop = new Set([
      "the", "a", "an", "of", "in", "on", "to", "for", "and", "or", "with", "what", "is", "are",
      "explain", "describe", "discuss", "define", "write", "short", "notes", "note", "briefly",
      "detail", "list", "state", "give", "important", "main", "various", "different"
    ]);
    const tokens = String(qText || "")
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, " ")
      .split(/\s+/)
      .filter((w) => w.length > 2)
      .map((w) => syn[w] || syn[w.replace(/s$/, "")] || w.replace(/s$/, ""))
      .filter((w) => !stop.has(w));
    return [...new Set(tokens)].sort().join(" ");
  }

  function assessQuestionCompleteness(qText, pageHasDiagram = false) {
    const clean = String(qText || "").replace(/[\(\[]\s*\d{1,2}\s*(?:M|marks?)\s*[\)\]]/gi, "").trim();
    const stripped = clean.replace(/[.:,;\-]+$/, "").trim();
    const words = stripped.split(/\s+/).filter(Boolean);

    if (stripped.length < 15 || words.length < 3) {
      return { needsReview: true, reviewReason: "Extracted text is too short or truncated; verify full wording from PDF." };
    }
    const danglingMatch = stripped.match(/\b(of|on|in|for|to|at|by|from|with|using|into|and|or|the|a|an|between|among|following|merge|steps|given|below|shown|sort|search|tree|graph)\s*$/i);
    if (danglingMatch) {
      return {
        needsReview: true,
        reviewReason: `Ends abruptly with '${danglingMatch[1]}'. Complete the missing expression, data, or diagram reference.`
      };
    }
    const asksFollowing = /\b(?:the\s+following|given\s+below|as\s+shown|solve\s+these|following\s+recurrence|following\s+data)\b/i.test(stripped);
    const hasPayload = /(?:=|\d+\s*,\s*\d+|\{\s*\d+|->|\([a-z]\))/i.test(stripped);
    if (asksFollowing && !hasPayload) {
      return {
        needsReview: true,
        reviewReason: pageHasDiagram
          ? "References data/figure on PDF page — verify missing expression or diagram."
          : "References 'the following' / 'given below' without extracted expression or values."
      };
    }
    if (/\b(?:diagram|figure|graph\s+given|tree\s+shown)\b/i.test(stripped) && pageHasDiagram) {
      return {
        needsReview: true,
        reviewReason: "References an image/diagram on the PDF page; confirm visual details before generating."
      };
    }
    return { needsReview: false, reviewReason: "" };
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
    const partRe = /^(?:PART|SECTION)\s+([A-C])\b/i;
    const rowRe = /^(?:Q\.?\s*)?(\d{1,2}(?:\s*\([a-z]\)|[a-z])?)(?:[.)]\s*|\s+)(.*)$/i;
    const taxRe = /^(?:Understand|Remember|Apply|Analyze|Evaluate|Create)\b/i;
    const rubRe = /^(?:Learner\s+to\s+recal+|The\s+learner\s+|Learners\s+|CO\s*\d+|Page\s+\d+|Q\.?\s*No\b)/i;

    const modulesMap = new Map();
    const questions = [];
    let currentMod = null;
    let currentPart = "Part A";
    let currentPage = 1;
    let pageHasDiagram = false;
    let currentQInt = 0;
    let qBuf = [];
    let qNumBuf = "";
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

    const isQB =
      docType === "question_bank" ||
      docType === "past_paper" ||
      /\b(?:PART\s+[A-C]|SECTION\s+[A-C]|Learner\s+to\s+recall|QUESTION\s+BANK|Q\.?\s*1\b)/i.test(text || "");

    const flushQ = () => {
      if (!qBuf.length) {
        qBuf = [];
        qNumBuf = "";
        collectingQ = false;
        inRubric = false;
        return;
      }
      if (!currentMod) currentMod = ensureModule("1", `${subjectName} Overview`);
      const fullRaw = qBuf.join(" ").replace(/\s+/g, " ").trim();
      const origNum = qNumBuf || String(questions.length + 1);
      const marksMatch =
        fullRaw.match(/[\(\[]\s*(\d{1,2})\s*(?:M|marks?)\s*[\)\]]/i) ||
        fullRaw.match(/\b(\d{1,2})\s*(?:marks?)\b/i);
      const marks = marksMatch
        ? `${marksMatch[1]}M`
        : currentPart === "Part A"
        ? "2M"
        : currentPart === "Part C"
        ? "10M"
        : "5M";

      const fullQ = fullRaw.replace(/\s+(?:Understand|Remember|Apply|Analyze|Evaluate|Create)(?:\s+CO\d+)?$/i, "").trim();
      qBuf = [];
      qNumBuf = "";
      collectingQ = false;
      inRubric = false;
      if (fullQ.length < 8) return;

      const { needsReview, reviewReason } = assessQuestionCompleteness(fullQ, pageHasDiagram);
      const tName = cleanQuestionPhraseClient(fullQ);
      if (currentMod.topics.length < 20 && !currentMod.topics.some((t) => t.name.toLowerCase() === tName.toLowerCase())) {
        currentMod.topics.push({
          name: tName,
          importance: currentPart === "Part B" || currentPart === "Part C" ? "High" : "Medium",
          subtopics: [],
          syllabusContext: `${fullQ} (${filename} p.${currentPage})`,
          sourceRef: `${filename} (p.${currentPage})`
        });
      }
      questions.push({
        originalNumber: /^Q/i.test(origNum) ? origNum : `Q${origNum}`,
        question: fullQ,
        part: currentPart,
        marks,
        moduleNumber: currentMod.moduleNumber,
        moduleName: currentMod.name,
        topicName: tName,
        sourceRef: filename,
        pageNumber: currentPage,
        hasDiagram: pageHasDiagram,
        needsReview,
        reviewReason
      });
    };

    for (const ln of lines) {
      if (ln === "[Page contains embedded diagram/image]") {
        pageHasDiagram = true;
        continue;
      }

      const pMatch = ln.match(pageRe);
      if (pMatch) {
        currentPage = Number(pMatch[1]) || currentPage;
        pageHasDiagram = false;
        continue;
      }

      const mm = ln.match(modRe);
      if (mm) {
        flushQ();
        currentQInt = 0;
        currentMod = ensureModule(mm[1], mm[2]);
        continue;
      }

      const pm = ln.match(partRe);
      if (pm) {
        flushQ();
        currentPart = `Part ${pm[1].toUpperCase()}`;
        currentQInt = 0;
        continue;
      }

      if (/^(?:Course\s+(?:Code|Title|Objectives|Outcomes)|Module\s+Name|TEXT\s+BOOKS|REFERENCE\s+BOOKS)/i.test(ln)) {
        flushQ();
        continue;
      }

      if (!currentMod) {
        if (isQB && (rowRe.test(ln) || partRe.test(ln))) {
          currentMod = ensureModule("1", `${subjectName} Module 1`);
        } else {
          continue;
        }
      }

      if (currentMod.excerptLines.length < 40) currentMod.excerptLines.push(ln);

      if (/\b(?:algorithm|pseudocode|procedure|complexity|O\([^)]+\))\b/i.test(ln) && currentMod.algorithms.length < 8) {
        currentMod.algorithms.push(ln.slice(0, 180));
      } else if (/[=+\-*/^∑√]|formula/i.test(ln) && ln.length < 160 && currentMod.formulas.length < 8) {
        currentMod.formulas.push(ln);
      } else if (/\b(?:diagram|flowchart|architecture|block diagram|figure)\b/i.test(ln) && currentMod.diagrams.length < 8) {
        currentMod.diagrams.push(ln.slice(0, 160));
      }

      if (isQB) {
        if (taxRe.test(ln) && ln.split(/\s+/).length <= 3) {
          // Ignore Bloom taxonomy metadata tokens without breaking continuation lines!
          continue;
        }
        if (rubRe.test(ln)) {
          inRubric = true;
          continue;
        }
        const rm = ln.match(rowRe);
        const rmNum = rm ? parseInt((rm[1].match(/\d+/) || ["0"])[0], 10) : 0;
        const bufJoined = qBuf.join(" ").trim();
        const expectsSub = /(?:following|:|\bof|\bon|\bin|\bfor)\s*$/i.test(bufJoined);
        const isMathOrSub = Boolean(rm && rm[2] && ("=".includes(rm[2]) || rm[2].includes("=") || (rmNum <= currentQInt && currentQInt >= 2 && expectsSub)));

        if (rm && rmNum >= 1 && rmNum <= 60 && !isMathOrSub && (!collectingQ || inRubric || rmNum === currentQInt + 1 || (rm[2].trim() && /^[A-Z]/.test(rm[2].trim()) && !expectsSub))) {
          flushQ();
          collectingQ = true;
          inRubric = false;
          currentQInt = rmNum;
          qNumBuf = rm[1].replace(/\s+/g, "");
          if (rm[2].trim()) qBuf.push(rm[2].trim());
          continue;
        }
        if (collectingQ && !inRubric) qBuf.push(ln);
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

  function enrichQuestionsWithDuplicatesAndSummary(modules, questions) {
    const seenByModuleAndKey = new Map();
    const enriched = questions.map((q, idx) => {
      const modKey = String(q.moduleNumber || "1");
      const origNum = q.originalNumber || `Q${idx + 1}`;
      const fp = questionFingerprint(q.question);
      const dKey = `${modKey}:${fp}`;
      let duplicateOf = q.duplicateOf || null;

      if (!duplicateOf && !q.needsReview && fp.split(/\s+/).length >= 2) {
        if (seenByModuleAndKey.has(dKey)) {
          const canonical = seenByModuleAndKey.get(dKey);
          canonical.frequency = (canonical.frequency || 1) + 1;
          duplicateOf = canonical.originalNumber;
        } else {
          const item = { ...q, originalNumber: origNum, frequency: q.frequency || 1, duplicateOf: null };
          seenByModuleAndKey.set(dKey, item);
          return item;
        }
      }
      return { ...q, originalNumber: origNum, frequency: q.frequency || 1, duplicateOf };
    });

    const marksDistribution = {};
    for (const q of enriched) {
      const mk = q.marks || "5M";
      marksDistribution[mk] = (marksDistribution[mk] || 0) + 1;
    }

    const similarPairs = enriched
      .filter((q) => Boolean(q.duplicateOf))
      .map((q) => ({
        originalNumber: q.originalNumber,
        question: q.question,
        duplicateOf: q.duplicateOf,
        moduleNumber: q.moduleNumber
      }));

    const questionsPerModule = modules.map((m) => ({
      moduleNumber: m.moduleNumber,
      moduleName: m.name,
      count: enriched.filter((q) => String(q.moduleNumber) === String(m.moduleNumber)).length
    }));

    return {
      questions: enriched,
      analysisSummary: {
        totalModules: modules.length,
        totalQuestions: enriched.length,
        questionsPerModule,
        marksDistribution,
        similarQuestionsCount: similarPairs.length,
        similarPairs,
        needsReviewCount: enriched.filter((q) => Boolean(q.needsReview)).length
      }
    };
  }

  function clientFallbackExtractMaterials(sources) {
    const priorityOrder = { syllabus: 1, question_bank: 2, past_paper: 3, material: 4, url: 5, auto: 4 };
    const sorted = [...(sources || [])].sort(
      (a, b) => (priorityOrder[a.docType] || 4) - (priorityOrder[b.docType] || 4)
    );

    const seenFileText = new Set();
    const duplicateFiles = [];
    const mergedModules = new Map();
    const rawQuestions = [];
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
        }
      }

      rawQuestions.push(...parsed.questions);
    }

    const modules = Array.from(mergedModules.values())
      .sort((a, b) => Number(a.moduleNumber) - Number(b.moduleNumber))
      .map((m) => ({
        ...m,
        topicCount: m.topics.length,
        questionCount: rawQuestions.filter((q) => String(q.moduleNumber) === String(m.moduleNumber)).length
      }));

    const { questions, analysisSummary } = enrichQuestionsWithDuplicatesAndSummary(modules, rawQuestions);

    return {
      subjectName: bestSubject || "Academic Subject",
      subjectCode: bestCode,
      modules,
      questions,
      duplicateFiles,
      analysisSummary,
      extractionSource: "browser-offline",
      notice: modules.length
        ? `Analyzed ${modules.length} module(s), ${questions.length} question(s), ${analysisSummary.similarQuestionsCount} similar question(s).`
        : "No explicit Module headings were found in these files. You can add modules manually below."
    };
  }

  /* ============================================================================
     ANSWER QUALITY VALIDATION (Section 11 — 10-Point Verification)
     ============================================================================ */
  function validateQaAnswer(question, item, moduleQuestions = []) {
    const issues = [];
    if (!item || !Array.isArray(item.answerBlocks) || item.answerBlocks.length === 0) {
      issues.push("Answer has no structured sections.");
      return { passed: false, issues };
    }

    const qText = String(question?.question || item.question || "");
    const flatText = item.answerBlocks
      .map((b) => [b.heading, b.text, ...(b.points || []), b.code, b.diagram, b.sampleIo].filter(Boolean).join(" "))
      .join(" ");

    if (item.duplicateOf) {
      const refNum = String(item.duplicateOf).toLowerCase();
      const targetExists = moduleQuestions.some(
        (mq) => String(mq.originalNumber || "").toLowerCase() === refNum && !mq.duplicateOf
      );
      if (!targetExists) {
        issues.push(`Duplicate reference "${item.duplicateOf}" could not be verified in this module.`);
      }
      if (!/refer to/i.test(flatText)) {
        issues.push("Duplicate answer is missing 'Refer to Q#' reference line.");
      }
      return { passed: issues.length === 0, issues };
    }

    const marksNum = parseInt(question?.marks || item.marks, 10) || 5;
    if (marksNum >= 5 && flatText.length < 180) {
      issues.push("5M/10M answer is shorter than university exam target length.");
    }

    const asksAlgo = /\b(?:algorithm|pseudocode)\b/i.test(qText);
    const asksCode = /\b(?:program|code|implement(?:ation)?|write\s+a\s+(?:c|c\+\+|java|python))\b/i.test(qText);

    if (asksAlgo && !item.answerBlocks.some((b) => /algorithm|step\s*1/i.test((b.heading || "") + " " + (b.points || []).join(" ")))) {
      issues.push("Question asks for an algorithm, but numbered algorithm steps were not detected.");
    }
    if (asksCode) {
      const hasCode = item.answerBlocks.some((b) => Boolean(b.code && b.code.trim().length > 10));
      if (!hasCode) {
        issues.push("Question asks for code/program, but code block is missing.");
      }
    }

    return { passed: issues.length === 0, issues };
  }

  /* ============================================================================
     MASTER PROMPT FOR QUESTION & ANSWERS (Sections 6, 7, 8, 9, 10, 11)
     ============================================================================ */
  function buildMasterQaPrompt({ subjectName, moduleName, questions, syllabusTopics, codingLanguage = "C" }) {
    return `You are SemesterVerse AI, a B.Tech university professor and examiner.
Generate accurate, exam-ready answers strictly for:
Subject: ${subjectName}
Module: ${moduleName}
Default Programming Language (if code is required and none is named in the question): ${codingLanguage}

MASTER RULES:
A. Language: Simple, clear academic B.Tech English easy to reproduce in semester exams.
B. Marks Length:
   - 2 Marks: Short, direct definition + crisp key points (no unnecessary fluff).
   - 5 Marks (Primary target): Detailed point-wise answer targeting ~3/4 of an A4 page (~1.5 handwritten exam pages) with clear headings & subheadings.
   - 10 Marks: Comprehensive headings, worked examples, ASCII diagrams, complexity/advantages, and conclusion.
C. Standard Answer Sections (select ONLY sections relevant to the question—never force all 10):
   Definition, Introduction, Main Explanation, Characteristics/Features, Advantages, Disadvantages, Applications/Uses, Examples, Diagrams, Conclusion.
   - For comparisons, use a "table" ({ headers, rows }).
   - For Characteristics, Advantages, Disadvantages, or Applications, provide at least 5 meaningful distinct points with 1-2 clear explanatory sentences each whenever supported.
D. Algorithms & Coding:
   - Algorithm requested -> numbered Input/Output + Step-by-step Algorithm (no unrequested code).
   - Program/Code requested -> Algorithm + clean beginner-friendly working Code ("code") + Sample Input/Output ("sampleIo") + Time/Space complexity.
   - Pure theory -> NO forced algorithms or code.
E. Duplicate Questions:
   - Preserve exact "originalNumber". If two questions ask substantially the same concept, keep full answer on the first one and give ONLY "Refer to <first originalNumber> – Same answer." on the repeated one (or add extra points if it asks something extra).

Extracted Questions:
${JSON.stringify(questions)}

Module Topics Context:
${JSON.stringify((syllabusTopics || []).slice(0, 20))}

Return ONLY valid JSON:
{
  "items": [
    {
      "originalNumber": "Q1",
      "question": "exact original wording",
      "part": "Part A | Part B | Part C",
      "marks": "2M | 5M | 10M",
      "duplicateOf": null,
      "answerBlocks": [
        { "heading": "1. Definition", "text": "..." },
        { "heading": "2. Characteristics", "points": ["Point Name: Explanation...", "Point 2: ..."] },
        { "heading": "Comparison Table", "table": { "headers": ["Aspect", "A", "B"], "rows": [["...", "...", "..."]] } },
        { "heading": "Algorithm", "points": ["Input: ...", "Step 1: ..."] },
        { "heading": "Program", "code": "...", "sampleIo": "Input: ...\nOutput: ..." },
        { "heading": "Diagram", "diagram": "[ASCII flow]" },
        { "heading": "Conclusion", "text": "..." }
      ]
    }
  ]
}`;
  }

  async function generateSingleQaQuestionWithByok({
    uid,
    subjectName,
    module,
    question,
    detailLevel,
    codingLanguage = "C",
    moduleQuestions = []
  }) {
    if (!question) {
      throw new Error("Missing question data.");
    }
    if (question.needsReview) {
      throw new Error(question.reviewReason || "Question is incomplete (Needs Review). Edit and verify wording first.");
    }

    const origNum = String(question.originalNumber || "Q1");

    // Duplicate reference resolution within same module (no redundant API spend)
    if (question.duplicateOf) {
      const canonical = moduleQuestions.find(
        (mq) => String(mq.originalNumber || "").toLowerCase() === String(question.duplicateOf).toLowerCase()
      );
      if (!canonical || !canonical.answerResult) {
        throw new Error(`Canonical question ${question.duplicateOf} must be generated first.`);
      }
      const refItem = {
        number: origNum,
        originalNumber: origNum,
        question: question.question,
        part: question.part || "Part A",
        marks: question.marks || "5M",
        duplicateOf: question.duplicateOf,
        sourceRef: question.pageNumber ? `${question.sourceRef || "QB"} (p.${question.pageNumber})` : (question.sourceRef || "QB"),
        answerBlocks: [{ heading: "Reference", text: `Refer to ${question.duplicateOf} – Same answer.` }]
      };
      refItem.validation = validateQaAnswer(question, refItem, moduleQuestions);
      return { item: refItem, generatedBy: "duplicate-ref" };
    }

    const KV = window.StudySpace.KeyVault;
    const byokKey = KV ? await KV.getDecryptedGeminiKey(uid) : "";
    const selectedModel = KV ? KV.getKeyMeta(uid).model : "gemini-3.8-flash";

    if (!byokKey) {
      throw new Error("Personal Google Gemini API key required. Go to Profile -> AI Settings to enter and test your key.");
    }

    const singlePrompt = buildMasterQaPrompt({
      subjectName,
      moduleName: `${module.name}${module.moduleNumber ? ` (Module ${module.moduleNumber})` : ""}`,
      questions: [
        {
          originalNumber: origNum,
          question: question.question,
          part: question.part || "Part B",
          marks: question.marks || "5M",
          hasDiagram: Boolean(question.hasDiagram),
          answerStyle: detailLevel || "Detailed explanation"
        }
      ],
      syllabusTopics: module.topics || [],
      codingLanguage
    });

    const raw = await invokeGeminiDirect({
      apiKey: byokKey,
      model: selectedModel,
      promptText: singlePrompt,
      expectJson: true,
      timeoutMs: 32000
    });

    const parsed = parseJsonFromLlm(raw);
    const firstItem = parsed && Array.isArray(parsed.items) && parsed.items.length ? parsed.items[0] : null;
    if (!firstItem || !Array.isArray(firstItem.answerBlocks) || firstItem.answerBlocks.length === 0) {
      throw new Error("Gemini returned an empty or malformed JSON answer. Please retry.");
    }

    firstItem.number = origNum;
    firstItem.originalNumber = origNum;
    firstItem.question = question.question;
    firstItem.part = question.part || firstItem.part || "Part B";
    firstItem.marks = question.marks || firstItem.marks || "5M";
    firstItem.duplicateOf = null;
    firstItem.sourceRef = question.pageNumber
      ? `${question.sourceRef || "QB"} (p.${question.pageNumber})`
      : (question.sourceRef || "QB");
    firstItem.validation = validateQaAnswer(question, firstItem, moduleQuestions);

    return { item: firstItem, generatedBy: `byok:${selectedModel}` };
  }

  /* ============================================================================
     EXTRACTION & NON-QA GENERATION ORCHESTRATION
     ============================================================================ */
  async function extractMaterialsViaBackend({ sources, uid }) {
    const KV = window.StudySpace.KeyVault;
    const byokKey = uid && KV ? await KV.getDecryptedGeminiKey(uid) : "";
    const model = uid && KV ? KV.getKeyMeta(uid).model : "gemini-3.8-flash";
    const hasImages = sources.some((s) => (s.pageImages || []).length > 0);

    // Run BYOK Gemini Vision OCR first when scanned/diagram pages exist and student provided a personal key
    if (byokKey && hasImages) {
      try {
        const imgs = sources.flatMap((s) => s.pageImages || []).slice(0, 8);
        const combinedTxt = sources.map((s) => `=== ${s.filename} ===\n${(s.text || "").slice(0, 12000)}`).join("\n\n");
        const prompt = `Extract complete Question Bank & syllabus structure from these pages. Preserve EVERY complete original question verbatim (including continuation lines, math symbols, recurrence relations, and numbers), originalNumber (e.g. Q1), part (Part A/B/C), marks (2M/5M/10M), moduleNumber, sourceRef, and pageNumber. Do NOT invent missing parts—set "needsReview": true if any question text is cut off or depends on an unreadable figure. Return ONLY valid JSON with subjectName, subjectCode, modules, questions.\n\n${combinedTxt.slice(0, 26000)}`;
        const raw = await invokeGeminiDirect({ apiKey: byokKey, model, promptText: prompt, imagesB64: imgs, expectJson: true, timeoutMs: 30000 });
        const parsed = parseJsonFromLlm(raw);
        if (parsed && Array.isArray(parsed.modules)) {
          parsed.questions = (parsed.questions || []).map((q) => {
            const comp = assessQuestionCompleteness(q.question, Boolean(q.hasDiagram));
            return {
              ...q,
              needsReview: Boolean(q.needsReview || comp.needsReview),
              reviewReason: q.reviewReason || comp.reviewReason
            };
          });
          const enriched = enrichQuestionsWithDuplicatesAndSummary(parsed.modules, parsed.questions || []);
          parsed.questions = enriched.questions;
          parsed.analysisSummary = enriched.analysisSummary;
          parsed.extractionSource = `byok-ocr:${model}`;
          return parsed;
        }
      } catch {
        // Fall through to backend/client parser with review flags
      }
    }

    try {
      const res = await fetch(`${apiBaseUrl()}/api/ai/extract-material`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sources })
      });
      if (res.ok) {
        const data = await res.json();
        if (!data.analysisSummary && Array.isArray(data.modules)) {
          const enriched = enrichQuestionsWithDuplicatesAndSummary(data.modules, data.questions || []);
          data.questions = enriched.questions;
          data.analysisSummary = enriched.analysisSummary;
        }
        return data;
      }
    } catch {
      // Offline fallback below
    }

    return clientFallbackExtractMaterials(sources);
  }

  async function generateAcademicContentViaBackend(payload) {
    if (payload?.activity === "qa") {
      throw new Error("Question & Answers generation requires per-question Google Gemini BYOK requests.");
    }
    try {
      const res = await fetch(`${apiBaseUrl()}/api/ai/generate-content`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload)
      });
      if (res.ok) return await res.json();
    } catch {
      // Offline fallback below for non-QA sections
    }
    return clientFallbackGenerateContent(payload);
  }

  function clientFallbackGenerateContent(payload) {
    const { activity, subjectName, module = {}, questions = [], depth, topicId } = payload;
    const moduleName = module.name || "Selected Module";
    const topics = Array.isArray(module.topics) ? module.topics : [];

    if (activity === "qa") {
      throw new Error("No fake Q&A templates allowed. Add your Google Gemini API key in Profile -> AI Settings.");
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
          definition: `Formal Definition: ${t.name} refers to the foundational principles and mechanisms described in ${moduleName}.`,
          detailedExplanation: `[${depthName} Depth] Connect Gemini AI key or backend server for full professor-grade derivation; locally grounded notes highlight core principles and exam structure of ${t.name}.`,
          stepByStepWorking: [
            `Identify inputs and core components involved in ${t.name}.`,
            "Analyze governing rules, formulas, or steps.",
            "Verify outputs and edge cases for university exams."
          ],
          examples: [`Standard textbook scenario applying ${t.name} in ${subjectName}.`],
          diagram: `[Concept Flow] Input --> [ ${t.name} ] --> Output`,
          prosAndCons: { advantages: [`Enables structured analysis of ${t.name}.`], disadvantages: ["Requires careful edge assumptions."] },
          applications: [`Practical system usage in ${subjectName}.`],
          examPoints: ["Write formal definition and draw a clean labeled diagram."],
          summary: `Key takeaway: Master definition, working steps, and labeled diagram of ${t.name}.`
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
        formulas: (module.formulas && module.formulas.length) ? module.formulas : ["Review module equations from your notes."],
        algorithms: (module.algorithms && module.algorithms.length) ? module.algorithms : ["Review module procedures."],
        diagrams: (module.diagrams && module.diagrams.length) ? module.diagrams : topics.slice(0, 3).map((t) => `[Flow] Input -> ${t.name} -> Result`),
        importantDifferences: [{ aspect: "Focus Area", itemA: topics[0]?.name || "Concept A", itemB: topics[1]?.name || "Concept B" }],
        frequentlyTested: questions.slice(0, 6).map((q) => `${q.question} (${q.marks || "5M"})`),
        shortRevisionPoints: topics.slice(0, 10).map((t) => `Review definition, key working, and 2M/5M framing for ${t.name}.`),
        finalSummary: `${moduleName} covers ${topics.length} detected topics (${revDepth}).`
      };
    }

    // important: Part A & B only, no Part C
    const seenFp = new Set();
    const importantItems = [];
    for (const q of questions) {
      if (String(q.part || "").toUpperCase().includes("PART C")) continue;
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
        answer: `[${marks} Answer Outline] Define ${q.topicName || "the core concept"}, present clear structured points, and include a labeled diagram.`,
        sourceRef: q.sourceRef || "Question Bank",
        pageNumber: q.pageNumber || null
      });
    }
    return {
      activity: "important",
      subjectName,
      moduleName,
      generatedBy: "browser-offline",
      missingNotice: importantItems.length ? "" : `No Part A or Part B questions detected for ${moduleName}.`,
      items: importantItems
    };
  }

  async function extractSyllabusViaBackend({ text, filename, docType, pageImages }) {
    return extractMaterialsViaBackend({ sources: [{ text, filename, docType, pageImages }] });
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

  function buildChatGptLearningPrompt({ profile, subjectName, moduleName, topic, questions = [] }) {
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
        ? `\nUploaded Question Bank Questions for this topic:\n${questions.slice(0, 6).map((q, idx) => `${idx + 1}. ${q.question} (${q.marks || "5M"})`).join("\n")}\n`
        : "";
    return `Act as a friendly and experienced college professor. I am ${eduLabel} learning this topic for my semester examinations.\n\nSubject: ${subjectName}\nModule: ${moduleName}\nTopic: ${topic.name}\n${syllabusLines.length ? syllabusLines.join("\n") + "\n" : ""}${questionSection}\nTeach me this topic in a very simple and understandable way.`;
  }

  function buildChatGptUrl(promptText) {
    return `https://chatgpt.com/?q=${encodeURIComponent(promptText)}`;
  }

  return {
    checkBackendHealth,
    fetchUrlViaBackend,
    testGeminiConnection,
    assessQuestionCompleteness,
    extractMaterialsViaBackend,
    generateSingleQaQuestionWithByok,
    validateQaAnswer,
    generateAcademicContentViaBackend,
    extractSyllabusViaBackend,
    generateRevisionNotesViaBackend,
    buildChatGptLearningPrompt,
    buildChatGptUrl
  };
})();
