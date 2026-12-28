"""Domain models and human-in-the-loop verification workflow for SmartRoad AI."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timezone

from computer_vision.config import CLASS_DESCRIPTIONS, RDD_CLASS_MAP

VALID_REVIEW_STATUSES: tuple[str, ...] = ("pending", "confirmed", "rejected", "uncertain")
VALID_MEDIA_TYPES: tuple[str, ...] = ("image", "video")
VALID_REPAIR_STATUSES: tuple[str, ...] = ("open", "resolved")
VALID_USER_ROLES: tuple[str, ...] = ("citizen", "municipal_officer", "field_crew")
VALID_SPAM_STATUSES: tuple[str, ...] = ("clean", "quarantined", "spam_rejected")
VALID_WORK_ORDER_STATUSES: tuple[str, ...] = (
    "none",
    "crew_assigned",
    "in_progress",
    "repair_submitted",
    "verified_resolved",
)
VALID_DEPTH_BANDS: tuple[str, ...] = ("shallow", "medium", "deep")
DEPTH_BAND_GUIDANCE: dict[str, dict[str, object]] = {
    "shallow": {
        "label": "Shallow (<25 mm surface spall)",
        "factor": 0.75,
        "materials": "Tack coat emulsion + fine dense cold/hot asphalt mix or crack sealant (~15–25 kg/patch).",
    },
    "medium": {
        "label": "Medium (25–50 mm wearing course)",
        "factor": 1.0,
        "materials": "Bituminous tack coat + dense graded HMA/cold-mix (~35–55 kg/pothole) + plate compaction.",
    },
    "deep": {
        "label": "Deep (>50 mm base exposure)",
        "factor": 1.45,
        "materials": "Saw-cut vertical edge prep + compacted aggregate base lift + tack coat + dense HMA (~75+ kg/pothole).",
    },
}

DEFAULT_RATE_CARD: dict[str, object] = {
    "currency": "INR",
    "agency_name": "",
    "cost_per_pothole": 0.0,
    "cost_per_alligator_patch": 0.0,
    "cost_per_linear_crack": 0.0,
    "minutes_per_pothole": 0.0,
    "minutes_per_alligator_patch": 0.0,
    "minutes_per_linear_crack": 0.0,
    "crew_size_pothole": 0,
    "crew_size_structural": 0,
}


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
    original_filename: str = ""
    media_sha256: str = ""
    corridor_id: str = ""
    chainage: str = ""
    inspector_name: str = ""
    surface_condition: str = ""
    triage_priority: str = ""
    exif_json: str = "{}"
    repair_status: str = "open"
    resolved_at: str | None = None
    resolution_note: str = ""
    after_image_path: str | None = None
    after_evidence_path: str | None = None
    after_quality_json: str = "{}"
    after_detections_json: str = "[]"
    spot_key: str = ""
    citizen_report_count: int = 1
    created_by_user_id: int | None = None
    spam_status: str = "clean"
    work_order_status: str = "none"
    after_sha256: str = ""
    after_scene_match: float | None = None
    reused_after_from_id: int | None = None


def normalize_spot_key(corridor_id: str, landmark: str = "") -> str:
    """Create canonical lowercase spot key for deduplicating duplicate citizen reports on the same open hazard."""
    import re

    def _norm_part(val: str) -> str:
        s = (val or "").strip().lower()
        s = re.sub(r"\.(?=[a-z0-9]|\s|$)", "", s)  # collapse M.G. -> mg, No. -> no
        s = re.sub(r"\b(?:no|number)\b", " ", s)
        return re.sub(r"[^a-z0-9]+", "-", s).strip("-")

    c = _norm_part(corridor_id)
    l = _norm_part(landmark)
    if not c:
        return ""
    return f"{c}::{l}" if l else c


def validate_user_role(role: str) -> str:
    norm = (role or "").strip().lower()
    if norm not in VALID_USER_ROLES:
        raise ValueError(f"Invalid role '{role}'. Must be one of {VALID_USER_ROLES}.")
    return norm


def validate_depth_band(depth_band: str) -> str:
    norm = (depth_band or "medium").strip().lower()
    if norm not in VALID_DEPTH_BANDS:
        raise ValueError(f"Invalid depth_band '{depth_band}'. Must be one of {VALID_DEPTH_BANDS}.")
    return norm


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


def validate_repair_status(status: str) -> str:
    """Validate and normalize inspection repair resolution state."""
    norm = status.strip().lower()
    if norm not in VALID_REPAIR_STATUSES:
        raise ValueError(
            f"Invalid repair status '{status}'. Must be one of {VALID_REPAIR_STATUSES}."
        )
    return norm


def compute_municipal_work_plan(
    predictions: list[PredictionRecord],
    manual_observations: list[ManualObservationRecord] | None = None,
    rate_card: dict | None = None,
    media_type: str = "image",
    depth_band: str = "medium",
) -> dict:
    """Build transparent advisory triage, FHWA method/equipment guidance, and agency rate-card totals.

    Never infers severity from confidence/box size and never fabricates costs:
    returns cost/hours only from user-supplied municipal rate-card values.
    For videos, deduplicates predictions by track_id so multi-frame sightings do not multiply budgets.
    """
    manual = manual_observations or []
    confirmed = [p for p in predictions if p.review_status == "confirmed"]
    pending = [p for p in predictions if p.review_status == "pending"]
    uncertain = [p for p in predictions if p.review_status == "uncertain"]

    def _dedup_video_items(items: list[PredictionRecord]) -> list[PredictionRecord]:
        if media_type != "video":
            return items
        seen_tracks: set[tuple[int, str]] = set()
        out: list[PredictionRecord] = []
        for p in items:
            cls = effective_confirmed_class(p)
            if p.track_id is not None:
                key = (int(p.track_id), cls)
                if key in seen_tracks:
                    continue
                seen_tracks.add(key)
            out.append(p)
        return out

    confirmed_unit = _dedup_video_items(confirmed)
    active_unit = _dedup_video_items(confirmed + pending + uncertain)

    confirmed_counts: dict[str, int] = {"D40": 0, "D20": 0, "D00": 0, "D10": 0}
    for p in confirmed_unit:
        cls = effective_confirmed_class(p)
        if cls in confirmed_counts:
            confirmed_counts[cls] += 1
    for m in manual:
        if m.class_name in confirmed_counts:
            confirmed_counts[m.class_name] += 1

    active_counts: dict[str, int] = {"D40": 0, "D20": 0, "D00": 0, "D10": 0}
    for p in active_unit:
        cls = effective_confirmed_class(p)
        if cls in active_counts:
            active_counts[cls] += 1
    for m in manual:
        if m.class_name in active_counts:
            active_counts[m.class_name] += 1

    confirmed_total = sum(confirmed_counts.values())
    active_total = sum(active_counts.values())
    basis = "confirmed" if confirmed_total > 0 else "pending_preview"
    counts_for_plan = confirmed_counts if confirmed_total > 0 else active_counts

    d40 = counts_for_plan["D40"]
    d20 = counts_for_plan["D20"]
    d_lin = counts_for_plan["D00"] + counts_for_plan["D10"]

    if d40 > 0:
        triage_level = "immediate"
        triage_label = "Immediate Safety Repair"
        triage_reason = (
            f"{d40} pothole(s) (D40) present — potholes create immediate vehicle wheel/safety "
            "hazards and require priority patching before scheduling crack sealing."
        )
    elif d20 > 0:
        triage_level = "scheduled"
        triage_label = "Scheduled Structural Repair"
        triage_reason = (
            f"{d20} alligator/fatigue crack zone(s) (D20) without active potholes — can be "
            "scheduled for structural patching & subbase check (do not cover blindly with thin overlay)."
        )
    elif d_lin > 0:
        triage_level = "routine"
        triage_label = "Routine Preventive Sealing"
        triage_reason = (
            f"{d_lin} longitudinal/transverse crack(s) only — schedule routine crack cleaning "
            "and sealing to stop water entry."
        )
    else:
        triage_level = "clean"
        triage_label = "No Active Defects"
        triage_reason = "No confirmed or active defects remaining in this inspection."

    repair_actions: list[dict] = []
    if d40 > 0:
        repair_actions.append(
            {
                "class_code": "D40",
                "title": "Pothole Patching (Priority)",
                "count": d40,
                "urgency": "Immediate (24–72 hr safety target)",
                "method": "Throw-and-Roll for urgent wet/temporary repair; Semi-Permanent (dry clean cut + vertical edges) for lasting fix.",
                "equipment": [
                    "Cold-mix or hot-mix asphalt patching material",
                    "Hand tamper / truck-tire roll (urgent) OR saw/jackhammer + vibratory plate compactor (semi-permanent)",
                    "Air compressor / stiff broom & dewatering tools",
                ],
                "manual_ref": "FHWA-RD-99-168 (Pothole Repair Manual)",
            }
        )
    if d20 > 0:
        repair_actions.append(
            {
                "class_code": "D20",
                "title": "Alligator / Fatigue Crack Base Repair",
                "count": d20,
                "urgency": "Scheduled (Plan structural patch)",
                "method": "Evaluate base/drainage failure first; perform partial- or full-depth patch before any resurfacing overlay.",
                "equipment": [
                    "Asphalt saw / milling head & excavator",
                    "Tack coat sprayer & dense HMA mix",
                    "Single-drum vibratory roller",
                ],
                "manual_ref": "FHWA Thin HMA Overlay Checklist (Surface Prep)",
            }
        )
    if d_lin > 0:
        repair_actions.append(
            {
                "class_code": "D00/D10",
                "title": "Linear Crack Cleaning & Sealing",
                "count": d_lin,
                "urgency": "Routine Preventive Maintenance",
                "method": "Clean cracks dry & free of debris; apply hot-pour rubberized asphalt sealant when pavement is dry.",
                "equipment": [
                    "High-pressure air lance / hot-air lance",
                    "Router (when widening working cracks) & melter-applicator wand",
                ],
                "manual_ref": "FHWA Crack Seal / Fill Checklist",
            }
        )

    rc = {**DEFAULT_RATE_CARD, **(rate_card or {})}
    cost_pothole = float(rc.get("cost_per_pothole") or 0.0)
    cost_allig = float(rc.get("cost_per_alligator_patch") or 0.0)
    cost_lin = float(rc.get("cost_per_linear_crack") or 0.0)
    min_pothole = float(rc.get("minutes_per_pothole") or 0.0)
    min_allig = float(rc.get("minutes_per_alligator_patch") or 0.0)
    min_lin = float(rc.get("minutes_per_linear_crack") or 0.0)
    crew_pothole = int(rc.get("crew_size_pothole") or 0)
    crew_struct = int(rc.get("crew_size_structural") or 0)

    rates_configured = any(
        val > 0
        for val in (
            cost_pothole,
            cost_allig,
            cost_lin,
            min_pothole,
            min_allig,
            min_lin,
            crew_pothole,
            crew_struct,
        )
    )

    norm_depth = (depth_band or "medium").strip().lower()
    if norm_depth not in VALID_DEPTH_BANDS:
        norm_depth = "medium"
    depth_info = DEPTH_BAND_GUIDANCE[norm_depth]
    depth_factor = float(depth_info["factor"])

    est_cost = round((d40 * cost_pothole + d20 * cost_allig + d_lin * cost_lin) * depth_factor, 2)
    est_minutes = round((d40 * min_pothole + d20 * min_allig + d_lin * min_lin) * depth_factor, 1)
    rec_crew = max(
        crew_pothole if d40 > 0 else 0,
        crew_struct if (d20 > 0 or d_lin > 0) else 0,
    )

    return {
        "basis": basis,
        "video_track_deduped": media_type == "video",
        "depth_band": norm_depth,
        "depth_label": str(depth_info["label"]),
        "depth_materials_note": (
            f"{depth_info['materials']} (Advisory operator-selected depth band; 2D photo cannot measure depth without a physical gauge.)"
        ),
        "confirmed_counts": confirmed_counts,
        "active_counts": active_counts,
        "confirmed_total": confirmed_total,
        "active_total": active_total,
        "pending_count": len(pending),
        "triage_level": triage_level,
        "triage_label": triage_label,
        "triage_reason": triage_reason,
        "advisory_notice": (
            "Advisory operational triage only (non-certified rules based on defect type, "
            "not AI confidence or box area)."
            + (
                " Video counts deduplicated by heuristic track_id (not certified physical count)."
                if media_type == "video"
                else ""
            )
        ),
        "repair_actions": repair_actions,
        "rates_configured": rates_configured,
        "currency": str(rc.get("currency") or "INR"),
        "agency_name": str(rc.get("agency_name") or ""),
        "estimated_cost": est_cost if rates_configured else None,
        "estimated_hours": round(est_minutes / 60.0, 2) if (rates_configured and est_minutes > 0) else None,
        "estimated_minutes": est_minutes if (rates_configured and est_minutes > 0) else None,
        "recommended_crew_size": rec_crew if (rates_configured and rec_crew > 0) else None,
    }


def build_inspection_rag_context(
    inspection: InspectionRecord,
    predictions: list[PredictionRecord],
    manual_observations: list[ManualObservationRecord] | None = None,
    vlm_verification: dict | None = None,
    heuristic_events: list | None = None,
    depth_band: str | None = None,
) -> str:
    """Format confirmed observations, quality signals, VLM cues, and metadata for RAG."""
    import json

    confirmed = [p for p in predictions if p.review_status == "confirmed"]
    uncertain = [p for p in predictions if p.review_status == "uncertain"]
    pending = [p for p in predictions if p.review_status == "pending"]
    rejected = [p for p in predictions if p.review_status == "rejected"]
    manual = manual_observations or []

    lines = [
        f"Inspection #{inspection.id} ({inspection.media_type}, created {inspection.created_at})",
    ]
    field_bits: list[str] = []
    if inspection.corridor_id.strip():
        field_bits.append(f"Corridor/Route: {inspection.corridor_id.strip()}")
    if inspection.chainage.strip():
        field_bits.append(f"Chainage: {inspection.chainage.strip()}")
    if inspection.surface_condition.strip():
        field_bits.append(f"Surface: {inspection.surface_condition.strip()}")
    if inspection.triage_priority.strip():
        field_bits.append(f"Crew Triage: {inspection.triage_priority.strip()}")
    if field_bits:
        lines.append("Field Metadata: " + " | ".join(field_bits))
    if inspection.inspector_note.strip():
        lines.append(f"Inspector note: {inspection.inspector_note.strip()}")
    if depth_band and depth_band.strip().lower() in DEPTH_BAND_GUIDANCE:
        db_info = DEPTH_BAND_GUIDANCE[depth_band.strip().lower()]
        lines.append(
            f"Operator Depth Band: {db_info['label']} — {db_info['materials']} "
            "(Advisory operator input; 2D photo cannot measure depth without a physical gauge.)"
        )

    try:
        q_meta = json.loads(inspection.quality_json or "{}")
    except json.JSONDecodeError:
        q_meta = {}
    if isinstance(q_meta, dict) and q_meta.get("status"):
        q_line = f"Visual Quality Gate: {str(q_meta['status']).upper()}"
        warns = q_meta.get("warnings") or []
        if warns:
            q_line += " — " + "; ".join(str(w) for w in warns[:3])
        lines.append(q_line)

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
        for p in confirmed[:25]:
            cls = effective_confirmed_class(p)
            desc = CLASS_DESCRIPTIONS.get(cls, cls)
            reclass = f" [reclassified from AI {p.class_name}]" if p.corrected_class_name else ""
            ts_str = f" at {p.timestamp_sec:.2f}s" if p.timestamp_sec is not None else ""
            note_str = f" | note: {p.reviewer_note}" if p.reviewer_note.strip() else ""
            lines.append(f"  - Confirmed {cls} ({desc}){reclass}{ts_str}{note_str}")
        for m in manual[:15]:
            desc = CLASS_DESCRIPTIONS.get(m.class_name, m.class_name)
            ts_str = f" at {m.timestamp_sec:.2f}s" if m.timestamp_sec is not None else ""
            note_str = f" | note: {m.note}" if m.note.strip() else ""
            lines.append(f"  - Inspector-added {m.class_name} ({desc}){ts_str}{note_str}")
    else:
        lines.append("Human-confirmed damage categories: None confirmed yet.")

    if heuristic_events:
        ev_bits = [
            f"{getattr(ev, 'class_name', '?')} ({getattr(ev, 'start_sec', 0):.1f}-{getattr(ev, 'end_sec', 0):.1f}s)"
            for ev in heuristic_events[:8]
        ]
        lines.append("Advisory Tracked Video Groups: " + ", ".join(ev_bits))

    if isinstance(vlm_verification, dict) and vlm_verification.get("surface_assessment"):
        lines.append(f"VLM Surface Observation (advisory): {vlm_verification['surface_assessment']}")
        for vr in (vlm_verification.get("per_prediction_reviews") or [])[:6]:
            cues = ", ".join(vr.get("visual_cues") or [])
            lines.append(
                f"  - VLM Pred #{vr.get('prediction_id')}: {vr.get('agreement')}"
                + (f" [{cues}]" if cues else "")
            )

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
    vlm_verification: dict | None = None,
    depth_band: str | None = None,
) -> str:
    """Enrich a RAG retrieval query primarily from confirmed & human-added observations."""
    manual = manual_observations or []
    confirmed = [p for p in predictions if p.review_status == "confirmed"]
    classes: set[str] = {effective_confirmed_class(p) for p in confirmed} | {
        m.class_name for m in manual
    }
    if not classes:
        active = [p for p in predictions if p.review_status != "rejected"]
        classes = {effective_confirmed_class(p) for p in active}
    extra_cues: list[str] = []
    if isinstance(vlm_verification, dict):
        for vr in (vlm_verification.get("per_prediction_reviews") or [])[:4]:
            sug = vr.get("suggested_class")
            if sug:
                classes.add(str(sug))
            extra_cues.extend(str(c) for c in (vr.get("visual_cues") or [])[:2])
    if not classes and not extra_cues:
        return question
    terms = [f"{cls} {CLASS_DESCRIPTIONS.get(cls, '')}".strip() for cls in sorted(classes)]
    if depth_band and depth_band.strip().lower() in DEPTH_BAND_GUIDANCE:
        terms.append(str(DEPTH_BAND_GUIDANCE[depth_band.strip().lower()]["label"]))
    suffix = "; ".join(terms + extra_cues[:4])
    return f"{question.strip()} | pavement distress: {suffix}"
