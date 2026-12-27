"""Governance registry and public-domain downloader for maintenance PDFs."""

from __future__ import annotations

import argparse
import hashlib
import json
import urllib.request
from dataclasses import asdict, dataclass
from datetime import datetime, timezone
from pathlib import Path

from rag.config import PUBLIC_FHWA_DOCUMENTS, RagPaths


@dataclass(frozen=True)
class DocumentMetadata:
    """Provenance and permission record for one approved maintenance document."""

    source_id: str
    title: str
    identifier: str
    edition: str
    publication_date: str
    amendments: str
    source_url: str
    license_status: str
    local_filename: str
    sha256: str
    date_acquired_utc: str


def compute_file_sha256(path: Path) -> str:
    """Compute SHA-256 hex digest of a PDF file."""
    h = hashlib.sha256()
    with path.open("rb") as f:
        while block := f.read(1024 * 1024):
            h.update(block)
    return h.hexdigest()


def load_registry(paths: RagPaths | None = None) -> dict[str, DocumentMetadata]:
    """Load registered document records from JSON."""
    paths = paths or RagPaths()
    if not paths.registry_file.exists():
        return {}
    raw = json.loads(paths.registry_file.read_text(encoding="utf-8"))
    return {k: DocumentMetadata(**v) for k, v in raw.get("documents", {}).items()}


def register_document(
    pdf_path: Path,
    source_id: str,
    title: str,
    identifier: str,
    edition: str,
    publication_date: str,
    source_url: str,
    license_status: str,
    amendments: str = "None recorded",
    paths: RagPaths | None = None,
) -> DocumentMetadata:
    """Validate a local PDF and record its provenance, edition, license, and checksum."""
    paths = paths or RagPaths()
    paths.docs_dir.mkdir(parents=True, exist_ok=True)
    if not pdf_path.exists() or pdf_path.suffix.lower() != ".pdf":
        raise FileNotFoundError(f"Expected an existing PDF file, got: {pdf_path}")

    existing = load_registry(paths)
    rec = DocumentMetadata(
        source_id=source_id,
        title=title,
        identifier=identifier,
        edition=edition,
        publication_date=publication_date,
        amendments=amendments,
        source_url=source_url,
        license_status=license_status,
        local_filename=pdf_path.name,
        sha256=compute_file_sha256(pdf_path),
        date_acquired_utc=datetime.now(timezone.utc).isoformat(),
    )
    existing[source_id] = rec
    payload = {"documents": {k: asdict(v) for k, v in sorted(existing.items())}}
    paths.registry_file.write_text(json.dumps(payload, indent=2), encoding="utf-8")
    return rec


def register_custom_sop_pdf(
    pdf_path: Path,
    title: str,
    identifier: str,
    edition: str = "Organization-Approved Local SOP",
    publication_date: str = "Custom",
    license_status: str = "Local organization-supplied manual (not redistributed)",
    paths: RagPaths | None = None,
) -> DocumentMetadata:
    """Register a user-supplied maintenance/IRC/DOT PDF locally into the governance registry."""
    import re

    paths = paths or RagPaths()
    if not pdf_path.exists() or pdf_path.suffix.lower() != ".pdf":
        raise FileNotFoundError(f"Expected a PDF file, got: {pdf_path}")
    header = pdf_path.read_bytes()[:5]
    if header != b"%PDF-":
        raise ValueError("Uploaded file does not have a valid %PDF header.")

    slug = re.sub(r"[^a-z0-9]+", "_", identifier.lower() or pdf_path.stem.lower()).strip("_")[:48]
    if not slug:
        slug = "custom_sop"
    source_id = f"org_{slug}"
    return register_document(
        pdf_path=pdf_path,
        source_id=source_id,
        title=title.strip() or pdf_path.stem,
        identifier=identifier.strip() or slug.upper(),
        edition=edition,
        publication_date=publication_date,
        source_url="local://approved-sop",
        license_status=license_status,
        paths=paths,
    )


def download_public_fhwa_manuals(
    paths: RagPaths | None = None,
    force: bool = False,
) -> list[DocumentMetadata]:
    """Download public-domain FHWA maintenance manuals and register provenance."""
    paths = paths or RagPaths()
    paths.docs_dir.mkdir(parents=True, exist_ok=True)
    registered: list[DocumentMetadata] = []

    for doc in PUBLIC_FHWA_DOCUMENTS:
        target = paths.docs_dir / doc["local_filename"]
        if not target.exists() or force:
            req = urllib.request.Request(
                doc["source_url"], headers={"User-Agent": "SmartRoad-AI/1.0"}
            )
            with urllib.request.urlopen(req, timeout=60) as resp:
                data = resp.read()
            if not data.startswith(b"%PDF"):
                raise RuntimeError(f"Downloaded file from {doc['source_url']} is not a valid PDF.")
            target.write_bytes(data)

        rec = register_document(
            pdf_path=target,
            source_id=doc["source_id"],
            title=doc["title"],
            identifier=doc["identifier"],
            edition=doc["edition"],
            publication_date=doc["publication_date"],
            amendments=doc["amendments"],
            source_url=doc["source_url"],
            license_status=doc["license_status"],
            paths=paths,
        )
        registered.append(rec)
    return registered


def main() -> None:
    parser = argparse.ArgumentParser(description="Download and register approved public FHWA PDFs.")
    parser.add_argument("--force", action="store_true", help="Re-download existing PDFs")
    args = parser.parse_args()
    docs = download_public_fhwa_manuals(force=args.force)
    for d in docs:
        print(f"Registered {d.source_id}: {d.local_filename} (sha256={d.sha256[:12]})")


if __name__ == "__main__":
    main()
