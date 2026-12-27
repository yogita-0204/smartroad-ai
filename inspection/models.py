"""Domain models and human-in-the-loop verification workflow for SmartRoad AI."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timezone

from computer_vision.config import CLASS_DESCRIPTIONS, RDD_CLASS_MAP

VALID_REVIEW_STATUSES: tuple[str, ...] = ("pending", "confirmed", "rejected", "uncertain")
VALID_MEDIA_TYPES: tuple[str, ...] = ("image", "video")


@dataclass(frozen=True)
class InspectionRecord:
    """One submitted road image or short video inspection."""

    id: int
    media_type: str
    file_path: str
    created_at: str
    inspector_note: str = ""
    quality_json: str = "{}"
    inference_meta_json: str = "{}"


@dataclass(frozen=True)
class PredictionRecord:
    """Immutable AI prediction paired with separate human review state."""

    id: int
    inspection_id: int
    class_id: int
    class_name: str
    confidence: float
    xmin: float
    ymin: float
    xmax: float
    ymax: float
    model_name: str
    model_version: str
    timestamp_sec: float | None = None
    frame_index: int | None = None
    evidence_path: str | None = None
    track_id: int | None = None
    calibrated_precision: float | None = None
    reliability_tier: str | None = None
    # Human review fields kept strictly separate from machine prediction outputs
    review_status: str = "pending"
    reviewer_note: str = ""
    reviewed_at: str | None = None
    corrected_class_name: str | None = None


@dataclass(frozen=True)
class ManualObservationRecord:
    """Human-annotated missed road distress (false negative captured during review)."""

    id: int
    inspection_id: int
    class_id: int
    class_name: str
    xmin: float
    ymin: float
    xmax: float
    ymax: float
    timestamp_sec: float | None = None
    frame_index: int | None = None
    note: str = ""
    created_at: str = ""


@dataclass(frozen=True)
class GuidanceRecord:
    """Stored document-grounded maintenance guidance response."""

    id: int
    inspection_id: int | None
    question: str
    answer: str
    abstained: bool
    citations_json: str
    created_at: str
    max_retrieval_score: float | None = None
    provider_used: str = ""
    mode: str = "qa"
    grounding_verified: bool = True


def utc_now_iso() -> str:
    """Return current UTC timestamp in ISO-8601 format."""
    return datetime.now(timezone.utc).isoformat()


def validate_review_status(status: str) -> str:
    """Validate and normalize human review decision status."""
    norm = status.strip().lower()
    if norm not in VALID_REVIEW_STATUSES:
        raise ValueError(
            f"Invalid review status '{status}'. Must be one of {VALID_REVIEW_STATUSES}."
        )
    return norm


def validate_damage_class(class_name: str | None) -> str | None:
    """Validate and normalize an optional canonical RDD2022 damage class label."""
    if class_name is None or not str(class_name).strip():
        return None
    norm = str(class_name).strip().upper()
    if norm not in RDD_CLASS_MAP:
        raise ValueError(
            f"Invalid damage class '{class_name}'. Must be one of {tuple(RDD_CLASS_MAP)}."
        )
    return norm


def effective_confirmed_class(pred: PredictionRecord) -> str:
    """Return human-corrected class if present, otherwise original AI class."""
    return pred.corrected_class_name or pred.class_name


def build_inspection_rag_context(
    inspection: InspectionRecord,
    predictions: list[PredictionRecord],
    manual_observations: list[ManualObservationRecord] | None = None,
) -> str:
    """Format confirmed observations (AI-confirmed + manual additions) and notes for RAG."""
    confirmed = [p for p in predictions if p.review_status == "confirmed"]
    uncertain = [p for p in predictions if p.review_status == "uncertain"]
    pending = [p for p in predictions if p.review_status == "pending"]
    rejected = [p for p in predictions if p.review_status == "rejected"]
    manual = manual_observations or []

    lines = [
        f"Inspection #{inspection.id} ({inspection.media_type}, created {inspection.created_at})",
    ]
    if inspection.inspector_note.strip():
        lines.append(f"Inspector note: {inspection.inspector_note.strip()}")

    confirmed_counts: dict[str, int] = {}
    for p in confirmed:
        cls = effective_confirmed_class(p)
        confirmed_counts[cls] = confirmed_counts.get(cls, 0) + 1
    for m in manual:
        confirmed_counts[m.class_name] = confirmed_counts.get(m.class_name, 0) + 1

    if confirmed_counts:
        class_summary = [
            f"{cls} ({CLASS_DESCRIPTIONS.get(cls, cls)}): {cnt}"
            for cls, cnt in sorted(confirmed_counts.items())
        ]
        lines.append(
            "Human-confirmed damage categories: "
            + ", ".join(class_summary)
            + f" ({len(confirmed)} confirmed AI box(es), {len(manual)} inspector-added box(es))."
        )
        for p in confirmed[:20]:
            cls = effective_confirmed_class(p)
            desc = CLASS_DESCRIPTIONS.get(cls, cls)
            reclass = f" [reclassified from AI {p.class_name}]" if p.corrected_class_name else ""
            ts_str = f" at {p.timestamp_sec:.2f}s" if p.timestamp_sec is not None else ""
            note_str = f" | note: {p.reviewer_note}" if p.reviewer_note.strip() else ""
            lines.append(f"  - Confirmed {cls} ({desc}){reclass}{ts_str}{note_str}")
        for m in manual[:10]:
            desc = CLASS_DESCRIPTIONS.get(m.class_name, m.class_name)
            ts_str = f" at {m.timestamp_sec:.2f}s" if m.timestamp_sec is not None else ""
            note_str = f" | note: {m.note}" if m.note.strip() else ""
            lines.append(f"  - Inspector-added {m.class_name} ({desc}){ts_str}{note_str}")
    else:
        lines.append("Human-confirmed damage categories: None confirmed yet.")

    if uncertain:
        lines.append(f"Uncertain observations flagged for manual verification: {len(uncertain)}")
    if pending:
        lines.append(f"Unreviewed AI predictions remaining pending: {len(pending)}")
    if rejected:
        lines.append(f"AI predictions rejected by human reviewer: {len(rejected)}")

    lines.append(
        "Constraint: Do not infer structural severity, repair cost, or certified engineering conclusions from AI detections."
    )
    return "\n".join(lines)


def build_inspection_retrieval_query(
    question: str,
    predictions: list[PredictionRecord],
    manual_observations: list[ManualObservationRecord] | None = None,
) -> str:
    """Enrich a RAG retrieval query with domain terms from confirmed/active observations."""
    manual = manual_observations or []
    confirmed = [p for p in predictions if p.review_status == "confirmed"]
    classes: set[str] = {effective_confirmed_class(p) for p in confirmed} | {
        m.class_name for m in manual
    }
    if not classes:
        active = [p for p in predictions if p.review_status != "rejected"]
        classes = {effective_confirmed_class(p) for p in active}
    if not classes:
        return question
    terms = [f"{cls} {CLASS_DESCRIPTIONS.get(cls, '')}".strip() for cls in sorted(classes)]
    return f"{question.strip()} | pavement distress: {'; '.join(terms)}"
