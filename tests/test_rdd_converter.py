"""Unit tests for Phase 1 RDD2022 conversion, safe filtering, grouping, and idempotency."""

from __future__ import annotations

import xml.etree.ElementTree as ET
from pathlib import Path

import pytest
from PIL import Image

from computer_vision.config import RDD_CLASS_MAP, DatasetPaths
from computer_vision.rdd_converter import (
    build_yolo_dataset,
    parse_voc_xml,
    voc_box_to_yolo,
)


def _write_dummy_image(path: Path, size: tuple[int, int] = (100, 100), color: tuple[int, int, int] = (50, 50, 50)) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    img = Image.new("RGB", size, color=color)
    img.save(path, format="JPEG")


def _write_voc_xml(path: Path, width: int, height: int, objects: list[tuple[str, int, int, int, int]]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    ann = ET.Element("annotation")
    sz = ET.SubElement(ann, "size")
    ET.SubElement(sz, "width").text = str(width)
    ET.SubElement(sz, "height").text = str(height)
    for name, xmin, ymin, xmax, ymax in objects:
        obj = ET.SubElement(ann, "object")
        ET.SubElement(obj, "name").text = name
        bb = ET.SubElement(obj, "bndbox")
        ET.SubElement(bb, "xmin").text = str(xmin)
        ET.SubElement(bb, "ymin").text = str(ymin)
        ET.SubElement(bb, "xmax").text = str(xmax)
        ET.SubElement(bb, "ymax").text = str(ymax)
    ET.ElementTree(ann).write(path, encoding="utf-8")


def test_canonical_class_map() -> None:
    assert RDD_CLASS_MAP == {"D00": 0, "D10": 1, "D20": 2, "D40": 3}


def test_voc_box_to_yolo_valid_and_bounds() -> None:
    box = voc_box_to_yolo(20, 40, 60, 80, img_width=100, img_height=200, class_id=3)
    assert box.class_id == 3
    assert box.x_center == pytest.approx(0.40)
    assert box.y_center == pytest.approx(0.30)
    assert box.width == pytest.approx(0.40)
    assert box.height == pytest.approx(0.20)

    with pytest.raises(ValueError):
        voc_box_to_yolo(50, 10, 50, 40, 100, 100, 0)
    with pytest.raises(ValueError):
        voc_box_to_yolo(0, 0, 105, 50, 100, 100, 0)


def test_parse_voc_xml_excludes_non_target_labels(tmp_path: Path) -> None:
    xml_mixed = tmp_path / "mixed.xml"
    _write_voc_xml(xml_mixed, 100, 100, [("D40", 10, 10, 40, 40), ("D44", 50, 50, 80, 80)])
    boxes, non_target = parse_voc_xml(xml_mixed, 100, 100)
    assert boxes is None
    assert non_target == ["D44"]

    xml_empty = tmp_path / "empty.xml"
    _write_voc_xml(xml_empty, 100, 100, [])
    boxes_empty, non_target_empty = parse_voc_xml(xml_empty, 100, 100)
    assert boxes_empty == []
    assert non_target_empty == []


def test_build_yolo_dataset_grouped_and_idempotent(tmp_path: Path) -> None:
    paths = DatasetPaths(data_root=tmp_path)
    img_dir = paths.raw_extracted_dir / "India" / "train" / "images"
    xml_dir = paths.raw_extracted_dir / "India" / "train" / "annotations" / "xmls"

    # Create 10 distinct images + 1 exact duplicate + 1 non-target excluded image
    for i in range(10):
        stem = f"India_{i:06d}"
        _write_dummy_image(img_dir / f"{stem}.jpg", size=(100, 100), color=(i * 20, 40, 80))
        label = ("D00", "D10", "D20", "D40")[i % 4]
        objs = [(label, 10, 10, 50, 50)] if i < 8 else []
        _write_voc_xml(xml_dir / f"{stem}.xml", 100, 100, objs)

    # Exact duplicate of India_000000 must stay in same split
    _write_dummy_image(img_dir / "India_000099.jpg", size=(100, 100), color=(0, 40, 80))
    _write_voc_xml(xml_dir / "India_000099.xml", 100, 100, [("D00", 10, 10, 50, 50)])

    # Non-target label image must be excluded cleanly
    _write_dummy_image(img_dir / "India_000100.jpg", size=(100, 100), color=(250, 250, 250))
    _write_voc_xml(xml_dir / "India_000100.xml", 100, 100, [("D44", 10, 10, 50, 50)])

    preview_dir = tmp_path / "preview"
    s1 = build_yolo_dataset(["India"], paths=paths, preview_dir=preview_dir, seed=42)
    s2 = build_yolo_dataset(["India"], paths=paths, preview_dir=preview_dir, seed=42)

    assert s1["audit"]["excluded_non_target_images"] == 1
    assert s1["leakage_checks"]["cross_split_group_overlap"] == 0
    assert s1["leakage_checks"]["cross_split_exact_sha256_overlap"] == 0
    assert sum(v["images"] for v in s1["splits"].values()) == 11
    assert s1["splits"] == s2["splits"]
    assert (paths.yolo_dataset_dir / "dataset.yaml").exists()
    assert (paths.yolo_dataset_dir / "split_manifest.csv").exists()

    # Verify max_train_empty_ratio caps train empty images cleanly
    capped_dir = tmp_path / "yolo_capped"
    s_cap = build_yolo_dataset(
        ["India"],
        paths=paths,
        output_dir=capped_dir,
        preview_dir=preview_dir,
        seed=42,
        max_train_empty_ratio=0.0,
    )
    assert s_cap["splits"]["train"]["empty_clean_images"] == 0
    assert s_cap["splits"]["train"]["total_boxes"] == s1["splits"]["train"]["total_boxes"]
