"""Package the prepared YOLO dataset into a Kaggle-ready zip archive."""

from __future__ import annotations

import argparse
import zipfile
from pathlib import Path

import yaml

from computer_vision.config import CLASS_DESCRIPTIONS, RDD_CLASS_MAP, DatasetPaths


def package_yolo_dataset_for_kaggle(
    paths: DatasetPaths | None = None,
    source_dir: Path | None = None,
    output_zip: Path | None = None,
    kaggle_dataset_slug: str = "smartroad-rdd2022-yolo",
) -> Path:
    """Create a self-contained zip of rdd2022_yolo with a Kaggle-ready dataset.yaml."""
    paths = paths or DatasetPaths()
    src_dir = source_dir or paths.yolo_dataset_dir
    if not (src_dir / "dataset.yaml").exists():
        raise FileNotFoundError(
            f"Prepared YOLO dataset not found at {src_dir}. Run rdd_converter first."
        )

    out_path = output_zip or (paths.data_root / "exports" / f"{kaggle_dataset_slug}.zip")
    out_path.parent.mkdir(parents=True, exist_ok=True)

    kaggle_yaml = yaml.safe_dump(
        {
            "path": f"/kaggle/input/{kaggle_dataset_slug}",
            "train": "images/train",
            "val": "images/val",
            "test": "images/test",
            "names": {idx: label for label, idx in RDD_CLASS_MAP.items()},
            "class_descriptions": CLASS_DESCRIPTIONS,
        },
        sort_keys=False,
    )

    with zipfile.ZipFile(out_path, "w", compression=zipfile.ZIP_STORED) as zf:
        for file_path in sorted(src_dir.rglob("*")):
            if not file_path.is_file():
                continue
            rel = file_path.relative_to(src_dir)
            if rel.as_posix() == "dataset.yaml":
                zf.writestr("dataset.yaml", kaggle_yaml)
                zf.writestr("dataset_local_backup.yaml", file_path.read_text(encoding="utf-8"))
            else:
                zf.write(file_path, arcname=rel.as_posix())

    return out_path


def main() -> None:
    parser = argparse.ArgumentParser(description="Package prepared YOLO dataset for Kaggle upload.")
    parser.add_argument("--slug", default="smartroad-rdd2022-yolo", help="Kaggle dataset slug")
    parser.add_argument("--src", type=Path, default=None, help="Optional source YOLO dataset folder")
    parser.add_argument("--out", type=Path, default=None, help="Optional output zip path")
    args = parser.parse_args()
    zip_path = package_yolo_dataset_for_kaggle(
        source_dir=args.src,
        output_zip=args.out,
        kaggle_dataset_slug=args.slug,
    )
    print(f"Packaged Kaggle dataset zip: {zip_path}")


if __name__ == "__main__":
    main()
