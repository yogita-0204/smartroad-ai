"""FastAPI REST layer exposing SmartRoad AI vision, HITL review, VLM, and RAG modules."""

from __future__ import annotations

import base64
import hashlib
import json
import os
import shutil
import tempfile
import threading
import time
import uuid
from dataclasses import asdict
from pathlib import Path
from typing import Callable

import pymupdf as fitz

from dotenv import load_dotenv
from fastapi import BackgroundTasks, FastAPI, File, Form, HTTPException, Query, Request, Response, UploadFile
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse

from backend.auth import (
    SESSION_COOKIE_NAME,
    SESSION_TTL_SECONDS,
    create_session_token,
    get_or_create_auth_secret,
    hash_password,
    verify_password,
    verify_session_token,
)
from backend.schemas import (
    AfterDetectionStatusIn,
    AuthLoginIn,
    AuthRegisterIn,
    BulkReviewUpdateIn,
    ClassDistributionItemOut,
    DashboardSummaryOut,
    FlagSpamIn,
    GuidanceHistoryOut,
    HeuristicEventOut,
    InspectionDetailOut,
    InspectionNoteUpdateIn,
    InspectionSummaryOut,
    ManualObservationIn,
    ManualObservationOut,
    MunicipalRateCardIn,
    MunicipalRateCardOut,
    PredictionOut,
    RagAskIn,
    RagAskOut,
    RecentInspectionRowOut,
    RepairAuditIn,
    ReviewUpdateIn,
    ServiceReadinessOut,
    SystemInfoOut,
    UserOut,
    VideoInspectionOut,
    VideoMetricsOut,
    WorkOrderAssignIn,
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
from computer_vision.quality import (
    apply_horizon_privacy_blur,
    assess_image_quality,
    compute_scene_similarity,
    inspect_and_normalize_image,
    save_bgr_clean,
)
from computer_vision.video_processor import (
    ALLOWED_VIDEO_EXTENSIONS,
    MAX_VIDEO_BYTES,
    ensure_browser_playable_mp4,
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
    compute_municipal_work_plan,
    effective_confirmed_class,
    normalize_spot_key,
    validate_damage_class,
    validate_depth_band,
    validate_review_status,
)
from inspection.reports import (
    export_inspection_csv,
    export_inspection_json,
    export_inspection_pdf,
)
from rag.config import DEFAULT_GEMINI_MODEL, DEFAULT_MIN_SIMILARITY, EMBEDDING_MODEL_NAME, RagPaths
from rag.document_registry import load_registry, register_custom_sop_pdf
from rag.generator import RagRateLimitError, RagUpstreamError, answer_question
from rag.ingest import _normalize_page_text
from rag.retriever import FaissRetriever, build_or_load_index
from rag.vlm import verify_inspection_with_vlm

DEFAULT_WEIGHTS_PATH: Path = REPO_ROOT / "models" / "best.pt"
DEFAULT_STORAGE_ROOT: Path = Path(
    os.environ.get("SMARTROAD_STORAGE_ROOT", str(REPO_ROOT / "data"))
)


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
        # Bound heavy CV inference on 8GB RAM CPU-only hardware
        self.cv_semaphore = threading.BoundedSemaphore(2)

    def get_detector(self) -> RoadDamageDetector:
        if self.detector is not None:
            return self.detector
        with self._lock:
            if self.detector is None:
                if not self.weights_path.exists():
                    raise HTTPException(
                        status_code=503,
                        detail=(
                            "Trained detector weights (models/best.pt) are missing. "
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
                try:
                    self.retriever = FaissRetriever(paths=self.rag_paths)
                except (RuntimeError, ValueError, OSError) as exc:
                    raise HTTPException(
                        status_code=503,
                        detail=f"RAG index failed integrity check: {exc}",
                    ) from exc
        return self.retriever


def _safe_save_upload(
    upload: UploadFile,
    target_dir: Path,
    allowed_exts: tuple[str, ...],
    max_bytes: int,
) -> tuple[Path, str, str, str]:
    """Stream upload in 1 MB chunks while computing SHA-256 without buffering 200 MB in RAM."""
    orig_name = Path(upload.filename or "upload").name
    ext = Path(orig_name).suffix.lower()
    if ext not in allowed_exts:
        raise HTTPException(
            status_code=400,
            detail=f"Unsupported file extension '{ext}'. Allowed: {allowed_exts}",
        )

    target_dir.mkdir(parents=True, exist_ok=True)
    safe_name = f"{uuid.uuid4().hex[:12]}{ext}"
    dest = (target_dir / safe_name).resolve()
    if target_dir.resolve() not in dest.parents:
        raise HTTPException(status_code=400, detail="Invalid target upload path.")

    hasher = hashlib.sha256()
    total_bytes = 0
    chunk_size = 1024 * 1024  # 1 MB streaming chunks
    try:
        with dest.open("wb") as out_f:
            while True:
                chunk = upload.file.read(chunk_size)
                if not chunk:
                    break
                total_bytes += len(chunk)
                if total_bytes > max_bytes:
                    raise HTTPException(
                        status_code=413,
                        detail=f"Uploaded file exceeds {max_bytes // (1024 * 1024)} MB limit.",
                    )
                hasher.update(chunk)
                out_f.write(chunk)
        if total_bytes <= 0:
            raise HTTPException(status_code=400, detail="Uploaded file is empty.")
    except Exception:
        dest.unlink(missing_ok=True)
        raise

    rel_ref = dest.relative_to(target_dir.parent.resolve()).as_posix()
    return dest, rel_ref, hasher.hexdigest(), orig_name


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


def _parse_json_list(raw: str | None) -> list[dict]:
    if not raw:
        return []
    try:
        val = json.loads(raw)
        return val if isinstance(val, list) else []
    except json.JSONDecodeError:
        return []


def _to_detail_schema(
    insp: InspectionRecord,
    preds: list[PredictionRecord],
    guidance: list[GuidanceRecord],
    manual_obs: list[ManualObservationRecord] | None = None,
    latest_vlm: dict | None = None,
    duplicate_of_id: int | None = None,
    rate_card: dict | None = None,
    work_order: dict | None = None,
    audit_timeline: list[dict] | None = None,
    citizen_reports: list[dict] | None = None,
    merged_into_existing_ticket: bool = False,
    fraud_check: dict | None = None,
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

    detected_classes = {
        effective_confirmed_class(p) for p in preds if p.review_status != "rejected"
    } | {m.class_name for m in manual_list}

    after_dets = _parse_json_list(insp.after_detections_json)
    after_quality = _parse_json_dict(insp.after_quality_json)
    depth_band = str((work_order or {}).get("depth_band") or "medium")
    work_plan = compute_municipal_work_plan(
        preds,
        manual_list,
        rate_card=rate_card,
        media_type=insp.media_type,
        depth_band=depth_band,
    )

    computed_fraud = fraud_check
    if computed_fraud is None and (insp.after_scene_match is not None or insp.reused_after_from_id is not None):
        sc = insp.after_scene_match
        computed_fraud = {
            "scene_match_score": sc,
            "fraud_risk": (
                "high"
                if (insp.reused_after_from_id is not None or (sc is not None and sc < 0.25))
                else ("review" if (sc is not None and sc < 0.45) else "low")
            ),
            "reused_after_from_id": insp.reused_after_from_id,
        }

    return InspectionDetailOut(
        inspection=InspectionSummaryOut(
            id=insp.id,
            media_type=insp.media_type,
            media_ref=insp.original_filename or Path(insp.file_path).name,
            created_at=insp.created_at,
            inspector_note=insp.inspector_note,
            corridor_id=insp.corridor_id,
            chainage=insp.chainage,
            inspector_name=insp.inspector_name,
            surface_condition=insp.surface_condition,
            triage_priority=insp.triage_priority,
            prediction_count=len(preds),
            confirmed_count=status_counts["confirmed"],
            rejected_count=status_counts["rejected"],
            uncertain_count=status_counts["uncertain"],
            pending_count=status_counts["pending"],
            classes_detected=sorted(detected_classes),
            guidance_count=len(guidance),
            repair_status=insp.repair_status or "open",
            resolved_at=insp.resolved_at,
            resolution_note=insp.resolution_note,
            has_after_image=bool(insp.after_image_path),
            citizen_report_count=insp.citizen_report_count,
            work_order_status=insp.work_order_status or "none",
            spam_status=insp.spam_status or "clean",
            after_scene_match=insp.after_scene_match,
        ),
        predictions=pred_items,
        manual_observations=manual_items,
        guidance_history=guid_items,
        heuristic_events=events_out,
        quality=_parse_json_dict(insp.quality_json),
        inference_meta=inf_meta,
        latest_vlm=latest_vlm,
        exif=_parse_json_dict(insp.exif_json),
        duplicate_of_id=duplicate_of_id,
        after_quality=after_quality,
        after_detections=after_dets,
        after_evidence_ref=(
            Path(insp.after_evidence_path).name if insp.after_evidence_path else None
        ),
        work_plan=work_plan,
        work_order=work_order,
        audit_timeline=audit_timeline or [],
        citizen_reports=citizen_reports or [],
        reused_after_from_id=insp.reused_after_from_id,
        merged_into_existing_ticket=merged_into_existing_ticket,
        fraud_check=computed_fraud,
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
    load_dotenv()
    is_prod = os.environ.get("SMARTROAD_ENV", "").strip().lower() == "production"
    seed_demo_raw = os.environ.get("SMARTROAD_SEED_DEMO_ACCOUNTS")
    should_seed_demo = (
        seed_demo_raw.strip().lower() in ("1", "true", "yes")
        if seed_demo_raw is not None
        else (not is_prod)
    )
    cookie_secure_raw = os.environ.get("SMARTROAD_COOKIE_SECURE")
    cookie_secure = (
        cookie_secure_raw.strip().lower() in ("1", "true", "yes")
        if cookie_secure_raw is not None
        else is_prod
    )
    cookie_samesite = (
        os.environ.get("SMARTROAD_COOKIE_SAMESITE", "none" if cookie_secure else "lax")
        .strip()
        .lower()
    )
    if cookie_samesite not in ("lax", "strict", "none"):
        cookie_samesite = "lax"
    cors_env = os.environ.get("SMARTROAD_CORS_ORIGINS", "").strip()
    cors_origins = (
        [o.strip() for o in cors_env.split(",") if o.strip()]
        if cors_env
        else ["http://localhost:3000", "http://127.0.0.1:3000"]
    )

    svc = services or AppServices(
        store=InspectionStore(DEFAULT_DB_PATH),
        storage_root=DEFAULT_STORAGE_ROOT,
    )
    if should_seed_demo:
        svc.store.ensure_default_accounts(hash_password)
    auth_secret = get_or_create_auth_secret(svc.storage_root)

    def _current_user(request: Request) -> dict | None:
        token = request.cookies.get(SESSION_COOKIE_NAME)
        payload = verify_session_token(token, auth_secret)
        if not payload or not payload.get("uid"):
            return None
        u = svc.store.get_user_by_id(int(payload["uid"]))
        if u is None or not u.get("is_active", True):
            return None
        return u

    def _require_role(request: Request, allowed_roles: tuple[str, ...]) -> dict:
        user = _current_user(request)
        if user is None:
            raise HTTPException(
                status_code=401,
                detail="Authentication required. Please sign in first.",
            )
        if user["role"] not in allowed_roles:
            raise HTTPException(
                status_code=403,
                detail=f"Role '{user['role']}' is not authorized for this action. Required: {', '.join(allowed_roles)}.",
            )
        return user

    def _build_detail(
        inspection_id: int,
        *,
        duplicate_of_id: int | None = None,
        merged_into_existing_ticket: bool = False,
        fraud_check: dict | None = None,
        redact_for_role: str | None = None,
    ) -> InspectionDetailOut:
        loaded = svc.store.get_inspection(inspection_id)
        if loaded is None:
            raise HTTPException(status_code=404, detail="Inspection not found.")
        detail = _to_detail_schema(
            *loaded,
            manual_obs=svc.store.list_manual_observations(inspection_id),
            latest_vlm=svc.store.get_latest_vlm_verification(inspection_id),
            duplicate_of_id=duplicate_of_id,
            rate_card=svc.store.get_rate_card(),
            work_order=svc.store.get_work_order_for_inspection(inspection_id),
            audit_timeline=svc.store.list_audit_events(inspection_id),
            citizen_reports=svc.store.list_citizen_reports(inspection_id),
            merged_into_existing_ticket=merged_into_existing_ticket,
            fraud_check=fraud_check,
        )
        if redact_for_role == "field_crew":
            if isinstance(detail.work_plan, dict):
                sanitized_wp = dict(detail.work_plan)
                sanitized_wp["estimated_cost"] = None
                sanitized_wp["currency"] = None
                detail.work_plan = sanitized_wp
            detail.guidance_history = []
        elif redact_for_role == "public":
            detail.exif = {}
            detail.citizen_reports = []
            detail.audit_timeline = []
            detail.guidance_history = []
            if isinstance(detail.work_plan, dict):
                detail.work_plan = {
                    "triage_level": detail.work_plan.get("triage_level"),
                    "triage_label": detail.work_plan.get("triage_label"),
                    "depth_band": detail.work_plan.get("depth_band"),
                }
        return detail

    app = FastAPI(
        title="SmartRoad AI API",
        description="Human-verifiable road-damage inspection and maintenance intelligence API.",
        version="0.2.0",
    )

    @app.exception_handler(RequestValidationError)
    async def validation_exception_handler(
        _request: Request, exc: RequestValidationError
    ) -> JSONResponse:
        # Guard against non-finite floats (NaN/Inf) crashing FastAPI's JSONResponse serializer
        safe_errors = []
        for err in exc.errors():
            clean_err = {k: v for k, v in err.items() if k != "input"}
            if "ctx" in clean_err and isinstance(clean_err["ctx"], dict):
                clean_err["ctx"] = {ck: str(cv) for ck, cv in clean_err["ctx"].items()}
            safe_errors.append(clean_err)
        return JSONResponse(status_code=422, content={"detail": safe_errors})
    app.add_middleware(
        CORSMiddleware,
        allow_origins=cors_origins,
        allow_credentials=True,
        allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
        allow_headers=["Content-Type", "Authorization", "X-Requested-With"],
    )

    @app.post("/auth/register", response_model=UserOut)
    def register_citizen(body: AuthRegisterIn, response: Response) -> UserOut:
        """Public signup creates strictly citizen-role accounts with salted PBKDF2 hash."""
        existing = svc.store.get_user_by_contact(body.contact_id)
        if existing is not None:
            raise HTTPException(status_code=409, detail="An account with this email/contact already exists.")
        try:
            user = svc.store.create_user(
                full_name=body.full_name,
                contact_id=body.contact_id,
                password_hash=hash_password(body.password),
                role="citizen",
                ward_code=body.ward_code,
            )
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        token = create_session_token(user["id"], user["role"], user["full_name"], auth_secret)
        response.set_cookie(
            key=SESSION_COOKIE_NAME,
            value=token,
            httponly=True,
            secure=cookie_secure,
            samesite=cookie_samesite,  # type: ignore[arg-type]
            max_age=SESSION_TTL_SECONDS,
            path="/",
        )
        return UserOut(**{k: user[k] for k in ("id", "full_name", "contact_id", "role", "ward_code", "trust_score", "spam_flags")})

    _LOGIN_FAILURES: dict[str, list[float]] = {}
    _LOGIN_LOCK = threading.Lock()
    _MAX_FAILED_LOGINS = 10
    _LOGIN_WINDOW_SEC = 300.0
    _MAX_LOGIN_TRACKED_KEYS = 2048

    @app.post("/auth/login", response_model=UserOut)
    def login_user(body: AuthLoginIn, response: Response) -> UserOut:
        key = body.contact_id.strip().lower()
        now = time.time()
        with _LOGIN_LOCK:
            if len(_LOGIN_FAILURES) > _MAX_LOGIN_TRACKED_KEYS:
                expired = [
                    k for k, ts_list in _LOGIN_FAILURES.items()
                    if not ts_list or (now - ts_list[-1] >= _LOGIN_WINDOW_SEC)
                ]
                for ek in expired:
                    _LOGIN_FAILURES.pop(ek, None)
                if len(_LOGIN_FAILURES) > _MAX_LOGIN_TRACKED_KEYS:
                    for ek in list(_LOGIN_FAILURES.keys())[: len(_LOGIN_FAILURES) // 2]:
                        _LOGIN_FAILURES.pop(ek, None)
            recent = [t for t in _LOGIN_FAILURES.get(key, []) if now - t < _LOGIN_WINDOW_SEC]
            if len(recent) >= _MAX_FAILED_LOGINS:
                _LOGIN_FAILURES[key] = recent
                raise HTTPException(
                    status_code=429,
                    detail="Too many failed sign-in attempts. Wait 5 minutes before trying again.",
                )
        user = svc.store.get_user_by_contact(body.contact_id, include_hash=True)
        if user is None or not verify_password(body.password, user.get("password_hash", "")):
            with _LOGIN_LOCK:
                recent = [t for t in _LOGIN_FAILURES.get(key, []) if now - t < _LOGIN_WINDOW_SEC]
                recent.append(now)
                _LOGIN_FAILURES[key] = recent
            raise HTTPException(status_code=401, detail="Invalid email/contact or password.")
        if not user.get("is_active", True):
            raise HTTPException(status_code=403, detail="Account is deactivated. Contact your administrator.")
        with _LOGIN_LOCK:
            _LOGIN_FAILURES.pop(key, None)
        token = create_session_token(user["id"], user["role"], user["full_name"], auth_secret)
        response.set_cookie(
            key=SESSION_COOKIE_NAME,
            value=token,
            httponly=True,
            secure=cookie_secure,
            samesite=cookie_samesite,  # type: ignore[arg-type]
            max_age=SESSION_TTL_SECONDS,
            path="/",
        )
        return UserOut(**{k: user[k] for k in ("id", "full_name", "contact_id", "role", "ward_code", "trust_score", "spam_flags")})

    @app.post("/auth/logout")
    def logout_user(response: Response) -> dict:
        response.delete_cookie(
            key=SESSION_COOKIE_NAME,
            path="/",
            secure=cookie_secure,
            samesite=cookie_samesite,  # type: ignore[arg-type]
        )
        return {"logged_out": True}

    @app.get("/auth/me")
    def get_me(request: Request) -> dict:
        user = _current_user(request)
        return {"authenticated": user is not None, "user": user}

    @app.get("/auth/crew-members")
    def list_crew_members(request: Request) -> list[dict]:
        _require_role(request, ("municipal_officer",))
        return svc.store.list_users_by_role("field_crew")

    @app.get("/health")
    def health() -> dict:
        return {
            "status": "ok",
            "weights_ready": svc.detector is not None or svc.weights_path.exists(),
            "onnx_ready": svc.weights_path.with_suffix(".onnx").exists(),
            "rag_index_ready": svc.retriever is not None or svc.rag_paths.faiss_index_file.exists(),
        }

    @app.get("/ready")
    def ready_probe() -> JSONResponse:
        weights_ok = svc.detector is not None or svc.weights_path.exists()
        rag_ok = svc.retriever is not None or svc.rag_paths.faiss_index_file.exists()
        try:
            svc.store.get_rate_card()
            db_ok = True
        except Exception:
            db_ok = False
        all_ok = db_ok and weights_ok
        return JSONResponse(
            status_code=200 if all_ok else 503,
            content={"ready": all_ok, "db": db_ok, "weights": weights_ok, "rag_index": rag_ok},
        )

    @app.get("/dashboard/summary", response_model=DashboardSummaryOut)
    def dashboard_summary(request: Request) -> DashboardSummaryOut:
        _require_role(request, ("municipal_officer",))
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
            open_repair_count=agg.get("open_repair_count", 0),
            resolved_repair_count=agg.get("resolved_repair_count", 0),
            pending_audit_count=agg.get("pending_audit_count", 0),
            crew_assigned_count=agg.get("crew_assigned_count", 0),
            spam_count=agg.get("spam_count", 0),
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
        model_tag = str(training_metrics.get("model", "")).lower() if isinstance(training_metrics, dict) else ""
        if "v3" in model_tag:
            ds_candidates = [
                ds_paths.yolo_dataset_dir.parent / "rdd2022_yolo_v3" / "dataset_summary.json",
                ds_paths.yolo_dataset_dir.parent / "rdd2022_yolo_v2" / "dataset_summary.json",
                ds_paths.yolo_dataset_dir / "dataset_summary.json",
            ]
        elif "v2" in model_tag:
            ds_candidates = [
                ds_paths.yolo_dataset_dir.parent / "rdd2022_yolo_v2" / "dataset_summary.json",
                ds_paths.yolo_dataset_dir / "dataset_summary.json",
            ]
        else:
            ds_candidates = [ds_paths.yolo_dataset_dir / "dataset_summary.json"]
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

    def _run_image_inspection(
        file: UploadFile,
        inspector_note: str,
        conf_threshold: float,
        tiling: bool,
        cross_class_nms: bool,
        privacy_blur: bool,
        corridor_id: str,
        chainage: str,
        inspector_name: str,
        surface_condition: str,
        triage_priority: str,
        created_by_user_id: int | None = None,
    ) -> InspectionDetailOut:
        detector = svc.get_detector()
        uploads_dir = svc.storage_root / "uploads"
        saved_path, rel_ref, sha256, orig_name = _safe_save_upload(
            file, uploads_dir / "images", ALLOWED_IMAGE_EXTENSIONS, MAX_IMAGE_BYTES
        )
        dup_id = svc.store.find_inspection_by_sha256(sha256)
        evidence_path = uploads_dir / "evidence" / f"{saved_path.stem}_pred.jpg"
        try:
            with svc.cv_semaphore:
                validate_image_file(saved_path)
                img_bgr, exif_summary = inspect_and_normalize_image(
                    saved_path, strip_exif_in_place=True
                )
                if privacy_blur:
                    img_bgr = apply_horizon_privacy_blur(img_bgr, top_fraction=0.35)
                    save_bgr_clean(img_bgr, saved_path)
                quality_report = assess_image_quality(img_bgr).to_dict()
                dets = detector.predict_image(
                    saved_path,
                    annotated_output_path=evidence_path,
                    conf_threshold=conf_threshold,
                    use_tiling=tiling,
                    cross_class_nms=cross_class_nms,
                    image_bgr=img_bgr,
                )
        except ValueError as exc:
            saved_path.unlink(missing_ok=True)
            evidence_path.unlink(missing_ok=True)
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        except Exception as exc:
            saved_path.unlink(missing_ok=True)
            evidence_path.unlink(missing_ok=True)
            raise HTTPException(status_code=500, detail=f"Image detection failed: {type(exc).__name__}") from exc

        inf_meta = {
            "conf_threshold": round(float(conf_threshold), 4),
            "imgsz": detector.imgsz,
            "runtime_backend": detector.active_backend,
            "tiling_used": bool(tiling),
            "cross_class_nms": bool(cross_class_nms),
            "privacy_blur_applied": bool(privacy_blur),
        }
        spam_state = "clean"
        if not dets and str(quality_report.get("status", "")) == "poor":
            spam_state = "quarantined"
        try:
            insp_id = svc.store.create_inspection(
                media_type="image",
                file_path=rel_ref,
                detections=dets,
                inspector_note=inspector_note,
                single_evidence_path=str(evidence_path),
                quality_meta=quality_report,
                inference_meta=inf_meta,
                original_filename=orig_name,
                media_sha256=sha256,
                corridor_id=corridor_id,
                chainage=chainage,
                inspector_name=inspector_name,
                surface_condition=surface_condition,
                triage_priority=triage_priority,
                exif_meta=exif_summary,
                spot_key=normalize_spot_key(corridor_id, chainage),
                created_by_user_id=created_by_user_id,
                spam_status=spam_state,
            )
        except Exception as exc:
            saved_path.unlink(missing_ok=True)
            evidence_path.unlink(missing_ok=True)
            raise HTTPException(status_code=500, detail="Failed to persist inspection record.") from exc

        return _build_detail(insp_id, duplicate_of_id=dup_id)

    @app.post("/detect/image", response_model=InspectionDetailOut)
    def detect_image(
        request: Request,
        file: UploadFile = File(...),
        inspector_note: str = Form(default=""),
        conf_threshold: float = Form(default=0.25, ge=0.05, le=0.95),
        tiling: bool = Form(default=False),
        cross_class_nms: bool = Form(default=False),
        privacy_blur: bool = Form(default=False),
        corridor_id: str = Form(default=""),
        chainage: str = Form(default=""),
        inspector_name: str = Form(default=""),
        surface_condition: str = Form(default=""),
        triage_priority: str = Form(default=""),
    ) -> InspectionDetailOut:
        user = _require_role(request, ("municipal_officer",))
        return _run_image_inspection(
            file=file,
            inspector_note=inspector_note,
            conf_threshold=conf_threshold,
            tiling=tiling,
            cross_class_nms=cross_class_nms,
            privacy_blur=privacy_blur,
            corridor_id=corridor_id,
            chainage=chainage,
            inspector_name=inspector_name,
            surface_condition=surface_condition,
            triage_priority=triage_priority,
            created_by_user_id=user["id"],
        )

    @app.post("/citizen/report", response_model=InspectionDetailOut)
    def submit_citizen_report(
        request: Request,
        file: UploadFile = File(...),
        road_name: str = Form(..., min_length=2, max_length=120),
        landmark: str = Form(default="", max_length=120),
        reporter_name: str = Form(default="", max_length=120),
        note: str = Form(default="", max_length=1000),
        privacy_blur: bool = Form(default=True),
    ) -> InspectionDetailOut:
        """Simplified public hazard intake with automatic open-spot clustering & spam/rate guards."""
        user = _current_user(request)
        if user and int(user.get("spam_flags", 0)) >= 3:
            raise HTTPException(
                status_code=403,
                detail="Account paused for repeated invalid/spam uploads. Contact municipal support.",
            )
        actor_uid = user["id"] if user else None
        actor_name = (user["full_name"] if user else reporter_name.strip()) or "Citizen Reporter"

        if svc.store.count_recent_reports_by_actor(actor_uid, actor_name, minutes=60) >= 10:
            raise HTTPException(
                status_code=429,
                detail="Hourly citizen report limit (10/hr) reached. Please wait before submitting again.",
            )

        clean_road = road_name.strip()
        clean_landmark = landmark.strip()
        spot_key = normalize_spot_key(clean_road, clean_landmark)
        combined_note = note.strip() or "Submitted via Public Citizen Report portal."

        # Check if an OPEN ticket already exists for this exact spot BEFORE persisting duplicate images
        existing_id = svc.store.find_open_spot_by_key_or_hash(spot_key=spot_key, media_sha256="")
        if existing_id is not None:
            orig_ext = Path(file.filename or "").suffix.lower()
            if orig_ext not in ALLOWED_IMAGE_EXTENSIONS:
                raise HTTPException(
                    status_code=400,
                    detail=f"Unsupported file extension '{orig_ext}'. Allowed: {ALLOWED_IMAGE_EXTENSIONS}",
                )
            head_chunk = file.file.read(64)
            if not head_chunk:
                raise HTTPException(status_code=400, detail="Uploaded file is empty.")
            try:
                file.file.close()
            except Exception:
                pass
            added, _ = svc.store.upvote_open_spot(
                inspection_id=existing_id,
                user_id=actor_uid,
                reporter_name=actor_name,
                note=combined_note,
            )
            return _build_detail(existing_id, merged_into_existing_ticket=added)

        detail = _run_image_inspection(
            file=file,
            inspector_note=combined_note,
            conf_threshold=0.22,
            tiling=True,
            cross_class_nms=False,
            privacy_blur=privacy_blur,
            corridor_id=clean_road,
            chainage=clean_landmark,
            inspector_name=actor_name,
            surface_condition="",
            triage_priority="Citizen Report",
            created_by_user_id=actor_uid,
        )
        svc.store.record_initial_citizen_report(
            inspection_id=detail.inspection.id,
            user_id=actor_uid,
            reporter_name=actor_name,
            note=combined_note,
            spot_key=spot_key,
        )
        return _build_detail(detail.inspection.id, duplicate_of_id=detail.duplicate_of_id)

    @app.post("/detect/video", response_model=VideoInspectionOut)
    def detect_video(
        request: Request,
        file: UploadFile = File(...),
        sample_interval_sec: float = Form(default=0.5, gt=0.05, le=10.0),
        inspector_note: str = Form(default=""),
        conf_threshold: float = Form(default=0.25, ge=0.05, le=0.95),
        corridor_id: str = Form(default=""),
        chainage: str = Form(default=""),
        inspector_name: str = Form(default=""),
        surface_condition: str = Form(default=""),
        triage_priority: str = Form(default=""),
    ) -> VideoInspectionOut:
        user = _require_role(request, ("municipal_officer",))
        detector = svc.get_detector()
        uploads_dir = svc.storage_root / "uploads"
        saved_path, rel_ref, sha256, orig_name = _safe_save_upload(
            file, uploads_dir / "videos", ALLOWED_VIDEO_EXTENSIONS, MAX_VIDEO_BYTES
        )
        dup_id = svc.store.find_inspection_by_sha256(sha256)
        ev_dir = uploads_dir / "evidence" / saved_path.stem
        preview_rel: str | None = None
        preview_abs = uploads_dir / "videos" / "previews" / f"{saved_path.stem}_h264.mp4"
        try:
            with svc.cv_semaphore:
                res = process_video_incremental(
                    video_path=saved_path,
                    detector=detector,
                    sample_interval_sec=sample_interval_sec,
                    evidence_dir=ev_dir,
                    conf_threshold=conf_threshold,
                )
                if ensure_browser_playable_mp4(saved_path, preview_abs):
                    preview_rel = preview_abs.relative_to(uploads_dir.resolve()).as_posix()
        except ValueError as exc:
            saved_path.unlink(missing_ok=True)
            preview_abs.unlink(missing_ok=True)
            shutil.rmtree(ev_dir, ignore_errors=True)
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        except Exception as exc:
            saved_path.unlink(missing_ok=True)
            preview_abs.unlink(missing_ok=True)
            shutil.rmtree(ev_dir, ignore_errors=True)
            raise HTTPException(status_code=400 if isinstance(exc, RuntimeError) else 500, detail=str(exc)) from exc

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
            "browser_preview_path": preview_rel,
        }

        ev_map = {idx: str(p) for idx, p in res.sampled_frame_paths.items()}
        try:
            insp_id = svc.store.create_inspection(
                media_type="video",
                file_path=rel_ref,
                detections=res.detections,
                inspector_note=inspector_note,
                evidence_paths_by_frame=ev_map,
                quality_meta=quality_meta,
                inference_meta=inf_meta,
                original_filename=orig_name,
                media_sha256=sha256,
                corridor_id=corridor_id,
                chainage=chainage,
                inspector_name=inspector_name,
                surface_condition=surface_condition,
                triage_priority=triage_priority,
            )
        except Exception as exc:
            saved_path.unlink(missing_ok=True)
            preview_abs.unlink(missing_ok=True)
            shutil.rmtree(ev_dir, ignore_errors=True)
            raise HTTPException(status_code=500, detail="Failed to persist video inspection.") from exc

        loaded = svc.store.get_inspection(insp_id)
        assert loaded is not None
        return VideoInspectionOut(
            detail=_to_detail_schema(
                *loaded,
                manual_obs=[],
                latest_vlm=None,
                duplicate_of_id=dup_id,
                rate_card=svc.store.get_rate_card(),
            ),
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
    def rag_ask(payload: RagAskIn, request: Request) -> RagAskOut:
        _require_role(request, ("municipal_officer",))
        retriever = svc.get_retriever()
        context_str: str | None = None
        retrieval_override: str | None = None
        if payload.inspection_id is not None:
            loaded = svc.store.get_inspection(payload.inspection_id)
            if loaded is None:
                raise HTTPException(status_code=404, detail="Inspection not found.")
            insp, preds, _ = loaded
            manual_obs = svc.store.list_manual_observations(payload.inspection_id)
            latest_vlm = svc.store.get_latest_vlm_verification(payload.inspection_id)
            wo = svc.store.get_work_order_for_inspection(payload.inspection_id)
            depth_band = str((wo or {}).get("depth_band") or "") or None
            inf_meta = _parse_json_dict(insp.inference_meta_json)
            vm = inf_meta.get("video_metrics") if isinstance(inf_meta.get("video_metrics"), dict) else {}
            vid_w = int(vm.get("width") or 1280)
            vid_h = int(vm.get("height") or 720)
            events = (
                group_temporal_events(
                    [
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
                        if p.review_status != "rejected"
                    ],
                    frame_width=vid_w,
                    frame_height=vid_h,
                )
                if insp.media_type == "video" and preds
                else None
            )
            context_str = build_inspection_rag_context(
                insp,
                preds,
                manual_obs,
                vlm_verification=latest_vlm,
                heuristic_events=events,
                depth_band=depth_band,
            )
            retrieval_override = build_inspection_retrieval_query(
                payload.question, preds, manual_obs, vlm_verification=latest_vlm, depth_band=depth_band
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
                source_ids=payload.source_ids,
            )
        except RagRateLimitError as exc:
            raise HTTPException(status_code=429, detail=str(exc)) from exc
        except (RagUpstreamError, RuntimeError) as exc:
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
        request: Request,
        top_k: int = Query(default=6, ge=2, le=10),
    ) -> RagAskOut:
        """One-click RAG Maintenance Playbook tailored to confirmed/active inspection defects & depth band."""
        _require_role(request, ("municipal_officer",))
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
        latest_vlm = svc.store.get_latest_vlm_verification(inspection_id)
        wo = svc.store.get_work_order_for_inspection(inspection_id)
        depth_band = str((wo or {}).get("depth_band") or "") or None
        inf_meta = _parse_json_dict(insp.inference_meta_json)
        vm = inf_meta.get("video_metrics") if isinstance(inf_meta.get("video_metrics"), dict) else {}
        vid_w = int(vm.get("width") or 1280)
        vid_h = int(vm.get("height") or 720)
        events = (
            group_temporal_events(
                [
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
                    if p.review_status != "rejected"
                ],
                frame_width=vid_w,
                frame_height=vid_h,
            )
            if insp.media_type == "video" and preds
            else None
        )
        context_str = build_inspection_rag_context(
            insp,
            preds,
            manual_obs,
            vlm_verification=latest_vlm,
            heuristic_events=events,
            depth_band=depth_band,
        )

        cls_phrases = ", ".join(
            f"{c} ({CLASS_DESCRIPTIONS.get(c, c)})" for c in classes
        )
        question = (
            f"Generate an evidence-linked road maintenance playbook for Inspection #{inspection_id} "
            f"covering: {cls_phrases}. Include surface preparation, material selection, equipment/heating, "
            f"traffic safety, and any scope limitations."
        )
        retrieval_q = build_inspection_retrieval_query(
            f"asphalt pavement maintenance repair preparation materials equipment {cls_phrases}",
            preds,
            manual_obs,
            vlm_verification=latest_vlm,
            depth_band=depth_band,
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
        except RagRateLimitError as exc:
            raise HTTPException(status_code=429, detail=str(exc)) from exc
        except (RagUpstreamError, RuntimeError) as exc:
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
    def vlm_verify_inspection(inspection_id: int, request: Request) -> dict:
        """Opt-in multimodal Gemini Vision visual second opinion on an inspected image."""
        _require_role(request, ("municipal_officer",))
        loaded = svc.store.get_inspection(inspection_id)
        if loaded is None:
            raise HTTPException(status_code=404, detail="Inspection not found.")
        insp, preds, _ = loaded
        uploads_root = (svc.storage_root / "uploads").resolve()

        if insp.media_type == "image":
            img_path = _resolve_upload_child_static(uploads_root, Path(insp.file_path))
            target_preds = preds
        else:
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
        except RagRateLimitError as exc:
            raise HTTPException(status_code=429, detail=str(exc)) from exc
        except (RagUpstreamError, RuntimeError) as exc:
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
        request: Request,
        inspection_id: int | None = Query(default=None),
        limit: int = Query(default=30, ge=1, le=100),
    ) -> list[GuidanceHistoryOut]:
        _require_role(request, ("municipal_officer",))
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

    @app.get("/rag/documents/{source_id}/page/{page_number}")
    def get_rag_source_page_preview(
        source_id: str,
        page_number: int,
        request: Request,
    ) -> dict:
        """Render a single PDF page in-app (PNG + extracted text) so citations never trigger downloads."""
        _require_role(request, ("municipal_officer",))
        docs = load_registry(svc.rag_paths)
        meta = docs.get(source_id)
        if meta is None:
            raise HTTPException(status_code=404, detail="Document source not registered.")
        docs_root = svc.rag_paths.docs_dir.resolve()
        resolved = (docs_root / meta.local_filename).resolve()
        if docs_root not in resolved.parents or not resolved.is_file():
            raise HTTPException(status_code=404, detail="Registered PDF file not found.")
        try:
            with fitz.open(resolved) as doc:
                total_pages = len(doc)
                if total_pages <= 0:
                    raise HTTPException(status_code=404, detail="PDF has no pages.")
                safe_page = max(1, min(int(page_number), total_pages))
                page = doc[safe_page - 1]
                page_text = _normalize_page_text(page.get_text("text") or "")
                pix = page.get_pixmap(matrix=fitz.Matrix(1.35, 1.35), alpha=False)
                png_b64 = base64.b64encode(pix.tobytes("png")).decode("ascii")
        except HTTPException:
            raise
        except Exception as exc:
            raise HTTPException(status_code=500, detail=f"Unable to render PDF page: {exc}") from exc
        return {
            "source_id": meta.source_id,
            "source_title": meta.title,
            "identifier": meta.identifier,
            "edition": meta.edition,
            "page_number": safe_page,
            "total_pages": total_pages,
            "text": page_text,
            "image_data_url": f"data:image/png;base64,{png_b64}",
        }

    @app.get("/rag/documents/{source_id}/pdf")
    def get_rag_source_pdf(source_id: str, request: Request) -> FileResponse:
        _require_role(request, ("municipal_officer",))
        docs = load_registry(svc.rag_paths)
        meta = docs.get(source_id)
        if meta is None:
            raise HTTPException(status_code=404, detail="Document source not registered.")
        docs_root = svc.rag_paths.docs_dir.resolve()
        resolved = (docs_root / meta.local_filename).resolve()
        if docs_root not in resolved.parents or not resolved.is_file():
            raise HTTPException(status_code=404, detail="Registered PDF file not found.")
        safe_pdf_name = Path(meta.local_filename).name.replace('"', "")
        return FileResponse(
            path=str(resolved),
            media_type="application/pdf",
            filename=safe_pdf_name,
            content_disposition_type="inline",
            headers={
                "Cache-Control": "no-store",
                "X-Content-Type-Options": "nosniff",
            },
        )

    @app.post("/rag/documents")
    def upload_custom_sop_document(
        request: Request,
        file: UploadFile = File(...),
        title: str = Form(...),
        identifier: str = Form(default="CUSTOM-SOP"),
        edition: str = Form(default="Organization-Approved Local SOP"),
    ) -> dict:
        """Allow orgs to upload their own approved SOP/IRC/DOT PDF locally and rebuild RAG index."""
        _require_role(request, ("municipal_officer",))
        docs_dir = svc.rag_paths.docs_dir
        saved_pdf, _, _, orig_name = _safe_save_upload(
            file, docs_dir, (".pdf",), 50 * 1024 * 1024
        )
        try:
            meta = register_custom_sop_pdf(
                pdf_path=saved_pdf,
                title=title.strip() or Path(orig_name).stem,
                identifier=identifier.strip() or "CUSTOM-SOP",
                edition=edition.strip() or "Local Approved SOP",
                paths=svc.rag_paths,
            )
            idx_meta = build_or_load_index(paths=svc.rag_paths, force_rebuild=True)
            with svc._lock:
                svc.retriever = None
            return {"document": asdict(meta), "index": idx_meta}
        except Exception as exc:
            saved_pdf.unlink(missing_ok=True)
            raise HTTPException(status_code=400, detail="Invalid PDF document or index error.") from exc

    @app.post("/rag/reindex")
    def rebuild_rag_index(request: Request) -> dict:
        _require_role(request, ("municipal_officer",))
        meta = build_or_load_index(paths=svc.rag_paths, force_rebuild=True)
        with svc._lock:
            svc.retriever = None
        return meta

    @app.get("/municipal/rate-card", response_model=MunicipalRateCardOut)
    def get_municipal_rate_card(request: Request) -> MunicipalRateCardOut:
        _require_role(request, ("municipal_officer",))
        return MunicipalRateCardOut(**svc.store.get_rate_card())

    @app.put("/municipal/rate-card", response_model=MunicipalRateCardOut)
    def update_municipal_rate_card(body: MunicipalRateCardIn, request: Request) -> MunicipalRateCardOut:
        _require_role(request, ("municipal_officer",))
        saved = svc.store.save_rate_card(body.model_dump())
        return MunicipalRateCardOut(**saved)

    @app.get("/inspections", response_model=list[InspectionSummaryOut])
    def list_inspections(
        request: Request,
        limit: int = Query(default=50, ge=1, le=200),
        offset: int = Query(default=0, ge=0),
        media_type: str | None = Query(default=None, pattern="^(image|video)$"),
        search: str | None = Query(default=None, max_length=120),
        damage_class: str | None = Query(default=None, pattern="^(D00|D10|D20|D40)$"),
        review_status: str | None = Query(
            default=None, pattern="^(pending|confirmed|rejected|uncertain)$"
        ),
        repair_status: str | None = Query(default=None, pattern="^(open|resolved)$"),
        citizen_only: bool = Query(default=False),
        date_from: str | None = Query(default=None, pattern=r"^\d{4}-\d{2}-\d{2}$"),
        date_to: str | None = Query(default=None, pattern=r"^\d{4}-\d{2}-\d{2}$"),
    ) -> list[InspectionSummaryOut]:
        _require_role(request, ("municipal_officer",))
        rows = svc.store.search_inspections(
            search=search,
            media_type=media_type,
            damage_class=damage_class,
            review_status=review_status,
            repair_status=repair_status,
            citizen_only=citizen_only,
            date_from=date_from,
            date_to=date_to,
            limit=limit,
            offset=offset,
        )
        return [InspectionSummaryOut(**r) for r in rows]

    @app.get("/inspections/{inspection_id}", response_model=InspectionDetailOut)
    def get_inspection(inspection_id: int, request: Request) -> InspectionDetailOut:
        user = _require_role(request, ("municipal_officer", "field_crew"))
        if user["role"] == "field_crew":
            wo = svc.store.get_work_order_for_inspection(inspection_id)
            if wo is None or wo.get("crew_user_id") is None or int(wo["crew_user_id"]) != int(user["id"]):
                raise HTTPException(
                    status_code=403,
                    detail="This ticket is not assigned to your crew account.",
                )
            return _build_detail(inspection_id, redact_for_role="field_crew")
        return _build_detail(inspection_id)

    @app.get("/public/tickets")
    def list_public_tickets(
        request: Request,
        search: str | None = Query(default=None, max_length=120),
        limit: int = Query(default=30, ge=1, le=100),
    ) -> list[dict]:
        user = _current_user(request)
        actor_uid = user["id"] if (user and user["role"] == "citizen") else None
        return svc.store.search_inspections(
            search=search,
            limit=limit,
            actor_user_id=actor_uid,
            exclude_spam_rejected=True,
        )

    @app.get("/public/tickets/{inspection_id}", response_model=InspectionDetailOut)
    def get_public_ticket(inspection_id: int, request: Request) -> InspectionDetailOut:
        user = _current_user(request)
        if user and user["role"] == "citizen":
            if svc.store.get_inspection(inspection_id) is None:
                raise HTTPException(status_code=404, detail="Ticket not found.")
            if not svc.store.can_user_access_public_ticket(inspection_id, int(user["id"])):
                raise HTTPException(
                    status_code=403,
                    detail="Citizens can only view tickets they reported or upvoted.",
                )
            return _build_detail(inspection_id, redact_for_role="public")
        if user and user["role"] == "municipal_officer":
            return _build_detail(inspection_id)
        return _build_detail(inspection_id, redact_for_role="public")

    @app.post("/inspections/{inspection_id}/assign-crew", response_model=InspectionDetailOut)
    def assign_inspection_crew(
        inspection_id: int,
        body: WorkOrderAssignIn,
        request: Request,
    ) -> InspectionDetailOut:
        user = _require_role(request, ("municipal_officer",))
        loaded = svc.store.get_inspection(inspection_id)
        if loaded is None:
            raise HTTPException(status_code=404, detail="Inspection not found.")
        if body.crew_user_id is not None:
            crew_u = svc.store.get_user_by_id(int(body.crew_user_id))
            if crew_u is None or crew_u.get("role") != "field_crew":
                raise HTTPException(status_code=400, detail="Assigned crew_user_id must belong to an active field_crew user.")
        insp, preds, _ = loaded
        manual_obs = svc.store.list_manual_observations(inspection_id)
        plan = compute_municipal_work_plan(
            preds,
            manual_obs,
            rate_card=svc.store.get_rate_card(),
            media_type=insp.media_type,
            depth_band=body.depth_band,
        )
        svc.store.assign_work_order(
            inspection_id=inspection_id,
            assigned_by_user_id=user["id"] if user else None,
            crew_user_id=body.crew_user_id,
            crew_name=body.crew_name,
            contractor_name=body.contractor_name,
            depth_band=body.depth_band,
            priority_note=body.priority_note,
            target_sla_date=body.target_sla_date,
            estimated_cost_inr=plan.get("estimated_cost"),
            crew_size=plan.get("recommended_crew_size"),
            estimated_hours=plan.get("estimated_hours"),
        )
        svc.store.append_audit_event(
            inspection_id=inspection_id,
            action="CREW_ASSIGNED",
            actor_user_id=user["id"] if user else None,
            actor_role=user["role"] if user else "municipal_officer",
            actor_name=user["full_name"] if user else "Municipal Officer",
            details={
                "crew_name": body.crew_name.strip(),
                "depth_band": body.depth_band,
                "target_sla_date": body.target_sla_date.strip(),
                "estimated_cost_inr": plan.get("estimated_cost"),
            },
        )
        return _build_detail(inspection_id)

    @app.get("/work-orders")
    def list_work_orders_endpoint(
        request: Request,
        mine_only: bool = Query(default=False),
        limit: int = Query(default=100, ge=1, le=200),
    ) -> list[dict]:
        user = _require_role(request, ("municipal_officer", "field_crew"))
        crew_uid = user["id"] if user["role"] == "field_crew" else None
        return svc.store.list_work_orders(crew_user_id=crew_uid, limit=limit)

    @app.post("/inspections/{inspection_id}/flag-spam")
    def flag_inspection_spam(
        inspection_id: int,
        body: FlagSpamIn,
        request: Request,
    ) -> dict:
        user = _require_role(request, ("municipal_officer",))
        res = svc.store.mark_inspection_spam(
            inspection_id=inspection_id,
            spam_status=body.spam_status,
            actor_user_id=user["id"],
            actor_name=user["full_name"],
            reason=body.reason,
        )
        if res is None:
            raise HTTPException(status_code=404, detail="Inspection not found.")
        return res

    @app.patch("/inspections/{inspection_id}")
    def update_inspection_note(
        inspection_id: int,
        body: InspectionNoteUpdateIn,
        request: Request,
    ) -> dict:
        _require_role(request, ("municipal_officer",))
        ok = svc.store.update_inspection_metadata(
            inspection_id=inspection_id,
            inspector_note=body.inspector_note,
            corridor_id=body.corridor_id,
            chainage=body.chainage,
            inspector_name=body.inspector_name,
            surface_condition=body.surface_condition,
            triage_priority=body.triage_priority,
        )
        if not ok:
            raise HTTPException(status_code=404, detail="Inspection not found.")
        return {
            "updated": True,
            "inspection_id": inspection_id,
            "inspector_note": body.inspector_note,
        }

    @app.patch("/inspections/{inspection_id}/detections/bulk")
    def bulk_update_inspection_reviews(
        inspection_id: int,
        body: BulkReviewUpdateIn,
        request: Request,
    ) -> dict:
        _require_role(request, ("municipal_officer",))
        try:
            clean_status = validate_review_status(body.status)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        if svc.store.get_inspection(inspection_id) is None:
            raise HTTPException(status_code=404, detail="Inspection not found.")
        count = svc.store.bulk_update_reviews(
            inspection_id=inspection_id,
            status=clean_status,
            reviewer_note=body.reviewer_note,
            min_confidence=body.min_confidence,
            max_confidence=body.max_confidence,
            only_pending=body.only_pending,
            prediction_ids=body.prediction_ids,
        )
        return {
            "updated_count": count,
            "inspection_id": inspection_id,
            "status": clean_status,
        }

    @app.post("/inspections/{inspection_id}/verify-repair", response_model=InspectionDetailOut)
    def verify_after_repair(
        inspection_id: int,
        request: Request,
        file: UploadFile = File(...),
        resolution_note: str = Form(default=""),
        conf_threshold: float = Form(default=0.25, ge=0.05, le=0.95),
        mark_resolved: bool = Form(default=True),
    ) -> InspectionDetailOut:
        """Upload an After-Repair photo, run anti-fraud scene & hash checks + YOLO rescan."""
        user = _require_role(request, ("municipal_officer", "field_crew"))
        loaded_before = svc.store.get_inspection(inspection_id)
        if loaded_before is None:
            raise HTTPException(status_code=404, detail="Inspection not found.")
        insp_before, _, _ = loaded_before
        if user["role"] == "field_crew":
            wo = svc.store.get_work_order_for_inspection(inspection_id)
            if wo is None or wo.get("crew_user_id") is None or int(wo["crew_user_id"]) != int(user["id"]):
                raise HTTPException(status_code=403, detail="This work order is not assigned to your crew account.")
        # Field crew submits for officer audit rather than self-closing the ticket
        effective_resolve = False if user["role"] == "field_crew" else mark_resolved
        before_inf_meta = _parse_json_dict(insp_before.inference_meta_json)
        before_privacy_blurred = bool(before_inf_meta.get("privacy_blur_applied", False))
        prev_after_rel = insp_before.after_image_path
        prev_after_ev = insp_before.after_evidence_path

        detector = svc.get_detector()
        uploads_dir = svc.storage_root / "uploads"
        uploads_root = uploads_dir.resolve()
        saved_path, rel_ref, after_sha256, _orig_name = _safe_save_upload(
            file, uploads_dir / "after", ALLOWED_IMAGE_EXTENSIONS, MAX_IMAGE_BYTES
        )
        reused_from = svc.store.find_reused_after_image(after_sha256, inspection_id)
        ev_path = uploads_dir / "evidence" / f"{saved_path.stem}_after_pred.jpg"
        scene_check: dict = {}
        try:
            with svc.cv_semaphore:
                validate_image_file(saved_path)
                img_bgr, _ = inspect_and_normalize_image(
                    saved_path, strip_exif_in_place=True
                )
                before_abs = (uploads_root / insp_before.file_path).resolve()
                if (
                    insp_before.media_type == "image"
                    and uploads_root in before_abs.parents
                    and before_abs.is_file()
                ):
                    import cv2

                    before_bgr = cv2.imread(str(before_abs))
                    if before_bgr is not None:
                        scene_check = compute_scene_similarity(
                            before_bgr,
                            img_bgr,
                            before_privacy_blurred=before_privacy_blurred,
                        )
                quality_report = assess_image_quality(img_bgr).to_dict()
                dets = detector.predict_image(
                    saved_path,
                    annotated_output_path=ev_path,
                    conf_threshold=conf_threshold,
                    use_tiling=True,
                    image_bgr=img_bgr,
                )
        except ValueError as exc:
            saved_path.unlink(missing_ok=True)
            ev_path.unlink(missing_ok=True)
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        except Exception as exc:
            saved_path.unlink(missing_ok=True)
            ev_path.unlink(missing_ok=True)
            raise HTTPException(
                status_code=500, detail=f"After-repair verification failed: {type(exc).__name__}"
            ) from exc

        det_dicts = [
            {
                "class_id": d.class_id,
                "class_name": d.class_name,
                "confidence": d.confidence,
                "bbox_xyxy": list(d.bbox_xyxy),
                "status": "pending",
            }
            for d in dets
        ]
        scene_score = scene_check.get("scene_match_score") if scene_check else None
        if scene_check:
            scene_check["reused_after_from_id"] = reused_from
            if reused_from is not None:
                scene_check["fraud_risk"] = "high"

        svc.store.record_after_repair_verification(
            inspection_id=inspection_id,
            after_image_path=rel_ref,
            after_evidence_path=str(ev_path),
            quality_meta=quality_report,
            after_detections=det_dicts,
            resolution_note=resolution_note,
            mark_resolved=effective_resolve,
            after_sha256=after_sha256,
            after_scene_match=float(scene_score) if scene_score is not None else None,
            reused_after_from_id=reused_from,
        )
        # Clean up superseded after-repair files when re-uploading
        if prev_after_rel and prev_after_rel != rel_ref:
            old_abs = (uploads_root / str(prev_after_rel)).resolve()
            if uploads_root in old_abs.parents and old_abs.is_file():
                old_abs.unlink(missing_ok=True)
        if prev_after_ev and Path(str(prev_after_ev)).resolve() != ev_path.resolve():
            old_ev = Path(str(prev_after_ev)).resolve()
            if uploads_root in old_ev.parents and old_ev.is_file():
                old_ev.unlink(missing_ok=True)
        actor_uid = user["id"] if user else None
        actor_role = user["role"] if user else "municipal_officer"
        actor_name = user["full_name"] if user else "Inspection Reviewer"
        svc.store.append_audit_event(
            inspection_id=inspection_id,
            action="TICKET_RESOLVED" if effective_resolve else "REPAIR_SUBMITTED",
            actor_user_id=actor_uid,
            actor_role=actor_role,
            actor_name=actor_name,
            details={
                "scene_match_score": scene_score,
                "after_potholes_flagged": sum(1 for d in det_dicts if d.get("class_name") == "D40"),
                "reused_after_from_id": reused_from,
            },
        )
        if reused_from is not None or (scene_check.get("fraud_risk") == "high"):
            svc.store.append_audit_event(
                inspection_id=inspection_id,
                action="FRAUD_WARNING_FLAGGED",
                actor_user_id=actor_uid,
                actor_role="system",
                actor_name="Anti-Fraud Verifier",
                details={
                    "reused_after_from_id": reused_from,
                    "scene_match_score": scene_score,
                    "note": scene_check.get("note", "Duplicate after-repair image hash detected."),
                },
            )
        return _build_detail(inspection_id, fraud_check=scene_check or None)

    @app.post("/inspections/{inspection_id}/audit-repair", response_model=InspectionDetailOut)
    def audit_repair_submission(
        inspection_id: int,
        body: RepairAuditIn,
        request: Request,
    ) -> InspectionDetailOut:
        """Officer final sign-off on an already-uploaded Crew repair photo (approve or reject)."""
        user = _require_role(request, ("municipal_officer",))
        try:
            res = svc.store.audit_repair_submission(
                inspection_id=inspection_id,
                action=body.action,
                actor_user_id=user["id"],
                actor_name=user["full_name"],
                note=body.note,
            )
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        if res is None:
            raise HTTPException(status_code=404, detail="Inspection not found.")
        return _build_detail(inspection_id)

    @app.post("/inspections/{inspection_id}/reopen", response_model=InspectionDetailOut)
    def reopen_inspection_ticket(
        inspection_id: int,
        request: Request,
        note: str = Query(default="", max_length=500),
    ) -> InspectionDetailOut:
        user = _require_role(request, ("municipal_officer",))
        ok = svc.store.reopen_inspection(inspection_id, note=note)
        if not ok:
            raise HTTPException(status_code=404, detail="Inspection not found.")
        svc.store.append_audit_event(
            inspection_id=inspection_id,
            action="TICKET_REOPENED",
            actor_user_id=user["id"],
            actor_role=user["role"],
            actor_name=user["full_name"],
            details={"note": note.strip()},
        )
        return _build_detail(inspection_id)

    @app.patch("/inspections/{inspection_id}/after-detections/{det_index}", response_model=InspectionDetailOut)
    def update_after_detection_review(
        inspection_id: int,
        det_index: int,
        body: AfterDetectionStatusIn,
        request: Request,
    ) -> InspectionDetailOut:
        _require_role(request, ("municipal_officer",))
        try:
            updated = svc.store.update_after_detection_status(
                inspection_id=inspection_id,
                det_index=det_index,
                status=body.status,
            )
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        except IndexError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc
        if updated is None:
            raise HTTPException(status_code=404, detail="Inspection not found.")
        return _build_detail(inspection_id)

    @app.delete("/inspections/{inspection_id}")
    def delete_inspection(inspection_id: int, request: Request) -> dict:
        """Delete an inspection record and cleanly remove its uploaded media & evidence files."""
        _require_role(request, ("municipal_officer",))
        deleted = svc.store.delete_inspection(inspection_id)
        if deleted is None:
            raise HTTPException(status_code=404, detail="Inspection not found.")
        uploads_root = (svc.storage_root / "uploads").resolve()
        for rel in [
            deleted.get("file_path"),
            deleted.get("browser_preview_path"),
            deleted.get("after_image_path"),
        ]:
            if rel:
                cand = (uploads_root / str(rel)).resolve()
                if uploads_root in cand.parents and cand.is_file():
                    cand.unlink(missing_ok=True)
        ev_all = list(deleted.get("evidence_paths", []) or [])
        if deleted.get("after_evidence_path"):
            ev_all.append(deleted["after_evidence_path"])
        for ev in ev_all:
            ev_p = Path(str(ev))
            if ev_p.is_file() and uploads_root in ev_p.resolve().parents:
                ev_p.unlink(missing_ok=True)
        if deleted.get("file_path"):
            ev_sub = (uploads_root / "evidence" / Path(str(deleted["file_path"])).stem).resolve()
            if uploads_root in ev_sub.parents and ev_sub.is_dir():
                shutil.rmtree(ev_sub, ignore_errors=True)
        return {"deleted": True, "inspection_id": inspection_id}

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

    def _assert_media_access(request: Request, inspection_id: int) -> None:
        user = _current_user(request)
        if user is None:
            raise HTTPException(status_code=401, detail="Authentication required to view inspection media.")
        if user["role"] == "municipal_officer":
            return
        if user["role"] == "citizen":
            if not svc.store.can_user_access_public_ticket(inspection_id, int(user["id"])):
                raise HTTPException(status_code=403, detail="Access restricted to tickets you reported or upvoted.")
            return
        if user["role"] == "field_crew":
            wo = svc.store.get_work_order_for_inspection(inspection_id)
            if wo is None or wo.get("crew_user_id") is None or int(wo["crew_user_id"]) != int(user["id"]):
                raise HTTPException(status_code=403, detail="Access restricted to your assigned work orders.")

    @app.get("/media/inspections/{inspection_id}/source")
    def get_inspection_source_media(inspection_id: int, request: Request) -> FileResponse:
        _assert_media_access(request, inspection_id)
        loaded = svc.store.get_inspection(inspection_id)
        if loaded is None:
            raise HTTPException(status_code=404, detail="Inspection not found.")
        insp, _, _ = loaded
        inf_meta = _parse_json_dict(insp.inference_meta_json)
        preview_rel = inf_meta.get("browser_preview_path")
        if insp.media_type == "video" and isinstance(preview_rel, str) and preview_rel.strip():
            uploads_root = (svc.storage_root / "uploads").resolve()
            cand = (uploads_root / preview_rel).resolve()
            if uploads_root in cand.parents and cand.is_file():
                return FileResponse(path=str(cand), media_type="video/mp4", headers={"X-Content-Type-Options": "nosniff"})
        resolved = _resolve_upload_child(Path(insp.file_path))
        return FileResponse(path=str(resolved), headers={"X-Content-Type-Options": "nosniff"})

    @app.get("/media/inspections/{inspection_id}/after-source")
    def get_inspection_after_source(inspection_id: int, request: Request) -> FileResponse:
        _assert_media_access(request, inspection_id)
        loaded = svc.store.get_inspection(inspection_id)
        if loaded is None:
            raise HTTPException(status_code=404, detail="Inspection not found.")
        insp, _, _ = loaded
        if not insp.after_image_path:
            raise HTTPException(status_code=404, detail="After-repair image not uploaded.")
        resolved = _resolve_upload_child(Path(insp.after_image_path))
        return FileResponse(path=str(resolved), headers={"X-Content-Type-Options": "nosniff"})

    @app.get("/media/inspections/{inspection_id}/after-evidence")
    def get_inspection_after_evidence(inspection_id: int, request: Request) -> FileResponse:
        _assert_media_access(request, inspection_id)
        loaded = svc.store.get_inspection(inspection_id)
        if loaded is None:
            raise HTTPException(status_code=404, detail="Inspection not found.")
        insp, _, _ = loaded
        if not insp.after_evidence_path:
            raise HTTPException(status_code=404, detail="After-repair evidence not available.")
        fname = Path(insp.after_evidence_path).name
        resolved = _resolve_upload_child(Path("evidence") / fname)
        return FileResponse(path=str(resolved), headers={"X-Content-Type-Options": "nosniff"})

    @app.get("/media/inspections/{inspection_id}/evidence/{filename}")
    def get_inspection_evidence_media(inspection_id: int, filename: str, request: Request) -> FileResponse:
        _assert_media_access(request, inspection_id)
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
        return FileResponse(path=str(resolved), headers={"X-Content-Type-Options": "nosniff"})

    @app.patch("/inspections/{inspection_id}/detections/{detection_id}")
    def update_detection_review(
        inspection_id: int,
        detection_id: int,
        body: ReviewUpdateIn,
        request: Request,
    ) -> dict:
        _require_role(request, ("municipal_officer",))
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

    @app.delete("/inspections/{inspection_id}/detections/{detection_id}")
    def remove_detection_prediction(
        inspection_id: int,
        detection_id: int,
        request: Request,
    ) -> dict:
        _require_role(request, ("municipal_officer",))
        ok = svc.store.delete_prediction(inspection_id=inspection_id, prediction_id=detection_id)
        if not ok:
            raise HTTPException(status_code=404, detail="Inspection or detection not found.")
        return {"deleted": True, "inspection_id": inspection_id, "prediction_id": detection_id}

    @app.post("/inspections/{inspection_id}/manual-observations", response_model=ManualObservationOut)
    def create_manual_observation(
        inspection_id: int,
        body: ManualObservationIn,
        request: Request,
    ) -> ManualObservationOut:
        _require_role(request, ("municipal_officer",))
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
    def remove_manual_observation(inspection_id: int, obs_id: int, request: Request) -> dict:
        _require_role(request, ("municipal_officer",))
        ok = svc.store.delete_manual_observation(inspection_id, obs_id)
        if not ok:
            raise HTTPException(status_code=404, detail="Manual observation not found.")
        return {"deleted": True, "inspection_id": inspection_id, "obs_id": obs_id}

    @app.get("/datasets/active-learning-export")
    def export_active_learning_zip(
        request: Request,
        background_tasks: BackgroundTasks,
    ) -> FileResponse:
        _require_role(request, ("municipal_officer",))
        export_dir = svc.storage_root / "exports"
        export_dir.mkdir(parents=True, exist_ok=True)
        fd, tmp_name = tempfile.mkstemp(prefix="al_", suffix=".zip", dir=str(export_dir))
        os.close(fd)
        tmp_zip = Path(tmp_name)
        svc.store.export_active_learning_dataset(
            storage_root=svc.storage_root,
            output_zip=tmp_zip,
        )
        background_tasks.add_task(tmp_zip.unlink, missing_ok=True)
        return FileResponse(
            path=str(tmp_zip),
            media_type="application/zip",
            filename="smartroad_active_learning_yolo.zip",
        )

    @app.get("/reports/{inspection_id}")
    def export_report(
        inspection_id: int,
        background_tasks: BackgroundTasks,
        request: Request,
        format: str = Query(default="pdf", pattern="^(pdf|csv|json)$"),
    ) -> FileResponse:
        _require_role(request, ("municipal_officer",))
        loaded = svc.store.get_inspection(inspection_id)
        if loaded is None:
            raise HTTPException(status_code=404, detail="Inspection not found.")
        insp, preds, guid = loaded
        manual_obs = svc.store.list_manual_observations(inspection_id)
        latest_vlm = svc.store.get_latest_vlm_verification(inspection_id)
        work_order = svc.store.get_work_order_for_inspection(inspection_id)
        audit_timeline = svc.store.list_audit_events(inspection_id)
        citizen_reports = svc.store.list_citizen_reports(inspection_id)
        export_dir = svc.storage_root / "reports"
        export_dir.mkdir(parents=True, exist_ok=True)

        events = []
        if insp.media_type == "video" and preds:
            inf_meta = _parse_json_dict(insp.inference_meta_json)
            vm = inf_meta.get("video_metrics") if isinstance(inf_meta.get("video_metrics"), dict) else {}
            vid_w = int(vm.get("width") or 1280)
            vid_h = int(vm.get("height") or 720)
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
            events = group_temporal_events(dets, frame_width=vid_w, frame_height=vid_h)

        fd, tmp_name = tempfile.mkstemp(
            prefix=f"insp_{inspection_id}_", suffix=f".{format}", dir=str(export_dir)
        )
        os.close(fd)
        tmp_path = Path(tmp_name)
        background_tasks.add_task(tmp_path.unlink, missing_ok=True)
        work_plan = compute_municipal_work_plan(
            preds,
            manual_obs,
            rate_card=svc.store.get_rate_card(),
            media_type=insp.media_type,
            depth_band=str((work_order or {}).get("depth_band") or "medium"),
        )

        if format == "csv":
            export_inspection_csv(
                insp,
                preds,
                tmp_path,
                manual_observations=manual_obs,
                work_plan=work_plan,
                work_order=work_order,
            )
            return FileResponse(
                path=str(tmp_path),
                media_type="text/csv",
                filename=f"smartroad_inspection_{inspection_id}.csv",
            )
        if format == "json":
            export_inspection_json(
                insp,
                preds,
                guid,
                tmp_path,
                manual_observations=manual_obs,
                vlm_verification=latest_vlm,
                heuristic_events=events,
                work_plan=work_plan,
                work_order=work_order,
                audit_timeline=audit_timeline,
                citizen_reports=citizen_reports,
            )
            return FileResponse(
                path=str(tmp_path),
                media_type="application/json",
                filename=f"smartroad_inspection_{inspection_id}_worklist.json",
            )

        export_inspection_pdf(
            insp,
            preds,
            guid,
            tmp_path,
            manual_observations=manual_obs,
            vlm_verification=latest_vlm,
            heuristic_events=events,
            storage_root=svc.storage_root,
            work_plan=work_plan,
            work_order=work_order,
            audit_timeline=audit_timeline,
        )
        return FileResponse(
            path=str(tmp_path),
            media_type="application/pdf",
            filename=f"smartroad_inspection_{inspection_id}.pdf",
        )

    return app


app = create_app()
