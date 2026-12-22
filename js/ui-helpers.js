/**
 * SemesterVerse – Pure Dashboard Analytics, Deadline & Filter Helpers
 * UMD-compatible so it runs directly in the browser and in Node unit tests.
 */

(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) {
    module.exports = api;
  }
  if (root) {
    root.StudySpace = root.StudySpace || {};
    root.StudySpace.UiHelpers = api;
  }
})(typeof window !== "undefined" ? window : globalThis, function () {
  function parseIsoDateLocal(iso) {
    if (!iso || typeof iso !== "string") return null;
    const parts = iso.split("-").map(Number);
    if (parts.length !== 3 || parts.some(Number.isNaN)) return null;
    return new Date(parts[0], parts[1] - 1, parts[2]);
  }

  function toIsoDateLocal(date) {
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, "0");
    const d = String(date.getDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
  }

  function diffDaysIso(fromIso, toIso) {
    const a = parseIsoDateLocal(fromIso);
    const b = parseIsoDateLocal(toIso);
    if (!a || !b) return null;
    const msPerDay = 86_400_000;
    return Math.round((b.getTime() - a.getTime()) / msPerDay);
  }

  function computeDashboardMetrics(state, todayISO) {
    const subjects = Array.isArray(state?.subjects) ? state.subjects : [];
    const materials = Array.isArray(state?.materials) ? state.materials : [];
    const resources = Array.isArray(state?.resources) ? state.resources : [];
    const questions = Array.isArray(state?.questions) ? state.questions : [];

    let totalModules = 0;
    let totalTopics = 0;
    let completedTopics = 0;
    let inProgressTopics = 0;
    let notStartedTopics = 0;

    const allEntries = [];
    const subjectSummaries = [];

    for (const subj of subjects) {
      const mods = Array.isArray(subj.modules) ? subj.modules : [];
      totalModules += mods.length;
      let subjTotal = 0;
      let subjCompleted = 0;
      let subjInProgress = 0;

      for (const mod of mods) {
        const topics = Array.isArray(mod.topics) ? mod.topics : [];
        for (const topic of topics) {
          totalTopics += 1;
          subjTotal += 1;
          if (topic.status === "Completed") {
            completedTopics += 1;
            subjCompleted += 1;
          } else if (topic.status === "In Progress") {
            inProgressTopics += 1;
            subjInProgress += 1;
          } else {
            notStartedTopics += 1;
          }

          allEntries.push({
            subjectId: subj.id,
            subjectName: subj.name,
            subjectCode: subj.code || "",
            moduleId: mod.id,
            moduleName: mod.name,
            topic
          });
        }
      }

      subjectSummaries.push({
        id: subj.id,
        name: subj.name,
        code: subj.code || "Subject",
        totalModules: mods.length,
        totalTopics: subjTotal,
        completedTopics: subjCompleted,
        inProgressTopics: subjInProgress,
        percent: subjTotal > 0 ? Math.round((subjCompleted / subjTotal) * 100) : 0
      });
    }

    const completionRate =
      totalTopics > 0 ? Math.round((completedTopics / totalTopics) * 100) : 0;

    // Pending assignments / tasks (In Progress first, then High priority Not Started, then others)
    const pendingAssignments = allEntries
      .filter((e) => e.topic.status !== "Completed")
      .sort((a, b) => {
        const statusRank = (s) => (s === "In Progress" ? 0 : 1);
        const impRank = (imp) => (imp === "High" ? 0 : imp === "Medium" ? 1 : 2);
        const sDiff = statusRank(a.topic.status) - statusRank(b.topic.status);
        if (sDiff !== 0) return sDiff;
        const iDiff = impRank(a.topic.importance) - impRank(b.topic.importance);
        if (iDiff !== 0) return iDiff;
        if (a.topic.reminderDate && b.topic.reminderDate) {
          return a.topic.reminderDate.localeCompare(b.topic.reminderDate);
        }
        return a.topic.reminderDate ? -1 : b.topic.reminderDate ? 1 : 0;
      });

    // Upcoming deadlines from topic reminderDates
    const upcomingDeadlines = allEntries
      .filter((e) => Boolean(e.topic.reminderDate) && e.topic.status !== "Completed")
      .map((e) => {
        const daysLeft = diffDaysIso(todayISO, e.topic.reminderDate);
        let urgency = "upcoming";
        let urgencyLabel = "Upcoming";
        if (daysLeft !== null) {
          if (daysLeft < 0) {
            urgency = "overdue";
            urgencyLabel = `${Math.abs(daysLeft)}d overdue`;
          } else if (daysLeft === 0) {
            urgency = "today";
            urgencyLabel = "Due today";
          } else if (daysLeft <= 3) {
            urgency = "soon";
            urgencyLabel = `In ${daysLeft}d`;
          } else {
            urgencyLabel = `In ${daysLeft}d`;
          }
        }
        return {
          ...e,
          daysLeft,
          urgency,
          urgencyLabel
        };
      })
      .sort((a, b) => String(a.topic.reminderDate).localeCompare(String(b.topic.reminderDate)));

    // Weekly activity over last 7 days from real timestamps (completedAt, uploadedAt, createdAt)
    const todayDate = parseIsoDateLocal(todayISO) || new Date();
    const dayNames = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
    const dateCounts = new Map();

    for (const e of allEntries) {
      if (e.topic.completedAt) {
        dateCounts.set(e.topic.completedAt, (dateCounts.get(e.topic.completedAt) || 0) + 1);
      }
    }
    for (const m of materials) {
      if (m.uploadedAt) {
        dateCounts.set(m.uploadedAt, (dateCounts.get(m.uploadedAt) || 0) + 1);
      }
    }
    for (const s of subjects) {
      if (s.createdAt) {
        dateCounts.set(s.createdAt, (dateCounts.get(s.createdAt) || 0) + 1);
      }
    }

    const weeklyActivity = [];
    for (let offset = 6; offset >= 0; offset--) {
      const d = new Date(todayDate);
      d.setDate(todayDate.getDate() - offset);
      const iso = toIsoDateLocal(d);
      weeklyActivity.push({
        iso,
        label: dayNames[d.getDay()],
        count: dateCounts.get(iso) || 0,
        isToday: offset === 0
      });
    }

    // Recent real activities
    const recentActivities = [];
    for (const e of allEntries) {
      if (e.topic.status === "Completed" && e.topic.completedAt) {
        recentActivities.push({
          type: "completed",
          title: e.topic.name,
          subtitle: `${e.subjectName} · ${e.moduleName}`,
          date: e.topic.completedAt,
          actionLabel: "Completed topic"
        });
      }
    }
    for (const m of materials) {
      recentActivities.push({
        type: "material",
        title: m.filename,
        subtitle: m.subjectName || m.docTypeLabel || "Study Material",
        date: m.uploadedAt || todayISO,
        actionLabel: "Uploaded PDF"
      });
    }
    for (const s of subjects) {
      recentActivities.push({
        type: "subject",
        title: s.name,
        subtitle: `${(s.modules || []).length} module tasks`,
        date: s.createdAt || todayISO,
        actionLabel: "Created subject"
      });
    }

    recentActivities.sort((a, b) => String(b.date).localeCompare(String(a.date)));

    return {
      totalSubjects: subjects.length,
      totalModules,
      totalTopics,
      completedTopics,
      inProgressTopics,
      notStartedTopics,
      pendingCount: totalTopics - completedTopics,
      completionRate,
      totalMaterials: materials.length,
      totalQuestions: questions.length,
      totalResources: resources.length,
      subjectSummaries,
      pendingAssignments,
      upcomingDeadlines,
      weeklyActivity,
      recentActivities: recentActivities.slice(0, 6)
    };
  }

  function filterSubjects(subjects, query, statusFilter) {
    const list = Array.isArray(subjects) ? subjects : [];
    const q = String(query || "").trim().toLowerCase();
    const mode = statusFilter || "all";

    return list.filter((subj) => {
      const matchesQuery =
        !q ||
        String(subj.name || "").toLowerCase().includes(q) ||
        String(subj.code || "").toLowerCase().includes(q);
      if (!matchesQuery) return false;

      if (mode === "all") return true;
      const mods = Array.isArray(subj.modules) ? subj.modules : [];
      let total = 0;
      let done = 0;
      for (const m of mods) {
        for (const t of m.topics || []) {
          total += 1;
          if (t.status === "Completed") done += 1;
        }
      }
      if (mode === "completed") return total > 0 && done === total;
      if (mode === "active") return total === 0 || done < total;
      return true;
    });
  }

  function filterTopics(topics, query, filterMode) {
    const list = Array.isArray(topics) ? topics : [];
    const q = String(query || "").trim().toLowerCase();
    const mode = filterMode || "all";

    return list.filter((t) => {
      const haystack = [
        t.name || "",
        ...(Array.isArray(t.subtopics) ? t.subtopics : []),
        t.notes || ""
      ]
        .join(" ")
        .toLowerCase();

      if (q && !haystack.includes(q)) return false;

      if (mode === "all") return true;
      if (mode === "pending") return t.status !== "Completed";
      if (mode === "in_progress") return t.status === "In Progress";
      if (mode === "completed") return t.status === "Completed";
      if (mode === "high") return t.importance === "High";
      return true;
    });
  }

  function filterMaterials(materials, query, typeFilter) {
    const list = Array.isArray(materials) ? materials : [];
    const q = String(query || "").trim().toLowerCase();
    const mode = typeFilter || "all";

    return list.filter((m) => {
      const matchesQuery =
        !q ||
        String(m.filename || "").toLowerCase().includes(q) ||
        String(m.subjectName || "").toLowerCase().includes(q);
      if (!matchesQuery) return false;

      if (mode === "all") return true;
      return m.docType === mode;
    });
  }

  function getRecentGoals(state, limit = 4) {
    const subjects = Array.isArray(state?.subjects) ? state.subjects : [];
    const maxItems = Math.max(1, Number(limit) || 4);
    return subjects.slice(0, maxItems).map((subj) => {
      const mods = Array.isArray(subj.modules) ? subj.modules : [];
      let totalTopics = 0;
      let completedTopics = 0;
      let inProgressTopics = 0;

      for (const m of mods) {
        for (const t of m.topics || []) {
          totalTopics += 1;
          if (t.status === "Completed") completedTopics += 1;
          else if (t.status === "In Progress") inProgressTopics += 1;
        }
      }

      return {
        id: subj.id,
        name: subj.name,
        code: subj.code || "Subject",
        createdAt: subj.createdAt || "",
        totalModules: mods.length,
        totalTopics,
        completedTopics,
        inProgressTopics,
        percent: totalTopics > 0 ? Math.round((completedTopics / totalTopics) * 100) : 0,
        latestModuleName: mods[0]?.name || ""
      };
    });
  }

  return {
    computeDashboardMetrics,
    getRecentGoals,
    filterSubjects,
    filterTopics,
    filterMaterials
  };
});
