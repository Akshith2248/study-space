"""
SemesterVerse – Secure Backend API (Vercel Serverless + Local Server compatible)
Handles:
- /api/health
- /api/fetch-url (safe external educational URL & PDF fetching)
- /api/ai/extract-material (multi-source syllabus, QB, and study material extraction)
- /api/ai/generate-content (module-wise Q&A, Topics, Revision, Important Questions)
"""

import base64
import html as html_lib
import ipaddress
import json
import os
import re
import socket
import urllib.error
import urllib.parse
import urllib.request
from http.server import BaseHTTPRequestHandler
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent.parent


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


def call_gemini(prompt_text, images_b64=None):
    api_key = os.environ.get("GEMINI_API_KEY", "").strip()
    if not api_key:
        return None
    model = os.environ.get("GEMINI_MODEL", "gemini-3.5-flash-lite").strip()
    timeout_sec = max(15, min(600, int(os.environ.get("GEMINI_TIMEOUT_SECONDS", "120") or 120)))
    url = "https://generativelanguage.googleapis.com/v1beta/interactions"

    if images_b64:
        parts = [{"type": "text", "text": prompt_text}]
        for img_b64 in images_b64[:8]:
            raw_val = img_b64.get("dataUrl", "") if isinstance(img_b64, dict) else str(img_b64)
            clean_b64 = raw_val.split(",", 1)[-1]
            if clean_b64:
                parts.append({"type": "image", "data": clean_b64, "mime_type": "image/jpeg"})
        payload_input = parts
    else:
        payload_input = prompt_text

    body = json.dumps({"model": model, "input": payload_input, "store": False}).encode("utf-8")
    req = urllib.request.Request(
        url,
        data=body,
        headers={"Content-Type": "application/json", "x-goog-api-key": api_key},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=timeout_sec) as resp:
        data = json.loads(resp.read().decode("utf-8"))

    chunks = []
    for step in data.get("steps", []):
        if step.get("type") == "model_output":
            for item in step.get("content", []):
                if item.get("type") == "text" and item.get("text"):
                    chunks.append(item["text"])
    if not chunks:
        for out in data.get("outputs", []):
            if out.get("type") == "text" and out.get("text"):
                chunks.append(out["text"])
    return "\n".join(chunks).strip()


def call_openai(prompt_text):
    api_key = os.environ.get("OPENAI_API_KEY", "").strip()
    if not api_key:
        return None
    model = os.environ.get("OPENAI_MODEL", "gpt-4o-mini").strip()
    timeout_sec = max(15, min(600, int(os.environ.get("GEMINI_TIMEOUT_SECONDS", "120") or 120)))
    body = json.dumps({
        "model": model,
        "messages": [
            {
                "role": "system",
                "content": (
                    "You are SemesterVerse AI, an accurate university professor and curriculum analyst. "
                    "Never invent syllabus modules, marks, or questions that are not grounded in the provided sources. "
                    "Always return valid JSON when JSON is requested."
                ),
            },
            {"role": "user", "content": prompt_text},
        ],
        "temperature": 0.2,
    }).encode("utf-8")
    req = urllib.request.Request(
        "https://api.openai.com/v1/chat/completions",
        data=body,
        headers={"Content-Type": "application/json", "Authorization": f"Bearer {api_key}"},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=timeout_sec) as resp:
        data = json.loads(resp.read().decode("utf-8"))
    choices = data.get("choices", [])
    return choices[0].get("message", {}).get("content", "").strip() if choices else None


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
        cleaned = cleaned[start : end + 1]
    return json.loads(cleaned)


def is_safe_public_url(url_str):
    try:
        parsed = urllib.parse.urlparse(url_str.strip())
    except Exception:
        return False, "Invalid URL format."
    if parsed.scheme not in ("http", "https") or not parsed.hostname:
        return False, "Only public http:// or https:// URLs are supported."
    host = parsed.hostname.lower()
    if host in ("localhost", "127.0.0.1", "0.0.0.0", "::1"):
        return False, "Local/internal hostnames are not allowed."
    try:
        infos = socket.getaddrinfo(host, None)
        for info in infos:
            ip = ipaddress.ip_address(info[4][0])
            if ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_reserved or ip.is_multicast:
                return False, "Private or internal network addresses cannot be fetched."
    except Exception:
        return False, "Could not resolve website hostname."
    return True, ""


def extract_readable_html_text(html_bytes, charset="utf-8"):
    raw = html_bytes.decode(charset, errors="replace")
    title_match = re.search(r"<title[^>]*>([\s\S]*?)</title>", raw, re.I)
    title = html_lib.unescape(re.sub(r"\s+", " ", title_match.group(1))).strip() if title_match else ""

    cleaned = re.sub(r"<(script|style|noscript|svg|nav|footer|header)[^>]*>[\s\S]*?</\1>", "\n", raw, flags=re.I)
    cleaned = re.sub(r"</?(?:h[1-6]|p|li|tr|div|br|section|article)[^>]*>", "\n", cleaned, flags=re.I)
    cleaned = re.sub(r"<[^>]+>", " ", cleaned)
    cleaned = html_lib.unescape(cleaned)

    lines = [re.sub(r"\s+", " ", ln).strip() for ln in cleaned.splitlines()]
    lines = [ln for ln in lines if len(ln) >= 3]
    return title, "\n".join(lines)


def handle_fetch_url(payload):
    url = (payload.get("url") or "").strip()
    ok, err_msg = is_safe_public_url(url)
    if not ok:
        return 400, {"ok": False, "error": err_msg}

    req = urllib.request.Request(
        url,
        headers={
            "User-Agent": "Mozilla/5.0 (compatible; SemesterVerse/1.0; +https://semesterverse.vercel.app)",
            "Accept": "text/html,application/pdf,text/plain;q=0.9,*/*;q=0.8",
        },
    )
    try:
        with urllib.request.urlopen(req, timeout=18) as resp:
            content_type = (resp.headers.get("Content-Type") or "").lower()
            raw_bytes = resp.read(8 * 1024 * 1024)  # 8 MB cap
    except urllib.error.HTTPError as he:
        return 422, {
            "ok": False,
            "error": f"Website returned HTTP {he.code}. The page may be restricted, require login, or block automated access. Please download the file and upload it from your device.",
        }
    except Exception as exc:
        return 422, {
            "ok": False,
            "error": f"Could not reach URL ({exc}). Please verify the link is publicly accessible or upload the file directly.",
        }

    if "application/pdf" in content_type or url.lower().split("?")[0].endswith(".pdf"):
        b64_pdf = base64.b64encode(raw_bytes).decode("ascii")
        filename = Path(urllib.parse.urlparse(url).path).name or "linked_material.pdf"
        return 200, {
            "ok": True,
            "kind": "pdf",
            "filename": filename,
            "pdfBase64": b64_pdf,
            "sourceUrl": url,
        }

    if "text/plain" in content_type:
        text = raw_bytes.decode("utf-8", errors="replace").strip()
        if len(text) < 40:
            return 422, {"ok": False, "error": "The linked text resource had insufficient readable content."}
        return 200, {
            "ok": True,
            "kind": "text",
            "title": Path(urllib.parse.urlparse(url).path).name or "Web Text",
            "text": text[:60000],
            "sourceUrl": url,
        }

    if "text/html" in content_type or b"<html" in raw_bytes[:512].lower():
        title, text = extract_readable_html_text(raw_bytes)
        if len(text) < 80:
            return 422, {
                "ok": False,
                "error": "This webpage appears to require JavaScript rendering or login and returned too little readable text. Please copy/export as PDF or upload from your device.",
            }
        return 200, {
            "ok": True,
            "kind": "html",
            "title": title or urllib.parse.urlparse(url).hostname,
            "text": text[:60000],
            "sourceUrl": url,
        }

    return 422, {
        "ok": False,
        "error": f"Unsupported content type ({content_type or 'unknown'}). Supported URLs: public HTML pages, plain text, or direct PDF links.",
    }


# ---------------- Deterministic Extraction & Question Bank Parser ----------------
def clean_question_topic_phrase(q_text):
    text = re.sub(r"\s+", " ", q_text or "").strip()
    text = re.split(
        r"\s+(?:Understand|Remember|Apply|Analyze|Evaluate|Create)\s+(?:Learner|The\s+learner|Learners)\b",
        text,
        maxsplit=1,
        flags=re.I,
    )[0].strip()
    text = re.sub(r"\s+\b(?:Understand|Remember|Apply|Analyze)\b\s*$", "", text, flags=re.I).strip()
    text = re.sub(r"\btropic\s+levels?\b", "trophic levels", text, flags=re.I)
    text = re.sub(r"\bphosphorous\b", "phosphorus", text, flags=re.I)
    text = re.sub(r"\beco\s+system\b", "ecosystem", text, flags=re.I)
    text = re.sub(r"\brain\s+harvesting(\s+plant)?\b", "rainwater harvesting", text, flags=re.I)

    first_part = re.split(r"(?:\?|\.(?<!\b\d\.))\s+", text)[0].strip(" ?.!,;:")
    if len(first_part) >= 12:
        text = first_part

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

    text = re.sub(r"^\d+\.\s*", "", text)
    text = re.sub(r"\s+\d+\.\s*", " and ", text)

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


def question_dedupe_key(q_text):
    syn = {
        "properties": "characteristic",
        "characteristics": "characteristic",
        "features": "characteristic",
        "attributes": "characteristic",
        "merits": "advantage",
        "advantages": "advantage",
        "benefits": "advantage",
        "demerits": "disadvantage",
        "disadvantages": "disadvantage",
        "limitations": "disadvantage",
        "drawbacks": "disadvantage",
        "uses": "application",
        "applications": "application",
        "compare": "difference",
        "differentiate": "difference",
        "distinguish": "difference",
        "differences": "difference",
        "working": "operation",
        "functioning": "operation",
        "operations": "operation",
    }
    stop = {
        "the", "a", "an", "in", "of", "and", "or", "to", "for", "with", "explain", "define",
        "discuss", "describe", "what", "are", "is", "how", "why", "briefly", "detail", "write",
        "short", "note", "notes", "about", "its", "their", "give", "examples", "example", "diagram",
        "important", "main", "various", "different"
    }
    raw_words = [w.rstrip("s") for w in re.findall(r"[a-z0-9]+", (q_text or "").lower()) if len(w) > 2]
    norm_words = [syn.get(w, syn.get(w + "s", w)) for w in raw_words]
    core = [w for w in norm_words if w not in stop]
    return " ".join(sorted(set(core))[:7])


def normalize_roman_or_int(token):
    romans = {"I": 1, "II": 2, "III": 3, "IV": 4, "V": 5, "VI": 6, "VII": 7, "VIII": 8}
    t = str(token or "").strip().upper()
    if t in romans:
        return romans[t]
    try:
        return int(t)
    except ValueError:
        return 1


def assess_question_completeness(q_text, page_has_diagram=False):
    clean = re.sub(r"[\(\[]\s*\d{1,2}\s*(?:M|marks?)\s*[\)\]]", "", str(q_text or ""), flags=re.I).strip()
    clean_stripped = clean.rstrip(" .:,;-")
    words = clean_stripped.split()

    if len(clean_stripped) < 15 or len(words) < 3:
        return True, "Extracted question is very short or truncated; verify complete wording from PDF."

    if clean_stripped.count("(") > clean_stripped.count(")") or clean_stripped.count("[") > clean_stripped.count("]"):
        return True, "Question has an unclosed bracket or parenthesis; verify full wording across PDF lines/pages."

    dangling_tail = re.search(
        r"\b(of|on|in|for|to|at|by|from|with|using|into|and|or|the|a|an|between|among|following|merge|given|below|shown|various|several|different|respective|asymptotic|priori|posteriori)\s*$",
        clean_stripped,
        re.I,
    )
    if dangling_tail and not clean.rstrip().endswith("?"):
        tok = dangling_tail.group(1)
        return True, f"Question appears cut off at trailing '{tok}'. Verify continuation lines or page break from PDF."

    if re.search(r"\b(?:distinguish|differentiate|compare)\s+between\b", clean_stripped, re.I) and not re.search(r"\b(?:and|vs\.?|versus)\b|&", clean_stripped, re.I):
        return True, "Comparison question is missing the second concept ('... and ...'). Verify full wording from PDF."

    asks_following = re.search(r"\b(?:the\s+following|given\s+below|as\s+shown|solve\s+these|following\s+recurrence|following\s+data)\b", clean_stripped, re.I)
    has_payload = bool(re.search(r"(?:=|\d+\s*,\s*\d+|\{\s*\d+|->|\([a-z]\))", clean_stripped, re.I))
    if asks_following and not has_payload:
        if page_has_diagram:
            return True, "References data/diagram on PDF page — verify or complete missing expression/figure."
        return True, "References 'the following' / 'given below' without extracted expression or data."

    if re.search(r"\b(?:diagram|figure|graph\s+given|tree\s+shown)\b", clean_stripped, re.I) and page_has_diagram:
        return True, "Question references a diagram/image on the PDF page; verify visual details before generating."

    return False, ""


def official_marks_for_part(part_name):
    p = str(part_name or "Part B").strip().upper()
    if "PART C" in p:
        return "2M"
    return "5M"


def is_semesterverse_generated_pdf(text):
    sample = (text or "")[:1500]
    return bool(
        re.search(r"SemesterVerse\s+Academic\s+Preparation\s+System", sample, re.I)
        or (re.search(r"\bSEMESTERVERSE\b", sample) and re.search(r"QUESTION\s*&\s*ANSWERS", sample, re.I))
    )


def extract_academic_structure_fallback(sources):
    """
    Multi-document deterministic analyzer that merges Syllabus, Question Bank,
    and Study Material texts strictly from the uploaded sources without inventing modules.
    """
    combined_subject = ""
    combined_code = ""
    modules_by_num = {}
    all_questions = []
    seen_q_keys = {}
    formulas = []
    algorithms = []
    diagrams = []
    duplicate_files = []
    seen_hashes = set()

    module_re = re.compile(r"^(?:module|unit|chapter)\s*[-:]?\s*([0-9ivx]+)\b[:.\-\s]*(.*)$", re.I)
    part_re = re.compile(r"^(?:PART|SECTION)\s*[-–—:.]?\s*([A-C])\b(.*)$", re.I)
    inline_part_re = re.compile(r"[\(\[]\s*Part\s*[-:]?\s*([A-C])\s*[\)\]]", re.I)
    row_re = re.compile(r"^(?:Q\.?\s*)?(\d{1,2}(?:\s*\([a-z]\)|[a-z])?)(?:[.)]\s*|\s+|$)(.*)$", re.I)
    tax_re = re.compile(r"^(?:Understand|Remember|Apply|Analyze|Evaluate|Create)\b", re.I)
    rub_re = re.compile(r"^(?:Learner\s+to\s+recal+|The\s+learner\s+|Learners\s+)", re.I)
    skip_header_re = re.compile(r"^(?:CO\s*\d+|Q\.?\s*No\.?\b|S\.?\s*No\.?\b|Question(?:s)?\s+(?:Taxonomy|BTL|CO|Marks)|Course\s+Coordinator|HOD\b|Page\s+\d+(?:\s+of\s+\d+)?$)", re.I)
    page_re = re.compile(r"^(?:===\s*Page\s*(\d+)\s*===|Page\s+(\d+))$", re.I)

    def get_or_create_mod(mod_num, mod_title):
        if mod_num not in modules_by_num:
            clean_title = mod_title.strip(" :-")
            if clean_title.isupper():
                clean_title = clean_title.title()
            modules_by_num[mod_num] = {
                "moduleNumber": mod_num,
                "name": f"Module {mod_num}" + (f": {clean_title}" if clean_title else ""),
                "title": clean_title or f"Module {mod_num}",
                "topics": [],
                "formulas": [],
                "algorithms": [],
                "diagrams": [],
                "rawExcerpts": [],
            }
        else:
            if mod_title and modules_by_num[mod_num]["title"].startswith("Module "):
                clean_title = mod_title.strip(" :-")
                if clean_title.isupper():
                    clean_title = clean_title.title()
                modules_by_num[mod_num]["title"] = clean_title
                modules_by_num[mod_num]["name"] = f"Module {mod_num}: {clean_title}"
        return modules_by_num[mod_num]

    for src in sources:
        text = src.get("text") or ""
        filename = src.get("filename") or "Material"
        doc_type = src.get("docType") or "auto"

        if doc_type in ("question_bank", "exam_paper", "auto") and is_semesterverse_generated_pdf(text):
            raise ValueError(
                f"'{filename}' is a previously generated SemesterVerse Answer PDF. Upload the original college Question Bank PDF instead."
            )

        sig = f"{len(text)}:{text[:120]}"
        if sig in seen_hashes and len(text) > 50:
            duplicate_files.append(filename)
            continue
        seen_hashes.add(sig)

        lines = [re.sub(r"\s+", " ", ln).strip() for ln in text.splitlines()]
        lines = [ln for ln in lines if len(ln) > 1 or ln.isdigit()]

        for ln in lines[:25]:
            if not combined_code:
                mc = re.match(r"^(?:course\s+code|subject\s+code)\s*[:\-]?\s*([A-Z0-9\-]+)$", ln, re.I)
                if mc:
                    combined_code = mc.group(1).strip().upper()
            if not combined_subject:
                ms = re.match(r"^(?:subject|course(?:\s+name|\s+title)?)\s*[:\-]?\s*(.+)$", ln, re.I)
                if ms and not re.match(r"^(?:coordinator|structure|objectives|outcomes|type|code)\b", ms.group(1), re.I):
                    combined_subject = ms.group(1).strip()

        is_qb = (
            doc_type == "question_bank"
            or doc_type == "exam_paper"
            or bool(re.search(r"\b(?:PART\s+[A-C]|Learner\s+to\s+recall|QUESTION\s+BANK)\b", text, re.I))
        )

        current_mod = None
        current_part = "Part A"
        has_explicit_part = False
        current_page = 1
        q_start_page = 1
        page_has_diagram = False
        collecting_q = False
        in_rubric = False
        in_pre_module_meta = False
        current_q_int = 0
        q_buf = []
        q_num_buf = ""

        def flush_qb_q():
            nonlocal collecting_q, in_rubric, q_buf, q_num_buf
            if not q_buf:
                collecting_q = False
                in_rubric = False
                q_num_buf = ""
                return
            full_q = re.sub(r"\s+", " ", " ".join(q_buf)).strip()
            full_q = re.sub(r"\s+(?:Understand|Remember|Apply|Analyze|Evaluate|Create)(?:\s+CO\d+)?$", "", full_q, flags=re.I).strip()
            orig_num = q_num_buf or str(len(all_questions) + 1)
            q_page = q_start_page or current_page
            q_buf = []
            q_num_buf = ""
            collecting_q = False
            in_rubric = False
            if len(full_q) < 8:
                return

            inline_pm = inline_part_re.search(full_q)
            effective_part = f"Part {inline_pm.group(1).upper()}" if inline_pm else current_part
            part_certain = has_explicit_part or bool(inline_pm)

            official_marks = official_marks_for_part(effective_part)
            marks_m = re.search(r"[\(\[]\s*(\d{1,2})\s*(?:M|marks?)\s*[\)\]]|\b(\d{1,2})\s+marks?\b", full_q, re.I)
            parsed_m = (marks_m.group(1) or marks_m.group(2)) if marks_m else None
            marks_conflict = False
            marks_conflict_reason = ""
            if parsed_m:
                marks = f"{parsed_m}M"
                if marks != official_marks:
                    marks_conflict = True
                    marks_conflict_reason = f"Source specifies {marks}, while official scheme expects {effective_part} = {official_marks}."
            else:
                marks = official_marks

            needs_review, comp_reason = assess_question_completeness(full_q, page_has_diagram)
            part_uncertain = not part_certain
            review_reasons = [r for r in [comp_reason] if r]
            if part_uncertain:
                needs_review = True
                review_reasons.append("Question part (Part A / B / C) could not be identified confidently — verify Part before generating.")
            review_reason = " ".join(review_reasons)
            clean_topic = clean_question_topic_phrase(full_q)[:110]
            mod_ref = current_mod or get_or_create_mod(1, "General")
            dkey = f"{mod_ref['moduleNumber']}:{question_dedupe_key(full_q)}"

            related_to = None
            if not needs_review and dkey in seen_q_keys and len(dkey.split(":", 1)[1].split()) >= 2:
                canonical = seen_q_keys[dkey]
                canonical["frequency"] = canonical.get("frequency", 1) + 1
                related_to = canonical.get("originalNumber")

            q_obj = {
                "originalNumber": f"Q{orig_num}" if not str(orig_num).upper().startswith("Q") else str(orig_num),
                "question": full_q,
                "part": effective_part,
                "partUncertain": part_uncertain,
                "marks": marks,
                "officialMarks": official_marks,
                "marksConflict": marks_conflict,
                "marksConflictReason": marks_conflict_reason,
                "moduleNumber": mod_ref["moduleNumber"],
                "moduleName": mod_ref["name"],
                "topicName": clean_topic,
                "sourceRef": filename,
                "pageNumber": q_page,
                "hasDiagram": page_has_diagram,
                "needsReview": needs_review,
                "reviewReason": review_reason,
                "frequency": 1,
                "relatedTo": related_to,
                "duplicateOf": None,
            }
            if dkey not in seen_q_keys and not needs_review:
                seen_q_keys[dkey] = q_obj
            all_questions.append(q_obj)

            # Add distilled topic only if module has < 20 main topics and topic not already in official syllabus
            existing_t = next((t for t in mod_ref["topics"] if question_dedupe_key(t["name"]) == question_dedupe_key(clean_topic)), None)
            if existing_t:
                existing_t["importance"] = "High"
            elif len(mod_ref["topics"]) < 20:
                mod_ref["topics"].append({
                    "name": clean_topic,
                    "subtopics": [],
                    "importance": "High" if current_part == "Part B" else "Medium",
                    "syllabusContext": full_q[:260],
                    "sourceRef": filename,
                    "pageNumber": q_page,
                })

        i = 0
        while i < len(lines):
            ln = lines[i]
            if ln == "[Page contains embedded diagram/image]":
                page_has_diagram = True
                i += 1
                continue

            pm_page = page_re.match(ln)
            if pm_page:
                current_page = int(pm_page.group(1) or pm_page.group(2))
                page_has_diagram = False
                i += 1
                continue

            mm = module_re.match(ln)
            if mm:
                flush_qb_q()
                current_q_int = 0
                in_pre_module_meta = False
                mod_num = normalize_roman_or_int(mm.group(1))
                title_part = mm.group(2).strip(" :-")
                if not title_part and i + 1 < len(lines) and not part_re.match(lines[i + 1]) and not row_re.match(lines[i + 1]) and not rub_re.match(lines[i + 1]) and len(lines[i + 1]) < 80:
                    title_part = lines[i + 1].strip(" :-")
                    i += 1
                current_mod = get_or_create_mod(mod_num, title_part)
                current_mod["rawExcerpts"].append(f"[{filename} p.{current_page}] {ln}")
                i += 1
                continue

            pm = part_re.match(ln) if is_qb else None
            if pm:
                flush_qb_q()
                current_part = f"Part {pm.group(1).upper()}"
                has_explicit_part = True
                in_pre_module_meta = False
                current_q_int = 0
                i += 1
                continue

            if re.match(r"^(?:COURSE\s+(?:OBJECTIVES|OUTCOMES|STRUCTURE)|PREREQUISITES|SYLLABUS|TEXT\s+BOOKS|REFERENCE\s+BOOKS)", ln, re.I):
                flush_qb_q()
                in_pre_module_meta = True
                i += 1
                continue
            if in_pre_module_meta:
                i += 1
                continue

            if current_mod is None:
                if is_qb and (row_re.match(ln) or part_re.match(ln)):
                    current_mod = get_or_create_mod(1, combined_subject or "Module 1")
                else:
                    i += 1
                    continue

            # Detect formulas / algorithms / diagram hints
            if re.search(r"(?:=|O\([^)]+\)|Ω\([^)]+\)|Θ\([^)]+\)|formula|equation)", ln, re.I) and len(ln) < 160:
                current_mod["formulas"].append(ln)
                formulas.append({"moduleNumber": current_mod["moduleNumber"], "text": ln})
            if re.search(r"\b(?:algorithm|pseudocode|procedure|step\s+1)\b", ln, re.I) and len(ln) < 160:
                current_mod["algorithms"].append(ln)
                algorithms.append({"moduleNumber": current_mod["moduleNumber"], "text": ln})
            if re.search(r"\b(?:diagram|flowchart|architecture|block\s+diagram|gantt\s+chart|er\s+diagram)\b", ln, re.I) and len(ln) < 160:
                current_mod["diagrams"].append(ln)
                diagrams.append({"moduleNumber": current_mod["moduleNumber"], "text": ln})

            if is_qb:
                # Ignore standalone Bloom taxonomy tags & running page/table headers WITHOUT breaking multi-page question continuation!
                if tax_re.match(ln) and len(ln.split()) <= 3:
                    i += 1
                    continue
                if skip_header_re.match(ln):
                    i += 1
                    continue
                if rub_re.match(ln):
                    flush_qb_q()
                    in_rubric = True
                    i += 1
                    continue
                rm = row_re.match(ln)
                rm_num = int(re.match(r"(\d+)", rm.group(1)).group(1)) if rm else 0
                rm_rest = (rm.group(2) or "").strip() if rm else ""
                is_standalone_num = bool(rm and not rm_rest)
                buf_joined = " ".join(q_buf).strip()
                expects_subitem = bool(re.search(r"(?:following|:|\bof|\bon|\bin|\bfor)\s*$", buf_joined, re.I))
                starts_with_verb = bool(rm_rest and re.match(r"^(?:Solve|Explain|Define|Write|Find|Calculate|Compute|Evaluate|Prove|Show|Trace|Sort|Compare|Differentiate|Distinguish|List|State|Give|Describe|Discuss|What|How|Why|When|Where|Which|Determine|Apply|Analyze|Construct|Build|Obtain|Derive|Design|Develop|Draw|Sketch|Identify|Illustrate|Mention|Name|Classify|Outline|Formulate|Interpret|Examine|Justify|Verify|Represent|If|Given|Consider|Suppose|Assume|Check|Test)\b", rm_rest, re.I))
                is_seq_next = bool(rm_num > 0 and current_q_int > 0 and rm_num == current_q_int + 1)
                is_math_or_sub = bool(collecting_q and not in_rubric and expects_subitem and rm and not starts_with_verb and not is_seq_next)

                if rm and 1 <= rm_num <= 60 and not is_math_or_sub and ((not collecting_q or in_rubric or is_seq_next) if is_standalone_num else (not collecting_q or in_rubric or is_seq_next or (rm_rest and rm_rest[0].isupper() and not expects_subitem))):
                    flush_qb_q()
                    collecting_q = True
                    in_rubric = False
                    q_start_page = current_page
                    current_q_int = rm_num
                    q_num_buf = re.sub(r"\s+", "", rm.group(1))
                    if rm_rest:
                        q_buf.append(rm_rest)
                    i += 1
                    continue
                if collecting_q and not in_rubric:
                    q_buf.append(ln)
            else:
                current_mod["rawExcerpts"].append(f"[p.{current_page}] {ln}")
                clean_ln = re.sub(r"^[•\-*▪◦\d.)]+\s*", "", ln).strip()
                if len(clean_ln) >= 4:
                    parts = [p.strip(" .:-") for p in clean_ln.split(";")] if ";" in clean_ln else [clean_ln]
                    for part in parts:
                        if ":" in part and len(part.split(":", 1)[1].strip()) > 3:
                            t_name, sub_str = part.split(":", 1)
                            subs = [s.strip() for s in re.split(r"[,/]", sub_str) if len(s.strip()) >= 2]
                        else:
                            t_name = part
                            subs = []
                        t_name = t_name.strip(" .:-")
                        if len(t_name) >= 3 and len(current_mod["topics"]) < 20 and not any(t["name"].lower() == t_name.lower() for t in current_mod["topics"]):
                            current_mod["topics"].append({
                                "name": t_name[:120],
                                "subtopics": subs[:10],
                                "importance": "High" if re.search(r"algorithm|normal|sql|process|deadlock|tree|graph|dp|backtrack|acid|transaction", t_name, re.I) else "Medium",
                                "syllabusContext": clean_ln[:280],
                                "sourceRef": filename,
                                "pageNumber": current_page,
                            })
            i += 1

        flush_qb_q()

    if not combined_subject and sources:
        stem = Path(sources[0].get("filename") or "Academic Subject").stem
        combined_subject = re.sub(r"[_\-]+", " ", stem).strip().title()

    ordered_mods = [modules_by_num[k] for k in sorted(modules_by_num.keys())]
    for m in ordered_mods:
        m["rawExcerpt"] = "\n".join(m.pop("rawExcerpts", [])[:25])
        m["formulas"] = m["formulas"][:8]
        m["algorithms"] = m["algorithms"][:8]
        m["diagrams"] = m["diagrams"][:8]
        m["questionCount"] = sum(1 for q in all_questions if q["moduleNumber"] == m["moduleNumber"])
        m["topicCount"] = len(m["topics"])

    marks_dist = {}
    for q in all_questions:
        mk = q.get("marks") or "5M"
        marks_dist[mk] = marks_dist.get(mk, 0) + 1
    similar_pairs = [
        {
            "originalNumber": q.get("originalNumber"),
            "question": q.get("question"),
            "relatedTo": q.get("relatedTo") or q.get("duplicateOf"),
            "duplicateOf": q.get("duplicateOf"),
            "moduleNumber": q.get("moduleNumber"),
        }
        for q in all_questions if (q.get("relatedTo") or q.get("duplicateOf"))
    ]

    needs_review_count = sum(1 for q in all_questions if q.get("needsReview"))
    marks_conflict_count = sum(1 for q in all_questions if q.get("marksConflict"))
    part_counts = {
        "Part A": sum(1 for q in all_questions if str(q.get("part") or "").upper() == "PART A"),
        "Part B": sum(1 for q in all_questions if str(q.get("part") or "").upper() == "PART B"),
        "Part C": sum(1 for q in all_questions if str(q.get("part") or "").upper() == "PART C"),
    }
    return {
        "subjectName": combined_subject or "Uploaded Academic Subject",
        "subjectCode": combined_code,
        "modules": ordered_mods,
        "questions": all_questions,
        "formulas": formulas[:20],
        "algorithms": algorithms[:20],
        "diagrams": diagrams[:20],
        "duplicateFiles": duplicate_files,
        "analysisSummary": {
            "totalModules": len(ordered_mods),
            "totalQuestions": len(all_questions),
            "partCounts": part_counts,
            "questionsPerModule": [
                {"moduleNumber": m["moduleNumber"], "moduleName": m["name"], "count": m["questionCount"]}
                for m in ordered_mods
            ],
            "marksDistribution": marks_dist,
            "similarQuestionsCount": len(similar_pairs),
            "similarPairs": similar_pairs,
            "needsReviewCount": needs_review_count,
            "marksConflictCount": marks_conflict_count,
        },
        "extractionSource": "built-in-analyzer",
        "notice": (
            f"Analysed {len(sources)} source(s): {len(ordered_mods)} module(s), {len(all_questions)} question(s), {len(similar_pairs)} similar, {needs_review_count} need review."
            + (f" Skipped duplicate file(s): {', '.join(duplicate_files)}." if duplicate_files else "")
        ),
    }


def build_no_qa_key_error(payload):
    return {
        "ok": False,
        "error": "No valid Google Gemini API key configured. Provide and test your personal API key in Profile -> AI Settings.",
    }


def build_fallback_topics(payload):
    subj = payload.get("subjectName", "Subject")
    mod = payload.get("module", {})
    depth = payload.get("depth", "Medium")
    selected_topic_id = payload.get("topicId") or "all"
    topics = mod.get("topics") or []
    if selected_topic_id != "all":
        topics = [t for t in topics if t.get("id") == selected_topic_id or t.get("name") == selected_topic_id]

    if not topics:
        return {
            "activity": "topics",
            "subjectName": subj,
            "moduleName": mod.get("name", "Module"),
            "depth": depth,
            "missingNotice": "No topics were found for this selection. Review the module topics first.",
            "topics": [],
        }

    out = []
    for t in topics:
        name = t.get("name", "Topic")
        subs = t.get("subtopics") or []
        ctx = t.get("syllabusContext") or ""
        out.append({
            "name": name,
            "subtopics": subs,
            "importance": t.get("importance", "Medium"),
            "introduction": f"{name} is a key concept in {mod.get('name', '')} ({subj}). {('Syllabus reference: ' + ctx) if ctx else ''}",
            "definition": f"[AI-Generated] {name} refers to the foundational principle covering {', '.join(subs) if subs else 'core mechanisms within this module'}.",
            "detailedExplanation": f"[{depth} Level] Explains {name} from first principles with university exam clarity." + (" Includes architectural trade-offs and edge-case analysis." if depth == "Advanced" else ""),
            "stepByStepWorking": [
                f"Step 1: Identify inputs/prerequisites for {name}.",
                f"Step 2: Apply core rules/transitions ({subs[0] if subs else 'main mechanism'}).",
                "Step 3: Verify output and check constraints.",
            ],
            "examples": [f"Practical example demonstrating {name} in real-world engineering / semester exam problems."],
            "diagram": f"[Input] ---> ({name}) ---> [Processed Output]",
            "prosAndCons": {"advantages": [f"Improves clarity and structure in {subj} systems."], "disadvantages": ["Requires careful handling of edge cases / overhead."]},
            "applications": [f"Used in standard {subj} workflows and exam case studies."],
            "examPoints": [
                f"Write the formal definition of {name} first.",
                "Include a neat labeled flowchart or table.",
                f"Verify subtopics: {', '.join(subs) if subs else name}.",
            ],
            "summary": f"Core takeaway: {name} is tested for conceptual clarity, working steps, and labeled diagrams.",
        })

    return {
        "activity": "topics",
        "subjectName": subj,
        "moduleName": mod.get("name", "Module"),
        "depth": depth,
        "generatedBy": "source-grounded",
        "topics": out,
    }


def build_fallback_revision(payload):
    subj = payload.get("subjectName", "Subject")
    mod = payload.get("module", {})
    depth = payload.get("depth", "Standard Revision")
    topics = mod.get("topics") or []
    questions = payload.get("questions") or []
    freq_qs = sorted(questions, key=lambda q: q.get("frequency", 1), reverse=True)[:8]

    return {
        "activity": "revision",
        "subjectName": subj,
        "moduleName": mod.get("name", "Module"),
        "depth": depth,
        "generatedBy": "source-grounded",
        "mainTopics": [t.get("name") for t in topics],
        "importantConcepts": [
            {"title": t.get("name"), "detail": t.get("syllabusContext") or f"Core concept under {mod.get('name', '')}."}
            for t in topics[: (8 if depth == "Quick Revision" else 16)]
        ],
        "definitions": [
            {"term": t.get("name"), "definition": f"[AI-Generated] Formal definition of {t.get('name')} ({t.get('importance', 'Medium')} priority)."}
            for t in topics[:10]
        ],
        "formulas": mod.get("formulas") or ["Check module-specific equations and complexity bounds from your uploaded notes."],
        "algorithms": mod.get("algorithms") or ["Review step-by-step procedures for core module operations."],
        "diagrams": mod.get("diagrams") or [f"Flowchart / block diagram for {t.get('name')}" for t in topics[:4]],
        "importantDifferences": [
            {
                "title": f"Key Comparison in {mod.get('name', 'Module')}",
                "colA": "Concept A",
                "colB": "Concept B",
                "rows": [["Core Purpose", "Primary approach / mechanism", "Alternative approach / contrast"]],
            }
        ],
        "frequentlyTested": [q.get("question") for q in freq_qs if q.get("question")],
        "shortRevisionPoints": [f"{t.get('name')}: remember key terms, formula, and 1 example." for t in topics[:10]],
        "finalSummary": f"{depth} summary for {mod.get('name', '')}: Covers {len(topics)} topics and {len(questions)} extracted QB questions.",
    }


def build_fallback_important_questions(payload):
    subj = payload.get("subjectName", "Subject")
    mod = payload.get("module", {})
    questions = payload.get("questions") or []

    # Strictly Part A and Part B only — exclude Part C
    filtered = [q for q in questions if (q.get("part") or "Part A").lower() in ("part a", "part b")]
    deduped = []
    seen = set()
    for q in filtered:
        key = question_dedupe_key(q.get("question", ""))
        if key in seen:
            continue
        seen.add(key)
        freq = q.get("frequency", 1)
        part = q.get("part", "Part A")
        priority = "High" if (freq >= 2 or part == "Part B") else "Medium"
        evidence = f"Repeated {freq}x in uploaded sources" if freq >= 2 else (f"{part} long-answer syllabus coverage" if part == "Part B" else "Core module concept in QB")
        deduped.append({
            **q,
            "priority": priority,
            "evidence": evidence,
            "answer": f"[Source Ref: {q.get('sourceRef', 'QB')} p.{q.get('pageNumber', 1)}] Complete {q.get('marks', '5M')} answer for {q.get('topicName', 'this concept')}: include formal definition, step-by-step explanation, real-world example, and labeled diagram.",
        })

    deduped.sort(key=lambda x: (0 if x["priority"] == "High" else 1, 0 if x["part"] == "Part B" else 1))

    if not deduped:
        return {
            "activity": "important",
            "subjectName": subj,
            "moduleName": mod.get("name", "Module"),
            "missingNotice": f"No Part A or Part B questions were found in {mod.get('name', 'this module')} (Part C is strictly excluded).",
            "items": [],
        }

    return {
        "activity": "important",
        "subjectName": subj,
        "moduleName": mod.get("name", "Module"),
        "generatedBy": "source-grounded",
        "items": deduped[:25],
    }


def resolve_selected_parts_list(selection):
    sel = str(selection or "All Parts").strip()
    if not sel or re.match(r"^All\s+Parts", sel, re.I):
        return ["Part A", "Part B", "Part C"]
    out = []
    if re.search(r"Part\s*A", sel, re.I):
        out.append("Part A")
    if re.search(r"Part\s*B", sel, re.I):
        out.append("Part B")
    if re.search(r"Part\s*C", sel, re.I):
        out.append("Part C")
    return out or ["Part A", "Part B", "Part C"]


def filter_extracted_by_parts(result, selected_parts):
    allowed = resolve_selected_parts_list(selected_parts)
    if not isinstance(result, dict) or len(allowed) == 3:
        return result
    allowed_set = {p.upper() for p in allowed}
    filtered_qs = [
        q for q in (result.get("questions") or [])
        if str(q.get("part") or "").upper() in allowed_set or q.get("partUncertain")
    ]
    result["questions"] = filtered_qs
    mods = result.get("modules") or []
    for m in mods:
        m["questionCount"] = sum(
            1 for q in filtered_qs if str(q.get("moduleNumber") or "") == str(m.get("moduleNumber") or "")
        )
    summary = result.get("analysisSummary") or {}
    summary["totalQuestions"] = len(filtered_qs)
    summary["partCounts"] = {
        "Part A": sum(1 for q in filtered_qs if str(q.get("part") or "").upper() == "PART A"),
        "Part B": sum(1 for q in filtered_qs if str(q.get("part") or "").upper() == "PART B"),
        "Part C": sum(1 for q in filtered_qs if str(q.get("part") or "").upper() == "PART C"),
    }
    summary["questionsPerModule"] = [
        {"moduleNumber": m.get("moduleNumber"), "moduleName": m.get("name"), "count": m.get("questionCount", 0)}
        for m in mods
    ]
    summary["needsReviewCount"] = sum(1 for q in filtered_qs if q.get("needsReview"))
    summary["marksConflictCount"] = sum(1 for q in filtered_qs if q.get("marksConflict"))
    result["analysisSummary"] = summary
    result["selectedParts"] = selected_parts
    result["notice"] = f"Extracted { ' + '.join(allowed) }: {len(filtered_qs)} question(s) across {len(mods)} module(s)."
    return result


def handle_extract_material(payload):
    sources = payload.get("sources") or []
    selected_parts = payload.get("selectedParts") or "All Parts"
    # Backwards compatibility if single text payload sent
    if not sources and (payload.get("text") or payload.get("pageImages")):
        sources = [{
            "text": payload.get("text", ""),
            "filename": payload.get("filename", "document.pdf"),
            "docType": payload.get("docType", "auto"),
            "pageImages": payload.get("pageImages", []),
        }]

    if not sources:
        return 400, {"error": "No academic material sources were provided."}

    combined_text = "\n\n".join(
        f"=== SOURCE: {s.get('filename', 'Material')} ({s.get('docType', 'auto')}) ===\n{s.get('text', '')[:12000]}"
        for s in sources
    )
    all_images = []
    for s in sources:
        if len((s.get("text") or "").strip()) < 150:
            all_images.extend(s.get("pageImages") or [])

    prompt = f"""You are SemesterVerse AI. Analyse the uploaded academic resources below strictly and accurately.
Source Priority: 1) Official Syllabus (module boundaries & topics), 2) Question Bank (original wording, Part A/B/C, marks), 3) Study Material / Past Papers.
Official Marking Scheme:
- Part A = 5M (5 Marks)
- Part B = 5M (5 Marks)
- Part C = 2M (2 Marks)
Rules:
- Do NOT invent missing module names or questions.
- Preserve complete original question wording, subquestions, math symbols (≤ ≥ ≠ ≈ ∑ ∏ √ ∞ ∈ ∉ ∪ ∩ α β θ λ μ Ω Θ ∀ ∃ ⇒ ⇔), Part A/B/C classification, explicit source marks (flagging marksConflict=true if conflicting with official Part A/B=5M, Part C=2M), and page references.
- Identify related questions via "relatedTo" without omitting any question.
- Keep up to 20 main topics per module, putting finer points in subtopics.

Return ONLY valid JSON:
{{
  "subjectName": "Subject Title",
  "subjectCode": "Course Code or empty string",
  "modules": [
    {{
      "moduleNumber": 1,
      "name": "Module 1: Title",
      "title": "Title",
      "rawExcerpt": "verbatim syllabus excerpt",
      "formulas": ["..."],
      "algorithms": ["..."],
      "diagrams": ["..."],
      "topics": [
        {{
          "name": "Main Topic",
          "subtopics": ["Subtopic 1", "Subtopic 2"],
          "importance": "High" | "Medium" | "Low",
          "syllabusContext": "Relevant excerpt",
          "sourceRef": "filename",
          "pageNumber": 1
        }}
      ]
    }}
  ],
  "questions": [
    {{
      "originalNumber": "Q1",
      "question": "Original question wording",
      "part": "Part A" | "Part B" | "Part C",
      "marks": "5M" | "2M",
      "marksConflict": false,
      "moduleNumber": 1,
      "moduleName": "Module 1: Title",
      "topicName": "Topic Name",
      "sourceRef": "filename",
      "pageNumber": 1,
      "frequency": 1,
      "relatedTo": null
    }}
  ],
  "notice": "Summary of what was extracted"
}}

Sources:
{combined_text[:32000]}
"""
    total_chars = sum(len(s.get("text", "")) for s in sources)
    if total_chars > 24000 and not all_images:
        return 200, filter_extracted_by_parts(extract_academic_structure_fallback(sources), selected_parts)

    try:
        for src in sources:
            if src.get("docType", "auto") in ("question_bank", "exam_paper", "auto") and is_semesterverse_generated_pdf(src.get("text") or ""):
                return 400, {"error": f"'{src.get('filename', 'Document')}' is a generated SemesterVerse Answer PDF. Upload the original Question Bank PDF."}
        raw_llm = call_gemini(prompt, all_images if all_images else None)
        provider = "gemini"
        if raw_llm is None:
            raw_llm = call_openai(prompt)
            provider = "openai"
        if raw_llm:
            parsed = parse_json_from_llm(raw_llm)
            if parsed and isinstance(parsed.get("modules"), list):
                parsed["extractionSource"] = provider
                for m in parsed["modules"]:
                    m["topics"] = (m.get("topics") or [])[:20]
                    m["topicCount"] = len(m["topics"])
                    m["questionCount"] = sum(
                        1 for q in (parsed.get("questions") or [])
                        if str(q.get("moduleNumber") or "") == str(m.get("moduleNumber") or "")
                    )
                return 200, filter_extracted_by_parts(parsed, selected_parts)
    except Exception:
        pass

    return 200, filter_extracted_by_parts(extract_academic_structure_fallback(sources), selected_parts)


def handle_generate_content(payload):
    activity = payload.get("activity")
    subj = payload.get("subjectName", "Subject")
    mod = payload.get("module") or {}
    questions = payload.get("questions") or []

    if activity == "qa":
        fallback_fn = build_no_qa_key_error
        prompt_spec = f"""Generate accurate, verified B.Tech exam answers in simple academic English strictly for:
Subject: {subj} | Module: {mod.get('name')} | Category: {payload.get('category', 'All Parts')} | Include Code: {payload.get('includeCode', 'No')} | Programming Language (only if code allowed & requested): {payload.get('codingLanguage', 'C')}
Uploaded Syllabus Excerpt (Primary Source): {str(mod.get('rawExcerpt') or '')[:800]}
Rules:
1. Read each complete question carefully, identify its exact topic and requirement, and preserve accurate technical terms explained in simple academic English. Do not treat similar-looking questions as identical.
2. Subparts: If a question contains multiple subparts ((a), (b), (c) or (i), (ii) or 1., 2.), answer EACH subpart separately and in exact order.
3. Accuracy & Honesty (MOST IMPORTANT): Never invent facts, formulas, definitions, examples, or algorithm steps. Use uploaded QB/syllabus as primary source; supplement carefully with verified academic knowledge without claiming unsupported facts came from the PDF. If ambiguous or incomplete, state what is missing instead of silently guessing.
4. Correctness and strict relevance ALWAYS take priority over answer length or formatting targets. Self-check every draft for exact question match, all subparts covered, technical accuracy, zero repetition, and expected marks depth.
5. Structure by question type & inline rule: Definition, Explain/Describe, Advantages/Disadvantages, Difference (comparison table), Characteristics, Algorithm, Numerical (Given data -> formula -> steps -> final answer), Diagram-based. Place heading and explanation together immediately inline (e.g., "1. Soil Microorganism Destruction: Explanation.").
6. Marks Depth: Part A & Part B = 5M (~2-3 line intro + 4-6 meaningful points of 2-3 lines, ~3/4 A4 page without filler). Part C = 2M (short, direct 3-5 line answers; no bloat). Include code only when Include Code=Yes and requested.
7. Answer every question independently (never replace with 'Refer to Q1').
Questions: {json.dumps(questions[:25])}
Module Context: {json.dumps(mod.get('topics', [])[:20])}
Return ONLY valid JSON: {{"activity":"qa","subjectName":"{subj}","moduleName":"{mod.get('name')}","category":"{payload.get('category')}","detailLevel":"{payload.get('detailLevel')}","items":[{{"number":"Q1","originalNumber":"Q1","question":"original wording","part":"Part B","marks":"5M","duplicateOf":null,"sourceRef":"ref","answerBlocks":[{{"heading":"1. Definition","text":"..."}},{{"heading":"2. Characteristics","points":["Point 1: ...","Point 2: ..."]}},{{"heading":"Comparison Table","table":{{"headers":["Basis","A","B"],"rows":[["x","y","z"]]}}}},{{"heading":"Algorithm","points":["Step 1: ..."]}},{{"heading":"Program","code":"...","sampleIo":"Input: ...\nOutput: ..."}}],"validation":{{"passed":true,"notes":[]}}}}]}}"""
    elif activity == "topics":
        fallback_fn = build_fallback_topics
        prompt_spec = f"""Generate structured university topic explanations strictly for:
Subject: {subj} | Module: {mod.get('name')} | Depth: {payload.get('depth', 'Medium')} | Selected Topic ID: {payload.get('topicId', 'all')}
Topics: {json.dumps(mod.get('topics', [])[:20])}
For each selected topic include all 10 fields: name, subtopics, importance, introduction, definition, detailedExplanation, stepByStepWorking (array), examples (array), diagram (ASCII), prosAndCons (advantages/disadvantages arrays), applications (array), examPoints (array), summary.
Return ONLY valid JSON: {{"activity":"topics","subjectName":"{subj}","moduleName":"{mod.get('name')}","depth":"{payload.get('depth')}","topics":[...]}}"""
    elif activity == "revision":
        fallback_fn = build_fallback_revision
        prompt_spec = f"""Generate module-wise revision material strictly for:
Subject: {subj} | Module: {mod.get('name')} | Depth: {payload.get('depth', 'Standard Revision')}
Topics: {json.dumps(mod.get('topics', [])[:20])} | QB Questions: {json.dumps(questions[:20])}
Return ONLY valid JSON: {{"activity":"revision","subjectName":"{subj}","moduleName":"{mod.get('name')}","depth":"{payload.get('depth')}","mainTopics":[],"importantConcepts":[{{"title":"","detail":""}}],"definitions":[{{"term":"","definition":""}}],"formulas":[],"algorithms":[],"diagrams":[],"importantDifferences":[{{"title":"","colA":"","colB":"","rows":[["","",""]]}}],"frequentlyTested":[],"shortRevisionPoints":[],"finalSummary":""}}"""
    elif activity == "important":
        fallback_fn = build_fallback_important_questions
        filtered_ab = [q for q in questions if (q.get("part") or "Part A").lower() in ("part a", "part b")]
        prompt_spec = f"""Select and deduplicate important Part A and Part B examination questions (STRICTLY exclude Part C) for:
Subject: {subj} | Module: {mod.get('name')}
Remove exact and semantic duplicates. Assign High/Medium priority ONLY with evidence from QB/syllabus. Provide complete marks-appropriate answers.
Questions: {json.dumps(filtered_ab[:40])} | Topics: {json.dumps(mod.get('topics', [])[:20])}
Return ONLY valid JSON: {{"activity":"important","subjectName":"{subj}","moduleName":"{mod.get('name')}","items":[{{"question":"","part":"Part A","marks":"5M","priority":"High","evidence":"","answer":""}}]}}"""
    else:
        return 400, {"error": "Unknown preparation activity."}

    try:
        raw_llm = call_gemini(prompt_spec)
        provider = "gemini"
        if raw_llm is None:
            raw_llm = call_openai(prompt_spec)
            provider = "openai"
        if raw_llm:
            parsed = parse_json_from_llm(raw_llm)
            if parsed:
                parsed["generatedBy"] = provider
                return 200, parsed
    except Exception:
        pass

    if activity == "qa":
        return 400, build_no_qa_key_error(payload)

    return 200, fallback_fn(payload)


def get_health_payload():
    has_gemini = bool(os.environ.get("GEMINI_API_KEY", "").strip())
    has_openai = bool(os.environ.get("OPENAI_API_KEY", "").strip())
    return {
        "ok": True,
        "aiConfigured": has_gemini or has_openai,
        "provider": "gemini" if has_gemini else ("openai" if has_openai else "built-in-analyzer"),
    }


class handler(BaseHTTPRequestHandler):
    """Vercel Serverless Function entrypoint for /api/*."""

    def send_json(self, code, payload):
        raw = json.dumps(payload).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(raw)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(raw)

    def read_json(self):
        length = int(self.headers.get("Content-Length", "0"))
        if length <= 0:
            return {}
        return json.loads(self.rfile.read(length).decode("utf-8"))

    def do_GET(self):
        if self.path.startswith("/api/health"):
            self.send_json(200, get_health_payload())
            return
        self.send_json(404, {"error": "Unknown GET endpoint"})

    def do_POST(self):
        try:
            payload = self.read_json()
        except Exception:
            self.send_json(400, {"error": "Invalid JSON body"})
            return

        if self.path.startswith("/api/fetch-url"):
            code, res = handle_fetch_url(payload)
            self.send_json(code, res)
            return
        if self.path.startswith("/api/ai/extract-material") or self.path.startswith("/api/ai/extract-syllabus"):
            code, res = handle_extract_material(payload)
            self.send_json(code, res)
            return
        if self.path.startswith("/api/ai/generate-content"):
            code, res = handle_generate_content(payload)
            self.send_json(code, res)
            return
        self.send_json(404, {"error": "Unknown POST endpoint"})
