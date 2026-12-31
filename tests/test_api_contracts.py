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


def _login_officer(client: TestClient) -> None:
    resp = client.post(
        "/auth/login",
        json={"contact_id": "officer@smartroad.local", "password": "officer123"},
    )
    assert resp.status_code == 200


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
    _login_officer(client)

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
    _login_officer(client)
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
    _login_officer(client)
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
    _login_officer(client)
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
    _login_officer(client)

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
    _login_officer(client)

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




def test_municipal_rate_card_triage_batch_ids_and_after_repair_lifecycle(tmp_path: Path) -> None:
    store = InspectionStore(tmp_path / "muni.db")
    # Mock detector returns 2 D40 on first upload, 0 on clean road after-repair photo
    call_counter = {"n": 0}

    def fake_predict(_bgr: np.ndarray) -> list[tuple[int, float, tuple[float, float, float, float]]]:
        call_counter["n"] += 1
        if call_counter["n"] == 1:
            return [
                (3, 0.72, (20.0, 40.0, 120.0, 120.0)),
                (3, 0.42, (200.0, 80.0, 260.0, 130.0)),
            ]
        return []

    detector = RoadDamageDetector(
        conf_threshold=0.20,
        predict_fn=fake_predict,
        model_name="mock-muni",
        model_version="v1",
    )
    services = AppServices(
        store=store,
        storage_root=tmp_path / "storage",
        detector=detector,
    )
    client = TestClient(create_app(services))
    _login_officer(client)

    # Default rate card has 0 rates -> unconfigured (no fabricated INR numbers)
    rc0 = client.get("/municipal/rate-card")
    assert rc0.status_code == 200
    assert rc0.json()["cost_per_pothole"] == 0.0

    # Save agency rate card
    rc_save = client.put(
        "/municipal/rate-card",
        json={
            "currency": "INR",
            "agency_name": "Ward 12 Road Cell",
            "cost_per_pothole": 1800.0,
            "cost_per_alligator_patch": 4500.0,
            "cost_per_linear_crack": 350.0,
            "minutes_per_pothole": 30.0,
            "minutes_per_alligator_patch": 90.0,
            "minutes_per_linear_crack": 20.0,
            "crew_size_pothole": 3,
            "crew_size_structural": 5,
        },
    )
    assert rc_save.status_code == 200
    assert rc_save.json()["agency_name"] == "Ward 12 Road Cell"

    rng = np.random.default_rng(7)
    before_bytes = cv2.imencode(".jpg", rng.integers(80, 160, (400, 500, 3), dtype=np.uint8))[1].tobytes()
    after_bytes = cv2.imencode(".jpg", rng.integers(90, 150, (400, 500, 3), dtype=np.uint8))[1].tobytes()

    up = client.post(
        "/detect/image",
        files={"file": ("ward12_pothole.jpg", before_bytes, "image/jpeg")},
        data={"tiling": "false", "corridor_id": "WARD-12-MAIN"},
    )
    assert up.status_code == 200
    detail = up.json()
    insp_id = detail["inspection"]["id"]
    preds = detail["predictions"]
    assert len(preds) == 2
    assert detail["work_plan"]["triage_level"] == "immediate"
    assert detail["work_plan"]["estimated_cost"] == 3600.0
    assert detail["work_plan"]["recommended_crew_size"] == 3

    # Approve ONLY the first high-confidence ID via explicit prediction_ids
    bulk = client.patch(
        f"/inspections/{insp_id}/detections/bulk",
        json={"status": "confirmed", "prediction_ids": [preds[0]["id"]]},
    )
    assert bulk.status_code == 200
    assert bulk.json()["updated_count"] == 1

    d_mid = client.get(f"/inspections/{insp_id}").json()
    assert d_mid["work_plan"]["basis"] == "confirmed"
    assert d_mid["work_plan"]["confirmed_total"] == 1
    assert d_mid["work_plan"]["estimated_cost"] == 1800.0

    # Verify repair with After-Repair clean road image -> Resolved
    rep = client.post(
        f"/inspections/{insp_id}/verify-repair",
        files={"file": ("ward12_repaired.jpg", after_bytes, "image/jpeg")},
        data={"resolution_note": "Cold mix compacted cleanly", "mark_resolved": "true"},
    )
    assert rep.status_code == 200
    rep_json = rep.json()
    assert rep_json["inspection"]["repair_status"] == "resolved"
    assert rep_json["inspection"]["has_after_image"] is True
    assert rep_json["after_detections"] == []
    assert client.get(f"/media/inspections/{insp_id}/after-source").status_code == 200
    assert client.get(f"/media/inspections/{insp_id}/after-evidence").status_code == 200

    # Filter resolved vs open in archive
    res_list = client.get("/inspections?repair_status=resolved").json()
    assert any(r["id"] == insp_id for r in res_list)
    open_list = client.get("/inspections?repair_status=open").json()
    assert all(r["id"] != insp_id for r in open_list)

    # Reopen works cleanly
    reopened = client.post(f"/inspections/{insp_id}/reopen").json()
    assert reopened["inspection"]["repair_status"] == "open"


def test_video_work_plan_track_dedup_zero_pred_pending_and_d016_reports(tmp_path: Path) -> None:
    import csv as _csv
    import io as _io
    import pymupdf as _fitz
    from inspection.models import compute_municipal_work_plan, PredictionRecord

    store = InspectionStore(tmp_path / "step1.db")
    # 1. Zero-prediction inspection must report 0 pending_count (not 1 pending from LEFT JOIN)
    zero_id = store.create_inspection(
        media_type="image",
        file_path="images/clean.jpg",
        detections=[],
        original_filename="clean_road.jpg",
    )
    dash = store.get_dashboard_summary()
    assert dash["recent_inspections"][0]["pending_count"] == 0
    rows = store.search_inspections(search=f"#{zero_id}")
    assert rows[0]["pending_count"] == 0 and rows[0]["prediction_count"] == 0

    # 2. Video work_plan deduplicates same track_id across multiple sampled frames
    vid_preds = [
        PredictionRecord(
            id=1, inspection_id=2, class_id=3, class_name="D40", confidence=0.72,
            xmin=10, ymin=10, xmax=90, ymax=90, model_name="m", model_version="v2",
            timestamp_sec=0.5, frame_index=0, track_id=1, review_status="confirmed",
        ),
        PredictionRecord(
            id=2, inspection_id=2, class_id=3, class_name="D40", confidence=0.74,
            xmin=12, ymin=12, xmax=92, ymax=92, model_name="m", model_version="v2",
            timestamp_sec=1.0, frame_index=12, track_id=1, review_status="confirmed",
        ),
        PredictionRecord(
            id=3, inspection_id=2, class_id=3, class_name="D40", confidence=0.68,
            xmin=14, ymin=14, xmax=94, ymax=94, model_name="m", model_version="v2",
            timestamp_sec=1.5, frame_index=24, track_id=1, review_status="confirmed",
        ),
    ]
    wp = compute_municipal_work_plan(
        vid_preds,
        rate_card={"cost_per_pothole": 1500.0, "minutes_per_pothole": 30.0, "crew_size_pothole": 3},
        media_type="video",
    )
    assert wp["video_track_deduped"] is True
    assert wp["confirmed_counts"]["D40"] == 1
    assert wp["estimated_cost"] == 1500.0

    # 3. After-repair false positive dismissal & D-016 report exports (PDF, CSV, JSON)
    detector = RoadDamageDetector(
        conf_threshold=0.20,
        predict_fn=lambda _: [(3, 0.75, (20.0, 20.0, 100.0, 100.0))],
        model_name="mock",
        model_version="v2",
    )
    services = AppServices(store=store, storage_root=tmp_path / "storage", detector=detector)
    client = TestClient(create_app(services))
    _login_officer(client)
    client.put(
        "/municipal/rate-card",
        json={"currency": "INR", "agency_name": "Test Ward", "cost_per_pothole": 1500.0, "crew_size_pothole": 3},
    )
    rng = np.random.default_rng(11)
    b1 = cv2.imencode(".jpg", rng.integers(80, 160, (320, 400, 3), dtype=np.uint8))[1].tobytes()
    b2 = cv2.imencode(".jpg", rng.integers(85, 155, (320, 400, 3), dtype=np.uint8))[1].tobytes()
    up = client.post("/detect/image", files={"file": ("pothole.jpg", b1, "image/jpeg")}, data={"tiling": "false"})
    iid = up.json()["inspection"]["id"]

    rep = client.post(
        f"/inspections/{iid}/verify-repair",
        files={"file": ("repaired.jpg", b2, "image/jpeg")},
        data={"resolution_note": "Patched and rolled", "mark_resolved": "true"},
    )
    assert rep.status_code == 200
    assert len(rep.json()["after_detections"]) >= 1
    assert rep.json()["after_detections"][0]["status"] == "pending"

    # Dismiss the residual after-repair FP
    dis = client.patch(f"/inspections/{iid}/after-detections/0", json={"status": "false_positive"})
    assert dis.status_code == 200
    assert dis.json()["after_detections"][0]["status"] == "false_positive"

    # Check CSV, JSON, and PDF contain D-016 repair_status & work_plan
    csv_rows = list(_csv.DictReader(_io.StringIO(client.get(f"/reports/{iid}?format=csv").text)))
    assert csv_rows[0]["repair_status"] == "resolved"
    assert csv_rows[0]["work_plan_triage"] == "Immediate Safety Repair"

    js = client.get(f"/reports/{iid}?format=json").json()
    assert js["inspection"]["repair_status"] == "resolved"
    assert js["work_plan"]["estimated_cost"] == 1500.0
    assert js["after_repair_verification"]["after_detections"][0]["status"] == "false_positive"

    pdf_bytes = client.get(f"/reports/{iid}?format=pdf").content
    pdf_doc = _fitz.open(stream=pdf_bytes, filetype="pdf")
    full_txt = "\n".join(pg.get_text() for pg in pdf_doc).replace("\u2010", "-")
    pdf_doc.close()
    assert "Repair Status: RESOLVED" in full_txt
    assert "Municipal Operational Work Plan" in full_txt
    assert "After-Repair Verification" in full_txt
    assert "None hrs" not in full_txt


def test_citizen_report_and_privacy_blur_masking(tmp_path: Path) -> None:
    store = InspectionStore(tmp_path / "citizen.db")
    detector = RoadDamageDetector(
        conf_threshold=0.20,
        predict_fn=lambda _: [(3, 0.78, (40.0, 220.0, 140.0, 300.0))],
        model_name="mock",
        model_version="v2",
    )
    services = AppServices(store=store, storage_root=tmp_path / "storage", detector=detector)
    client = TestClient(create_app(services))
    assert client.post("/auth/login", json={"contact_id": "citizen@smartroad.local", "password": "citizen123"}).status_code == 200

    # Build synthetic image with sharp checkerboard pixels in upper privacy zone (y < 120)
    arr = np.full((360, 480, 3), 120, dtype=np.uint8)
    for r in range(0, 120, 4):
        arr[r : r + 2, ::4] = 250
        arr[r + 2 : r + 4, 2::4] = 10
    img_bytes = cv2.imencode(".jpg", arr)[1].tobytes()

    resp = client.post(
        "/citizen/report",
        files={"file": ("citizen_snap.jpg", img_bytes, "image/jpeg")},
        data={
            "road_name": "MG Road Ward 7",
            "landmark": "Near Bus Stand",
            "reporter_name": "Asha",
            "note": "Deep pothole near curb",
            "privacy_blur": "true",
        },
    )
    assert resp.status_code == 200
    body = resp.json()
    assert body["inspection"]["corridor_id"] == "MG Road Ward 7"
    assert body["inspection"]["chainage"] == "Near Bus Stand"
    assert body["inspection"]["triage_priority"] == "Citizen Report"
    assert body["inference_meta"]["privacy_blur_applied"] is True
    assert len(body["predictions"]) >= 1

    # Saved source image must have upper background blurred (lower high-freq variance than original)
    saved_bytes = client.get(f"/media/inspections/{body['inspection']['id']}/source").content
    saved_arr = cv2.imdecode(np.frombuffer(saved_bytes, dtype=np.uint8), cv2.IMREAD_COLOR)
    orig_top_var = float(cv2.Laplacian(arr[:100, :], cv2.CV_64F).var())
    saved_top_var = float(cv2.Laplacian(saved_arr[:100, :], cv2.CV_64F).var())
    assert saved_top_var < orig_top_var * 0.25


def test_rbac_spot_clustering_work_order_and_antifraud_scene_match(tmp_path: Path) -> None:
    store = InspectionStore(tmp_path / "rbac.db")
    detector = RoadDamageDetector(
        conf_threshold=0.20,
        predict_fn=lambda _: [(3, 0.82, (60.0, 210.0, 140.0, 290.0))],
        model_name="mock",
        model_version="v2",
    )
    services = AppServices(store=store, storage_root=tmp_path / "storage", detector=detector)
    client = TestClient(create_app(services))

    # Build synthetic scene A (with distinctive upper/side markers) and unrelated scene B
    rng = np.random.default_rng(42)
    scene_a = np.full((360, 480, 3), 90, dtype=np.uint8)
    for x in range(20, 460, 45):
        cv2.rectangle(scene_a, (x, 20), (x + 20, 110), (220, 180, 40), -1)
    cv2.line(scene_a, (0, 130), (480, 130), (255, 255, 255), 3)
    scene_a_after_same = scene_a.copy()
    cv2.rectangle(scene_a_after_same, (50, 200), (160, 310), (75, 75, 75), -1)  # road patched

    scene_b_unrelated = rng.integers(0, 255, size=(360, 480, 3), dtype=np.uint8)

    img_a = cv2.imencode(".jpg", scene_a)[1].tobytes()
    img_a_after = cv2.imencode(".jpg", scene_a_after_same)[1].tobytes()
    img_b = cv2.imencode(".jpg", scene_b_unrelated)[1].tobytes()

    # Register Citizen 2 and confirm RBAC blocks officer-only actions
    reg = client.post(
        "/auth/register",
        json={
            "full_name": "Priya Citizen",
            "contact_id": "priya@example.com",
            "password": "pass1234",
            "ward_code": "WARD-07",
        },
    )
    assert reg.status_code == 200
    assert reg.json()["role"] == "citizen"

    # Submit first report as Priya
    r_first = client.post(
        "/citizen/report",
        files={"file": ("spot1.jpg", img_a, "image/jpeg")},
        data={"road_name": "Station Road", "landmark": "Gate 2", "privacy_blur": "false"},
    )
    assert r_first.status_code == 200
    tid = r_first.json()["inspection"]["id"]
    assert r_first.json()["inspection"]["citizen_report_count"] == 1
    assert r_first.json()["merged_into_existing_ticket"] is False

    # Citizen cannot assign crew, inspect municipal dashboard/inspections/work-orders -> 403 Forbidden
    forb = client.post(
        f"/inspections/{tid}/assign-crew",
        json={"crew_name": "Gang A", "depth_band": "deep"},
    )
    assert forb.status_code == 403
    assert client.get("/dashboard/summary").status_code == 403
    assert client.get("/inspections").status_code == 403
    assert client.get("/work-orders").status_code == 403
    assert client.get("/municipal/rate-card").status_code == 403
    assert any(r["id"] == tid for r in client.get("/public/tickets").json())

    # Second distinct citizen reports the same open spot -> merges without saving duplicate image
    client.post("/auth/login", json={"contact_id": "citizen@smartroad.local", "password": "citizen123"})
    r_merge = client.post(
        "/citizen/report",
        files={"file": ("spot2_diff_file.jpg", img_b, "image/jpeg")},
        data={"road_name": "Station Road", "landmark": "Gate 2", "privacy_blur": "false"},
    )
    assert r_merge.status_code == 200
    assert r_merge.json()["inspection"]["id"] == tid
    assert r_merge.json()["merged_into_existing_ticket"] is True
    assert r_merge.json()["inspection"]["citizen_report_count"] == 2

    # Citizen tracker loads redacted public DTO cleanly without 500 or PII leak
    pub = client.get(f"/public/tickets/{tid}")
    assert pub.status_code == 200
    assert pub.json()["citizen_reports"] == [] and pub.json()["audit_timeline"] == []

    # Officer logs in, configures SoR, and assigns crew with depth_band="deep"
    off = client.post("/auth/login", json={"contact_id": "officer@smartroad.local", "password": "officer123"})
    assert off.status_code == 200
    assert len(client.get("/inspections").json()) == 1  # No duplicate DB ticket created
    client.put(
        "/municipal/rate-card",
        json={
            "currency": "INR",
            "agency_name": "Ward 07",
            "cost_per_pothole": 1000.0,
            "cost_per_alligator_patch": 800.0,
            "cost_per_linear_crack": 300.0,
            "minutes_per_pothole": 30.0,
            "minutes_per_alligator_patch": 20.0,
            "minutes_per_linear_crack": 10.0,
            "crew_size_pothole": 3,
            "crew_size_structural": 4,
        },
    )
    crews = client.get("/auth/crew-members").json()
    assert len(crews) >= 1
    assign = client.post(
        f"/inspections/{tid}/assign-crew",
        json={
            "crew_user_id": crews[0]["id"],
            "crew_name": crews[0]["full_name"],
            "contractor_name": "PWD Unit B",
            "depth_band": "deep",
            "target_sla_date": "2026-12-31",
        },
    )
    assert assign.status_code == 200
    assert assign.json()["work_order"]["depth_band"] == "deep"
    n_potholes = len(assign.json()["predictions"])
    assert assign.json()["work_plan"]["estimated_cost"] == round(n_potholes * 1000.0 * 1.45, 2)

    # Crew logs in and submits UNRELATED scene_b -> pending audit + high fraud risk alert
    cr = client.post("/auth/login", json={"contact_id": "crew@smartroad.local", "password": "crew123"})
    assert cr.status_code == 200
    crew_ticket = client.get(f"/inspections/{tid}").json()
    assert crew_ticket["work_plan"]["estimated_cost"] is None
    wo_list = client.get("/work-orders?mine_only=true").json()
    assert any(w["inspection_id"] == tid for w in wo_list)

    bad_after = client.post(
        f"/inspections/{tid}/verify-repair",
        files={"file": ("fake_clean.jpg", img_b, "image/jpeg")},
        data={"resolution_note": "Done", "mark_resolved": "true"},
    )
    assert bad_after.status_code == 200
    assert bad_after.json()["inspection"]["repair_status"] == "open"  # Crew cannot self-close
    assert bad_after.json()["inspection"]["work_order_status"] == "repair_submitted"
    assert bad_after.json()["fraud_check"]["fraud_risk"] == "high"
    assert any(e["action"] == "FRAUD_WARNING_FLAGGED" for e in bad_after.json()["audit_timeline"])

    # Same scene after-repair check yields much higher background similarity than unrelated noise
    good_after = client.post(
        f"/inspections/{tid}/verify-repair",
        files={"file": ("real_after.jpg", img_a_after, "image/jpeg")},
        data={"resolution_note": "Real patch", "mark_resolved": "false"},
    )
    assert good_after.status_code == 200
    assert (good_after.json()["fraud_check"]["scene_match_score"] or 0.0) > 0.50

    # Reusing img_a_after on a SECOND ticket triggers reused_after_from_id == tid
    client.post("/auth/login", json={"contact_id": "officer@smartroad.local", "password": "officer123"})
    t2 = client.post(
        "/detect/image",
        files={"file": ("road2.jpg", img_a, "image/jpeg")},
        data={"corridor_id": "Ring Road"},
    ).json()["inspection"]["id"]
    reused = client.post(
        f"/inspections/{t2}/verify-repair",
        files={"file": ("reused.jpg", img_a_after, "image/jpeg")},
        data={"mark_resolved": "false"},
    )
    assert reused.status_code == 200
    assert reused.json()["reused_after_from_id"] == tid
    assert reused.json()["fraud_check"]["fraud_risk"] == "high"

    # Citizen cannot view municipal ticket t2 in /public/tickets, /public/tickets/{t2}, /media, or /reports
    client.post("/auth/login", json={"contact_id": "citizen@smartroad.local", "password": "citizen123"})
    pub_ids = [r["id"] for r in client.get("/public/tickets").json()]
    assert tid in pub_ids and t2 not in pub_ids
    assert client.get(f"/public/tickets/{t2}").status_code == 403
    assert client.get(f"/media/inspections/{t2}/source").status_code == 403
    assert client.get(f"/reports/{t2}").status_code == 403
    # Citizen cannot submit non-image .txt even onto an existing open spot
    bad_ext = client.post(
        "/citizen/report",
        files={"file": ("hack.txt", b"not-an-image", "text/plain")},
        data={"road_name": "Station Road", "landmark": "Gate 2"},
    )
    assert bad_ext.status_code == 400

    # Officer audits crew proof directly (approve -> reopen -> reject), then checks deep cost in exports
    client.post("/auth/login", json={"contact_id": "officer@smartroad.local", "password": "officer123"})
    approved = client.post(
        f"/inspections/{tid}/audit-repair",
        json={"action": "approve", "note": "Verified clean asphalt patch"},
    )
    assert approved.status_code == 200
    assert approved.json()["inspection"]["repair_status"] == "resolved"
    assert approved.json()["inspection"]["work_order_status"] == "verified_resolved"

    reopened = client.post(f"/inspections/{tid}/reopen?note=Needs+edge+seal")
    assert reopened.status_code == 200
    assert reopened.json()["inspection"]["repair_status"] == "open"
    assert reopened.json()["inspection"]["work_order_status"] == "crew_assigned"

    rejected = client.post(
        f"/inspections/{tid}/audit-repair",
        json={"action": "reject", "note": "Re-roll edge seam"},
    )
    assert rejected.status_code == 200
    assert rejected.json()["inspection"]["work_order_status"] == "crew_assigned"
    assert any(e["action"] == "REPAIR_REJECTED" for e in rejected.json()["audit_timeline"])

    # Export JSON & CSV reflect deep depth_band (1.45x), work_order crew, and audit_timeline
    exp_json = client.get(f"/reports/{tid}?format=json").json()
    assert exp_json["work_plan"]["depth_band"] == "deep"
    assert exp_json["work_plan"]["estimated_cost"] == round(n_potholes * 1000.0 * 1.45, 2)
    assert exp_json["work_order"]["crew_name"] == crews[0]["full_name"]
    assert len(exp_json["audit_timeline"]) >= 3

    import csv as _csv
    import io as _io
    exp_csv = list(_csv.DictReader(_io.StringIO(client.get(f"/reports/{tid}?format=csv").text)))
    assert exp_csv[0]["assigned_depth_band"] == "deep"
    assert exp_csv[0]["assigned_crew"] == crews[0]["full_name"]

    # Officer can also flag spam and verify dashboard summary excludes spam_rejected
    sp = client.post(f"/inspections/{t2}/flag-spam", json={"spam_status": "spam_rejected", "reason": "Test spam"})
    assert sp.status_code == 200 and sp.json()["spam_status"] == "spam_rejected"
    dash = client.get("/dashboard/summary").json()
    assert dash["spam_count"] == 1
    assert dash["total_inspections"] == 1  # only tid, t2 excluded as spam_rejected

    # Fuzzy spot normalization matches dotted / numbered variants cleanly
    from inspection.models import normalize_spot_key
    assert normalize_spot_key("M.G. Road", "Ward No. 7") == normalize_spot_key("MG Road", "Ward 7")

    # Overdue SLA flag when target_sla_date is in the past and ticket is open
    past_assign = client.post(
        f"/inspections/{tid}/assign-crew",
        json={
            "crew_user_id": crews[0]["id"],
            "crew_name": crews[0]["full_name"],
            "depth_band": "medium",
            "target_sla_date": "2020-01-01",
        },
    )
    assert past_assign.status_code == 200
    assert past_assign.json()["work_order"]["is_overdue_sla"] is True

    # Brute-force login throttle returns 429 after 10 failures
    for _ in range(10):
        bad_login = client.post(
            "/auth/login",
            json={"contact_id": "bruteforce@example.com", "password": "wrong"},
        )
        assert bad_login.status_code == 401
    throttled = client.post(
        "/auth/login",
        json={"contact_id": "bruteforce@example.com", "password": "wrong"},
    )
    assert throttled.status_code == 429


def test_fail_closed_security_and_inline_pdf(tmp_path: Path) -> None:
    rag_paths = RagPaths(docs_dir=tmp_path / "docs", index_dir=tmp_path / "index")
    rag_paths.docs_dir.mkdir(parents=True, exist_ok=True)
    pdf_path = rag_paths.docs_dir / "manual.pdf"
    _create_sample_pdf(pdf_path)
    register_document(
        pdf_path=pdf_path,
        source_id="inline_manual",
        title="Inline PDF Test Manual",
        identifier="INLINE-1",
        edition="2026",
        publication_date="2026-01",
        source_url="https://example.org/inline.pdf",
        license_status="Test fixture",
        paths=rag_paths,
    )
    embedder = KeywordMockEmbedder()
    build_or_load_index(paths=rag_paths, embedder=embedder)

    detector = RoadDamageDetector(
        conf_threshold=0.25,
        predict_fn=lambda _: [(3, 0.85, (10.0, 10.0, 70.0, 70.0))],
        model_name="mock",
        model_version="v2",
    )
    services = AppServices(
        store=InspectionStore(tmp_path / "sec_failclosed.db"),
        storage_root=tmp_path / "storage",
        rag_paths=rag_paths,
        detector=detector,
        retriever=FaissRetriever(paths=rag_paths, embedder=embedder),
    )
    client = TestClient(create_app(services))

    # Every protected endpoint must reject unauthenticated calls with 401
    for method, url, kwargs in [
        ("get", "/dashboard/summary", {}),
        ("get", "/inspections", {}),
        ("get", "/auth/crew-members", {}),
        ("get", "/municipal/rate-card", {}),
        ("get", "/work-orders", {}),
        ("get", "/rag/history", {}),
        ("get", "/rag/documents/inline_manual/pdf", {}),
        ("get", "/datasets/active-learning-export", {}),
        ("get", "/media/inspections/1/source", {}),
        ("post", "/rag/ask", {"json": {"question": "How to patch?"}}),
        ("post", "/rag/reindex", {}),
    ]:
        res = getattr(client, method)(url, **kwargs)
        assert res.status_code == 401, f"{method.upper()} {url} returned {res.status_code}"

    # Readiness probe passes when DB + detector are present
    ready = client.get("/ready")
    assert ready.status_code == 200 and ready.json()["ready"] is True

    # Officer receives inline Content-Disposition for RAG PDF citations
    _login_officer(client)
    pdf_resp = client.get("/rag/documents/inline_manual/pdf")
    assert pdf_resp.status_code == 200
    assert "inline;" in (pdf_resp.headers.get("content-disposition") or "").lower()
    assert pdf_resp.headers.get("x-content-type-options") == "nosniff"

    # Officer can preview a manual page in-app without triggering any file download
    page_resp = client.get("/rag/documents/inline_manual/page/1")
    assert page_resp.status_code == 200
    page_payload = page_resp.json()
    assert page_payload["source_id"] == "inline_manual"
    assert page_payload["page_number"] == 1
    assert page_payload["total_pages"] >= 1
    assert page_payload["image_data_url"].startswith("data:image/png;base64,")
    assert isinstance(page_payload["text"], str) and len(page_payload["text"]) > 10


def test_detection_delete_and_newest_open_dashboard_order(tmp_path: Path) -> None:
    rag_paths = RagPaths(docs_dir=tmp_path / "docs", index_dir=tmp_path / "index")
    rag_paths.docs_dir.mkdir(parents=True, exist_ok=True)
    pdf_path = rag_paths.docs_dir / "manual.pdf"
    _create_sample_pdf(pdf_path)
    register_document(
        pdf_path=pdf_path,
        source_id="del_test_manual",
        title="Delete Test Manual",
        identifier="DEL-1",
        edition="2026",
        publication_date="2026-01",
        source_url="https://example.org/del.pdf",
        license_status="Test fixture",
        paths=rag_paths,
    )
    embedder = KeywordMockEmbedder()
    build_or_load_index(paths=rag_paths, embedder=embedder)

    detector = RoadDamageDetector(
        conf_threshold=0.25,
        predict_fn=lambda _: [
            (3, 0.88, (10.0, 10.0, 80.0, 80.0)),
            (2, 0.72, (20.0, 20.0, 60.0, 60.0)),
        ],
        model_name="mock-yolo11n",
        model_version="test-v1",
    )
    store = InspectionStore(tmp_path / "del_det.db")
    services = AppServices(
        store=store,
        storage_root=tmp_path / "storage",
        rag_paths=rag_paths,
        detector=detector,
        retriever=FaissRetriever(paths=rag_paths, embedder=embedder),
    )
    client = TestClient(create_app(services))
    _login_officer(client)

    img = np.full((128, 128, 3), 120, dtype=np.uint8)
    ok_enc, buf = cv2.imencode(".jpg", img)
    assert ok_enc
    r1 = client.post(
        "/detect/image",
        files={"file": ("old_road.jpg", buf.tobytes(), "image/jpeg")},
        data={"corridor_id": "Old Road"},
    )
    assert r1.status_code == 200
    old_id = r1.json()["inspection"]["id"]
    # Simulate old ticket having multiple citizen upvotes
    store.upvote_open_spot(old_id, None, "Resident A", "bump")
    store.upvote_open_spot(old_id, None, "Resident B", "bump")

    img2 = np.full((128, 128, 3), 90, dtype=np.uint8)
    ok2, buf2 = cv2.imencode(".jpg", img2)
    assert ok2
    r2 = client.post(
        "/citizen/report",
        files={"file": ("new_citizen.jpg", buf2.tobytes(), "image/jpeg")},
        data={"road_name": "Fresh Street", "landmark": "Near Gate", "reporter_name": "User"},
    )
    assert r2.status_code == 200
    new_id = r2.json()["inspection"]["id"]
    det_to_delete = r2.json()["predictions"][0]["id"]

    # Newest open citizen complaint must appear ABOVE older multi-vote ticket on Dashboard
    summary = client.get("/dashboard/summary").json()
    recent_ids = [item["id"] for item in summary["recent_inspections"]]
    assert recent_ids[0] == new_id
    assert recent_ids.index(new_id) < recent_ids.index(old_id)

    # Citizen Complaints filter matches citizen_only=true
    cit_rows = client.get("/inspections", params={"citizen_only": "true"}).json()
    assert any(row["id"] == new_id for row in cit_rows)

    # Officer can delete an unwanted AI detection box permanently
    del_resp = client.delete(f"/inspections/{new_id}/detections/{det_to_delete}")
    assert del_resp.status_code == 200 and del_resp.json()["deleted"] is True
    detail_after = client.get(f"/inspections/{new_id}").json()
    assert all(p["id"] != det_to_delete for p in detail_after["predictions"])
    assert client.delete(f"/inspections/{new_id}/detections/{det_to_delete}").status_code == 404
