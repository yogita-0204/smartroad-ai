"""Pydantic request/response schemas for the SmartRoad AI FastAPI service."""

from __future__ import annotations

import math

from pydantic import BaseModel, Field, field_validator


class PredictionOut(BaseModel):
    id: int
    class_id: int
    class_name: str
    confidence: float
    bbox_xyxy: list[float]
    timestamp_sec: float | None = None
    frame_index: int | None = None
    model_name: str
    model_version: str
    evidence_ref: str | None = None
    track_id: int | None = None
    calibrated_precision: float | None = None
    reliability_tier: str | None = None
    review_status: str
    reviewer_note: str
    reviewed_at: str | None = None
    corrected_class_name: str | None = None


class ManualObservationIn(BaseModel):
    class_name: str = Field(..., pattern="^(D00|D10|D20|D40)$")
    bbox_xyxy: list[float] = Field(..., min_length=4, max_length=4)
    note: str = Field(default="", max_length=500)
    timestamp_sec: float | None = None
    frame_index: int | None = None

    @field_validator("bbox_xyxy")
    @classmethod
    def check_finite_bbox(cls, v: list[float]) -> list[float]:
        if not all(isinstance(x, (int, float)) and math.isfinite(float(x)) for x in v):
            raise ValueError("Bounding box coordinates must be finite numbers.")
        return v


class ManualObservationOut(BaseModel):
    id: int
    inspection_id: int
    class_id: int
    class_name: str
    bbox_xyxy: list[float]
    timestamp_sec: float | None = None
    frame_index: int | None = None
    note: str
    created_at: str


class InspectionSummaryOut(BaseModel):
    id: int
    media_type: str
    media_ref: str
    created_at: str
    inspector_note: str
    corridor_id: str = ""
    chainage: str = ""
    inspector_name: str = ""
    surface_condition: str = ""
    triage_priority: str = ""
    prediction_count: int = 0
    confirmed_count: int = 0
    rejected_count: int = 0
    uncertain_count: int = 0
    pending_count: int = 0
    classes_detected: list[str] = Field(default_factory=list)
    guidance_count: int = 0
    repair_status: str = "open"
    resolved_at: str | None = None
    resolution_note: str = ""
    has_after_image: bool = False
    citizen_report_count: int = 1
    work_order_status: str = "none"
    spam_status: str = "clean"
    after_scene_match: float | None = None


class GuidanceHistoryOut(BaseModel):
    id: int
    inspection_id: int | None = None
    question: str
    answer: str
    abstained: bool
    citations: list[dict]
    created_at: str
    max_retrieval_score: float | None = None
    provider_used: str = ""
    mode: str = "qa"
    grounding_verified: bool = True


class HeuristicEventOut(BaseModel):
    group_id: int
    class_id: int
    class_name: str
    start_sec: float
    end_sec: float
    observation_count: int
    max_confidence: float
    is_certified_unique_count: bool = False
    track_id: int | None = None


class InspectionDetailOut(BaseModel):
    inspection: InspectionSummaryOut
    predictions: list[PredictionOut]
    manual_observations: list[ManualObservationOut] = Field(default_factory=list)
    guidance_history: list[GuidanceHistoryOut] = Field(default_factory=list)
    heuristic_events: list[HeuristicEventOut] = Field(default_factory=list)
    quality: dict = Field(default_factory=dict)
    inference_meta: dict = Field(default_factory=dict)
    latest_vlm: dict | None = None
    exif: dict = Field(default_factory=dict)
    duplicate_of_id: int | None = None
    after_quality: dict = Field(default_factory=dict)
    after_detections: list[dict] = Field(default_factory=list)
    after_evidence_ref: str | None = None
    work_plan: dict = Field(default_factory=dict)
    work_order: dict | None = None
    audit_timeline: list[dict] = Field(default_factory=list)
    citizen_reports: list[dict] = Field(default_factory=list)
    reused_after_from_id: int | None = None
    merged_into_existing_ticket: bool = False
    fraud_check: dict | None = None


class VideoMetricsOut(BaseModel):
    duration_sec: float | None
    width: int
    height: int
    source_fps: float | None
    sample_interval_sec: float
    total_frames_read: int
    sampled_frames: int
    failed_frames: int
    missing_timestamp_frames: int
    elapsed_sec: float
    effective_processed_fps: float
    peak_rss_mb: float
    conf_threshold: float = 0.25
    blurry_frames: int = 0
    underexposed_frames: int = 0
    glare_frames: int = 0
    quality_status: str = "good"
    quality_warnings: list[str] = Field(default_factory=list)


class VideoInspectionOut(BaseModel):
    detail: InspectionDetailOut
    metrics: VideoMetricsOut
    heuristic_events: list[HeuristicEventOut]


class ReviewUpdateIn(BaseModel):
    status: str = Field(..., description="One of: pending, confirmed, rejected, uncertain")
    reviewer_note: str = Field(default="", max_length=1000)
    corrected_class_name: str | None = Field(
        default=None,
        description="Optional human class correction: D00, D10, D20, or D40",
    )


class BulkReviewUpdateIn(BaseModel):
    status: str = Field(..., description="One of: pending, confirmed, rejected, uncertain")
    reviewer_note: str = Field(default="", max_length=1000)
    min_confidence: float | None = Field(default=None, ge=0.0, le=1.0, allow_inf_nan=False)
    max_confidence: float | None = Field(default=None, ge=0.0, le=1.0, allow_inf_nan=False)
    only_pending: bool = True
    prediction_ids: list[int] | None = None


class MunicipalRateCardIn(BaseModel):
    currency: str = Field(default="INR", max_length=12)
    agency_name: str = Field(default="", max_length=120)
    cost_per_pothole: float = Field(default=0.0, ge=0.0, allow_inf_nan=False)
    cost_per_alligator_patch: float = Field(default=0.0, ge=0.0, allow_inf_nan=False)
    cost_per_linear_crack: float = Field(default=0.0, ge=0.0, allow_inf_nan=False)
    minutes_per_pothole: float = Field(default=0.0, ge=0.0, allow_inf_nan=False)
    minutes_per_alligator_patch: float = Field(default=0.0, ge=0.0, allow_inf_nan=False)
    minutes_per_linear_crack: float = Field(default=0.0, ge=0.0, allow_inf_nan=False)
    crew_size_pothole: int = Field(default=0, ge=0, le=100)
    crew_size_structural: int = Field(default=0, ge=0, le=100)


class MunicipalRateCardOut(MunicipalRateCardIn):
    updated_at: str | None = None


class AfterDetectionStatusIn(BaseModel):
    status: str = Field(..., pattern="^(confirmed|false_positive|pending)$")


class InspectionNoteUpdateIn(BaseModel):
    inspector_note: str | None = Field(default=None, max_length=1000)
    corridor_id: str | None = Field(default=None, max_length=120)
    chainage: str | None = Field(default=None, max_length=120)
    inspector_name: str | None = Field(default=None, max_length=120)
    surface_condition: str | None = Field(default=None, max_length=60)
    triage_priority: str | None = Field(default=None, max_length=60)


class RagAskIn(BaseModel):
    question: str = Field(..., min_length=2, max_length=1000)
    inspection_id: int | None = None
    top_k: int = Field(default=5, ge=1, le=10)
    mode: str = Field(default="qa", pattern="^(qa|playbook)$")
    source_ids: list[str] | None = None


class RagAskOut(BaseModel):
    question: str
    answer: str
    abstained: bool
    max_retrieval_score: float
    provider_used: str
    citations: list[dict]
    inspection_context_used: bool
    cited_tags: list[str] = Field(default_factory=list)
    grounding_verified: bool = True
    mode: str = "qa"


class ClassDistributionItemOut(BaseModel):
    class_name: str
    description: str
    count: int


class RecentInspectionRowOut(BaseModel):
    id: int
    media_type: str
    media_ref: str
    corridor_id: str = ""
    triage_priority: str = ""
    repair_status: str = "open"
    citizen_report_count: int = 1
    work_order_status: str = "none"
    spam_status: str = "clean"
    after_scene_match: float | None = None
    created_at: str
    inspector_note: str
    prediction_count: int
    confirmed_count: int
    pending_count: int


class ServiceReadinessOut(BaseModel):
    weights_ready: bool
    rag_index_ready: bool
    doc_count: int
    chunk_count: int
    llm_configured: bool
    onnx_ready: bool = False


class DashboardSummaryOut(BaseModel):
    total_inspections: int
    open_repair_count: int = 0
    resolved_repair_count: int = 0
    pending_audit_count: int = 0
    crew_assigned_count: int = 0
    spam_count: int = 0
    total_detections: int
    total_guidance_queries: int
    manual_observation_count: int = 0
    review_status_counts: dict[str, int]
    class_distribution: list[ClassDistributionItemOut]
    confirmed_class_distribution: list[ClassDistributionItemOut] = Field(default_factory=list)
    human_agreement: dict = Field(default_factory=dict)
    recent_inspections: list[RecentInspectionRowOut]
    services: ServiceReadinessOut


class SystemInfoOut(BaseModel):
    model: dict
    dataset: dict | None
    rag: dict


class UserOut(BaseModel):
    id: int
    full_name: str
    contact_id: str
    role: str
    ward_code: str = ""
    trust_score: float = 1.0
    spam_flags: int = 0


class AuthRegisterIn(BaseModel):
    full_name: str = Field(..., min_length=2, max_length=120)
    contact_id: str = Field(..., min_length=3, max_length=120)
    password: str = Field(..., min_length=4, max_length=128)
    ward_code: str = Field(default="", max_length=60)


class AuthLoginIn(BaseModel):
    contact_id: str = Field(..., min_length=3, max_length=120)
    password: str = Field(..., min_length=1, max_length=128)


class WorkOrderAssignIn(BaseModel):
    crew_user_id: int | None = None
    crew_name: str = Field(..., min_length=2, max_length=120)
    contractor_name: str = Field(default="", max_length=120)
    depth_band: str = Field(default="medium", pattern="^(shallow|medium|deep)$")
    priority_note: str = Field(default="", max_length=500)
    target_sla_date: str = Field(default="", max_length=32, pattern=r"^(\d{4}-\d{2}-\d{2})?$")


class FlagSpamIn(BaseModel):
    spam_status: str = Field(default="spam_rejected", pattern="^(clean|quarantined|spam_rejected)$")
    reason: str = Field(default="", max_length=500)


class RepairAuditIn(BaseModel):
    action: str = Field(..., pattern="^(approve|reject)$")
    note: str = Field(default="", max_length=500)
