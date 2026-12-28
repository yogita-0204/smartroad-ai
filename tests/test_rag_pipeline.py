"""Offline unit and integration tests for Phase 4 PyMuPDF + FAISS RAG pipeline."""

from __future__ import annotations

from pathlib import Path

import pymupdf as fitz
import numpy as np

from rag.config import ABSTENTION_MESSAGE, RagPaths
from rag.document_registry import register_document
from rag.evaluate import evaluate_retrieval_set
from rag.generator import answer_question
from rag.ingest import _detect_heading, _normalize_page_text
from rag.retriever import FaissRetriever, build_or_load_index


class KeywordMockEmbedder:
    """Deterministic 4D keyword embedder so tests run locally without model downloads."""

    model_name = "mock-4d-embedder"

    def encode(self, texts: list[str]) -> np.ndarray:
        vecs = []
        for t in texts:
            low = t.lower()
            v = np.array(
                [
                    float("pothole" in low or "patch" in low or "tack" in low),
                    float("crack" in low or "seal" in low or "routing" in low),
                    float("compaction" in low or "roller" in low or "asphalt" in low),
                    0.05,
                ],
                dtype=np.float32,
            )
            norm = float(np.linalg.norm(v))
            vecs.append(v / norm if norm > 0 else v)
        return np.vstack(vecs)


def _create_sample_pdf(path: Path) -> None:
    doc = fitz.open()
    p1 = doc.new_page()
    p1.insert_text(
        (50, 72),
        "1. POTHOLE REPAIR PROCEDURE\n\n"
        "For permanent pothole patching in asphalt pavements, remove loose debris "
        "and standing water, square the edges, apply tack coat, and compact hot-mix asphalt.",
    )
    p2 = doc.new_page()
    p2.insert_text(
        (50, 72),
        "2. CRACK SEALING AND FILLING\n\n"
        "Transverse and longitudinal cracks should be cleaned with compressed air "
        "before applying rubberized asphalt sealant.",
    )
    doc.save(str(path))
    doc.close()


def test_rag_ingest_retrieve_cite_and_abstain(tmp_path: Path) -> None:
    paths = RagPaths(docs_dir=tmp_path / "docs", index_dir=tmp_path / "index")
    paths.docs_dir.mkdir(parents=True, exist_ok=True)
    pdf_path = paths.docs_dir / "manual.pdf"
    _create_sample_pdf(pdf_path)

    register_document(
        pdf_path=pdf_path,
        source_id="test_manual",
        title="Test Pavement Maintenance Manual",
        identifier="TEST-001",
        edition="2026",
        publication_date="2026-01",
        source_url="https://example.org/manual.pdf",
        license_status="Test fixture",
        paths=paths,
    )

    embedder = KeywordMockEmbedder()
    meta1 = build_or_load_index(paths=paths, embedder=embedder)
    assert meta1["status"] == "rebuilt"
    meta2 = build_or_load_index(paths=paths, embedder=embedder)
    assert "current" in meta2["status"]

    retriever = FaissRetriever(paths=paths, embedder=embedder)
    hits = retriever.retrieve("How should potholes be patched?", top_k=2)
    assert len(hits) >= 1
    assert hits[0].chunk.page_number == 1
    assert hits[0].chunk.source_id == "test_manual"

    # Answerable question calls mocked LLM and builds verified citations from retrieved metadata
    ans = answer_question(
        "How should potholes be patched?",
        retriever=retriever,
        top_k=2,
        min_similarity=0.5,
        llm_fn=lambda prompt: "Clean debris, square edges, apply tack coat, and compact [E1].",
    )
    assert ans.abstained is False
    assert ans.citations[0].page_number == 1
    assert ans.citations[0].source_title == "Test Pavement Maintenance Manual"

    # Unanswerable out-of-scope question triggers similarity abstention without calling LLM
    called = {"count": 0}

    def should_not_call(_: str) -> str:
        called["count"] += 1
        return "invented answer"

    unans = answer_question(
        "What is the GST tax rate for bridge toll plazas?",
        retriever=retriever,
        top_k=2,
        min_similarity=0.5,
        llm_fn=should_not_call,
    )
    assert unans.abstained is True
    assert ABSTENTION_MESSAGE in unans.answer
    assert called["count"] == 0

    eval_summary = evaluate_retrieval_set(
        retriever=retriever,
        eval_cases=[
            {
                "question": "How should potholes be patched?",
                "answerable": True,
                "expected_source_id": "test_manual",
                "expected_pages": [1],
            },
            {
                "question": "What is the GST tax rate for bridge toll plazas?",
                "answerable": False,
            },
        ],
        top_k=2,
        min_similarity=0.5,
    )
    assert eval_summary["mrr"] == 1.0
    assert eval_summary["abstention_threshold_accuracy"] == 1.0


def test_heading_merge_and_glossary_detection() -> None:
    raw = "1.2\nPothole Repair\n\n1.0 Intro . . . 1\n\n3.2.2 Semi-permanent\nDetails here.\n\nGlossary"
    normalized = _normalize_page_text(raw)
    assert "1.2 Pothole Repair" in normalized

    h1 = _detect_heading("1.2 Pothole Repair", "FOREWORD")
    assert h1 == "1.2 Pothole Repair"

    # TOC dot-leader lines must not overwrite the active heading.
    h_toc = _detect_heading("1.0 Intro . . . 1", h1)
    assert h_toc == "1.2 Pothole Repair"

    h2 = _detect_heading("3.2.2 Semi-permanent", h_toc)
    assert h2 == "3.2.2 Semi-permanent"

    h3 = _detect_heading("Glossary", h2)
    assert h3 == "Glossary"


def test_abstain_sentinel_not_leaked(tmp_path: Path) -> None:
    paths = RagPaths(docs_dir=tmp_path / "docs", index_dir=tmp_path / "index")
    paths.docs_dir.mkdir(parents=True, exist_ok=True)
    pdf_path = paths.docs_dir / "crack_manual.pdf"
    _create_sample_pdf(pdf_path)

    register_document(
        pdf_path=pdf_path,
        source_id="crack_manual",
        title="Crack Manual",
        identifier="CM-1",
        edition="Test",
        publication_date="2026-01",
        source_url="https://example.org/cm.pdf",
        license_status="Test fixture",
        paths=paths,
    )
    embedder = KeywordMockEmbedder()
    build_or_load_index(paths=paths, embedder=embedder, force_rebuild=True)
    retriever = FaissRetriever(paths=paths, embedder=embedder)
    res_bare = answer_question(
        question="How should cracks be cleaned before sealing?",
        retriever=retriever,
        top_k=1,
        min_similarity=0.1,
        llm_fn=lambda _: "ABSTAIN:",
    )
    assert res_bare.abstained is True
    assert res_bare.answer == ABSTENTION_MESSAGE
    assert "ABSTAIN:" not in res_bare.answer


def test_hybrid_bm25_rrf_reranks_exact_term(tmp_path: Path) -> None:
    paths = RagPaths(docs_dir=tmp_path / "docs", index_dir=tmp_path / "index")
    paths.docs_dir.mkdir(parents=True, exist_ok=True)
    pdf_path = paths.docs_dir / "hybrid.pdf"
    doc = fitz.open()
    p1 = doc.new_page()
    p1.insert_text((50, 72), "1.0 Overview\nGeneral pavement maintenance overview and pothole notes.")
    p2 = doc.new_page()
    p2.insert_text(
        (50, 72),
        "2.0 Longitudinal Cracks\nRoute and fill longitudinal cracks with rubberized asphalt sealant.",
    )
    doc.save(str(pdf_path))
    doc.close()

    register_document(
        pdf_path=pdf_path,
        source_id="hybrid_doc",
        title="Hybrid Test Manual",
        identifier="HYB-1",
        edition="2026",
        publication_date="2026-01",
        source_url="https://example.org/hyb.pdf",
        license_status="Test fixture",
        paths=paths,
    )

    class ConstantEmbedder:
        model_name = "const-embedder"

        def encode(self, texts: list[str]) -> np.ndarray:
            # Force identical dense vectors so BM25 RRF decides top rank deterministically.
            return np.ones((len(texts), 4), dtype=np.float32)

    embedder = ConstantEmbedder()
    build_or_load_index(paths=paths, embedder=embedder, force_rebuild=True)
    retriever = FaissRetriever(paths=paths, embedder=embedder)
    hits = retriever.retrieve("rubberized asphalt sealant longitudinal", top_k=1, use_hybrid=True)
    assert len(hits) == 1
    assert hits[0].chunk.page_number == 2


def test_citation_verifier_frontmatter_skip_and_rdd_expansion(tmp_path: Path) -> None:
    from rag.generator import verify_citations_in_answer
    from rag.ingest import _is_frontmatter_or_toc_page

    assert _is_frontmatter_or_toc_page("Technical Report Documentation Page\nForm DOT F 1700.7", 2, 50) is True
    assert _is_frontmatter_or_toc_page("3.2 Permanent Patching\nClean edges thoroughly.", 24, 50) is False

    cleaned, tags, ok = verify_citations_in_answer(
        "Use tack coat [E1]. Never trust invented ref [E9].", max_evidence_idx=2
    )
    assert "[E1]" in cleaned
    assert "[unverified-ref]" in cleaned
    assert tags == ["E1"]
    assert ok is False

    _, tags_ok, ok2 = verify_citations_in_answer("Apply sealant cleanly [E1].", max_evidence_idx=2)
    assert tags_ok == ["E1"]
    assert ok2 is True


def test_inspection_context_override_does_not_dilute_clean_match(tmp_path: Path) -> None:
    paths = RagPaths(docs_dir=tmp_path / "docs", index_dir=tmp_path / "index")
    paths.docs_dir.mkdir(parents=True, exist_ok=True)
    pdf_path = paths.docs_dir / "tack_manual.pdf"
    doc = fitz.open()
    p1 = doc.new_page()
    p1.insert_text((50, 72), "3.2 Patch Prep\nApply bituminous tack coat before hot mix pothole patching.")
    doc.save(str(pdf_path))
    doc.close()

    register_document(
        pdf_path=pdf_path,
        source_id="tack_doc",
        title="Tack Coat Manual",
        identifier="TK-1",
        edition="2026",
        publication_date="2026-01",
        source_url="https://example.org/tk.pdf",
        license_status="Test fixture",
        paths=paths,
    )

    class DilutingMockEmbedder:
        model_name = "diluting-mock"

        def encode(self, texts: list[str]) -> np.ndarray:
            vecs = []
            for t in texts:
                low = t.lower()
                if "pavement distress:" in low:
                    # Simulate semantic dilution when extra inspection tags are appended
                    vecs.append([0.0, 0.0, 1.0, 0.0])
                elif "tack coat" in low or "pothole" in low:
                    vecs.append([1.0, 0.0, 0.0, 0.0])
                else:
                    vecs.append([0.0, 1.0, 0.0, 0.0])
            return np.asarray(vecs, dtype=np.float32)

    embedder = DilutingMockEmbedder()
    build_or_load_index(paths=paths, embedder=embedder, force_rebuild=True)
    retriever = FaissRetriever(paths=paths, embedder=embedder)

    ans = answer_question(
        question="What preparation and tack coat steps are recommended before placing a hot mix pothole patch?",
        retriever=retriever,
        top_k=2,
        min_similarity=0.55,
        retrieval_query_override="What preparation and tack coat steps are recommended before placing a hot mix pothole patch? | pavement distress: D20 Alligator crack",
        llm_fn=lambda _: "Apply bituminous tack coat before placing the hot mix patch [E1].",
    )
    assert ans.abstained is False
    assert ans.max_retrieval_score >= 0.55
    assert ans.cited_tags == ["E1"]




