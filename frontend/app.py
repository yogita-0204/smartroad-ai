"""Streamlit UI for SmartRoad AI (thin presentation layer over core modules)."""

from __future__ import annotations

import json
import sys
import uuid
from pathlib import Path

# Ensure repo root is importable when launched via `streamlit run frontend/app.py`
REPO_ROOT = Path(__file__).resolve().parent.parent
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

import streamlit as st

from computer_vision.config import CLASS_DESCRIPTIONS
from computer_vision.detector import (
    ALLOWED_IMAGE_EXTENSIONS,
    MAX_IMAGE_BYTES,
    RoadDamageDetector,
)
from computer_vision.quality import inspect_and_normalize_image
from computer_vision.video_processor import (
    ALLOWED_VIDEO_EXTENSIONS,
    MAX_VIDEO_BYTES,
    format_timestamp,
    process_video_incremental,
)
from database.sqlite_store import DEFAULT_DB_PATH, InspectionStore
from inspection.models import (
    VALID_REVIEW_STATUSES,
    build_inspection_rag_context,
    compute_municipal_work_plan,
)
from inspection.reports import export_inspection_csv, export_inspection_pdf
from rag.config import RagPaths
from rag.generator import answer_question
from rag.retriever import FaissRetriever

WEIGHTS_PATH = REPO_ROOT / "models" / "best.pt"
UPLOADS_DIR = REPO_ROOT / "data" / "uploads"
REPORTS_DIR = REPO_ROOT / "data" / "reports"


@st.cache_resource
def get_store() -> InspectionStore:
    return InspectionStore(DEFAULT_DB_PATH)


@st.cache_resource
def load_detector() -> RoadDamageDetector | None:
    """Load the YOLO11n model once on CPU to keep memory usage bounded on 8GB RAM."""
    if not WEIGHTS_PATH.exists():
        return None
    imgsz = 640
    metrics_path = REPO_ROOT / "models" / "metrics_summary.json"
    if metrics_path.exists():
        try:
            meta = json.loads(metrics_path.read_text(encoding="utf-8"))
            raw_sz = int(meta.get("imgsz", 640))
            if 320 <= raw_sz <= 1280:
                imgsz = raw_sz
        except (OSError, ValueError, json.JSONDecodeError):
            imgsz = 640
    return RoadDamageDetector(weights_path=WEIGHTS_PATH, imgsz=imgsz)


@st.cache_resource
def load_retriever() -> FaissRetriever | None:
    paths = RagPaths()
    if not paths.faiss_index_file.exists():
        return None
    return FaissRetriever(paths=paths)


def _save_uploaded_bytes(data: bytes, filename: str, subfolder: str) -> tuple[Path, str]:
    ext = Path(filename).suffix.lower()
    target_dir = UPLOADS_DIR / subfolder
    target_dir.mkdir(parents=True, exist_ok=True)
    safe_name = f"{uuid.uuid4().hex[:12]}{ext}"
    dest = target_dir / safe_name
    dest.write_bytes(data)
    return dest, f"{subfolder}/{safe_name}"


def _render_review_editor(store: InspectionStore, inspection_id: int) -> None:
    loaded = store.get_inspection(inspection_id)
    if loaded is None:
        st.warning("Inspection record not found.")
        return
    insp, preds, _ = loaded

    st.subheader(f"Inspection #{insp.id} — AI Predictions vs. Human Review")
    st.caption(
        "AI predictions (class, confidence, box) remain immutable. "
        "Confirm, reject, or flag observations separately below; confidence is NOT engineering severity."
    )
    if not preds:
        st.info("No AI predictions were recorded above the confidence threshold.")
        return

    for pred in preds:
        ts_label = f" | Time: {format_timestamp(pred.timestamp_sec)}" if pred.timestamp_sec is not None else ""
        with st.container(border=True):
            cols = st.columns([2, 2, 3])
            with cols[0]:
                st.markdown(f"**AI Prediction #{pred.id}: `{pred.class_name}`** ({CLASS_DESCRIPTIONS.get(pred.class_name, '')})")
                st.text(f"Confidence: {pred.confidence:.2f}{ts_label}")
                st.text(f"Box: ({pred.xmin:.0f}, {pred.ymin:.0f}, {pred.xmax:.0f}, {pred.ymax:.0f})")
                ev_file = Path(pred.evidence_path) if pred.evidence_path else None
                if ev_file is not None and not ev_file.is_absolute():
                    ev_file = REPO_ROOT / ev_file
                if ev_file is not None and ev_file.exists():
                    st.image(str(ev_file), caption="Detection frame", use_container_width=True)
            with cols[1]:
                new_status = st.selectbox(
                    "Human Review Status",
                    options=list(VALID_REVIEW_STATUSES),
                    index=list(VALID_REVIEW_STATUSES).index(pred.review_status),
                    key=f"status_{insp.id}_{pred.id}",
                )
            with cols[2]:
                note = st.text_input(
                    "Reviewer Note",
                    value=pred.reviewer_note,
                    key=f"note_{insp.id}_{pred.id}",
                )
                if st.button("Save Review", key=f"save_{insp.id}_{pred.id}"):
                    store.update_review(insp.id, pred.id, new_status, note)
                    st.success(f"Saved review for Prediction #{pred.id} -> {new_status}")
                    st.rerun()


def main() -> None:
    st.set_page_config(page_title="SmartRoad AI", layout="wide")
    st.title("SmartRoad AI — Road-Damage Inspection & Maintenance Assistant")
    st.info(
        "Decision-support prototype: AI detections require human review and retrieved maintenance "
        "guidance is cited from loaded reference documents. Not a certified road audit."
    )

    store = get_store()
    conf_threshold = st.sidebar.slider("AI Confidence Threshold", 0.10, 0.90, 0.25, 0.05)

    weights_ok = WEIGHTS_PATH.exists()
    rag_ok = RagPaths().faiss_index_file.exists()
    st.sidebar.markdown("### System Status")
    st.sidebar.write(f"Detector weights (`models/best.pt`): {'Ready' if weights_ok else 'Missing (train on Kaggle)'}")
    st.sidebar.write(f"RAG FAISS index: {'Ready' if rag_ok else 'Not built yet'}")

    tabs = st.tabs(
        [
            "Image Inspection",
            "Video Inspection",
            "Maintenance Guidance (RAG)",
            "Inspection History",
            "Report Export",
        ]
    )

    # 1. Image Inspection
    with tabs[0]:
        st.header("Image Inspection")
        detector = load_detector()
        if detector is None:
            st.warning(
                "Trained weights `models/best.pt` were not found. Run `notebooks/train_yolo11n_v2_kaggle.ipynb` "
                "on Kaggle GPU and place `best.pt` in `models/best.pt` to run road-damage inference."
            )
        img_file = st.file_uploader(
            "Upload road image", type=[e.lstrip(".") for e in ALLOWED_IMAGE_EXTENSIONS]
        )
        img_note = st.text_input("Optional inspector note", key="img_insp_note")
        if img_file is not None and st.button("Run Image Detection", disabled=detector is None):
            raw = img_file.getvalue()
            if len(raw) > MAX_IMAGE_BYTES:
                st.error("Image exceeds 25 MB upload limit.")
            else:
                saved_path, rel_ref = _save_uploaded_bytes(raw, img_file.name, "images")
                img_bgr, _ = inspect_and_normalize_image(
                    saved_path, strip_exif_in_place=True
                )
                ev_path = UPLOADS_DIR / "evidence" / f"{saved_path.stem}_pred.jpg"
                dets = detector.predict_image(
                    saved_path,
                    annotated_output_path=ev_path,
                    conf_threshold=conf_threshold,
                    image_bgr=img_bgr,
                )
                insp_id = store.create_inspection(
                    media_type="image",
                    file_path=rel_ref,
                    detections=dets,
                    inspector_note=img_note,
                    single_evidence_path=str(ev_path),
                )
                st.session_state["active_inspection_id"] = insp_id
                st.success(f"Created Inspection #{insp_id} with {len(dets)} AI prediction(s).")

        if "active_inspection_id" in st.session_state:
            _render_review_editor(store, st.session_state["active_inspection_id"])

    # 2. Video Inspection
    with tabs[1]:
        st.header("Short Video Inspection")
        detector = load_detector()
        if detector is None:
            st.warning("Place trained `models/best.pt` in `models/` before running video inference.")
        vid_file = st.file_uploader(
            "Upload short road video", type=[e.lstrip(".") for e in ALLOWED_VIDEO_EXTENSIONS]
        )
        interval = st.slider("Frame sampling interval (seconds)", 0.25, 3.0, 0.5, 0.25)
        vid_note = st.text_input("Optional inspector note", key="vid_insp_note")
        if vid_file is not None and st.button("Process Video Incrementally", disabled=detector is None):
            raw = vid_file.getvalue()
            if len(raw) > MAX_VIDEO_BYTES:
                st.error("Video exceeds 200 MB upload limit.")
            else:
                saved_path, rel_ref = _save_uploaded_bytes(raw, vid_file.name, "videos")
                ev_dir = UPLOADS_DIR / "evidence" / saved_path.stem
                with st.spinner("Processing video frames sequentially..."):
                    res = process_video_incremental(
                        video_path=saved_path,
                        detector=detector,
                        sample_interval_sec=interval,
                        evidence_dir=ev_dir,
                        conf_threshold=conf_threshold,
                    )
                ev_map = {idx: str(p) for idx, p in res.sampled_frame_paths.items()}
                insp_id = store.create_inspection(
                    media_type="video",
                    file_path=rel_ref,
                    detections=res.detections,
                    inspector_note=vid_note,
                    evidence_paths_by_frame=ev_map,
                )
                st.session_state["active_video_id"] = insp_id
                st.success(
                    f"Inspection #{insp_id}: sampled {res.metrics.sampled_frames} frames "
                    f"in {res.metrics.elapsed_sec}s (peak RSS {res.metrics.peak_rss_mb} MB)."
                )
                if res.heuristic_events:
                    st.markdown("**Heuristic Event Groups (for review convenience only — NOT unique physical defect counts):**")
                    for ev in res.heuristic_events:
                        st.write(
                            f"- Group {ev.group_id}: `{ev.class_name}` | "
                            f"{format_timestamp(ev.start_sec)} -> {format_timestamp(ev.end_sec)} "
                            f"({ev.observation_count} frame obs.)"
                        )
        if "active_video_id" in st.session_state:
            _render_review_editor(store, st.session_state["active_video_id"])

    # 3. Maintenance Guidance (RAG)
    with tabs[2]:
        st.header("Maintenance Guidance Assistant (RAG)")
        retriever = load_retriever()
        if retriever is None:
            st.warning("RAG index not built yet. Run document ingestion and index build first.")

        inspections = store.list_inspections(limit=50)
        insp_options = {"None (general question)": None} | {
            f"#{i.id} ({i.media_type} - {i.created_at[:19]})": i.id for i in inspections
        }
        selected_label = st.selectbox("Optional inspection context", list(insp_options.keys()))
        selected_insp_id = insp_options[selected_label]
        question = st.text_area("Ask a maintenance question based on approved manuals")

        if st.button("Get Grounded Guidance", disabled=retriever is None):
            ctx = None
            if selected_insp_id is not None:
                loaded = store.get_inspection(selected_insp_id)
                if loaded is not None:
                    ctx = build_inspection_rag_context(loaded[0], loaded[1])
            try:
                ans = answer_question(
                    question=question, retriever=retriever, inspection_context=ctx
                )
                store.save_guidance(
                    inspection_id=selected_insp_id,
                    question=ans.question,
                    answer=ans.answer,
                    abstained=ans.abstained,
                    citations=ans.citations_as_dicts(),
                )
                if ans.abstained:
                    st.warning(ans.answer)
                else:
                    st.markdown(ans.answer)
                if ans.citations:
                    st.subheader("Retrieved Source Citations")
                    for c in ans.citations:
                        st.markdown(
                            f"**[{c.evidence_tag}] {c.source_title}** — Page `{c.page_number}` "
                            f"| Section: `{c.section_heading}` | Cosine score: `{c.score:.3f}`"
                        )
                        st.caption(c.snippet)
            except RuntimeError as exc:
                st.error(str(exc))

    # 4. Inspection History
    with tabs[3]:
        st.header("Saved Inspection History")
        all_insp = store.list_inspections(limit=100)
        if not all_insp:
            st.info("No saved inspections yet.")
        else:
            pick = st.selectbox(
                "Select saved inspection",
                options=[i.id for i in all_insp],
                format_func=lambda iid: next(
                    f"#{x.id} | {x.media_type} | {x.created_at[:19]} | {x.inspector_note[:40]}"
                    for x in all_insp
                    if x.id == iid
                ),
            )
            _render_review_editor(store, pick)
            loaded = store.get_inspection(pick)
            if loaded and loaded[2]:
                st.subheader("Saved Maintenance Guidance History")
                for g in loaded[2]:
                    st.markdown(f"**Q:** {g.question}")
                    clean_ans = g.answer[:-len("ABSTAIN:")].strip() if g.answer.strip().upper().endswith("ABSTAIN:") else g.answer
                    st.write(clean_ans)
                    cites = json.loads(g.citations_json)
                    if cites:
                        st.caption(
                            "Citations: "
                            + "; ".join(f"{c['source_title']} p.{c['page_number']}" for c in cites)
                        )

    # 5. Report Export
    with tabs[4]:
        st.header("Export Inspection Report (PDF / CSV)")
        all_insp = store.list_inspections(limit=100)
        if not all_insp:
            st.info("Create an inspection first before exporting.")
        else:
            exp_id = st.selectbox("Select inspection to export", options=[i.id for i in all_insp])
            loaded = store.get_inspection(exp_id)
            if loaded is not None:
                insp, preds, guid = loaded
                manual_obs = store.list_manual_observations(exp_id)
                wp = compute_municipal_work_plan(
                    preds,
                    manual_obs,
                    rate_card=store.get_rate_card(),
                    media_type=insp.media_type,
                )
                col1, col2 = st.columns(2)
                with col1:
                    csv_path = export_inspection_csv(
                        insp,
                        preds,
                        REPORTS_DIR / f"inspection_{exp_id}.csv",
                        manual_observations=manual_obs,
                        work_plan=wp,
                    )
                    st.download_button(
                        "Download CSV Report",
                        data=csv_path.read_bytes(),
                        file_name=f"smartroad_inspection_{exp_id}.csv",
                        mime="text/csv",
                    )
                with col2:
                    pdf_path = export_inspection_pdf(
                        insp,
                        preds,
                        guid,
                        REPORTS_DIR / f"inspection_{exp_id}.pdf",
                        manual_observations=manual_obs,
                        storage_root=REPO_ROOT / "data",
                        work_plan=wp,
                    )
                    st.download_button(
                        "Download PDF Report",
                        data=pdf_path.read_bytes(),
                        file_name=f"smartroad_inspection_{exp_id}.pdf",
                        mime="application/pdf",
                    )


if __name__ == "__main__":
    main()
