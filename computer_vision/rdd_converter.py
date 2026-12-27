"""Convert RDD2022 Pascal VOC XML annotations into a validated YOLO dataset."""

from __future__ import annotations

import argparse
import csv
import hashlib
import json
import random
import shutil
import xml.etree.ElementTree as ET
from collections import Counter, defaultdict
from dataclasses import dataclass
from pathlib import Path

import cv2
import numpy as np
import yaml
from PIL import Image

from computer_vision.config import (
    CLASS_DESCRIPTIONS,
    DEFAULT_RANDOM_SEED,
    DEFAULT_SPLIT_RATIOS,
    ID_TO_CLASS,
    PREVIEW_OUTPUT_DIR,
    RDD_CLASS_MAP,
    DatasetPaths,
)

SUPPORTED_IMAGE_EXTS: tuple[str, ...] = (".jpg", ".jpeg", ".png")
DEFAULT_DHASH_THRESHOLD: int = 6  # Hamming bits out of 64 for near-duplicate grouping


@dataclass(frozen=True)
class YoloBox:
    """Single normalized YOLO bounding box."""

    class_id: int
    x_center: float
    y_center: float
    width: float
    height: float

    def to_line(self) -> str:
        return (
            f"{self.class_id} "
            f"{self.x_center:.6f} {self.y_center:.6f} "
            f"{self.width:.6f} {self.height:.6f}"
        )


@dataclass
class ImageRecord:
    """Validated source image paired with converted YOLO boxes and hashes."""

    country: str
    stem: str
    image_path: Path
    xml_path: Path
    width: int
    height: int
    boxes: list[YoloBox]
    sha256: str
    dhash: int
    group_id: str = ""


def compute_sha256(path: Path) -> str:
    """Compute SHA-256 hex digest of a file."""
    h = hashlib.sha256()
    with path.open("rb") as f:
        while chunk := f.read(1024 * 1024):
            h.update(chunk)
    return h.hexdigest()


def compute_dhash(
    image_path: Path,
    hash_size: int = 8,
    road_roi_only: bool = False,
) -> int:
    """Compute 64-bit difference hash (dHash), optionally focusing on lower-60% road band."""
    with Image.open(image_path) as img:
        if road_roi_only and img.height >= 50:
            img = img.crop((0, int(img.height * 0.40), img.width, img.height))
        gray = img.convert("L").resize(
            (hash_size + 1, hash_size), Image.Resampling.BILINEAR
        )
        arr = np.asarray(gray, dtype=np.int16)
    diff = (arr[:, 1:] > arr[:, :-1]).flatten()
    value = 0
    for bit in diff:
        value = (value << 1) | int(bool(bit))
    return value


def hamming_distance(a: int, b: int) -> int:
    """Return Hamming bit distance between two 64-bit integer hashes."""
    return (a ^ b).bit_count()


def voc_box_to_yolo(
    xmin: float,
    ymin: float,
    xmax: float,
    ymax: float,
    img_width: int,
    img_height: int,
    class_id: int,
) -> YoloBox:
    """Validate Pascal VOC coordinates and convert to normalized YOLO format."""
    if img_width <= 0 or img_height <= 0:
        raise ValueError(f"Invalid image dimensions: {img_width}x{img_height}")
    if xmin < 0 or ymin < 0 or xmax > img_width or ymax > img_height:
        raise ValueError(
            f"Bounding box ({xmin}, {ymin}, {xmax}, {ymax}) outside image {img_width}x{img_height}"
        )
    if xmax <= xmin or ymax <= ymin:
        raise ValueError(
            f"Non-positive bounding box ({xmin}, {ymin}, {xmax}, {ymax})"
        )

    x_center = ((xmin + xmax) / 2.0) / img_width
    y_center = ((ymin + ymax) / 2.0) / img_height
    box_w = (xmax - xmin) / img_width
    box_h = (ymax - ymin) / img_height

    if not (0.0 <= x_center <= 1.0 and 0.0 <= y_center <= 1.0):
        raise ValueError("Normalized center outside [0, 1]")
    if not (0.0 < box_w <= 1.0 and 0.0 < box_h <= 1.0):
        raise ValueError("Normalized width/height outside (0, 1]")

    return YoloBox(
        class_id=class_id,
        x_center=x_center,
        y_center=y_center,
        width=box_w,
        height=box_h,
    )


def parse_voc_xml(
    xml_path: Path,
    actual_width: int,
    actual_height: int,
    class_map: dict[str, int] = RDD_CLASS_MAP,
) -> tuple[list[YoloBox] | None, list[str]]:
    """Parse one VOC XML file with cross-checked size and safe non-target filtering.

    Returns (boxes, non_target_labels). If non_target_labels is non-empty, boxes is None
    so the caller excludes the image rather than silently leaving objects unlabeled.
    """
    tree = ET.parse(xml_path)
    root = tree.getroot()

    size_el = root.find("size")
    if size_el is None:
        raise ValueError(f"Missing <size> in {xml_path}")
    xml_w = int(float(size_el.findtext("width", default="0")))
    xml_h = int(float(size_el.findtext("height", default="0")))
    if (xml_w, xml_h) != (actual_width, actual_height):
        raise ValueError(
            f"Dimension mismatch in {xml_path}: XML=({xml_w},{xml_h}) vs image=({actual_width},{actual_height})"
        )

    objects = root.findall("object")
    parsed_boxes: list[YoloBox] = []
    non_target: list[str] = []

    for obj in objects:
        name = (obj.findtext("name") or "").strip()
        if name not in class_map:
            non_target.append(name or "<empty>")
            continue
        bnd = obj.find("bndbox")
        if bnd is None:
            raise ValueError(f"Missing <bndbox> in {xml_path}")
        xmin = float(bnd.findtext("xmin", default="-1"))
        ymin = float(bnd.findtext("ymin", default="-1"))
        xmax = float(bnd.findtext("xmax", default="-1"))
        ymax = float(bnd.findtext("ymax", default="-1"))
        parsed_boxes.append(
            voc_box_to_yolo(
                xmin, ymin, xmax, ymax, actual_width, actual_height, class_map[name]
            )
        )

    if non_target:
        return None, non_target
    return parsed_boxes, []


def _find_image_for_stem(images_dir: Path, stem: str) -> Path | None:
    for ext in SUPPORTED_IMAGE_EXTS:
        candidate = images_dir / f"{stem}{ext}"
        if candidate.exists():
            return candidate
    return None


def collect_country_records(
    extracted_root: Path,
    countries: list[str],
    class_map: dict[str, int] = RDD_CLASS_MAP,
    road_roi_dhash: bool = False,
) -> tuple[list[ImageRecord], dict]:
    """Read and validate images + XMLs across selected RDD2022 country subsets."""
    records: list[ImageRecord] = []
    excluded_non_target: dict[str, int] = Counter()
    excluded_images_count = 0
    missing_pairs = 0
    invalid_files: list[str] = []
    source_totals: dict[str, dict[str, int]] = {}

    for country in countries:
        train_dir = extracted_root / country / "train"
        images_dir = train_dir / "images"
        xmls_dir = train_dir / "annotations" / "xmls"
        if not images_dir.is_dir() or not xmls_dir.is_dir():
            raise FileNotFoundError(
                f"Expected train/images and train/annotations/xmls under {train_dir}"
            )

        xml_files = sorted(xmls_dir.glob("*.xml"))
        img_files = [
            p for p in sorted(images_dir.iterdir()) if p.suffix.lower() in SUPPORTED_IMAGE_EXTS
        ]
        c_kept = 0
        c_excl = 0
        c_empty = 0

        for xml_path in xml_files:
            stem = xml_path.stem
            img_path = _find_image_for_stem(images_dir, stem)
            if img_path is None:
                missing_pairs += 1
                continue
            try:
                with Image.open(img_path) as im:
                    actual_w, actual_h = im.size
                boxes, non_target = parse_voc_xml(
                    xml_path, actual_w, actual_h, class_map=class_map
                )
            except Exception as exc:
                invalid_files.append(f"{xml_path.name}: {exc}")
                continue

            if boxes is None:
                excluded_images_count += 1
                c_excl += 1
                for lbl in non_target:
                    excluded_non_target[lbl] += 1
                continue

            if not boxes:
                c_empty += 1

            records.append(
                ImageRecord(
                    country=country,
                    stem=stem,
                    image_path=img_path,
                    xml_path=xml_path,
                    width=actual_w,
                    height=actual_h,
                    boxes=boxes,
                    sha256=compute_sha256(img_path),
                    dhash=compute_dhash(img_path, road_roi_only=road_roi_dhash),
                )
            )
            c_kept += 1

        source_totals[country] = {
            "raw_images": len(img_files),
            "raw_xmls": len(xml_files),
            "kept_images": c_kept,
            "empty_clean_images": c_empty,
            "excluded_non_target_images": c_excl,
        }

    audit = {
        "source_totals": source_totals,
        "excluded_non_target_images": excluded_images_count,
        "excluded_non_target_label_counts": dict(excluded_non_target),
        "missing_image_for_xml": missing_pairs,
        "invalid_files": invalid_files,
    }
    return records, audit


def assign_near_duplicate_groups(
    records: list[ImageRecord],
    dhash_threshold: int = DEFAULT_DHASH_THRESHOLD,
) -> dict[str, int]:
    """Group exact SHA-256 duplicates and near-duplicate dHash images via Union-Find.

    Uses 7-band pigeonhole indexing on 64-bit dHash so any pair within Hamming
    distance <= 6 is guaranteed to share at least one band bucket.
    """
    n = len(records)
    parent = list(range(n))

    def find(x: int) -> int:
        while parent[x] != x:
            parent[x] = parent[parent[x]]
            x = parent[x]
        return x

    def union(a: int, b: int) -> None:
        ra, rb = find(a), find(b)
        if ra != rb:
            if ra < rb:
                parent[rb] = ra
            else:
                parent[ra] = rb

    sha_buckets: dict[str, list[int]] = defaultdict(list)
    for idx, rec in enumerate(records):
        sha_buckets[rec.sha256].append(idx)
    exact_dup_pairs = 0
    for idxs in sha_buckets.values():
        if len(idxs) > 1:
            for j in idxs[1:]:
                union(idxs[0], j)
                exact_dup_pairs += 1

    # 7 bands cover 64 bits (9*6 + 10 bits). By pigeonhole principle, <= 6 bit diffs
    # must match identically on at least one band.
    bands = [(i * 9, (i + 1) * 9 if i < 6 else 64) for i in range(7)]
    band_tables: list[dict[int, list[int]]] = [defaultdict(list) for _ in range(7)]
    near_dup_edges = 0

    for idx, rec in enumerate(records):
        candidates: set[int] = set()
        for b_idx, (lo, hi) in enumerate(bands):
            mask = (1 << (hi - lo)) - 1
            key = (rec.dhash >> lo) & mask
            candidates.update(band_tables[b_idx][key])
            band_tables[b_idx][key].append(idx)

        for cand in candidates:
            if hamming_distance(rec.dhash, records[cand].dhash) <= dhash_threshold:
                if find(idx) != find(cand):
                    near_dup_edges += 1
                union(idx, cand)

    root_to_gid: dict[int, str] = {}
    for idx, rec in enumerate(records):
        r = find(idx)
        if r not in root_to_gid:
            root_to_gid[r] = f"grp_{len(root_to_gid):06d}"
        rec.group_id = root_to_gid[r]

    return {
        "total_groups": len(root_to_gid),
        "multi_image_groups": sum(
            1 for c in Counter(r.group_id for r in records).values() if c > 1
        ),
        "exact_duplicate_links": exact_dup_pairs,
        "near_duplicate_links": near_dup_edges,
        "dhash_threshold": dhash_threshold,
    }


def _group_stratum(group_records: list[ImageRecord], class_freq: Counter[int]) -> str:
    """Assign each group a stratum by (country_set, rarest_present_class_or_empty)."""
    countries = "+".join(sorted({r.country for r in group_records}))
    present_classes = {b.class_id for r in group_records for b in r.boxes}
    if not present_classes:
        return f"{countries}::empty"
    rarest = min(present_classes, key=lambda cid: (class_freq[cid], cid))
    return f"{countries}::{ID_TO_CLASS[rarest]}"


def grouped_stratified_split(
    records: list[ImageRecord],
    ratios: tuple[float, float, float] = DEFAULT_SPLIT_RATIOS,
    seed: int = DEFAULT_RANDOM_SEED,
) -> dict[str, list[ImageRecord]]:
    """Split records into train/val/test preserving groups and stratifying rare classes."""
    if abs(sum(ratios) - 1.0) > 1e-6:
        raise ValueError(f"Split ratios must sum to 1.0, got {ratios}")

    class_freq: Counter[int] = Counter(b.class_id for r in records for b in r.boxes)
    groups: dict[str, list[ImageRecord]] = defaultdict(list)
    for rec in records:
        groups[rec.group_id].append(rec)

    strata: dict[str, list[list[ImageRecord]]] = defaultdict(list)
    for gid in sorted(groups):
        grp = sorted(groups[gid], key=lambda r: (r.country, r.stem))
        strata[_group_stratum(grp, class_freq)].append(grp)

    rng = random.Random(seed)
    splits: dict[str, list[ImageRecord]] = {"train": [], "val": [], "test": []}
    train_r, val_r, _ = ratios

    for stratum in sorted(strata):
        grp_list = strata[stratum]
        rng.shuffle(grp_list)
        n_total = len(grp_list)
        if n_total == 1:
            splits["train"].extend(grp_list[0])
            continue
        if n_total == 2:
            splits["train"].extend(grp_list[0])
            splits["val"].extend(grp_list[1])
            continue

        n_train = max(1, int(round(n_total * train_r)))
        n_val = max(1, int(round(n_total * val_r)))
        if n_train + n_val >= n_total:
            n_val = max(1, (n_total - 1) // 2)
            n_train = max(1, n_total - 2 * n_val)
        n_test = n_total - n_train - n_val
        if n_test == 0 and n_train > 1:
            n_train -= 1
            n_test = 1

        for grp in grp_list[:n_train]:
            splits["train"].extend(grp)
        for grp in grp_list[n_train : n_train + n_val]:
            splits["val"].extend(grp)
        for grp in grp_list[n_train + n_val :]:
            splits["test"].extend(grp)

    return splits


def verify_split_leakage(
    splits: dict[str, list[ImageRecord]],
    dhash_threshold: int = DEFAULT_DHASH_THRESHOLD,
) -> dict[str, int]:
    """Verify zero cross-split exact hashes, group IDs, or near-duplicate dHash pairs."""
    split_names = ("train", "val", "test")
    cross_group = 0
    cross_sha = 0
    seen_groups: dict[str, str] = {}
    seen_sha: dict[str, str] = {}
    for sp in split_names:
        for r in splits[sp]:
            if r.group_id in seen_groups and seen_groups[r.group_id] != sp:
                cross_group += 1
            seen_groups[r.group_id] = sp
            if r.sha256 in seen_sha and seen_sha[r.sha256] != sp:
                cross_sha += 1
            seen_sha[r.sha256] = sp

    # Cross-split near-duplicate check via 7-band pigeonhole index
    bands = [(i * 9, (i + 1) * 9 if i < 6 else 64) for i in range(7)]
    band_tables: list[dict[int, list[tuple[str, int]]]] = [
        defaultdict(list) for _ in range(7)
    ]
    cross_near_dup = 0
    for sp in split_names:
        for r in splits[sp]:
            for b_idx, (lo, hi) in enumerate(bands):
                key = (r.dhash >> lo) & ((1 << (hi - lo)) - 1)
                for other_sp, other_dh in band_tables[b_idx][key]:
                    if other_sp != sp and hamming_distance(r.dhash, other_dh) <= dhash_threshold:
                        cross_near_dup += 1
                        break
            for b_idx, (lo, hi) in enumerate(bands):
                key = (r.dhash >> lo) & ((1 << (hi - lo)) - 1)
                band_tables[b_idx][key].append((sp, r.dhash))

    return {
        "cross_split_group_overlap": cross_group,
        "cross_split_exact_sha256_overlap": cross_sha,
        "cross_split_near_duplicate_pairs": cross_near_dup,
    }


def _reset_dir(path: Path) -> None:
    if path.exists():
        shutil.rmtree(path)
    path.mkdir(parents=True, exist_ok=True)


def write_yolo_dataset(
    splits: dict[str, list[ImageRecord]],
    output_dir: Path,
    audit: dict,
    group_stats: dict,
    leakage_stats: dict,
    seed: int,
    ratios: tuple[float, float, float],
) -> dict:
    """Write idempotent YOLO directory layout, dataset.yaml, manifest CSV, and summary JSON."""
    output_dir.mkdir(parents=True, exist_ok=True)
    manifest_rows: list[list[str]] = []
    split_summary: dict[str, dict] = {}

    for split_name in ("train", "val", "test"):
        img_out_dir = output_dir / "images" / split_name
        lbl_out_dir = output_dir / "labels" / split_name
        _reset_dir(img_out_dir)
        _reset_dir(lbl_out_dir)

        class_counts: Counter[str] = Counter()
        empty_count = 0
        recs = sorted(splits[split_name], key=lambda r: (r.country, r.stem))

        for rec in recs:
            out_img = img_out_dir / rec.image_path.name
            out_lbl = lbl_out_dir / f"{rec.stem}.txt"
            shutil.copy2(rec.image_path, out_img)
            lines = [box.to_line() for box in rec.boxes]
            out_lbl.write_text("\n".join(lines) + ("\n" if lines else ""), encoding="utf-8")

            if not rec.boxes:
                empty_count += 1
            for b in rec.boxes:
                class_counts[ID_TO_CLASS[b.class_id]] += 1

            manifest_rows.append(
                [
                    split_name,
                    rec.country,
                    rec.stem,
                    rec.group_id,
                    str(len(rec.boxes)),
                    ",".join(sorted({ID_TO_CLASS[b.class_id] for b in rec.boxes})),
                    rec.sha256,
                    f"{rec.dhash:016x}",
                ]
            )

        split_summary[split_name] = {
            "images": len(recs),
            "annotated_images": len(recs) - empty_count,
            "empty_clean_images": empty_count,
            "total_boxes": sum(class_counts.values()),
            "class_boxes": {lbl: class_counts.get(lbl, 0) for lbl in RDD_CLASS_MAP},
        }

    manifest_path = output_dir / "split_manifest.csv"
    with manifest_path.open("w", newline="", encoding="utf-8") as f:
        writer = csv.writer(f)
        writer.writerow(
            [
                "split",
                "country",
                "stem",
                "group_id",
                "box_count",
                "classes",
                "sha256",
                "dhash_hex",
            ]
        )
        writer.writerows(manifest_rows)

    yaml_payload = {
        "path": str(output_dir.resolve()),
        "train": "images/train",
        "val": "images/val",
        "test": "images/test",
        "names": {idx: label for label, idx in RDD_CLASS_MAP.items()},
        "class_descriptions": CLASS_DESCRIPTIONS,
    }
    (output_dir / "dataset.yaml").write_text(
        yaml.safe_dump(yaml_payload, sort_keys=False), encoding="utf-8"
    )

    countries_label = ", ".join(sorted({r.country for recs in splits.values() for r in recs})) or "selected"
    summary = {
        "seed": seed,
        "target_ratios": {"train": ratios[0], "val": ratios[1], "test": ratios[2]},
        "class_map": RDD_CLASS_MAP,
        "audit": audit,
        "grouping": group_stats,
        "leakage_checks": leakage_stats,
        "split_method_limitation": (
            f"RDD2022 {countries_label} filenames (Country_NNNNNN.jpg) do not provide "
            "explicit drive/video sequence IDs. Splitting groups exact SHA-256 duplicates "
            "and perceptual dHash near-duplicates, rather than claiming a guaranteed "
            "sequence-level leakage-free split."
        ),
        "splits": split_summary,
    }
    (output_dir / "dataset_summary.json").write_text(
        json.dumps(summary, indent=2), encoding="utf-8"
    )
    return summary


def generate_preview_gallery(
    splits: dict[str, list[ImageRecord]],
    preview_dir: Path,
    samples_per_split: int = 6,
    seed: int = DEFAULT_RANDOM_SEED,
) -> list[Path]:
    """Render ground-truth bounding box overlays from each split for visual QA."""
    _reset_dir(preview_dir)
    rng = random.Random(seed)
    colors = {
        0: (0, 200, 255),   # D00 yellow-orange
        1: (255, 180, 0),   # D10 blue-cyan
        2: (0, 220, 0),     # D20 green
        3: (0, 60, 255),    # D40 red
    }
    written: list[Path] = []

    for split_name in ("train", "val", "test"):
        split_out = preview_dir / split_name
        split_out.mkdir(parents=True, exist_ok=True)
        recs = splits[split_name]
        annotated = [r for r in recs if r.boxes]
        empty = [r for r in recs if not r.boxes]

        chosen: list[ImageRecord] = []
        # Include at least one example of each class if available in split
        for cid in sorted(ID_TO_CLASS):
            with_cid = [r for r in annotated if any(b.class_id == cid for b in r.boxes) and r not in chosen]
            if with_cid:
                chosen.append(rng.choice(with_cid))
        remaining = [r for r in annotated if r not in chosen]
        rng.shuffle(remaining)
        while len(chosen) < max(1, samples_per_split - 1) and remaining:
            chosen.append(remaining.pop())
        if empty and len(chosen) < samples_per_split:
            chosen.append(rng.choice(empty))

        for rec in chosen[:samples_per_split]:
            img = cv2.imread(str(rec.image_path))
            if img is None:
                continue
            h, w = img.shape[:2]
            for box in rec.boxes:
                x1 = int(round((box.x_center - box.width / 2.0) * w))
                y1 = int(round((box.y_center - box.height / 2.0) * h))
                x2 = int(round((box.x_center + box.width / 2.0) * w))
                y2 = int(round((box.y_center + box.height / 2.0) * h))
                col = colors.get(box.class_id, (255, 255, 255))
                cv2.rectangle(img, (x1, y1), (x2, y2), col, 2)
                label = ID_TO_CLASS[box.class_id]
                cv2.putText(
                    img,
                    label,
                    (x1, max(18, y1 - 6)),
                    cv2.FONT_HERSHEY_SIMPLEX,
                    0.6,
                    col,
                    2,
                    cv2.LINE_AA,
                )
            if not rec.boxes:
                cv2.putText(
                    img,
                    "EMPTY_CLEAN (0 boxes)",
                    (12, 28),
                    cv2.FONT_HERSHEY_SIMPLEX,
                    0.7,
                    (200, 200, 200),
                    2,
                    cv2.LINE_AA,
                )
            out_path = split_out / f"{rec.stem}_preview.jpg"
            cv2.imwrite(str(out_path), img)
            written.append(out_path)

    return written


def _cap_train_empty_records(
    splits: dict[str, list[ImageRecord]],
    max_train_empty_ratio: float | None,
    seed: int,
) -> dict[str, int] | None:
    """Optionally downsample empty-background images in train only to reduce imbalance."""
    if max_train_empty_ratio is None:
        return None
    if not 0.0 <= max_train_empty_ratio < 1.0:
        raise ValueError(
            f"max_train_empty_ratio must be in [0.0, 1.0), got {max_train_empty_ratio}"
        )
    train_recs = splits["train"]
    annotated = [r for r in train_recs if r.boxes]
    empty = [r for r in train_recs if not r.boxes]
    max_empty = int(round(len(annotated) * max_train_empty_ratio / (1.0 - max_train_empty_ratio)))
    if len(empty) <= max_empty:
        return {
            "max_train_empty_ratio": max_train_empty_ratio,
            "original_train_empty": len(empty),
            "kept_train_empty": len(empty),
        }
    rng = random.Random(seed)
    empty_sorted = sorted(empty, key=lambda r: (r.country, r.stem))
    rng.shuffle(empty_sorted)
    kept_empty = empty_sorted[:max_empty]
    splits["train"] = annotated + kept_empty
    return {
        "max_train_empty_ratio": max_train_empty_ratio,
        "original_train_empty": len(empty),
        "kept_train_empty": len(kept_empty),
    }


def build_yolo_dataset(
    countries: list[str],
    paths: DatasetPaths | None = None,
    output_dir: Path | None = None,
    preview_dir: Path = PREVIEW_OUTPUT_DIR,
    seed: int = DEFAULT_RANDOM_SEED,
    ratios: tuple[float, float, float] = DEFAULT_SPLIT_RATIOS,
    dhash_threshold: int = DEFAULT_DHASH_THRESHOLD,
    max_train_empty_ratio: float | None = None,
    skip_invalid_files: bool = False,
) -> dict:
    """End-to-end idempotent Phase 1 pipeline: validate, filter, group, split, export."""
    paths = paths or DatasetPaths()
    target_dir = output_dir or paths.yolo_dataset_dir
    records, audit = collect_country_records(paths.raw_extracted_dir, countries)
    if audit["invalid_files"] and not skip_invalid_files:
        raise RuntimeError(f"Found invalid annotations/images: {audit['invalid_files'][:5]}")

    group_stats = assign_near_duplicate_groups(records, dhash_threshold=dhash_threshold)
    splits = grouped_stratified_split(records, ratios=ratios, seed=seed)
    train_balance = _cap_train_empty_records(
        splits=splits,
        max_train_empty_ratio=max_train_empty_ratio,
        seed=seed,
    )
    leakage_stats = verify_split_leakage(splits, dhash_threshold=dhash_threshold)
    summary = write_yolo_dataset(
        splits=splits,
        output_dir=target_dir,
        audit=audit,
        group_stats=group_stats,
        leakage_stats=leakage_stats,
        seed=seed,
        ratios=ratios,
    )
    if train_balance is not None:
        summary["train_empty_capping"] = train_balance
        (target_dir / "dataset_summary.json").write_text(
            json.dumps(summary, indent=2), encoding="utf-8"
        )
    previews = generate_preview_gallery(splits, preview_dir=preview_dir, seed=seed)
    summary["preview_gallery_count"] = len(previews)
    summary["preview_gallery_dir"] = str(preview_dir)
    return summary


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Convert validated RDD2022 VOC XMLs to YOLO train/val/test splits."
    )
    parser.add_argument(
        "--countries",
        nargs="+",
        default=["India", "Czech"],
        help="Extracted country folders to include (default: India Czech)",
    )
    parser.add_argument("--seed", type=int, default=DEFAULT_RANDOM_SEED)
    parser.add_argument("--dhash-threshold", type=int, default=DEFAULT_DHASH_THRESHOLD)
    parser.add_argument(
        "--output-dir",
        type=Path,
        default=None,
        help="Optional custom output directory (defaults to DatasetPaths.yolo_dataset_dir)",
    )
    parser.add_argument(
        "--max-train-empty-ratio",
        type=float,
        default=None,
        help="Optional max share of empty-background images in train (e.g. 0.20)",
    )
    parser.add_argument(
        "--skip-invalid-files",
        action="store_true",
        help="Skip individual XML/image pairs that fail strict validation instead of aborting",
    )
    args = parser.parse_args()

    summary = build_yolo_dataset(
        countries=args.countries,
        output_dir=args.output_dir,
        seed=args.seed,
        dhash_threshold=args.dhash_threshold,
        max_train_empty_ratio=args.max_train_empty_ratio,
        skip_invalid_files=args.skip_invalid_files,
    )
    print(json.dumps(summary, indent=2))


if __name__ == "__main__":
    main()
