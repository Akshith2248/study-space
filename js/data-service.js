/**
 * StudySpace – Clean Unified Data Service (No Bloatware, No Pre-seeded Sample Data)
 * Uses per-user LocalStorage + IndexedDB (or Firebase when configured over http(s)://).
 */

window.StudySpace = window.StudySpace || {};

window.StudySpace.Data = (() => {
  const { getActiveFirebaseConfig } = window.StudySpace.FirebaseConfig;

  const LOCAL_USERS_KEY = "studyspace_v3_users";
  const LOCAL_SESSION_KEY = "studyspace_v3_session";
  const IDB_NAME = "studyspace_v3_pdfs";
  const IDB_STORE = "pdfs";

  let firebaseClients = null;

  function getTodayISO() {
    const d = new Date();
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return `${y}-${m}-${day}`;
  }

  function formatDisplayDate(iso) {
    if (!iso) return "No date";
    const parts = iso.split("-").map(Number);
    if (parts.length !== 3 || parts.some(isNaN)) return iso;
    return new Date(parts[0], parts[1] - 1, parts[2]).toLocaleDateString("en-US", {
      month: "short",
      day: "numeric",
      year: "numeric"
    });
  }

  function uid(prefix = "id") {
    return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  }

  function openPdfDB() {
    return new Promise((resolve, reject) => {
      if (!window.indexedDB) {
        reject(new Error("IndexedDB unavailable"));
        return;
      }
      const req = indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains(IDB_STORE)) {
          req.result.createObjectStore(IDB_STORE, { keyPath: "id" });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  async function saveLocalPdfBlob(id, file) {
    const db = await openPdfDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, "readwrite");
      tx.objectStore(IDB_STORE).put({ id, blob: file, name: file.name, type: file.type });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  async function getLocalPdfBlob(id) {
    const db = await openPdfDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, "readonly");
      const req = tx.objectStore(IDB_STORE).get(id);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => reject(req.error);
    });
  }

  async function deleteLocalPdfBlob(id) {
    try {
      const db = await openPdfDB();
      return new Promise((resolve) => {
        const tx = db.transaction(IDB_STORE, "readwrite");
        tx.objectStore(IDB_STORE).delete(id);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      });
    } catch {
      return Promise.resolve();
    }
  }

  async function ensureFirebase() {
    if (window.location.protocol === "file:") return null;
    const cfg = getActiveFirebaseConfig();
    if (!cfg) return null;
    if (firebaseClients) return firebaseClients;

    const [appMod, authMod, fsMod, stMod] = await Promise.all([
      import("https://www.gstatic.com/firebasejs/11.0.2/firebase-app.js"),
      import("https://www.gstatic.com/firebasejs/11.0.2/firebase-auth.js"),
      import("https://www.gstatic.com/firebasejs/11.0.2/firebase-firestore.js"),
      import("https://www.gstatic.com/firebasejs/11.0.2/firebase-storage.js")
    ]);

    const app = appMod.getApps().length ? appMod.getApp() : appMod.initializeApp(cfg);
    firebaseClients = {
      auth: authMod.getAuth(app),
      db: fsMod.getFirestore(app),
      storage: stMod.getStorage(app),
      authMod,
      fsMod,
      stMod
    };
    return firebaseClients;
  }

  function isFirebaseMode() {
    return window.location.protocol !== "file:" && Boolean(getActiveFirebaseConfig());
  }

  function getLocalUsers() {
    try {
      return JSON.parse(localStorage.getItem(LOCAL_USERS_KEY) || "[]");
    } catch {
      return [];
    }
  }

  function saveLocalUsers(users) {
    localStorage.setItem(LOCAL_USERS_KEY, JSON.stringify(users));
  }

  function getLocalSession() {
    try {
      return JSON.parse(localStorage.getItem(LOCAL_SESSION_KEY) || "null");
    } catch {
      return null;
    }
  }

  function stateStorageKey(userId) {
    return `studyspace_v3_state_${userId}`;
  }

  function getEmptyState() {
    return {
      subjects: [],
      questions: [],
      materials: [],
      resources: [],
      generatedPdfs: []
    };
  }

  function normalizeState(raw) {
    return {
      subjects: Array.isArray(raw?.subjects) ? raw.subjects : [],
      questions: Array.isArray(raw?.questions) ? raw.questions : [],
      materials: Array.isArray(raw?.materials) ? raw.materials : [],
      resources: Array.isArray(raw?.resources) ? raw.resources : [],
      generatedPdfs: Array.isArray(raw?.generatedPdfs) ? raw.generatedPdfs : []
    };
  }

  function usernameToAuthEmail(username) {
    const slug = username.trim().toLowerCase().replace(/[^a-z0-9._-]+/g, "_");
    return `${slug}@studyspace.local`;
  }

  async function getActiveUser() {
    const fb = await ensureFirebase();
    if (fb) {
      const user = await new Promise((resolve) => {
        const unsub = fb.authMod.onAuthStateChanged(fb.auth, (u) => {
          unsub();
          resolve(u);
        });
      });
      if (!user) return null;
      const snap = await fb.fsMod.getDoc(fb.fsMod.doc(fb.db, "users", user.uid));
      const profile = snap.exists() ? snap.data() : { name: user.email, year: "2nd Year", educationType: "B.Tech" };
      return { uid: user.uid, ...profile };
    }
    return getLocalSession();
  }

  async function signUpStudent({ username, year, password }) {
    const cleanName = username.trim();
    const keyName = cleanName.toLowerCase();
    const profile = {
      name: cleanName,
      usernameKey: keyName,
      educationType: "B.Tech",
      year: year || "2nd Year",
      createdAt: getTodayISO()
    };

    const initialState = getEmptyState();

    const fb = await ensureFirebase();
    if (fb) {
      const cred = await fb.authMod.createUserWithEmailAndPassword(fb.auth, usernameToAuthEmail(cleanName), password);
      const userId = cred.user.uid;
      await fb.fsMod.setDoc(fb.fsMod.doc(fb.db, "users", userId), profile);
      await fb.fsMod.setDoc(fb.fsMod.doc(fb.db, "users", userId, "workspace", "academic"), initialState);
      return { uid: userId, ...profile };
    }

    const users = getLocalUsers();
    if (users.some((u) => u.usernameKey === keyName)) {
      throw new Error("That username already exists. Please sign in.");
    }
    const userId = uid("stu");
    users.push({ uid: userId, password, ...profile });
    saveLocalUsers(users);
    localStorage.setItem(stateStorageKey(userId), JSON.stringify(initialState));
    localStorage.setItem(LOCAL_SESSION_KEY, JSON.stringify({ uid: userId, ...profile }));
    return { uid: userId, ...profile };
  }

  async function loginStudent({ username, password }) {
    const cleanName = username.trim();
    const keyName = cleanName.toLowerCase();
    const fb = await ensureFirebase();
    if (fb) {
      const cred = await fb.authMod.signInWithEmailAndPassword(fb.auth, usernameToAuthEmail(cleanName), password);
      const snap = await fb.fsMod.getDoc(fb.fsMod.doc(fb.db, "users", cred.user.uid));
      const profile = snap.exists() ? snap.data() : { name: cleanName, year: "2nd Year", educationType: "B.Tech" };
      return { uid: cred.user.uid, ...profile };
    }

    const users = getLocalUsers();
    const found = users.find((u) => u.usernameKey === keyName);
    if (!found) {
      throw new Error("No account found with this username.");
    }
    if (found.password !== password) {
      throw new Error("Incorrect password. Please try again.");
    }
    const { password: _pw, ...safeProfile } = found;
    localStorage.setItem(LOCAL_SESSION_KEY, JSON.stringify(safeProfile));
    return safeProfile;
  }

  async function logoutStudent() {
    const fb = await ensureFirebase();
    if (fb) {
      await fb.authMod.signOut(fb.auth);
    }
    localStorage.removeItem(LOCAL_SESSION_KEY);
    window.location.href = "login.html";
  }

  async function updateStudentProfile(userId, updates) {
    const nextUpdates = { ...updates };
    if (nextUpdates.name) {
      nextUpdates.usernameKey = nextUpdates.name.trim().toLowerCase();
    }

    const fb = await ensureFirebase();
    if (fb) {
      await fb.fsMod.setDoc(fb.fsMod.doc(fb.db, "users", userId), nextUpdates, { merge: true });
      const snap = await fb.fsMod.getDoc(fb.fsMod.doc(fb.db, "users", userId));
      return { uid: userId, ...snap.data() };
    }

    const users = getLocalUsers();
    const idx = users.findIndex((u) => u.uid === userId);
    if (idx !== -1) {
      users[idx] = { ...users[idx], ...nextUpdates };
      saveLocalUsers(users);
      const { password: _pw, ...safe } = users[idx];
      localStorage.setItem(LOCAL_SESSION_KEY, JSON.stringify(safe));
      return safe;
    }
    return null;
  }

  async function loadAcademicState(userId) {
    const fb = await ensureFirebase();
    if (fb) {
      const snap = await fb.fsMod.getDoc(fb.fsMod.doc(fb.db, "users", userId, "workspace", "academic"));
      if (snap.exists()) return normalizeState(snap.data());
      const empty = getEmptyState();
      await fb.fsMod.setDoc(fb.fsMod.doc(fb.db, "users", userId, "workspace", "academic"), empty);
      return empty;
    }

    try {
      const raw = JSON.parse(localStorage.getItem(stateStorageKey(userId)) || "null");
      if (raw) return normalizeState(raw);
    } catch {
      // ignore corrupt state
    }
    const empty = getEmptyState();
    localStorage.setItem(stateStorageKey(userId), JSON.stringify(empty));
    return empty;
  }

  async function saveAcademicState(userId, state) {
    const normalized = normalizeState(state);
    const fb = await ensureFirebase();
    if (fb) {
      await fb.fsMod.setDoc(fb.fsMod.doc(fb.db, "users", userId, "workspace", "academic"), normalized);
      return normalized;
    }
    try {
      localStorage.setItem(stateStorageKey(userId), JSON.stringify(normalized));
    } catch {
      // Trim older PDF preview payloads cleanly if LocalStorage approaches quota
      if (normalized.generatedPdfs.length > 5) {
        normalized.generatedPdfs = normalized.generatedPdfs.map((p, idx) =>
          idx < 5 ? p : { ...p, contentPayload: null }
        );
      }
      normalized.materials = normalized.materials.map((m, idx) =>
        idx < 6 ? m : { ...m, extractedText: (m.extractedText || "").slice(0, 2000) }
      );
      localStorage.setItem(stateStorageKey(userId), JSON.stringify(normalized));
    }
    return normalized;
  }

  async function storeMaterialFile(userIdOrMeta, materialMetaOrFile, maybeFile) {
    let userId = userIdOrMeta;
    let materialMeta = materialMetaOrFile;
    let fileObj = maybeFile;

    // Defensive 2-arg support: storeMaterialFile(materialMeta, fileObj)
    if (typeof userIdOrMeta === "object" && userIdOrMeta !== null) {
      materialMeta = userIdOrMeta;
      fileObj = materialMetaOrFile;
      userId = getLocalSession()?.uid || "local";
    }

    const fb = await ensureFirebase();
    const id = materialMeta.id || uid("mat");

    if (fb && fileObj) {
      const storageRef = fb.stMod.ref(fb.storage, `users/${userId}/materials/${id}_${fileObj.name}`);
      await fb.stMod.uploadBytes(storageRef, fileObj);
      const downloadUrl = await fb.stMod.getDownloadURL(storageRef);
      return {
        ...materialMeta,
        id,
        downloadUrl,
        storagePath: `users/${userId}/materials/${id}_${fileObj.name}`,
        localStored: false
      };
    }

    if (fileObj) {
      await saveLocalPdfBlob(id, fileObj);
    }
    return {
      ...materialMeta,
      id,
      downloadUrl: "",
      storagePath: "",
      localStored: Boolean(fileObj)
    };
  }

  async function getMaterialFileBlob(materialOrId) {
    if (!materialOrId) return null;
    const isString = typeof materialOrId === "string";
    const id = isString ? materialOrId : materialOrId.id;
    if (!isString && materialOrId.downloadUrl) {
      const resp = await fetch(materialOrId.downloadUrl);
      if (!resp.ok) throw new Error("Could not download PDF from cloud storage.");
      return await resp.blob();
    }
    if (!id) return null;
    const rec = await getLocalPdfBlob(id);
    return rec && rec.blob ? rec.blob : null;
  }

  async function openMaterialFile(material) {
    if (material.downloadUrl) {
      window.open(material.downloadUrl, "_blank", "noopener,noreferrer");
      return true;
    }
    const rec = await getLocalPdfBlob(material.id);
    if (!rec || !rec.blob) return false;
    const blobUrl = URL.createObjectURL(rec.blob);
    window.open(blobUrl, "_blank", "noopener");
    setTimeout(() => URL.revokeObjectURL(blobUrl), 60000);
    return true;
  }

  async function removeMaterialFile(material) {
    const fb = await ensureFirebase();
    if (fb && material.storagePath) {
      try {
        const storageRef = fb.stMod.ref(fb.storage, material.storagePath);
        await fb.stMod.deleteObject(storageRef);
      } catch {
        // ignore missing storage object
      }
      return;
    }
    await deleteLocalPdfBlob(material.id);
  }

  function getModuleStats(mod) {
    const topics = Array.isArray(mod?.topics) ? mod.topics : [];
    const total = topics.length;
    const completed = topics.filter((t) => t.status === "Completed").length;
    const inProgress = topics.filter((t) => t.status === "In Progress").length;
    const percent = total ? Math.round((completed / total) * 100) : 0;
    return { total, completed, inProgress, remaining: total - completed, percent };
  }

  function getSubjectStats(subject) {
    const modules = Array.isArray(subject?.modules) ? subject.modules : [];
    let totalTopics = 0;
    let completedTopics = 0;

    for (const mod of modules) {
      const ms = getModuleStats(mod);
      totalTopics += ms.total;
      completedTopics += ms.completed;
    }

    const percent = totalTopics ? Math.round((completedTopics / totalTopics) * 100) : 0;
    return {
      totalModules: modules.length,
      totalTopics,
      completedTopics,
      remainingTopics: totalTopics - completedTopics,
      percent
    };
  }

  function computeOverallAnalytics(state) {
    const subjects = state.subjects || [];
    let totalModules = 0;
    let totalTopics = 0;
    let completedTopics = 0;
    const allTopicEntries = [];

    for (const subj of subjects) {
      const mods = subj.modules || [];
      totalModules += mods.length;
      for (const mod of mods) {
        for (const topic of mod.topics || []) {
          totalTopics += 1;
          if (topic.status === "Completed") completedTopics += 1;
          allTopicEntries.push({
            subjectId: subj.id,
            subjectName: subj.name,
            moduleId: mod.id,
            moduleName: mod.name,
            topic
          });
        }
      }
    }

    const continueLearning = [
      ...allTopicEntries.filter((e) => e.topic.status === "In Progress"),
      ...allTopicEntries.filter((e) => e.topic.status === "Not Started" && e.topic.importance === "High"),
      ...allTopicEntries.filter((e) => e.topic.status === "Not Started" && e.topic.importance !== "High")
    ].slice(0, 4);

    return {
      totalSubjects: subjects.length,
      totalModules,
      totalTopics,
      completedTopics,
      continueLearning,
      allTopicEntries
    };
  }

  function buildGeneratedPdfRecord({ activity, subjectName, subjectCode, moduleNumber, moduleName, title, depthLabel, categoryLabel, contentPayload }) {
    return {
      id: uid("pdfdoc"),
      activity: activity || "revision",
      subjectName: subjectName || "Subject",
      subjectCode: subjectCode || "",
      moduleNumber: moduleNumber || "",
      moduleName: moduleName || "Module",
      title: title || `${subjectName || "Academic"} – ${moduleName || "Notes"}`,
      depthLabel: depthLabel || "",
      categoryLabel: categoryLabel || "",
      generatedAt: new Date().toISOString(),
      contentPayload: contentPayload || null
    };
  }

  return {
    getTodayISO,
    formatDisplayDate,
    uid,
    isFirebaseMode,
    getActiveUser,
    signUpStudent,
    loginStudent,
    logoutStudent,
    updateStudentProfile,
    loadAcademicState,
    saveAcademicState,
    storeMaterialFile,
    getMaterialFileBlob,
    openMaterialFile,
    removeMaterialFile,
    getModuleStats,
    getSubjectStats,
    computeOverallAnalytics,
    buildGeneratedPdfRecord
  };
})();
