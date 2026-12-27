"""Unit and integration tests for Phase 2/3 vision detection and video pipeline."""

from __future__ import annotations

from pathlib import Path

import cv2
import numpy as np
import pytest

from computer_vision.detector import (
    Detection,
    RoadDamageDetector,
    compute_iou_xyxy,
    validate_image_file,
)
from computer_vision.train_yolo import compute_f1
from computer_vision.video_processor import (
    format_timestamp,
    group_temporal_events,
    process_video_incremental,
    validate_video_file,
)


def _dummy_predict(image_bgr: np.ndarray) -> list[tuple[int, float, tuple[float, float, float, float]]]:
    # Deterministic mock prediction: 1 pothole (D40 = class_id 3)
    return [(3, 0.82, (20.0, 30.0, 120.0, 110.0))]


def test_iou_and_f1_math() -> None:
    assert compute_iou_xyxy((0, 0, 10, 10), (0, 0, 10, 10)) == pytest.approx(1.0)
    assert compute_iou_xyxy((0, 0, 10, 10), (20, 20, 30, 30)) == pytest.approx(0.0)
    assert compute_iou_xyxy((0, 0, 10, 10), (5, 0, 15, 10)) == pytest.approx(1.0 / 3.0)
    assert compute_f1(0.8, 0.6) == pytest.approx(2 * 0.8 * 0.6 / 1.4)
    assert compute_f1(0.0, 0.0) == 0.0


def test_detector_image_validation_and_prediction(tmp_path: Path) -> None:
    bad_ext = tmp_path / "notes.txt"
    bad_ext.write_text("not an image", encoding="utf-8")
    with pytest.raises(ValueError):
        validate_image_file(bad_ext)

    img_path = tmp_path / "road.jpg"
    annotated_path = tmp_path / "annotated" / "road_out.jpg"
    canvas = np.zeros((200, 200, 3), dtype=np.uint8)
    cv2.imwrite(str(img_path), canvas)

    detector = RoadDamageDetector(
        conf_threshold=0.25,
        predict_fn=_dummy_predict,
        model_name="mock-yolo11n",
        model_version="test-v1",
    )
    dets = detector.predict_image(img_path, annotated_output_path=annotated_path)
    assert len(dets) == 1
    assert dets[0].class_id == 3
    assert dets[0].class_name == "D40"
    assert dets[0].confidence == pytest.approx(0.82)
    assert annotated_path.exists()


def test_video_incremental_sampling_timestamps_and_grouping(tmp_path: Path) -> None:
    bad_vid = tmp_path / "clip.exe"
    bad_vid.write_bytes(b"123")
    with pytest.raises(ValueError):
        validate_video_file(bad_vid)

    video_path = tmp_path / "sample_road.avi"
    fourcc = cv2.VideoWriter_fourcc(*"MJPG")
    writer = cv2.VideoWriter(str(video_path), fourcc, 10.0, (160, 120))
    assert writer.isOpened()
    for i in range(15):  # 1.5 seconds at 10 fps
        frame = np.full((120, 160, 3), i * 10, dtype=np.uint8)
        writer.write(frame)
    writer.release()

    detector = RoadDamageDetector(
        conf_threshold=0.25,
        predict_fn=_dummy_predict,
        model_name="mock-yolo11n",
        model_version="test-v1",
    )
    evidence_dir = tmp_path / "evidence"
    result = process_video_incremental(
        video_path=video_path,
        detector=detector,
        sample_interval_sec=0.5,
        evidence_dir=evidence_dir,
    )

    assert result.metrics.total_frames_read == 15
    assert result.metrics.sampled_frames >= 3
    timestamps = [d.timestamp_sec for d in result.detections]
    assert all(ts is not None for ts in timestamps)
    assert timestamps == sorted(timestamps)
    assert len(result.sampled_frame_paths) == result.metrics.sampled_frames
    assert len(result.heuristic_events) == 1
    assert result.heuristic_events[0].is_certified_unique_count is False
    assert format_timestamp(1.234) == "00:00:01.234"


def test_heuristic_event_grouping_splits_large_gaps() -> None:
    d1 = Detection(3, "D40", 0.8, (10, 10, 50, 50), "m", "v1", timestamp_sec=0.5, frame_index=5)
    d2 = Detection(3, "D40", 0.9, (12, 12, 52, 52), "m", "v1", timestamp_sec=1.0, frame_index=10)
    d3 = Detection(3, "D40", 0.7, (10, 10, 50, 50), "m", "v1", timestamp_sec=4.0, frame_index=40)
    groups = group_temporal_events([d1, d2, d3], max_gap_sec=1.5)
    assert len(groups) == 2
    assert groups[0].observation_count == 2
    assert groups[1].observation_count == 1


def test_quality_tiling_and_spatial_tracking_split(tmp_path: Path) -> None:
    from computer_vision.quality import assess_image_quality
    from computer_vision.video_processor import assign_motion_tracks

    # Dark blurred image triggers honest quality warnings
    dark_blur = np.full((360, 640, 3), 20, dtype=np.uint8)
    q = assess_image_quality(dark_blur)
    assert q.is_underexposed is True
    assert q.is_blurry is True
    assert q.status == "poor"
    assert len(q.warnings) >= 2

    # Sharp road texture stays "good"
    rng = np.random.default_rng(7)
    sharp = rng.integers(80, 180, size=(720, 1280, 3), dtype=np.uint8)
    assert assess_image_quality(sharp).status == "good"

    # Two spatially separated potholes at identical timestamps stay distinct tracks/groups
    left_a = Detection(3, "D40", 0.75, (20, 400, 90, 460), "m", "v1", timestamp_sec=0.5, frame_index=15)
    right_a = Detection(3, "D40", 0.81, (900, 410, 980, 470), "m", "v1", timestamp_sec=0.5, frame_index=15)
    left_b = Detection(3, "D40", 0.78, (25, 420, 95, 480), "m", "v1", timestamp_sec=1.0, frame_index=30)
    tracked = assign_motion_tracks([left_a, right_a, left_b], frame_width=1280, frame_height=720)
    assert tracked[0].track_id == tracked[2].track_id
    assert tracked[0].track_id != tracked[1].track_id
    groups = group_temporal_events(tracked, frame_width=1280, frame_height=720)
    assert len(groups) == 2

    # Tiling merges crops cleanly without duplicating overlapping predictions
    calls = {"n": 0}

    def tile_mock(arr: np.ndarray) -> list[tuple[int, float, tuple[float, float, float, float]]]:
        calls["n"] += 1
        # Predict a crack only on the left lower-band crop
        if calls["n"] == 2:
            return [(0, 0.62, (30.0, 20.0, 90.0, 60.0))]
        return []

    det = RoadDamageDetector(
        conf_threshold=0.25,
        predict_fn=tile_mock,
        model_name="mock-yolo11n",
        model_version="test-v1",
    )
    img_arr = np.zeros((600, 800, 3), dtype=np.uint8)
    tiled_dets = det.predict_array(img_arr, use_tiling=True)
    assert calls["n"] == 3  # full frame + 2 road-ROI crops
    assert len(tiled_dets) == 1
    assert tiled_dets[0].bbox_xyxy[1] >= 200.0  # offset by y0 = 0.35 * 600 = 210

    # Calibration lookup must ignore single-sample tail bins (count < 5)
    from computer_vision.detector import lookup_calibrated_precision
    from computer_vision.quality import inspect_and_normalize_image

    fake_cal = {
        "classes": {
            "D10": {
                "confidence_bins": [
                    {"range": [0.30, 0.45], "count": 23, "empirical_precision": 0.652},
                    {"range": [0.45, 0.65], "count": 1, "empirical_precision": 1.0},
                    {"range": [0.65, 1.00], "count": 0, "empirical_precision": None},
                ]
            }
        }
    }
    prec, tier = lookup_calibrated_precision("D10", 0.72, fake_cal)
    assert prec == 0.652
    assert tier == "high"

    # EXIF inspect & normalize handles JPEG safely and reports no EXIF cleanly
    norm_p = tmp_path / "norm_test.jpg"
    cv2.imwrite(str(norm_p), sharp)
    out_bgr, exif_meta = inspect_and_normalize_image(norm_p, strip_exif_in_place=True)
    assert out_bgr.shape[:2] == (720, 1280)
    assert exif_meta["has_exif"] is False


