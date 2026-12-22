import "dotenv/config";
import express, { type Request, type Response } from "express";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { GoogleGenAI } from "@google/genai";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const BASE_DIR = __dirname;

const MAX_MAIN_TOPICS_PER_MODULE = 20;

interface TopicItem {
  name: string;
  subtopics: string[];
  importance: string;
  syllabusContext: string;
}

interface ModuleItem {
  name: string;
  topics: TopicItem[];
  rawExcerpt?: string;
}

interface QuestionItem {
  question: string;
  moduleName: string;
  topicName: string;
  marks: string;
}

interface ParsedExtraction {
  subject: string;
  courseCode: string;
  modules: ModuleItem[];
  questions: QuestionItem[];
  extractionSource?: string;
  notice?: string;
}

interface RevisionPayload {
  subjectName?: string;
  moduleName?: string;
  mode?: string;
  topics?: Array<{
    name?: string;
    subtopics?: string[];
    syllabusContext?: string;
    importance?: string;
  }>;
  questions?: Array<{ question?: string }>;
  syllabusExcerpt?: string;
}

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = (process.env.GEMINI_API_KEY || "").trim();
  if (!apiKey) return null;
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { "User-Agent": "aistudio-build" } },
  });
}

async function callGeminiJson(
  promptText: string,
  imagesB64?: string[] | null
): Promise<string | null> {
  const ai = getGeminiClient();
  if (!ai) return null;

  const rawModel = (process.env.GEMINI_MODEL || "gemini-4-hydrogen").trim();
  const model = rawModel.replace(/^models\//, "") || "gemini-4-hydrogen";

  const input =
    imagesB64 && imagesB64.length > 0
      ? [
          { type: "text" as const, text: promptText },
          ...imagesB64.slice(0, 6).map((imgB64) => ({
            type: "image" as const,
            data: imgB64.includes(",") ? imgB64.split(",", 2)[1] : imgB64,
            mime_type: "image/jpeg",
          })),
        ]
      : promptText;

  const interaction = await ai.interactions.create({
    model,
    input,
    store: false,
  });

  if (interaction.output_text) {
    return interaction.output_text.trim();
  }

  const textChunks: string[] = [];
  for (const step of interaction.steps ?? []) {
    if (step.type === "model_output" && Array.isArray(step.content)) {
      for (const item of step.content) {
        if (item.type === "text" && "text" in item && typeof item.text === "string" && item.text) {
          textChunks.push(item.text);
        }
      }
    }
  }
  const joined = textChunks.join("\n").trim();
  return joined || null;
}

async function callOpenAiJson(promptText: string): Promise<string | null> {
  const apiKey = (process.env.OPENAI_API_KEY || "").trim();
  if (!apiKey) return null;

  const model = (process.env.OPENAI_MODEL || "gpt-4o-mini").trim();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 60_000);

  try {
    const resp = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        messages: [
          {
            role: "system",
            content:
              "You are a precise academic syllabus parser and study assistant. Return only valid JSON when asked for JSON.",
          },
          { role: "user", content: promptText },
        ],
        temperature: 0.2,
      }),
      signal: controller.signal,
    });

    if (!resp.ok) {
      throw new Error(`OpenAI HTTP ${resp.status}`);
    }

    const data = (await resp.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const content = data.choices?.[0]?.message?.content?.trim();
    return content || null;
  } finally {
    clearTimeout(timer);
  }
}

function parseJsonFromLlm(rawText: string | null): Record<string, unknown> | null {
  if (!rawText) return null;
  let cleaned = rawText.trim();
  const fenced = cleaned.match(/```(?:json)?\s*([\s\S]*?)```/);
  if (fenced) {
    cleaned = fenced[1].trim();
  }
  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");
  if (start !== -1 && end !== -1 && end > start) {
    cleaned = cleaned.slice(start, end + 1);
  }
  return JSON.parse(cleaned) as Record<string, unknown>;
}

function capAndCondenseModules(
  modules: ModuleItem[] | undefined,
  maxTopics = MAX_MAIN_TOPICS_PER_MODULE
): ModuleItem[] {
  const cleanedModules: ModuleItem[] = [];
  for (const mod of modules || []) {
    let topics = [...(mod.topics || [])];
    if (topics.length > maxTopics) {
      const kept = topics.slice(0, maxTopics);
      const overflow = topics.slice(maxTopics);
      overflow.forEach((extra, idx) => {
        const target = kept[idx % maxTopics];
        const subs = [...(target.subtopics || [])];
        const extraName = (extra.name || "").trim();
        if (extraName && !subs.includes(extraName) && subs.length < 12) {
          subs.push(extraName);
        }
        for (const es of extra.subtopics || []) {
          if (!subs.includes(es) && subs.length < 12) {
            subs.push(es);
          }
        }
        target.subtopics = subs;
        if (extra.syllabusContext) {
          const prevCtx = target.syllabusContext || "";
          if (!prevCtx.includes(extra.syllabusContext)) {
            target.syllabusContext = [prevCtx, extra.syllabusContext]
              .filter(Boolean)
              .join("; ")
              .slice(0, 350);
          }
        }
      });
      topics = kept;
    }
    cleanedModules.push({
      ...mod,
      topics: topics.slice(0, maxTopics),
    });
  }
  return cleanedModules;
}

function cleanQuestionTopicPhrase(qText: string): string {
  let text = String(qText || "").replace(/\s+/g, " ").trim();
  text = text
    .split(
      /\s+(?:Understand|Remember|Apply|Analyze|Evaluate|Create)\s+(?:Learner|The\s+learner|Learners)\b/i
    )[0]
    .trim();
  text = text
    .replace(/\s+\b(?:Understand|Remember|Apply|Analyze)\b\s*$/i, "")
    .trim();

  text = text.replace(/\btropic\s+levels?\b/gi, "trophic levels");
  text = text.replace(/\bphosphorous\b/gi, "phosphorus");
  text = text.replace(/\beco\s+system\b/gi, "ecosystem");
  text = text.replace(/\brain\s+harvesting(\s+plant)?\b/gi, "rainwater harvesting");

  const firstPart = text
    .split(/(?:\?|\.(?!\s*\d))\s+/)[0]
    .replace(/^[ ?.!,;:]+|[ ?.!,;:]+$/g, "");
  if (firstPart.length >= 12) {
    text = firstPart;
  }

  const leadPatterns = [
    /^(?:q\.?\s*\d+[.:)]?|\d+[.)]|\(\d+\))\s*/i,
    /^(?:explain|discuss|describe|define|list|enumerate|mention|state|name|relate|classify|compare|differentiate|write|give|how\s+can|how\s+does|how\s+do|why\s+are|why\s+is|what\s+are|what\s+is|what\s+services\s+do|what\s+kind\s+of|what\s+adverse\s+effects\s+can)\s+/i,
    /^(?:briefly|in\s+detail|about|out|all|among|between|the\s+main|the\s+major|the\s+various|the\s+different|the\s+meaning\s+of|meant\s+by|a\s+short\s+note\s+on|a\s+note\s+on|short\s+notes\s+on|any\s+\w+\s+reasons\s+(?:that\s+)?why\s+should\s+we)\s+/i,
    /^(?:the|an|a)\s+/i,
  ];
  for (let k = 0; k < 4; k++) {
    const prev = text;
    for (const pat of leadPatterns) {
      text = text.replace(pat, "").trim();
    }
    if (text === prev) break;
  }

  text = text.replace(/^\d+\.\s*/, "");
  text = text.replace(/\s+\d+\.\s*/g, " and ");

  const trailPatterns = [
    /\s+with\s+(?:the\s+help\s+of\s+a\s+diagram|relevant\s+examples?|practical\s+examples?|examples?|neat\s+diagram).*$/i,
    /\s+and\s+(?:briefly\s+)?(?:describe|explain|discuss|give|write|show\s+why)\b.*$/i,
    /\s+in\s+(?:today'?s\s+scenario|this\s+regard|detail|brief).*$/i,
  ];
  for (const pat of trailPatterns) {
    text = text.replace(pat, "").replace(/^[ ?.!,;:]+|[ ?.!,;:]+$/g, "");
  }

  if (!text || text.length < 3) return "Core Topic";
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function topicSimilarityKey(name: string): string {
  const stop = new Set([
    "in",
    "an",
    "a",
    "the",
    "of",
    "and",
    "or",
    "on",
    "to",
    "for",
    "from",
    "with",
    "by",
    "its",
    "their",
    "are",
    "is",
    "how",
    "what",
    "why",
    "different",
    "types",
    "major",
    "various",
    "ecosystem",
    "ecosystems",
    "environment",
    "environmental",
  ]);
  const words = (name.toLowerCase().match(/[a-z0-9]+/g) || []).filter(
    (w) => w.length > 2
  );
  let core = words.filter((w) => !stop.has(w)).map((w) => w.replace(/s+$/, ""));
  if (core.length === 0) {
    core = words.map((w) => w.replace(/s+$/, ""));
  }
  return Array.from(new Set(core)).sort().slice(0, 4).join(" ");
}

function toTitleCase(str: string): string {
  return str.replace(/\S+/g, (w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase());
}

function parseQuestionBankDocument(
  lines: string[],
  subjectName: string,
  courseCode: string
): ParsedExtraction {
  const moduleOnlyRe =
    /^(?:module|unit|chapter)\s*[-:]?\s*([0-9ivx]+)\b[:.\-\s]*(.*)$/i;
  const partRe = /^PART\s+([A-C])\b(.*)$/i;
  const rowStartRe = /^(\d{1,2})(?:\s+(.*))?$/;
  const taxonomyRe =
    /^(?:Understand|Remember|Apply|Analyze|Evaluate|Create)\b/i;
  const rubricRe =
    /^(?:Learner\s+to\s+recal+|The\s+learner\s+|Learners\s+|CO\s*\d+|Page\s+\d+|Q\.?\s*No\b|Course\s+Coordinator|HOD\b)/i;

  const modulesRaw: Array<{
    name: string;
    questions: Array<{ question: string; part: string; marks: string }>;
    rawLines: string[];
  }> = [];

  let currentMod: (typeof modulesRaw)[number] | null = null;
  let currentPart = "A";
  let collectingQ = false;
  let qBuffer: string[] = [];
  let inRubric = false;

  const flushQuestion = () => {
    if (!qBuffer.length || currentMod === null) {
      qBuffer = [];
      collectingQ = false;
      inRubric = false;
      return;
    }
    let fullQ = qBuffer.join(" ").replace(/\s+/g, " ").trim();
    fullQ = fullQ
      .split(/\s+(?:Understand|Remember|Apply|Analyze|Evaluate|Create)\b/i)[0]
      .trim();
    qBuffer = [];
    collectingQ = false;
    inRubric = false;
    if (fullQ.length < 10) return;

    const marks = currentPart === "B" ? "10M" : currentPart === "C" ? "3M" : "5M";
    currentMod.questions.push({
      question: fullQ,
      part: currentPart,
      marks,
    });
  };

  let i = 0;
  while (i < lines.length) {
    const ln = lines[i];

    const mMod = ln.match(moduleOnlyRe);
    if (mMod) {
      flushQuestion();
      const num = mMod[1].toUpperCase();
      let titlePart = mMod[2].replace(/^[\s:-]+|[\s:-]+$/g, "");
      if (!titlePart && i + 1 < lines.length) {
        const nxt = lines[i + 1];
        if (
          !partRe.test(nxt) &&
          !rowStartRe.test(nxt) &&
          !rubricRe.test(nxt) &&
          nxt.length < 80
        ) {
          titlePart = toTitleCase(nxt.replace(/^[\s:-]+|[\s:-]+$/g, ""));
          i += 1;
        }
      }
      const formattedTitle = titlePart
        ? titlePart === titlePart.toUpperCase()
          ? toTitleCase(titlePart)
          : titlePart
        : "";
      const modName = (
        `Module ${num}` + (formattedTitle ? `: ${formattedTitle}` : "")
      ).slice(0, 120);
      currentMod = { name: modName, questions: [], rawLines: [ln] };
      modulesRaw.push(currentMod);
      i += 1;
      continue;
    }

    if (currentMod === null) {
      i += 1;
      continue;
    }

    const mPart = ln.match(partRe);
    if (mPart) {
      flushQuestion();
      currentPart = mPart[1].toUpperCase();
      i += 1;
      continue;
    }

    if (taxonomyRe.test(ln)) {
      flushQuestion();
      inRubric = true;
      i += 1;
      continue;
    }

    if (rubricRe.test(ln)) {
      if (collectingQ) flushQuestion();
      inRubric = true;
      i += 1;
      continue;
    }

    const mRow = ln.match(rowStartRe);
    if (mRow) {
      const numVal = parseInt(mRow[1], 10);
      const rest = (mRow[2] || "").trim();
      if (
        numVal >= 1 &&
        numVal <= 30 &&
        (!collectingQ || inRubric || (rest && /^[A-Z]/.test(rest)))
      ) {
        flushQuestion();
        collectingQ = true;
        inRubric = false;
        if (rest) qBuffer.push(rest);
        i += 1;
        continue;
      }
    }

    if (collectingQ && !inRubric) {
      qBuffer.push(ln);
    }

    i += 1;
  }

  flushQuestion();

  const finalModules: ModuleItem[] = [];
  const allQuestions: QuestionItem[] = [];

  for (const mod of modulesRaw) {
    const topicBuckets: Array<{
      key: string;
      name: string;
      count: number;
      hasLong: boolean;
      subquestions: string[];
    }> = [];

    for (const q of mod.questions) {
      const cleanTopic = cleanQuestionTopicPhrase(q.question);
      const key = topicSimilarityKey(cleanTopic);
      const matched = topicBuckets.find((b) => b.key === key && key);
      if (matched) {
        matched.count += 1;
        if (q.part === "B") matched.hasLong = true;
        if (!matched.subquestions.includes(q.question)) {
          matched.subquestions.push(q.question);
        }
      } else {
        topicBuckets.push({
          key,
          name: cleanTopic.slice(0, 110),
          count: 1,
          hasLong: q.part === "B",
          subquestions: [q.question],
        });
      }

      allQuestions.push({
        question: q.question,
        moduleName: mod.name,
        topicName: matched ? matched.name : cleanTopic.slice(0, 110),
        marks: q.marks,
      });
    }

    topicBuckets.sort((a, b) => {
      if (b.count !== a.count) return b.count - a.count;
      return Number(b.hasLong) - Number(a.hasLong);
    });
    const keptBuckets = topicBuckets.slice(0, MAX_MAIN_TOPICS_PER_MODULE);

    const topicsOut: TopicItem[] = keptBuckets.map((b) => {
      const importance = b.count >= 2 || b.hasLong ? "High" : "Medium";
      return {
        name: b.name,
        subtopics: b.subquestions
          .slice(1, 5)
          .map((sq) => cleanQuestionTopicPhrase(sq).slice(0, 80)),
        importance,
        syllabusContext: `Exam questions (${b.count} in Question Bank): ${b.subquestions
          .slice(0, 3)
          .join(" | ")
          .slice(0, 280)}`,
      };
    });

    finalModules.push({
      name: mod.name,
      topics: topicsOut,
      rawExcerpt: mod.questions
        .slice(0, 10)
        .map((q) => q.question)
        .join("\n"),
    });
  }

  return {
    subject: subjectName,
    courseCode,
    modules: finalModules,
    questions: allQuestions.slice(0, 150),
    extractionSource: "question-bank-parser",
    notice: `Distilled up to 20 main exam topics per module and ${allQuestions.length} questions from your Question Bank PDF.`,
  };
}

function fallbackExtractSyllabus(
  text: string,
  filename = "",
  docType = "syllabus"
): ParsedExtraction {
  const lines = String(text || "")
    .split(/\r?\n/)
    .map((ln) => ln.replace(/\s+/g, " ").trim())
    .filter((ln) => ln.length > 1);

  let subjectName = "";
  let courseCode = "";

  for (const ln of lines.slice(0, 25)) {
    if (!courseCode) {
      const mCode = ln.match(
        /^(?:course\s+code|subject\s+code)\s*[:\-]?\s*([A-Z0-9\-]+)$/i
      );
      if (mCode) courseCode = mCode[1].trim().toUpperCase();
    }
    if (!subjectName) {
      const m = ln.match(
        /^(?:subject|course(?:\s+name|\s+title)?)\s*[:\-]?\s*(.+)$/i
      );
      if (
        m &&
        !/^(?:coordinator|structure|objectives|outcomes|type|code)\b/i.test(
          m[1]
        )
      ) {
        subjectName = m[1].trim();
      }
    }
  }

  if (!subjectName) {
    const stem = path.basename(
      filename || "Uploaded Subject",
      path.extname(filename || "Uploaded Subject")
    );
    subjectName =
      toTitleCase(stem.replace(/[_\-]+/g, " ").trim()) || "Uploaded Subject";
  }

  const isQbTable =
    docType === "question_bank" ||
    /\b(?:PART\s+[A-C]|Learner\s+to\s+recall|QUESTION\s+BANK)\b/i.test(
      text || ""
    );

  if (isQbTable) {
    const qbResult = parseQuestionBankDocument(lines, subjectName, courseCode);
    if (qbResult.modules.length > 0) {
      return qbResult;
    }
  }

  const modulePattern =
    /^(?:module|unit|chapter)\s*[-:]?\s*([0-9ivx]+)\b[:.\-\s]*(.*)$/i;
  const questionPattern =
    /^(?:q\.?\s*\d+[.:)]|\d+[.)]\s+(?:explain|define|compare|differentiate|write|what|state|describe|derive|discuss|list|how|why)|explain\b|define\b|compare\b|differentiate\b|write\s+short\s+notes\b|what\s+is\b|state\s+and\s+prove\b)/i;

  let modules: ModuleItem[] = [];
  const questions: QuestionItem[] = [];
  let currentModule: ModuleItem | null = null;

  let i = 0;
  while (i < lines.length) {
    const ln = lines[i];
    const modMatch = ln.match(modulePattern);
    if (modMatch) {
      const num = modMatch[1].toUpperCase();
      let titlePart = modMatch[2].replace(/^[\s:-]+|[\s:-]+$/g, "");
      if (!titlePart && i + 1 < lines.length && lines[i + 1].length < 80) {
        titlePart = lines[i + 1].replace(/^[\s:-]+|[\s:-]+$/g, "");
        i += 1;
      }
      const modTitle = (
        `Module ${num}` + (titlePart ? `: ${titlePart}` : "")
      ).slice(0, 120);
      currentModule = {
        name: modTitle,
        topics: [],
        rawExcerpt: ln,
      };
      modules.push(currentModule);
      i += 1;
      continue;
    }

    const isQuestionLine =
      (ln.includes("?") || questionPattern.test(ln)) && ln.length > 12;
    if (
      isQuestionLine ||
      (docType === "question_bank" &&
        ln.length > 12 &&
        /^(?:q\.?\s*\d+|\d+[.)]|\(\d+\))/i.test(ln))
    ) {
      const qText = ln
        .replace(/^(?:q\.?\s*\d+[.:)]?|\d+[.)]|\(\d+\))\s*/i, "")
        .trim();
      questions.push({
        question: qText,
        moduleName: currentModule ? currentModule.name : "General",
        topicName:
          currentModule && currentModule.topics.length > 0
            ? currentModule.topics[currentModule.topics.length - 1].name
            : "General",
        marks: qText.length < 110 ? "5M" : "10M",
      });
      i += 1;
      continue;
    }

    if (currentModule !== null) {
      currentModule.rawExcerpt = `${currentModule.rawExcerpt || ""}\n${ln}`;
      const cleanLn = ln.replace(/^[•\-*▪◦\d.)]+\s*/, "").trim();
      if (!cleanLn || cleanLn.length < 3) {
        i += 1;
        continue;
      }

      const parts = cleanLn.includes(";")
        ? cleanLn
            .split(";")
            .map((p) => p.replace(/^[ .:-]+|[ .:-]+$/g, ""))
            .filter((p) => p.length >= 3)
        : [cleanLn];

      for (const part of parts) {
        let topicName = part;
        let subtopics: string[] = [];

        if (part.includes(":") && part.split(":", 2)[1].trim().length > 3) {
          const colonIdx = part.indexOf(":");
          topicName = part.slice(0, colonIdx);
          const subStr = part.slice(colonIdx + 1);
          subtopics = subStr
            .split(/[,/]/)
            .map((s) => s.trim())
            .filter((s) => s.length >= 2);
        } else if (part.includes("(") && part.includes(")")) {
          const mParen = part.match(/^([^(]+)\(([^)]+)\)(.*)$/);
          if (mParen) {
            topicName = `${mParen[1]} ${mParen[3]}`.trim();
            subtopics = mParen[2]
              .split(/[,/;]/)
              .map((s) => s.trim())
              .filter((s) => s.length >= 2);
          }
        }

        topicName = topicName.replace(/^[ .:-]+|[ .:-]+$/g, "");
        if (
          topicName.length >= 3 &&
          !currentModule.topics.some(
            (t) => t.name.toLowerCase() === topicName.toLowerCase()
          )
        ) {
          currentModule.topics.push({
            name: topicName.slice(0, 120),
            subtopics: subtopics.slice(0, 10),
            importance:
              /important|core|fundamental|algorithm|normal|sql|process|deadlock|tree|graph/i.test(
                topicName
              )
                ? "High"
                : "Medium",
            syllabusContext: cleanLn.slice(0, 280),
          });
        }
      }
    }

    i += 1;
  }

  if (modules.length === 0 && lines.length > 0) {
    const topics: TopicItem[] = [];
    for (const ln of lines) {
      const cleanLn = ln.replace(/^[•\-*▪◦\d.)]+\s*/, "").trim();
      if (
        cleanLn.length < 4 ||
        cleanLn.toLowerCase() === subjectName.toLowerCase()
      ) {
        continue;
      }
      if (
        docType === "question_bank" &&
        (cleanLn.includes("?") || questionPattern.test(cleanLn))
      ) {
        continue;
      }
      const parts = cleanLn.includes(";")
        ? cleanLn.split(";").map((p) => p.trim())
        : [cleanLn];
      for (const part of parts) {
        if (part.length >= 4 && topics.length < MAX_MAIN_TOPICS_PER_MODULE) {
          topics.push({
            name: part.slice(0, 120),
            subtopics: [],
            importance: "Medium",
            syllabusContext: cleanLn.slice(0, 280),
          });
        }
      }
    }
    if (topics.length > 0) {
      modules.push({
        name: "Module 1: Main Topics",
        topics,
        rawExcerpt: lines.slice(0, 30).join("\n"),
      });
    }
  }

  modules = capAndCondenseModules(modules, MAX_MAIN_TOPICS_PER_MODULE);

  return {
    subject: subjectName,
    courseCode,
    modules,
    questions: questions.slice(0, 120),
    extractionSource: "local-parser",
    notice:
      "Extracted up to 20 main topics per module from your uploaded PDF text.",
  };
}

function fallbackRevisionNotes(payload: RevisionPayload) {
  const subject = payload.subjectName || "Subject";
  const moduleName = payload.moduleName || "Module";
  const mode = payload.mode || "quick";
  const topics = payload.topics || [];
  const questions = payload.questions || [];
  const excerpt = payload.syllabusExcerpt || "";

  const topicNotes = topics.map((t, idx) => {
    const name = t.name || `Topic ${idx + 1}`;
    const subs = t.subtopics || [];
    const ctx = t.syllabusContext || "";
    const importance = t.importance || "Medium";

    let explanation: string;
    let keyPoints: string[];

    if (mode === "detailed") {
      explanation =
        (ctx ? `From uploaded syllabus: ${ctx}. ` : "") +
        `[AI-Generated Supplementary Note] ${name} is a ${importance.toLowerCase()}-importance concept in ${moduleName}. Focus on core definitions, working steps, real-world use cases, and neat block diagrams for 5-mark and 10-mark university answers.`;
      keyPoints = [
        `Definition and purpose of ${name}.`,
        subs.length
          ? `Key subtopics to cover: ${subs.join(", ")}.`
          : `Core mechanism and workflow of ${name}.`,
        "Common exam comparison points, advantages, and limitations.",
      ];
    } else {
      explanation =
        (ctx ? `Syllabus reference: ${ctx}. ` : "") +
        `[AI-Generated Quick Summary] Key concept for ${name} (${importance} importance).`;
      keyPoints = [
        subs.length
          ? `Subtopics: ${subs.join(", ")}`
          : `Core definition & steps of ${name}`,
        "Draw a neat labeled diagram for quick marks.",
      ];
    }

    return {
      topicName: name,
      importance,
      definition: `${name}: Core academic topic under ${moduleName} (${subject}).`,
      explanation,
      keyPoints,
      diagramHint: `[Concept Flow] Input -> ${name} Processing -> Output / Result`,
    };
  });

  return {
    subjectName: subject,
    moduleName,
    mode,
    generatedBy: "local-structured",
    disclaimer:
      "Includes topics & questions extracted from your uploaded documents. Supplementary explanations are clearly marked [AI-Generated].",
    topics: topicNotes,
    importantQuestions: questions
      .slice(0, 12)
      .map((q) => q.question || "")
      .filter(Boolean),
    summary:
      `Revision checklist for ${moduleName} (${subject}): Review all ${topicNotes.length} topics, practice labeled diagrams, and solve the ${questions.length} extracted question bank items.` +
      (excerpt ? ` Syllabus scope: ${excerpt.slice(0, 180)}...` : ""),
  };
}

const app = express();
app.use(express.json({ limit: "25mb" }));

app.get("/api/health", (_req: Request, res: Response) => {
  const hasGemini = Boolean((process.env.GEMINI_API_KEY || "").trim());
  const hasOpenAi = Boolean((process.env.OPENAI_API_KEY || "").trim());
  res.json({
    ok: true,
    aiConfigured: hasGemini || hasOpenAi,
    provider: hasGemini ? "gemini" : hasOpenAi ? "openai" : "local-parser",
  });
});

app.post("/api/ai/extract-syllabus", async (req: Request, res: Response) => {
  const payload = (req.body || {}) as {
    text?: string;
    filename?: string;
    docType?: string;
    pageImages?: string[];
  };

  const text = String(payload.text || "");
  const filename = String(payload.filename || "document.pdf");
  const docType = String(payload.docType || "syllabus");
  const imagesB64 = Array.isArray(payload.pageImages) ? payload.pageImages : [];

  if (!text.trim() && imagesB64.length === 0) {
    res.status(400).json({
      error: "No PDF text or scanned page images were provided.",
    });
    return;
  }

  const prompt = `Extract the academic structure strictly from the uploaded ${docType} document below.
Do NOT invent topics that do not appear in the document.
IMPORTANT:
- Keep ONLY clean, concise MAIN exam topics per module (up to 20 main topics maximum per module—never more than 20 topics in any module).
- If this is a Question Bank PDF with repeated/table questions, distill clean concise topic names (e.g., "Energy flow in an ecosystem", "Food chain and food web", "Ecological pyramids") and rank repeated or long-answer topics as "High" importance, while also returning the full cleaned questions list.
- Group detailed sub-concepts under each main topic's "subtopics" array and "syllabusContext" so when the student clicks Start Learning, all sub-details are taught deeply.
Document filename: ${filename}

Return ONLY valid JSON matching this exact structure:
{
  "subject": "Exact Subject Name",
  "courseCode": "Course Code if present else empty string",
  "modules": [
    {
      "name": "Module I: Module Title",
      "rawExcerpt": "short verbatim excerpt from document",
      "topics": [
        {
          "name": "Concise Main Topic Name (max 20 per module)",
          "subtopics": ["Subtopic 1", "Subtopic 2"],
          "importance": "High" | "Medium" | "Low",
          "syllabusContext": "Relevant syllabus phrase or exam context for this topic"
        }
      ]
    }
  ],
  "questions": [
    {
      "question": "Exact question text from document",
      "moduleName": "Matching module name or General",
      "topicName": "Matching main topic name",
      "marks": "5M"
    }
  ]
}

Document Text:
${text.slice(0, 30000)}
`;

  try {
    let rawLlm = await callGeminiJson(
      prompt,
      text.trim().length < 150 && imagesB64.length > 0 ? imagesB64 : null
    );
    let provider = "gemini";

    if (!rawLlm) {
      rawLlm = await callOpenAiJson(prompt);
      provider = "openai";
    }

    if (rawLlm) {
      const parsed = parseJsonFromLlm(rawLlm);
      if (parsed && Array.isArray(parsed.modules)) {
        const result: ParsedExtraction = {
          subject: String(parsed.subject || filename),
          courseCode: String(parsed.courseCode || ""),
          modules: capAndCondenseModules(
            parsed.modules as ModuleItem[],
            MAX_MAIN_TOPICS_PER_MODULE
          ),
          questions: Array.isArray(parsed.questions)
            ? (parsed.questions as QuestionItem[])
            : [],
          extractionSource: provider,
          notice: `Extracted up to 20 main topics per module using ${provider.toUpperCase()} AI.`,
        };
        res.json(result);
        return;
      }
    }
  } catch (exc) {
    const errMsg = exc instanceof Error ? exc.message : String(exc);
    const result = fallbackExtractSyllabus(text, filename, docType);
    result.notice = `AI API unavailable (${errMsg}); used built-in document parser instead.`;
    res.json(result);
    return;
  }

  res.json(fallbackExtractSyllabus(text, filename, docType));
});

app.post("/api/ai/revision-notes", async (req: Request, res: Response) => {
  const payload = (req.body || {}) as RevisionPayload;
  const subject = payload.subjectName || "Subject";
  const moduleName = payload.moduleName || "Module";
  const mode = payload.mode || "quick";
  const topics = payload.topics || [];
  const questions = payload.questions || [];
  const excerpt = payload.syllabusExcerpt || "";

  const detailInstruction =
    mode === "quick"
      ? "Provide concise, bullet-style last-minute revision notes."
      : "Provide thorough, exam-ready topic-wise notes with clear definitions, formulas/key points, and ASCII diagrams.";

  const prompt = `You are a college professor preparing ${mode} revision PDF notes for:
Subject: ${subject}
Module: ${moduleName}
${detailInstruction}

Base notes strictly on these extracted topics and question bank items. Clearly tag any added explanations with "[AI-Generated]".

Topics: ${JSON.stringify(topics)}
Question Bank Questions: ${JSON.stringify(questions)}
Syllabus Excerpt: ${excerpt.slice(0, 6000)}

Return ONLY valid JSON:
{
  "subjectName": "${subject}",
  "moduleName": "${moduleName}",
  "mode": "${mode}",
  "disclaimer": "Notes combine extracted syllabus/question bank content with clearly labeled [AI-Generated] explanations.",
  "topics": [
    {
      "topicName": "Topic Name",
      "importance": "High|Medium|Low",
      "definition": "Clear definition",
      "explanation": "Explanation clearly marking [AI-Generated] supplements",
      "keyPoints": ["Point 1", "Point 2"],
      "diagramHint": "Simple ASCII/flow diagram or formula"
    }
  ],
  "importantQuestions": ["Question 1", "Question 2"],
  "summary": "Short module revision summary"
}
`;

  try {
    let rawLlm = await callGeminiJson(prompt);
    let provider = "gemini";

    if (!rawLlm) {
      rawLlm = await callOpenAiJson(prompt);
      provider = "openai";
    }

    if (rawLlm) {
      const parsed = parseJsonFromLlm(rawLlm);
      if (parsed && Array.isArray(parsed.topics)) {
        parsed.generatedBy = provider;
        res.json(parsed);
        return;
      }
    }
  } catch {
    // Fall back gracefully to structured local notes
  }

  res.json(fallbackRevisionNotes(payload));
});

app.use("/css", express.static(path.join(BASE_DIR, "css")));
app.use("/js", express.static(path.join(BASE_DIR, "js")));

app.get("/", (_req: Request, res: Response) => {
  res.sendFile(path.join(BASE_DIR, "index.html"));
});

app.get("/index.html", (_req: Request, res: Response) => {
  res.sendFile(path.join(BASE_DIR, "index.html"));
});

app.get("/login.html", (_req: Request, res: Response) => {
  res.sendFile(path.join(BASE_DIR, "login.html"));
});

const port = Number(process.env.PORT || 3000);
app.listen(port, "0.0.0.0", () => {
  console.log(`StudySpace server running at http://0.0.0.0:${port}`);
});
