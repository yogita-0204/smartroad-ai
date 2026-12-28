"""Opt-in multimodal Gemini Vision visual second-opinion verification for road inspections."""

from __future__ import annotations

import json
import os
import re
import time
from dataclasses import asdict, dataclass, field
from pathlib import Path
from typing import Callable

import cv2
from dotenv import load_dotenv

from computer_vision.config import CLASS_DESCRIPTIONS, RDD_CLASS_MAP
from inspection.models import InspectionRecord, PredictionRecord
from rag.config import DEFAULT_GEMINI_MODEL
from rag.generator import RagRateLimitError, RagUpstreamError, _get_genai_client, _reset_genai_client

load_dotenv()

VLM_ADVISORY_NOTICE = (
    "Advisory AI second opinion only — visual cues help prioritize human review "
    "and are not certified engineering severity or repair approvals."
)


@dataclass(frozen=True)
class VlmPredictionNote:
    """Visual second-opinion commentary on one YOLO prediction."""

    prediction_id: int
    agreement: str  # agree | uncertain | possible_false_positive | possible_reclassify
    suggested_class: str | None
    visual_cues: list[str]
    rationale: str


@dataclass(frozen=True)
class VlmVerificationResult:
    """Structured multimodal second-opinion output for one inspection image."""

    inspection_id: int
    provider_used: str
    surface_assessment: str
    per_prediction_reviews: list[VlmPredictionNote] = field(default_factory=list)
    potential_missed_distresses: list[str] = field(default_factory=list)
    suggested_rag_questions: list[str] = field(default_factory=list)
    advisory_notice: str = VLM_ADVISORY_NOTICE

    def to_dict(self) -> dict:
        return asdict(self)


def _render_numbered_overlay_jpeg(
    image_path: Path,
    predictions: list[PredictionRecord],
) -> bytes:
    """Encode an in-memory annotated JPEG labeling each prediction with #[id] for VLM review."""
    img = cv2.imread(str(image_path))
    if img is None:
        raise ValueError(f"OpenCV could not decode inspection image: {image_path}")

    # Cap max side at 1280px to control payload tokens while keeping crack edges visible
    h, w = img.shape[:2]
    scale = min(1.0, 1280.0 / max(1, w, h))
    if scale < 1.0:
        img = cv2.resize(
            img,
            (max(1, int(round(w * scale))), max(1, int(round(h * scale)))),
            interpolation=cv2.INTER_AREA,
        )

    colors = {
        0: (0, 200, 255),
        1: (255, 180, 0),
        2: (0, 220, 0),
        3: (0, 60, 255),
    }
    canvas = img.copy()
    ch = canvas.shape[0]
    for p in predictions:
        x1 = int(round(p.xmin * scale))
        y1 = int(round(p.ymin * scale))
        x2 = int(round(p.xmax * scale))
        y2 = int(round(p.ymax * scale))
        col = colors.get(p.class_id, (255, 255, 255))
        cv2.rectangle(canvas, (x1, y1), (x2, y2), col, 2)
        tag = f"#{p.id} {p.class_name} ({p.confidence:.2f})"
        yt = max(18, y1 - 6) if y1 > 22 else min(ch - 8, y2 + 18)
        cv2.putText(
            canvas,
            tag,
            (max(4, x1), yt),
            cv2.FONT_HERSHEY_SIMPLEX,
            0.55,
            col,
            2,
            cv2.LINE_AA,
        )

    ok, buf = cv2.imencode(".jpg", canvas, [int(cv2.IMWRITE_JPEG_QUALITY), 90])
    if not ok:
        raise RuntimeError("Failed to encode inspection JPEG for VLM verification.")
    return buf.tobytes()


def _build_vlm_prompt(
    inspection: InspectionRecord,
    predictions: list[PredictionRecord],
) -> str:
    taxonomy = ", ".join(f"{k}={v}" for k, v in CLASS_DESCRIPTIONS.items())
    pred_lines = (
        "\n".join(
            f"- Prediction #{p.id}: {p.class_name} ({CLASS_DESCRIPTIONS.get(p.class_name, p.class_name)}), "
            f"conf={p.confidence:.2f}, box=[{p.xmin:.0f},{p.ymin:.0f},{p.xmax:.0f},{p.ymax:.0f}], "
            f"human_status={p.review_status}"
            for p in predictions
        )
        if predictions
        else "- No bounding boxes were predicted by YOLO11n above the threshold."
    )
    return (
        "You are assisting a civil road inspector review YOLO11n AI detections.\n"
        f"Canonical RDD2022 classes: {taxonomy}.\n"
        f"Inspection #{inspection.id} note: {inspection.inspector_note or 'None'}\n"
        f"YOLO11n detections shown in image:\n{pred_lines}\n\n"
        "Respond strictly as JSON with keys:\n"
        '  "surface_assessment": short objective sentence about pavement texture, lighting/glare, or moisture visible,\n'
        '  "per_prediction_reviews": array of objects with exact keys '
        '{"prediction_id": int, "agreement": "agree"|"uncertain"|"possible_false_positive"|"possible_reclassify", '
        '"suggested_class": null or one of "D00","D10","D20","D40", '
        '"visual_cues": array of 1-3 short cues like "interconnected crack network","edge spalling","shadow lookalike","sealed previous joint", '
        '"rationale": concise sentence},\n'
        '  "potential_missed_distresses": array of concise visual location strings if obvious cracks/potholes look unboxed (or empty array),\n'
        '  "suggested_rag_questions": array of 2-3 maintenance manual questions relevant to visible defects.\n'
        "Rules: Be honest about visual uncertainty. Do NOT claim certified severity grades, repair costs, or exact physical dimensions."
    )


def _call_gemini_vision(image_bytes: bytes, prompt: str, model_name: str | None = None) -> str:
    load_dotenv()
    api_key = os.environ.get("GEMINI_API_KEY", "").strip()
    if not api_key or api_key == "your_gemini_api_key_here":
        raise RuntimeError(
            "GEMINI_API_KEY is not set. Add GEMINI_API_KEY=... to .env to enable visual second opinion."
        )
    resolved_model = (
        model_name
        or os.environ.get("SMARTROAD_GEMINI_MODEL", DEFAULT_GEMINI_MODEL).strip()
        or DEFAULT_GEMINI_MODEL
    )
    from google.genai import types

    client = _get_genai_client(api_key, timeout_ms=45_000)
    for attempt in range(3):
        try:
            response = client.models.generate_content(
                model=resolved_model,
                contents=[
                    types.Part.from_bytes(data=image_bytes, mime_type="image/jpeg"),
                    prompt,
                ],
                config=types.GenerateContentConfig(
                    temperature=0.1,
                    max_output_tokens=1200,
                    response_mime_type="application/json",
                ),
            )
            text = (getattr(response, "text", None) or "").strip()
            if not text:
                raise RagUpstreamError("Gemini Vision returned an empty response.")
            return text
        except RagUpstreamError:
            raise
        except Exception as exc:
            msg = f"{type(exc).__name__} {exc}".lower()
            is_rate = "429" in msg or "resource_exhausted" in msg or "quota" in msg
            is_net_drop = any(
                k in msg
                for k in ("readerror", "connecterror", "remoteprotocol", "connection", "broken pipe", "reset")
            )
            is_transient = is_rate or is_net_drop or "503" in msg or "unavailable" in msg or "timeout" in msg
            if is_net_drop:
                _reset_genai_client()
                client = _get_genai_client(api_key, timeout_ms=45_000)
            if is_transient and attempt < 2:
                time.sleep(1.5 * (2**attempt))
                continue
            if is_rate:
                raise RagRateLimitError(
                    "Gemini Vision rate limit or quota exceeded. Retry shortly."
                ) from exc
            raise RagUpstreamError(f"Gemini Vision call failed: {type(exc).__name__}") from exc
    raise RagUpstreamError("Gemini Vision call failed.")


def _extract_json_object(raw: str) -> dict:
    clean = re.sub(r"^\s*```(?:json)?\s*|\s*```\s*$", "", raw.strip(), flags=re.IGNORECASE)
    try:
        return json.loads(clean)
    except json.JSONDecodeError:
        start = clean.find("{")
        end = clean.rfind("}")
        if start != -1 and end > start:
            return json.loads(clean[start : end + 1])
        raise


def verify_inspection_with_vlm(
    inspection: InspectionRecord,
    image_path: Path,
    predictions: list[PredictionRecord],
    vlm_fn: Callable[[bytes, str], str] | None = None,
) -> VlmVerificationResult:
    """Run opt-in multimodal second-opinion check on an inspected road image."""
    jpeg_bytes = _render_numbered_overlay_jpeg(image_path, predictions)
    prompt = _build_vlm_prompt(inspection, predictions)

    active_model = os.environ.get("SMARTROAD_GEMINI_MODEL", DEFAULT_GEMINI_MODEL).strip() or DEFAULT_GEMINI_MODEL
    provider_label = "custom-mock-vlm" if vlm_fn is not None else f"gemini-vision:{active_model}"
    raw = (vlm_fn(jpeg_bytes, prompt) if vlm_fn is not None else _call_gemini_vision(jpeg_bytes, prompt)).strip()

    try:
        parsed = _extract_json_object(raw)
    except json.JSONDecodeError as exc:
        raise RagUpstreamError(f"Vision model returned invalid JSON second opinion: {exc}") from exc

    valid_pred_ids = {p.id for p in predictions}
    valid_agreements = {"agree", "uncertain", "possible_false_positive", "possible_reclassify"}
    notes: list[VlmPredictionNote] = []
    for item in parsed.get("per_prediction_reviews", []) or []:
        try:
            pid = int(item.get("prediction_id"))
        except (TypeError, ValueError):
            continue
        if pid not in valid_pred_ids:
            continue
        agr = str(item.get("agreement", "uncertain")).strip().lower()
        if agr not in valid_agreements:
            agr = "uncertain"
        sug = item.get("suggested_class")
        clean_sug = str(sug).strip().upper() if sug and str(sug).strip().upper() in RDD_CLASS_MAP else None
        cues = [str(c).strip() for c in (item.get("visual_cues") or []) if str(c).strip()][:5]
        rationale = str(item.get("rationale", "")).strip()
        notes.append(
            VlmPredictionNote(
                prediction_id=pid,
                agreement=agr,
                suggested_class=clean_sug,
                visual_cues=cues,
                rationale=rationale,
            )
        )

    missed = [
        str(x).strip() for x in (parsed.get("potential_missed_distresses") or []) if str(x).strip()
    ][:6]
    suggested_qs = [
        str(q).strip() for q in (parsed.get("suggested_rag_questions") or []) if str(q).strip()
    ][:4]

    return VlmVerificationResult(
        inspection_id=inspection.id,
        provider_used=provider_label,
        surface_assessment=str(parsed.get("surface_assessment", "")).strip(),
        per_prediction_reviews=notes,
        potential_missed_distresses=missed,
        suggested_rag_questions=suggested_qs,
    )
