"""
StudySpace – Secure Backend Server
Serves the frontend static files and proxies AI requests (Gemini / OpenAI)
so API keys remain strictly on the server. Includes a deterministic fallback
parser when no external AI key is configured.
"""

import http.server
import json
import os
import re
import socketserver
import urllib.error
import urllib.request
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent


def load_env_file():
    env_path = BASE_DIR / ".env"
    if not env_path.exists():
        return
    for raw_line in env_path.read_text(encoding="utf-8").splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, val = line.split("=", 1)
        key = key.strip()
        val = val.strip().strip('"').strip("'")
        if key and key not in os.environ:
            os.environ[key] = val


load_env_file()


def call_gemini_json(prompt_text, images_b64=None):
    api_key = os.environ.get("GEMINI_API_KEY", "").strip()
    if not api_key:
        return None

    model = os.environ.get("GEMINI_MODEL", "gemini-4-hydrogen").strip()
    url = "https://generativelanguage.googleapis.com/v1/interactions"

    if images_b64:
        parts = [{"type": "text", "text": prompt_text}]
        for img_b64 in images_b64[:6]:
            clean_b64 = img_b64.split(",", 1)[-1]
            parts.append({
                "type": "image",
                "data": clean_b64,
                "mime_type": "image/jpeg",
            })
        payload_input = parts
    else:
        payload_input = prompt_text

    body = json.dumps({
        "model": model,
        "input": payload_input,
        "store": False,
    }).encode("utf-8")

    req = urllib.request.Request(
        url,
        data=body,
        headers={
            "Content-Type": "application/json",
            "x-goog-api-key": api_key,
        },
        method="POST",
    )

    with urllib.request.urlopen(req, timeout=60) as resp:
        data = json.loads(resp.read().decode("utf-8"))

    # Extract text from Interactions API response steps
    text_chunks = []
    for step in data.get("steps", []):
        if step.get("type") == "model_output":
            for item in step.get("content", []):
                if item.get("type") == "text" and item.get("text"):
                    text_chunks.append(item["text"])
    return "\n".join(text_chunks).strip()


def call_openai_json(prompt_text):
    api_key = os.environ.get("OPENAI_API_KEY", "").strip()
    if not api_key:
        return None

    model = os.environ.get("OPENAI_MODEL", "gpt-4o-mini").strip()
    body = json.dumps({
        "model": model,
        "messages": [
            {"role": "system", "content": "You are a precise academic syllabus parser and study assistant. Return only valid JSON when asked for JSON."},
            {"role": "user", "content": prompt_text},
        ],
        "temperature": 0.2,
    }).encode("utf-8")

    req = urllib.request.Request(
        "https://api.openai.com/v1/chat/completions",
        data=body,
        headers={
            "Content-Type": "application/json",
            "Authorization": f"Bearer {api_key}",
        },
        method="POST",
    )

    with urllib.request.urlopen(req, timeout=60) as resp:
        data = json.loads(resp.read().decode("utf-8"))

    choices = data.get("choices", [])
    if choices:
        return choices[0].get("message", {}).get("content", "").strip()
    return None


def parse_json_from_llm(raw_text):
    if not raw_text:
        return None
    cleaned = raw_text.strip()
    fenced = re.search(r"```(?:json)?\s*([\s\S]*?)```", cleaned)
    if fenced:
        cleaned = fenced.group(1).strip()
    start = cleaned.find("{")
    end = cleaned.rfind("}")
    if start != -1 and end != -1 and end > start:
        cleaned = cleaned[start:end + 1]
    return json.loads(cleaned)


MAX_MAIN_TOPICS_PER_MODULE = 20


def cap_and_condense_modules(modules, max_topics=MAX_MAIN_TOPICS_PER_MODULE):
    """Ensure every module contains at most 20 main topics, folding overflow into subtopics/context."""
    cleaned_modules = []
    for mod in modules or []:
        topics = list(mod.get("topics") or [])
        if len(topics) > max_topics:
            kept = topics[:max_topics]
            overflow = topics[max_topics:]
            for idx, extra in enumerate(overflow):
                target = kept[idx % max_topics]
                subs = list(target.get("subtopics") or [])
                extra_name = (extra.get("name") or "").strip()
                if extra_name and extra_name not in subs and len(subs) < 12:
                    subs.append(extra_name)
                for es in extra.get("subtopics") or []:
                    if es not in subs and len(subs) < 12:
                        subs.append(es)
                target["subtopics"] = subs
                if extra.get("syllabusContext"):
                    prev_ctx = target.get("syllabusContext") or ""
                    if extra["syllabusContext"] not in prev_ctx:
                        target["syllabusContext"] = (prev_ctx + "; " + extra["syllabusContext"]).strip("; ")[:350]
            topics = kept
        cleaned_modules.append({
            **mod,
            "topics": topics[:max_topics],
        })
    return cleaned_modules


def clean_question_topic_phrase(q_text):
    """Distill a clean, concise exam topic name from a full question sentence."""
    text = re.sub(r"\s+", " ", q_text or "").strip()
    # Strip any inline table taxonomy / rubric columns
    text = re.split(r"\s+(?:Understand|Remember|Apply|Analyze|Evaluate|Create)\s+(?:Learner|The\s+learner|Learners)\b", text, maxsplit=1, flags=re.I)[0].strip()
    text = re.sub(r"\s+\b(?:Understand|Remember|Apply|Analyze)\b\s*$", "", text, flags=re.I).strip()

    # Fix common syllabus/QB typos
    text = re.sub(r"\btropic\s+levels?\b", "trophic levels", text, flags=re.I)
    text = re.sub(r"\bphosphorous\b", "phosphorus", text, flags=re.I)
    text = re.sub(r"\beco\s+system\b", "ecosystem", text, flags=re.I)
    text = re.sub(r"\brain\s+harvesting(\s+plant)?\b", "rainwater harvesting", text, flags=re.I)

    # Keep first sentence without breaking on numbered items like "1. Single channel"
    first_part = re.split(r"(?:\?|\.(?<!\b\d\.))\s+", text)[0].strip(" ?.!,;:")
    if len(first_part) >= 12:
        text = first_part

    # Strip common leading question verbs/phrases iteratively
    lead_patterns = [
        r"^(?:q\.?\s*\d+[.:)]?|\d+[.)]|\(\d+\))\s*",
        r"^(?:explain|discuss|describe|define|list|enumerate|mention|state|name|relate|classify|compare|differentiate|write|give|how\s+can|how\s+does|how\s+do|why\s+are|why\s+is|what\s+are|what\s+is|what\s+services\s+do|what\s+kind\s+of|what\s+adverse\s+effects\s+can)\s+",
        r"^(?:briefly|in\s+detail|about|out|all|among|between|the\s+main|the\s+major|the\s+various|the\s+different|the\s+meaning\s+of|meant\s+by|a\s+short\s+note\s+on|a\s+note\s+on|short\s+notes\s+on|any\s+\w+\s+reasons\s+(?:that\s+)?why\s+should\s+we)\s+",
        r"^(?:the|an|a)\s+",
    ]
    for _ in range(4):
        prev = text
        for pat in lead_patterns:
            text = re.sub(pat, "", text, flags=re.I).strip()
        if text == prev:
            break

    # Clean numbered sub-items inside phrase (e.g. "1. Single channel ... 2. Y shaped ..." -> "Single channel ... and Y shaped ...")
    text = re.sub(r"^\d+\.\s*", "", text)
    text = re.sub(r"\s+\d+\.\s*", " and ", text)

    # Strip common trailing filler phrases
    trail_patterns = [
        r"\s+with\s+(?:the\s+help\s+of\s+a\s+diagram|relevant\s+examples?|practical\s+examples?|examples?|neat\s+diagram).*$",
        r"\s+and\s+(?:briefly\s+)?(?:describe|explain|discuss|give|write|show\s+why)\b.*$",
        r"\s+in\s+(?:today'?s\s+scenario|this\s+regard|detail|brief).*$",
    ]
    for pat in trail_patterns:
        text = re.sub(pat, "", text, flags=re.I).strip(" ?.!,;:")

    if not text or len(text) < 3:
        return "Core Topic"

    return text[0].upper() + text[1:]


def topic_similarity_key(name):
    """Normalized keyword key to merge repeated questions on the same main topic."""
    stop = {
        "in", "an", "a", "the", "of", "and", "or", "on", "to", "for", "from", "with",
        "by", "its", "their", "are", "is", "how", "what", "why", "different", "types",
        "major", "various", "ecosystem", "ecosystems", "environment", "environmental"
    }
    words = [w for w in re.findall(r"[a-z0-9]+", name.lower()) if len(w) > 2]
    core = [w.rstrip("s") for w in words if w not in stop]
    if not core:
        core = [w.rstrip("s") for w in words]
    return " ".join(sorted(set(core))[:4])


def parse_question_bank_document(lines, subject_name, course_code):
    """
    Table-aware parser for college Question Bank PDFs (e.g., IARE Part A/B/C tables).
    Reconstructs multi-line wrapped questions, filters rubric/taxonomy columns,
    and distills up to 20 clean main exam topics per module ranked by frequency.
    """
    module_only_re = re.compile(r"^(?:module|unit|chapter)\s*[-:]?\s*([0-9ivx]+)\b[:.\-\s]*(.*)$", re.I)
    part_re = re.compile(r"^PART\s+([A-C])\b(.*)$", re.I)
    row_start_re = re.compile(r"^(\d{1,2})(?:\s+(.*))?$")
    taxonomy_re = re.compile(r"^(?:Understand|Remember|Apply|Analyze|Evaluate|Create)\b", re.I)
    rubric_re = re.compile(r"^(?:Learner\s+to\s+recal+|The\s+learner\s+|Learners\s+|CO\s*\d+|Page\s+\d+|Q\.?\s*No\b|Course\s+Coordinator|HOD\b)", re.I)

    modules_raw = []
    current_mod = None
    current_part = "A"
    collecting_q = False
    q_buffer = []
    in_rubric = False

    def flush_question():
        nonlocal collecting_q, q_buffer, in_rubric
        if not q_buffer or current_mod is None:
            q_buffer = []
            collecting_q = False
            in_rubric = False
            return
        full_q = re.sub(r"\s+", " ", " ".join(q_buffer)).strip()
        # Strip inline taxonomy/rubric columns if PDF.js put them on the same line
        full_q = re.split(r"\s+(?:Understand|Remember|Apply|Analyze|Evaluate|Create)\b", full_q, maxsplit=1, flags=re.I)[0].strip()
        q_buffer = []
        collecting_q = False
        in_rubric = False
        if len(full_q) < 10:
            return
        marks = "10M" if current_part == "B" else ("3M" if current_part == "C" else "5M")
        current_mod["questions"].append({
            "question": full_q,
            "part": current_part,
            "marks": marks,
        })

    i = 0
    while i < len(lines):
        ln = lines[i]

        # Module header (handles "MODULE I" followed on next line by "ECOSYSTEMS")
        m_mod = module_only_re.match(ln)
        if m_mod:
            flush_question()
            num = m_mod.group(1).upper()
            title_part = m_mod.group(2).strip(" :-")
            if not title_part and i + 1 < len(lines):
                nxt = lines[i + 1]
                if not part_re.match(nxt) and not row_start_re.match(nxt) and not rubric_re.match(nxt) and len(nxt) < 80:
                    title_part = nxt.strip(" :-").title()
                    i += 1
            mod_name = f"Module {num}" + (f": {title_part.title() if title_part.isupper() else title_part}" if title_part else "")
            current_mod = {"name": mod_name[:120], "questions": [], "rawLines": [ln]}
            modules_raw.append(current_mod)
            i += 1
            continue

        if current_mod is None:
            i += 1
            continue

        m_part = part_re.match(ln)
        if m_part:
            flush_question()
            current_part = m_part.group(1).upper()
            i += 1
            continue

        # End of question column when taxonomy or rubric cell begins
        if taxonomy_re.match(ln):
            flush_question()
            in_rubric = True
            i += 1
            continue

        if rubric_re.match(ln):
            if collecting_q:
                flush_question()
            in_rubric = True
            i += 1
            continue

        # Numbered table row start (e.g. "1 Explain energy flow..." or "1" on its own line)
        m_row = row_start_re.match(ln)
        if m_row:
            num_val = int(m_row.group(1))
            rest = (m_row.group(2) or "").strip()
            # Ensure standalone numbers are table S.No (1..30) and not "1. Single channel..." inside a question
            if 1 <= num_val <= 30 and (not collecting_q or in_rubric or (rest and rest[0].isupper())):
                flush_question()
                collecting_q = True
                in_rubric = False
                if rest:
                    q_buffer.append(rest)
                i += 1
                continue

        if collecting_q and not in_rubric:
            q_buffer.append(ln)

        i += 1

    flush_question()

    # Distill up to 20 clean main topics per module + collect clean questions
    final_modules = []
    all_questions = []

    for mod in modules_raw:
        topic_buckets = []
        for q in mod["questions"]:
            clean_topic = clean_question_topic_phrase(q["question"])
            key = topic_similarity_key(clean_topic)
            matched = next((b for b in topic_buckets if b["key"] == key and key), None)
            if matched:
                matched["count"] += 1
                if q["part"] == "B":
                    matched["hasLong"] = True
                if q["question"] not in matched["subquestions"]:
                    matched["subquestions"].append(q["question"])
            else:
                topic_buckets.append({
                    "key": key,
                    "name": clean_topic[:110],
                    "count": 1,
                    "hasLong": q["part"] == "B",
                    "subquestions": [q["question"]],
                })

            all_questions.append({
                "question": q["question"],
                "moduleName": mod["name"],
                "topicName": matched["name"] if matched else clean_topic[:110],
                "marks": q["marks"],
            })

        # Rank most frequently asked / Part B exam topics first, keep up to 20 main topics
        topic_buckets.sort(key=lambda b: (b["count"], b["hasLong"]), reverse=True)
        kept_buckets = topic_buckets[:MAX_MAIN_TOPICS_PER_MODULE]

        topics_out = []
        for b in kept_buckets:
            importance = "High" if (b["count"] >= 2 or b["hasLong"]) else "Medium"
            topics_out.append({
                "name": b["name"],
                "subtopics": [clean_question_topic_phrase(sq)[:80] for sq in b["subquestions"][1:5]],
                "importance": importance,
                "syllabusContext": f"Exam questions ({b['count']} in Question Bank): " + " | ".join(b["subquestions"][:3])[:280],
            })

        final_modules.append({
            "name": mod["name"],
            "topics": topics_out,
            "rawExcerpt": "\n".join(q["question"] for q in mod["questions"][:10]),
        })

    return {
        "subject": subject_name,
        "courseCode": course_code,
        "modules": final_modules,
        "questions": all_questions[:150],
        "extractionSource": "question-bank-parser",
        "notice": (
            f"Distilled up to 20 main exam topics per module and {len(all_questions)} questions from your Question Bank PDF. "
            "Add GEMINI_API_KEY in .env for AI-synthesized topic grouping."
        ),
    }


def fallback_extract_syllabus(text, filename="", doc_type="syllabus"):
    """
    Deterministic parser that extracts Subject -> Modules -> Topics -> Subtopics
    and Question Bank questions strictly from the provided document text.
    Never invents unrelated topics.
    """
    lines = [re.sub(r"\s+", " ", ln).strip() for ln in (text or "").splitlines()]
    lines = [ln for ln in lines if len(ln) > 1]

    # Infer subject name & course code from header lines or filename
    subject_name = ""
    course_code = ""
    for ln in lines[:25]:
        if not course_code:
            m_code = re.match(r"^(?:course\s+code|subject\s+code)\s*[:\-]?\s*([A-Z0-9\-]+)$", ln, re.I)
            if m_code:
                course_code = m_code.group(1).strip().upper()
        if not subject_name:
            m = re.match(r"^(?:subject|course(?:\s+name|\s+title)?)\s*[:\-]?\s*(.+)$", ln, re.I)
            if m and not re.match(r"^(?:coordinator|structure|objectives|outcomes|type|code)\b", m.group(1), re.I):
                subject_name = m.group(1).strip()
    if not subject_name:
        stem = Path(filename or "Uploaded Subject").stem
        subject_name = re.sub(r"[_\-]+", " ", stem).strip().title() or "Uploaded Subject"

    is_qb_table = (
        doc_type == "question_bank"
        or bool(re.search(r"\b(?:PART\s+[A-C]|Learner\s+to\s+recall|QUESTION\s+BANK)\b", text or "", re.I))
    )
    if is_qb_table:
        qb_result = parse_question_bank_document(lines, subject_name, course_code)
        if qb_result["modules"]:
            return qb_result

    module_pattern = re.compile(
        r"^(?:module|unit|chapter)\s*[-:]?\s*([0-9ivx]+)\b[:.\-\s]*(.*)$",
        re.I,
    )
    question_pattern = re.compile(
        r"^(?:q\.?\s*\d+[.:)]|\d+[.)]\s+(?:explain|define|compare|differentiate|write|what|state|describe|derive|discuss|list|how|why)|explain\b|define\b|compare\b|differentiate\b|write\s+short\s+notes\b|what\s+is\b|state\s+and\s+prove\b)",
        re.I,
    )

    modules = []
    questions = []
    current_module = None

    i = 0
    while i < len(lines):
        ln = lines[i]
        mod_match = module_pattern.match(ln)
        if mod_match:
            num = mod_match.group(1).upper()
            title_part = mod_match.group(2).strip(" :-")
            if not title_part and i + 1 < len(lines) and len(lines[i + 1]) < 80:
                title_part = lines[i + 1].strip(" :-")
                i += 1
            mod_title = f"Module {num}" + (f": {title_part}" if title_part else "")
            current_module = {
                "name": mod_title[:120],
                "topics": [],
                "rawExcerpt": ln,
            }
            modules.append(current_module)
            i += 1
            continue

        # Capture questions from question banks or explicit question lines
        is_question_line = (
            ("?" in ln or bool(question_pattern.match(ln)))
            and len(ln) > 12
        )
        if is_question_line or (doc_type == "question_bank" and len(ln) > 12 and re.match(r"^(?:q\.?\s*\d+|\d+[.)]|\(\d+\))", ln, re.I)):
            q_text = re.sub(r"^(?:q\.?\s*\d+[.:)]?|\d+[.)]|\(\d+\))\s*", "", ln, flags=re.I).strip()
            questions.append({
                "question": q_text,
                "moduleName": current_module["name"] if current_module else "General",
                "topicName": current_module["topics"][-1]["name"] if (current_module and current_module["topics"]) else "General",
                "marks": "5M" if len(q_text) < 110 else "10M",
            })
            i += 1
            continue

        # Extract main topics cleanly (prefer semicolons & colon-grouped headings; keep sub-items as subtopics)
        if current_module is not None:
            current_module["rawExcerpt"] += "\n" + ln
            clean_ln = re.sub(r"^[•\-*▪◦\d.)]+\s*", "", ln).strip()
            if not clean_ln or len(clean_ln) < 3:
                i += 1
                continue

            if ";" in clean_ln:
                parts = [p.strip(" .:-") for p in clean_ln.split(";") if len(p.strip()) >= 3]
            else:
                parts = [clean_ln]

            for part in parts:
                if ":" in part and len(part.split(":", 1)[1].strip()) > 3:
                    topic_name, sub_str = part.split(":", 1)
                    subtopics = [s.strip() for s in re.split(r"[,/]", sub_str) if len(s.strip()) >= 2]
                elif "(" in part and ")" in part:
                    m_paren = re.match(r"^([^(]+)\(([^)]+)\)(.*)$", part)
                    if m_paren:
                        topic_name = (m_paren.group(1) + " " + m_paren.group(3)).strip()
                        subtopics = [s.strip() for s in re.split(r"[,/;]", m_paren.group(2)) if len(s.strip()) >= 2]
                    else:
                        topic_name = part
                        subtopics = []
                else:
                    topic_name = part
                    subtopics = []

                topic_name = topic_name.strip(" .:-")
                if len(topic_name) >= 3 and not any(t["name"].lower() == topic_name.lower() for t in current_module["topics"]):
                    current_module["topics"].append({
                        "name": topic_name[:120],
                        "subtopics": subtopics[:10],
                        "importance": "High" if re.search(r"important|core|fundamental|algorithm|normal|sql|process|deadlock|tree|graph", topic_name, re.I) else "Medium",
                        "syllabusContext": clean_ln[:280],
                    })
        i += 1

    # If document had no explicit Module/Unit headings, group lines cleanly into Module 1
    if not modules and lines:
        topics = []
        for ln in lines:
            clean_ln = re.sub(r"^[•\-*▪◦\d.)]+\s*", "", ln).strip()
            if len(clean_ln) < 4 or clean_ln.lower() == subject_name.lower():
                continue
            if doc_type == "question_bank" and ("?" in clean_ln or question_pattern.match(clean_ln)):
                continue
            for part in ([p.strip() for p in clean_ln.split(";")] if ";" in clean_ln else [clean_ln]):
                if len(part) >= 4 and len(topics) < MAX_MAIN_TOPICS_PER_MODULE:
                    topics.append({
                        "name": part[:120],
                        "subtopics": [],
                        "importance": "Medium",
                        "syllabusContext": clean_ln[:280],
                    })
        if topics:
            modules.append({
                "name": "Module 1: Main Topics",
                "topics": topics,
                "rawExcerpt": "\n".join(lines[:30]),
            })

    modules = cap_and_condense_modules(modules, MAX_MAIN_TOPICS_PER_MODULE)

    return {
        "subject": subject_name,
        "courseCode": course_code,
        "modules": modules,
        "questions": questions[:120],
        "extractionSource": "local-parser",
        "notice": (
            "Extracted up to 20 main topics per module from your uploaded PDF text. "
            "Add GEMINI_API_KEY or OPENAI_API_KEY in .env for AI-enhanced extraction and scanned PDF OCR."
        ),
    }


def fallback_revision_notes(payload):
    subject = payload.get("subjectName", "Subject")
    module_name = payload.get("moduleName", "Module")
    mode = payload.get("mode", "quick")
    topics = payload.get("topics", [])
    questions = payload.get("questions", [])
    excerpt = payload.get("syllabusExcerpt", "")

    topic_notes = []
    for idx, t in enumerate(topics, start=1):
        name = t.get("name", f"Topic {idx}")
        subs = t.get("subtopics", [])
        ctx = t.get("syllabusContext", "")
        importance = t.get("importance", "Medium")

        if mode == "detailed":
            explanation = (
                f"From uploaded syllabus: {ctx}. " if ctx else ""
            ) + (
                f"[AI-Generated Supplementary Note] {name} is a {importance.lower()}-importance concept in {module_name}. "
                f"Focus on core definitions, working steps, real-world use cases, and neat block diagrams for 5-mark and 10-mark university answers."
            )
            key_points = [
                f"Definition and purpose of {name}.",
                f"Key subtopics to cover: {', '.join(subs)}." if subs else f"Core mechanism and workflow of {name}.",
                "Common exam comparison points, advantages, and limitations.",
            ]
        else:
            explanation = (
                (f"Syllabus reference: {ctx}. " if ctx else "")
                + f"[AI-Generated Quick Summary] Key concept for {name} ({importance} importance)."
            )
            key_points = [
                f"Subtopics: {', '.join(subs)}" if subs else f"Core definition & steps of {name}",
                "Draw a neat labeled diagram for quick marks.",
            ]

        topic_notes.append({
            "topicName": name,
            "importance": importance,
            "definition": f"{name}: Core academic topic under {module_name} ({subject}).",
            "explanation": explanation,
            "keyPoints": key_points,
            "diagramHint": f"[Concept Flow] Input -> {name} Processing -> Output / Result",
        })

    return {
        "subjectName": subject,
        "moduleName": module_name,
        "mode": mode,
        "generatedBy": "local-structured",
        "disclaimer": (
            "Includes topics & questions extracted from your uploaded documents. "
            "Supplementary explanations are clearly marked [AI-Generated]."
        ),
        "topics": topic_notes,
        "importantQuestions": [q.get("question", "") for q in questions[:12] if q.get("question")],
        "summary": (
            f"Revision checklist for {module_name} ({subject}): Review all {len(topic_notes)} topics, "
            f"practice labeled diagrams, and solve the {len(questions)} extracted question bank items."
            + (f" Syllabus scope: {excerpt[:180]}..." if excerpt else "")
        ),
    }


class StudySpaceHandler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(BASE_DIR), **kwargs)

    def send_json(self, status_code, payload):
        raw = json.dumps(payload).encode("utf-8")
        self.send_response(status_code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(raw)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(raw)

    def read_json_body(self):
        length = int(self.headers.get("Content-Length", "0"))
        if length <= 0:
            return {}
        raw = self.rfile.read(length)
        return json.loads(raw.decode("utf-8"))

    def do_GET(self):
        if self.path == "/api/health":
            has_gemini = bool(os.environ.get("GEMINI_API_KEY", "").strip())
            has_openai = bool(os.environ.get("OPENAI_API_KEY", "").strip())
            self.send_json(200, {
                "ok": True,
                "aiConfigured": has_gemini or has_openai,
                "provider": "gemini" if has_gemini else ("openai" if has_openai else "local-parser"),
            })
            return
        super().do_GET()

    def do_POST(self):
        if self.path == "/api/ai/extract-syllabus":
            self.handle_extract_syllabus()
            return
        if self.path == "/api/ai/revision-notes":
            self.handle_revision_notes()
            return
        self.send_json(404, {"error": "Unknown API endpoint"})

    def handle_extract_syllabus(self):
        try:
            payload = self.read_json_body()
        except Exception:
            self.send_json(400, {"error": "Invalid JSON body"})
            return

        text = payload.get("text", "")
        filename = payload.get("filename", "document.pdf")
        doc_type = payload.get("docType", "syllabus")
        images_b64 = payload.get("pageImages", [])

        if not text.strip() and not images_b64:
            self.send_json(400, {"error": "No PDF text or scanned page images were provided."})
            return

        prompt = f"""Extract the academic structure strictly from the uploaded {doc_type} document below.
Do NOT invent topics that do not appear in the document.
IMPORTANT:
- Keep ONLY clean, concise MAIN exam topics per module (up to 20 main topics maximum per module—never more than 20 topics in any module).
- If this is a Question Bank PDF with repeated/table questions, distill clean concise topic names (e.g., "Energy flow in an ecosystem", "Food chain and food web", "Ecological pyramids") and rank repeated or long-answer topics as "High" importance, while also returning the full cleaned questions list.
- Group detailed sub-concepts under each main topic's "subtopics" array and "syllabusContext" so when the student clicks Start Learning, all sub-details are taught deeply.
Document filename: {filename}

Return ONLY valid JSON matching this exact structure:
{{
  "subject": "Exact Subject Name",
  "courseCode": "Course Code if present else empty string",
  "modules": [
    {{
      "name": "Module I: Module Title",
      "rawExcerpt": "short verbatim excerpt from document",
      "topics": [
        {{
          "name": "Concise Main Topic Name (max 20 per module)",
          "subtopics": ["Subtopic 1", "Subtopic 2"],
          "importance": "High" | "Medium" | "Low",
          "syllabusContext": "Relevant syllabus phrase or exam context for this topic"
        }}
      ]
    }}
  ],
  "questions": [
    {{
      "question": "Exact question text from document",
      "moduleName": "Matching module name or General",
      "topicName": "Matching main topic name",
      "marks": "5M"
    }}
  ]
}}

Document Text:
{text[:30000]}
"""

        try:
            raw_llm = call_gemini_json(prompt, images_b64 if (len(text.strip()) < 150 and images_b64) else None)
            provider = "gemini"
            if raw_llm is None:
                raw_llm = call_openai_json(prompt)
                provider = "openai"

            if raw_llm:
                parsed = parse_json_from_llm(raw_llm)
                if parsed and isinstance(parsed.get("modules"), list):
                    parsed["modules"] = cap_and_condense_modules(parsed["modules"], MAX_MAIN_TOPICS_PER_MODULE)
                    parsed["extractionSource"] = provider
                    parsed["notice"] = f"Extracted up to 20 main topics per module using {provider.upper()} AI."
                    self.send_json(200, parsed)
                    return
        except Exception as exc:
            # Fall back gracefully to deterministic parser with diagnostic notice
            result = fallback_extract_syllabus(text, filename, doc_type)
            result["notice"] = f"AI API unavailable ({exc}); used built-in document parser instead."
            self.send_json(200, result)
            return

        result = fallback_extract_syllabus(text, filename, doc_type)
        self.send_json(200, result)

    def handle_revision_notes(self):
        try:
            payload = self.read_json_body()
        except Exception:
            self.send_json(400, {"error": "Invalid JSON body"})
            return

        subject = payload.get("subjectName", "Subject")
        module_name = payload.get("moduleName", "Module")
        mode = payload.get("mode", "quick")
        topics = payload.get("topics", [])
        questions = payload.get("questions", [])
        excerpt = payload.get("syllabusExcerpt", "")

        detail_instruction = (
            "Provide concise, bullet-style last-minute revision notes."
            if mode == "quick"
            else "Provide thorough, exam-ready topic-wise notes with clear definitions, formulas/key points, and ASCII diagrams."
        )

        prompt = f"""You are a college professor preparing {mode} revision PDF notes for:
Subject: {subject}
Module: {module_name}
{detail_instruction}

Base notes strictly on these extracted topics and question bank items. Clearly tag any added explanations with "[AI-Generated]".

Topics: {json.dumps(topics)}
Question Bank Questions: {json.dumps(questions)}
Syllabus Excerpt: {excerpt[:6000]}

Return ONLY valid JSON:
{{
  "subjectName": "{subject}",
  "moduleName": "{module_name}",
  "mode": "{mode}",
  "disclaimer": "Notes combine extracted syllabus/question bank content with clearly labeled [AI-Generated] explanations.",
  "topics": [
    {{
      "topicName": "Topic Name",
      "importance": "High|Medium|Low",
      "definition": "Clear definition",
      "explanation": "Explanation clearly marking [AI-Generated] supplements",
      "keyPoints": ["Point 1", "Point 2"],
      "diagramHint": "Simple ASCII/flow diagram or formula"
    }}
  ],
  "importantQuestions": ["Question 1", "Question 2"],
  "summary": "Short module revision summary"
}}
"""

        try:
            raw_llm = call_gemini_json(prompt)
            provider = "gemini"
            if raw_llm is None:
                raw_llm = call_openai_json(prompt)
                provider = "openai"

            if raw_llm:
                parsed = parse_json_from_llm(raw_llm)
                if parsed and isinstance(parsed.get("topics"), list):
                    parsed["generatedBy"] = provider
                    self.send_json(200, parsed)
                    return
        except Exception:
            pass

        self.send_json(200, fallback_revision_notes(payload))


class ReusableTCPServer(socketserver.TCPServer):
    allow_reuse_address = True


if __name__ == "__main__":
    port = int(os.environ.get("PORT", "8000"))
    with ReusableTCPServer(("127.0.0.1", port), StudySpaceHandler) as httpd:
        print(f"StudySpace server running at http://127.0.0.1:{port}/login.html")
        try:
            httpd.serve_forever()
        except KeyboardInterrupt:
            print("\nShutting down StudySpace server.")
