"""Hybrid Union Dense (FAISS) + BM25 RRF retriever with heading-aware indexing."""

from __future__ import annotations

import json
import math
import os
import re
import threading
from collections import Counter
from dataclasses import asdict, dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import Protocol

import faiss
import numpy as np

from rag.config import (
    DEFAULT_CHUNK_WORDS,
    DEFAULT_OVERLAP_WORDS,
    DEFAULT_TOP_K,
    EMBEDDING_MODEL_NAME,
    RagPaths,
)
from rag.ingest import DocumentChunk, ingest_registered_corpus, save_chunks_json


_RDD_CODE_EXPANSIONS: dict[str, str] = {
    "D00": "longitudinal crack sealing filling asphalt",
    "D10": "transverse crack sealing filling reservoir",
    "D20": "alligator fatigue cracking structural failure full-depth thin overlay chip seal microsurfacing",
    "D40": "pothole patching repair spray-injection semi-permanent throw-and-roll cold-mix",
}


class TextEmbedder(Protocol):
    """Minimal embedding protocol so tests can inject deterministic mock embedders."""

    def encode(self, texts: list[str]) -> np.ndarray:
        ...


class SentenceTransformerEmbedder:
    """Lazy-loaded, thread-safe local CPU sentence-transformers wrapper."""

    def __init__(self, model_name: str = EMBEDDING_MODEL_NAME) -> None:
        self.model_name = model_name
        self._model = None
        self._load_lock = threading.Lock()

    def _ensure_loaded(self) -> None:
        if self._model is not None:
            return
        with self._load_lock:
            if self._model is not None:
                return
            from sentence_transformers import SentenceTransformer

            try:
                self._model = SentenceTransformer(
                    self.model_name, device="cpu", local_files_only=True
                )
            except OSError:
                self._model = SentenceTransformer(self.model_name, device="cpu")

    def encode(self, texts: list[str]) -> np.ndarray:
        self._ensure_loaded()
        assert self._model is not None
        vecs = self._model.encode(
            texts,
            batch_size=32,
            show_progress_bar=False,
            convert_to_numpy=True,
            normalize_embeddings=True,
        )
        return np.asarray(vecs, dtype=np.float32)


@dataclass(frozen=True)
class RetrievedChunk:
    """Retrieved document chunk paired with cosine similarity and BM25/RRF signals."""

    rank: int
    score: float
    chunk: DocumentChunk
    bm25_score: float = 0.0
    rrf_score: float = 0.0


def _l2_normalize(vecs: np.ndarray) -> np.ndarray:
    arr = np.asarray(vecs, dtype=np.float32)
    if arr.ndim == 1:
        arr = arr.reshape(1, -1)
    norms = np.linalg.norm(arr, axis=1, keepdims=True)
    norms = np.where(norms == 0.0, 1.0, norms)
    return arr / norms


def expand_road_query(query: str) -> str:
    """Append domain terminology when RDD2022 damage codes appear in a query."""
    clean = query.strip()
    if not clean:
        return clean
    extras: list[str] = []
    upper = clean.upper()
    for code, expansion in _RDD_CODE_EXPANSIONS.items():
        if re.search(rf"\b{code}\b", upper):
            extras.append(expansion)
    if not extras:
        return clean
    return f"{clean} ({' ; '.join(extras)})"


def build_or_load_index(
    paths: RagPaths | None = None,
    embedder: TextEmbedder | None = None,
    target_words: int = DEFAULT_CHUNK_WORDS,
    overlap_words: int = DEFAULT_OVERLAP_WORDS,
    force_rebuild: bool = False,
) -> dict:
    """Build FAISS IndexFlatIP idempotently; skip re-embedding if corpus is unchanged."""
    paths = paths or RagPaths()
    paths.index_dir.mkdir(parents=True, exist_ok=True)
    chunks, fingerprint = ingest_registered_corpus(
        paths=paths, target_words=target_words, overlap_words=overlap_words
    )
    if not chunks:
        raise RuntimeError("No text chunks extracted from registered PDFs.")

    if (
        not force_rebuild
        and paths.faiss_index_file.exists()
        and paths.chunks_file.exists()
        and paths.index_meta_file.exists()
    ):
        existing_meta = json.loads(paths.index_meta_file.read_text(encoding="utf-8"))
        if existing_meta.get("corpus_fingerprint") == fingerprint:
            return {**existing_meta, "status": "current (reused existing index)"}

    active_embedder = embedder or SentenceTransformerEmbedder()
    texts = [
        f"{c.section_heading}\n{c.text}" if c.section_heading else c.text
        for c in chunks
    ]
    vectors = _l2_normalize(active_embedder.encode(texts))
    dim = int(vectors.shape[1])

    index = faiss.IndexFlatIP(dim)
    index.add(vectors)

    tmp_idx = paths.faiss_index_file.with_suffix(".index.tmp")
    faiss.write_index(index, str(tmp_idx))
    os.replace(tmp_idx, paths.faiss_index_file)
    save_chunks_json(chunks, paths.chunks_file)

    meta = {
        "status": "rebuilt",
        "embedding_model": getattr(active_embedder, "model_name", "custom-embedder"),
        "dimension": dim,
        "chunk_count": len(chunks),
        "corpus_fingerprint": fingerprint,
        "index_bytes": paths.faiss_index_file.stat().st_size,
        "built_utc": datetime.now(timezone.utc).isoformat(),
    }
    tmp_meta = paths.index_meta_file.with_suffix(".json.tmp")
    tmp_meta.write_text(json.dumps(meta, indent=2), encoding="utf-8")
    os.replace(tmp_meta, paths.index_meta_file)
    return meta


class FaissRetriever:
    """Hybrid Union Dense (FAISS) + BM25 RRF retriever over persisted chunk metadata."""

    _TOKEN_RE = re.compile(r"[a-z0-9]+")
    _STOPWORDS: frozenset[str] = frozenset(
        {
            "a", "an", "and", "are", "as", "at", "be", "by", "can", "did", "do",
            "does", "for", "from", "how", "if", "in", "into", "is", "it", "of",
            "on", "or", "should", "that", "the", "these", "this", "those", "to",
            "was", "were", "what", "when", "where", "which", "who", "why", "will",
            "with",
        }
    )

    def __init__(
        self,
        paths: RagPaths | None = None,
        embedder: TextEmbedder | None = None,
    ) -> None:
        self.paths = paths or RagPaths()
        if not self.paths.faiss_index_file.exists() or not self.paths.chunks_file.exists():
            raise FileNotFoundError(
                f"FAISS index not found in {self.paths.index_dir}. Run index build first."
            )
        self.index = faiss.read_index(str(self.paths.faiss_index_file))
        raw_chunks = json.loads(self.paths.chunks_file.read_text(encoding="utf-8"))
        self.chunks = [DocumentChunk(**c) for c in raw_chunks]
        if int(self.index.ntotal) != len(self.chunks):
            raise RuntimeError(
                f"FAISS index vector count ({self.index.ntotal}) does not match chunks count ({len(self.chunks)}). Rebuild the RAG index."
            )
        self.embedder: TextEmbedder = embedder or SentenceTransformerEmbedder()
        self._build_bm25_stats()

    @staticmethod
    def _stem_token(tok: str) -> str:
        if len(tok) > 5 and tok.endswith("ing"):
            return tok[:-3]
        if len(tok) > 4 and tok.endswith("ed"):
            return tok[:-2]
        if len(tok) > 4 and tok.endswith("es") and not tok.endswith("ies"):
            return tok[:-2]
        if len(tok) > 3 and tok.endswith("s") and not tok.endswith("ss"):
            return tok[:-1]
        return tok

    @classmethod
    def _tokenize(cls, text: str) -> list[str]:
        return [
            cls._stem_token(t)
            for t in cls._TOKEN_RE.findall(text.lower())
            if t not in cls._STOPWORDS
        ]

    def _build_bm25_stats(self) -> None:
        self._doc_tfs: list[Counter[str]] = []
        self._doc_lens: list[int] = []
        df: Counter[str] = Counter()
        for chunk in self.chunks:
            tokens = self._tokenize(f"{chunk.section_heading} {chunk.text}")
            tf = Counter(tokens)
            self._doc_tfs.append(tf)
            self._doc_lens.append(len(tokens))
            df.update(tf.keys())
        n_docs = max(1, len(self.chunks))
        self._avgdl = sum(self._doc_lens) / n_docs if self._doc_lens else 1.0
        self._idf: dict[str, float] = {
            term: math.log(1.0 + (n_docs - freq + 0.5) / (freq + 0.5))
            for term, freq in df.items()
        }

    def _bm25_scores(self, query: str) -> list[float]:
        q_tokens = self._tokenize(query)
        if not q_tokens or not self.chunks:
            return [0.0] * len(self.chunks)
        k1 = 1.5
        b = 0.75
        scores: list[float] = []
        for tf, doc_len in zip(self._doc_tfs, self._doc_lens):
            s = 0.0
            for term in q_tokens:
                freq = tf.get(term, 0)
                if freq == 0:
                    continue
                idf = self._idf.get(term, 0.0)
                denom = freq + k1 * (1.0 - b + b * (doc_len / max(1.0, self._avgdl)))
                s += idf * (freq * (k1 + 1.0)) / denom
            scores.append(s)
        return scores

    def retrieve(
        self,
        query: str,
        top_k: int = DEFAULT_TOP_K,
        use_hybrid: bool = True,
        source_ids: list[str] | None = None,
    ) -> list[RetrievedChunk]:
        """Return top-k chunks via Union Dense+BM25 RRF while keeping cosine similarity scores."""
        clean_q = expand_road_query(query)
        if not clean_q:
            return []
        allowed_sources = set(source_ids) if source_ids else None
        k = min(max(1, top_k), len(self.chunks))
        pool_k = (
            len(self.chunks)
            if allowed_sources
            else (min(len(self.chunks), max(k * 10, 50)) if use_hybrid else k)
        )
        q_vec = _l2_normalize(self.embedder.encode([clean_q]))
        scores, indices = self.index.search(q_vec, pool_k)

        dense_scores: dict[int, float] = {}
        dense_ranks: dict[int, int] = {}
        for rank, (idx, score) in enumerate(zip(indices[0], scores[0]), start=1):
            if 0 <= idx < len(self.chunks):
                idx_int = int(idx)
                if allowed_sources and self.chunks[idx_int].source_id not in allowed_sources:
                    continue
                dense_scores[idx_int] = float(score)
                dense_ranks[idx_int] = len(dense_ranks) + 1

        if not use_hybrid:
            ordered = sorted(dense_ranks.keys(), key=lambda i: dense_ranks[i])[:k]
            bm25_raw = [0.0] * len(self.chunks)
            rrf_map = {idx: 1.0 / (60.0 + dense_ranks[idx]) for idx in ordered}
        else:
            bm25_raw = self._bm25_scores(clean_q)
            bm25_ranked = [
                idx
                for idx, val in sorted(
                    enumerate(bm25_raw), key=lambda kv: kv[1], reverse=True
                )
                if val > 0.0 and (not allowed_sources or self.chunks[idx].source_id in allowed_sources)
            ][:pool_k]
            bm25_ranks = {idx: r for r, idx in enumerate(bm25_ranked, start=1)}

            # True Union candidate pool: reconstruct exact dense cosine similarity for BM25-rescued chunks
            union_ids = list(dict.fromkeys([*dense_ranks.keys(), *bm25_ranks.keys()]))
            extra_rank = len(dense_ranks) + 1
            for idx in union_ids:
                if idx not in dense_scores:
                    try:
                        vec = np.asarray(self.index.reconstruct(idx), dtype=np.float32)
                        dense_scores[idx] = float(np.dot(q_vec[0], vec))
                    except Exception:
                        # Re-embed text directly if custom FAISS index does not support reconstruct()
                        try:
                            c_vec = _l2_normalize(self.embedder.encode([self.chunks[idx].text]))
                            dense_scores[idx] = float(np.dot(q_vec[0], c_vec[0]))
                        except Exception:
                            dense_scores[idx] = 0.0
                    dense_ranks[idx] = extra_rank
                    extra_rank += 1

            # Only apply BM25 RRF boost when dense similarity clears minimal topical floor (>= 0.25)
            rrf_k = 60.0
            rrf_map: dict[int, float] = {}
            for idx in union_ids:
                dense_term = 1.0 / (rrf_k + dense_ranks[idx])
                bm25_term = (
                    1.0 / (rrf_k + bm25_ranks[idx])
                    if (idx in bm25_ranks and dense_scores[idx] >= 0.25)
                    else 0.0
                )
                rrf_map[idx] = dense_term + bm25_term

            union_ids.sort(
                key=lambda idx: (rrf_map[idx], dense_scores[idx]),
                reverse=True,
            )
            ordered = union_ids[:k]

        return [
            RetrievedChunk(
                rank=rank,
                score=round(dense_scores[idx], 4),
                chunk=self.chunks[idx],
                bm25_score=round(bm25_raw[idx], 4),
                rrf_score=round(rrf_map.get(idx, 0.0), 6),
            )
            for rank, idx in enumerate(ordered, start=1)
        ]


def main() -> None:
    import argparse

    parser = argparse.ArgumentParser(description="Build or verify the local FAISS RAG index.")
    parser.add_argument("--force", action="store_true", help="Force rebuild embeddings and index")
    args = parser.parse_args()
    meta = build_or_load_index(force_rebuild=args.force)
    print(json.dumps(meta, indent=2))


if __name__ == "__main__":
    main()
