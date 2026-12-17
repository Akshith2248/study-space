/**
 * StudySpace – Firebase Web Configuration
 * Paste your Firebase Web App config below (safe public client identifiers)
 * or configure it in Settings. Leave apiKey empty to run in Local Workspace Mode.
 */

window.StudySpace = window.StudySpace || {};

window.StudySpace.FirebaseConfig = (() => {
  const DEFAULT_FIREBASE_CONFIG = {
    apiKey: "",
    authDomain: "",
    projectId: "",
    storageBucket: "",
    messagingSenderId: "",
    appId: ""
  };

  function getActiveFirebaseConfig() {
    try {
      const saved = JSON.parse(localStorage.getItem("studyspace_firebase_config") || "null");
      if (saved && saved.apiKey && saved.projectId) {
        return saved;
      }
    } catch {
      // ignore malformed local config
    }
    if (DEFAULT_FIREBASE_CONFIG.apiKey && DEFAULT_FIREBASE_CONFIG.projectId) {
      return DEFAULT_FIREBASE_CONFIG;
    }
    return null;
  }

  return { getActiveFirebaseConfig };
})();
