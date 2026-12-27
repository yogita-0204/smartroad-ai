"""Reproducible YOLO11n fine-tuning and held-out test evaluation pipeline."""

from __future__ import annotations

import argparse
import json
import platform
from datetime import datetime, timezone
from pathlib import Path

import cv2
import torch
import yaml
from ultralytics import YOLO

from computer_vision.config import ID_TO_CLASS, RDD_CLASS_MAP, REPO_ROOT, DatasetPaths

DEFAULT_TRAIN_CONFIG: Path = REPO_ROOT / "configs" / "train_yolo11n.yaml"


def load_train_config(config_path: Path = DEFAULT_TRAIN_CONFIG) -> dict:
    """Load YAML training configuration."""
    return yaml.safe_load(config_path.read_text(encoding="utf-8"))


def compute_f1(precision: float, recall: float) -> float:
    """Compute F1 score safely from precision and recall."""
    denom = precision + recall
    return (2.0 * precision * recall / denom) if denom > 0.0 else 0.0


def _is_oom_error(exc: Exception) -> bool:
    msg = str(exc).lower()
    return "out of memory" in msg or "cuda error: out of memory" in msg


def train_and_evaluate(
    data_yaml: Path,
    config_path: Path = DEFAULT_TRAIN_CONFIG,
    project_dir: Path | None = None,
    run_name: str = "yolo11n_rdd2022",
    allow_cpu_smoke: bool = False,
) -> dict:
    """Fine-tune pretrained YOLO11n on GPU, select best.pt on val, then evaluate test."""
    if not data_yaml.exists():
        raise FileNotFoundError(f"dataset.yaml not found: {data_yaml}")

    has_cuda = torch.cuda.is_available()
    if not has_cuda and not allow_cpu_smoke:
        raise RuntimeError(
            "CUDA GPU is not available locally. Per PROJECT_SPEC/D-002, run full YOLO11n "
            "training on Kaggle/Colab GPU (or pass --allow-cpu-smoke for a tiny local smoke test)."
        )

    cfg = load_train_config(config_path)
    out_project = project_dir or (REPO_ROOT / "outputs" / "training")
    out_project.mkdir(parents=True, exist_ok=True)
    device: str | int = 0 if has_cuda else "cpu"

    batch_candidates = cfg.get("batch_candidates", [16, 8, 4])
    if not has_cuda:
        batch_candidates = [min(4, int(batch_candidates[-1]))]

    used_batch: int | None = None
    train_results = None
    last_oom: Exception | None = None

    for batch_size in batch_candidates:
        try:
            model = YOLO(cfg.get("model_weights", "yolo11n.pt"))
            train_kwargs = {
                "data": str(data_yaml),
                "imgsz": int(cfg.get("imgsz", 640)),
                "epochs": int(cfg.get("epochs", 50)) if has_cuda else 1,
                "patience": int(cfg.get("patience", 15)),
                "batch": int(batch_size),
                "workers": int(cfg.get("workers", 2)),
                "seed": int(cfg.get("seed", 42)),
                "optimizer": cfg.get("optimizer", "auto"),
                "lr0": float(cfg.get("lr0", 0.01)),
                "device": device,
                "project": str(out_project),
                "name": run_name,
                "exist_ok": True,
            }
            for opt_key in ("cos_lr", "close_mosaic", "mixup", "erasing", "scale", "degrees", "perspective", "mosaic"):
                if opt_key in cfg:
                    train_kwargs[opt_key] = cfg[opt_key]
            train_results = model.train(**train_kwargs)
            used_batch = int(batch_size)
            break
        except RuntimeError as exc:
            if _is_oom_error(exc):
                last_oom = exc
                if has_cuda:
                    torch.cuda.empty_cache()
                continue
            raise

    if used_batch is None or train_results is None:
        raise RuntimeError(f"Training failed due to GPU OOM across batches {batch_candidates}: {last_oom}")

    run_dir = Path(train_results.save_dir)
    best_weights = run_dir / "weights" / "best.pt"
    if not best_weights.exists():
        best_weights = run_dir / "weights" / "last.pt"

    eval_conf = float(cfg.get("eval_conf_operating", cfg.get("eval_conf", 0.25)))
    eval_iou = float(cfg.get("eval_iou", 0.50))

    best_model = YOLO(str(best_weights))
    # Evaluate held-out test split ONLY after model selection on validation.
    test_metrics = best_model.val(
        data=str(data_yaml),
        split="test",
        imgsz=int(cfg.get("imgsz", 640)),
        conf=eval_conf,
        iou=eval_iou,
        device=device,
        project=str(out_project),
        name=f"{run_name}_test_eval",
        exist_ok=True,
    )

    per_class: dict[str, dict[str, float]] = {}
    box_metrics = test_metrics.box
    for idx, cls_name in ID_TO_CLASS.items():
        if idx < len(box_metrics.p):
            p = float(box_metrics.p[idx])
            r = float(box_metrics.r[idx])
            ap50 = float(box_metrics.ap50[idx])
            ap = float(box_metrics.ap[idx])
        else:
            p = r = ap50 = ap = 0.0
        per_class[cls_name] = {
            "precision": round(p, 4),
            "recall": round(r, 4),
            "f1": round(compute_f1(p, r), 4),
            "mAP50": round(ap50, 4),
            "mAP50_95": round(ap, 4),
        }

    mean_p = float(box_metrics.mp)
    mean_r = float(box_metrics.mr)
    summary = {
        "timestamp_utc": datetime.now(timezone.utc).isoformat(),
        "environment": {
            "python": platform.python_version(),
            "platform": platform.platform(),
            "torch": torch.__version__,
            "cuda_available": has_cuda,
            "gpu_name": torch.cuda.get_device_name(0) if has_cuda else "CPU",
        },
        "training_config": {
            **cfg,
            "batch_used": used_batch,
            "data_yaml": str(data_yaml),
            "best_weights": str(best_weights),
        },
        "test_evaluation_conditions": {
            "split": "test",
            "conf_threshold": eval_conf,
            "iou_threshold": eval_iou,
            "imgsz": int(cfg.get("imgsz", 640)),
        },
        "overall_test_metrics": {
            "precision": round(mean_p, 4),
            "recall": round(mean_r, 4),
            "f1": round(compute_f1(mean_p, mean_r), 4),
            "mAP50": round(float(box_metrics.map50), 4),
            "mAP50_95": round(float(box_metrics.map), 4),
        },
        "per_class_test_metrics": per_class,
    }

    failure_dir = run_dir / "failure_gallery"
    failures = export_failure_gallery(
        model=best_model,
        data_yaml=data_yaml,
        out_dir=failure_dir,
        conf=eval_conf,
        iou_match=eval_iou,
        imgsz=int(cfg.get("imgsz", 640)),
        max_samples=int(cfg.get("max_failure_samples", 24)),
    )
    summary["failure_gallery"] = failures

    summary_path = run_dir / "evaluation_summary.json"
    summary_path.write_text(json.dumps(summary, indent=2), encoding="utf-8")
    return summary


def _yolo_box_to_xyxy(line: str, w: int, h: int) -> tuple[int, tuple[float, float, float, float]]:
    parts = line.strip().split()
    cid = int(parts[0])
    xc, yc, bw, bh = map(float, parts[1:5])
    x1 = (xc - bw / 2.0) * w
    y1 = (yc - bh / 2.0) * h
    x2 = (xc + bw / 2.0) * w
    y2 = (yc + bh / 2.0) * h
    return cid, (x1, y1, x2, y2)


def _box_iou(a: tuple[float, float, float, float], b: tuple[float, float, float, float]) -> float:
    ix1, iy1 = max(a[0], b[0]), max(a[1], b[1])
    ix2, iy2 = min(a[2], b[2]), min(a[3], b[3])
    inter = max(0.0, ix2 - ix1) * max(0.0, iy2 - iy1)
    if inter <= 0.0:
        return 0.0
    area_a = max(0.0, a[2] - a[0]) * max(0.0, a[3] - a[1])
    area_b = max(0.0, b[2] - b[0]) * max(0.0, b[3] - b[1])
    union = area_a + area_b - inter
    return inter / union if union > 0.0 else 0.0


def export_failure_gallery(
    model: YOLO,
    data_yaml: Path,
    out_dir: Path,
    conf: float = 0.25,
    iou_match: float = 0.50,
    imgsz: int = 640,
    max_samples: int = 24,
) -> dict:
    """Save held-out test images exhibiting false positives or missed detections."""
    cfg = yaml.safe_load(data_yaml.read_text(encoding="utf-8"))
    root = Path(cfg["path"])
    test_img_dir = root / cfg.get("test", "images/test")
    test_lbl_dir = root / "labels" / "test"
    out_dir.mkdir(parents=True, exist_ok=True)

    saved_fp = 0
    saved_fn = 0
    for img_path in sorted(test_img_dir.glob("*")):
        if saved_fp + saved_fn >= max_samples:
            break
        img = cv2.imread(str(img_path))
        if img is None:
            continue
        h, w = img.shape[:2]
        lbl_path = test_lbl_dir / f"{img_path.stem}.txt"
        gt_boxes: list[tuple[int, tuple[float, float, float, float]]] = []
        if lbl_path.exists():
            for line in lbl_path.read_text(encoding="utf-8").splitlines():
                if line.strip():
                    gt_boxes.append(_yolo_box_to_xyxy(line, w, h))

        preds = model.predict(
            source=img, conf=conf, iou=iou_match, imgsz=imgsz, verbose=False
        )[0]
        pred_boxes: list[tuple[int, float, tuple[float, float, float, float]]] = []
        if preds.boxes is not None:
            for b in preds.boxes:
                cid = int(b.cls.item())
                score = float(b.conf.item())
                xyxy = tuple(map(float, b.xyxy[0].tolist()))
                pred_boxes.append((cid, score, xyxy))

        has_fp = any(
            not any(gc == pc and _box_iou(gb, pb) >= iou_match for gc, gb in gt_boxes)
            for pc, _, pb in pred_boxes
        )
        has_fn = any(
            not any(pc == gc and _box_iou(gb, pb) >= iou_match for pc, _, pb in pred_boxes)
            for gc, pb in gt_boxes
        )
        if not (has_fp or has_fn):
            continue

        canvas = img.copy()
        for gc, (x1, y1, x2, y2) in gt_boxes:
            cv2.rectangle(canvas, (int(x1), int(y1)), (int(x2), int(y2)), (0, 220, 0), 2)
            cv2.putText(canvas, f"GT:{ID_TO_CLASS.get(gc, gc)}", (int(x1), max(16, int(y1) - 4)),
                        cv2.FONT_HERSHEY_SIMPLEX, 0.5, (0, 220, 0), 2)
        for pc, score, (x1, y1, x2, y2) in pred_boxes:
            cv2.rectangle(canvas, (int(x1), int(y1)), (int(x2), int(y2)), (0, 60, 255), 2)
            cv2.putText(canvas, f"P:{ID_TO_CLASS.get(pc, pc)} {score:.2f}",
                        (int(x1), min(h - 6, int(y2) + 14)),
                        cv2.FONT_HERSHEY_SIMPLEX, 0.5, (0, 60, 255), 2)

        tag = "fp_fn" if (has_fp and has_fn) else ("fp" if has_fp else "fn")
        cv2.imwrite(str(out_dir / f"{img_path.stem}_{tag}.jpg"), canvas)
        if has_fp:
            saved_fp += 1
        else:
            saved_fn += 1

    return {"output_dir": str(out_dir), "saved_fp_samples": saved_fp, "saved_fn_only_samples": saved_fn}


def main() -> None:
    parser = argparse.ArgumentParser(description="Fine-tune pretrained YOLO11n on RDD2022.")
    parser.add_argument(
        "--data-yaml",
        type=Path,
        default=DatasetPaths().yolo_dataset_dir / "dataset.yaml",
    )
    parser.add_argument("--config", type=Path, default=DEFAULT_TRAIN_CONFIG)
    parser.add_argument("--name", default="yolo11n_rdd2022")
    parser.add_argument("--allow-cpu-smoke", action="store_true")
    args = parser.parse_args()

    summary = train_and_evaluate(
        data_yaml=args.data_yaml,
        config_path=args.config,
        run_name=args.name,
        allow_cpu_smoke=args.allow_cpu_smoke,
    )
    print(json.dumps(summary, indent=2))


if __name__ == "__main__":
    main()
