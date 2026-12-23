/**
 * SemesterVerse – Encrypted Client-Side BYOK (Bring Your Own API Key) Vault
 * Encrypts student-supplied Google Gemini API keys locally using Web Crypto AES-GCM (256-bit)
 * with a non-extractable CryptoKey stored in IndexedDB.
 * Security guarantees:
 *  - Keys are NEVER synced to Firestore, NEVER stored in GitHub, and NEVER appended to URLs.
 *  - Keys remain strictly on the student's browser and can be inspected (masked), changed, or wiped anytime.
 */

window.StudySpace = window.StudySpace || {};

window.StudySpace.KeyVault = (() => {
  const KS_DB = "semesterverse_keystore_v1";
  const KS_STORE = "keys";
  const ENC_PREFIX = "sv_byok_enc_";

  const SUPPORTED_GEMINI_MODELS = [
    { id: "gemini-3.8-flash", label: "Gemini 3.8 Flash (Recommended — Fast & Accurate)" },
    { id: "gemini-3.6-flash", label: "Gemini 3.6 Flash (Balanced)" },
    { id: "gemini-4-hydrogen", label: "Gemini 4 Hydrogen (Frontier Reasoning)" },
    { id: "gemini-2.5-flash", label: "Gemini 2.5 Flash (1M Context)" },
    { id: "gemini-2.5-pro", label: "Gemini 2.5 Pro (Complex Coding & Derivations)" }
  ];

  function storageKey(uid) {
    return `${ENC_PREFIX}${uid || "local"}`;
  }

  function openKeyStoreDb() {
    return new Promise((resolve, reject) => {
      if (!window.indexedDB) {
        reject(new Error("IndexedDB unavailable"));
        return;
      }
      const req = indexedDB.open(KS_DB, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(KS_STORE)) {
          db.createObjectStore(KS_STORE, { keyPath: "id" });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  async function getOrCreateDeviceAesKey(uid) {
    if (!window.crypto || !window.crypto.subtle) return null;
    const db = await openKeyStoreDb();
    const keyId = `aes_${uid || "local"}`;

    const existing = await new Promise((resolve) => {
      const tx = db.transaction(KS_STORE, "readonly");
      const r = tx.objectStore(KS_STORE).get(keyId);
      r.onsuccess = () => resolve(r.result?.key || null);
      r.onerror = () => resolve(null);
    });
    if (existing) return existing;

    const generated = await window.crypto.subtle.generateKey(
      { name: "AES-GCM", length: 256 },
      false,
      ["encrypt", "decrypt"]
    );
    await new Promise((resolve, reject) => {
      const tx = db.transaction(KS_STORE, "readwrite");
      tx.objectStore(KS_STORE).put({ id: keyId, key: generated });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    return generated;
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
    out = out.replace(/AIza[0-9A-Za-z\-_]{20,}/g, "[REDACTED_KEY]");
    out = out.replace(/[?&]key=[^&\s]+/gi, "?key=[REDACTED]");
    return out;
  }

  async function saveGeminiKey(uid, rawKey, modelId = "gemini-3.8-flash") {
    const clean = String(rawKey || "").trim();
    if (!clean || clean.length < 16) {
      throw new Error("Please enter a valid Google Gemini API key.");
    }

    const record = {
      provider: "google-gemini",
      model: modelId || "gemini-3.8-flash",
      maskedKey: maskApiKey(clean),
      updatedAt: new Date().toISOString(),
      status: "saved",
      encryptedMode: "aes-gcm"
    };

    try {
      const aesKey = await getOrCreateDeviceAesKey(uid);
      if (aesKey) {
        const iv = window.crypto.getRandomValues(new Uint8Array(12));
        const encoded = new TextEncoder().encode(clean);
        const cipher = await window.crypto.subtle.encrypt({ name: "AES-GCM", iv }, aesKey, encoded);
        record.iv = toBase64(iv);
        record.ciphertext = toBase64(cipher);
      } else {
        throw new Error("Web Crypto unavailable");
      }
    } catch {
      // Fallback XOR obfuscation if Web Crypto is restricted (e.g., certain non-secure contexts)
      const salt = `sv_${uid || "local"}_salt`;
      const bytes = new TextEncoder().encode(clean);
      const saltBytes = new TextEncoder().encode(salt);
      const obf = new Uint8Array(bytes.length);
      for (let i = 0; i < bytes.length; i++) {
        obf[i] = bytes[i] ^ saltBytes[i % saltBytes.length];
      }
      record.encryptedMode = "obfuscated";
      record.ciphertext = toBase64(obf);
    }

    localStorage.setItem(storageKey(uid), JSON.stringify(record));
    return getKeyMeta(uid);
  }

  function getKeyMeta(uid) {
    try {
      const raw = JSON.parse(localStorage.getItem(storageKey(uid)) || "null");
      if (!raw || !raw.ciphertext) {
        return {
          hasKey: false,
          provider: "google-gemini",
          model: raw?.model || "gemini-3.8-flash",
          maskedKey: "",
          status: "not_configured",
          updatedAt: null
        };
      }
      return {
        hasKey: true,
        provider: raw.provider || "google-gemini",
        model: raw.model || "gemini-3.8-flash",
        maskedKey: raw.maskedKey || "••••••••",
        status: raw.status || "saved",
        updatedAt: raw.updatedAt || null,
        encryptedMode: raw.encryptedMode || "aes-gcm"
      };
    } catch {
      return { hasKey: false, provider: "google-gemini", model: "gemini-3.8-flash", maskedKey: "", status: "not_configured" };
    }
  }

  async function getDecryptedGeminiKey(uid) {
    try {
      const raw = JSON.parse(localStorage.getItem(storageKey(uid)) || "null");
      if (!raw || !raw.ciphertext) return "";

      if (raw.encryptedMode === "obfuscated") {
        const saltBytes = new TextEncoder().encode(`sv_${uid || "local"}_salt`);
        const obf = fromBase64(raw.ciphertext);
        const plain = new Uint8Array(obf.length);
        for (let i = 0; i < obf.length; i++) {
          plain[i] = obf[i] ^ saltBytes[i % saltBytes.length];
        }
        return new TextDecoder().decode(plain);
      }

      const aesKey = await getOrCreateDeviceAesKey(uid);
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
      const raw = JSON.parse(localStorage.getItem(storageKey(uid)) || "{}") || {};
      const next = { ...raw, ...updates };
      localStorage.setItem(storageKey(uid), JSON.stringify(next));
      return getKeyMeta(uid);
    } catch {
      return getKeyMeta(uid);
    }
  }

  async function removeGeminiKey(uid) {
    localStorage.removeItem(storageKey(uid));
    try {
      const db = await openKeyStoreDb();
      await new Promise((resolve) => {
        const tx = db.transaction(KS_STORE, "readwrite");
        tx.objectStore(KS_STORE).delete(`aes_${uid || "local"}`);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      });
    } catch {
      // ignore IndexedDB cleanup failure
    }
  }

  return {
    SUPPORTED_GEMINI_MODELS,
    saveGeminiKey,
    getKeyMeta,
    getDecryptedGeminiKey,
    updateKeyMetadata,
    removeGeminiKey,
    maskApiKey,
    redactSecrets
  };
})();
