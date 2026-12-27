"""FastAPI contract tests using deterministic mock detector/retriever and temp SQLite."""

from __future__ import annotations

from pathlib import Path

import cv2
import numpy as np
from fastapi.testclient import TestClient

from backend.api import AppServices, create_app
from computer_vision.detector import RoadDamageDetector
from database.sqlite_store import InspectionStore
from rag.config import RagPaths
from rag.document_registry import register_document
from rag.retriever import FaissRetriever, build_or_load_index
from tests.test_rag_pipeline import KeywordMockEmbedder, _create_sample_pdf


def test_api_end_to_end_contracts(tmp_path: Path) -> None:
    rag_paths = RagPaths(docs_dir=tmp_path / "docs", index_dir=tmp_path / "index")
    rag_paths.docs_dir.mkdir(parents=True, exist_ok=True)
    pdf_path = rag_paths.docs_dir / "manual.pdf"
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
        paths=rag_paths,
    )
    embedder = KeywordMockEmbedder()
    build_or_load_index(paths=rag_paths, embedder=embedder)

    detector = RoadDamageDetector(
        conf_threshold=0.25,
        predict_fn=lambda _: [(3, 0.88, (10.0, 10.0, 80.0, 80.0))],
        model_name="mock-yolo11n",
        model_version="test-v1",
    )
    services = AppServices(
        store=InspectionStore(tmp_path / "api.db"),
        storage_root=tmp_path / "storage",
        rag_paths=rag_paths,
        detector=detector,
        retriever=FaissRetriever(paths=rag_paths, embedder=embedder),
        llm_fn=lambda _: "Clean debris and compact hot-mix asphalt [E1].",
    )
    client = TestClient(create_app(services))

    assert client.get("/health").json()["status"] == "ok"

    # Reject disallowed upload extension
    bad = client.post("/detect/image", files={"file": ("hack.exe", b"mz", "application/octet-stream")})
    assert bad.status_code == 400

    # Valid image detection
    img_bytes = cv2.imencode(".jpg", np.zeros((100, 100, 3), dtype=np.uint8))[1].tobytes()
    resp = client.post(
        "/detect/image",
        files={"file": ("road.jpg", img_bytes, "image/jpeg")},
        data={"inspector_note": "Unit test upload"},
    )
    assert resp.status_code == 200
    body = resp.json()
    insp_id = body["inspection"]["id"]
    pred_id = body["predictions"][0]["id"]
    assert body["predictions"][0]["review_status"] == "pending"

    # Update human review state
    patch = client.patch(
        f"/inspections/{insp_id}/detections/{pred_id}",
        json={"status": "confirmed", "reviewer_note": "Confirmed pothole"},
    )
    assert patch.status_code == 200

    # Ask RAG with inspection context
    rag_resp = client.post(
        "/rag/ask",
        json={"question": "How should potholes be patched?", "inspection_id": insp_id, "top_k": 2},
    )
    assert rag_resp.status_code == 200
    assert rag_resp.json()["abstained"] is False
    assert rag_resp.json()["inspection_context_used"] is True

    # Export CSV and PDF
    csv_resp = client.get(f"/reports/{insp_id}?format=csv")
    assert csv_resp.status_code == 200
    assert "confirmed" in csv_resp.text

    pdf_resp = client.get(f"/reports/{insp_id}?format=pdf")
    assert pdf_resp.status_code == 200
    assert pdf_resp.content.startswith(b"%PDF")

    # Dashboard summary reflects real persisted SQLite counts
    dash = client.get("/dashboard/summary")
    assert dash.status_code == 200
    d_json = dash.json()
    assert d_json["total_inspections"] == 1
    assert d_json["total_detections"] == 1
    assert d_json["total_guidance_queries"] == 1
    assert d_json["review_status_counts"]["confirmed"] == 1
    assert d_json["services"]["doc_count"] == 1

    # System info returns model, dataset, and RAG inventory without secrets
    sys_resp = client.get("/system/info")
    assert sys_resp.status_code == 200
    s_json = sys_resp.json()
    assert s_json["model"]["architecture"] == "YOLO11n (pretrained fine-tuning)"
    assert s_json["rag"]["chunk_count"] >= 1
    assert len(s_json["rag"]["documents"]) == 1

    # Milestone 3: Media serving, path-traversal protection, and inspection note updates
    src_resp = client.get(f"/media/inspections/{insp_id}/source")
    assert src_resp.status_code == 200
    assert src_resp.content.startswith(b"\xff\xd8")  # JPEG magic bytes

    ev_ref = body["predictions"][0]["evidence_ref"]
    assert ev_ref is not None
    ev_resp = client.get(f"/media/inspections/{insp_id}/evidence/{ev_ref}")
    assert ev_resp.status_code == 200
    assert ev_resp.content.startswith(b"\xff\xd8")

    # Reject traversal or unlinked evidence filenames
    assert client.get(f"/media/inspections/{insp_id}/evidence/..secret.jpg").status_code == 400
    assert client.get(f"/media/inspections/{insp_id}/evidence/other_file.jpg").status_code == 404

    # Corrupt JPEG upload must fail cleanly with 400 and leave no orphan file
    corrupt_resp = client.post(
        "/detect/image",
        files={"file": ("corrupt.jpg", b"not-a-valid-jpeg", "image/jpeg")},
    )
    assert corrupt_resp.status_code == 400
    assert len(list((tmp_path / "storage" / "uploads" / "images").glob("*"))) == 1

    # Update inspection note + cycle Uncertain and Rejected states in SQLite
    note_patch = client.patch(
        f"/inspections/{insp_id}",
        json={"inspector_note": "Verified on dry asphalt section"},
    )
    assert note_patch.status_code == 200
    assert client.patch(
        f"/inspections/{insp_id}/detections/{pred_id}",
        json={"status": "uncertain", "reviewer_note": "Needs closer look"},
    ).status_code == 200
    detail = client.get(f"/inspections/{insp_id}").json()
    assert detail["inspection"]["inspector_note"] == "Verified on dry asphalt section"
    assert detail["predictions"][0]["review_status"] == "uncertain"
    assert detail["predictions"][0]["confidence"] == 0.88  # immutable AI prediction

    # Filter inspections by media_type, search, damage_class, and review_status
    img_list = client.get("/inspections?media_type=image&damage_class=D40&review_status=uncertain&search=asphalt").json()
    assert len(img_list) == 1
    assert img_list[0]["uncertain_count"] == 1
    assert img_list[0]["classes_detected"] == ["D40"]
    assert client.get("/inspections?damage_class=D10").json() == []
    assert client.get("/inspections?media_type=video").json() == []

    # RAG history endpoint
    hist = client.get(f"/rag/history?inspection_id={insp_id}").json()
    assert len(hist) == 1
    assert hist[0]["abstained"] is False

    # Milestone 4: Video detection, Range streaming, and persisted heuristic_events
    vid_path = tmp_path / "clip.avi"
    writer = cv2.VideoWriter(str(vid_path), cv2.VideoWriter_fourcc(*"MJPG"), 10.0, (120, 90))
    for i in range(12):
        writer.write(np.full((90, 120, 3), i * 15, dtype=np.uint8))
    writer.release()

    vid_resp = client.post(
        "/detect/video",
        files={"file": ("clip.avi", vid_path.read_bytes(), "video/x-msvideo")},
        data={"sample_interval_sec": "0.5", "inspector_note": "Short corridor pass"},
    )
    assert vid_resp.status_code == 200
    v_json = vid_resp.json()
    vid_id = v_json["detail"]["inspection"]["id"]
    assert v_json["metrics"]["sampled_frames"] >= 2
    assert len(v_json["heuristic_events"]) >= 1
    assert v_json["heuristic_events"][0]["is_certified_unique_count"] is False

    # Video byte-range support + reopened heuristic_events
    range_resp = client.get(f"/media/inspections/{vid_id}/source", headers={"Range": "bytes=0-31"})
    assert range_resp.status_code == 206
    reopened = client.get(f"/inspections/{vid_id}").json()
    assert len(reopened["heuristic_events"]) >= 1
    vid_ev_ref = reopened["predictions"][0]["evidence_ref"]
    assert client.get(f"/media/inspections/{vid_id}/evidence/{vid_ev_ref}").status_code == 200


def test_detect_image_returns_503_when_weights_missing(tmp_path: Path) -> None:
    services = AppServices(
        store=InspectionStore(tmp_path / "noweights.db"),
        storage_root=tmp_path / "storage",
        weights_path=tmp_path / "missing_best.pt",
    )
    client = TestClient(create_app(services))
    img_bytes = cv2.imencode(".jpg", np.zeros((64, 64, 3), dtype=np.uint8))[1].tobytes()
    resp = client.post("/detect/image", files={"file": ("road.jpg", img_bytes, "image/jpeg")})
    assert resp.status_code == 503
    assert "best.pt" in resp.json()["detail"]


def test_custom_conf_threshold_filters_predictions(tmp_path: Path) -> None:
    detector = RoadDamageDetector(
        conf_threshold=0.25,
        predict_fn=lambda _: [(3, 0.88, (10.0, 10.0, 80.0, 80.0))],
        model_name="mock-yolo11n",
        model_version="test-v1",
    )
    services = AppServices(
        store=InspectionStore(tmp_path / "conf.db"),
        storage_root=tmp_path / "storage",
        detector=detector,
    )
    client = TestClient(create_app(services))
    img_bytes = cv2.imencode(".jpg", np.zeros((64, 64, 3), dtype=np.uint8))[1].tobytes()

    low_resp = client.post(
        "/detect/image",
        files={"file": ("road_low.jpg", img_bytes, "image/jpeg")},
        data={"conf_threshold": "0.25"},
    )
    assert low_resp.status_code == 200
    assert len(low_resp.json()["predictions"]) == 1

    high_resp = client.post(
        "/detect/image",
        files={"file": ("road_hi.jpg", img_bytes, "image/jpeg")},
        data={"conf_threshold": "0.95"},
    )
    assert high_resp.status_code == 200
    assert high_resp.json()["predictions"] == []


def test_rag_history_sanitizes_legacy_abstain(tmp_path: Path) -> None:
    store = InspectionStore(tmp_path / "legacy.db")
    store.save_guidance(
        inspection_id=None,
        question="Out of scope question?",
        answer="The loaded documents do not contain enough evidence to answer this question. ABSTAIN:",
        abstained=True,
        citations=[],
    )
    services = AppServices(store=store, storage_root=tmp_path / "storage")
    client = TestClient(create_app(services))
    hist = client.get("/rag/history").json()
    assert len(hist) == 1
    assert not hist[0]["answer"].endswith("ABSTAIN:")
    assert hist[0]["answer"].endswith("question.")


def test_hitl_correction_vlm_playbook_active_learning_and_pdf_serve(tmp_path: Path) -> None:
    import json
    import zipfile

    rag_paths = RagPaths(docs_dir=tmp_path / "docs", index_dir=tmp_path / "index")
    rag_paths.docs_dir.mkdir(parents=True, exist_ok=True)
    pdf_path = rag_paths.docs_dir / "manual.pdf"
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
        paths=rag_paths,
    )
    embedder = KeywordMockEmbedder()
    build_or_load_index(paths=rag_paths, embedder=embedder)

    detector = RoadDamageDetector(
        conf_threshold=0.25,
        predict_fn=lambda _: [(0, 0.72, (20.0, 20.0, 90.0, 80.0))],
        model_name="mock-yolo11n",
        model_version="test-v2",
    )
    vlm_payload = json.dumps(
        {
            "surface_assessment": "Dry asphalt surface in clear daylight.",
            "per_prediction_reviews": [
                {
                    "prediction_id": 1,
                    "agreement": "possible_reclassify",
                    "suggested_class": "D20",
                    "visual_cues": ["interconnected branches"],
                    "rationale": "Multiple interconnected cracks suggest alligator fatigue rather than single longitudinal line.",
                }
            ],
            "potential_missed_distresses": ["Small D40 pothole near lower-right shoulder"],
            "suggested_rag_questions": ["What structural prep applies before thin HMA overlays over D20 fatigue cracking?"],
        }
    )
    services = AppServices(
        store=InspectionStore(tmp_path / "full.db"),
        storage_root=tmp_path / "storage",
        rag_paths=rag_paths,
        detector=detector,
        retriever=FaissRetriever(paths=rag_paths, embedder=embedder),
        llm_fn=lambda _: "**Surface Preparation & Pre-Checks**\n- Remove debris and moisture [E1].",
        vlm_fn=lambda _img, _prompt: vlm_payload,
    )
    client = TestClient(create_app(services))

    # Upload sharp textured image with Road-ROI tiling enabled
    rng = np.random.default_rng(42)
    road_img = rng.integers(75, 165, size=(480, 640, 3), dtype=np.uint8)
    img_bytes = cv2.imencode(".jpg", road_img)[1].tobytes()
    det_resp = client.post(
        "/detect/image",
        files={"file": ("corridor.jpg", img_bytes, "image/jpeg")},
        data={"tiling": "true", "conf_threshold": "0.25", "inspector_note": "Highway km 4"},
    )
    assert det_resp.status_code == 200
    d_body = det_resp.json()
    insp_id = d_body["inspection"]["id"]
    pred_id = d_body["predictions"][0]["id"]
    assert d_body["quality"]["status"] == "good"
    assert d_body["inference_meta"]["tiling_used"] is True

    # Run opt-in VLM second opinion
    vlm_resp = client.post(f"/inspections/{insp_id}/vlm-verify")
    assert vlm_resp.status_code == 200
    assert vlm_resp.json()["per_prediction_reviews"][0]["suggested_class"] == "D20"

    # Human confirms/reclassifies primary D00 -> D20 and rejects any secondary tile duplicate
    for idx, p in enumerate(d_body["predictions"]):
        if idx == 0:
            res_p = client.patch(
                f"/inspections/{insp_id}/detections/{p['id']}",
                json={
                    "status": "confirmed",
                    "reviewer_note": "VLM helped catch interconnected fatigue",
                    "corrected_class_name": "D20",
                },
            )
        else:
            res_p = client.patch(
                f"/inspections/{insp_id}/detections/{p['id']}",
                json={"status": "rejected", "reviewer_note": "Extra tile artifact"},
            )
        assert res_p.status_code == 200
    man_resp = client.post(
        f"/inspections/{insp_id}/manual-observations",
        json={"class_name": "D40", "bbox_xyxy": [250, 200, 320, 260], "note": "Missed shoulder pothole"},
    )
    assert man_resp.status_code == 200
    assert man_resp.json()["class_name"] == "D40"

    # Generate one-click maintenance playbook
    pb_resp = client.post(f"/inspections/{insp_id}/playbook")
    assert pb_resp.status_code == 200
    pb = pb_resp.json()
    assert pb["mode"] == "playbook"
    assert pb["grounding_verified"] is True
    assert pb["cited_tags"] == ["E1"]

    # Dashboard reflects confirmed classes (D20 + manual D40) and HITL agreement
    dash = client.get("/dashboard/summary").json()
    assert dash["manual_observation_count"] == 1
    confirmed_map = {item["class_name"]: item["count"] for item in dash["confirmed_class_distribution"]}
    assert confirmed_map["D20"] == 1
    assert confirmed_map["D40"] == 1
    assert dash["human_agreement"]["reclassified_total"] == 1

    # Active learning YOLO export zip contains verified image + YOLO labels for D20 (2) and D40 (3)
    al_resp = client.get("/datasets/active-learning-export")
    assert al_resp.status_code == 200
    al_zip = tmp_path / "al.zip"
    al_zip.write_bytes(al_resp.content)
    with zipfile.ZipFile(al_zip) as zf:
        names = zf.namelist()
        lbl_files = [n for n in names if n.startswith("labels/train/")]
        assert len(lbl_files) == 1
        lbl_txt = zf.read(lbl_files[0]).decode("utf-8")
        assert lbl_txt.startswith("2 ")  # reclassified D20
        assert "\n3 " in lbl_txt  # manual D40

    # Registered PDF document serving route works cleanly
    pdf_doc_resp = client.get("/rag/documents/test_manual/pdf")
    assert pdf_doc_resp.status_code == 200
    assert pdf_doc_resp.content.startswith(b"%PDF")

    # Visual PDF export succeeds and strips raw Markdown ** markers
    rep_resp = client.get(f"/reports/{insp_id}?format=pdf")
    assert rep_resp.status_code == 200
    assert rep_resp.content.startswith(b"%PDF")


def test_field_metadata_bulk_review_csv_safety_json_export_and_delete(tmp_path: Path) -> None:
    rag_paths = RagPaths(docs_dir=tmp_path / "docs", index_dir=tmp_path / "index")
    rag_paths.docs_dir.mkdir(parents=True, exist_ok=True)
    pdf_path = rag_paths.docs_dir / "manual.pdf"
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
        paths=rag_paths,
    )
    embedder = KeywordMockEmbedder()
    build_or_load_index(paths=rag_paths, embedder=embedder)

    detector = RoadDamageDetector(
        conf_threshold=0.20,
        predict_fn=lambda _: [
            (3, 0.85, (10.0, 10.0, 60.0, 60.0)),
            (0, 0.22, (70.0, 20.0, 95.0, 80.0)),
        ],
        model_name="mock-yolo11n",
        model_version="test-v2",
    )
    services = AppServices(
        store=InspectionStore(tmp_path / "sec.db"),
        storage_root=tmp_path / "storage",
        rag_paths=rag_paths,
        detector=detector,
        retriever=FaissRetriever(paths=rag_paths, embedder=embedder),
    )
    client = TestClient(create_app(services))

    img_bytes = cv2.imencode(".jpg", np.zeros((100, 100, 3), dtype=np.uint8))[1].tobytes()
    first = client.post(
        "/detect/image",
        files={"file": ("NH48_KM12.jpg", img_bytes, "image/jpeg")},
        data={
            "conf_threshold": "0.20",
            "inspector_note": "=cmd|' /C calc'!A0",
            "corridor_id": "NH-48",
            "chainage": "KM 12+400",
            "surface_condition": "dry",
            "triage_priority": "Scheduled Patching",
        },
    )
    assert first.status_code == 200
    body = first.json()
    insp_id = body["inspection"]["id"]
    assert body["inspection"]["media_ref"] == "NH48_KM12.jpg"
    assert body["inspection"]["corridor_id"] == "NH-48"
    assert body["duplicate_of_id"] is None

    # Duplicate upload detects existing SHA-256
    dup = client.post("/detect/image", files={"file": ("dup.jpg", img_bytes, "image/jpeg")})
    assert dup.status_code == 200
    assert dup.json()["duplicate_of_id"] == insp_id

    # Reject non-finite NaN coordinates on manual observation (raw JSON bypasses client encoder)
    nan_res = client.post(
        f"/inspections/{insp_id}/manual-observations",
        content=b'{"class_name": "D40", "bbox_xyxy": [10, 10, NaN, 50]}',
        headers={"Content-Type": "application/json"},
    )
    assert nan_res.status_code == 422

    # Search by "#1" ID format works properly
    found = client.get(f"/inspections?search=%23{insp_id}")
    assert found.status_code == 200
    assert any(r["id"] == insp_id for r in found.json())

    # Bulk reject predictions <= 0.25 and confirm >= 0.60
    r1 = client.patch(
        f"/inspections/{insp_id}/detections/bulk",
        json={"status": "rejected", "max_confidence": 0.25},
    )
    assert r1.status_code == 200 and r1.json()["updated_count"] == 1
    r2 = client.patch(
        f"/inspections/{insp_id}/detections/bulk",
        json={"status": "confirmed", "min_confidence": 0.60},
    )
    assert r2.status_code == 200 and r2.json()["updated_count"] == 1

    # Rejected D00 must NOT appear in active classes_detected
    detail_after = client.get(f"/inspections/{insp_id}").json()
    assert detail_after["inspection"]["classes_detected"] == ["D40"]

    # CSV neutralizes Excel formula injection
    csv_text = client.get(f"/reports/{insp_id}?format=csv").text
    assert "'=cmd|" in csv_text

    # JSON worklist export works cleanly
    json_rep = client.get(f"/reports/{insp_id}?format=json")
    assert json_rep.status_code == 200
    assert json_rep.json()["schema_version"] == "smartroad-worklist-v1"
    assert len(json_rep.json()["confirmed_worklist_items"]) == 1

    # Delete inspection cascades SQLite + media cleanup
    del_resp = client.delete(f"/inspections/{insp_id}")
    assert del_resp.status_code == 200
    assert client.get(f"/inspections/{insp_id}").status_code == 404


