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
     BYOK GOOGLE GEMINI CLIENT
     - Configurable model (default: gemini-3.5-flash-lite) & timeout (default: 120s)
     - Model availability verification via GET /v1beta/models/{model}
     - SSE streaming via :streamGenerateContent?alt=sse with progressive callbacks
     - Exponential backoff retries (max 3 attempts) ONLY for transient failures
     - Explicit 7-category error reporting; key passed strictly in x-goog-api-key header
     ============================================================================ */
  const DEFAULT_GEMINI_MODEL = "gemini-3.5-flash-lite";
  const DEFAULT_TIMEOUT_MS = 120000;
  const MAX_RETRY_ATTEMPTS = 3;
  const verifiedModelCache = new Map();

  function getConfiguredGeminiSettings(uid) {
    const KV = window.StudySpace.KeyVault;
    const meta = uid && KV ? KV.getKeyMeta(uid) : {};
    const runtime = window.SEMESTERVERSE_GEMINI_CONFIG || {};
    const model = String(
      runtime.model || meta.customModel || meta.model || DEFAULT_GEMINI_MODEL
    ).trim() || DEFAULT_GEMINI_MODEL;

    let timeoutMs = DEFAULT_TIMEOUT_MS;
    if (Number(runtime.timeoutMs) >= 15000) {
      timeoutMs = Math.min(600000, Number(runtime.timeoutMs));
    } else if (Number(runtime.timeoutSeconds) >= 15) {
      timeoutMs = Math.min(600000, Number(runtime.timeoutSeconds) * 1000);
    } else if (Number(meta.timeoutSeconds) >= 15) {
      timeoutMs = Math.min(600000, Number(meta.timeoutSeconds) * 1000);
    }

    return { model, timeoutMs };
  }

  function createCategorizedError({ category, message, status = 0, retryable = false, isFatalAuth = false, isUserCancelled = false, retryAfterMs = 0 }) {
    const err = new Error(message);
    err.category = category;
    err.status = status;
    err.retryable = retryable;
    err.isFatalAuth = isFatalAuth;
    err.isRateLimit = category === "Rate limit" || category === "Quota exceeded";
    err.isTimeout = category === "Request timeout";
    err.isUserCancelled = isUserCancelled;
    if (retryAfterMs) err.retryAfterMs = retryAfterMs;
    return err;
  }

  function buildGeminiFriendlyError(status, rawMsg, cleanKey) {
    const cleanMsg = safeRedact(rawMsg || `Gemini HTTP ${status}`, cleanKey);
    const low = cleanMsg.toLowerCase();
    const isAqKey = cleanKey.startsWith("AQ.");

    if (low.includes("reported as leaked") || low.includes("leaked")) {
      return createCategorizedError({
        category: "Invalid API key",
        status,
        retryable: false,
        isFatalAuth: true,
        message: "Invalid API key: Google blocked this key because it was exposed publicly. Generate a fresh private key in Google AI Studio."
      });
    }

    if (
      status === 401 ||
      low.includes("api key not valid") ||
      low.includes("api_key_invalid") ||
      low.includes("unauthenticated") ||
      low.includes("access_token_type_unsupported") ||
      (status === 403 && !low.includes("quota") && !low.includes("billing"))
    ) {
      return createCategorizedError({
        category: "Invalid API key",
        status,
        retryable: false,
        isFatalAuth: true,
        message: isAqKey
          ? `Invalid API key (${cleanMsg}). Brand-new AI Studio authorization keys (AQ...) can take ~60s to activate; leaked keys are permanently blocked.`
          : `Invalid API key (${cleanMsg}). Verify your key in Profile -> AI Settings.`
      });
    }

    if (
      status === 404 ||
      low.includes("not found for api version") ||
      low.includes("is not supported for generatecontent") ||
      low.includes("unknown model")
    ) {
      return createCategorizedError({
        category: "Unsupported model",
        status,
        retryable: false,
        isFatalAuth: true,
        message: `Unsupported model (${cleanMsg}). Choose gemini-3.5-flash-lite or another supported model in AI Settings.`
      });
    }

    if (
      low.includes("limit: 0") ||
      low.includes("exceeded your current quota") ||
      low.includes("billing") ||
      (status === 403 && low.includes("quota")) ||
      low.includes("per day") ||
      low.includes("daily limit")
    ) {
      return createCategorizedError({
        category: "Quota exceeded",
        status,
        retryable: false,
        isFatalAuth: true,
        message: `Quota exceeded (${cleanMsg}). Check your Google AI Studio quota or billing plan.`
      });
    }

    if (status === 429 || low.includes("rate limit") || low.includes("too many requests") || low.includes("resource_exhausted")) {
      return createCategorizedError({
        category: "Rate limit",
        status,
        retryable: true,
        isFatalAuth: false,
        message: `Rate limit reached (${cleanMsg}). Retrying with backoff...`
      });
    }

    if (status === 408) {
      return createCategorizedError({
        category: "Request timeout",
        status,
        retryable: true,
        message: `Request timeout (HTTP 408: ${cleanMsg}).`
      });
    }

    if (status >= 500) {
      return createCategorizedError({
        category: "Server error",
        status,
        retryable: true,
        message: `Server error (HTTP ${status}: ${cleanMsg}). Temporary Gemini backend issue.`
      });
    }

    return createCategorizedError({
      category: "Invalid request",
      status,
      retryable: false,
      message: cleanMsg
    });
  }

  function normalizeCaughtError(err, cleanKey, timeoutMs, userSignal) {
    if (err && err.category) return err;
    if (userSignal && userSignal.aborted) {
      return createCategorizedError({
        category: "Cancelled",
        retryable: false,
        isUserCancelled: true,
        message: "Generation cancelled by student."
      });
    }
    if (err && err.name === "AbortError") {
      return createCategorizedError({
        category: "Request timeout",
        retryable: true,
        message: `Request timeout: Gemini did not finish within ${Math.round(timeoutMs / 1000)}s.`
      });
    }
    const msg = safeRedact(err?.message || "Network connection failed", cleanKey);
    if (
      err?.name === "TypeError" ||
      /failed to fetch|networkerror|network request failed|load failed|err_network|internet_disconnected|socket|econn/i.test(msg)
    ) {
      return createCategorizedError({
        category: "Network failure",
        retryable: true,
        message: `Network failure (${msg}). Check your internet connection or firewall.`
      });
    }
    return createCategorizedError({
      category: "Network failure",
      retryable: true,
      message: msg
    });
  }

  async function fetchWithControl(url, options, timeoutMs = DEFAULT_TIMEOUT_MS, externalSignal = null) {
    const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
    let timedOut = false;
    let externalHandler = null;

    if (controller && externalSignal) {
      if (externalSignal.aborted) {
        controller.abort();
      } else {
        externalHandler = () => controller.abort();
        externalSignal.addEventListener("abort", externalHandler, { once: true });
      }
    }

    const timer = controller
      ? setTimeout(() => {
          timedOut = true;
          controller.abort();
        }, timeoutMs)
      : null;

    try {
      return await fetch(url, controller ? { ...options, signal: controller.signal } : options);
    } catch (err) {
      if (externalSignal?.aborted) {
        throw createCategorizedError({
          category: "Cancelled",
          retryable: false,
          isUserCancelled: true,
          message: "Generation cancelled by student."
        });
      }
      if (timedOut || err?.name === "AbortError") {
        throw createCategorizedError({
          category: "Request timeout",
          retryable: true,
          message: `Request timeout: exceeded ${Math.round(timeoutMs / 1000)}s limit.`
        });
      }
      throw err;
    } finally {
      if (timer) clearTimeout(timer);
      if (controller && externalSignal && externalHandler) {
        externalSignal.removeEventListener("abort", externalHandler);
      }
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

  async function sleepWithAbort(ms, signal) {
    if (signal?.aborted) {
      throw createCategorizedError({
        category: "Cancelled",
        retryable: false,
        isUserCancelled: true,
        message: "Generation cancelled by student."
      });
    }
    await new Promise((resolve, reject) => {
      const id = setTimeout(() => {
        if (signal && onAbort) signal.removeEventListener("abort", onAbort);
        resolve();
      }, ms);
      const onAbort = signal
        ? () => {
            clearTimeout(id);
            reject(
              createCategorizedError({
                category: "Cancelled",
                retryable: false,
                isUserCancelled: true,
                message: "Generation cancelled by student."
              })
            );
          }
        : null;
      if (signal && onAbort) signal.addEventListener("abort", onAbort, { once: true });
    });
  }

  async function verifyGeminiModel({ apiKey, model = DEFAULT_GEMINI_MODEL, timeoutMs = DEFAULT_TIMEOUT_MS, abortSignal = null }) {
    const cleanKey = String(apiKey || "").trim();
    const cleanModel = String(model || DEFAULT_GEMINI_MODEL).trim();
    if (!cleanKey) {
      throw createCategorizedError({
        category: "Invalid API key",
        retryable: false,
        isFatalAuth: true,
        message: "Invalid API key: Google Gemini API key is required."
      });
    }

    const cacheKey = `${cleanKey.slice(0, 8)}:${cleanKey.slice(-4)}:${cleanModel}`;
    if (verifiedModelCache.has(cacheKey)) {
      return verifiedModelCache.get(cacheKey);
    }

    let res;
    try {
      res = await fetchWithControl(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(cleanModel)}`,
        {
          method: "GET",
          headers: { "x-goog-api-key": cleanKey }
        },
        Math.min(timeoutMs, 30000),
        abortSignal
      );
    } catch (err) {
      throw normalizeCaughtError(err, cleanKey, timeoutMs, abortSignal);
    }

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw buildGeminiFriendlyError(res.status, data?.error?.message || `HTTP ${res.status}`, cleanKey);
    }

    const methods = data.supportedGenerationMethods || [];
    if (Array.isArray(methods) && methods.length > 0 && !methods.includes("generateContent") && !methods.includes("streamGenerateContent")) {
      throw createCategorizedError({
        category: "Unsupported model",
        status: 400,
        retryable: false,
        isFatalAuth: true,
        message: `Unsupported model: "${cleanModel}" does not support text generation (${methods.join(", ")}). Switch to gemini-3.5-flash-lite.`
      });
    }

    const result = {
      ok: true,
      name: data.name || `models/${cleanModel}`,
      displayName: data.displayName || cleanModel,
      supportedGenerationMethods: methods
    };
    verifiedModelCache.set(cacheKey, result);
    return result;
  }

  async function parseSseGeminiStream(res, onStreamChunk, startedAt, externalSignal) {
    if (!res.body || typeof res.body.getReader !== "function") {
      return null;
    }
    const reader = res.body.getReader();
    const decoder = new TextDecoder("utf-8");
    let buffer = "";
    let fullText = "";
    let chunkCount = 0;

    const extractPartsText = (obj) => {
      const parts = obj?.candidates?.[0]?.content?.parts || [];
      return parts
        .filter((p) => !p.thought && typeof p.text === "string")
        .map((p) => p.text)
        .join("");
    };

    try {
      while (true) {
        if (externalSignal?.aborted) {
          try { await reader.cancel(); } catch { /* ignore */ }
          throw createCategorizedError({
            category: "Cancelled",
            retryable: false,
            isUserCancelled: true,
            message: "Generation cancelled by student."
          });
        }
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        const events = buffer.split(/\r?\n\r?\n/);
        buffer = events.pop() || "";

        for (const ev of events) {
          const lines = ev.split(/\r?\n/);
          const dataLines = [];
          for (const ln of lines) {
            if (ln.startsWith("data:")) dataLines.push(ln.slice(5).trim());
          }
          if (!dataLines.length) continue;
          const rawJson = dataLines.join("\n");
          if (rawJson === "[DONE]") continue;
          try {
            const parsed = JSON.parse(rawJson);
            const delta = extractPartsText(parsed);
            if (delta) {
              fullText += delta;
              chunkCount += 1;
              if (typeof onStreamChunk === "function") {
                onStreamChunk({
                  delta,
                  accumulatedText: fullText,
                  chunkCount,
                  elapsedMs: Date.now() - startedAt
                });
              }
            }
          } catch {
            // ignore incomplete JSON chunk lines
          }
        }
      }
      if (buffer.trim()) {
        for (const ln of buffer.split(/\r?\n/)) {
          if (ln.startsWith("data:")) {
            const rawJson = ln.slice(5).trim();
            if (rawJson && rawJson !== "[DONE]") {
              try {
                const parsed = JSON.parse(rawJson);
                const delta = extractPartsText(parsed);
                if (delta) {
                  fullText += delta;
                  chunkCount += 1;
                  if (typeof onStreamChunk === "function") {
                    onStreamChunk({ delta, accumulatedText: fullText, chunkCount, elapsedMs: Date.now() - startedAt });
                  }
                }
              } catch {
                // ignore trailing fragment
              }
            }
          }
        }
      }
    } finally {
      try { reader.releaseLock(); } catch { /* ignore */ }
    }

    return fullText.trim();
  }

  async function invokeGeminiDirect({
    apiKey,
    model = DEFAULT_GEMINI_MODEL,
    promptText,
    imagesB64 = [],
    expectJson = false,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    stream = true,
    onStreamChunk = null,
    onRetry = null,
    abortSignal = null,
    skipModelCheck = false
  }) {
    const cleanKey = String(apiKey || "").trim();
    if (!cleanKey) {
      throw createCategorizedError({
        category: "Invalid API key",
        retryable: false,
        isFatalAuth: true,
        message: "Invalid API key: Gemini API key is required."
      });
    }

    const cleanModel = String(model || DEFAULT_GEMINI_MODEL).trim();
    const effectiveTimeoutMs = Math.max(15000, Math.min(600000, Number(timeoutMs) || DEFAULT_TIMEOUT_MS));

    if (!skipModelCheck) {
      await verifyGeminiModel({ apiKey: cleanKey, model: cleanModel, timeoutMs: effectiveTimeoutMs, abortSignal });
    }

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

    const buildRequestBody = (includeThinkingConfig = true, includeJsonMime = expectJson) => {
      const generationConfig = { maxOutputTokens: 8192 };
      if (includeJsonMime) generationConfig.responseMimeType = "application/json";
      if (includeThinkingConfig) {
        const tc = buildThinkingConfigForModel(cleanModel);
        if (tc) generationConfig.thinkingConfig = tc;
      }
      return {
        contents: [{ parts: buildParts() }],
        generationConfig
      };
    };

    const executeSingleAttempt = async (useStream, includeThinkingConfig = true) => {
      const startedAt = Date.now();
      const action = useStream ? "streamGenerateContent?alt=sse" : "generateContent";
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(cleanModel)}:${action}`;
      const bodyObj = buildRequestBody(includeThinkingConfig, expectJson);

      let res;
      try {
        res = await fetchWithControl(
          url,
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "x-goog-api-key": cleanKey
            },
            body: JSON.stringify(bodyObj)
          },
          effectiveTimeoutMs,
          abortSignal
        );
      } catch (err) {
        throw normalizeCaughtError(err, cleanKey, effectiveTimeoutMs, abortSignal);
      }

      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        const rawMsg = errData?.error?.message || `Gemini HTTP ${res.status}`;
        if (res.status === 400 && includeThinkingConfig && /thinking|generationConfig|unknown name/i.test(rawMsg)) {
          return executeSingleAttempt(useStream, false);
        }
        const err = buildGeminiFriendlyError(res.status, rawMsg, cleanKey);
        const retryAfterRaw = res.headers?.get?.("retry-after");
        if (retryAfterRaw) {
          const sec = parseInt(retryAfterRaw, 10);
          if (!Number.isNaN(sec) && sec > 0) err.retryAfterMs = Math.min(15000, Math.max(1500, sec * 1000));
        }
        throw err;
      }

      if (useStream) {
        const streamedText = await parseSseGeminiStream(res, onStreamChunk, startedAt, abortSignal);
        if (streamedText) return streamedText;
        // If stream body was empty or ReadableStream unavailable, fall back cleanly to unary generateContent
        return executeSingleAttempt(false, includeThinkingConfig);
      }

      const data = await res.json().catch(() => ({}));
      const txt = (data.candidates?.[0]?.content?.parts || [])
        .filter((p) => !p.thought && typeof p.text === "string")
        .map((p) => p.text)
        .join("\n")
        .trim();
      if (!txt) {
        const reason = data.candidates?.[0]?.finishReason || data.promptFeedback?.blockReason || "empty response";
        throw createCategorizedError({
          category: "Server error",
          status: 500,
          retryable: true,
          message: `Server error: Gemini returned no text (${reason}).`
        });
      }
      if (typeof onStreamChunk === "function") {
        onStreamChunk({ delta: txt, accumulatedText: txt, chunkCount: 1, elapsedMs: Date.now() - startedAt });
      }
      return txt;
    };

    let lastErr = null;
    for (let attempt = 1; attempt <= MAX_RETRY_ATTEMPTS; attempt++) {
      try {
        return await executeSingleAttempt(Boolean(stream), true);
      } catch (rawErr) {
        const err = normalizeCaughtError(rawErr, cleanKey, effectiveTimeoutMs, abortSignal);
        lastErr = err;

        if (err.isUserCancelled || !err.retryable || attempt >= MAX_RETRY_ATTEMPTS) {
          throw err;
        }

        const expDelay = Math.min(12000, 1500 * Math.pow(2, attempt - 1));
        const jitter = Math.floor(Math.random() * 400);
        const waitMs = err.retryAfterMs ? Math.max(err.retryAfterMs, expDelay) : (expDelay + jitter);

        if (typeof onRetry === "function") {
          onRetry({
            attempt,
            maxAttempts: MAX_RETRY_ATTEMPTS,
            nextAttempt: attempt + 1,
            waitMs,
            category: err.category,
            message: err.message
          });
        }
        await sleepWithAbort(waitMs, abortSignal);
      }
    }

    throw lastErr || createCategorizedError({ category: "Network failure", retryable: true, message: "Request failed after retries." });
  }

  async function testGeminiConnection(uid, rawKeyOptional, modelId, timeoutSecondsOptional) {
    const KV = window.StudySpace.KeyVault;
    const cfg = getConfiguredGeminiSettings(uid);
    const key = String(rawKeyOptional || (KV ? await KV.getDecryptedGeminiKey(uid) : "")).trim();
    const targetModel = String(modelId || cfg.model || DEFAULT_GEMINI_MODEL).trim();
    const timeoutMs = timeoutSecondsOptional
      ? Math.max(15000, Math.min(600000, Number(timeoutSecondsOptional) * 1000))
      : cfg.timeoutMs;

    if (!key) {
      return { ok: false, category: "Invalid API key", isFatalAuth: true, message: "No Gemini API key provided." };
    }
    const startedAt = Date.now();
    try {
      await verifyGeminiModel({ apiKey: key, model: targetModel, timeoutMs });
      const reply = await invokeGeminiDirect({
        apiKey: key,
        model: targetModel,
        promptText: "Reply with the single word OK.",
        expectJson: false,
        timeoutMs,
        stream: true,
        skipModelCheck: true
      });
      const elapsedSec = ((Date.now() - startedAt) / 1000).toFixed(1);
      if (KV) {
        KV.updateKeyMetadata(uid, { status: "connected", model: targetModel, lastTestedAt: new Date().toISOString() });
      }
      return {
        ok: Boolean(reply),
        model: targetModel,
        elapsedMs: Date.now() - startedAt,
        message: `Connected to ${targetModel} (${elapsedSec}s, streaming ready)`
      };
    } catch (err) {
      if (KV) {
        KV.updateKeyMetadata(uid, { status: "error" });
      }
      return {
        ok: false,
        model: targetModel,
        category: err.category || "Network failure",
        isFatalAuth: Boolean(err.isFatalAuth),
        isRateLimit: Boolean(err.isRateLimit),
        isTimeout: Boolean(err.isTimeout),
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
    const openParen = (stripped.match(/\(/g) || []).length;
    const closeParen = (stripped.match(/\)/g) || []).length;
    const openBrk = (stripped.match(/\[/g) || []).length;
    const closeBrk = (stripped.match(/\]/g) || []).length;
    if (openParen > closeParen || openBrk > closeBrk) {
      return { needsReview: true, reviewReason: "Extracted text has unclosed brackets; verify continuation lines or page breaks." };
    }

    const danglingMatch = stripped.match(
      /\b(of|on|in|for|to|at|by|from|with|using|into|and|or|the|a|an|between|among|following|merge|steps|given|below|shown|sort|search|tree|graph|various|several|different|respective|asymptotic|priori|posteriori|advantages|disadvantages|characteristics|properties|features|applications|limitations|types|kinds|methods|techniques)\s*$/i
    );
    if (danglingMatch && !clean.trim().endsWith("?")) {
      return {
        needsReview: true,
        reviewReason: `Ends abruptly with '${danglingMatch[1]}'. Verify continuation across PDF lines/pages.`
      };
    }
    if (/\b(?:distinguish|differentiate|compare)\s+between\b/i.test(stripped) && !/\b(?:and|vs\.?|versus)\b|&/i.test(stripped)) {
      return {
        needsReview: true,
        reviewReason: "Comparison question is missing the second concept ('... and ...'). Verify full wording from PDF."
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
    const rubRe = /^(?:Learner\s+to\s+recal+|The\s+learner\s+|Learners\s+)/i;
    const skipHeaderRe = /^(?:CO\s*\d+|Page\s+\d+(?:\s+of\s+\d+)?|Q\.?\s*No\.?\b|S\.?\s*No\.?\b|Question(?:s)?\s+(?:Taxonomy|BTL|CO|Marks)|Course\s+Coordinator|HOD\b)/i;

    const modulesMap = new Map();
    const questions = [];
    let currentMod = null;
    let currentPart = "Part A";
    let currentPage = 1;
    let qStartPage = 1;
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
      const capturedPage = qStartPage || currentPage;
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
          syllabusContext: `${fullQ} (${filename} p.${capturedPage})`,
          sourceRef: `${filename} (p.${capturedPage})`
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
        pageNumber: capturedPage,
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
        if (skipHeaderRe.test(ln)) {
          // Skip running page footers and repeated table headers without splitting multi-page questions!
          continue;
        }
        if (rubRe.test(ln)) {
          flushQ();
          inRubric = true;
          continue;
        }
        const rm = ln.match(rowRe);
        const rmNum = rm ? parseInt((rm[1].match(/\d+/) || ["0"])[0], 10) : 0;
        const bufJoined = qBuf.join(" ").trim();
        const expectsSub = /(?:following|:|\bof|\bon|\bin|\bfor)\s*$/i.test(bufJoined);
        const isMathOrSub = Boolean(rm && rm[2] && (rm[2].includes("=") || (rmNum <= currentQInt && currentQInt >= 2 && expectsSub)));

        if (rm && rmNum >= 1 && rmNum <= 60 && !isMathOrSub && (!collectingQ || inRubric || rmNum === currentQInt + 1 || (rm[2].trim() && /^[A-Z]/.test(rm[2].trim()) && !expectsSub))) {
          flushQ();
          collectingQ = true;
          inRubric = false;
          qStartPage = currentPage;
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
     QUESTION-TYPE DETECTION, MARKDOWN PARSER & STRICT ACADEMIC VALIDATION
     ============================================================================ */
  const PROHIBITED_FILLER_PATTERNS = [
    /the\s+primary\s+principle\s+explains/i,
    /the\s+working\s+process\s+operates\s+through/i,
    /connect\s+(?:your|an)\s+(?:google\s+)?(?:gemini\s+)?api\s+key/i,
    /explains\s+the\s+(?:fundamental|core)\s+mechanism\s+behind/i,
    /operates\s+through\s+(?:clear|generic)\s+step-by-step\s+academic\s+rules/i,
    /\[\s*input\s*\]\s*->\s*\[\s*(?:process|working)\s*\]\s*->\s*\[\s*output\s*\]/i
  ];

  function detectQuestionType(qText) {
    const q = String(qText || "").trim();
    const needsDiagram = /\b(?:diagram|flowchart|draw|sketch|architecture|tree|graph|block\s+diagram|illustrate)\b/i.test(q);
    if (/\b(?:write\s+(?:a|an)\s+(?:[a-z+]+\s+)?program|implement(?:ation)?\s+(?:in|using)|code\s+(?:for|to))\b/i.test(q)) {
      return { type: "Program", needsDiagram };
    }
    if (/\b(?:write\s+(?:an?\s+)?algorithm|algorithm\s+(?:for|to)|pseudocode)\b/i.test(q)) {
      return { type: "Algorithm", needsDiagram };
    }
    if (/\b(?:solve|calculate|compute|evaluate|find\s+the\s+(?:value|time|complexity|recurrence|optimal)|trace|dry\s+run|sort\s+the\s+(?:following|numbers|array))\b/i.test(q) || /T\(\s*n\s*\)\s*=/.test(q)) {
      return { type: "Numerical", needsDiagram };
    }
    if (/\b(?:differentiate|distinguish|compare|contrast|differences?\s+between|comparison)\b/i.test(q)) {
      return { type: "Differentiate", needsDiagram };
    }
    if (/\b(?:advantages|disadvantages|merits|demerits|pros\s+and\s+cons|limitations|benefits)\b/i.test(q)) {
      return { type: "Advantages", needsDiagram };
    }
    if (/^(?:what\s+is|define|state\s+the\s+definition)\b/i.test(q)) {
      return { type: "Definition", needsDiagram };
    }
    return { type: "Explain", needsDiagram };
  }

  function parseMarkdownQaAnswer(rawText, questionObj) {
    const raw = String(rawText || "").trim();
    if (!raw) return null;

    // Backward-compatible unwrap only if Gemini returned clean JSON despite Markdown prompt
    if (raw.startsWith("{") || /^```json\b/i.test(raw)) {
      const maybeJson = parseJsonFromLlm(raw);
      if (maybeJson && Array.isArray(maybeJson.items) && maybeJson.items[0]?.answerBlocks?.length) {
        return {
          ...maybeJson.items[0],
          answerMarkdown: raw
        };
      }
    }

    const lines = raw.split(/\r?\n/);
    const blocks = [];
    let currentBlock = null;

    const pushBlock = () => {
      if (!currentBlock) return;
      if (currentBlock.text) currentBlock.text = currentBlock.text.trim();
      if (
        currentBlock.text ||
        (currentBlock.points && currentBlock.points.length) ||
        currentBlock.code ||
        currentBlock.diagram ||
        currentBlock.table
      ) {
        blocks.push(currentBlock);
      }
      currentBlock = null;
    };

    const ensureBlock = (heading = "Explanation") => {
      if (!currentBlock) {
        currentBlock = { heading, text: "", points: [] };
      }
      return currentBlock;
    };

    let i = 0;
    while (i < lines.length) {
      const line = lines[i];
      const trimmed = line.trim();

      // Fenced code or diagram blocks
      const fenceStart = trimmed.match(/^```([a-zA-Z0-9_+#-]*)\s*$/);
      if (fenceStart) {
        const lang = (fenceStart[1] || "").toLowerCase();
        const codeLines = [];
        i += 1;
        while (i < lines.length && !/^```\s*$/.test(lines[i].trim())) {
          codeLines.push(lines[i]);
          i += 1;
        }
        i += 1;
        const blockContent = codeLines.join("\n").trim();
        if (blockContent) {
          if (lang === "diagram" || lang === "ascii" || (/^\s*[+|\-\[\]()]/.test(blockContent) && !/[;{}]/.test(blockContent))) {
            pushBlock();
            blocks.push({ heading: "Diagram", diagram: blockContent });
          } else {
            const target = ensureBlock("Program");
            if (target.code) {
              pushBlock();
              blocks.push({ heading: "Program", code: blockContent });
            } else {
              target.code = blockContent;
            }
          }
        }
        continue;
      }

      // Markdown heading (skip repeating top-level Q# header line if present)
      const headMatch = trimmed.match(/^#{1,4}\s+(.+)$/);
      if (headMatch) {
        const hText = headMatch[1].replace(/\*\*/g, "").trim();
        if (/^(?:Q\.?\s*\d+[:.\s]|Question\s*\d+[:.\s])/i.test(hText) && blocks.length === 0 && !currentBlock) {
          i += 1;
          continue;
        }
        pushBlock();
        currentBlock = { heading: hText.replace(/:$/, ""), text: "", points: [] };
        i += 1;
        continue;
      }

      // Markdown table: header | sep | rows
      if (trimmed.includes("|") && i + 1 < lines.length && /^\s*\|?\s*[:\-]+\s*\|/.test(lines[i + 1].trim())) {
        const splitRow = (r) =>
          r
            .trim()
            .replace(/^\|/, "")
            .replace(/\|$/, "")
            .split("|")
            .map((c) => c.replace(/\*\*/g, "").trim());
        const headers = splitRow(trimmed);
        i += 2;
        const rows = [];
        while (i < lines.length && lines[i].includes("|") && lines[i].trim() !== "") {
          const rCells = splitRow(lines[i]);
          if (rCells.some(Boolean)) rows.push(rCells);
          i += 1;
        }
        if (headers.length >= 2 && rows.length >= 1) {
          const heading = currentBlock?.heading || "Comparison Table";
          pushBlock();
          blocks.push({ heading, table: { headers, rows } });
          continue;
        }
      }

      // Sample Input / Output detection when right after a code block
      if (/^(?:\*\*)?sample\s+(?:input|output|i\/o)/i.test(trimmed)) {
        const ioLines = [trimmed.replace(/\*\*/g, "")];
        i += 1;
        while (i < lines.length && lines[i].trim() !== "" && !/^#{1,4}\s+/.test(lines[i].trim())) {
          ioLines.push(lines[i].trim().replace(/\*\*/g, ""));
          i += 1;
        }
        const prevCodeBlock = blocks[blocks.length - 1]?.code ? blocks[blocks.length - 1] : (currentBlock?.code ? currentBlock : null);
        if (prevCodeBlock) {
          prevCodeBlock.sampleIo = [prevCodeBlock.sampleIo, ioLines.join("\n")].filter(Boolean).join("\n");
        } else {
          const b = ensureBlock("Sample Input / Output");
          b.points.push(ioLines.join(" | "));
        }
        continue;
      }

      // Standalone bold subheading line like "**Definition:** ..."
      const boldLead = trimmed.match(/^\*\*([^*]{2,60}?)(?::)?\*\*\s*:?\s*(.*)$/);
      if (boldLead && !/^\d+[.)]/.test(trimmed) && !/^[-*•]\s/.test(trimmed)) {
        pushBlock();
        currentBlock = { heading: boldLead[1].trim(), text: boldLead[2].trim(), points: [] };
        i += 1;
        continue;
      }

      // Bullet or numbered list items (preserve **term** highlight cleanly for preview while normalizing sub-points)
      const subListMatch = line.match(/^(?:\s{2,}|\t)(?:[-*•]|[a-z][.)]|\d+[.)])\s+(.+)$/i);
      if (subListMatch && currentBlock && Array.isArray(currentBlock.points) && currentBlock.points.length) {
        const subTxt = subListMatch[1].trim();
        currentBlock.points[currentBlock.points.length - 1] += `\n   - ${subTxt}`;
        i += 1;
        continue;
      }
      const listMatch = trimmed.match(/^(?:[-*•]|\d+[.)])\s+(.+)$/);
      if (listMatch) {
        const b = ensureBlock("Key Points");
        b.points.push(listMatch[1].trim());
        i += 1;
        continue;
      }

      if (!trimmed) {
        i += 1;
        continue;
      }

      const b = ensureBlock("Explanation");
      b.text = b.text ? `${b.text}\n${trimmed}` : trimmed;
      i += 1;
    }

    pushBlock();

    const cleanedBlocks = blocks.map((b) => {
      const out = { heading: b.heading };
      if (b.text) out.text = b.text;
      if (b.points && b.points.length) out.points = b.points;
      if (b.table) out.table = b.table;
      if (b.code) out.code = b.code;
      if (b.sampleIo) out.sampleIo = b.sampleIo;
      if (b.diagram) out.diagram = b.diagram;
      return out;
    });

    if (!cleanedBlocks.length) return null;

    return {
      originalNumber: questionObj?.originalNumber || "Q1",
      question: questionObj?.question || "",
      part: questionObj?.part || "Part B",
      marks: questionObj?.marks || "5M",
      duplicateOf: null,
      answerMarkdown: raw,
      answerBlocks: cleanedBlocks
    };
  }

  function validateQaAnswer(question, item, moduleQuestions = []) {
    const issues = [];
    if (!item || !Array.isArray(item.answerBlocks) || item.answerBlocks.length === 0) {
      issues.push("Answer has no structured sections.");
      return { passed: false, issues };
    }

    const qText = String(question?.question || item.question || "");
    const flatText = item.answerBlocks
      .map((b) => [
        b.heading,
        b.text,
        ...(b.points || []),
        b.table ? [...(b.table.headers || []), ...(b.table.rows || []).flat()].join(" ") : "",
        b.code,
        b.diagram,
        b.sampleIo
      ].filter(Boolean).join(" "))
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

    for (const pat of PROHIBITED_FILLER_PATTERNS) {
      if (pat.test(flatText)) {
        issues.push("Contains prohibited generic placeholder/filler wording instead of specific technical content.");
        break;
      }
    }

    const qStop = new Set([
      "what", "when", "where", "which", "whom", "whose", "why", "how", "define", "explain",
      "describe", "discuss", "write", "give", "state", "list", "distinguish", "differentiate",
      "compare", "advantages", "disadvantages", "between", "about", "with", "using", "into",
      "from", "that", "this", "these", "those", "their", "them", "following", "short", "notes",
      "briefly", "detail", "example", "examples", "program", "algorithm", "marks"
    ]);
    const qKeywords = Array.from(
      new Set(
        qText
          .toLowerCase()
          .replace(/[^a-z0-9\s]/g, " ")
          .split(/\s+/)
          .filter((w) => w.length >= 4 && !qStop.has(w))
      )
    );
    if (qKeywords.length >= 1) {
      const lowerAns = flatText.toLowerCase();
      const matched = qKeywords.filter((kw) => lowerAns.includes(kw));
      if (matched.length === 0) {
        issues.push("Answer does not appear to address the specific terms asked in the question.");
      }
    }

    const marksNum = parseInt(question?.marks || item.marks, 10) || 5;
    if (marksNum >= 10 && flatText.length < 520) {
      issues.push("10M answer is too brief for full university marks; expand key points, steps, or examples.");
    } else if (marksNum >= 5 && flatText.length < 320) {
      issues.push("5M answer is shorter than the ~3/4 page exam target.");
    } else if (flatText.length < 60) {
      issues.push("Answer is too short/empty.");
    }

    const { type: qType } = detectQuestionType(qText);
    const hasCodeBlock = item.answerBlocks.some((b) => Boolean(b.code && b.code.trim().length > 12));
    const allPoints = item.answerBlocks.flatMap((b) => b.points || []);

    // Enforce point-wise structure: reject one-word stub bullets and unformatted continuous essay walls
    if (allPoints.length >= 2) {
      const stubCount = allPoints.filter((pt) => pt.replace(/\*\*/g, "").trim().split(/\s+/).length <= 2).length;
      if (stubCount > Math.ceil(allPoints.length / 2)) {
        issues.push("Points are too short/one-word stubs; explain each point in 1-3 clear sentences.");
      }
    }
    if (marksNum >= 5 && qType !== "Program" && qType !== "Numerical") {
      const hasLongWallWithoutPoints = item.answerBlocks.some((b) => !b.code && !b.table && (!b.points || b.points.length === 0) && (b.text || "").length > 550);
      if (hasLongWallWithoutPoints && allPoints.length === 0) {
        issues.push("5M/10M answer uses a long continuous paragraph instead of numbered point-wise format.");
      }
    }

    if (qType === "Algorithm" && !item.answerBlocks.some((b) => /algorithm|step\s*1/i.test((b.heading || "") + " " + (b.points || []).join(" ") + " " + (b.text || "")))) {
      issues.push("Algorithm question is missing clear numbered algorithm steps.");
    }
    if (qType === "Program") {
      if (!hasCodeBlock) {
        issues.push("Programming question is missing a working source code block.");
      }
      const hasSample = item.answerBlocks.some((b) => Boolean(b.sampleIo) || /\b(?:sample\s+input|output)\b/i.test((b.heading || "") + " " + (b.text || "")));
      if (!hasSample) {
        issues.push("Programming question is missing sample input/output.");
      }
    }
    if (qType === "Differentiate") {
      const hasValidTable = item.answerBlocks.some((b) => b.table && Array.isArray(b.table.headers) && b.table.headers.length >= 2 && Array.isArray(b.table.rows) && b.table.rows.length >= 2);
      if (!hasValidTable) {
        issues.push("Comparison/Differentiate question needs a structured comparison table.");
      }
    }
    if (qType === "Numerical" && !/=/.test(flatText)) {
      issues.push("Numerical problem answer is missing step-by-step calculations or equations.");
    }
    if ((qType === "Definition" || qType === "Differentiate" || qType === "Advantages" || qType === "Explain") && hasCodeBlock && !/\b(?:code|program|syntax|pseudocode|example\s+query|sql)\b/i.test(qText)) {
      issues.push("Pure theory question includes unrequested source code.");
    }

    return { passed: issues.length === 0, issues };
  }

  /* ============================================================================
     MASTER PROMPT FOR QUESTION & ANSWERS (Structured Academic Markdown)
     ============================================================================ */
  function buildMasterQaPrompt({ subjectName, moduleName, questions, syllabusTopics, codingLanguage = "C", validationFeedback = [] }) {
    const qObj = Array.isArray(questions) && questions.length ? questions[0] : {};
    const qText = String(qObj.question || "");
    const marksStr = String(qObj.marks || "5M");
    const marksNum = parseInt(marksStr, 10) || 5;
    const { type: qType, needsDiagram } = detectQuestionType(qText);

    const marksBlueprint =
      marksNum <= 2
        ? `2-MARK FORMAT (Short & Direct):
1. ### 1. Definition (1-2 crisp sentences defining the core term).
2. ### 2. Key Characteristics / Points (2 numbered points, each 1-2 clear sentences).
3. ### 3. Example or Formula (only if required).`
        : marksNum >= 10
        ? `10-MARK FORMAT (Detailed Exam Sheet):
1. ### 1. Introduction (brief technical context).
2. ### 2. Definition (precise exam definition).
3. ### 3. Main Explanation (numbered subheadings with numbered points and indented sub-points; 1-3 sentences per point).
4. ### 4. Working Procedure / Algorithm (if required by the question).
5. ### 5. Example / Numerical Illustration (if required).
6. ### 6. Advantages / Disadvantages / Applications (numbered points ONLY if relevant).
7. ### 7. Conclusion (crisp 2-line exam wrap-up).`
        : `5-MARK FORMAT (~3/4 A4 Page):
1. ### 1. Definition / Introduction (clear exam opening).
2. ### 2. Main Concept & Important Points (approximately 6-8 numbered points when supported by the topic—never force points; explain each point in 1-3 meaningful sentences with **highlighted technical terms**).
3. ### 3. Working / Steps / Example (wherever relevant).
4. ### 4. Conclusion (ONLY when useful).`;

    const questionSpecificGuide = {
      Definition: "Follow the marks-based format strictly: Definition -> Key Points -> Example (if helpful).",
      Explain: "Use numbered headings (Introduction -> Main Concept -> Numbered Explained Points -> Working/Example -> Conclusion if useful). Avoid long continuous paragraphs.",
      Differentiate: "Use `### 1. Introduction` -> `### 2. Comparison Table` (a Markdown table `| Basis | Concept A | Concept B |` with >= 5 real technical differences—never fake rows) -> short `### 3. Conclusion` only if needed.",
      Advantages: "Use `### 1. Introduction` -> `### 2. Advantages` (and `### 3. Disadvantages` if asked) with separate numbered points, each explained in 1-3 meaningful sentences.",
      Algorithm: "Follow strictly: `### 1. Problem Definition` -> `### 2. Algorithm Steps` (clear Input, Output, and numbered steps) -> `### 3. Explanation of Important Steps` (numbered points) -> `### 4. Time & Space Complexity` (if relevant).",
      Numerical: "Follow strictly: `### 1. Given Data` -> `### 2. Required Result` -> `### 3. Formula` -> `### 4. Step-by-Step Calculations` (show every step clearly) -> `### 5. Final Answer`.",
      Program: `Follow strictly: ### 1. Problem Understanding -> ### 2. Algorithm (numbered steps) -> ### 3. Complete Code (${codingLanguage} code in fenced block) -> ### 4. Sample Input -> ### 5. Sample Output -> ### 6. Short Explanation (numbered points + complexity).`
    };

    const retryClause =
      Array.isArray(validationFeedback) && validationFeedback.length
        ? `\nCRITICAL FIX REQUIRED ON THIS RETRY:\n- Fix these specific gaps from the previous draft: ${validationFeedback.join("; ")}\n`
        : "";

    return `You are SemesterVerse AI, a senior B.Tech university professor preparing an ideal exam answer sheet.
Answer strictly ONE question accurately in clean, numbered, point-wise **Markdown** (NOT JSON).

CONTEXT:
- Subject: ${subjectName}
- Module: ${moduleName}
- Module Syllabus Context: ${(syllabusTopics || []).slice(0, 12).map((t) => t.name || t).join(", ") || "N/A"}
- Question (${qObj.originalNumber || "Q1"}, ${qObj.part || "Part B"}, ${marksStr}): ${qText}
- Answer Style: ${qObj.answerStyle || "Detailed explanation"}
- Detected Question Type: ${qType}

MANDATORY POINT-WISE & MARKS RULES:
${marksBlueprint}

QUESTION-SPECIFIC STRUCTURE (${qType}):
- ${questionSpecificGuide[qType] || questionSpecificGuide.Explain}
- Highlight important technical terms using **bold** inside numbered points (e.g. \`1. **Time Complexity**: Explains...\`).
- Write EVERY point in 1-3 meaningful technical sentences—NEVER output one-word bullets or continuous paragraph walls.
- ${needsDiagram ? "Include a concept-specific ASCII `diagram` block illustrating the actual architecture/flow." : "Do NOT add diagrams unless technically essential for this exact question."}

STRICTLY PROHIBITED (NEVER OUTPUT):
- Generic filler statements, repeated ideas across points, fake comparison tables/algorithms, or unrequested code.
- Any mention of API keys, placeholders, or JSON wrappers.
${retryClause}
Write the complete university exam answer starting directly with \`### 1.\`:`;
  }

  async function generateSingleQaQuestionWithByok({
    uid,
    subjectName,
    module,
    question,
    detailLevel,
    codingLanguage = "C",
    moduleQuestions = [],
    onStreamChunk = null,
    onRetry = null,
    abortSignal = null,
    validationFeedback = []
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
    const cfg = getConfiguredGeminiSettings(uid);

    if (!byokKey) {
      throw createCategorizedError({
        category: "Invalid API key",
        isFatalAuth: true,
        retryable: false,
        message: "Personal Google Gemini API key required. Go to Profile -> AI Settings to enter and test your key."
      });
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
      codingLanguage,
      validationFeedback
    });

    const raw = await invokeGeminiDirect({
      apiKey: byokKey,
      model: cfg.model,
      promptText: singlePrompt,
      expectJson: false,
      timeoutMs: cfg.timeoutMs,
      stream: true,
      onStreamChunk,
      onRetry,
      abortSignal
    });

    const firstItem = parseMarkdownQaAnswer(raw, {
      originalNumber: origNum,
      question: question.question,
      part: question.part || "Part B",
      marks: question.marks || "5M"
    });
    if (!firstItem || !Array.isArray(firstItem.answerBlocks) || firstItem.answerBlocks.length === 0) {
      throw createCategorizedError({
        category: "Server error",
        retryable: true,
        message: "Gemini returned an empty or unusable response for this question. Please retry."
      });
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

    return { item: firstItem, generatedBy: `byok:${cfg.model}` };
  }

  /* ============================================================================
     EXTRACTION & NON-QA GENERATION ORCHESTRATION
     ============================================================================ */
  async function extractMaterialsViaBackend({ sources, uid }) {
    const KV = window.StudySpace.KeyVault;
    const byokKey = uid && KV ? await KV.getDecryptedGeminiKey(uid) : "";
    const cfg = getConfiguredGeminiSettings(uid);
    const hasImages = sources.some((s) => (s.pageImages || []).length > 0);

    // Run BYOK Gemini Vision OCR first when scanned/diagram pages exist and student provided a personal key
    if (byokKey && hasImages) {
      try {
        const imgs = sources.flatMap((s) => s.pageImages || []).slice(0, 8);
        const combinedTxt = sources.map((s) => `=== ${s.filename} ===\n${(s.text || "").slice(0, 12000)}`).join("\n\n");
        const prompt = `Extract complete Question Bank & syllabus structure from these pages. Preserve EVERY complete original question verbatim (including continuation lines, math symbols, recurrence relations, and numbers), originalNumber (e.g. Q1), part (Part A/B/C), marks (2M/5M/10M), moduleNumber, sourceRef, and pageNumber. Do NOT invent missing parts—set "needsReview": true if any question text is cut off or depends on an unreadable figure. Return ONLY valid JSON with subjectName, subjectCode, modules, questions.\n\n${combinedTxt.slice(0, 26000)}`;
        const raw = await invokeGeminiDirect({ apiKey: byokKey, model: cfg.model, promptText: prompt, imagesB64: imgs, expectJson: true, timeoutMs: cfg.timeoutMs, stream: false });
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
          parsed.extractionSource = `byok-ocr:${cfg.model}`;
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
    getConfiguredGeminiSettings,
    verifyGeminiModel,
    testGeminiConnection,
    invokeGeminiDirect,
    assessQuestionCompleteness,
    detectQuestionType,
    parseMarkdownQaAnswer,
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
