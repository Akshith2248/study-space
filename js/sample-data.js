/**
 * StudySpace – Initial Demonstration Sample Data
 * Realistic B.Tech CSE academic structure for first-time preview.
 * Can be replaced anytime when uploading real syllabus and question bank PDFs.
 */

window.StudySpace = window.StudySpace || {};

window.StudySpace.SampleData = (() => {
  function buildSampleAcademicState(todayISO, relDateFn) {
    return {
      isSampleData: true,
      subjects: [
        {
          id: "subj_dbms",
          name: "Database Management Systems (DBMS)",
          code: "CS401",
          isSample: true,
          createdAt: todayISO,
          modules: [
            {
              id: "mod_dbms_1",
              name: "Module 1: ER Model & Relational Algebra",
              rawExcerpt: "Introduction to DBMS, Entity-Relationship Model, Weak Entity Sets, Extended ER features, Relational Model, Relational Algebra Operations.",
              topics: [
                {
                  id: "top_dbms_1_1",
                  name: "ER Diagrams & Weak Entity Sets",
                  subtopics: ["Entities & Attributes", "Cardinality Ratios", "Identifying Relationships"],
                  importance: "High",
                  status: "Completed",
                  completedAt: relDateFn(-1),
                  syllabusContext: "Entity-Relationship Model, keys, cardinality constraints, weak entity sets.",
                  notes: "Focus on double-rectangle notation for weak entities and total participation.",
                  reminderDate: ""
                },
                {
                  id: "top_dbms_1_2",
                  name: "Relational Algebra Operations",
                  subtopics: ["Selection & Projection", "Cartesian Product", "Joins & Division"],
                  importance: "High",
                  status: "In Progress",
                  completedAt: null,
                  syllabusContext: "Unary and binary relational algebra operators including natural join and division.",
                  notes: "",
                  reminderDate: relDateFn(2)
                },
                {
                  id: "top_dbms_1_3",
                  name: "Three-Schema Architecture & Data Independence",
                  subtopics: ["External Level", "Conceptual Level", "Physical Level"],
                  importance: "Medium",
                  status: "Not Started",
                  completedAt: null,
                  syllabusContext: "ANSI-SPARC 3-level architecture, logical vs physical data independence.",
                  notes: "",
                  reminderDate: ""
                }
              ]
            },
            {
              id: "mod_dbms_2",
              name: "Module 2: SQL & Normalization",
              rawExcerpt: "SQL DDL/DML, Nested Queries, Views, Functional Dependencies, 1NF, 2NF, 3NF, BCNF.",
              topics: [
                {
                  id: "top_dbms_2_1",
                  name: "SQL Joins & Nested Subqueries",
                  subtopics: ["INNER JOIN", "LEFT/RIGHT OUTER JOIN", "Correlated Subqueries"],
                  importance: "High",
                  status: "Not Started",
                  completedAt: null,
                  syllabusContext: "Writing multi-table joins, GROUP BY, HAVING, and correlated subqueries.",
                  notes: "",
                  reminderDate: relDateFn(3)
                },
                {
                  id: "top_dbms_2_2",
                  name: "Functional Dependencies & Normal Forms (1NF to BCNF)",
                  subtopics: ["Armstrong Axioms", "Partial & Transitive Dependency", "Lossless Decomposition"],
                  importance: "High",
                  status: "Not Started",
                  completedAt: null,
                  syllabusContext: "Normalization up to BCNF and dependency preservation.",
                  notes: "",
                  reminderDate: ""
                }
              ]
            }
          ]
        },
        {
          id: "subj_os",
          name: "Operating Systems",
          code: "CS402",
          isSample: true,
          createdAt: todayISO,
          modules: [
            {
              id: "mod_os_1",
              name: "Module 1: Process Management & CPU Scheduling",
              rawExcerpt: "Process states, PCB, Context Switching, FCFS, SJF, Round Robin, Priority Scheduling.",
              topics: [
                {
                  id: "top_os_1_1",
                  name: "Process States & PCB",
                  subtopics: ["New, Ready, Running, Waiting, Terminated", "Process Control Block"],
                  importance: "Medium",
                  status: "Completed",
                  completedAt: todayISO,
                  syllabusContext: "Process lifecycle diagram and Process Control Block structure.",
                  notes: "Draw the 5-state transition diagram in exams.",
                  reminderDate: ""
                },
                {
                  id: "top_os_1_2",
                  name: "CPU Scheduling Algorithms",
                  subtopics: ["FCFS", "SJF Preemptive/Non-preemptive", "Round Robin"],
                  importance: "High",
                  status: "Not Started",
                  completedAt: null,
                  syllabusContext: "Gantt chart calculation, waiting time, turnaround time.",
                  notes: "",
                  reminderDate: relDateFn(1)
                }
              ]
            }
          ]
        }
      ],
      questions: [
        {
          id: "q_sample_1",
          subjectId: "subj_dbms",
          moduleId: "mod_dbms_1",
          topicName: "ER Diagrams & Weak Entity Sets",
          question: "Explain strong and weak entity sets with a neat ER diagram example.",
          marks: "5M"
        },
        {
          id: "q_sample_2",
          subjectId: "subj_dbms",
          moduleId: "mod_dbms_1",
          topicName: "Relational Algebra Operations",
          question: "Differentiate between Natural Join and Equi-Join in Relational Algebra.",
          marks: "5M"
        },
        {
          id: "q_sample_3",
          subjectId: "subj_dbms",
          moduleId: "mod_dbms_2",
          topicName: "Functional Dependencies & Normal Forms (1NF to BCNF)",
          question: "Define 3NF and BCNF. Show why BCNF is stricter than 3NF with an example.",
          marks: "10M"
        },
        {
          id: "q_sample_4",
          subjectId: "subj_os",
          moduleId: "mod_os_1",
          topicName: "CPU Scheduling Algorithms",
          question: "Compare FCFS, SJF, and Round Robin scheduling with Gantt chart calculations.",
          marks: "10M"
        }
      ],
      tasks: [
        {
          id: "task_sample_1",
          title: "Solve 3 Relational Algebra practice queries",
          dueDate: todayISO,
          priority: "High",
          subjectId: "subj_dbms",
          completed: false,
          completedAt: null
        },
        {
          id: "task_sample_2",
          title: "Practice Round Robin Gantt chart numericals",
          dueDate: relDateFn(1),
          priority: "Medium",
          subjectId: "subj_os",
          completed: false,
          completedAt: null
        }
      ],
      goals: [],
      materials: [],
      resources: [
        {
          id: "res_sample_1",
          title: "SQL Practice & Reference Guide",
          subjectId: "subj_dbms",
          url: "https://www.postgresql.org/docs/current/tutorial.html",
          notes: "Helpful official SQL tutorial reference."
        }
      ]
    };
  }

  return { buildSampleAcademicState };
})();
