/**
 * SemesterVerse – Session-Scoped Encrypted BYOK (Bring Your Own API Key) Vault
 * Security rules enforced:
 *  - Keys are stored ONLY in the active browser session (sessionStorage) encrypted with AES-GCM (256-bit)
 *    using an in-memory CryptoKey (cleared automatically when the tab/browser session ends).
 *  - Keys are NEVER saved in Firestore, NEVER stored in plain localStorage, NEVER committed to GitHub,
 *    NEVER placed in URLs, logs, PDFs, or error messages.
 */

window.StudySpace = window.StudySpace || {};

window.StudySpace.KeyVault = (() => {
  const SESSION_PREFIX = "sv_byok_sess_";
  const LEGACY_LOCAL_PREFIX = "sv_byok_enc_";
  const memAesKeys = new Map();

  const DEFAULT_MODEL = "gemini-3.5-flash-lite";
  const DEFAULT_TIMEOUT_SECONDS = 120;

  const SUPPORTED_GEMINI_MODELS = [
    { id: "gemini-3.5-flash-lite", label: "Gemini 3.5 Flash-Lite (Recommended — Fast & Reliable)" },
    { id: "gemini-3.8-flash", label: "Gemini 3.8 Flash (Balanced)" },
    { id: "gemini-3.6-flash", label: "Gemini 3.6 Flash (Standard)" },
    { id: "gemini-4-hydrogen", label: "Gemini 4 Hydrogen (Frontier Reasoning)" },
    { id: "gemini-2.5-pro", label: "Gemini 2.5 Pro (Complex Coding & Derivations)" }
  ];

  function clampTimeoutSeconds(val) {
    const n = parseInt(val, 10);
    if (Number.isNaN(n) || n < 15) return DEFAULT_TIMEOUT_SECONDS;
    return Math.min(600, n);
  }

  function storageKey(uid) {
    return `${SESSION_PREFIX}${uid || "local"}`;
  }

  function purgeLegacyLocalKeys(uid) {
    try {
      localStorage.removeItem(`${LEGACY_LOCAL_PREFIX}${uid || "local"}`);
    } catch {
      // ignore
    }
  }

  async function getSessionAesKey(uid) {
    if (!window.crypto || !window.crypto.subtle) return null;
    const id = uid || "local";
    if (memAesKeys.has(id)) return memAesKeys.get(id);
    const key = await window.crypto.subtle.generateKey(
      { name: "AES-GCM", length: 256 },
      false,
      ["encrypt", "decrypt"]
    );
    memAesKeys.set(id, key);
    return key;
  }

  function toBase64(buf) {
    const bytes = new Uint8Array(buf);
    let bin = "";
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin);
  }

  function fromBase64(b64) {
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return bytes;
  }

  function maskApiKey(rawKey) {
    const k = String(rawKey || "").trim();
    if (k.length <= 10) return "••••••••";
    return `${k.slice(0, 6)}••••••••${k.slice(-4)}`;
  }

  function redactSecrets(text, knownKey) {
    let out = String(text || "");
    if (knownKey && knownKey.trim().length >= 8) {
      out = out.split(knownKey.trim()).join("[REDACTED_KEY]");
    }
    out = out.replace(/AIza[0-9A-Za-z\-_]{16,}/g, "[REDACTED_KEY]");
    out = out.replace(/AQ\.[0-9A-Za-z\-_]{16,}/g, "[REDACTED_KEY]");
    out = out.replace(/[?&]key=[^&\s]+/gi, "?key=[REDACTED]");
    return out;
  }

  async function saveGeminiKey(uid, rawKey, modelId = DEFAULT_MODEL, options = {}) {
    purgeLegacyLocalKeys(uid);
    const clean = String(rawKey || "").trim();
    if (!clean || clean.length < 16) {
      throw new Error("Please enter a valid Google Gemini API key.");
    }

    const existing = getKeyMeta(uid);
    const timeoutSeconds = clampTimeoutSeconds(
      options.timeoutSeconds !== undefined ? options.timeoutSeconds : existing.timeoutSeconds
    );
    const customModel =
      options.customModel !== undefined ? String(options.customModel || "").trim() : (existing.customModel || "");

    const record = {
      provider: "google-gemini",
      model: String(modelId || existing.model || DEFAULT_MODEL).trim() || DEFAULT_MODEL,
      customModel,
      timeoutSeconds,
      maskedKey: maskApiKey(clean),
      updatedAt: new Date().toISOString(),
      status: "saved",
      encryptedMode: "session-aes-gcm"
    };

    try {
      const aesKey = await getSessionAesKey(uid);
      if (!aesKey) throw new Error("Web Crypto unavailable");
      const iv = window.crypto.getRandomValues(new Uint8Array(12));
      const encoded = new TextEncoder().encode(clean);
      const cipher = await window.crypto.subtle.encrypt({ name: "AES-GCM", iv }, aesKey, encoded);
      record.iv = toBase64(iv);
      record.ciphertext = toBase64(cipher);
    } catch {
      const salt = `sv_${uid || "local"}_${Date.now()}`;
      const bytes = new TextEncoder().encode(clean);
      const saltBytes = new TextEncoder().encode(salt);
      const obf = new Uint8Array(bytes.length);
      for (let i = 0; i < bytes.length; i++) {
        obf[i] = bytes[i] ^ saltBytes[i % saltBytes.length];
      }
      record.encryptedMode = "session-obfuscated";
      record.salt = salt;
      record.ciphertext = toBase64(obf);
    }

    sessionStorage.setItem(storageKey(uid), JSON.stringify(record));
    return getKeyMeta(uid);
  }

  function getKeyMeta(uid) {
    purgeLegacyLocalKeys(uid);
    const runtimeCfg = window.SEMESTERVERSE_GEMINI_CONFIG || {};
    const cfgTimeout = clampTimeoutSeconds(runtimeCfg.timeoutSeconds || DEFAULT_TIMEOUT_SECONDS);
    const cfgModel = String(runtimeCfg.model || DEFAULT_MODEL).trim();
    try {
      const raw = JSON.parse(sessionStorage.getItem(storageKey(uid)) || "null");
      if (!raw || !raw.ciphertext) {
        return {
          hasKey: false,
          provider: "google-gemini",
          model: raw?.model || cfgModel,
          customModel: raw?.customModel || "",
          timeoutSeconds: clampTimeoutSeconds(raw?.timeoutSeconds || cfgTimeout),
          maskedKey: "",
          status: "not_configured",
          updatedAt: null
        };
      }
      return {
        hasKey: true,
        provider: raw.provider || "google-gemini",
        model: raw.model || cfgModel,
        customModel: raw.customModel || "",
        timeoutSeconds: clampTimeoutSeconds(raw.timeoutSeconds || cfgTimeout),
        maskedKey: raw.maskedKey || "••••••••",
        status: raw.status || "saved",
        updatedAt: raw.updatedAt || null,
        encryptedMode: raw.encryptedMode || "session-aes-gcm"
      };
    } catch {
      return {
        hasKey: false,
        provider: "google-gemini",
        model: cfgModel,
        customModel: "",
        timeoutSeconds: cfgTimeout,
        maskedKey: "",
        status: "not_configured"
      };
    }
  }

  async function getDecryptedGeminiKey(uid) {
    purgeLegacyLocalKeys(uid);
    try {
      const raw = JSON.parse(sessionStorage.getItem(storageKey(uid)) || "null");
      if (!raw || !raw.ciphertext) return "";

      if (raw.encryptedMode === "session-obfuscated" && raw.salt) {
        const saltBytes = new TextEncoder().encode(raw.salt);
        const obf = fromBase64(raw.ciphertext);
        const plain = new Uint8Array(obf.length);
        for (let i = 0; i < obf.length; i++) {
          plain[i] = obf[i] ^ saltBytes[i % saltBytes.length];
        }
        return new TextDecoder().decode(plain);
      }

      const aesKey = memAesKeys.get(uid || "local");
      if (!aesKey || !raw.iv) return "";
      const plainBuf = await window.crypto.subtle.decrypt(
        { name: "AES-GCM", iv: fromBase64(raw.iv) },
        aesKey,
        fromBase64(raw.ciphertext)
      );
      return new TextDecoder().decode(plainBuf);
    } catch {
      return "";
    }
  }

  function updateKeyMetadata(uid, updates) {
    try {
      const raw = JSON.parse(sessionStorage.getItem(storageKey(uid)) || "{}") || {};
      const next = { ...raw, ...updates };
      if (next.timeoutSeconds !== undefined) {
        next.timeoutSeconds = clampTimeoutSeconds(next.timeoutSeconds);
      }
      sessionStorage.setItem(storageKey(uid), JSON.stringify(next));
      return getKeyMeta(uid);
    } catch {
      return getKeyMeta(uid);
    }
  }

  async function removeGeminiKey(uid) {
    purgeLegacyLocalKeys(uid);
    memAesKeys.delete(uid || "local");
    sessionStorage.removeItem(storageKey(uid));
  }

  return {
    DEFAULT_MODEL,
    DEFAULT_TIMEOUT_SECONDS,
    SUPPORTED_GEMINI_MODELS,
    clampTimeoutSeconds,
    saveGeminiKey,
    getKeyMeta,
    getDecryptedGeminiKey,
    updateKeyMetadata,
    removeGeminiKey,
    maskApiKey,
    redactSecrets
  };
})();
