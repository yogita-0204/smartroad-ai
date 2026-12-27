"""End-to-end SQLite persistence, review separation, and PDF/CSV report tests."""

from __future__ import annotations

import csv
from pathlib import Path

import pymupdf as fitz

from computer_vision.detector import Detection
from database.sqlite_store import InspectionStore
from inspection.models import build_inspection_rag_context
from inspection.reports import export_inspection_csv, export_inspection_pdf


def test_sqlite_immutable_predictions_and_report_exports(tmp_path: Path) -> None:
    store = InspectionStore(db_path=tmp_path / "test_smartroad.db")
    dets = [
        Detection(3, "D40", 0.85, (10.0, 20.0, 100.0, 90.0), "yolo11n-rdd2022", "sha256:abc", timestamp_sec=1.5, frame_index=15),
        Detection(0, "D00", 0.61, (30.0, 40.0, 80.0, 120.0), "yolo11n-rdd2022", "sha256:abc", timestamp_sec=2.0, frame_index=20),
    ]
    insp_id = store.create_inspection(
        media_type="video",
        file_path="uploads/clip_001.mp4",
        detections=dets,
        inspector_note="Dry weather morning pass",
    )

    loaded = store.get_inspection(insp_id)
    assert loaded is not None
    insp, preds, _ = loaded
    assert len(preds) == 2
    assert all(p.review_status == "pending" for p in preds)

    # Human reviews prediction 1 as confirmed and prediction 2 as rejected
    assert store.update_review(insp_id, preds[0].id, "confirmed", "Clear pothole on wheel path")
    assert store.update_review(insp_id, preds[1].id, "rejected", "Shadow artifact")

    # Add grounded guidance record linked to inspection
    ctx = build_inspection_rag_context(insp, store.get_inspection(insp_id)[1])  # type: ignore[index]
    assert "D40" in ctx
    assert "D00" not in ctx  # rejected prediction is not listed as confirmed

    store.save_guidance(
        inspection_id=insp_id,
        question="What patching steps apply to asphalt potholes?",
        answer="Clean debris, apply tack coat, compact patch material [E1].",
        abstained=False,
        citations=[
            {
                "evidence_tag": "E1",
                "source_id": "fhwa_rd_99_168",
                "source_title": "FHWA Pothole Repair Manual",
                "page_number": 12,
                "section_heading": "Patching Procedure",
                "score": 0.71,
            }
        ],
    )

    insp2, preds2, guid2 = store.get_inspection(insp_id)  # type: ignore[misc]
    # Original AI prediction fields must remain untouched
    assert preds2[0].confidence == 0.85
    assert preds2[0].class_name == "D40"
    assert preds2[0].review_status == "confirmed"
    assert preds2[1].review_status == "rejected"

    csv_path = export_inspection_csv(insp2, preds2, tmp_path / "report.csv")
    rows = list(csv.DictReader(csv_path.open(encoding="utf-8")))
    assert len(rows) == 2
    assert rows[0]["human_review_status"] == "confirmed"
    assert rows[1]["human_review_status"] == "rejected"

    pdf_path = export_inspection_pdf(insp2, preds2, guid2, tmp_path / "report.pdf")
    assert pdf_path.exists()
    with fitz.open(str(pdf_path)) as doc:
        pdf_text = "\n".join(page.get_text("text") for page in doc)
    assert "CONFIRMED" in pdf_text
    assert "REJECTED" in pdf_text
    assert "FHWA Pothole Repair Manual" in pdf_text
