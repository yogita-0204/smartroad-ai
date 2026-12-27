"""Document-grounded maintenance guidance generator with strict citations and verification."""

from __future__ import annotations

import os
import re
from dataclasses import asdict, dataclass, field
from typing import Callable

from dotenv import load_dotenv

from rag.config import (
    ABSTENTION_MESSAGE,
    DEFAULT_GEMINI_MODEL,
    DEFAULT_MIN_SIMILARITY,
    DEFAULT_TOP_K,
)
from rag.retriever import FaissRetriever, RetrievedChunk

load_dotenv()

_CITE_TAG_RE = re.compile(r"\[E(\d+)\]")


@dataclass(frozen=True)
class CitationItem:
    """Verified citation built strictly from retrieved chunk metadata."""

    evidence_tag: str
    source_id: str
    source_title: str
    page_number: int
    section_heading: str
    chunk_id: str
    score: float
    possible_table_flag: bool
    snippet: str
    bm25_score: float = 0.0


@dataclass(frozen=True)
class RagAnswer:
    """Structured grounded guidance response."""

    question: str
    answer: str
    abstained: bool
    citations: list[CitationItem]
    max_retrieval_score: float
    provider_used: str
    cited_tags: list[str] = field(default_factory=list)
    grounding_verified: bool = True

    def citations_as_dicts(self) -> list[dict]:
        return [asdict(c) for c in self.citations]


def _resolve_active_model(model_name: str | None = None) -> str:
    return (
        model_name
        or os.environ.get("SMARTROAD_GEMINI_MODEL", DEFAULT_GEMINI_MODEL).strip()
        or DEFAULT_GEMINI_MODEL
    )


def _build_citations(retrieved: list[RetrievedChunk]) -> list[CitationItem]:
    citations: list[CitationItem] = []
    for idx, item in enumerate(retrieved, start=1):
        c = item.chunk
        snippet = c.text[:280].replace("\n", " ").strip()
        if len(c.text) > 280:
            snippet += "..."
        citations.append(
            CitationItem(
                evidence_tag=f"E{idx}",
                source_id=c.source_id,
                source_title=c.source_title,
                page_number=c.page_number,
                section_heading=c.section_heading,
                chunk_id=c.chunk_id,
                score=item.score,
                possible_table_flag=c.possible_table_flag,
                snippet=snippet,
                bm25_score=item.bm25_score,
            )
        )
    return citations


def _build_grounded_prompt(
    question: str,
    retrieved: list[RetrievedChunk],
    inspection_context: str | None = None,
    mode: str = "qa",
) -> str:
    evidence_blocks = []
    for idx, item in enumerate(retrieved, start=1):
        c = item.chunk
        table_note = " [NOTE: possible table/multi-column page]" if c.possible_table_flag else ""
        evidence_blocks.append(
            f"[E{idx}] Source: {c.source_title} | Page: {c.page_number} | Section: {c.section_heading}{table_note}\n"
            f"{c.text}"
        )

    parts = [
        "You are a civil road-maintenance decision-support assistant for SmartRoad AI.",
        "Rules:",
        "1. Answer ONLY using the provided evidence excerpts [E1]..[En].",
        "2. Do NOT invent citations, clause numbers, repair costs, GPS locations, structural safety certifications, or engineering severity levels.",
        "3. Cite EVERY factual claim inline using exact evidence tags like [E1] or [E2]. Never cite a tag not in [E1]..[En].",
        "4. Separate direct manual requirements from plain-language summary.",
        "5. If the provided evidence does not adequately answer the question, respond starting with exact prefix: ABSTAIN:",
    ]
    if mode == "playbook":
        parts.extend(
            [
                "\nFormatting goal (Evidence-Linked Maintenance Playbook):",
                "- **Surface Preparation & Pre-Checks** (clean/dry requirements, prerequisite repairs)",
                "- **Approved Materials & Compatibility** (sealants, mixes, tack coats, aggregate specs)",
                "- **Equipment & Placement Procedure** (methods, compaction, temperature/heating controls)",
                "- **Worker Safety & Operational Limits** (traffic control, weather/seasonal limits)",
                "- **Scope & Evidence Gaps** (distress classes or engineering specs not covered by loaded manuals)",
            ]
        )

    if inspection_context and inspection_context.strip():
        parts.append(
            "\n--- INSPECTION CONTEXT (Human review status & notes) ---\n"
            + inspection_context.strip()
        )

    parts.append("\n--- RETRIEVED EVIDENCE ---\n" + "\n\n".join(evidence_blocks))
    parts.append(f"\n--- USER QUESTION ---\n{question.strip()}")
    return "\n".join(parts)


def verify_citations_in_answer(
    answer_text: str,
    max_evidence_idx: int,
) -> tuple[str, list[str], bool]:
    """Verify [E#] tags in generated text match retrieved evidence bounds [1..max_evidence_idx]."""
    valid_tags: list[str] = []
    invalid_found = False

    def _replace_match(m: re.Match[str]) -> str:
        nonlocal invalid_found
        idx = int(m.group(1))
        if 1 <= idx <= max_evidence_idx:
            tag = f"E{idx}"
            if tag not in valid_tags:
                valid_tags.append(tag)
            return m.group(0)
        invalid_found = True
        return "[unverified-ref]"

    cleaned = _CITE_TAG_RE.sub(_replace_match, answer_text).strip()
    grounding_ok = bool(valid_tags) and not invalid_found
    return cleaned, valid_tags, grounding_ok


def call_gemini_llm(prompt: str, model_name: str | None = None) -> str:
    """Call Google Gemini API deterministically using GEMINI_API_KEY from env."""
    load_dotenv()
    api_key = os.environ.get("GEMINI_API_KEY", "").strip()
    if not api_key or api_key == "your_gemini_api_key_here":
        raise RuntimeError(
            "GEMINI_API_KEY is not set. Add GEMINI_API_KEY=... to your local .env file "
            "(see .env.example) to enable LLM answer generation."
        )
    resolved_model = _resolve_active_model(model_name)
    from google import genai
    from google.genai import types

    client = genai.Client(api_key=api_key)
    response = client.models.generate_content(
        model=resolved_model,
        contents=prompt,
        config=types.GenerateContentConfig(temperature=0.1),
    )
    return (response.text or "").strip()


def answer_question(
    question: str,
    retriever: FaissRetriever,
    inspection_context: str | None = None,
    top_k: int = DEFAULT_TOP_K,
    min_similarity: float = DEFAULT_MIN_SIMILARITY,
    llm_fn: Callable[[str], str] | None = None,
    mode: str = "qa",
    retrieval_query_override: str | None = None,
) -> RagAnswer:
    """Retrieve supporting chunks, check abstention gate, generate & verify grounded guidance."""
    clean_q = question.strip()
    if not clean_q:
        return RagAnswer(
            question=question,
            answer=ABSTENTION_MESSAGE,
            abstained=True,
            citations=[],
            max_retrieval_score=0.0,
            provider_used="none",
            cited_tags=[],
            grounding_verified=False,
        )

    ret_query = (retrieval_query_override or clean_q).strip()
    retrieved = retriever.retrieve(ret_query, top_k=top_k)
    max_score = max((r.score for r in retrieved), default=0.0)
    citations = _build_citations(retrieved)

    if not retrieved or max_score < min_similarity:
        return RagAnswer(
            question=clean_q,
            answer=(
                f"{ABSTENTION_MESSAGE} "
                f"(Max retrieval similarity {max_score:.3f} is below threshold {min_similarity:.2f}.)"
            ),
            abstained=True,
            citations=citations,
            max_retrieval_score=max_score,
            provider_used="abstention-gate",
            cited_tags=[],
            grounding_verified=True,
        )

    prompt = _build_grounded_prompt(
        clean_q,
        retrieved,
        inspection_context=inspection_context,
        mode=mode,
    )
    call_fn = llm_fn or call_gemini_llm
    active_model = _resolve_active_model()
    provider_label = "custom-mock" if llm_fn is not None else f"gemini:{active_model}"

    raw_answer = call_fn(prompt)
    abstain_match = re.search(r"(?:^|\n)\s*ABSTAIN\s*:", raw_answer or "", flags=re.IGNORECASE)
    ends_abstain = bool((raw_answer or "").strip().upper().endswith("ABSTAIN:"))
    cleaned_abstain = re.sub(r"\s*ABSTAIN\s*:\s*", " ", raw_answer or "", flags=re.IGNORECASE).strip()

    if not raw_answer or abstain_match or ends_abstain:
        final_answer = (
            f"{ABSTENTION_MESSAGE} {cleaned_abstain}".strip()
            if cleaned_abstain and cleaned_abstain.lower() not in ABSTENTION_MESSAGE.lower()
            else ABSTENTION_MESSAGE
        )
        return RagAnswer(
            question=clean_q,
            answer=final_answer,
            abstained=True,
            citations=citations,
            max_retrieval_score=max_score,
            provider_used=provider_label,
            cited_tags=[],
            grounding_verified=True,
        )

    verified_answer, cited_tags, grounding_ok = verify_citations_in_answer(
        raw_answer, max_evidence_idx=len(citations)
    )
    return RagAnswer(
        question=clean_q,
        answer=verified_answer,
        abstained=False,
        citations=citations,
        max_retrieval_score=max_score,
        provider_used=provider_label,
        cited_tags=cited_tags,
        grounding_verified=grounding_ok,
    )
