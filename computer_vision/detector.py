"""CPU-friendly YOLO11n detector wrapper (ONNX FP32 + PyTorch) with calibration & tiling."""

from __future__ import annotations

import ast
import hashlib
import json
import os
import threading
from dataclasses import dataclass
from pathlib import Path
from typing import Callable

import cv2
import numpy as np
from PIL import Image

from computer_vision.config import CLASS_DESCRIPTIONS, ID_TO_CLASS, RDD_CLASS_MAP, REPO_ROOT
from computer_vision.quality import MAX_IMAGE_PIXELS_CAP, inspect_and_normalize_image

ALLOWED_IMAGE_EXTENSIONS: tuple[str, ...] = (".jpg", ".jpeg", ".png", ".bmp", ".webp")
MAX_IMAGE_BYTES: int = 25 * 1024 * 1024  # 25 MB safety limit for 8GB RAM laptop
MIN_CALIBRATION_BIN_SAMPLES: int = 5
DEFAULT_CALIBRATION_PATH: Path = REPO_ROOT / "models" / "calibration.json"
DEFAULT_METRICS_PATH: Path = REPO_ROOT / "models" / "metrics_summary.json"


@dataclass(frozen=True)
class Detection:
    """Immutable AI prediction produced by a detector model."""

    class_id: int
    class_name: str
    confidence: float
    bbox_xyxy: tuple[float, float, float, float]
    model_name: str
    model_version: str
    timestamp_sec: float | None = None
    frame_index: int | None = None
    track_id: int | None = None
    calibrated_precision: float | None = None
    reliability_tier: str | None = None

    @property
    def description(self) -> str:
        return CLASS_DESCRIPTIONS.get(self.class_name, self.class_name)


def validate_image_file(
    image_path: Path,
    max_bytes: int = MAX_IMAGE_BYTES,
    max_pixels: int = MAX_IMAGE_PIXELS_CAP,
) -> None:
    """Validate image path, extension, file size, and pixel dimensions before full decode."""
    if not image_path.exists() or not image_path.is_file():
        raise FileNotFoundError(f"Image file not found: {image_path}")
    if image_path.suffix.lower() not in ALLOWED_IMAGE_EXTENSIONS:
        raise ValueError(
            f"Unsupported image format '{image_path.suffix}'. Allowed: {ALLOWED_IMAGE_EXTENSIONS}"
        )
    size = image_path.stat().st_size
    if size <= 0:
        raise ValueError(f"Image file is empty: {image_path}")
    if size > max_bytes:
        raise ValueError(f"Image exceeds {max_bytes // (1024 * 1024)} MB limit: {size} bytes")
    prev_max = Image.MAX_IMAGE_PIXELS
    Image.MAX_IMAGE_PIXELS = max_pixels
    try:
        with Image.open(image_path) as im:
            w, h = im.size
            if w <= 0 or h <= 0 or (w * h) > max_pixels:
                raise ValueError(
                    f"Image pixel dimensions {w}x{h} ({w * h:,} px) exceed {max_pixels:,} px limit."
                )
    except Image.DecompressionBombError as exc:
        raise ValueError(f"Image exceeds safe pixel decompression limit ({max_pixels:,} px).") from exc
    except OSError as exc:
        raise ValueError(f"Invalid or corrupted image file: {image_path}") from exc
    finally:
        Image.MAX_IMAGE_PIXELS = prev_max


def compute_iou_xyxy(
    box_a: tuple[float, float, float, float],
    box_b: tuple[float, float, float, float],
) -> float:
    """Compute Intersection over Union (IoU) between two xyxy bounding boxes."""
    ix1 = max(box_a[0], box_b[0])
    iy1 = max(box_a[1], box_b[1])
    ix2 = min(box_a[2], box_b[2])
    iy2 = min(box_a[3], box_b[3])
    inter = max(0.0, ix2 - ix1) * max(0.0, iy2 - iy1)
    if inter <= 0.0:
        return 0.0
    area_a = max(0.0, box_a[2] - box_a[0]) * max(0.0, box_a[3] - box_a[1])
    area_b = max(0.0, box_b[2] - box_b[0]) * max(0.0, box_b[3] - box_b[1])
    union = area_a + area_b - inter
    return inter / union if union > 0.0 else 0.0


def _file_short_sha256(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        while chunk := f.read(1024 * 1024):
            h.update(chunk)
    return h.hexdigest()[:12]


def _resolve_trained_imgsz(weights_path: Path | None) -> int:
    """Resolve trained resolution from sibling metrics_summary.json when available."""
    candidates: list[Path] = []
    if weights_path is not None:
        candidates.append(weights_path.parent / "metrics_summary.json")
    candidates.append(DEFAULT_METRICS_PATH)
    for path in candidates:
        if path.exists():
            try:
                data = json.loads(path.read_text(encoding="utf-8"))
                raw = int(data.get("imgsz", 640))
                if 320 <= raw <= 1280:
                    return raw
            except (OSError, ValueError, json.JSONDecodeError):
                pass
    return 640


def load_calibration_profile(calibration_path: Path | None = None) -> dict:
    """Load validation empirical confidence calibration bins if present."""
    path = calibration_path or DEFAULT_CALIBRATION_PATH
    if not path.exists():
        return {}
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
        return data if isinstance(data, dict) else {}
    except (OSError, json.JSONDecodeError):
        return {}


def lookup_calibrated_precision(
    class_name: str,
    confidence: float,
    calibration_data: dict,
) -> tuple[float | None, str | None]:
    """Return (empirical_precision, reliability_tier) guarded by minimum bin sample size."""
    classes = calibration_data.get("classes", {})
    cls_info = classes.get(class_name)
    if not isinstance(cls_info, dict):
        return None, None
    bins = cls_info.get("confidence_bins", [])
    # Require >= MIN_CALIBRATION_BIN_SAMPLES so single-sample tail bins (e.g., n=1) never fake 100% precision.
    well_populated = [
        b
        for b in bins
        if b.get("empirical_precision") is not None
        and int(b.get("count", 0)) >= MIN_CALIBRATION_BIN_SAMPLES
    ]
    matched_prec: float | None = None
    matched_low_sample = False
    for b in bins:
        rng = b.get("range", [])
        if len(rng) == 2 and float(rng[0]) <= confidence <= float(rng[1]) + 1e-6:
            ep = b.get("empirical_precision")
            cnt = int(b.get("count", 0))
            if ep is not None and cnt >= MIN_CALIBRATION_BIN_SAMPLES:
                matched_prec = round(float(ep), 3)
            elif well_populated:
                matched_low_sample = True
            break

    if matched_prec is None and well_populated:
        if confidence >= float(well_populated[-1]["range"][0]):
            matched_prec = round(float(well_populated[-1]["empirical_precision"]), 3)
        elif confidence < float(well_populated[0]["range"][0]):
            matched_prec = round(float(well_populated[0]["empirical_precision"]), 3)
        elif matched_low_sample:
            lower = [b for b in well_populated if float(b["range"][0]) <= confidence]
            ref = lower[-1] if lower else well_populated[0]
            matched_prec = round(float(ref["empirical_precision"]), 3)

    if matched_prec is None:
        return None, None
    if matched_prec >= 0.60:
        tier = "high"
    elif matched_prec >= 0.35:
        tier = "moderate"
    else:
        tier = "low"
    return matched_prec, tier


def compute_box_containment(
    box_a: tuple[float, float, float, float],
    box_b: tuple[float, float, float, float],
) -> float:
    """Return intersection / min(area_a, area_b) to spot tile-fragment boxes inside larger detections."""
    ix1 = max(box_a[0], box_b[0])
    iy1 = max(box_a[1], box_b[1])
    ix2 = min(box_a[2], box_b[2])
    iy2 = min(box_a[3], box_b[3])
    inter = max(0.0, ix2 - ix1) * max(0.0, iy2 - iy1)
    if inter <= 0.0:
        return 0.0
    area_a = max(0.0, box_a[2] - box_a[0]) * max(0.0, box_a[3] - box_a[1])
    area_b = max(0.0, box_b[2] - box_b[0]) * max(0.0, box_b[3] - box_b[1])
    min_area = min(area_a, area_b)
    return inter / min_area if min_area > 0.0 else 0.0


def _nms_predictions(
    preds: list[tuple[int, float, tuple[float, float, float, float]]],
    iou_threshold: float = 0.45,
    class_agnostic: bool = False,
    containment_threshold: float | None = None,
) -> list[tuple[int, float, tuple[float, float, float, float]]]:
    ordered = sorted(preds, key=lambda x: x[1], reverse=True)
    kept: list[tuple[int, float, tuple[float, float, float, float]]] = []
    for cid, score, box in ordered:
        duplicate = False
        for k_cid, _k_score, k_box in kept:
            if not class_agnostic and k_cid != cid:
                continue
            if compute_iou_xyxy(box, k_box) >= iou_threshold:
                duplicate = True
                break
            if (
                containment_threshold is not None
                and k_cid == cid
                and compute_box_containment(box, k_box) >= containment_threshold
            ):
                duplicate = True
                break
        if duplicate:
            continue
        kept.append((cid, score, box))
    return kept


def find_overlapping_predictions(
    detections: list[Detection],
    iou_threshold: float = 0.55,
) -> dict[int, list[int]]:
    """Return index-to-overlapping-index map when distinct classes cover the same region."""
    conflicts: dict[int, list[int]] = {}
    for i in range(len(detections)):
        for j in range(i + 1, len(detections)):
            if detections[i].class_id == detections[j].class_id:
                continue
            if compute_iou_xyxy(detections[i].bbox_xyxy, detections[j].bbox_xyxy) >= iou_threshold:
                conflicts.setdefault(i, []).append(j)
                conflicts.setdefault(j, []).append(i)
    return conflicts


def _run_onnx_letterbox_nms(
    session,
    input_name: str,
    image_bgr: np.ndarray,
    imgsz: int,
    conf_threshold: float,
    iou_threshold: float,
) -> list[tuple[int, float, tuple[float, float, float, float]]]:
    """Pure ONNX Runtime + NumPy/OpenCV YOLO11n inference (avoids PyTorch/Ultralytics cold-start overhead)."""
    h0, w0 = image_bgr.shape[:2]
    r = min(float(imgsz) / max(1, h0), float(imgsz) / max(1, w0))
    new_w, new_h = int(round(w0 * r)), int(round(h0 * r))
    dw, dh = (imgsz - new_w) / 2.0, (imgsz - new_h) / 2.0

    resized = (
        cv2.resize(image_bgr, (new_w, new_h), interpolation=cv2.INTER_LINEAR)
        if (w0, h0) != (new_w, new_h)
        else image_bgr
    )
    top, bottom = int(round(dh - 0.1)), int(round(dh + 0.1))
    left, right = int(round(dw - 0.1)), int(round(dw + 0.1))
    padded = cv2.copyMakeBorder(
        resized, top, bottom, left, right, cv2.BORDER_CONSTANT, value=(114, 114, 114)
    )
    if padded.shape[0] != imgsz or padded.shape[1] != imgsz:
        padded = cv2.resize(padded, (imgsz, imgsz), interpolation=cv2.INTER_LINEAR)

    rgb = padded[:, :, ::-1].transpose(2, 0, 1)
    blob = np.ascontiguousarray(rgb, dtype=np.float32) * (1.0 / 255.0)
    raw_out = session.run(None, {input_name: blob[None]})[0]
    preds = np.squeeze(raw_out, axis=0)
    if preds.ndim == 2 and preds.shape[0] < preds.shape[1]:
        preds = preds.T  # [N, 4 + num_classes]

    if preds.size == 0 or preds.shape[1] <= 4:
        return []

    class_scores = preds[:, 4:]
    class_ids = np.argmax(class_scores, axis=1)
    confs = class_scores[np.arange(preds.shape[0]), class_ids]
    keep = confs >= conf_threshold
    if not np.any(keep):
        return []

    preds = preds[keep]
    class_ids = class_ids[keep]
    confs = confs[keep]

    cx, cy, bw, bh = preds[:, 0], preds[:, 1], preds[:, 2], preds[:, 3]
    x1 = np.clip((cx - bw * 0.5 - left) / r, 0.0, float(w0))
    y1 = np.clip((cy - bh * 0.5 - top) / r, 0.0, float(h0))
    x2 = np.clip((cx + bw * 0.5 - left) / r, 0.0, float(w0))
    y2 = np.clip((cy + bh * 0.5 - top) / r, 0.0, float(h0))

    # Class-offset NMS (matches Ultralytics per-class NMS behavior)
    offsets = class_ids.astype(np.float32) * 7680.0
    nms_boxes = np.stack(
        [x1 + offsets, y1 + offsets, np.maximum(0.0, x2 - x1), np.maximum(0.0, y2 - y1)],
        axis=1,
    ).tolist()
    indices = cv2.dnn.NMSBoxes(
        nms_boxes, confs.astype(float).tolist(), float(conf_threshold), float(iou_threshold)
    )
    if len(indices) == 0:
        return []

    out: list[tuple[int, float, tuple[float, float, float, float]]] = []
    for raw_idx in np.array(indices).flatten().tolist():
        i = int(raw_idx)
        out.append(
            (
                int(class_ids[i]),
                float(confs[i]),
                (float(x1[i]), float(y1[i]), float(x2[i]), float(y2[i])),
            )
        )
    return out


class RoadDamageDetector:
    """CPU-friendly detector wrapper for RDD2022 YOLO11n (.onnx FP32 or .pt PyTorch)."""

    def __init__(
        self,
        weights_path: Path | None = None,
        conf_threshold: float = 0.25,
        iou_threshold: float = 0.50,
        imgsz: int | None = None,
        require_rdd_classes: bool = True,
        predict_fn: Callable[[np.ndarray], list[tuple[int, float, tuple[float, float, float, float]]]] | None = None,
        model_name: str = "yolo11n-rdd2022",
        model_version: str = "untrained",
        runtime_backend: str = "auto",
        calibration_path: Path | None = None,
    ) -> None:
        self.weights_path = Path(weights_path) if weights_path is not None else None
        self.conf_threshold = conf_threshold
        self.iou_threshold = iou_threshold
        self.imgsz = int(imgsz) if imgsz is not None else _resolve_trained_imgsz(self.weights_path)
        self.require_rdd_classes = require_rdd_classes
        self._predict_fn = predict_fn
        self.model_name = model_name
        self.model_version = model_version
        self.runtime_backend = runtime_backend
        self.active_backend = "custom-fn" if predict_fn is not None else "pytorch-cpu"
        self.calibration_data = load_calibration_profile(calibration_path)
        self._yolo = None
        self._ort_session = None
        self._ort_input_name: str | None = None
        self._predict_lock = threading.Lock()

        if self._predict_fn is None:
            self._load_yolo_weights()

    def _load_yolo_weights(self) -> None:
        if self.weights_path is None:
            raise ValueError("weights_path is required when predict_fn is not provided.")
        if not self.weights_path.exists():
            raise FileNotFoundError(
                f"Trained model weights not found: {self.weights_path}. "
                "Train YOLO11n on Kaggle using notebooks/train_yolo11n_kaggle.ipynb and place best.pt there."
            )
        # Bound intra-op CPU threads dynamically so small cloud containers & 8GB laptops never thrash.
        cpu_threads = str(min(4, max(1, os.cpu_count() or 2)))
        os.environ.setdefault("ORT_INTRA_OP_NUM_THREADS", cpu_threads)
        os.environ.setdefault("OMP_NUM_THREADS", cpu_threads)
        try:
            cv2.setNumThreads(int(cpu_threads))
        except Exception:
            pass

        expected_names = {idx: name for name, idx in RDD_CLASS_MAP.items()}
        self.model_name = self.weights_path.stem
        self.model_version = f"sha256:{_file_short_sha256(self.weights_path)}"

        onnx_candidate = self.weights_path.with_suffix(".onnx")
        use_onnx = (
            self.runtime_backend in ("auto", "onnx")
            and self.weights_path.suffix.lower() == ".pt"
            and onnx_candidate.exists()
        )
        if self.runtime_backend == "pytorch":
            use_onnx = False

        # Pure ONNX Runtime path FIRST: skips importing ultralytics/torch (~40s faster cold-start & ~450MB less RSS).
        if use_onnx:
            try:
                import onnxruntime as ort

                sess_opts = ort.SessionOptions()
                sess_opts.intra_op_num_threads = int(cpu_threads)
                sess_opts.inter_op_num_threads = 1
                session = ort.InferenceSession(
                    str(onnx_candidate),
                    sess_options=sess_opts,
                    providers=["CPUExecutionProvider"],
                )
                meta = session.get_modelmeta().custom_metadata_map or {}
                raw_names = ast.literal_eval(meta.get("names", "{}")) if meta.get("names") else {}
                onnx_names = {int(k): str(v) for k, v in raw_names.items()}
                has_canonical_base = all(onnx_names.get(k) == v for k, v in expected_names.items())
                if self.require_rdd_classes and not has_canonical_base:
                    raise ValueError(
                        f"ONNX model classes {onnx_names} do not contain canonical RDD2022 {expected_names}."
                    )
                in_shape = session.get_inputs()[0].shape
                if (
                    isinstance(in_shape, (list, tuple))
                    and len(in_shape) == 4
                    and isinstance(in_shape[2], int)
                    and 320 <= in_shape[2] <= 1280
                ):
                    self.imgsz = int(in_shape[2])
                self._ort_session = session
                self._ort_input_name = session.get_inputs()[0].name
                self.active_backend = "onnx-fp32"
                return
            except ValueError:
                raise
            except Exception:
                self._ort_session = None
                self._ort_input_name = None

        from ultralytics import YOLO

        pt_model = YOLO(str(self.weights_path))
        model_names = {int(k): str(v) for k, v in pt_model.names.items()}
        has_canonical_base = all(model_names.get(k) == v for k, v in expected_names.items())
        if self.require_rdd_classes and not has_canonical_base:
            raise ValueError(
                f"Loaded checkpoint classes {model_names} do not contain canonical RDD2022 "
                f"classes {expected_names}. Do not treat COCO zero-shot labels as road damage."
            )

        self._yolo = pt_model
        self.active_backend = "pytorch-cpu"

    def _infer_single(
        self,
        image_bgr: np.ndarray,
        conf_threshold: float,
    ) -> list[tuple[int, float, tuple[float, float, float, float]]]:
        if self._predict_fn is not None:
            return self._predict_fn(image_bgr)
        if self._ort_session is not None and self._ort_input_name is not None:
            with self._predict_lock:
                return _run_onnx_letterbox_nms(
                    self._ort_session,
                    self._ort_input_name,
                    image_bgr,
                    self.imgsz,
                    conf_threshold,
                    self.iou_threshold,
                )
        assert self._yolo is not None
        with self._predict_lock:
            result = self._yolo.predict(
                source=image_bgr,
                conf=conf_threshold,
                iou=self.iou_threshold,
                imgsz=self.imgsz,
                device="cpu",
                verbose=False,
            )[0]
        raw_preds: list[tuple[int, float, tuple[float, float, float, float]]] = []
        if result.boxes is not None:
            for box in result.boxes:
                cid = int(box.cls.item())
                score = float(box.conf.item())
                xyxy = tuple(float(v) for v in box.xyxy[0].tolist())
                raw_preds.append((cid, score, xyxy))  # type: ignore[arg-type]
        return raw_preds

    def predict_array(
        self,
        image_bgr: np.ndarray,
        timestamp_sec: float | None = None,
        frame_index: int | None = None,
        conf_threshold: float | None = None,
        use_tiling: bool = False,
        cross_class_nms: bool = False,
    ) -> list[Detection]:
        """Run inference on an in-memory BGR image array with optional Road-ROI tiling."""
        if image_bgr is None or image_bgr.size == 0:
            raise ValueError("Input image array is empty.")

        effective_conf = (
            self.conf_threshold if conf_threshold is None else float(conf_threshold)
        )
        if not 0.0 < effective_conf <= 1.0:
            raise ValueError(f"conf_threshold must be in (0, 1], got {effective_conf}")

        raw_preds = self._infer_single(image_bgr, effective_conf)
        h, w = image_bgr.shape[:2]

        # Road-ROI 2-Tile Tiling: full image + 2 overlapping lower-half road crops
        # Measured +16.4% relative recall on val (0.4331 -> 0.5039) for <2% small cracks/potholes.
        if use_tiling and w >= 240 and h >= 200:
            y0 = int(h * 0.35)
            mid_right = int(w * 0.58)
            mid_left = int(w * 0.42)
            tile_conf = max(effective_conf, 0.22) if effective_conf < 0.22 else effective_conf
            for ox, oy, crop in (
                (0, y0, image_bgr[y0:, :mid_right]),
                (mid_left, y0, image_bgr[y0:, mid_left:]),
            ):
                if crop.size == 0:
                    continue
                for cid, score, (x1, y1, x2, y2) in self._infer_single(crop, tile_conf):
                    if score < tile_conf:
                        continue
                    raw_preds.append(
                        (cid, score, (x1 + ox, y1 + oy, x2 + ox, y2 + oy))
                    )
            raw_preds = _nms_predictions(
                raw_preds,
                iou_threshold=0.45,
                class_agnostic=cross_class_nms,
                containment_threshold=0.78,
            )
        elif cross_class_nms and raw_preds:
            raw_preds = _nms_predictions(
                raw_preds, iou_threshold=0.65, class_agnostic=True
            )

        detections: list[Detection] = []
        for cid, score, xyxy in raw_preds:
            if cid not in ID_TO_CLASS:
                continue
            if score < effective_conf:
                continue
            cname = ID_TO_CLASS[cid]
            cal_prec, tier = lookup_calibrated_precision(
                cname, float(score), self.calibration_data
            )
            detections.append(
                Detection(
                    class_id=cid,
                    class_name=cname,
                    confidence=round(float(score), 4),
                    bbox_xyxy=tuple(round(float(v), 2) for v in xyxy),  # type: ignore[arg-type]
                    model_name=self.model_name,
                    model_version=self.model_version,
                    timestamp_sec=timestamp_sec,
                    frame_index=frame_index,
                    calibrated_precision=cal_prec,
                    reliability_tier=tier,
                )
            )
        return detections

    def predict_image(
        self,
        image_path: Path,
        annotated_output_path: Path | None = None,
        conf_threshold: float | None = None,
        use_tiling: bool = False,
        cross_class_nms: bool = False,
        image_bgr: np.ndarray | None = None,
    ) -> list[Detection]:
        """Validate, normalize EXIF if needed, decode once, and run detection on an image file."""
        if image_bgr is None:
            validate_image_file(image_path)
            image_bgr, _ = inspect_and_normalize_image(image_path)

        detections = self.predict_array(
            image_bgr,
            conf_threshold=conf_threshold,
            use_tiling=use_tiling,
            cross_class_nms=cross_class_nms,
        )
        if annotated_output_path is not None:
            annotated_output_path.parent.mkdir(parents=True, exist_ok=True)
            rendered = draw_detections(image_bgr, detections)
            cv2.imwrite(str(annotated_output_path), rendered)
        return detections


def draw_detections(image_bgr: np.ndarray, detections: list[Detection]) -> np.ndarray:
    """Draw bounding boxes and AI prediction labels without inferring severity."""
    colors = {
        0: (0, 200, 255),
        1: (255, 180, 0),
        2: (0, 220, 0),
        3: (0, 60, 255),
    }
    canvas = image_bgr.copy()
    h = canvas.shape[0]
    for det in detections:
        x1, y1, x2, y2 = [int(round(v)) for v in det.bbox_xyxy]
        col = colors.get(det.class_id, (255, 255, 255))
        cv2.rectangle(canvas, (x1, y1), (x2, y2), col, 2)
        track_prefix = f"#{det.track_id} " if det.track_id is not None else ""
        text = f"{track_prefix}{det.class_name} {det.confidence:.2f}"
        y_text = max(18, y1 - 6) if y1 > 20 else min(h - 8, y2 + 18)
        cv2.putText(
            canvas,
            text,
            (max(4, x1), y_text),
            cv2.FONT_HERSHEY_SIMPLEX,
            0.55,
            col,
            2,
            cv2.LINE_AA,
        )
    return canvas
