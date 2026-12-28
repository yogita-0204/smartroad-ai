"""Table-aware, frontmatter-filtered PyMuPDF extraction and chunking."""

from __future__ import annotations

import hashlib
import json
import re
from dataclasses import asdict, dataclass
from pathlib import Path

import pymupdf as fitz  # PyMuPDF

from rag.config import (
    DEFAULT_CHUNK_WORDS,
    DEFAULT_OVERLAP_WORDS,
    EXTRACTION_VERSION,
    RagPaths,
)
from rag.document_registry import DocumentMetadata, load_registry


@dataclass(frozen=True)
class DocumentChunk:
    """Single text chunk carrying full provenance and page metadata."""

    chunk_id: str
    source_id: str
    source_title: str
    page_index: int  # 0-based PDF page index
    page_number: int  # 1-based human-facing page number
    section_heading: str
    text: str
    word_count: int
    possible_table_flag: bool
    extraction_version: str = EXTRACTION_VERSION


_HEADING_RE = re.compile(
    r"^(?:CHAPTER\s+\d+|SECTION\s+\d+|"
    r"(?:[A-Z]\.\d+(?:\.\d+)*|\d+\.\d+(?:\.\d+)*)\s+[A-Za-z][A-Za-z0-9 ,/\-()]{2,}|"
    r"Table\s+[A-Z0-9\-]+\.\s+.+|"
    r"Glossary|References|Appendix\s+[A-Z].*|"
    r"(?:Preliminary\s+Responsibilities|Site\s+Conditions|Surface\s+Preparation|"
    r"Weather\s+Limitations|Material\s+Checks|Equipment\s+(?:Inspection|Requirements)|"
    r"Construction(?:\s+Checks)?|Post[\-\s]Treatment|Traffic\s+Control|"
    r"Joint\s+Preparation|Concrete\s+Placement|Curing\s+and\s+Opening)|"
    r"[A-Z][A-Z0-9 ,/\-]{4,60})$"
)
_SECTION_NUM_ONLY_RE = re.compile(r"^(?:\d+\.\d+(?:\.\d+)*|[A-Z]\.\d+(?:\.\d+)*)$")
_FRONTMATTER_MARKERS = (
    "technical report documentation page",
    "si* (modern metric) conversion",
    "table of contents",
    "list of figures",
    "list of tables",
    "form dot f 1700.7",
)
_NAV_CHROME_LINES = frozenset({"HOME", "PRINT", "TECHNOLOGIES", "CHECKLISTS", "!", "‰"})


def _normalize_page_text(raw_text: str) -> str:
    """Clean excessive blank lines, checklist nav chrome, split headings, and standalone page numbers."""
    text = raw_text.replace("\r\n", "\n").replace("\r", "\n")
    text = re.sub(r"[ \t]+\n", "\n", text)
    raw_lines = text.split("\n")

    # Remove checklist PDF navigation chrome and normalize bullet glyphs (! / ‰ at line start)
    cleaned_lines: list[str] = []
    for ln in raw_lines:
        stripped = ln.strip()
        if stripped in _NAV_CHROME_LINES:
            continue
        if stripped.startswith("! ") or stripped.startswith("‰ "):
            cleaned_lines.append("- " + stripped[2:].strip())
        else:
            cleaned_lines.append(ln)

    # Strip trailing or leading standalone printed page numbers on multi-line pages
    if len(cleaned_lines) >= 3:
        while cleaned_lines and re.fullmatch(r"\d{1,3}", cleaned_lines[0].strip()):
            cleaned_lines.pop(0)
        while cleaned_lines and re.fullmatch(r"\d{1,3}", cleaned_lines[-1].strip()):
            cleaned_lines.pop()

    # Join standalone section numbers (e.g. "1.2\nPothole Repair") onto one line
    merged: list[str] = []
    i = 0
    while i < len(cleaned_lines):
        cur = cleaned_lines[i].strip()
        if (
            _SECTION_NUM_ONLY_RE.match(cur)
            and i + 1 < len(cleaned_lines)
            and cleaned_lines[i + 1].strip()
            and len(cleaned_lines[i + 1].strip()) <= 80
            and ". . ." not in cleaned_lines[i + 1]
        ):
            merged.append(f"{cur} {cleaned_lines[i + 1].strip()}")
            i += 2
            continue
        merged.append(cleaned_lines[i])
        i += 1
    text = "\n".join(merged)
    # Repair legacy PDF Symbol-font math/arrow glyphs (<=, >=, ->, deg C)
    text = re.sub(r"(?m)(?:^|(?<=\s))#\s+(?=\d)", "<= ", text)
    text = re.sub(r"(?m)(?:^|(?<=\s))\$\s+(?=\d)", ">= ", text)
    text = re.sub(r"(?<=\w)\s+Y\s+(?=[A-Za-z0-9(])", " -> ", text)
    text = re.sub(r"(-?\d+)\s*o\s*C\b", r"\1 deg C", text)
    text = re.sub(r"\n{3,}", "\n\n", text)
    return text.strip()


def _is_frontmatter_or_toc_page(page_text: str, page_index: int, total_pages: int) -> bool:
    """Filter out FHWA metadata, cover/foreword boilerplate, and TOC dot-leader pages in multi-page manuals."""
    if total_pages <= 4:
        return False
    low = page_text.lower()
    if page_index < 15 and any(marker in low for marker in _FRONTMATTER_MARKERS):
        return True
    lines = [ln.strip() for ln in page_text.splitlines() if ln.strip()]
    if not lines:
        return True
    if total_pages > 20 and page_index < 12:
        first_low = lines[0].lower()
        second_low = lines[1].lower() if len(lines) > 1 else ""
        if first_low.startswith(("foreword", "notice", "fhwa report no", "preface", "iii preface", "iv preface", "abbreviations", "acknowledgements")) or (
            "managing maintenance" in first_low and second_low in ("i", "ii", "iii", "iv", "abbreviations")
        ):
            return True
        if page_index < 8 and (
            "this document is disseminated under the sponsorship" in low
            or "strategic highway research program (shrp)" in low
            or ("federal highway administration" in low and len(page_text.split()) < 80)
            or ("government of india" in low and len(page_text.split()) < 45)
        ):
            return True
        standalone_nums = sum(1 for ln in lines if re.fullmatch(r"\d{1,3}", ln))
        if standalone_nums >= 6 and standalone_nums / len(lines) >= 0.20:
            return True
        if re.fullmatch(r"(?:[ivxlcdm]+)\s+.*", first_low) and "federal highway administration" in low:
            return True
    dot_leader_lines = sum(1 for ln in lines if ". . ." in ln or re.search(r"\.{4,}\s*\d+$", ln))
    if dot_leader_lines >= 3 and dot_leader_lines / len(lines) >= 0.25:
        return True
    return False


def _detect_possible_table(page_text: str) -> bool:
    """Heuristically flag dense tabular or multi-column lines for manual review."""
    lines = [ln for ln in page_text.splitlines() if ln.strip()]
    if not lines:
        return False
    spaced_cols = sum(1 for ln in lines if re.search(r"\S\s{3,}\S", ln))
    return spaced_cols >= 4


def _extract_markdown_tables(page: fitz.Page, page_text: str) -> list[str]:
    """Extract column-aligned Markdown tables using global X-bin clustering (<15ms/page)."""
    has_table_caption = bool(
        re.search(r"(?im)^\s*table\s+[a-z0-9\-]+(?:\.|:|\s+\S)", page_text)
    )
    has_worksheet = bool(re.search(r"(?im)^\s*worksheet", page_text))
    if not (has_table_caption or has_worksheet or _detect_possible_table(page_text)):
        return []

    words = page.get_text("words") or []
    if not words:
        return []

    def _clean_cell_text(s: str) -> str:
        s = re.sub(r"(?:^|(?<=\s))#\s+(?=\d)", "<= ", s)
        s = re.sub(r"(?:^|(?<=\s))\$\s+(?=\d)", ">= ", s)
        s = re.sub(r"(-?\d+)\s*o\s*C\b", r"\1 deg C", s)
        return s.replace("|", "/").strip()

    rows: list[list] = []
    for item in sorted(words, key=lambda w: (round((w[1] + w[3]) * 0.5, 1), w[0])):
        x0, y0, x1, y1, word = float(item[0]), float(item[1]), float(item[2]), float(item[3]), str(item[4])
        yc = (y0 + y1) * 0.5
        if not rows or abs(yc - rows[-1][0]) > 4.5:
            rows.append([yc, []])
        rows[-1][1].append((x0, x1, word))

    segmented_rows: list[list[tuple[float, str]]] = []
    all_x0s: list[float] = []
    for _, items in rows:
        items.sort(key=lambda w: w[0])
        segs: list[tuple[float, str]] = []
        seg_x0 = items[0][0]
        cur_words = [items[0][2]]
        prev_x1 = items[0][1]
        for x0, x1, w in items[1:]:
            if x0 - prev_x1 > 12.0:
                segs.append((seg_x0, _clean_cell_text(" ".join(cur_words))))
                all_x0s.append(seg_x0)
                seg_x0 = x0
                cur_words = [w]
            else:
                cur_words.append(w)
            prev_x1 = max(prev_x1, x1)
        segs.append((seg_x0, _clean_cell_text(" ".join(cur_words))))
        if len(segs) >= 2:
            all_x0s.append(segs[0][0])
            segmented_rows.append(segs)

    if len(segmented_rows) < 2 or not all_x0s:
        return []

    # Cluster x0 column starts globally across rows so blank cells do not shift right columns left.
    all_x0s.sort()
    col_clusters: list[list[float]] = []
    for x in all_x0s:
        if not col_clusters or abs(x - (sum(col_clusters[-1]) / len(col_clusters[-1]))) > 26.0:
            col_clusters.append([x])
        else:
            col_clusters[-1].append(x)
    col_centers = [sum(c) / len(c) for c in col_clusters]
    width = len(col_centers)
    if width < 2 or width > 14:
        return []

    norm_rows: list[list[str]] = []
    for segs in segmented_rows:
        row_cells = [""] * width
        for sx0, stext in segs:
            if not stext:
                continue
            best_col = min(range(width), key=lambda idx: abs(sx0 - col_centers[idx]))
            row_cells[best_col] = f"{row_cells[best_col]} {stext}".strip() if row_cells[best_col] else stext
        if any(row_cells):
            norm_rows.append(row_cells)

    if len(norm_rows) < 2:
        return []
    header = "| " + " | ".join(norm_rows[0]) + " |"
    sep = "| " + " | ".join("---" for _ in range(width)) + " |"
    body = ["| " + " | ".join(r) + " |" for r in norm_rows[1:]]
    md = "\n".join([header, sep, *body])
    if "TT" in md or "| T |" in md:
        md += "\n(Symbol key: FHWA table marks `T` / `TT` denote suitability/recommended match ratings in the source table.)"
    return [md]


def _detect_heading(paragraph: str, current_heading: str) -> str:
    for line in paragraph.splitlines()[:3]:
        cand = line.strip()
        if not cand or len(cand) > 90:
            continue
        if ". . ." in cand or "..." in cand:
            continue
        if _HEADING_RE.match(cand):
            return cand
    return current_heading


def extract_and_chunk_pdf(
    pdf_path: Path,
    doc_meta: DocumentMetadata,
    target_words: int = DEFAULT_CHUNK_WORDS,
    overlap_words: int = DEFAULT_OVERLAP_WORDS,
) -> list[DocumentChunk]:
    """Extract PDF text & tables page-by-page using PyMuPDF and build overlapping chunks."""
    if target_words <= 0:
        raise ValueError("target_words must be positive")
    if overlap_words < 0 or overlap_words >= target_words:
        raise ValueError("overlap_words must satisfy 0 <= overlap_words < target_words")

    chunks: list[DocumentChunk] = []
    current_heading = "Document Overview"

    with fitz.open(str(pdf_path)) as doc:
        total_pages = len(doc)
        for page_index in range(total_pages):
            page = doc[page_index]
            page_text = _normalize_page_text(page.get_text("text"))
            if not page_text:
                continue
            if _is_frontmatter_or_toc_page(page_text, page_index, total_pages):
                continue

            # Skip orphan figure-caption / blank-spacer stubs inside large manuals
            if total_pages > 8 and len(page_text.split()) < 14:
                continue

            md_tables = _extract_markdown_tables(page, page_text)
            table_flag = bool(md_tables) or _detect_possible_table(page_text)
            if md_tables:
                # Replace verbose unaligned raw table lines if page is overwhelmingly tabular, else append
                table_section = "[EXTRACTED TABLE STRUCTURE]\n" + "\n\n".join(md_tables)
                if table_section not in page_text:
                    page_text = page_text + "\n\n" + table_section

            paragraphs = [p.strip() for p in page_text.split("\n\n") if p.strip()]
            current_paras: list[str] = []
            current_words = 0
            chunk_heading = current_heading
            page_chunk_seq = 0

            def flush_chunk(paras: list[str], heading: str, seq: int) -> DocumentChunk:
                body = "\n\n".join(paras)
                wcount = len(body.split())
                cid = f"{doc_meta.source_id}_p{page_index + 1:04d}_c{seq:02d}"
                return DocumentChunk(
                    chunk_id=cid,
                    source_id=doc_meta.source_id,
                    source_title=doc_meta.title,
                    page_index=page_index,
                    page_number=page_index + 1,
                    section_heading=heading,
                    text=body,
                    word_count=wcount,
                    possible_table_flag=table_flag,
                )

            for para in paragraphs:
                new_heading = _detect_heading(para, current_heading)
                para_words = para.split()

                if len(para_words) > target_words:
                    if current_paras:
                        chunks.append(flush_chunk(current_paras, chunk_heading, page_chunk_seq))
                        page_chunk_seq += 1
                        current_paras = []
                        current_words = 0
                    step = target_words - overlap_words
                    for start in range(0, len(para_words), step):
                        slice_text = " ".join(para_words[start : start + target_words])
                        chunks.append(flush_chunk([slice_text], new_heading, page_chunk_seq))
                        page_chunk_seq += 1
                        if start + target_words >= len(para_words):
                            break
                    current_heading = new_heading
                    chunk_heading = new_heading
                    continue

                if current_words + len(para_words) > target_words and current_paras:
                    chunks.append(flush_chunk(current_paras, chunk_heading, page_chunk_seq))
                    page_chunk_seq += 1
                    overlap_paras: list[str] = []
                    ov_count = 0
                    for prev in reversed(current_paras):
                        pw = len(prev.split())
                        if ov_count + pw > overlap_words and overlap_paras:
                            break
                        overlap_paras.insert(0, prev)
                        ov_count += pw
                    current_paras = overlap_paras
                    current_words = ov_count
                    chunk_heading = new_heading

                if not current_paras:
                    chunk_heading = new_heading
                current_paras.append(para)
                current_words += len(para_words)
                current_heading = new_heading

            if current_paras:
                chunks.append(flush_chunk(current_paras, chunk_heading, page_chunk_seq))

    return chunks


def compute_corpus_fingerprint(
    docs: dict[str, DocumentMetadata],
    target_words: int,
    overlap_words: int,
) -> str:
    """Deterministic fingerprint over document SHA-256s and chunking settings."""
    payload = {
        "extraction_version": EXTRACTION_VERSION,
        "target_words": target_words,
        "overlap_words": overlap_words,
        "docs": {k: docs[k].sha256 for k in sorted(docs)},
    }
    return hashlib.sha256(json.dumps(payload, sort_keys=True).encode("utf-8")).hexdigest()


def ingest_registered_corpus(
    paths: RagPaths | None = None,
    target_words: int = DEFAULT_CHUNK_WORDS,
    overlap_words: int = DEFAULT_OVERLAP_WORDS,
) -> tuple[list[DocumentChunk], str]:
    """Ingest all registered PDFs into chunks and compute the corpus fingerprint."""
    paths = paths or RagPaths()
    registry = load_registry(paths)
    if not registry:
        raise FileNotFoundError(
            f"No documents registered at {paths.registry_file}. Register or download PDFs first."
        )

    all_chunks: list[DocumentChunk] = []
    for source_id in sorted(registry):
        meta = registry[source_id]
        pdf_path = paths.docs_dir / meta.local_filename
        if not pdf_path.exists():
            raise FileNotFoundError(f"Registered PDF missing on disk: {pdf_path}")
        all_chunks.extend(
            extract_and_chunk_pdf(
                pdf_path, meta, target_words=target_words, overlap_words=overlap_words
            )
        )

    fingerprint = compute_corpus_fingerprint(registry, target_words, overlap_words)
    return all_chunks, fingerprint


def save_chunks_json(chunks: list[DocumentChunk], out_path: Path) -> None:
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(
        json.dumps([asdict(c) for c in chunks], indent=2), encoding="utf-8"
    )
