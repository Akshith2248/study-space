import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const helpers = require("../js/ui-helpers.js");

const sampleState = {
  subjects: [
    {
      id: "subj_1",
      name: "Operating Systems",
      code: "CS401",
      createdAt: "2026-12-15",
      modules: [
        {
          id: "mod_1",
          name: "Module 1: Processes",
          topics: [
            {
              id: "t1",
              name: "CPU Scheduling",
              subtopics: ["FCFS", "SJF"],
              importance: "High",
              status: "Completed",
              completedAt: "2026-12-18",
              notes: "Focus on Gantt chart",
              reminderDate: ""
            },
            {
              id: "t2",
              name: "Deadlock Prevention",
              subtopics: ["Banker's Algorithm"],
              importance: "High",
              status: "In Progress",
              completedAt: null,
              notes: "",
              reminderDate: "2026-12-19"
            },
            {
              id: "t3",
              name: "Thread Models",
              subtopics: [],
              importance: "Low",
              status: "Not Started",
              completedAt: null,
              notes: "",
              reminderDate: "2026-12-16"
            }
          ]
        }
      ]
    },
    {
      id: "subj_2",
      name: "DBMS",
      code: "CS402",
      createdAt: "2026-12-17",
      modules: [
        {
          id: "mod_2",
          name: "Module 1: Normalization",
          topics: [
            {
              id: "t4",
              name: "BCNF",
              subtopics: [],
              importance: "Medium",
              status: "Completed",
              completedAt: "2026-12-18",
              notes: "",
              reminderDate: ""
            }
          ]
        }
      ]
    }
  ],
  materials: [
    {
      id: "mat_1",
      filename: "OS_Syllabus.pdf",
      docType: "syllabus",
      subjectName: "Operating Systems",
      uploadedAt: "2026-12-18"
    }
  ],
  questions: [],
  resources: []
};

test("computeDashboardMetrics computes real counts, deadlines, and 7-day activity", () => {
  const m = helpers.computeDashboardMetrics(sampleState, "2026-12-18");
  assert.equal(m.totalSubjects, 2);
  assert.equal(m.totalModules, 2);
  assert.equal(m.totalTopics, 4);
  assert.equal(m.completedTopics, 2);
  assert.equal(m.inProgressTopics, 1);
  assert.equal(m.notStartedTopics, 1);
  assert.equal(m.pendingCount, 2);
  assert.equal(m.completionRate, 50);

  assert.equal(m.pendingAssignments.length, 2);
  assert.equal(m.pendingAssignments[0].topic.id, "t2");

  assert.equal(m.upcomingDeadlines.length, 2);
  assert.equal(m.upcomingDeadlines[0].topic.id, "t3");
  assert.equal(m.upcomingDeadlines[0].urgency, "overdue");
  assert.equal(m.upcomingDeadlines[1].topic.id, "t2");
  assert.equal(m.upcomingDeadlines[1].urgency, "soon");

  assert.equal(m.weeklyActivity.length, 7);
  const todayBar = m.weeklyActivity[6];
  assert.equal(todayBar.iso, "2026-12-18");
  assert.equal(todayBar.isToday, true);
  assert.equal(todayBar.count, 3); // 2 completed topics + 1 uploaded PDF
});

test("filterSubjects, filterTopics, and filterMaterials filter accurately", () => {
  assert.equal(helpers.filterSubjects(sampleState.subjects, "dbms", "all").length, 1);
  assert.equal(helpers.filterSubjects(sampleState.subjects, "", "completed").length, 1);
  assert.equal(helpers.filterSubjects(sampleState.subjects, "", "active").length, 1);

  const osTopics = sampleState.subjects[0].modules[0].topics;
  assert.equal(helpers.filterTopics(osTopics, "banker", "all").length, 1);
  assert.equal(helpers.filterTopics(osTopics, "", "high").length, 2);
  assert.equal(helpers.filterTopics(osTopics, "", "completed").length, 1);
  assert.equal(helpers.filterTopics(osTopics, "", "pending").length, 2);

  assert.equal(helpers.filterMaterials(sampleState.materials, "syllabus", "syllabus").length, 1);
  assert.equal(helpers.filterMaterials(sampleState.materials, "syllabus", "question_bank").length, 0);
});

test("getRecentGoals returns recent subject goals with progress stats", () => {
  const goals = helpers.getRecentGoals(sampleState, 3);
  assert.equal(goals.length, 2);
  assert.equal(goals[0].id, "subj_1");
  assert.equal(goals[0].totalModules, 1);
  assert.equal(goals[0].totalTopics, 3);
  assert.equal(goals[0].completedTopics, 1);
  assert.equal(goals[0].percent, 33);
  assert.equal(goals[1].percent, 100);
});
