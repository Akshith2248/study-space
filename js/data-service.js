/**
 * StudySpace – Unified Data Service
 * Uses Firebase Authentication, Cloud Firestore, and Firebase Storage when configured over http(s)://,
 * and seamlessly falls back to per-user isolated LocalStorage + IndexedDB in Local Mode (including file://).
 */

window.StudySpace = window.StudySpace || {};

window.StudySpace.Data = (() => {
  const { getActiveFirebaseConfig } = window.StudySpace.FirebaseConfig;
  const { buildSampleAcademicState } = window.StudySpace.SampleData;

  const LOCAL_USERS_KEY = "studyspace_v2_users";
  const LOCAL_SESSION_KEY = "studyspace_v2_session";
  const IDB_NAME = "studyspace_v2_pdfs";
  const IDB_STORE = "pdfs";

  let firebaseClients = null;

  function getRelativeDateISO(offsetDays = 0) {
    const d = new Date();
    d.setHours(12, 0, 0, 0);
    d.setDate(d.getDate() + offsetDays);
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return `${y}-${m}-${day}`;
  }

  function getTodayISO() {
    return getRelativeDateISO(0);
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
    return `studyspace_v2_state_${userId}`;
  }

  function getEmptyState() {
    return {
      isSampleData: false,
      subjects: [],
      questions: [],
      tasks: [],
      goals: [],
      materials: [],
      resources: []
    };
  }

  function normalizeState(raw) {
    return {
      isSampleData: Boolean(raw.isSampleData),
      subjects: Array.isArray(raw.subjects) ? raw.subjects : [],
      questions: Array.isArray(raw.questions) ? raw.questions : [],
      tasks: Array.isArray(raw.tasks) ? raw.tasks : [],
      goals: Array.isArray(raw.goals) ? raw.goals : [],
      materials: Array.isArray(raw.materials) ? raw.materials : [],
      resources: Array.isArray(raw.resources) ? raw.resources : []
    };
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
      const profile = snap.exists() ? snap.data() : { name: user.email, email: user.email, educationType: "B.Tech" };
      return { uid: user.uid, ...profile };
    }
    return getLocalSession();
  }

  async function signUpStudent({
    name,
    email,
    password,
    educationType,
    branch,
    year,
    semester,
    useSampleDemo
  }) {
    const cleanEmail = email.trim().toLowerCase();
    const profile = {
      name: name.trim(),
      email: cleanEmail,
      educationType: educationType || "B.Tech",
      branch: educationType === "B.Tech" ? branch || "CSE" : "",
      year: educationType === "B.Tech" ? year || "2nd Year" : "",
      semester: educationType === "B.Tech" ? semester || "Semester 4" : "",
      createdAt: getTodayISO()
    };

    const initialState = useSampleDemo
      ? buildSampleAcademicState(getTodayISO(), getRelativeDateISO)
      : getEmptyState();

    const fb = await ensureFirebase();
    if (fb) {
      const cred = await fb.authMod.createUserWithEmailAndPassword(fb.auth, cleanEmail, password);
      const userId = cred.user.uid;
      await fb.fsMod.setDoc(fb.fsMod.doc(fb.db, "users", userId), profile);
      await fb.fsMod.setDoc(fb.fsMod.doc(fb.db, "users", userId, "workspace", "academic"), initialState);
      return { uid: userId, ...profile };
    }

    const users = getLocalUsers();
    if (users.some((u) => u.email === cleanEmail)) {
      throw new Error("An account with this email already exists. Please sign in.");
    }
    const userId = uid("stu");
    users.push({ uid: userId, password, ...profile });
    saveLocalUsers(users);
    localStorage.setItem(stateStorageKey(userId), JSON.stringify(initialState));
    localStorage.setItem(LOCAL_SESSION_KEY, JSON.stringify({ uid: userId, ...profile }));
    return { uid: userId, ...profile };
  }

  async function loginStudent({ email, password }) {
    const cleanEmail = email.trim().toLowerCase();
    const fb = await ensureFirebase();
    if (fb) {
      const cred = await fb.authMod.signInWithEmailAndPassword(fb.auth, cleanEmail, password);
      const snap = await fb.fsMod.getDoc(fb.fsMod.doc(fb.db, "users", cred.user.uid));
      const profile = snap.exists() ? snap.data() : { name: cleanEmail, email: cleanEmail, educationType: "B.Tech" };
      return { uid: cred.user.uid, ...profile };
    }

    const users = getLocalUsers();
    const found = users.find((u) => u.email === cleanEmail);
    if (!found) {
      throw new Error("No student account found with this email.");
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
    const fb = await ensureFirebase();
    if (fb) {
      await fb.fsMod.setDoc(fb.fsMod.doc(fb.db, "users", userId), updates, { merge: true });
      const snap = await fb.fsMod.getDoc(fb.fsMod.doc(fb.db, "users", userId));
      return { uid: userId, ...snap.data() };
    }

    const users = getLocalUsers();
    const idx = users.findIndex((u) => u.uid === userId);
    if (idx !== -1) {
      users[idx] = { ...users[idx], ...updates };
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
    localStorage.setItem(stateStorageKey(userId), JSON.stringify(normalized));
    return normalized;
  }

  async function storeMaterialFile(userId, materialMeta, fileObj) {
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
        storagePath: `users/${userId}/materials/${id}_${fileObj.name}`
      };
    }

    if (fileObj) {
      await saveLocalPdfBlob(id, fileObj);
    }
    return { ...materialMeta, id, downloadUrl: "", storagePath: "" };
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
    let inProgressTopics = 0;

    for (const mod of modules) {
      const ms = getModuleStats(mod);
      totalTopics += ms.total;
      completedTopics += ms.completed;
      inProgressTopics += ms.inProgress;
    }

    const percent = totalTopics ? Math.round((completedTopics / totalTopics) * 100) : 0;
    return {
      totalModules: modules.length,
      totalTopics,
      completedTopics,
      inProgressTopics,
      remainingTopics: totalTopics - completedTopics,
      percent
    };
  }

  function computeOverallAnalytics(state) {
    const subjects = state.subjects || [];
    let totalModules = 0;
    let totalTopics = 0;
    let completedTopics = 0;
    let inProgressTopics = 0;
    const allTopicEntries = [];

    for (const subj of subjects) {
      const mods = subj.modules || [];
      totalModules += mods.length;
      for (const mod of mods) {
        for (const topic of mod.topics || []) {
          totalTopics += 1;
          if (topic.status === "Completed") completedTopics += 1;
          if (topic.status === "In Progress") inProgressTopics += 1;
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

    const overallPercent = totalTopics ? Math.round((completedTopics / totalTopics) * 100) : 0;
    const today = getTodayISO();
    const weeklyActivity = [];
    for (let offset = -6; offset <= 0; offset++) {
      const iso = getRelativeDateISO(offset);
      const [y, m, d] = iso.split("-").map(Number);
      const label = new Date(y, m - 1, d).toLocaleDateString("en-US", { weekday: "short" });

      const topicCount = allTopicEntries.filter(
        (e) => e.topic.status === "Completed" && e.topic.completedAt === iso
      ).length;
      const taskCount = (state.tasks || []).filter(
        (t) => t.completed && t.completedAt === iso
      ).length;

      weeklyActivity.push({
        dateISO: iso,
        dayLabel: label,
        isToday: iso === today,
        count: topicCount + taskCount
      });
    }

    const continueLearning = [
      ...allTopicEntries.filter((e) => e.topic.status === "In Progress"),
      ...allTopicEntries.filter((e) => e.topic.status === "Not Started" && e.topic.importance === "High"),
      ...allTopicEntries.filter((e) => e.topic.status === "Not Started" && e.topic.importance !== "High")
    ].slice(0, 4);

    const reminders = allTopicEntries
      .filter((e) => e.topic.reminderDate && e.topic.status !== "Completed")
      .map((e) => ({
        kind: "Revision",
        title: e.topic.name,
        sub: `${e.subjectName} • ${e.moduleName}`,
        date: e.topic.reminderDate,
        subjectId: e.subjectId,
        moduleId: e.moduleId
      }));

    const pendingTasks = (state.tasks || [])
      .filter((t) => !t.completed)
      .map((t) => ({
        kind: "Task",
        title: t.title,
        sub: `${t.priority} Priority`,
        date: t.dueDate
      }));

    const upcomingDeadlines = [...reminders, ...pendingTasks]
      .sort((a, b) => (a.date || "9999").localeCompare(b.date || "9999"))
      .slice(0, 5);

    return {
      totalSubjects: subjects.length,
      totalModules,
      totalTopics,
      completedTopics,
      inProgressTopics,
      remainingTopics: totalTopics - completedTopics,
      overallPercent,
      weeklyActivity,
      continueLearning,
      upcomingDeadlines,
      allTopicEntries
    };
  }

  return {
    getRelativeDateISO,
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
    openMaterialFile,
    removeMaterialFile,
    getModuleStats,
    getSubjectStats,
    computeOverallAnalytics
  };
})();
