"""Generate visual, audit-grade PDF and CSV reports from persisted SQLite records."""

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


def _strip_markdown_for_pdf(text: str) -> str:
    """Convert raw Markdown markers (**bold**, bullets) into clean printable report text."""
    cleaned = re.sub(r"\*\*([^*]+)\*\*", r"\1", text)
    cleaned = re.sub(r"(?m)^\s*[\*\-]\s+", "- ", cleaned)
    return cleaned


def _resolve_evidence_file(raw_path: str | None, storage_root: Path | None) -> Path | None:
    if not raw_path:
        return None
    cand = Path(raw_path)
    if cand.is_file():
        return cand
    if storage_root is not None:
        name = cand.name
        for sub in (
            storage_root / "uploads" / "evidence" / name,
            storage_root / "uploads" / raw_path,
        ):
            if sub.is_file():
                return sub
    return None


def export_inspection_csv(
    inspection: InspectionRecord,
    predictions: list[PredictionRecord],
    output_path: Path,
    manual_observations: list[ManualObservationRecord] | None = None,
) -> Path:
    """Export one persisted inspection and its AI-vs-human review rows to CSV."""
    output_path.parent.mkdir(parents=True, exist_ok=True)
    manual = manual_observations or []

    with output_path.open("w", newline="", encoding="utf-8") as f:
        writer = csv.writer(f)
        writer.writerow(
            [
                "row_source",
                "inspection_id",
                "media_type",
                "file_path",
                "inspection_created_at",
                "inspector_note",
                "prediction_id",
                "ai_class_id",
                "ai_class_name",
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
        if not predictions and not manual:
            writer.writerow(
                [
                    "inspection",
                    inspection.id,
                    inspection.media_type,
                    inspection.file_path,
                    inspection.created_at,
                    inspection.inspector_note,
                    "", "", "", "", "", "", "", "", "", "", "", "", "", "", "", "",
                ]
            )
        else:
            for p in predictions:
                bbox_str = f"[{p.xmin:.1f}, {p.ymin:.1f}, {p.xmax:.1f}, {p.ymax:.1f}]"
                writer.writerow(
                    [
                        "ai_prediction",
                        inspection.id,
                        inspection.media_type,
                        inspection.file_path,
                        inspection.created_at,
                        inspection.inspector_note,
                        p.id,
                        p.class_id,
                        p.class_name,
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
                        p.reviewer_note,
                        p.reviewed_at or "",
                    ]
                )
            for m in manual:
                bbox_str = f"[{m.xmin:.1f}, {m.ymin:.1f}, {m.xmax:.1f}, {m.ymax:.1f}]"
                writer.writerow(
                    [
                        "manual_observation",
                        inspection.id,
                        inspection.media_type,
                        inspection.file_path,
                        inspection.created_at,
                        inspection.inspector_note,
                        f"M-{m.id}",
                        "",
                        "",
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
                        m.note,
                        m.created_at,
                    ]
                )
    return output_path


def _wrap_lines(text: str, max_chars: int = 88) -> list[str]:
    lines: list[str] = []
    for raw_line in text.splitlines() or [""]:
        words = raw_line.split()
        if not words:
            lines.append("")
            continue
        cur = words[0]
        for w in words[1:]:
            if len(cur) + 1 + len(w) <= max_chars:
                cur += " " + w
            else:
                lines.append(cur)
                cur = w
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
) -> Path:
    """Export structured visual PDF report separating AI outputs, HITL review, VLM & RAG."""
    output_path.parent.mkdir(parents=True, exist_ok=True)
    manual = manual_observations or []
    doc = fitz.open()
    page = doc.new_page(width=595, height=842)  # A4
    margin_x = 45
    y = 50
    line_height = 14

    def ensure_space(needed_h: float = 20.0) -> None:
        nonlocal page, y
        if y + needed_h > 790:
            page = doc.new_page(width=595, height=842)
            y = 50

    def write_line(text: str, fontsize: int = 10, bold: bool = False) -> None:
        nonlocal y
        ensure_space(line_height + 4)
        fontname = "helv" if not bold else "hebo"
        # Replace non-latin1 glyphs cleanly for core Type1 Helvetica fonts
        safe_txt = text.encode("latin-1", "replace").decode("latin-1")
        page.insert_text((margin_x, y), safe_txt, fontsize=fontsize, fontname=fontname)
        y += line_height + (2 if fontsize >= 12 else 0)

    def write_wrapped(text: str, fontsize: int = 10, bold: bool = False) -> None:
        for ln in _wrap_lines(text, max_chars=88 if fontsize <= 10 else 72):
            write_line(ln, fontsize=fontsize, bold=bold)

    write_line("SmartRoad AI - Inspection Decision-Support Report", fontsize=15, bold=True)
    write_line(f"Report generated (UTC): {utc_now_iso()}", fontsize=9)
    write_wrapped(
        "Scope disclaimer: SmartRoad AI is a human-verifiable decision-support prototype. "
        "AI predictions and confidence scores are NOT certified engineering severity or repair approvals.",
        fontsize=9,
    )
    y += 6

    write_line("1. Inspection Summary & Runtime Provenance", fontsize=12, bold=True)
    write_line(f"Inspection ID: {inspection.id} | Media type: {inspection.media_type}")
    write_wrapped(f"Controlled media reference: {inspection.file_path}")
    write_line(f"Created (UTC): {inspection.created_at}")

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

    # Verified vs Raw AI summary table
    write_line("2. Distress Summary (Human-Confirmed vs Raw AI)", fontsize=12, bold=True)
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

    # Embed annotated visual evidence thumbnail(s) if available on disk
    ev_files: list[tuple[str, Path]] = []
    seen_paths: set[str] = set()
    for p in predictions:
        resolved = _resolve_evidence_file(p.evidence_path, storage_root)
        if resolved is not None and str(resolved) not in seen_paths:
            seen_paths.add(str(resolved))
            lbl = (
                f"Sampled frame {p.timestamp_sec:.2f}s"
                if p.timestamp_sec is not None
                else f"Annotated evidence ({p.class_name})"
            )
            ev_files.append((lbl, resolved))
            if len(ev_files) >= 2:
                break
    if not ev_files and inspection.media_type == "image" and storage_root is not None:
        stem = Path(inspection.file_path).stem
        fallback_ev = storage_root / "uploads" / "evidence" / f"{stem}_pred.jpg"
        if fallback_ev.is_file():
            ev_files.append(("Annotated Evidence Image", fallback_ev))

    if ev_files:
        write_line("3. Visual Evidence", fontsize=12, bold=True)
        for caption, img_file in ev_files:
            ensure_space(195)
            write_line(caption, fontsize=9, bold=True)
            rect = fitz.Rect(margin_x, y, margin_x + 300, y + 170)
            page.insert_image(rect, filename=str(img_file), keep_proportion=True)
            y += 180

    write_line("4. AI Predictions & Human Review Log", fontsize=12, bold=True)
    if not predictions:
        write_line("No AI detections recorded for this inspection.")
    else:
        for idx, p in enumerate(predictions, start=1):
            ts_info = f" | Timestamp: {p.timestamp_sec:.3f}s" if p.timestamp_sec is not None else ""
            trk_info = f" | Track #{p.track_id}" if p.track_id is not None else ""
            cal_info = (
                f" | ValPrec ~{p.calibrated_precision * 100:.0f}%"
                if p.calibrated_precision is not None
                else ""
            )
            write_wrapped(
                f"#{idx} [Pred ID {p.id}] AI Class: {p.class_name} | "
                f"Conf: {p.confidence:.2f}{cal_info}{ts_info}{trk_info} | "
                f"Box: ({p.xmin:.1f}, {p.ymin:.1f}, {p.xmax:.1f}, {p.ymax:.1f})"
            )
            reclass_str = (
                f" | Reclassified -> {p.corrected_class_name}"
                if p.corrected_class_name
                else ""
            )
            write_wrapped(
                f"   Model: {p.model_name} ({p.model_version}) -> "
                f"Human Review Status: {p.review_status.upper()}{reclass_str}"
                + (f" | Reviewer note: {p.reviewer_note}" if p.reviewer_note.strip() else "")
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
        for ev in heuristic_events:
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

    doc.save(str(output_path))
    doc.close()
    return output_path
