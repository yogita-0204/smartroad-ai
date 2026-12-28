"""Generate visual, audit-grade PDF, CSV, and JSON worklist reports from SQLite."""

from __future__ import annotations

import csv
import json
import re
from pathlib import Path

import pymupdf as fitz  # PyMuPDF

from computer_vision.config import CLASS_DESCRIPTIONS, RDD_CLASS_MAP
from inspection.models import (
    GuidanceRecord,
    InspectionRecord,
    ManualObservationRecord,
    PredictionRecord,
    effective_confirmed_class,
    utc_now_iso,
)

_CSV_FORMULA_PREFIXES: tuple[str, ...] = ("=", "+", "-", "@", "\t", "\r")
_WINDOWS_UI_FONT = Path("C:/Windows/Fonts/segoeui.ttf")
_WINDOWS_UI_BOLD = Path("C:/Windows/Fonts/segoeuib.ttf")
_LINUX_REG_FONTS = (
    Path("/usr/share/fonts/truetype/noto/NotoSans-Regular.ttf"),
    Path("/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"),
)
_LINUX_BOLD_FONTS = (
    Path("/usr/share/fonts/truetype/noto/NotoSans-Bold.ttf"),
    Path("/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"),
)


def _safe_csv_cell(value: object) -> str:
    """Neutralize CWE-1236 spreadsheet formula injection while keeping scalar readability."""
    s = "" if value is None else str(value)
    if s and s[0] in _CSV_FORMULA_PREFIXES:
        return "'" + s
    return s


def _strip_markdown_for_pdf(text: str) -> str:
    """Convert raw Markdown markers (**bold**, headings, bullets) into clean printable text."""
    cleaned = re.sub(r"\*\*([^*]+)\*\*", r"\1", text)
    cleaned = re.sub(r"\*([^*\n]+)\*", r"\1", cleaned)
    cleaned = re.sub(r"(?m)^#{1,6}\s+", "", cleaned)
    cleaned = re.sub(r"(?m)^\s*[\*\-]\s+", "- ", cleaned)
    return cleaned


def _transliterate_ascii_safe(text: str) -> str:
    """Replace common engineering symbols cleanly if Unicode TTF font is unavailable."""
    replacements = {
        "°": " deg ",
        "–": "-",
        "—": "-",
        "•": "*",
        "≥": ">=",
        "≤": "<=",
        "→": "->",
        "±": "+/-",
        "×": "x",
        "’": "'",
        "“": '"',
        "”": '"',
    }
    for src, dst in replacements.items():
        text = text.replace(src, dst)
    return text.encode("latin-1", "replace").decode("latin-1")


def _resolve_evidence_file(raw_path: str | None, storage_root: Path | None) -> Path | None:
    if not raw_path:
        return None
    cand = Path(raw_path)
    if storage_root is not None:
        uploads_root = (storage_root / "uploads").resolve()
        ev_root = (uploads_root / "evidence").resolve()
        if cand.is_file() and (uploads_root in cand.resolve().parents):
            return cand
        for sub in (
            ev_root / raw_path,
            ev_root / cand.name,
            uploads_root / raw_path,
        ):
            rsub = sub.resolve()
            if uploads_root in rsub.parents and rsub.is_file():
                return rsub
        if ev_root.is_dir():
            for match in ev_root.glob(f"*/{cand.name}"):
                rmatch = match.resolve()
                if ev_root in rmatch.parents and rmatch.is_file():
                    return rmatch
    elif cand.is_file():
        return cand
    return None


def export_inspection_csv(
    inspection: InspectionRecord,
    predictions: list[PredictionRecord],
    output_path: Path,
    manual_observations: list[ManualObservationRecord] | None = None,
    work_plan: dict | None = None,
    work_order: dict | None = None,
) -> Path:
    """Export one persisted inspection, municipal triage/budget/work-order fields, and review rows cleanly."""
    output_path.parent.mkdir(parents=True, exist_ok=True)
    manual = manual_observations or []
    wp = work_plan or {}
    wo = work_order or {}
    wp_triage = str(wp.get("triage_label") or "")
    wp_cost = (
        f"{wp.get('currency', 'INR')} {wp['estimated_cost']}"
        if wp.get("estimated_cost") is not None
        else ""
    )
    scene_pct = (
        f"{inspection.after_scene_match:.4f}"
        if inspection.after_scene_match is not None
        else ""
    )

    with output_path.open("w", newline="", encoding="utf-8") as f:
        writer = csv.writer(f)
        writer.writerow(
            [
                "row_source",
                "inspection_id",
                "media_type",
                "original_filename",
                "corridor_id",
                "chainage",
                "triage_priority",
                "surface_condition",
                "citizen_report_count",
                "spam_status",
                "work_order_status",
                "assigned_crew",
                "assigned_depth_band",
                "target_sla_date",
                "after_scene_match",
                "reused_after_from_id",
                "repair_status",
                "resolved_at",
                "resolution_note",
                "work_plan_triage",
                "work_plan_est_cost",
                "file_path",
                "inspection_created_at",
                "inspector_note",
                "prediction_id",
                "ai_class_id",
                "ai_class_name",
                "effective_class_name",
                "ai_confidence",
                "ai_calibrated_precision",
                "ai_reliability_tier",
                "ai_bbox_xyxy",
                "video_timestamp_sec",
                "video_frame_index",
                "video_track_id",
                "model_name",
                "model_version",
                "human_review_status",
                "human_corrected_class_name",
                "human_reviewer_note",
                "human_reviewed_at",
            ]
        )
        base = [
            inspection.id,
            inspection.media_type,
            _safe_csv_cell(inspection.original_filename or Path(inspection.file_path).name),
            _safe_csv_cell(inspection.corridor_id),
            _safe_csv_cell(inspection.chainage),
            _safe_csv_cell(inspection.triage_priority),
            _safe_csv_cell(inspection.surface_condition),
            inspection.citizen_report_count,
            _safe_csv_cell(inspection.spam_status or "clean"),
            _safe_csv_cell(inspection.work_order_status or "none"),
            _safe_csv_cell(str(wo.get("crew_name") or "")),
            _safe_csv_cell(str(wo.get("depth_band") or wp.get("depth_band") or "")),
            _safe_csv_cell(str(wo.get("target_sla_date") or "")),
            scene_pct,
            inspection.reused_after_from_id if inspection.reused_after_from_id is not None else "",
            _safe_csv_cell(inspection.repair_status or "open"),
            inspection.resolved_at or "",
            _safe_csv_cell(inspection.resolution_note),
            _safe_csv_cell(wp_triage),
            _safe_csv_cell(wp_cost),
            _safe_csv_cell(inspection.file_path),
            inspection.created_at,
            _safe_csv_cell(inspection.inspector_note),
        ]
        if not predictions and not manual:
            writer.writerow(
                ["inspection", *base, "", "", "", "", "", "", "", "", "", "", "", "", "", "", "", "", "", ""]
            )
        else:
            for p in predictions:
                bbox_str = f"[{p.xmin:.1f}, {p.ymin:.1f}, {p.xmax:.1f}, {p.ymax:.1f}]"
                eff_cls = (
                    effective_confirmed_class(p) if p.review_status != "rejected" else "REJECTED_FP"
                )
                writer.writerow(
                    [
                        "ai_prediction",
                        *base,
                        p.id,
                        p.class_id,
                        p.class_name,
                        eff_cls,
                        f"{p.confidence:.4f}",
                        f"{p.calibrated_precision:.3f}" if p.calibrated_precision is not None else "",
                        p.reliability_tier or "",
                        bbox_str,
                        f"{p.timestamp_sec:.3f}" if p.timestamp_sec is not None else "",
                        p.frame_index if p.frame_index is not None else "",
                        p.track_id if p.track_id is not None else "",
                        p.model_name,
                        p.model_version,
                        p.review_status,
                        p.corrected_class_name or "",
                        _safe_csv_cell(p.reviewer_note),
                        p.reviewed_at or "",
                    ]
                )
            for m in manual:
                bbox_str = f"[{m.xmin:.1f}, {m.ymin:.1f}, {m.xmax:.1f}, {m.ymax:.1f}]"
                writer.writerow(
                    [
                        "manual_observation",
                        *base,
                        f"M-{m.id}",
                        "",
                        "",
                        m.class_name,
                        "",
                        "",
                        "",
                        bbox_str,
                        f"{m.timestamp_sec:.3f}" if m.timestamp_sec is not None else "",
                        m.frame_index if m.frame_index is not None else "",
                        "",
                        "human-inspector",
                        "manual",
                        "confirmed",
                        m.class_name,
                        _safe_csv_cell(m.note),
                        m.created_at,
                    ]
                )
    return output_path


def export_inspection_json(
    inspection: InspectionRecord,
    predictions: list[PredictionRecord],
    guidance_history: list[GuidanceRecord],
    output_path: Path,
    manual_observations: list[ManualObservationRecord] | None = None,
    vlm_verification: dict | None = None,
    heuristic_events: list | None = None,
    work_plan: dict | None = None,
    work_order: dict | None = None,
    audit_timeline: list[dict] | None = None,
    citizen_reports: list[dict] | None = None,
) -> Path:
    """Export machine-readable worklist JSON / approximate camera-EXIF & municipal lifecycle."""
    output_path.parent.mkdir(parents=True, exist_ok=True)
    manual = manual_observations or []
    try:
        exif_meta = json.loads(inspection.exif_json or "{}")
    except json.JSONDecodeError:
        exif_meta = {}
    try:
        q_meta = json.loads(inspection.quality_json or "{}")
    except json.JSONDecodeError:
        q_meta = {}
    try:
        after_dets = json.loads(inspection.after_detections_json or "[]")
    except json.JSONDecodeError:
        after_dets = []
    try:
        after_q = json.loads(inspection.after_quality_json or "{}")
    except json.JSONDecodeError:
        after_q = {}

    confirmed_items = [
        {
            "source": "ai_confirmed",
            "id": p.id,
            "class_name": effective_confirmed_class(p),
            "ai_original_class": p.class_name,
            "confidence": p.confidence,
            "calibrated_precision": p.calibrated_precision,
            "bbox_xyxy": [p.xmin, p.ymin, p.xmax, p.ymax],
            "timestamp_sec": p.timestamp_sec,
            "track_id": p.track_id,
            "reviewer_note": p.reviewer_note,
        }
        for p in predictions
        if p.review_status == "confirmed"
    ] + [
        {
            "source": "manual_inspector",
            "id": f"M-{m.id}",
            "class_name": m.class_name,
            "bbox_xyxy": [m.xmin, m.ymin, m.xmax, m.ymax],
            "timestamp_sec": m.timestamp_sec,
            "note": m.note,
        }
        for m in manual
    ]

    payload = {
        "schema_version": "smartroad-worklist-v1",
        "exported_utc": utc_now_iso(),
        "scope_notice": (
            "Human-verifiable decision-support worklist. Not a certified engineering severity "
            "rating or official highway authority audit."
        ),
        "inspection": {
            "id": inspection.id,
            "media_type": inspection.media_type,
            "original_filename": inspection.original_filename or Path(inspection.file_path).name,
            "created_at": inspection.created_at,
            "corridor_id": inspection.corridor_id,
            "chainage": inspection.chainage,
            "inspector_name": inspection.inspector_name,
            "surface_condition": inspection.surface_condition,
            "triage_priority": inspection.triage_priority,
            "inspector_note": inspection.inspector_note,
            "repair_status": inspection.repair_status or "open",
            "resolved_at": inspection.resolved_at,
            "resolution_note": inspection.resolution_note,
            "has_after_image": bool(inspection.after_image_path),
            "spot_key": inspection.spot_key,
            "citizen_report_count": inspection.citizen_report_count,
            "spam_status": inspection.spam_status or "clean",
            "work_order_status": inspection.work_order_status or "none",
            "after_scene_match": inspection.after_scene_match,
            "reused_after_from_id": inspection.reused_after_from_id,
            "quality": q_meta,
            "camera_exif_metadata": exif_meta,
        },
        "work_plan": work_plan or {},
        "work_order": work_order,
        "citizen_reports": citizen_reports or [],
        "audit_timeline": audit_timeline or [],
        "after_repair_verification": {
            "after_quality": after_q,
            "after_detections": after_dets,
            "after_scene_match": inspection.after_scene_match,
            "reused_after_from_id": inspection.reused_after_from_id,
        },
        "confirmed_worklist_items": confirmed_items,
        "summary_counts": {
            "ai_total": len(predictions),
            "confirmed": sum(1 for p in predictions if p.review_status == "confirmed"),
            "rejected_fp": sum(1 for p in predictions if p.review_status == "rejected"),
            "uncertain": sum(1 for p in predictions if p.review_status == "uncertain"),
            "pending": sum(1 for p in predictions if p.review_status == "pending"),
            "manual_added": len(manual),
        },
        "tracked_video_events": [
            {
                "group_id": getattr(ev, "group_id", None),
                "class_name": getattr(ev, "class_name", None),
                "start_sec": getattr(ev, "start_sec", None),
                "end_sec": getattr(ev, "end_sec", None),
                "observation_count": getattr(ev, "observation_count", None),
                "track_id": getattr(ev, "track_id", None),
                "is_certified_unique_count": False,
            }
            for ev in (heuristic_events or [])
        ],
        "vlm_advisory": vlm_verification,
        "guidance_queries": [
            {
                "question": g.question,
                "mode": g.mode,
                "abstained": g.abstained,
                "answer": g.answer,
                "provider_used": g.provider_used,
            }
            for g in guidance_history
        ],
    }
    output_path.write_text(json.dumps(payload, indent=2), encoding="utf-8")
    return output_path


def _wrap_text_by_width(
    text: str,
    max_width_pt: float,
    fontname: str,
    fontsize: int,
    fontfile: str | None = None,
) -> list[str]:
    """Wrap prose cleanly using proportional point width and break overly long tokens safely."""
    lines: list[str] = []
    for raw_line in text.splitlines() or [""]:
        words = raw_line.split()
        if not words:
            lines.append("")
            continue
        cur = ""
        for w in words:
            cand = f"{cur} {w}".strip() if cur else w
            w_pt = (
                fitz.get_text_length(cand, fontname=fontname, fontsize=fontsize)
                if not fontfile
                else len(cand) * fontsize * 0.50
            )
            if w_pt <= max_width_pt:
                cur = cand
            else:
                if cur:
                    lines.append(cur)
                # Break oversized single tokens (e.g., long hashes/URLs) so they never clip off page
                if len(w) > 76:
                    for i in range(0, len(w), 72):
                        lines.append(w[i : i + 72])
                    cur = ""
                else:
                    cur = w
        if cur:
            lines.append(cur)
    return lines


def export_inspection_pdf(
    inspection: InspectionRecord,
    predictions: list[PredictionRecord],
    guidance_history: list[GuidanceRecord],
    output_path: Path,
    manual_observations: list[ManualObservationRecord] | None = None,
    vlm_verification: dict | None = None,
    heuristic_events: list | None = None,
    storage_root: Path | None = None,
    work_plan: dict | None = None,
    work_order: dict | None = None,
    audit_timeline: list[dict] | None = None,
) -> Path:
    """Export structured visual PDF report with UTF-8 font support, confirmed-first evidence, and pagination."""
    output_path.parent.mkdir(parents=True, exist_ok=True)
    manual = manual_observations or []
    doc = fitz.open()
    page = doc.new_page(width=595, height=842)  # A4
    margin_x = 45
    max_text_w = 595 - 2 * margin_x
    y = 50
    line_height = 14

    reg_candidates = (_WINDOWS_UI_FONT, *_LINUX_REG_FONTS)
    bold_candidates = (_WINDOWS_UI_BOLD, *_LINUX_BOLD_FONTS)
    reg_path = next((p for p in reg_candidates if p.is_file()), None)
    bold_path = next((p for p in bold_candidates if p.is_file()), reg_path)
    use_ttf = reg_path is not None
    reg_fontfile = str(reg_path) if reg_path else None
    bold_fontfile = str(bold_path) if bold_path else reg_fontfile

    def _prep_page_fonts(pg: fitz.Page) -> None:
        if use_ttf and reg_fontfile:
            pg.insert_font(fontname="ui_reg", fontfile=reg_fontfile)
            pg.insert_font(fontname="ui_bold", fontfile=bold_fontfile or reg_fontfile)

    _prep_page_fonts(page)

    def ensure_space(needed_h: float = 20.0) -> None:
        nonlocal page, y
        if y + needed_h > 785:
            page = doc.new_page(width=595, height=842)
            _prep_page_fonts(page)
            y = 50

    def write_line(text: str, fontsize: int = 10, bold: bool = False) -> None:
        nonlocal y
        ensure_space(line_height + 4)
        if use_ttf:
            fontname = "ui_bold" if bold else "ui_reg"
            safe_txt = text
        else:
            fontname = "hebo" if bold else "helv"
            safe_txt = _transliterate_ascii_safe(text)
        page.insert_text((margin_x, y), safe_txt, fontsize=fontsize, fontname=fontname)
        y += line_height + (2 if fontsize >= 12 else 0)

    def write_wrapped(text: str, fontsize: int = 10, bold: bool = False) -> None:
        fontname = ("ui_bold" if bold else "ui_reg") if use_ttf else ("hebo" if bold else "helv")
        for ln in _wrap_text_by_width(
            text, max_width_pt=max_text_w, fontname=fontname, fontsize=fontsize, fontfile=reg_fontfile
        ):
            write_line(ln, fontsize=fontsize, bold=bold)

    write_line("SmartRoad AI - Inspection Decision-Support Report", fontsize=15, bold=True)
    write_line(f"Report generated (UTC): {utc_now_iso()}", fontsize=9)
    write_wrapped(
        "Scope disclaimer: SmartRoad AI is a human-verifiable decision-support prototype. "
        "AI predictions and confidence scores are NOT certified engineering severity or repair approvals.",
        fontsize=9,
    )
    y += 6

    write_line("1. Inspection Summary & Field Provenance", fontsize=12, bold=True)
    disp_name = inspection.original_filename or Path(inspection.file_path).name
    write_line(
        f"Inspection ID: {inspection.id} | Media type: {inspection.media_type} | File: {disp_name} | Reports: {inspection.citizen_report_count}"
    )
    write_line(
        f"Created (UTC): {inspection.created_at} | Repair Status: {(inspection.repair_status or 'open').upper()} "
        f"| Work Order: {inspection.work_order_status or 'none'} | Spam: {inspection.spam_status or 'clean'}"
    )
    if work_order:
        write_wrapped(
            f"Assigned Crew: {work_order.get('crew_name', '')} ({work_order.get('contractor_name', '')}) | "
            f"Depth Band: {work_order.get('depth_band', 'medium')} | Target SLA: {work_order.get('target_sla_date') or 'N/A'}"
        )
    if inspection.after_scene_match is not None or inspection.reused_after_from_id is not None:
        match_txt = f"{inspection.after_scene_match * 100:.0f}%" if inspection.after_scene_match is not None else "N/A"
        reuse_txt = f" | DUPLICATE PHOTO OF #{inspection.reused_after_from_id}" if inspection.reused_after_from_id else ""
        write_wrapped(f"After-Repair Anti-Fraud Location Match: {match_txt}{reuse_txt}")
    if inspection.resolved_at:
        write_line(f"Resolved (UTC): {inspection.resolved_at}")
    if inspection.resolution_note.strip():
        write_wrapped(f"Resolution Note: {inspection.resolution_note.strip()}")

    meta_fields = [
        ("Corridor/Route", inspection.corridor_id),
        ("Chainage", inspection.chainage),
        ("Inspector", inspection.inspector_name),
        ("Surface", inspection.surface_condition),
        ("Crew Triage", inspection.triage_priority),
    ]
    non_empty_fields = [f"{k}: {v}" for k, v in meta_fields if v.strip()]
    if non_empty_fields:
        write_wrapped(" | ".join(non_empty_fields))

    try:
        exif_meta = json.loads(inspection.exif_json or "{}")
    except json.JSONDecodeError:
        exif_meta = {}
    if isinstance(exif_meta, dict) and exif_meta.get("has_exif"):
        exif_bits = []
        if exif_meta.get("captured_at_exif"):
            exif_bits.append(f"EXIF Time: {exif_meta['captured_at_exif']}")
        if exif_meta.get("approx_camera_lat") is not None and exif_meta.get("approx_camera_lon") is not None:
            exif_bits.append(
                f"Camera Device EXIF Pos (NOT defect GPS): {exif_meta['approx_camera_lat']}, {exif_meta['approx_camera_lon']}"
            )
        if exif_bits:
            write_wrapped(" | ".join(exif_bits), fontsize=9)

    try:
        q_meta = json.loads(inspection.quality_json or "{}")
    except json.JSONDecodeError:
        q_meta = {}
    try:
        inf_meta = json.loads(inspection.inference_meta_json or "{}")
    except json.JSONDecodeError:
        inf_meta = {}

    if inf_meta:
        meta_bits = []
        if inf_meta.get("conf_threshold") is not None:
            meta_bits.append(f"Conf={inf_meta['conf_threshold']}")
        if inf_meta.get("runtime_backend"):
            meta_bits.append(f"Backend={inf_meta['runtime_backend']}")
        if inf_meta.get("imgsz"):
            meta_bits.append(f"ImgSz={inf_meta['imgsz']}")
        if inf_meta.get("tiling_used"):
            meta_bits.append("Road-ROI Tiling=ON")
        if meta_bits:
            write_wrapped("Inference Settings: " + " | ".join(meta_bits))

    if q_meta and q_meta.get("status"):
        write_line(
            f"Visual Quality Gate: {str(q_meta['status']).upper()} "
            f"(BlurVar={q_meta.get('blur_laplacian_var', '-')}, "
            f"Luma={q_meta.get('mean_luma', '-')})"
        )
        for warn in q_meta.get("warnings", []) or []:
            write_wrapped(f"  Quality Advisory: {warn}", fontsize=9)

    if inspection.inspector_note.strip():
        write_wrapped(f"Inspector note: {inspection.inspector_note.strip()}")
    y += 6

    if work_plan:
        write_line("1b. Municipal Operational Work Plan (Advisory)", fontsize=12, bold=True)
        write_wrapped(
            f"Operational Triage: {work_plan.get('triage_label', '—')} — {work_plan.get('triage_reason', '')}"
        )
        if work_plan.get("rates_configured"):
            budget_bits = [
                f"Est. Budget: {work_plan.get('currency', 'INR')} {work_plan.get('estimated_cost', 0)}"
            ]
            if work_plan.get("estimated_hours") is not None:
                budget_bits.append(f"Est. Field Time: {work_plan['estimated_hours']} hrs")
            if work_plan.get("recommended_crew_size") is not None:
                budget_bits.append(f"Crew Size: {work_plan['recommended_crew_size']} workers")
            write_wrapped(
                f"Agency SoR ({work_plan.get('agency_name') or 'Saved Rate-Card'}): " + " | ".join(budget_bits)
            )
        for act in (work_plan.get("repair_actions") or []):
            write_wrapped(
                f"  - {act.get('title')} x {act.get('count')} [{act.get('urgency')}]: {act.get('method')} "
                f"(Ref: {act.get('manual_ref')})",
                fontsize=9,
            )
        y += 6

    # Verified vs Raw AI summary table
    write_line("2. Distress Summary (Human-Confirmed Worklist vs Raw AI)", fontsize=12, bold=True)
    for cls_name in RDD_CLASS_MAP:
        ai_c = sum(1 for p in predictions if p.class_name == cls_name)
        conf_c = sum(
            1
            for p in predictions
            if p.review_status == "confirmed" and effective_confirmed_class(p) == cls_name
        )
        man_c = sum(1 for m in manual if m.class_name == cls_name)
        rej_c = sum(1 for p in predictions if p.class_name == cls_name and p.review_status == "rejected")
        if ai_c or conf_c or man_c or rej_c:
            desc = CLASS_DESCRIPTIONS.get(cls_name, cls_name)
            write_line(
                f"  {cls_name} ({desc}): Confirmed={conf_c}, InspectorAdded={man_c}, RawAI={ai_c}, RejectedFP={rej_c}"
            )
    y += 6

    # Embed confirmed/pending evidence first (never showcase rejected FPs when verified evidence exists)
    prioritized_preds = sorted(
        [p for p in predictions if p.review_status != "rejected"],
        key=lambda p: (0 if p.review_status == "confirmed" else 1, -p.confidence),
    )
    ev_files: list[tuple[str, Path]] = []
    seen_paths: set[str] = set()
    for p in prioritized_preds:
        resolved = _resolve_evidence_file(p.evidence_path, storage_root)
        if resolved is not None and str(resolved) not in seen_paths:
            seen_paths.add(str(resolved))
            cls_show = effective_confirmed_class(p)
            lbl = (
                f"Verified/Active Frame {p.timestamp_sec:.2f}s ({cls_show}, {p.review_status})"
                if p.timestamp_sec is not None
                else f"Annotated Evidence ({cls_show}, {p.review_status})"
            )
            ev_files.append((lbl, resolved))
            if len(ev_files) >= 4:
                break
    if not ev_files and inspection.media_type == "image" and storage_root is not None:
        stem = Path(inspection.file_path).stem
        fallback_ev = storage_root / "uploads" / "evidence" / f"{stem}_pred.jpg"
        if fallback_ev.is_file():
            ev_files.append(("Annotated Evidence Image", fallback_ev))
        else:
            fallback_src = _resolve_evidence_file(inspection.file_path, storage_root)
            if fallback_src is not None:
                ev_files.append(("Source Road Photo", fallback_src))

    if inspection.after_evidence_path or inspection.after_image_path:
        after_ev_file = _resolve_evidence_file(
            inspection.after_evidence_path, storage_root
        ) or _resolve_evidence_file(inspection.after_image_path, storage_root)
        if after_ev_file is not None:
            try:
                after_dets = json.loads(inspection.after_detections_json or "[]")
            except json.JSONDecodeError:
                after_dets = []
            active_after = [d for d in after_dets if d.get("status") != "false_positive"]
            ev_files.append(
                (
                    f"After-Repair Verification ({len(active_after)} active detection(s), status={(inspection.repair_status or 'open').upper()})",
                    after_ev_file,
                )
            )

    if ev_files:
        write_line("3. Visual Evidence", fontsize=12, bold=True)
        for caption, img_file in ev_files:
            ensure_space(195)
            write_line(caption, fontsize=9, bold=True)
            rect = fitz.Rect(margin_x, y, margin_x + 300, y + 170)
            page.insert_image(rect, filename=str(img_file), keep_proportion=True)
            y += 180

    write_line("4. Human-Verified Observations & AI Audit Log", fontsize=12, bold=True)
    # Compact log: avoid multi-page bloat on massive rejected raw video frames
    non_rejected = [p for p in predictions if p.review_status != "rejected"]
    rejected_only = [p for p in predictions if p.review_status == "rejected"]
    if not predictions:
        write_line("No AI detections recorded for this inspection.")
    else:
        for idx, p in enumerate(non_rejected[:60], start=1):
            ts_info = f" | t={p.timestamp_sec:.2f}s" if p.timestamp_sec is not None else ""
            trk_info = f" | Track #{p.track_id}" if p.track_id is not None else ""
            cal_info = (
                f" | ValPrec ~{p.calibrated_precision * 100:.0f}%"
                if p.calibrated_precision is not None
                else ""
            )
            reclass_str = f" -> Human: {p.corrected_class_name}" if p.corrected_class_name else ""
            write_wrapped(
                f"#{idx} [Pred #{p.id}] AI: {p.class_name} ({p.confidence:.2f}{cal_info}){ts_info}{trk_info} | "
                f"Status: {p.review_status.upper()}{reclass_str} | Box: ({p.xmin:.0f},{p.ymin:.0f},{p.xmax:.0f},{p.ymax:.0f})"
                + (f" | Note: {p.reviewer_note}" if p.reviewer_note.strip() else "")
            )
        if len(non_rejected) > 60:
            write_line(f"  ... ({len(non_rejected) - 60} additional pending/confirmed predictions omitted; see CSV/JSON export)", fontsize=9)
        if rejected_only:
            write_line(
                f"Rejected AI False Positives (Audit Log Only): {len(rejected_only)} item(s)",
                fontsize=9,
                bold=True,
            )
            for p in rejected_only[:20]:
                write_wrapped(
                    f"  [Pred #{p.id}] AI: {p.class_name} ({p.confidence:.2f}) -> Status: REJECTED"
                    + (f" | Note: {p.reviewer_note}" if p.reviewer_note.strip() else ""),
                    fontsize=9,
                )

    if manual:
        y += 4
        write_line("Inspector-Added Observations (Missed by AI):", fontsize=10, bold=True)
        for m in manual:
            ts_str = f" at {m.timestamp_sec:.2f}s" if m.timestamp_sec is not None else ""
            write_wrapped(
                f"  [Manual #{m.id}] {m.class_name} ({CLASS_DESCRIPTIONS.get(m.class_name, '')}){ts_str} "
                f"Box: ({m.xmin:.1f}, {m.ymin:.1f}, {m.xmax:.1f}, {m.ymax:.1f})"
                + (f" | Note: {m.note}" if m.note else "")
            )

    if heuristic_events:
        y += 4
        write_line("Tracked Video Event Groups (Advisory - Not Certified Unique Counts):", fontsize=10, bold=True)
        for ev in heuristic_events[:30]:
            write_line(
                f"  Group {ev.group_id}: {ev.class_name} ({ev.start_sec:.2f}s -> {ev.end_sec:.2f}s, "
                f"{ev.observation_count} frame obs., max conf {ev.max_confidence:.2f})"
            )

    y += 6
    if vlm_verification:
        write_line("5. Opt-In Multimodal Visual Second Opinion (Advisory)", fontsize=12, bold=True)
        if vlm_verification.get("surface_assessment"):
            write_wrapped(f"Surface context: {vlm_verification['surface_assessment']}")
        for note in vlm_verification.get("per_prediction_reviews", []) or []:
            cues = ", ".join(note.get("visual_cues") or [])
            write_wrapped(
                f"  Pred #{note.get('prediction_id')}: {note.get('agreement')} "
                + (f"(cues: {cues}) - " if cues else "- ")
                + str(note.get("rationale", ""))
            )
        y += 6

    sec_num = 6 if vlm_verification else 5
    write_line(f"{sec_num}. Document-Supported Maintenance Guidance", fontsize=12, bold=True)
    if not guidance_history:
        write_line("No RAG guidance queries recorded for this inspection.")
    else:
        for g in guidance_history:
            write_wrapped(f"Question ({g.created_at}): {g.question}", bold=True)
            write_wrapped(
                f"Abstained: {'Yes' if g.abstained else 'No'} | "
                f"Mode: {g.mode} | Provider: {g.provider_used or 'rag'}"
            )
            write_wrapped(f"Answer: {_strip_markdown_for_pdf(g.answer)}")
            try:
                cites = json.loads(g.citations_json)
            except json.JSONDecodeError:
                cites = []
            if cites:
                write_line("Retrieved Citations:")
                for c in cites:
                    write_wrapped(
                        f"  [{c.get('evidence_tag', '?')}] {c.get('source_title', 'Unknown')} "
                        f"(p. {c.get('page_number', '?')}, {c.get('section_heading', '')}, "
                        f"score={c.get('score', 0.0):.3f})"
                    )
            y += 4

    if audit_timeline:
        y += 4
        write_line("Audit Trail Timeline:", fontsize=10, bold=True)
        for ev in audit_timeline[:20]:
            write_wrapped(
                f"  - [{ev.get('created_at', '')}] {ev.get('action', '')} by {ev.get('actor_name', 'System')} ({ev.get('actor_role', '')})",
                fontsize=9,
            )

    # Stamp consistent Page X of Y footer across every page
    total_pages = len(doc)
    for page_idx, pg in enumerate(doc, start=1):
        footer = f"SmartRoad AI | Inspection #{inspection.id} | Page {page_idx} of {total_pages}"
        pg.insert_text(
            (margin_x, 818),
            footer if use_ttf else _transliterate_ascii_safe(footer),
            fontsize=8,
            fontname="ui_reg" if use_ttf else "helv",
        )

    doc.save(str(output_path))
    doc.close()
    return output_path
