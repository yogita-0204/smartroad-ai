"""Retrieval and bidirectional abstention evaluation metrics for Phase 4 RAG."""

from __future__ import annotations

import json
from pathlib import Path

from rag.config import DEFAULT_MIN_SIMILARITY, DEFAULT_TOP_K
from rag.retriever import FaissRetriever


def evaluate_retrieval_set(
    retriever: FaissRetriever,
    eval_cases: list[dict],
    top_k: int = DEFAULT_TOP_K,
    min_similarity: float = DEFAULT_MIN_SIMILARITY,
) -> dict:
    """Compute Precision@k, Recall@k, MRR, false abstention, and abstention accuracy.

    Each eval case dict may specify:
      - question: str
      - answerable: bool
      - expected_source_id: str (optional)
      - expected_pages: list[int] (optional, 1-based page numbers)
    """
    answerable_cases = [c for c in eval_cases if c.get("answerable", True)]
    unanswerable_cases = [c for c in eval_cases if not c.get("answerable", True)]

    precisions: list[float] = []
    recalls: list[float] = []
    rrs: list[float] = []
    answerable_pass = 0
    false_abstentions: list[str] = []
    per_case_results: list[dict] = []

    for case in answerable_cases:
        q = case["question"]
        exp_src = case.get("expected_source_id")
        exp_pages = set(case.get("expected_pages", []))
        hits = retriever.retrieve(q, top_k=top_k)

        matched_pages: set[int] = set()
        relevant_ranks: list[int] = []
        for h in hits:
            src_ok = (exp_src is None) or (h.chunk.source_id == exp_src)
            page_ok = (not exp_pages) or (h.chunk.page_number in exp_pages)
            if src_ok and page_ok:
                relevant_ranks.append(h.rank)
                matched_pages.add(h.chunk.page_number)

        p_at_k = len(relevant_ranks) / max(1, len(hits))
        r_at_k = (
            (len(matched_pages) / len(exp_pages))
            if exp_pages
            else (1.0 if relevant_ranks else 0.0)
        )
        mrr = (1.0 / relevant_ranks[0]) if relevant_ranks else 0.0
        max_score = max((h.score for h in hits), default=0.0)
        cleared_gate = bool(hits) and max_score >= min_similarity
        if cleared_gate:
            answerable_pass += 1
        else:
            false_abstentions.append(f"{q} (max_score={max_score:.4f})")

        precisions.append(p_at_k)
        recalls.append(r_at_k)
        rrs.append(mrr)
        per_case_results.append(
            {
                "question": q,
                "answerable": True,
                "max_score": max_score,
                "cleared_abstention_gate": cleared_gate,
                "top_hit": (
                    f"{hits[0].chunk.source_id} p.{hits[0].chunk.page_number}" if hits else None
                ),
                "precision_at_k": round(p_at_k, 4),
                "recall_at_k": round(r_at_k, 4),
                "mrr": round(mrr, 4),
            }
        )

    abstain_correct = 0
    for case in unanswerable_cases:
        q = case["question"]
        hits = retriever.retrieve(q, top_k=top_k)
        max_score = max((h.score for h in hits), default=0.0)
        did_abstain = max_score < min_similarity
        if did_abstain:
            abstain_correct += 1
        per_case_results.append(
            {
                "question": q,
                "answerable": False,
                "max_score": max_score,
                "abstained_by_threshold": did_abstain,
            }
        )

    return {
        "top_k": top_k,
        "min_similarity": min_similarity,
        "answerable_count": len(answerable_cases),
        "unanswerable_count": len(unanswerable_cases),
        "mean_precision_at_k": round(sum(precisions) / max(1, len(precisions)), 4),
        "mean_recall_at_k": round(sum(recalls) / max(1, len(recalls)), 4),
        "mrr": round(sum(rrs) / max(1, len(rrs)), 4),
        "answerable_gate_pass_rate": (
            round(answerable_pass / len(answerable_cases), 4)
            if answerable_cases
            else None
        ),
        "false_abstention_count": len(false_abstentions),
        "abstention_threshold_accuracy": (
            round(abstain_correct / len(unanswerable_cases), 4)
            if unanswerable_cases
            else None
        ),
        "cases": per_case_results,
    }


def load_eval_set(path: Path) -> list[dict]:
    return json.loads(path.read_text(encoding="utf-8"))


def main() -> None:
    import argparse
    from rag.config import REPO_ROOT

    parser = argparse.ArgumentParser(description="Evaluate dense+BM25 RRF retrieval and abstention.")
    parser.add_argument(
        "--eval-file",
        type=Path,
        default=REPO_ROOT / "configs" / "rag_eval_set.json",
    )
    parser.add_argument("--top-k", type=int, default=DEFAULT_TOP_K)
    parser.add_argument("--min-similarity", type=float, default=DEFAULT_MIN_SIMILARITY)
    args = parser.parse_args()

    retriever = FaissRetriever()
    cases = load_eval_set(args.eval_file)
    report = evaluate_retrieval_set(
        retriever=retriever,
        eval_cases=cases,
        top_k=args.top_k,
        min_similarity=args.min_similarity,
    )
    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()
