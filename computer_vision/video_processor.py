"""Incremental OpenCV video frame sampler with quality checks, motion tracking, and grouping."""

from __future__ import annotations

import math
import os
import subprocess
import time
from dataclasses import dataclass, replace
from pathlib import Path

import cv2
import psutil

from computer_vision.detector import (
    Detection,
    RoadDamageDetector,
    compute_iou_xyxy,
    draw_detections,
)
from computer_vision.quality import assess_image_quality

ALLOWED_VIDEO_EXTENSIONS: tuple[str, ...] = (".mp4", ".avi", ".mov", ".mkv", ".webm")
MAX_VIDEO_BYTES: int = 200 * 1024 * 1024  # 200 MB safety cap for synchronous local MVP


@dataclass(frozen=True)
class VideoRunMetrics:
    """Measured runtime, quality, and media metadata for a processed video."""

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
    model_name: str
    model_version: str
    conf_threshold: float
    blurry_frames: int = 0
    underexposed_frames: int = 0
    glare_frames: int = 0
    quality_status: str = "good"


@dataclass(frozen=True)
class HeuristicEventGroup:
    """Motion-aware heuristic grouping of adjacent-frame detections.

    Explicitly NOT a certified unique physical defect count.
    """

    group_id: int
    class_id: int
    class_name: str
    start_sec: float
    end_sec: float
    observation_count: int
    max_confidence: float
    is_certified_unique_count: bool = False
    track_id: int | None = None


@dataclass(frozen=True)
class VideoDetectionResult:
    """Full result of incremental video detection."""

    detections: list[Detection]
    sampled_frame_paths: dict[int, Path]
    metrics: VideoRunMetrics
    heuristic_events: list[HeuristicEventGroup]
    quality_warnings: list[str]


def validate_video_file(video_path: Path, max_bytes: int = MAX_VIDEO_BYTES) -> None:
    """Validate video file existence, extension, and byte size."""
    if not video_path.exists() or not video_path.is_file():
        raise FileNotFoundError(f"Video file not found: {video_path}")
    if video_path.suffix.lower() not in ALLOWED_VIDEO_EXTENSIONS:
        raise ValueError(
            f"Unsupported video format '{video_path.suffix}'. Allowed: {ALLOWED_VIDEO_EXTENSIONS}"
        )
    size = video_path.stat().st_size
    if size <= 0:
        raise ValueError(f"Video file is empty: {video_path}")
    if size > max_bytes:
        raise ValueError(f"Video exceeds {max_bytes // (1024 * 1024)} MB limit: {size} bytes")


def format_timestamp(seconds: float) -> str:
    """Format seconds as HH:MM:SS.mmm."""
    total_ms = max(0, int(round(seconds * 1000)))
    ms = total_ms % 1000
    total_s = total_ms // 1000
    s = total_s % 60
    m = (total_s // 60) % 60
    h = total_s // 3600
    return f"{h:02d}:{m:02d}:{s:02d}.{ms:03d}"


def _resolve_frame_timestamp(
    cap: cv2.VideoCapture,
    frame_idx: int,
    source_fps: float | None,
    last_ts: float | None = None,
) -> float | None:
    """Compute monotonic timestamp in seconds from OpenCV POS_MSEC or frame_idx/FPS."""
    pos_msec = float(cap.get(cv2.CAP_PROP_POS_MSEC) or 0.0)
    ts: float | None = None
    if pos_msec > 0.0 or frame_idx == 0:
        ts = round(pos_msec / 1000.0, 3)
    if (ts is None or (last_ts is not None and ts < last_ts)) and source_fps is not None and source_fps > 0.0:
        ts = round(frame_idx / source_fps, 3)
    if ts is not None and last_ts is not None and ts < last_ts:
        ts = round(last_ts + (1.0 / source_fps if source_fps and source_fps > 0 else 0.033), 3)
    return ts


def is_browser_native_video(video_path: Path) -> bool:
    """Check whether container + fourcc codec is natively decodable by Chrome/Edge."""
    ext = video_path.suffix.lower()
    if ext == ".webm":
        return True
    if ext != ".mp4":
        return False
    cap = cv2.VideoCapture(str(video_path))
    if not cap.isOpened():
        return False
    try:
        fourcc_int = int(cap.get(cv2.CAP_PROP_FOURCC) or 0)
        fourcc = "".join(chr((fourcc_int >> (8 * i)) & 0xFF) for i in range(4)).lower()
        return fourcc in ("avc1", "h264", "x264")
    finally:
        cap.release()


def ensure_browser_playable_mp4(
    source_video: Path,
    preview_mp4_path: Path,
    timeout_sec: int = 120,
) -> bool:
    """Transcode non-H.264/non-WebM field clips (e.g., AVI/MKV/mp4v/HEVC) to H.264 MP4 for browser playback."""
    if is_browser_native_video(source_video):
        return False
    try:
        import imageio_ffmpeg
        ffmpeg_exe = imageio_ffmpeg.get_ffmpeg_exe()
    except Exception:
        return False

    preview_mp4_path.parent.mkdir(parents=True, exist_ok=True)
    tmp_out = preview_mp4_path.with_suffix(".tmp.mp4")
    cmd = [
        ffmpeg_exe,
        "-y",
        "-i",
        str(source_video),
        "-vf",
        "scale='min(1280,iw)':-2",
        "-c:v",
        "libx264",
        "-preset",
        "veryfast",
        "-crf",
        "24",
        "-pix_fmt",
        "yuv420p",
        "-movflags",
        "+faststart",
        "-an",
        str(tmp_out),
    ]
    try:
        res = subprocess.run(
            cmd,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            timeout=timeout_sec,
            check=False,
        )
        if res.returncode == 0 and tmp_out.exists() and tmp_out.stat().st_size > 0:
            tmp_out.replace(preview_mp4_path)
            return True
    except (OSError, subprocess.TimeoutExpired):
        pass
    finally:
        tmp_out.unlink(missing_ok=True)
    return False


def _normalized_center_distance(
    box_a: tuple[float, float, float, float],
    box_b: tuple[float, float, float, float],
    frame_diag: float,
) -> float:
    ax = (box_a[0] + box_a[2]) * 0.5
    ay = (box_a[1] + box_a[3]) * 0.5
    bx = (box_b[0] + box_b[2]) * 0.5
    by = (box_b[1] + box_b[3]) * 0.5
    return math.hypot(ax - bx, ay - by) / max(1.0, frame_diag)


def assign_motion_tracks(
    detections: list[Detection],
    frame_width: int = 1280,
    frame_height: int = 720,
    max_gap_sec: float = 1.5,
    min_iou: float = 0.05,
    max_center_dist_ratio: float = 0.22,
) -> list[Detection]:
    """Assign lightweight heuristic track_id across sampled video frames.

    Uses same-class IoU or bounded normalized centroid displacement to avoid
    collapsing spatially distinct defects (e.g. left vs right lane) into one group.
    Explicitly advisory; NOT a certified unique physical defect count.
    """
    if not detections:
        return []

    diag = math.hypot(max(1, frame_width), max(1, frame_height))
    indexed = list(enumerate(detections))
    indexed.sort(key=lambda item: (item[1].timestamp_sec or 0.0, item[1].class_id, item[0]))

    active_tracks: list[dict] = []
    next_track_id = 1
    assigned_by_orig_idx: dict[int, int] = {}

    for orig_idx, det in indexed:
        ts = float(det.timestamp_sec or 0.0)
        # Drop expired tracks first so a long clip can cleanly start new tracks
        active_tracks = [t for t in active_tracks if ts - t["last_ts"] <= max_gap_sec]

        best_track = None
        best_cost = float("inf")
        for trk in active_tracks:
            if trk["class_id"] != det.class_id:
                continue
            iou = compute_iou_xyxy(trk["last_box"], det.bbox_xyxy)
            dist_ratio = _normalized_center_distance(trk["last_box"], det.bbox_xyxy, diag)
            if iou >= min_iou or dist_ratio <= max_center_dist_ratio:
                cost = dist_ratio - iou * 0.5
                if cost < best_cost:
                    best_cost = cost
                    best_track = trk

        if best_track is not None:
            tid = int(best_track["track_id"])
            best_track["last_ts"] = ts
            best_track["last_box"] = det.bbox_xyxy
        else:
            tid = next_track_id
            next_track_id += 1
            active_tracks.append(
                {
                    "track_id": tid,
                    "class_id": det.class_id,
                    "last_ts": ts,
                    "last_box": det.bbox_xyxy,
                }
            )
        assigned_by_orig_idx[orig_idx] = tid

    return [
        replace(det, track_id=assigned_by_orig_idx[idx])
        for idx, det in enumerate(detections)
    ]


def group_temporal_events(
    detections: list[Detection],
    max_gap_sec: float = 1.5,
    min_iou: float = 0.05,
    max_center_dist_ratio: float = 0.22,
    frame_width: int = 1280,
    frame_height: int = 720,
) -> list[HeuristicEventGroup]:
    """Group tracked or spatially continuous same-class detections into heuristic events.

    Moving cameras change bounding-box coordinates rapidly, so this heuristic
    helps human review without claiming unique physical defect counts.
    """
    ordered = sorted(
        [d for d in detections if d.timestamp_sec is not None],
        key=lambda d: (d.timestamp_sec or 0.0, d.class_id),
    )
    diag = math.hypot(max(1, frame_width), max(1, frame_height))
    active: list[dict] = []
    finished: list[dict] = []

    for det in ordered:
        ts = float(det.timestamp_sec or 0.0)
        still_active: list[dict] = []
        for grp in active:
            if ts - grp["end_sec"] > max_gap_sec:
                finished.append(grp)
            else:
                still_active.append(grp)
        active = still_active

        matched = None
        for grp in active:
            if grp["class_id"] != det.class_id:
                continue
            if det.track_id is not None and grp["track_id"] is not None:
                if det.track_id == grp["track_id"]:
                    matched = grp
                    break
                continue
            iou = compute_iou_xyxy(grp["last_box"], det.bbox_xyxy)
            dist_ratio = _normalized_center_distance(grp["last_box"], det.bbox_xyxy, diag)
            if iou >= min_iou or dist_ratio <= max_center_dist_ratio:
                matched = grp
                break

        if matched is not None:
            matched["end_sec"] = ts
            matched["count"] += 1
            matched["max_conf"] = max(matched["max_conf"], det.confidence)
            matched["last_box"] = det.bbox_xyxy
        else:
            active.append(
                {
                    "class_id": det.class_id,
                    "class_name": det.class_name,
                    "track_id": det.track_id,
                    "start_sec": ts,
                    "end_sec": ts,
                    "count": 1,
                    "max_conf": det.confidence,
                    "last_box": det.bbox_xyxy,
                }
            )

    all_groups = finished + active
    all_groups.sort(key=lambda g: (g["start_sec"], g["class_id"]))
    return [
        HeuristicEventGroup(
            group_id=idx + 1,
            class_id=g["class_id"],
            class_name=g["class_name"],
            start_sec=g["start_sec"],
            end_sec=g["end_sec"],
            observation_count=g["count"],
            max_confidence=round(g["max_conf"], 4),
            is_certified_unique_count=False,
            track_id=g["track_id"],
        )
        for idx, g in enumerate(all_groups)
    ]


def process_video_incremental(
    video_path: Path,
    detector: RoadDamageDetector,
    sample_interval_sec: float = 0.5,
    evidence_dir: Path | None = None,
    max_duration_sec: float = 180.0,
    conf_threshold: float | None = None,
) -> VideoDetectionResult:
    """Stream video frames sequentially via cap.grab() + conditional cap.retrieve()."""
    if sample_interval_sec <= 0:
        raise ValueError("sample_interval_sec must be positive")
    validate_video_file(video_path)

    cap = cv2.VideoCapture(str(video_path))
    if not cap.isOpened():
        raise RuntimeError(f"OpenCV failed to open video file: {video_path}")

    proc = psutil.Process(os.getpid())
    peak_rss_bytes = proc.memory_info().rss
    t0 = time.perf_counter()

    raw_fps = float(cap.get(cv2.CAP_PROP_FPS) or 0.0)
    source_fps = raw_fps if 0.5 <= raw_fps <= 240.0 else None
    width = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH) or 0)
    height = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT) or 0)
    frame_count_meta = int(cap.get(cv2.CAP_PROP_FRAME_COUNT) or 0)
    duration_meta = (
        round(frame_count_meta / source_fps, 3)
        if (source_fps is not None and frame_count_meta > 0)
        else None
    )

    if duration_meta is not None and duration_meta > max_duration_sec:
        cap.release()
        raise ValueError(
            f"Video duration {duration_meta:.1f}s exceeds synchronous limit of {max_duration_sec:.1f}s"
        )

    if evidence_dir is not None:
        evidence_dir.mkdir(parents=True, exist_ok=True)

    detections: list[Detection] = []
    sampled_frame_paths: dict[int, Path] = {}
    total_frames_read = 0
    sampled_frames = 0
    failed_frames = 0
    missing_ts_frames = 0
    next_sample_ts = 0.0
    last_observed_ts: float | None = None
    blurry_frames = 0
    underexposed_frames = 0
    glare_frames = 0
    low_res_frames = 0

    try:
        frame_idx = 0
        while True:
            ok = cap.grab()
            if not ok:
                if frame_count_meta > 0 and frame_idx < frame_count_meta:
                    failed_frames += 1
                break

            total_frames_read += 1
            ts = _resolve_frame_timestamp(cap, frame_idx, source_fps, last_observed_ts)
            if ts is None:
                missing_ts_frames += 1
                frame_idx += 1
                continue

            if ts > max_duration_sec:
                raise ValueError(
                    f"Video stream duration {ts:.1f}s exceeds synchronous limit of {max_duration_sec:.1f}s"
                )

            last_observed_ts = ts
            if ts + 1e-6 >= next_sample_ts:
                ret_ok, frame = cap.retrieve()
                if not ret_ok or frame is None:
                    failed_frames += 1
                    frame_idx += 1
                    continue

                if width == 0 or height == 0:
                    height, width = frame.shape[:2]

                sampled_frames += 1
                q_report = assess_image_quality(frame)
                if q_report.is_blurry:
                    blurry_frames += 1
                if q_report.is_underexposed:
                    underexposed_frames += 1
                if q_report.is_overexposed_glare:
                    glare_frames += 1
                if q_report.is_low_resolution:
                    low_res_frames += 1

                frame_dets = detector.predict_array(
                    frame,
                    timestamp_sec=ts,
                    frame_index=frame_idx,
                    conf_threshold=conf_threshold,
                )
                detections.extend(frame_dets)
                if frame_dets and evidence_dir is not None:
                    # Flush JPEG immediately to disk — never retain uncompressed frame arrays in RAM.
                    out_frame = evidence_dir / f"frame_{frame_idx:06d}_{ts:.3f}s.jpg"
                    cv2.imwrite(str(out_frame), frame)
                    sampled_frame_paths[frame_idx] = out_frame

                next_sample_ts = ts + sample_interval_sec
                peak_rss_bytes = max(peak_rss_bytes, proc.memory_info().rss)

            frame_idx += 1
    finally:
        cap.release()

    if total_frames_read == 0:
        raise RuntimeError(f"No readable video frames decoded from: {video_path}")

    tracked_detections = assign_motion_tracks(
        detections,
        frame_width=width or 1280,
        frame_height=height or 720,
        max_gap_sec=max(1.5, sample_interval_sec * 3.0),
    )

    if evidence_dir is not None and sampled_frame_paths:
        # Overlay track-tagged bounding boxes one JPEG at a time so peak RAM remains O(1 frame).
        dets_by_frame: dict[int, list[Detection]] = {}
        for d in tracked_detections:
            if d.frame_index is not None:
                dets_by_frame.setdefault(d.frame_index, []).append(d)
        for f_idx, out_path in sampled_frame_paths.items():
            if not out_path.exists():
                continue
            disk_frame = cv2.imread(str(out_path))
            if disk_frame is None:
                continue
            cv2.imwrite(
                str(out_path),
                draw_detections(disk_frame, dets_by_frame.get(f_idx, [])),
            )

    elapsed = max(1e-6, time.perf_counter() - t0)
    peak_rss_bytes = max(peak_rss_bytes, proc.memory_info().rss)
    final_duration = duration_meta
    if final_duration is None and last_observed_ts is not None:
        final_duration = round(last_observed_ts, 3)

    quality_warnings: list[str] = []
    if sampled_frames > 0:
        if blurry_frames / sampled_frames >= 0.30:
            quality_warnings.append(
                f"{blurry_frames}/{sampled_frames} sampled frames show motion blur or defocus."
            )
        if underexposed_frames / sampled_frames >= 0.30:
            quality_warnings.append(
                f"{underexposed_frames}/{sampled_frames} sampled frames are underexposed / low-light."
            )
        if glare_frames / sampled_frames >= 0.30:
            quality_warnings.append(
                f"{glare_frames}/{sampled_frames} sampled frames have strong sun glare."
            )
        if low_res_frames > 0:
            quality_warnings.append(
                f"Low video resolution ({width}x{height}); fine linear cracks may lose detail."
            )
    quality_status = "good" if not quality_warnings else ("caution" if len(quality_warnings) == 1 else "poor")

    effective_conf = (
        detector.conf_threshold if conf_threshold is None else float(conf_threshold)
    )
    metrics = VideoRunMetrics(
        duration_sec=final_duration,
        width=width,
        height=height,
        source_fps=round(source_fps, 2) if source_fps is not None else None,
        sample_interval_sec=sample_interval_sec,
        total_frames_read=total_frames_read,
        sampled_frames=sampled_frames,
        failed_frames=failed_frames,
        missing_timestamp_frames=missing_ts_frames,
        elapsed_sec=round(elapsed, 3),
        effective_processed_fps=round(sampled_frames / elapsed, 2),
        peak_rss_mb=round(peak_rss_bytes / (1024 * 1024), 2),
        model_name=detector.model_name,
        model_version=detector.model_version,
        conf_threshold=round(effective_conf, 4),
        blurry_frames=blurry_frames,
        underexposed_frames=underexposed_frames,
        glare_frames=glare_frames,
        quality_status=quality_status,
    )
    events = group_temporal_events(
        tracked_detections,
        max_gap_sec=max(1.5, sample_interval_sec * 3.0),
        frame_width=width or 1280,
        frame_height=height or 720,
    )
    return VideoDetectionResult(
        detections=tracked_detections,
        sampled_frame_paths=sampled_frame_paths,
        metrics=metrics,
        heuristic_events=events,
        quality_warnings=quality_warnings,
    )
