"""Central configuration for SmartRoad AI vision dataset, labels, and paths."""

from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path

REPO_ROOT: Path = Path(__file__).resolve().parent.parent

# Keep raw/processed image datasets outside OneDrive by default to avoid sync locks.
DEFAULT_DATA_ROOT: Path = Path(
    os.environ.get("SMARTROAD_DATA_DIR", str(Path.home() / "SmartRoad_data"))
)

PREVIEW_OUTPUT_DIR: Path = REPO_ROOT / "outputs" / "phase1_preview"

# Canonical 4-class RDD2022 mapping (PROJECT_SPEC.md §5 & DATASET_AND_VISION.md §2).
# Every conversion, training, inference, UI, and report module must reuse this mapping.
RDD_CLASS_MAP: dict[str, int] = {
    "D00": 0,
    "D10": 1,
    "D20": 2,
    "D40": 3,
}

ID_TO_CLASS: dict[int, str] = {idx: label for label, idx in RDD_CLASS_MAP.items()}

CLASS_DESCRIPTIONS: dict[str, str] = {
    "D00": "Longitudinal crack",
    "D10": "Transverse crack",
    "D20": "Alligator crack",
    "D40": "Pothole",
}

# Official RDD2022 Figshare archive provenance.
FIGSHARE_ARTICLE_ID: int = 21431547
FIGSHARE_DOI: str = "10.6084/m9.figshare.21431547"
FIGSHARE_ZIP_URL: str = "https://ndownloader.figshare.com/files/38030910"
FIGSHARE_ZIP_SIZE: int = 13_264_172_619
DATASET_LICENSE: str = "CC BY 4.0 (Figshare record 21431547); check sekilab/RoadDamageDetector for citation terms"
DATASET_CITATION: str = (
    "Arya, D., Maeda, H., Ghosh, S. K., Toshniwal, D., & Sekimoto, Y. (2024). "
    "RDD2022: A multi-national image dataset for automatic road damage detection. "
    "Geoscience Data Journal, 11(4), 846-862."
)

SUPPORTED_COUNTRY_ZIPS: tuple[str, ...] = (
    "China_Drone",
    "China_MotorBike",
    "Czech",
    "India",
    "Japan",
    "Norway",
    "United_States",
)


@dataclass(frozen=True)
class DatasetPaths:
    """Resolved filesystem paths for raw downloads and prepared YOLO datasets."""

    data_root: Path = DEFAULT_DATA_ROOT

    @property
    def raw_archives_dir(self) -> Path:
        return self.data_root / "raw" / "archives"

    @property
    def raw_extracted_dir(self) -> Path:
        return self.data_root / "raw" / "extracted"

    @property
    def yolo_dataset_dir(self) -> Path:
        return self.data_root / "processed" / "rdd2022_yolo"

    @property
    def provenance_file(self) -> Path:
        return self.data_root / "raw" / "data_provenance.json"


DEFAULT_SPLIT_RATIOS: tuple[float, float, float] = (0.70, 0.15, 0.15)
DEFAULT_RANDOM_SEED: int = 42
