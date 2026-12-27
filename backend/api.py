"""FastAPI REST layer exposing SmartRoad AI vision, HITL review, VLM, and RAG modules."""

from __future__ import annotations

import json
import os
import threading
import uuid
from dataclasses import asdict
from pathlib import Path
from typing import Callable

import cv2
from fastapi import FastAPI, File, Form, HTTPException, Query, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse

from backend.schemas import (
    ClassDistributionItemOut,
    DashboardSummaryOut,
    GuidanceHistoryOut,
    HeuristicEventOut,
    InspectionDetailOut,
    InspectionNoteUpdateIn,
    InspectionSummaryOut,
    ManualObservationIn,
    ManualObservationOut,
    PredictionOut,
    RagAskIn,
    RagAskOut,
    RecentInspectionRowOut,
    ReviewUpdateIn,
    ServiceReadinessOut,
    SystemInfoOut,
    VideoInspectionOut,
    VideoMetricsOut,
)
from computer_vision.config import CLASS_DESCRIPTIONS, RDD_CLASS_MAP, REPO_ROOT, DatasetPaths
from computer_vision.detector import (
    ALLOWED_IMAGE_EXTENSIONS,
    MAX_IMAGE_BYTES,
    Detection,
    RoadDamageDetector,
    load_calibration_profile,
    validate_image_file,
)
from computer_vision.quality import assess_image_quality
from computer_vision.video_processor import (
    ALLOWED_VIDEO_EXTENSIONS,
    MAX_VIDEO_BYTES,
    group_temporal_events,
    process_video_incremental,
)
from database.sqlite_store import DEFAULT_DB_PATH, InspectionStore
from inspection.models import (
    GuidanceRecord,
    InspectionRecord,
    ManualObservationRecord,
    PredictionRecord,
    build_inspection_rag_context,
    build_inspection_retrieval_query,
    effective_confirmed_class,
    validate_damage_class,
    validate_review_status,
)
from inspection.reports import export_inspection_csv, export_inspection_pdf
from rag.config import DEFAULT_GEMINI_MODEL, DEFAULT_MIN_SIMILARITY, EMBEDDING_MODEL_NAME, RagPaths
from rag.document_registry import load_registry
from rag.generator import answer_question
from rag.retriever import FaissRetriever
from rag.vlm import verify_inspection_with_vlm

DEFAULT_WEIGHTS_PATH: Path = REPO_ROOT / "models" / "best.pt"
DEFAULT_STORAGE_ROOT: Path = REPO_ROOT / "data"


class AppServices:
    """Thread-safe lazy container so CPU-light routes start immediately."""

    def __init__(
        self,
        store: InspectionStore,
        storage_root: Path = DEFAULT_STORAGE_ROOT,
        weights_path: Path = DEFAULT_WEIGHTS_PATH,
        rag_paths: RagPaths | None = None,
        detector: RoadDamageDetector | None = None,
        retriever: FaissRetriever | None = None,
        llm_fn: Callable[[str], str] | None = None,
        vlm_fn: Callable[[bytes, str], str] | None = None,
    ) -> None:
        self.store = store
        self.storage_root = Path(storage_root)
        self.weights_path = Path(weights_path)
        self.rag_paths = rag_paths or RagPaths()
        self.detector = detector
        self.retriever = retriever
        self.llm_fn = llm_fn
        self.vlm_fn = vlm_fn
        self._lock = threading.Lock()

    def get_detector(self) -> RoadDamageDetector:
        if self.detector is not None:
            return self.detector
        with self._lock:
            if self.detector is None:
                if not self.weights_path.exists():
                    raise HTTPException(
                        status_code=503,
                        detail=(
                            f"Trained detector weights not found at {self.weights_path}. "
                            "Train YOLO11n on Kaggle GPU and copy best.pt before running inference."
                        ),
                    )
                self.detector = RoadDamageDetector(weights_path=self.weights_path)
        return self.detector

    def get_retriever(self) -> FaissRetriever:
        if self.retriever is not None:
            return self.retriever
        with self._lock:
            if self.retriever is None:
                if not self.rag_paths.faiss_index_file.exists():
                    raise HTTPException(
                        status_code=503,
                        detail="RAG FAISS index not built yet. Run rag ingestion/index build first.",
                    )
                self.retriever = FaissRetriever(paths=self.rag_paths)
        return self.retriever


def _safe_save_upload(
    upload: UploadFile,
    target_dir: Path,
    allowed_exts: tuple[str, ...],
    max_bytes: int,
) -> tuple[Path, str]:
    """Validate extension/size and write upload using a server-generated safe filename."""
    orig_name = Path(upload.filename or "upload").name
    ext = Path(orig_name).suffix.lower()
    if ext not in allowed_exts:
        raise HTTPException(
            status_code=400,
            detail=f"Unsupported file extension '{ext}'. Allowed: {allowed_exts}",
        )
    data = upload.file.read(max_bytes + 1)
    if not data:
        raise HTTPException(status_code=400, detail="Uploaded file is empty.")
    if len(data) > max_bytes:
        raise HTTPException(
            status_code=413,
            detail=f"Uploaded file exceeds {max_bytes // (1024 * 1024)} MB limit.",
        )

    target_dir.mkdir(parents=True, exist_ok=True)
    safe_name = f"{uuid.uuid4().hex[:12]}{ext}"
    dest = (target_dir / safe_name).resolve()
    if target_dir.resolve() not in dest.parents:
        raise HTTPException(status_code=400, detail="Invalid target upload path.")
    dest.write_bytes(data)
    rel_ref = dest.relative_to(target_dir.parent.resolve()).as_posix()
    return dest, rel_ref


def _sanitize_guidance_text(answer: str) -> str:
    """Remove legacy trailing ABSTAIN: tokens from pre-fix stored rows."""
    cleaned = answer.strip()
    if cleaned.upper().endswith("ABSTAIN:"):
        cleaned = cleaned[: -len("ABSTAIN:")].strip()
    return cleaned


def _parse_json_dict(raw: str | None) -> dict:
    if not raw:
        return {}
    try:
        val = json.loads(raw)
        return val if isinstance(val, dict) else {}
    except json.JSONDecodeError:
        return {}


def _to_detail_schema(
    insp: InspectionRecord,
    preds: list[PredictionRecord],
    guidance: list[GuidanceRecord],
    manual_obs: list[ManualObservationRecord] | None = None,
    latest_vlm: dict | None = None,
) -> InspectionDetailOut:
    manual_list = manual_obs or []
    pred_items = [
        PredictionOut(
            id=p.id,
            class_id=p.class_id,
            class_name=p.class_name,
            confidence=p.confidence,
            bbox_xyxy=[p.xmin, p.ymin, p.xmax, p.ymax],
            timestamp_sec=p.timestamp_sec,
            frame_index=p.frame_index,
            model_name=p.model_name,
            model_version=p.model_version,
            evidence_ref=Path(p.evidence_path).name if p.evidence_path else None,
            track_id=p.track_id,
            calibrated_precision=p.calibrated_precision,
            reliability_tier=p.reliability_tier,
            review_status=p.review_status,
            reviewer_note=p.reviewer_note,
            reviewed_at=p.reviewed_at,
            corrected_class_name=p.corrected_class_name,
        )
        for p in preds
    ]
    manual_items = [
        ManualObservationOut(
            id=m.id,
            inspection_id=m.inspection_id,
            class_id=m.class_id,
            class_name=m.class_name,
            bbox_xyxy=[m.xmin, m.ymin, m.xmax, m.ymax],
            timestamp_sec=m.timestamp_sec,
            frame_index=m.frame_index,
            note=m.note,
            created_at=m.created_at,
        )
        for m in manual_list
    ]
    guid_items = []
    for g in guidance:
        try:
            cites = json.loads(g.citations_json)
        except json.JSONDecodeError:
            cites = []
        guid_items.append(
            GuidanceHistoryOut(
                id=g.id,
                inspection_id=g.inspection_id,
                question=g.question,
                answer=_sanitize_guidance_text(g.answer),
                abstained=g.abstained,
                citations=cites,
                created_at=g.created_at,
                max_retrieval_score=g.max_retrieval_score,
                provider_used=g.provider_used,
                mode=g.mode,
                grounding_verified=g.grounding_verified,
            )
        )

    inf_meta = _parse_json_dict(insp.inference_meta_json)
    vm = inf_meta.get("video_metrics") if isinstance(inf_meta.get("video_metrics"), dict) else {}
    vid_w = int(vm.get("width", 1280) or 1280)
    vid_h = int(vm.get("height", 720) or 720)

    events_out: list[HeuristicEventOut] = []
    if insp.media_type == "video" and preds:
        dets = [
            Detection(
                class_id=p.class_id,
                class_name=p.class_name,
                confidence=p.confidence,
                bbox_xyxy=(p.xmin, p.ymin, p.xmax, p.ymax),
                model_name=p.model_name,
                model_version=p.model_version,
                timestamp_sec=p.timestamp_sec,
                frame_index=p.frame_index,
                track_id=p.track_id,
            )
            for p in preds
        ]
        events_out = [
            HeuristicEventOut(
                group_id=e.group_id,
                class_id=e.class_id,
                class_name=e.class_name,
                start_sec=e.start_sec,
                end_sec=e.end_sec,
                observation_count=e.observation_count,
                max_confidence=e.max_confidence,
                is_certified_unique_count=e.is_certified_unique_count,
                track_id=e.track_id,
            )
            for e in group_temporal_events(dets, frame_width=vid_w, frame_height=vid_h)
        ]

    status_counts = {"confirmed": 0, "rejected": 0, "uncertain": 0, "pending": 0}
    for p in preds:
        if p.review_status in status_counts:
            status_counts[p.review_status] += 1

    detected_classes = {effective_confirmed_class(p) for p in preds} | {m.class_name for m in manual_list}

    return InspectionDetailOut(
        inspection=InspectionSummaryOut(
            id=insp.id,
            media_type=insp.media_type,
            media_ref=Path(insp.file_path).name,
            created_at=insp.created_at,
            inspector_note=insp.inspector_note,
            prediction_count=len(preds),
            confirmed_count=status_counts["confirmed"],
            rejected_count=status_counts["rejected"],
            uncertain_count=status_counts["uncertain"],
            pending_count=status_counts["pending"],
            classes_detected=sorted(detected_classes),
            guidance_count=len(guidance),
        ),
        predictions=pred_items,
        manual_observations=manual_items,
        guidance_history=guid_items,
        heuristic_events=events_out,
        quality=_parse_json_dict(insp.quality_json),
        inference_meta=inf_meta,
        latest_vlm=latest_vlm,
    )


def _read_rag_stats(rag_paths: RagPaths) -> tuple[dict, list[dict]]:
    docs = load_registry(rag_paths)
    meta: dict = {}
    if rag_paths.index_meta_file.exists():
        meta = json.loads(rag_paths.index_meta_file.read_text(encoding="utf-8"))
    doc_list = [asdict(docs[k]) for k in sorted(docs)]
    return meta, doc_list


def _find_training_metrics() -> dict | None:
    candidates = [
        REPO_ROOT / "models" / "metrics_summary.json",
        REPO_ROOT / "models" / "evaluation_summary.json",
    ]
    candidates.extend(sorted((REPO_ROOT / "outputs" / "training").glob("*/evaluation_summary.json")))
    for path in candidates:
        if path.exists():
            try:
                return json.loads(path.read_text(encoding="utf-8"))
            except json.JSONDecodeError:
                return None
    return None


def create_app(services: AppServices | None = None) -> FastAPI:
    """Create configured FastAPI app without duplicating module business logic."""
    svc = services or AppServices(
        store=InspectionStore(DEFAULT_DB_PATH),
        storage_root=DEFAULT_STORAGE_ROOT,
    )
    app = FastAPI(
        title="SmartRoad AI API",
        description="Human-verifiable road-damage inspection and maintenance intelligence API.",
        version="0.2.0",
    )
    app.add_middleware(
        CORSMiddleware,
        allow_origins=[
            "http://localhost:3000",
            "http://127.0.0.1:3000",
        ],
        allow_credentials=False,
        allow_methods=["GET", "POST", "PATCH", "DELETE", "OPTIONS"],
        allow_headers=["*"],
    )

    @app.get("/health")
    def health() -> dict:
        return {
            "status": "ok",
            "weights_ready": svc.detector is not None or svc.weights_path.exists(),
            "onnx_ready": svc.weights_path.with_suffix(".onnx").exists(),
            "rag_index_ready": svc.retriever is not None or svc.rag_paths.faiss_index_file.exists(),
        }

    @app.get("/dashboard/summary", response_model=DashboardSummaryOut)
    def dashboard_summary() -> DashboardSummaryOut:
        agg = svc.store.get_dashboard_summary(recent_limit=8)
        meta, doc_list = _read_rag_stats(svc.rag_paths)
        api_key = os.environ.get("GEMINI_API_KEY", "").strip()
        llm_configured = (
            svc.llm_fn is not None
            or (bool(api_key) and api_key != "your_gemini_api_key_here")
        )
        class_dist = [
            ClassDistributionItemOut(
                class_name=cls_name,
                description=CLASS_DESCRIPTIONS[cls_name],
                count=agg["class_counts"].get(cls_name, 0),
            )
            for cls_name in RDD_CLASS_MAP
        ]
        confirmed_dist = [
            ClassDistributionItemOut(
                class_name=cls_name,
                description=CLASS_DESCRIPTIONS[cls_name],
                count=agg["confirmed_class_counts"].get(cls_name, 0),
            )
            for cls_name in RDD_CLASS_MAP
        ]
        return DashboardSummaryOut(
            total_inspections=agg["total_inspections"],
            total_detections=agg["total_detections"],
            total_guidance_queries=agg["total_guidance_queries"],
            manual_observation_count=agg["manual_observation_count"],
            review_status_counts=agg["review_status_counts"],
            class_distribution=class_dist,
            confirmed_class_distribution=confirmed_dist,
            human_agreement=agg["human_agreement"],
            recent_inspections=[
                RecentInspectionRowOut(**row) for row in agg["recent_inspections"]
            ],
            services=ServiceReadinessOut(
                weights_ready=svc.detector is not None or svc.weights_path.exists(),
                rag_index_ready=svc.retriever is not None or svc.rag_paths.faiss_index_file.exists(),
                doc_count=len(doc_list),
                chunk_count=int(meta.get("chunk_count", 0)),
                llm_configured=llm_configured,
                onnx_ready=svc.weights_path.with_suffix(".onnx").exists(),
            ),
        )

    @app.get("/system/info", response_model=SystemInfoOut)
    def system_info() -> SystemInfoOut:
        weights_ready = svc.detector is not None or svc.weights_path.exists()
        onnx_ready = svc.weights_path.with_suffix(".onnx").exists()
        training_metrics = _find_training_metrics()
        calibration_profile = load_calibration_profile()
        dataset_summary = None
        ds_paths = DatasetPaths()
        prefer_v2 = bool(
            isinstance(training_metrics, dict)
            and "v2" in str(training_metrics.get("model", "")).lower()
        )
        ds_candidates = (
            [
                ds_paths.yolo_dataset_dir.parent / "rdd2022_yolo_v2" / "dataset_summary.json",
                ds_paths.yolo_dataset_dir / "dataset_summary.json",
            ]
            if prefer_v2
            else [ds_paths.yolo_dataset_dir / "dataset_summary.json"]
        )
        for ds_path in ds_candidates:
            if ds_path.exists():
                try:
                    dataset_summary = json.loads(ds_path.read_text(encoding="utf-8"))
                    break
                except json.JSONDecodeError:
                    dataset_summary = None

        meta, doc_list = _read_rag_stats(svc.rag_paths)
        active_model = os.environ.get("SMARTROAD_GEMINI_MODEL", DEFAULT_GEMINI_MODEL)
        api_key = os.environ.get("GEMINI_API_KEY", "").strip()
        llm_configured = (
            svc.llm_fn is not None
            or (bool(api_key) and api_key != "your_gemini_api_key_here")
        )
        active_backend = (
            svc.detector.active_backend
            if svc.detector is not None
            else ("onnx-fp32" if onnx_ready else ("pytorch-cpu" if weights_ready else "unavailable"))
        )
        return SystemInfoOut(
            model={
                "architecture": "YOLO11n (pretrained fine-tuning)",
                "weights_ready": weights_ready,
                "onnx_ready": onnx_ready,
                "active_backend": active_backend,
                "weights_ref": "models/best.pt",
                "onnx_ref": "models/best.onnx" if onnx_ready else None,
                "class_map": RDD_CLASS_MAP,
                "class_descriptions": CLASS_DESCRIPTIONS,
                "training_metrics": training_metrics,
                "calibration": calibration_profile or None,
                "status_note": (
                    f"Fine-tuned checkpoint ready ({active_backend})."
                    if weights_ready
                    else "Awaiting Kaggle GPU training to produce models/best.pt."
                ),
            },
            dataset=dataset_summary,
            rag={
                "embedding_model": meta.get("embedding_model", EMBEDDING_MODEL_NAME),
                "index_ready": svc.retriever is not None or svc.rag_paths.faiss_index_file.exists(),
                "chunk_count": int(meta.get("chunk_count", 0)),
                "dimension": int(meta.get("dimension", 0)),
                "index_bytes": int(meta.get("index_bytes", 0)),
                "built_utc": meta.get("built_utc"),
                "min_similarity_threshold": DEFAULT_MIN_SIMILARITY,
                "llm_provider": f"gemini:{active_model}",
                "llm_configured": llm_configured,
                "documents": doc_list,
            },
        )

    @app.post("/detect/image", response_model=InspectionDetailOut)
    def detect_image(
        file: UploadFile = File(...),
        inspector_note: str = Form(default=""),
        conf_threshold: float = Form(default=0.25, ge=0.05, le=0.95),
        tiling: bool = Form(default=False),
        cross_class_nms: bool = Form(default=False),
    ) -> InspectionDetailOut:
        detector = svc.get_detector()
        uploads_dir = svc.storage_root / "uploads"
        saved_path, rel_ref = _safe_save_upload(
            file, uploads_dir / "images", ALLOWED_IMAGE_EXTENSIONS, MAX_IMAGE_BYTES
        )
        evidence_path = uploads_dir / "evidence" / f"{saved_path.stem}_pred.jpg"
        try:
            validate_image_file(saved_path)
            img_bgr = cv2.imread(str(saved_path))
            if img_bgr is None:
                raise ValueError(f"OpenCV could not decode image file: {saved_path}")
            quality_report = assess_image_quality(img_bgr).to_dict()
            dets = detector.predict_image(
                saved_path,
                annotated_output_path=evidence_path,
                conf_threshold=conf_threshold,
                use_tiling=tiling,
                cross_class_nms=cross_class_nms,
            )
        except ValueError as exc:
            saved_path.unlink(missing_ok=True)
            raise HTTPException(status_code=400, detail=str(exc)) from exc

        inf_meta = {
            "conf_threshold": round(float(conf_threshold), 4),
            "imgsz": detector.imgsz,
            "runtime_backend": detector.active_backend,
            "tiling_used": bool(tiling),
            "cross_class_nms": bool(cross_class_nms),
        }
        insp_id = svc.store.create_inspection(
            media_type="image",
            file_path=rel_ref,
            detections=dets,
            inspector_note=inspector_note,
            single_evidence_path=str(evidence_path),
            quality_meta=quality_report,
            inference_meta=inf_meta,
        )
        loaded = svc.store.get_inspection(insp_id)
        assert loaded is not None
        return _to_detail_schema(*loaded, manual_obs=[], latest_vlm=None)

    @app.post("/detect/video", response_model=VideoInspectionOut)
    def detect_video(
        file: UploadFile = File(...),
        sample_interval_sec: float = Form(default=0.5, gt=0.05, le=10.0),
        inspector_note: str = Form(default=""),
        conf_threshold: float = Form(default=0.25, ge=0.05, le=0.95),
    ) -> VideoInspectionOut:
        detector = svc.get_detector()
        uploads_dir = svc.storage_root / "uploads"
        saved_path, rel_ref = _safe_save_upload(
            file, uploads_dir / "videos", ALLOWED_VIDEO_EXTENSIONS, MAX_VIDEO_BYTES
        )
        ev_dir = uploads_dir / "evidence" / saved_path.stem
        try:
            res = process_video_incremental(
                video_path=saved_path,
                detector=detector,
                sample_interval_sec=sample_interval_sec,
                evidence_dir=ev_dir,
                conf_threshold=conf_threshold,
            )
        except (ValueError, RuntimeError) as exc:
            saved_path.unlink(missing_ok=True)
            raise HTTPException(status_code=400, detail=str(exc)) from exc

        m = res.metrics
        video_metrics_dict = {
            "duration_sec": m.duration_sec,
            "width": m.width,
            "height": m.height,
            "source_fps": m.source_fps,
            "sample_interval_sec": m.sample_interval_sec,
            "total_frames_read": m.total_frames_read,
            "sampled_frames": m.sampled_frames,
            "failed_frames": m.failed_frames,
            "missing_timestamp_frames": m.missing_timestamp_frames,
            "elapsed_sec": m.elapsed_sec,
            "effective_processed_fps": m.effective_processed_fps,
            "peak_rss_mb": m.peak_rss_mb,
            "conf_threshold": m.conf_threshold,
        }
        quality_meta = {
            "status": m.quality_status,
            "blurry_frames": m.blurry_frames,
            "underexposed_frames": m.underexposed_frames,
            "glare_frames": m.glare_frames,
            "warnings": res.quality_warnings,
        }
        inf_meta = {
            "conf_threshold": m.conf_threshold,
            "imgsz": detector.imgsz,
            "runtime_backend": detector.active_backend,
            "video_metrics": video_metrics_dict,
        }

        ev_map = {idx: str(p) for idx, p in res.sampled_frame_paths.items()}
        insp_id = svc.store.create_inspection(
            media_type="video",
            file_path=rel_ref,
            detections=res.detections,
            inspector_note=inspector_note,
            evidence_paths_by_frame=ev_map,
            quality_meta=quality_meta,
            inference_meta=inf_meta,
        )
        loaded = svc.store.get_inspection(insp_id)
        assert loaded is not None
        return VideoInspectionOut(
            detail=_to_detail_schema(*loaded, manual_obs=[], latest_vlm=None),
            metrics=VideoMetricsOut(
                **video_metrics_dict,
                blurry_frames=m.blurry_frames,
                underexposed_frames=m.underexposed_frames,
                glare_frames=m.glare_frames,
                quality_status=m.quality_status,
                quality_warnings=res.quality_warnings,
            ),
            heuristic_events=[
                HeuristicEventOut(
                    group_id=e.group_id,
                    class_id=e.class_id,
                    class_name=e.class_name,
                    start_sec=e.start_sec,
                    end_sec=e.end_sec,
                    observation_count=e.observation_count,
                    max_confidence=e.max_confidence,
                    is_certified_unique_count=e.is_certified_unique_count,
                    track_id=e.track_id,
                )
                for e in res.heuristic_events
            ],
        )

    @app.post("/rag/ask", response_model=RagAskOut)
    def rag_ask(payload: RagAskIn) -> RagAskOut:
        retriever = svc.get_retriever()
        context_str: str | None = None
        retrieval_override: str | None = None
        if payload.inspection_id is not None:
            loaded = svc.store.get_inspection(payload.inspection_id)
            if loaded is None:
                raise HTTPException(status_code=404, detail="Inspection not found.")
            insp, preds, _ = loaded
            manual_obs = svc.store.list_manual_observations(payload.inspection_id)
            context_str = build_inspection_rag_context(insp, preds, manual_obs)
            retrieval_override = build_inspection_retrieval_query(
                payload.question, preds, manual_obs
            )

        try:
            ans = answer_question(
                question=payload.question,
                retriever=retriever,
                inspection_context=context_str,
                top_k=payload.top_k,
                llm_fn=svc.llm_fn,
                mode=payload.mode,
                retrieval_query_override=retrieval_override,
            )
        except RuntimeError as exc:
            raise HTTPException(status_code=503, detail=str(exc)) from exc

        cites = ans.citations_as_dicts()
        svc.store.save_guidance(
            inspection_id=payload.inspection_id,
            question=ans.question,
            answer=ans.answer,
            abstained=ans.abstained,
            citations=cites,
            max_retrieval_score=ans.max_retrieval_score,
            provider_used=ans.provider_used,
            mode=payload.mode,
            grounding_verified=ans.grounding_verified,
        )
        return RagAskOut(
            question=ans.question,
            answer=ans.answer,
            abstained=ans.abstained,
            max_retrieval_score=ans.max_retrieval_score,
            provider_used=ans.provider_used,
            citations=cites,
            inspection_context_used=context_str is not None,
            cited_tags=ans.cited_tags,
            grounding_verified=ans.grounding_verified,
            mode=payload.mode,
        )

    @app.post("/inspections/{inspection_id}/playbook", response_model=RagAskOut)
    def generate_inspection_playbook(
        inspection_id: int,
        top_k: int = Query(default=6, ge=2, le=10),
    ) -> RagAskOut:
        """One-click RAG Maintenance Playbook tailored to confirmed/active inspection defects."""
        loaded = svc.store.get_inspection(inspection_id)
        if loaded is None:
            raise HTTPException(status_code=404, detail="Inspection not found.")
        insp, preds, _ = loaded
        manual_obs = svc.store.list_manual_observations(inspection_id)
        confirmed = [p for p in preds if p.review_status == "confirmed"]
        active = confirmed if confirmed else [p for p in preds if p.review_status != "rejected"]
        classes = sorted({effective_confirmed_class(p) for p in active} | {m.class_name for m in manual_obs})
        if not classes:
            raise HTTPException(
                status_code=400,
                detail="Confirm at least one defect observation (or add a manual observation) before generating a maintenance playbook.",
            )

        retriever = svc.get_retriever()
        context_str = build_inspection_rag_context(insp, preds, manual_obs)
        latest_vlm = svc.store.get_latest_vlm_verification(inspection_id)
        if latest_vlm and latest_vlm.get("surface_assessment"):
            context_str += f"\nAdvisory VLM visual surface cue: {latest_vlm['surface_assessment']}"

        cls_phrases = ", ".join(
            f"{c} ({CLASS_DESCRIPTIONS.get(c, c)})" for c in classes
        )
        question = (
            f"Generate an evidence-linked road maintenance playbook for Inspection #{inspection_id} "
            f"covering: {cls_phrases}. Include surface preparation, material selection, equipment/heating, "
            f"traffic safety, and any scope limitations."
        )
        retrieval_q = build_inspection_retrieval_query(
            f"asphalt maintenance repair preparation materials equipment {cls_phrases}",
            preds,
            manual_obs,
        )

        try:
            ans = answer_question(
                question=question,
                retriever=retriever,
                inspection_context=context_str,
                top_k=top_k,
                llm_fn=svc.llm_fn,
                mode="playbook",
                retrieval_query_override=retrieval_q,
            )
        except RuntimeError as exc:
            raise HTTPException(status_code=503, detail=str(exc)) from exc

        cites = ans.citations_as_dicts()
        svc.store.save_guidance(
            inspection_id=inspection_id,
            question=ans.question,
            answer=ans.answer,
            abstained=ans.abstained,
            citations=cites,
            max_retrieval_score=ans.max_retrieval_score,
            provider_used=ans.provider_used,
            mode="playbook",
            grounding_verified=ans.grounding_verified,
        )
        return RagAskOut(
            question=ans.question,
            answer=ans.answer,
            abstained=ans.abstained,
            max_retrieval_score=ans.max_retrieval_score,
            provider_used=ans.provider_used,
            citations=cites,
            inspection_context_used=True,
            cited_tags=ans.cited_tags,
            grounding_verified=ans.grounding_verified,
            mode="playbook",
        )

    @app.post("/inspections/{inspection_id}/vlm-verify")
    def vlm_verify_inspection(inspection_id: int) -> dict:
        """Opt-in multimodal Gemini Vision visual second opinion on an inspected image."""
        loaded = svc.store.get_inspection(inspection_id)
        if loaded is None:
            raise HTTPException(status_code=404, detail="Inspection not found.")
        insp, preds, _ = loaded
        uploads_root = (svc.storage_root / "uploads").resolve()

        if insp.media_type == "image":
            img_path = _resolve_upload_child_static(uploads_root, Path(insp.file_path))
            target_preds = preds
        else:
            # For video inspections, verify the highest-confidence sampled evidence frame
            ev_pred = max(
                (p for p in preds if p.evidence_path),
                key=lambda p: p.confidence,
                default=None,
            )
            if ev_pred is None or not ev_pred.evidence_path:
                raise HTTPException(
                    status_code=400,
                    detail="No sampled evidence frame image found for this video inspection.",
                )
            ev_name = Path(ev_pred.evidence_path).name
            sub = Path("evidence") / Path(insp.file_path).stem / ev_name
            img_path = _resolve_upload_child_static(uploads_root, sub)
            target_preds = [p for p in preds if p.frame_index == ev_pred.frame_index]

        try:
            vlm_res = verify_inspection_with_vlm(
                inspection=insp,
                image_path=img_path,
                predictions=target_preds,
                vlm_fn=svc.vlm_fn,
            )
        except RuntimeError as exc:
            raise HTTPException(status_code=503, detail=str(exc)) from exc
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

        payload = vlm_res.to_dict()
        svc.store.save_vlm_verification(
            inspection_id=inspection_id,
            provider_used=vlm_res.provider_used,
            result_dict=payload,
        )
        return payload

    @app.get("/rag/history", response_model=list[GuidanceHistoryOut])
    def rag_history(
        inspection_id: int | None = Query(default=None),
        limit: int = Query(default=30, ge=1, le=100),
    ) -> list[GuidanceHistoryOut]:
        records = svc.store.list_guidance_history(inspection_id=inspection_id, limit=limit)
        out: list[GuidanceHistoryOut] = []
        for g in records:
            try:
                cites = json.loads(g.citations_json)
            except json.JSONDecodeError:
                cites = []
            out.append(
                GuidanceHistoryOut(
                    id=g.id,
                    inspection_id=g.inspection_id,
                    question=g.question,
                    answer=_sanitize_guidance_text(g.answer),
                    abstained=g.abstained,
                    citations=cites,
                    created_at=g.created_at,
                    max_retrieval_score=g.max_retrieval_score,
                    provider_used=g.provider_used,
                    mode=g.mode,
                    grounding_verified=g.grounding_verified,
                )
            )
        return out

    @app.get("/rag/documents/{source_id}/pdf")
    def get_rag_source_pdf(source_id: str) -> FileResponse:
        docs = load_registry(svc.rag_paths)
        meta = docs.get(source_id)
        if meta is None:
            raise HTTPException(status_code=404, detail="Document source not registered.")
        docs_root = svc.rag_paths.docs_dir.resolve()
        resolved = (docs_root / meta.local_filename).resolve()
        if docs_root not in resolved.parents or not resolved.is_file():
            raise HTTPException(status_code=404, detail="Registered PDF file not found.")
        return FileResponse(
            path=str(resolved),
            media_type="application/pdf",
            filename=meta.local_filename,
        )

    @app.get("/inspections", response_model=list[InspectionSummaryOut])
    def list_inspections(
        limit: int = Query(default=50, ge=1, le=200),
        media_type: str | None = Query(default=None, pattern="^(image|video)$"),
        search: str | None = Query(default=None, max_length=120),
        damage_class: str | None = Query(default=None, pattern="^(D00|D10|D20|D40)$"),
        review_status: str | None = Query(
            default=None, pattern="^(pending|confirmed|rejected|uncertain)$"
        ),
        date_from: str | None = Query(default=None, pattern=r"^\d{4}-\d{2}-\d{2}$"),
        date_to: str | None = Query(default=None, pattern=r"^\d{4}-\d{2}-\d{2}$"),
    ) -> list[InspectionSummaryOut]:
        rows = svc.store.search_inspections(
            search=search,
            media_type=media_type,
            damage_class=damage_class,
            review_status=review_status,
            date_from=date_from,
            date_to=date_to,
            limit=limit,
        )
        return [InspectionSummaryOut(**r) for r in rows]

    @app.get("/inspections/{inspection_id}", response_model=InspectionDetailOut)
    def get_inspection(inspection_id: int) -> InspectionDetailOut:
        loaded = svc.store.get_inspection(inspection_id)
        if loaded is None:
            raise HTTPException(status_code=404, detail="Inspection not found.")
        manual_obs = svc.store.list_manual_observations(inspection_id)
        latest_vlm = svc.store.get_latest_vlm_verification(inspection_id)
        return _to_detail_schema(*loaded, manual_obs=manual_obs, latest_vlm=latest_vlm)

    @app.patch("/inspections/{inspection_id}")
    def update_inspection_note(
        inspection_id: int,
        body: InspectionNoteUpdateIn,
    ) -> dict:
        ok = svc.store.update_inspection_note(inspection_id, body.inspector_note)
        if not ok:
            raise HTTPException(status_code=404, detail="Inspection not found.")
        return {
            "updated": True,
            "inspection_id": inspection_id,
            "inspector_note": body.inspector_note,
        }

    def _resolve_upload_child_static(uploads_root: Path, rel_or_subpath: Path) -> Path:
        if rel_or_subpath.is_absolute() or ".." in rel_or_subpath.parts:
            raise HTTPException(status_code=400, detail="Invalid media reference path.")
        resolved = (uploads_root / rel_or_subpath).resolve()
        if resolved != uploads_root and uploads_root not in resolved.parents:
            raise HTTPException(status_code=400, detail="Path traversal rejected.")
        if not resolved.is_file():
            raise HTTPException(status_code=404, detail="Media file not found.")
        return resolved

    def _resolve_upload_child(rel_or_subpath: Path) -> Path:
        uploads_root = (svc.storage_root / "uploads").resolve()
        return _resolve_upload_child_static(uploads_root, rel_or_subpath)

    @app.get("/media/inspections/{inspection_id}/source")
    def get_inspection_source_media(inspection_id: int) -> FileResponse:
        loaded = svc.store.get_inspection(inspection_id)
        if loaded is None:
            raise HTTPException(status_code=404, detail="Inspection not found.")
        insp, _, _ = loaded
        resolved = _resolve_upload_child(Path(insp.file_path))
        return FileResponse(path=str(resolved))

    @app.get("/media/inspections/{inspection_id}/evidence/{filename}")
    def get_inspection_evidence_media(inspection_id: int, filename: str) -> FileResponse:
        if (
            not filename
            or Path(filename).name != filename
            or ".." in filename
            or "/" in filename
            or "\\" in filename
        ):
            raise HTTPException(status_code=400, detail="Invalid evidence filename.")
        loaded = svc.store.get_inspection(inspection_id)
        if loaded is None:
            raise HTTPException(status_code=404, detail="Inspection not found.")
        insp, preds, _ = loaded

        allowed_names = {Path(p.evidence_path).name for p in preds if p.evidence_path}
        if insp.media_type == "image":
            allowed_names.add(f"{Path(insp.file_path).stem}_pred.jpg")
        if filename not in allowed_names:
            raise HTTPException(status_code=404, detail="Evidence file not linked to inspection.")

        subpath = (
            Path("evidence") / filename
            if insp.media_type == "image"
            else Path("evidence") / Path(insp.file_path).stem / filename
        )
        resolved = _resolve_upload_child(subpath)
        return FileResponse(path=str(resolved))

    @app.patch("/inspections/{inspection_id}/detections/{detection_id}")
    def update_detection_review(
        inspection_id: int,
        detection_id: int,
        body: ReviewUpdateIn,
    ) -> dict:
        try:
            clean_status = validate_review_status(body.status)
            clean_cls = validate_damage_class(body.corrected_class_name)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

        ok = svc.store.update_review(
            inspection_id=inspection_id,
            prediction_id=detection_id,
            status=clean_status,
            reviewer_note=body.reviewer_note,
            corrected_class_name=clean_cls,
        )
        if not ok:
            raise HTTPException(status_code=404, detail="Inspection or prediction not found.")
        return {
            "updated": True,
            "inspection_id": inspection_id,
            "prediction_id": detection_id,
            "status": clean_status,
            "corrected_class_name": clean_cls,
        }

    @app.post("/inspections/{inspection_id}/manual-observations", response_model=ManualObservationOut)
    def create_manual_observation(
        inspection_id: int,
        body: ManualObservationIn,
    ) -> ManualObservationOut:
        try:
            obs = svc.store.add_manual_observation(
                inspection_id=inspection_id,
                class_name=body.class_name,
                bbox_xyxy=tuple(body.bbox_xyxy),  # type: ignore[arg-type]
                note=body.note,
                timestamp_sec=body.timestamp_sec,
                frame_index=body.frame_index,
            )
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        if obs is None:
            raise HTTPException(status_code=404, detail="Inspection not found.")
        return ManualObservationOut(
            id=obs.id,
            inspection_id=obs.inspection_id,
            class_id=obs.class_id,
            class_name=obs.class_name,
            bbox_xyxy=[obs.xmin, obs.ymin, obs.xmax, obs.ymax],
            timestamp_sec=obs.timestamp_sec,
            frame_index=obs.frame_index,
            note=obs.note,
            created_at=obs.created_at,
        )

    @app.delete("/inspections/{inspection_id}/manual-observations/{obs_id}")
    def remove_manual_observation(inspection_id: int, obs_id: int) -> dict:
        ok = svc.store.delete_manual_observation(inspection_id, obs_id)
        if not ok:
            raise HTTPException(status_code=404, detail="Manual observation not found.")
        return {"deleted": True, "inspection_id": inspection_id, "obs_id": obs_id}

    @app.get("/datasets/active-learning-export")
    def export_active_learning_zip() -> FileResponse:
        out_zip = svc.storage_root / "exports" / "smartroad_active_learning_yolo.zip"
        svc.store.export_active_learning_dataset(
            storage_root=svc.storage_root,
            output_zip=out_zip,
        )
        return FileResponse(
            path=str(out_zip),
            media_type="application/zip",
            filename="smartroad_active_learning_yolo.zip",
        )

    @app.get("/reports/{inspection_id}")
    def export_report(
        inspection_id: int,
        format: str = Query(default="pdf", pattern="^(pdf|csv)$"),
    ) -> FileResponse:
        loaded = svc.store.get_inspection(inspection_id)
        if loaded is None:
            raise HTTPException(status_code=404, detail="Inspection not found.")
        insp, preds, guid = loaded
        manual_obs = svc.store.list_manual_observations(inspection_id)
        latest_vlm = svc.store.get_latest_vlm_verification(inspection_id)
        export_dir = svc.storage_root / "reports"
        if format == "csv":
            out_path = export_inspection_csv(
                insp,
                preds,
                export_dir / f"inspection_{inspection_id}.csv",
                manual_observations=manual_obs,
            )
            return FileResponse(
                path=str(out_path),
                media_type="text/csv",
                filename=f"smartroad_inspection_{inspection_id}.csv",
            )
        events = []
        if insp.media_type == "video" and preds:
            dets = [
                Detection(
                    class_id=p.class_id,
                    class_name=p.class_name,
                    confidence=p.confidence,
                    bbox_xyxy=(p.xmin, p.ymin, p.xmax, p.ymax),
                    model_name=p.model_name,
                    model_version=p.model_version,
                    timestamp_sec=p.timestamp_sec,
                    frame_index=p.frame_index,
                    track_id=p.track_id,
                )
                for p in preds
            ]
            events = group_temporal_events(dets)

        out_path = export_inspection_pdf(
            insp,
            preds,
            guid,
            export_dir / f"inspection_{inspection_id}.pdf",
            manual_observations=manual_obs,
            vlm_verification=latest_vlm,
            heuristic_events=events,
            storage_root=svc.storage_root,
        )
        return FileResponse(
            path=str(out_path),
            media_type="application/pdf",
            filename=f"smartroad_inspection_{inspection_id}.pdf",
        )

    return app


app = create_app()
