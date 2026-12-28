"""Configuration for Phase 4+ RAG ingestion, embeddings, FAISS+BM25 index, and generation."""

from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path

from computer_vision.config import REPO_ROOT

DEFAULT_RAG_DOCS_DIR: Path = REPO_ROOT / "data" / "rag_docs"
DEFAULT_RAG_INDEX_DIR: Path = REPO_ROOT / "data" / "rag_index"

EMBEDDING_MODEL_NAME: str = "sentence-transformers/all-MiniLM-L6-v2"
EXTRACTION_VERSION: str = "pymupdf-table-v3"

# Tunable starting baseline (~400-600 tokens / ~50-100 overlap using word approximation)
DEFAULT_CHUNK_WORDS: int = 360
DEFAULT_OVERLAP_WORDS: int = 60
DEFAULT_TOP_K: int = 5
# Calibrated against denoised FHWA manuals + preservation checklists
DEFAULT_MIN_SIMILARITY: float = 0.55

DEFAULT_GEMINI_MODEL: str = os.environ.get("SMARTROAD_GEMINI_MODEL", "gemini-3.5-flash-lite")

ABSTENTION_MESSAGE: str = (
    "The loaded documents do not contain enough evidence to answer this question."
)

PUBLIC_FHWA_DOCUMENTS: tuple[dict[str, str], ...] = (
    {
        "source_id": "fhwa_rd_99_168",
        "title": "Materials and Procedures for Repair of Potholes in Asphalt-Surfaced Pavements — Manual of Practice",
        "identifier": "FHWA-RD-99-168",
        "edition": "1999 LTPP Manual of Practice",
        "publication_date": "1999-09",
        "amendments": "None recorded",
        "source_url": "https://www.fhwa.dot.gov/publications/research/infrastructure/pavements/ltpp/99168/99168.pdf",
        "license_status": "Public domain (U.S. Federal Highway Administration, 17 U.S.C. § 105)",
        "local_filename": "fhwa_rd_99_168_pothole_repair.pdf",
    },
    {
        "source_id": "fhwa_rd_99_147",
        "title": "Materials and Procedures for Sealing and Filling Cracks in Asphalt-Surfaced Pavements — Manual of Practice",
        "identifier": "FHWA-RD-99-147",
        "edition": "1999 LTPP Manual of Practice",
        "publication_date": "1999-09",
        "amendments": "None recorded",
        "source_url": "https://www.fhwa.dot.gov/publications/research/infrastructure/pavements/ltpp/99147/99147a.pdf",
        "license_status": "Public domain (U.S. Federal Highway Administration, 17 U.S.C. § 105)",
        "local_filename": "fhwa_rd_99_147_crack_sealing.pdf",
    },
    {
        "source_id": "fhwa_crack_seal_checklist",
        "title": "FHWA Pavement Preservation Checklist Series 1: Crack Seal Application Checklist",
        "identifier": "FHWA-IF-02-005 / NCPP-1",
        "edition": "FHWA / FP2 Preservation Checklist Series",
        "publication_date": "2002-01",
        "amendments": "None recorded",
        "source_url": "https://www.pavementpreservation.org/wp-content/uploads/FHWA_Checklists/1%20-%20Crack%20Seal%20Checklist.pdf",
        "license_status": "Public domain (FHWA Pavement Preservation Program / NCPP)",
        "local_filename": "fhwa_crack_seal_checklist.pdf",
    },
    {
        "source_id": "fhwa_chip_seal_checklist",
        "title": "FHWA Pavement Preservation Checklist Series 2: Chip Seal Application Checklist",
        "identifier": "FHWA-IF-02-006 / NCPP-2",
        "edition": "FHWA / FP2 Preservation Checklist Series",
        "publication_date": "2002-01",
        "amendments": "None recorded",
        "source_url": "https://www.pavementpreservation.org/wp-content/uploads/FHWA_Checklists/2%20-%20Chip%20Seal%20Checklist.pdf",
        "license_status": "Public domain (FHWA Pavement Preservation Program / NCPP)",
        "local_filename": "fhwa_chip_seal_checklist.pdf",
    },
    {
        "source_id": "fhwa_thin_hma_checklist",
        "title": "FHWA Pavement Preservation Checklist Series 3: Thin Hot-Mix Asphalt Overlay Checklist",
        "identifier": "FHWA-IF-02-007 / NCPP-3",
        "edition": "FHWA / FP2 Preservation Checklist Series",
        "publication_date": "2002-01",
        "amendments": "None recorded",
        "source_url": "https://www.pavementpreservation.org/wp-content/uploads/FHWA_Checklists/3%20-%20Thin%20Hot-Mix%20Asphalt%20Checklist.pdf",
        "license_status": "Public domain (FHWA Pavement Preservation Program / NCPP)",
        "local_filename": "fhwa_thin_hma_overlay_checklist.pdf",
    },
    {
        "source_id": "fhwa_full_depth_concrete_checklist",
        "title": "FHWA Pavement Preservation Checklist Series 10: Full-Depth Repair of Portland Cement Concrete Pavements",
        "identifier": "FHWA / NCPP-10",
        "edition": "FHWA / FP2 Preservation Checklist Series",
        "publication_date": "2002-01",
        "amendments": "None recorded",
        "source_url": "https://www.pavementpreservation.org/wp-content/uploads/FHWA_Checklists/10%20-%20Full-Depth%20Concrete%20Repair%20Checklist.pdf",
        "license_status": "Public domain (FHWA Pavement Preservation Program / NCPP)",
        "local_filename": "fhwa_full_depth_concrete_checklist.pdf",
    },
    {
        "source_id": "fhwa_slurry_seal_checklist",
        "title": "FHWA Pavement Preservation Checklist Series 13: Slurry Seal Application Checklist",
        "identifier": "FHWA / NCPP-13",
        "edition": "FHWA / FP2 Preservation Checklist Series",
        "publication_date": "2002-01",
        "amendments": "None recorded",
        "source_url": "https://www.pavementpreservation.org/wp-content/uploads/FHWA_Checklists/13%20-%20Slurry%20Seal%20Checklist.pdf",
        "license_status": "Public domain (FHWA Pavement Preservation Program / NCPP)",
        "local_filename": "fhwa_slurry_seal_checklist.pdf",
    },
    {
        "source_id": "fhwa_microsurfacing_checklist",
        "title": "FHWA Pavement Preservation Checklist Series 5: Microsurfacing Application Checklist",
        "identifier": "FHWA / NCPP-5",
        "edition": "FHWA / FP2 Preservation Checklist Series",
        "publication_date": "2002-01",
        "amendments": "None recorded",
        "source_url": "https://www.pavementpreservation.org/wp-content/uploads/FHWA_Checklists/5%20-%20Microsurfacing%20Checklist.pdf",
        "license_status": "Public domain (FHWA Pavement Preservation Program / NCPP)",
        "local_filename": "fhwa_microsurfacing_checklist.pdf",
    },
    {
        "source_id": "ilo_nrrda_india_rural_roads",
        "title": "Managing Maintenance of Rural Roads in India (NRRDA / PMGSY Handbook)",
        "identifier": "NRRDA-MoRD-ILO-2015",
        "edition": "January 2015 (National Rural Roads Development Agency / Ministry of Rural Development, Govt. of India & ILO)",
        "publication_date": "2015-01",
        "amendments": "None recorded",
        "source_url": "https://www.ilo.org/sites/default/files/wcmsp5/groups/public/%40ed_emp/%40emp_policy/%40invest/documents/publication/wcms_431682.pdf",
        "license_status": "Open institutional publication (ILO / NRRDA Ministry of Rural Development, Govt. of India)",
        "local_filename": "ilo_nrrda_india_rural_road_maintenance.pdf",
    },
)


@dataclass(frozen=True)
class RagPaths:
    """Resolved filesystem paths for approved maintenance PDFs and FAISS index."""

    docs_dir: Path = DEFAULT_RAG_DOCS_DIR
    index_dir: Path = DEFAULT_RAG_INDEX_DIR

    @property
    def registry_file(self) -> Path:
        return self.docs_dir / "document_registry.json"

    @property
    def faiss_index_file(self) -> Path:
        return self.index_dir / "faiss.index"

    @property
    def chunks_file(self) -> Path:
        return self.index_dir / "chunks.json"

    @property
    def index_meta_file(self) -> Path:
        return self.index_dir / "index_meta.json"
