"""Parameterized SQLite persistence for inspections, predictions, HITL reviews, VLM, and RAG."""

from __future__ import annotations

import io
import json
import math
import os
import sqlite3
import zipfile
from contextlib import contextmanager
from pathlib import Path
from typing import Iterable, Iterator

import yaml
from PIL import Image, ImageOps

from computer_vision.config import CLASS_DESCRIPTIONS, RDD_CLASS_MAP, REPO_ROOT
from computer_vision.detector import Detection
from inspection.models import (
    DEFAULT_RATE_CARD,
    VALID_MEDIA_TYPES,
    GuidanceRecord,
    InspectionRecord,
    ManualObservationRecord,
    PredictionRecord,
    effective_confirmed_class,
    normalize_spot_key,
    utc_now_iso,
    validate_damage_class,
    validate_depth_band,
    validate_repair_status,
    validate_review_status,
    validate_user_role,
)

DEFAULT_DB_PATH: Path = Path(os.environ.get("SMARTROAD_DB_PATH", str(REPO_ROOT / "data" / "smartroad.db")))

SCHEMA_SQL = """
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS inspections (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    media_type TEXT NOT NULL CHECK (media_type IN ('image', 'video')),
    file_path TEXT NOT NULL,
    created_at TEXT NOT NULL,
    inspector_note TEXT NOT NULL DEFAULT '',
    quality_json TEXT NOT NULL DEFAULT '{}',
    inference_meta_json TEXT NOT NULL DEFAULT '{}'
);

CREATE TABLE IF NOT EXISTS predictions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    inspection_id INTEGER NOT NULL,
    class_id INTEGER NOT NULL,
    class_name TEXT NOT NULL,
    confidence REAL NOT NULL,
    xmin REAL NOT NULL,
    ymin REAL NOT NULL,
    xmax REAL NOT NULL,
    ymax REAL NOT NULL,
    timestamp_sec REAL,
    frame_index INTEGER,
    model_name TEXT NOT NULL,
    model_version TEXT NOT NULL,
    evidence_path TEXT,
    track_id INTEGER,
    calibrated_precision REAL,
    reliability_tier TEXT,
    FOREIGN KEY (inspection_id) REFERENCES inspections(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS reviews (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    prediction_id INTEGER NOT NULL UNIQUE,
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'confirmed', 'rejected', 'uncertain')),
    reviewer_note TEXT NOT NULL DEFAULT '',
    updated_at TEXT NOT NULL,
    corrected_class_name TEXT,
    FOREIGN KEY (prediction_id) REFERENCES predictions(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS manual_observations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    inspection_id INTEGER NOT NULL,
    class_id INTEGER NOT NULL,
    class_name TEXT NOT NULL,
    xmin REAL NOT NULL,
    ymin REAL NOT NULL,
    xmax REAL NOT NULL,
    ymax REAL NOT NULL,
    timestamp_sec REAL,
    frame_index INTEGER,
    note TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    FOREIGN KEY (inspection_id) REFERENCES inspections(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS guidance_history (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    inspection_id INTEGER,
    question TEXT NOT NULL,
    answer TEXT NOT NULL,
    abstained INTEGER NOT NULL DEFAULT 0,
    citations_json TEXT NOT NULL,
    created_at TEXT NOT NULL,
    max_retrieval_score REAL,
    provider_used TEXT NOT NULL DEFAULT '',
    mode TEXT NOT NULL DEFAULT 'qa',
    grounding_verified INTEGER NOT NULL DEFAULT 1,
    FOREIGN KEY (inspection_id) REFERENCES inspections(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS vlm_verifications (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    inspection_id INTEGER NOT NULL,
    provider_used TEXT NOT NULL,
    result_json TEXT NOT NULL,
    created_at TEXT NOT NULL,
    FOREIGN KEY (inspection_id) REFERENCES inspections(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS municipal_settings (
    key TEXT PRIMARY KEY,
    value_json TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    full_name TEXT NOT NULL,
    contact_id TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'citizen' CHECK (role IN ('citizen', 'municipal_officer', 'field_crew')),
    ward_code TEXT NOT NULL DEFAULT '',
    trust_score REAL NOT NULL DEFAULT 1.0,
    spam_flags INTEGER NOT NULL DEFAULT 0,
    is_active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS citizen_reports (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    inspection_id INTEGER NOT NULL,
    user_id INTEGER,
    reporter_name TEXT NOT NULL DEFAULT '',
    note TEXT NOT NULL DEFAULT '',
    reported_at TEXT NOT NULL,
    FOREIGN KEY (inspection_id) REFERENCES inspections(id) ON DELETE CASCADE,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS work_orders (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    inspection_id INTEGER NOT NULL UNIQUE,
    assigned_by_user_id INTEGER,
    crew_user_id INTEGER,
    crew_name TEXT NOT NULL DEFAULT '',
    contractor_name TEXT NOT NULL DEFAULT '',
    depth_band TEXT NOT NULL DEFAULT 'medium',
    priority_note TEXT NOT NULL DEFAULT '',
    target_sla_date TEXT NOT NULL DEFAULT '',
    estimated_cost_inr REAL,
    crew_size INTEGER,
    estimated_hours REAL,
    status TEXT NOT NULL DEFAULT 'crew_assigned',
    assigned_at TEXT NOT NULL,
    submitted_at TEXT,
    resolved_at TEXT,
    FOREIGN KEY (inspection_id) REFERENCES inspections(id) ON DELETE CASCADE,
    FOREIGN KEY (assigned_by_user_id) REFERENCES users(id) ON DELETE SET NULL,
    FOREIGN KEY (crew_user_id) REFERENCES users(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS ticket_audit_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    inspection_id INTEGER NOT NULL,
    actor_user_id INTEGER,
    actor_role TEXT NOT NULL DEFAULT 'system',
    actor_name TEXT NOT NULL DEFAULT '',
    action TEXT NOT NULL,
    details_json TEXT NOT NULL DEFAULT '{}',
    created_at TEXT NOT NULL,
    FOREIGN KEY (inspection_id) REFERENCES inspections(id) ON DELETE CASCADE,
    FOREIGN KEY (actor_user_id) REFERENCES users(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_predictions_inspection ON predictions(inspection_id);
CREATE INDEX IF NOT EXISTS idx_predictions_class ON predictions(class_name);
CREATE INDEX IF NOT EXISTS idx_reviews_status ON reviews(status);
CREATE INDEX IF NOT EXISTS idx_inspections_created ON inspections(created_at);
CREATE INDEX IF NOT EXISTS idx_manual_obs_inspection ON manual_observations(inspection_id);
CREATE INDEX IF NOT EXISTS idx_vlm_inspection ON vlm_verifications(inspection_id);
CREATE INDEX IF NOT EXISTS idx_citizen_reports_insp ON citizen_reports(inspection_id);
CREATE INDEX IF NOT EXISTS idx_work_orders_crew ON work_orders(crew_user_id, status);
CREATE INDEX IF NOT EXISTS idx_audit_log_insp ON ticket_audit_log(inspection_id, id);
"""

_MIGRATION_COLUMNS: tuple[tuple[str, str, str], ...] = (
    ("inspections", "quality_json", "TEXT NOT NULL DEFAULT '{}'"),
    ("inspections", "inference_meta_json", "TEXT NOT NULL DEFAULT '{}'"),
    ("inspections", "original_filename", "TEXT NOT NULL DEFAULT ''"),
    ("inspections", "media_sha256", "TEXT NOT NULL DEFAULT ''"),
    ("inspections", "corridor_id", "TEXT NOT NULL DEFAULT ''"),
    ("inspections", "chainage", "TEXT NOT NULL DEFAULT ''"),
    ("inspections", "inspector_name", "TEXT NOT NULL DEFAULT ''"),
    ("inspections", "surface_condition", "TEXT NOT NULL DEFAULT ''"),
    ("inspections", "triage_priority", "TEXT NOT NULL DEFAULT ''"),
    ("inspections", "exif_json", "TEXT NOT NULL DEFAULT '{}'"),
    ("inspections", "repair_status", "TEXT NOT NULL DEFAULT 'open'"),
    ("inspections", "resolved_at", "TEXT"),
    ("inspections", "resolution_note", "TEXT NOT NULL DEFAULT ''"),
    ("inspections", "after_image_path", "TEXT"),
    ("inspections", "after_evidence_path", "TEXT"),
    ("inspections", "after_quality_json", "TEXT NOT NULL DEFAULT '{}'"),
    ("inspections", "after_detections_json", "TEXT NOT NULL DEFAULT '[]'"),
    ("inspections", "spot_key", "TEXT NOT NULL DEFAULT ''"),
    ("inspections", "citizen_report_count", "INTEGER NOT NULL DEFAULT 1"),
    ("inspections", "created_by_user_id", "INTEGER"),
    ("inspections", "spam_status", "TEXT NOT NULL DEFAULT 'clean'"),
    ("inspections", "work_order_status", "TEXT NOT NULL DEFAULT 'none'"),
    ("inspections", "after_sha256", "TEXT NOT NULL DEFAULT ''"),
    ("inspections", "after_scene_match", "REAL"),
    ("inspections", "reused_after_from_id", "INTEGER"),
    ("predictions", "track_id", "INTEGER"),
    ("predictions", "calibrated_precision", "REAL"),
    ("predictions", "reliability_tier", "TEXT"),
    ("reviews", "corrected_class_name", "TEXT"),
    ("guidance_history", "max_retrieval_score", "REAL"),
    ("guidance_history", "provider_used", "TEXT NOT NULL DEFAULT ''"),
    ("guidance_history", "mode", "TEXT NOT NULL DEFAULT 'qa'"),
    ("guidance_history", "grounding_verified", "INTEGER NOT NULL DEFAULT 1"),
)


class InspectionStore:
    """Thread-safe per-operation SQLite store keeping AI predictions immutable."""

    def __init__(self, db_path: Path = DEFAULT_DB_PATH) -> None:
        self.db_path = Path(db_path)
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        self._init_schema()

    @contextmanager
    def _connect(self) -> Iterator[sqlite3.Connection]:
        conn = sqlite3.connect(str(self.db_path), timeout=10.0)
        conn.row_factory = sqlite3.Row
        try:
            conn.execute("PRAGMA foreign_keys = ON;")
            conn.execute("PRAGMA busy_timeout = 5000;")
            yield conn
            conn.commit()
        except Exception:
            conn.rollback()
            raise
        finally:
            conn.close()

    def _init_schema(self) -> None:
        with self._connect() as conn:
            conn.execute("PRAGMA journal_mode = WAL;")
            conn.execute("PRAGMA synchronous = NORMAL;")
            conn.executescript(SCHEMA_SQL)
            for table, col, ddl in _MIGRATION_COLUMNS:
                existing = {
                    str(r["name"])
                    for r in conn.execute(f"PRAGMA table_info({table})").fetchall()
                }
                if col not in existing:
                    conn.execute(f"ALTER TABLE {table} ADD COLUMN {col} {ddl}")
            conn.execute("CREATE INDEX IF NOT EXISTS idx_inspections_spam_repair ON inspections(spam_status, repair_status);")
            conn.execute("CREATE INDEX IF NOT EXISTS idx_inspections_spot_repair ON inspections(spot_key, repair_status);")
            conn.execute("CREATE INDEX IF NOT EXISTS idx_inspections_sha ON inspections(media_sha256);")
            conn.execute("CREATE INDEX IF NOT EXISTS idx_inspections_after_sha ON inspections(after_sha256);")
            # Backfill spot_key for any pre-D-018 open/existing inspections missing a spot key
            rows_missing_key = conn.execute(
                "SELECT id, corridor_id, chainage FROM inspections WHERE COALESCE(spot_key, '') = '' AND COALESCE(corridor_id, '') != ''"
            ).fetchall()
            for r in rows_missing_key:
                sk = normalize_spot_key(str(r["corridor_id"] or ""), str(r["chainage"] or ""))
                if sk:
                    conn.execute("UPDATE inspections SET spot_key = ? WHERE id = ?", (sk, int(r["id"])))

    def create_inspection(
        self,
        media_type: str,
        file_path: str,
        detections: Iterable[Detection],
        inspector_note: str = "",
        evidence_paths_by_frame: dict[int, str] | None = None,
        single_evidence_path: str | None = None,
        quality_meta: dict | None = None,
        inference_meta: dict | None = None,
        original_filename: str = "",
        media_sha256: str = "",
        corridor_id: str = "",
        chainage: str = "",
        inspector_name: str = "",
        surface_condition: str = "",
        triage_priority: str = "",
        exif_meta: dict | None = None,
        spot_key: str = "",
        created_by_user_id: int | None = None,
        spam_status: str = "clean",
    ) -> int:
        """Persist an inspection, its immutable AI predictions, and initial pending reviews."""
        if media_type not in VALID_MEDIA_TYPES:
            raise ValueError(f"Unsupported media_type '{media_type}'. Expected {VALID_MEDIA_TYPES}.")
        created_at = utc_now_iso()
        evidence_map = evidence_paths_by_frame or {}
        q_json = json.dumps(quality_meta or {})
        inf_json = json.dumps(inference_meta or {})
        ex_json = json.dumps(exif_meta or {})
        clean_spot = spot_key.strip() or normalize_spot_key(corridor_id, chainage)
        clean_spam = spam_status.strip().lower() if spam_status in ("clean", "quarantined", "spam_rejected") else "clean"

        with self._connect() as conn:
            cur = conn.execute(
                """
                INSERT INTO inspections (
                    media_type, file_path, created_at, inspector_note,
                    quality_json, inference_meta_json,
                    original_filename, media_sha256, corridor_id, chainage,
                    inspector_name, surface_condition, triage_priority, exif_json,
                    spot_key, citizen_report_count, created_by_user_id, spam_status
                )
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
                """,
                (
                    media_type,
                    file_path,
                    created_at,
                    inspector_note,
                    q_json,
                    inf_json,
                    original_filename.strip(),
                    media_sha256.strip(),
                    corridor_id.strip(),
                    chainage.strip(),
                    inspector_name.strip(),
                    surface_condition.strip(),
                    triage_priority.strip(),
                    ex_json,
                    clean_spot,
                    created_by_user_id,
                    clean_spam,
                ),
            )
            inspection_id = int(cur.lastrowid)

            for det in detections:
                ev_path = (
                    evidence_map.get(det.frame_index)
                    if det.frame_index is not None
                    else single_evidence_path
                )
                p_cur = conn.execute(
                    """
                    INSERT INTO predictions (
                        inspection_id, class_id, class_name, confidence,
                        xmin, ymin, xmax, ymax,
                        timestamp_sec, frame_index,
                        model_name, model_version, evidence_path,
                        track_id, calibrated_precision, reliability_tier
                    )
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        inspection_id,
                        det.class_id,
                        det.class_name,
                        float(det.confidence),
                        float(det.bbox_xyxy[0]),
                        float(det.bbox_xyxy[1]),
                        float(det.bbox_xyxy[2]),
                        float(det.bbox_xyxy[3]),
                        det.timestamp_sec,
                        det.frame_index,
                        det.model_name,
                        det.model_version,
                        ev_path,
                        det.track_id,
                        det.calibrated_precision,
                        det.reliability_tier,
                    ),
                )
                pred_id = int(p_cur.lastrowid)
                conn.execute(
                    """
                    INSERT INTO reviews (prediction_id, status, reviewer_note, updated_at, corrected_class_name)
                    VALUES (?, 'pending', '', ?, NULL)
                    """,
                    (pred_id, created_at),
                )

        return inspection_id

    def list_inspections(self, limit: int = 100) -> list[InspectionRecord]:
        with self._connect() as conn:
            rows = conn.execute(
                """
                SELECT id, media_type, file_path, created_at, inspector_note,
                       quality_json, inference_meta_json,
                       original_filename, media_sha256, corridor_id, chainage,
                       inspector_name, surface_condition, triage_priority, exif_json,
                       COALESCE(repair_status, 'open') AS repair_status,
                       resolved_at, COALESCE(resolution_note, '') AS resolution_note,
                       after_image_path, after_evidence_path,
                       COALESCE(after_quality_json, '{}') AS after_quality_json,
                       COALESCE(after_detections_json, '[]') AS after_detections_json,
                       COALESCE(spot_key, '') AS spot_key,
                       COALESCE(citizen_report_count, 1) AS citizen_report_count,
                       created_by_user_id,
                       COALESCE(spam_status, 'clean') AS spam_status,
                       COALESCE(work_order_status, 'none') AS work_order_status,
                       COALESCE(after_sha256, '') AS after_sha256,
                       after_scene_match,
                       reused_after_from_id
                FROM inspections
                ORDER BY id DESC
                LIMIT ?
                """,
                (limit,),
            ).fetchall()
        return [
            InspectionRecord(
                id=int(r["id"]),
                media_type=str(r["media_type"]),
                file_path=str(r["file_path"]),
                created_at=str(r["created_at"]),
                inspector_note=str(r["inspector_note"]),
                quality_json=str(r["quality_json"] or "{}"),
                inference_meta_json=str(r["inference_meta_json"] or "{}"),
                original_filename=str(r["original_filename"] or ""),
                media_sha256=str(r["media_sha256"] or ""),
                corridor_id=str(r["corridor_id"] or ""),
                chainage=str(r["chainage"] or ""),
                inspector_name=str(r["inspector_name"] or ""),
                surface_condition=str(r["surface_condition"] or ""),
                triage_priority=str(r["triage_priority"] or ""),
                exif_json=str(r["exif_json"] or "{}"),
                repair_status=str(r["repair_status"] or "open"),
                resolved_at=str(r["resolved_at"]) if r["resolved_at"] else None,
                resolution_note=str(r["resolution_note"] or ""),
                after_image_path=str(r["after_image_path"]) if r["after_image_path"] else None,
                after_evidence_path=str(r["after_evidence_path"]) if r["after_evidence_path"] else None,
                after_quality_json=str(r["after_quality_json"] or "{}"),
                after_detections_json=str(r["after_detections_json"] or "[]"),
                spot_key=str(r["spot_key"] or ""),
                citizen_report_count=int(r["citizen_report_count"] or 1),
                created_by_user_id=int(r["created_by_user_id"]) if r["created_by_user_id"] is not None else None,
                spam_status=str(r["spam_status"] or "clean"),
                work_order_status=str(r["work_order_status"] or "none"),
                after_sha256=str(r["after_sha256"] or ""),
                after_scene_match=float(r["after_scene_match"]) if r["after_scene_match"] is not None else None,
                reused_after_from_id=int(r["reused_after_from_id"]) if r["reused_after_from_id"] is not None else None,
            )
            for r in rows
        ]

    def find_inspection_by_sha256(self, media_sha256: str) -> int | None:
        clean = media_sha256.strip()
        if not clean:
            return None
        with self._connect() as conn:
            row = conn.execute(
                "SELECT id FROM inspections WHERE media_sha256 = ? ORDER BY id DESC LIMIT 1",
                (clean,),
            ).fetchone()
        return int(row["id"]) if row is not None else None

    def get_inspection(
        self, inspection_id: int
    ) -> tuple[InspectionRecord, list[PredictionRecord], list[GuidanceRecord]] | None:
        with self._connect() as conn:
            row = conn.execute(
                """
                SELECT id, media_type, file_path, created_at, inspector_note,
                       quality_json, inference_meta_json,
                       original_filename, media_sha256, corridor_id, chainage,
                       inspector_name, surface_condition, triage_priority, exif_json,
                       COALESCE(repair_status, 'open') AS repair_status,
                       resolved_at, COALESCE(resolution_note, '') AS resolution_note,
                       after_image_path, after_evidence_path,
                       COALESCE(after_quality_json, '{}') AS after_quality_json,
                       COALESCE(after_detections_json, '[]') AS after_detections_json,
                       COALESCE(spot_key, '') AS spot_key,
                       COALESCE(citizen_report_count, 1) AS citizen_report_count,
                       created_by_user_id,
                       COALESCE(spam_status, 'clean') AS spam_status,
                       COALESCE(work_order_status, 'none') AS work_order_status,
                       COALESCE(after_sha256, '') AS after_sha256,
                       after_scene_match,
                       reused_after_from_id
                FROM inspections
                WHERE id = ?
                """,
                (inspection_id,),
            ).fetchone()
            if row is None:
                return None

            pred_rows = conn.execute(
                """
                SELECT
                    p.id, p.inspection_id, p.class_id, p.class_name, p.confidence,
                    p.xmin, p.ymin, p.xmax, p.ymax,
                    p.timestamp_sec, p.frame_index,
                    p.model_name, p.model_version, p.evidence_path,
                    p.track_id, p.calibrated_precision, p.reliability_tier,
                    COALESCE(r.status, 'pending') AS review_status,
                    COALESCE(r.reviewer_note, '') AS reviewer_note,
                    r.updated_at AS reviewed_at,
                    r.corrected_class_name AS corrected_class_name
                FROM predictions p
                LEFT JOIN reviews r ON r.prediction_id = p.id
                WHERE p.inspection_id = ?
                ORDER BY COALESCE(p.timestamp_sec, 0.0) ASC, p.id ASC
                """,
                (inspection_id,),
            ).fetchall()

            guid_rows = conn.execute(
                """
                SELECT id, inspection_id, question, answer, abstained, citations_json, created_at,
                       max_retrieval_score, provider_used, mode, grounding_verified
                FROM guidance_history
                WHERE inspection_id = ?
                ORDER BY id DESC
                """,
                (inspection_id,),
            ).fetchall()

        inspection = InspectionRecord(
            id=int(row["id"]),
            media_type=str(row["media_type"]),
            file_path=str(row["file_path"]),
            created_at=str(row["created_at"]),
            inspector_note=str(row["inspector_note"]),
            quality_json=str(row["quality_json"] or "{}"),
            inference_meta_json=str(row["inference_meta_json"] or "{}"),
            original_filename=str(row["original_filename"] or ""),
            media_sha256=str(row["media_sha256"] or ""),
            corridor_id=str(row["corridor_id"] or ""),
            chainage=str(row["chainage"] or ""),
            inspector_name=str(row["inspector_name"] or ""),
            surface_condition=str(row["surface_condition"] or ""),
            triage_priority=str(row["triage_priority"] or ""),
            exif_json=str(row["exif_json"] or "{}"),
            repair_status=str(row["repair_status"] or "open"),
            resolved_at=str(row["resolved_at"]) if row["resolved_at"] else None,
            resolution_note=str(row["resolution_note"] or ""),
            after_image_path=str(row["after_image_path"]) if row["after_image_path"] else None,
            after_evidence_path=str(row["after_evidence_path"]) if row["after_evidence_path"] else None,
            after_quality_json=str(row["after_quality_json"] or "{}"),
            after_detections_json=str(row["after_detections_json"] or "[]"),
            spot_key=str(row["spot_key"] or ""),
            citizen_report_count=int(row["citizen_report_count"] or 1),
            created_by_user_id=int(row["created_by_user_id"]) if row["created_by_user_id"] is not None else None,
            spam_status=str(row["spam_status"] or "clean"),
            work_order_status=str(row["work_order_status"] or "none"),
            after_sha256=str(row["after_sha256"] or ""),
            after_scene_match=float(row["after_scene_match"]) if row["after_scene_match"] is not None else None,
            reused_after_from_id=int(row["reused_after_from_id"]) if row["reused_after_from_id"] is not None else None,
        )
        preds = [
            PredictionRecord(
                id=int(r["id"]),
                inspection_id=int(r["inspection_id"]),
                class_id=int(r["class_id"]),
                class_name=str(r["class_name"]),
                confidence=float(r["confidence"]),
                xmin=float(r["xmin"]),
                ymin=float(r["ymin"]),
                xmax=float(r["xmax"]),
                ymax=float(r["ymax"]),
                timestamp_sec=float(r["timestamp_sec"]) if r["timestamp_sec"] is not None else None,
                frame_index=int(r["frame_index"]) if r["frame_index"] is not None else None,
                model_name=str(r["model_name"]),
                model_version=str(r["model_version"]),
                evidence_path=str(r["evidence_path"]) if r["evidence_path"] else None,
                track_id=int(r["track_id"]) if r["track_id"] is not None else None,
                calibrated_precision=(
                    float(r["calibrated_precision"])
                    if r["calibrated_precision"] is not None
                    else None
                ),
                reliability_tier=str(r["reliability_tier"]) if r["reliability_tier"] else None,
                review_status=str(r["review_status"]),
                reviewer_note=str(r["reviewer_note"]),
                reviewed_at=str(r["reviewed_at"]) if r["reviewed_at"] else None,
                corrected_class_name=(
                    str(r["corrected_class_name"]) if r["corrected_class_name"] else None
                ),
            )
            for r in pred_rows
        ]
        guidance = [
            GuidanceRecord(
                id=int(r["id"]),
                inspection_id=int(r["inspection_id"]) if r["inspection_id"] is not None else None,
                question=str(r["question"]),
                answer=str(r["answer"]),
                abstained=bool(r["abstained"]),
                citations_json=str(r["citations_json"]),
                created_at=str(r["created_at"]),
                max_retrieval_score=(
                    float(r["max_retrieval_score"])
                    if r["max_retrieval_score"] is not None
                    else None
                ),
                provider_used=str(r["provider_used"] or ""),
                mode=str(r["mode"] or "qa"),
                grounding_verified=bool(r["grounding_verified"] if r["grounding_verified"] is not None else 1),
            )
            for r in guid_rows
        ]
        return inspection, preds, guidance

    def list_manual_observations(self, inspection_id: int) -> list[ManualObservationRecord]:
        with self._connect() as conn:
            rows = conn.execute(
                """
                SELECT id, inspection_id, class_id, class_name,
                       xmin, ymin, xmax, ymax, timestamp_sec, frame_index, note, created_at
                FROM manual_observations
                WHERE inspection_id = ?
                ORDER BY id ASC
                """,
                (inspection_id,),
            ).fetchall()
        return [
            ManualObservationRecord(
                id=int(r["id"]),
                inspection_id=int(r["inspection_id"]),
                class_id=int(r["class_id"]),
                class_name=str(r["class_name"]),
                xmin=float(r["xmin"]),
                ymin=float(r["ymin"]),
                xmax=float(r["xmax"]),
                ymax=float(r["ymax"]),
                timestamp_sec=float(r["timestamp_sec"]) if r["timestamp_sec"] is not None else None,
                frame_index=int(r["frame_index"]) if r["frame_index"] is not None else None,
                note=str(r["note"]),
                created_at=str(r["created_at"]),
            )
            for r in rows
        ]

    def add_manual_observation(
        self,
        inspection_id: int,
        class_name: str,
        bbox_xyxy: tuple[float, float, float, float],
        note: str = "",
        timestamp_sec: float | None = None,
        frame_index: int | None = None,
    ) -> ManualObservationRecord | None:
        clean_cls = validate_damage_class(class_name)
        if clean_cls is None:
            raise ValueError("class_name is required for manual observation.")
        x1, y1, x2, y2 = [float(v) for v in bbox_xyxy]
        if not all(math.isfinite(v) for v in (x1, y1, x2, y2)):
            raise ValueError("Bounding box coordinates must be finite numbers.")
        xmin, xmax = sorted((x1, x2))
        ymin, ymax = sorted((y1, y2))
        if xmax - xmin < 1.0 or ymax - ymin < 1.0:
            raise ValueError("Manual observation bounding box must have positive area.")
        created_at = utc_now_iso()
        with self._connect() as conn:
            exists = conn.execute(
                "SELECT 1 FROM inspections WHERE id = ?", (inspection_id,)
            ).fetchone()
            if exists is None:
                return None
            cur = conn.execute(
                """
                INSERT INTO manual_observations (
                    inspection_id, class_id, class_name,
                    xmin, ymin, xmax, ymax, timestamp_sec, frame_index, note, created_at
                )
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    inspection_id,
                    RDD_CLASS_MAP[clean_cls],
                    clean_cls,
                    xmin,
                    ymin,
                    xmax,
                    ymax,
                    timestamp_sec,
                    frame_index,
                    note.strip(),
                    created_at,
                ),
            )
            obs_id = int(cur.lastrowid)
        return ManualObservationRecord(
            id=obs_id,
            inspection_id=inspection_id,
            class_id=RDD_CLASS_MAP[clean_cls],
            class_name=clean_cls,
            xmin=xmin,
            ymin=ymin,
            xmax=xmax,
            ymax=ymax,
            timestamp_sec=timestamp_sec,
            frame_index=frame_index,
            note=note.strip(),
            created_at=created_at,
        )

    def delete_manual_observation(self, inspection_id: int, obs_id: int) -> bool:
        with self._connect() as conn:
            cur = conn.execute(
                "DELETE FROM manual_observations WHERE id = ? AND inspection_id = ?",
                (obs_id, inspection_id),
            )
            return cur.rowcount > 0

    def delete_prediction(self, inspection_id: int, prediction_id: int) -> bool:
        """Delete an AI detection and its linked human review row permanently."""
        with self._connect() as conn:
            exists = conn.execute(
                "SELECT 1 FROM predictions WHERE id = ? AND inspection_id = ?",
                (prediction_id, inspection_id),
            ).fetchone()
            if exists is None:
                return False
            conn.execute(
                "DELETE FROM reviews WHERE prediction_id = ?",
                (prediction_id,),
            )
            cur = conn.execute(
                "DELETE FROM predictions WHERE id = ? AND inspection_id = ?",
                (prediction_id, inspection_id),
            )
            return cur.rowcount > 0

    def update_review(
        self,
        inspection_id: int,
        prediction_id: int,
        status: str,
        reviewer_note: str = "",
        corrected_class_name: str | None = None,
    ) -> bool:
        """Update human review status/note/class override without mutating AI predictions."""
        clean_status = validate_review_status(status)
        clean_corrected = validate_damage_class(corrected_class_name)
        now = utc_now_iso()
        with self._connect() as conn:
            exists = conn.execute(
                "SELECT 1 FROM predictions WHERE id = ? AND inspection_id = ?",
                (prediction_id, inspection_id),
            ).fetchone()
            if exists is None:
                return False

            conn.execute(
                """
                INSERT INTO reviews (
                    prediction_id, status, reviewer_note, updated_at, corrected_class_name
                )
                VALUES (?, ?, ?, ?, ?)
                ON CONFLICT(prediction_id) DO UPDATE SET
                    status = excluded.status,
                    reviewer_note = excluded.reviewer_note,
                    updated_at = excluded.updated_at,
                    corrected_class_name = excluded.corrected_class_name
                """,
                (prediction_id, clean_status, reviewer_note, now, clean_corrected),
            )
        return True

    def update_inspection_note(self, inspection_id: int, note: str) -> bool:
        with self._connect() as conn:
            cur = conn.execute(
                "UPDATE inspections SET inspector_note = ? WHERE id = ?",
                (note, inspection_id),
            )
            return cur.rowcount > 0

    def update_inspection_metadata(
        self,
        inspection_id: int,
        inspector_note: str | None = None,
        corridor_id: str | None = None,
        chainage: str | None = None,
        inspector_name: str | None = None,
        surface_condition: str | None = None,
        triage_priority: str | None = None,
    ) -> bool:
        fields: list[str] = []
        params: list[object] = []
        mapping = {
            "inspector_note": inspector_note,
            "corridor_id": corridor_id,
            "chainage": chainage,
            "inspector_name": inspector_name,
            "surface_condition": surface_condition,
            "triage_priority": triage_priority,
        }
        for col, val in mapping.items():
            if val is not None:
                fields.append(f"{col} = ?")
                params.append(val.strip() if col != "inspector_note" else val)
        if not fields:
            return True
        with self._connect() as conn:
            if corridor_id is not None or chainage is not None:
                cur_row = conn.execute(
                    "SELECT corridor_id, chainage FROM inspections WHERE id = ?",
                    (inspection_id,),
                ).fetchone()
                if cur_row is None:
                    return False
                eff_corridor = corridor_id.strip() if corridor_id is not None else str(cur_row["corridor_id"] or "")
                eff_chainage = chainage.strip() if chainage is not None else str(cur_row["chainage"] or "")
                fields.append("spot_key = ?")
                params.append(normalize_spot_key(eff_corridor, eff_chainage))
            params.append(inspection_id)
            cur = conn.execute(
                f"UPDATE inspections SET {', '.join(fields)} WHERE id = ?",
                tuple(params),
            )
            return cur.rowcount > 0

    def bulk_update_reviews(
        self,
        inspection_id: int,
        status: str,
        reviewer_note: str = "",
        min_confidence: float | None = None,
        max_confidence: float | None = None,
        only_pending: bool = True,
        prediction_ids: list[int] | None = None,
    ) -> int:
        """Bulk-update review statuses for matching or explicitly selected prediction IDs."""
        clean_status = validate_review_status(status)
        now = utc_now_iso()
        clauses = ["p.inspection_id = ?"]
        params: list[object] = [inspection_id]
        if prediction_ids is not None:
            if not prediction_ids:
                return 0
            placeholders = ",".join("?" for _ in prediction_ids)
            clauses.append(f"p.id IN ({placeholders})")
            params.extend(int(pid) for pid in prediction_ids)
        else:
            if only_pending:
                clauses.append("COALESCE(r.status, 'pending') = 'pending'")
            if min_confidence is not None:
                clauses.append("p.confidence >= ?")
                params.append(float(min_confidence))
            if max_confidence is not None:
                clauses.append("p.confidence <= ?")
                params.append(float(max_confidence))

        with self._connect() as conn:
            rows = conn.execute(
                f"""
                SELECT p.id
                FROM predictions p
                LEFT JOIN reviews r ON r.prediction_id = p.id
                WHERE {' AND '.join(clauses)}
                """,
                tuple(params),
            ).fetchall()
            updated = 0
            for r in rows:
                pid = int(r["id"])
                conn.execute(
                    """
                    INSERT INTO reviews (prediction_id, status, reviewer_note, updated_at)
                    VALUES (?, ?, ?, ?)
                    ON CONFLICT(prediction_id) DO UPDATE SET
                        status = excluded.status,
                        reviewer_note = CASE
                            WHEN excluded.reviewer_note != '' THEN excluded.reviewer_note
                            ELSE reviews.reviewer_note
                        END,
                        updated_at = excluded.updated_at
                    """,
                    (pid, clean_status, reviewer_note, now),
                )
                updated += 1
        return updated

    def get_rate_card(self) -> dict:
        """Return saved agency SoR rate-card inputs (defaults to 0 when unconfigured)."""
        with self._connect() as conn:
            row = conn.execute(
                "SELECT value_json, updated_at FROM municipal_settings WHERE key = 'rate_card'"
            ).fetchone()
        if row is None:
            return {**DEFAULT_RATE_CARD, "updated_at": None}
        try:
            saved = json.loads(str(row["value_json"] or "{}"))
            merged = {**DEFAULT_RATE_CARD, **(saved if isinstance(saved, dict) else {})}
        except json.JSONDecodeError:
            merged = dict(DEFAULT_RATE_CARD)
        merged["updated_at"] = str(row["updated_at"])
        return merged

    def save_rate_card(self, payload: dict) -> dict:
        """Persist editable agency Schedule-of-Rates template in SQLite."""
        now = utc_now_iso()
        clean = {
            "currency": str(payload.get("currency") or "INR").strip()[:12] or "INR",
            "agency_name": str(payload.get("agency_name") or "").strip()[:120],
            "cost_per_pothole": max(0.0, float(payload.get("cost_per_pothole") or 0.0)),
            "cost_per_alligator_patch": max(0.0, float(payload.get("cost_per_alligator_patch") or 0.0)),
            "cost_per_linear_crack": max(0.0, float(payload.get("cost_per_linear_crack") or 0.0)),
            "minutes_per_pothole": max(0.0, float(payload.get("minutes_per_pothole") or 0.0)),
            "minutes_per_alligator_patch": max(0.0, float(payload.get("minutes_per_alligator_patch") or 0.0)),
            "minutes_per_linear_crack": max(0.0, float(payload.get("minutes_per_linear_crack") or 0.0)),
            "crew_size_pothole": max(0, int(payload.get("crew_size_pothole") or 0)),
            "crew_size_structural": max(0, int(payload.get("crew_size_structural") or 0)),
        }
        with self._connect() as conn:
            conn.execute(
                """
                INSERT INTO municipal_settings (key, value_json, updated_at)
                VALUES ('rate_card', ?, ?)
                ON CONFLICT(key) DO UPDATE SET
                    value_json = excluded.value_json,
                    updated_at = excluded.updated_at
                """,
                (json.dumps(clean), now),
            )
        return {**clean, "updated_at": now}

    def record_after_repair_verification(
        self,
        inspection_id: int,
        after_image_path: str,
        after_evidence_path: str | None,
        quality_meta: dict,
        after_detections: list[dict],
        resolution_note: str = "",
        mark_resolved: bool = True,
        after_sha256: str = "",
        after_scene_match: float | None = None,
        reused_after_from_id: int | None = None,
    ) -> bool:
        """Persist After-Repair verification evidence, anti-fraud metrics, and optionally resolve ticket."""
        repair_status = validate_repair_status("resolved" if mark_resolved else "open")
        resolved_at = utc_now_iso() if mark_resolved else None
        now = utc_now_iso()
        wo_status = "verified_resolved" if mark_resolved else "repair_submitted"
        with self._connect() as conn:
            cur = conn.execute(
                """
                UPDATE inspections
                SET repair_status = ?,
                    resolved_at = ?,
                    resolution_note = ?,
                    after_image_path = ?,
                    after_evidence_path = ?,
                    after_quality_json = ?,
                    after_detections_json = ?,
                    after_sha256 = ?,
                    after_scene_match = ?,
                    reused_after_from_id = ?,
                    work_order_status = ?
                WHERE id = ?
                """,
                (
                    repair_status,
                    resolved_at,
                    resolution_note.strip(),
                    after_image_path,
                    after_evidence_path,
                    json.dumps(quality_meta or {}),
                    json.dumps(after_detections or []),
                    after_sha256.strip(),
                    after_scene_match,
                    reused_after_from_id,
                    wo_status,
                    inspection_id,
                ),
            )
            if cur.rowcount > 0:
                conn.execute(
                    """
                    UPDATE work_orders
                    SET status = ?,
                        submitted_at = COALESCE(submitted_at, ?),
                        resolved_at = CASE WHEN ? = 'verified_resolved' THEN ? ELSE resolved_at END
                    WHERE inspection_id = ?
                    """,
                    (wo_status, now, wo_status, now, inspection_id),
                )
            return cur.rowcount > 0

    def reopen_inspection(self, inspection_id: int, note: str = "") -> bool:
        """Reopen a previously resolved inspection and sync work_order status back to active queue."""
        with self._connect() as conn:
            has_wo = conn.execute(
                "SELECT 1 FROM work_orders WHERE inspection_id = ? LIMIT 1",
                (inspection_id,),
            ).fetchone()
            next_wo_status = "crew_assigned" if has_wo is not None else "none"
            cur = conn.execute(
                """
                UPDATE inspections
                SET repair_status = 'open',
                    resolved_at = NULL,
                    work_order_status = ?,
                    resolution_note = CASE WHEN ? != '' THEN ? ELSE resolution_note END
                WHERE id = ?
                """,
                (next_wo_status, note.strip(), note.strip(), inspection_id),
            )
            if cur.rowcount > 0 and has_wo is not None:
                conn.execute(
                    """
                    UPDATE work_orders
                    SET status = 'crew_assigned',
                        resolved_at = NULL
                    WHERE inspection_id = ?
                    """,
                    (inspection_id,),
                )
            return cur.rowcount > 0

    def audit_repair_submission(
        self,
        inspection_id: int,
        action: str,
        actor_user_id: int | None = None,
        actor_name: str = "Municipal Officer",
        note: str = "",
    ) -> dict | None:
        """Officer final sign-off on an already-uploaded After-Repair photo (approve or reject back to crew)."""
        clean_action = (action or "").strip().lower()
        if clean_action not in ("approve", "reject"):
            raise ValueError("action must be 'approve' or 'reject'.")
        now = utc_now_iso()
        with self._connect() as conn:
            row = conn.execute(
                "SELECT id, after_image_path, after_scene_match FROM inspections WHERE id = ?",
                (inspection_id,),
            ).fetchone()
            if row is None:
                return None
            if not row["after_image_path"]:
                raise ValueError("No After-Repair photo uploaded yet to audit.")
            has_wo = conn.execute(
                "SELECT 1 FROM work_orders WHERE inspection_id = ? LIMIT 1",
                (inspection_id,),
            ).fetchone()
            if clean_action == "approve":
                conn.execute(
                    """
                    UPDATE inspections
                    SET repair_status = 'resolved',
                        resolved_at = ?,
                        work_order_status = 'verified_resolved',
                        resolution_note = CASE WHEN ? != '' THEN ? ELSE resolution_note END
                    WHERE id = ?
                    """,
                    (now, note.strip(), note.strip(), inspection_id),
                )
                if has_wo is not None:
                    conn.execute(
                        "UPDATE work_orders SET status = 'verified_resolved', resolved_at = ? WHERE inspection_id = ?",
                        (now, inspection_id),
                    )
                audit_action = "TICKET_RESOLVED"
            else:
                next_wo = "crew_assigned" if has_wo is not None else "none"
                conn.execute(
                    """
                    UPDATE inspections
                    SET repair_status = 'open',
                        resolved_at = NULL,
                        work_order_status = ?,
                        resolution_note = CASE WHEN ? != '' THEN ? ELSE resolution_note END
                    WHERE id = ?
                    """,
                    (next_wo, note.strip(), note.strip(), inspection_id),
                )
                if has_wo is not None:
                    conn.execute(
                        "UPDATE work_orders SET status = 'crew_assigned', resolved_at = NULL WHERE inspection_id = ?",
                        (inspection_id,),
                    )
                audit_action = "REPAIR_REJECTED"

            conn.execute(
                """
                INSERT INTO ticket_audit_log (
                    inspection_id, actor_user_id, actor_role, actor_name, action, details_json, created_at
                )
                VALUES (?, ?, 'municipal_officer', ?, ?, ?, ?)
                """,
                (
                    inspection_id,
                    actor_user_id,
                    actor_name,
                    audit_action,
                    json.dumps({"action": clean_action, "note": note.strip()}),
                    now,
                ),
            )
        return {"inspection_id": inspection_id, "action": clean_action, "audit_action": audit_action}

    def update_after_detection_status(
        self,
        inspection_id: int,
        det_index: int,
        status: str,
    ) -> list[dict] | None:
        """Allow human reviewer to mark an After-Repair detection as false_positive or confirmed."""
        clean_st = status.strip().lower()
        if clean_st not in ("confirmed", "false_positive", "pending"):
            raise ValueError(f"Invalid after-detection status '{status}'.")
        with self._connect() as conn:
            row = conn.execute(
                "SELECT after_detections_json FROM inspections WHERE id = ?",
                (inspection_id,),
            ).fetchone()
            if row is None:
                return None
            try:
                items = json.loads(str(row["after_detections_json"] or "[]"))
            except json.JSONDecodeError:
                items = []
            if not isinstance(items, list) or det_index < 0 or det_index >= len(items):
                raise IndexError("After-repair detection index out of range.")
            if isinstance(items[det_index], dict):
                items[det_index]["status"] = clean_st
            conn.execute(
                "UPDATE inspections SET after_detections_json = ? WHERE id = ?",
                (json.dumps(items), inspection_id),
            )
            return items

    def delete_inspection(self, inspection_id: int) -> dict | None:
        """Delete an inspection (cascading predictions, reviews, manual & VLM rows) and return media refs."""
        with self._connect() as conn:
            row = conn.execute(
                """
                SELECT file_path, inference_meta_json, after_image_path, after_evidence_path
                FROM inspections WHERE id = ?
                """,
                (inspection_id,),
            ).fetchone()
            if row is None:
                return None
            ev_rows = conn.execute(
                "SELECT DISTINCT evidence_path FROM predictions WHERE inspection_id = ? AND evidence_path IS NOT NULL",
                (inspection_id,),
            ).fetchall()
            conn.execute(
                "UPDATE inspections SET reused_after_from_id = NULL WHERE reused_after_from_id = ?",
                (inspection_id,),
            )
            conn.execute("DELETE FROM inspections WHERE id = ?", (inspection_id,))
        try:
            inf_meta = json.loads(str(row["inference_meta_json"] or "{}"))
        except json.JSONDecodeError:
            inf_meta = {}
        return {
            "file_path": str(row["file_path"]),
            "evidence_paths": [str(r["evidence_path"]) for r in ev_rows if r["evidence_path"]],
            "browser_preview_path": inf_meta.get("browser_preview_path"),
            "after_image_path": str(row["after_image_path"]) if row["after_image_path"] else None,
            "after_evidence_path": str(row["after_evidence_path"]) if row["after_evidence_path"] else None,
        }

    def save_vlm_verification(
        self,
        inspection_id: int,
        provider_used: str,
        result_dict: dict,
    ) -> int:
        now = utc_now_iso()
        with self._connect() as conn:
            cur = conn.execute(
                """
                INSERT INTO vlm_verifications (inspection_id, provider_used, result_json, created_at)
                VALUES (?, ?, ?, ?)
                """,
                (inspection_id, provider_used, json.dumps(result_dict), now),
            )
            return int(cur.lastrowid)

    def get_latest_vlm_verification(self, inspection_id: int) -> dict | None:
        with self._connect() as conn:
            row = conn.execute(
                """
                SELECT id, inspection_id, provider_used, result_json, created_at
                FROM vlm_verifications
                WHERE inspection_id = ?
                ORDER BY id DESC
                LIMIT 1
                """,
                (inspection_id,),
            ).fetchone()
        if row is None:
            return None
        try:
            payload = json.loads(str(row["result_json"]))
        except json.JSONDecodeError:
            payload = {}
        payload.setdefault("created_at", str(row["created_at"]))
        return payload

    def save_guidance(
        self,
        question: str,
        answer: str,
        abstained: bool,
        citations: list[dict],
        inspection_id: int | None = None,
        max_retrieval_score: float | None = None,
        provider_used: str = "",
        mode: str = "qa",
        grounding_verified: bool = True,
    ) -> int:
        now = utc_now_iso()
        with self._connect() as conn:
            cur = conn.execute(
                """
                INSERT INTO guidance_history (
                    inspection_id, question, answer, abstained, citations_json, created_at,
                    max_retrieval_score, provider_used, mode, grounding_verified
                )
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    inspection_id,
                    question,
                    answer,
                    1 if abstained else 0,
                    json.dumps(citations),
                    now,
                    max_retrieval_score,
                    provider_used,
                    mode,
                    1 if grounding_verified else 0,
                ),
            )
            return int(cur.lastrowid)

    def get_dashboard_summary(self, recent_limit: int = 8) -> dict:
        """Compute aggregate inspections (excluding spam_rejected), queue metrics, and HITL stats."""
        with self._connect() as conn:
            total_insp = int(
                conn.execute(
                    "SELECT COUNT(*) FROM inspections WHERE COALESCE(spam_status, 'clean') != 'spam_rejected'"
                ).fetchone()[0]
            )
            open_repairs = int(
                conn.execute(
                    "SELECT COUNT(*) FROM inspections WHERE COALESCE(repair_status, 'open') = 'open' AND COALESCE(spam_status, 'clean') != 'spam_rejected'"
                ).fetchone()[0]
            )
            resolved_repairs = int(
                conn.execute(
                    "SELECT COUNT(*) FROM inspections WHERE COALESCE(repair_status, 'open') = 'resolved' AND COALESCE(spam_status, 'clean') != 'spam_rejected'"
                ).fetchone()[0]
            )
            pending_audit_count = int(
                conn.execute(
                    "SELECT COUNT(*) FROM inspections WHERE COALESCE(work_order_status, 'none') = 'repair_submitted' AND COALESCE(spam_status, 'clean') != 'spam_rejected'"
                ).fetchone()[0]
            )
            crew_assigned_count = int(
                conn.execute(
                    "SELECT COUNT(*) FROM inspections WHERE COALESCE(work_order_status, 'none') = 'crew_assigned' AND COALESCE(spam_status, 'clean') != 'spam_rejected'"
                ).fetchone()[0]
            )
            spam_count = int(
                conn.execute(
                    "SELECT COUNT(*) FROM inspections WHERE COALESCE(spam_status, 'clean') = 'spam_rejected'"
                ).fetchone()[0]
            )
            total_pred = int(
                conn.execute(
                    "SELECT COUNT(*) FROM predictions p JOIN inspections i ON i.id = p.inspection_id WHERE COALESCE(i.spam_status, 'clean') != 'spam_rejected'"
                ).fetchone()[0]
            )
            total_guid = int(
                conn.execute(
                    """
                    SELECT COUNT(*) FROM guidance_history g
                    LEFT JOIN inspections i ON i.id = g.inspection_id
                    WHERE i.id IS NULL OR COALESCE(i.spam_status, 'clean') != 'spam_rejected'
                    """
                ).fetchone()[0]
            )
            manual_count = int(
                conn.execute(
                    "SELECT COUNT(*) FROM manual_observations m JOIN inspections i ON i.id = m.inspection_id WHERE COALESCE(i.spam_status, 'clean') != 'spam_rejected'"
                ).fetchone()[0]
            )

            status_counts = {"pending": 0, "confirmed": 0, "rejected": 0, "uncertain": 0}
            for r in conn.execute(
                """
                SELECT COALESCE(r.status, 'pending') AS status, COUNT(*) AS cnt
                FROM predictions p
                JOIN inspections i ON i.id = p.inspection_id
                LEFT JOIN reviews r ON r.prediction_id = p.id
                WHERE COALESCE(i.spam_status, 'clean') != 'spam_rejected'
                GROUP BY COALESCE(r.status, 'pending')
                """
            ).fetchall():
                st = str(r["status"])
                if st in status_counts:
                    status_counts[st] = int(r["cnt"])

            class_counts: dict[str, int] = {}
            for r in conn.execute(
                """
                SELECT p.class_name, COUNT(*) AS cnt
                FROM predictions p
                JOIN inspections i ON i.id = p.inspection_id
                WHERE COALESCE(i.spam_status, 'clean') != 'spam_rejected'
                GROUP BY p.class_name
                """
            ).fetchall():
                class_counts[str(r["class_name"])] = int(r["cnt"])

            confirmed_class_counts: dict[str, int] = {}
            per_class_agr: dict[str, dict[str, int]] = {
                cls: {"confirmed_same": 0, "reclassified": 0, "rejected": 0}
                for cls in RDD_CLASS_MAP
            }
            for r in conn.execute(
                """
                SELECT p.class_name,
                       COALESCE(r.status, 'pending') AS status,
                       r.corrected_class_name
                FROM predictions p
                JOIN inspections i ON i.id = p.inspection_id
                LEFT JOIN reviews r ON r.prediction_id = p.id
                WHERE COALESCE(i.spam_status, 'clean') != 'spam_rejected'
                """
            ).fetchall():
                ai_cls = str(r["class_name"])
                st = str(r["status"])
                corr = str(r["corrected_class_name"]) if r["corrected_class_name"] else None
                if st == "confirmed":
                    eff = corr or ai_cls
                    confirmed_class_counts[eff] = confirmed_class_counts.get(eff, 0) + 1
                    if ai_cls in per_class_agr:
                        if corr and corr != ai_cls:
                            per_class_agr[ai_cls]["reclassified"] += 1
                        else:
                            per_class_agr[ai_cls]["confirmed_same"] += 1
                elif st == "rejected" and ai_cls in per_class_agr:
                    per_class_agr[ai_cls]["rejected"] += 1

            for r in conn.execute(
                """
                SELECT m.class_name, COUNT(*) AS cnt
                FROM manual_observations m
                JOIN inspections i ON i.id = m.inspection_id
                WHERE COALESCE(i.spam_status, 'clean') != 'spam_rejected'
                GROUP BY m.class_name
                """
            ).fetchall():
                cls = str(r["class_name"])
                confirmed_class_counts[cls] = confirmed_class_counts.get(cls, 0) + int(r["cnt"])

            reviewed_decisive = status_counts["confirmed"] + status_counts["rejected"]
            reclassified_total = sum(v["reclassified"] for v in per_class_agr.values())
            exact_agreed_total = sum(v["confirmed_same"] for v in per_class_agr.values())
            human_agreement = {
                "decisive_reviewed": reviewed_decisive,
                "confirmed_total": status_counts["confirmed"],
                "rejected_total": status_counts["rejected"],
                "reclassified_total": reclassified_total,
                "manual_added_total": manual_count,
                "field_precision_rate": (
                    round(exact_agreed_total / reviewed_decisive, 4)
                    if reviewed_decisive > 0
                    else None
                ),
                "per_class": per_class_agr,
            }

            recent_rows = conn.execute(
                """
                SELECT
                    i.id, i.media_type, i.file_path, i.original_filename,
                    i.corridor_id, i.triage_priority, i.created_at, i.inspector_note,
                    COALESCE(i.repair_status, 'open') AS repair_status,
                    COALESCE(i.citizen_report_count, 1) AS citizen_report_count,
                    COALESCE(i.work_order_status, 'none') AS work_order_status,
                    COALESCE(i.spam_status, 'clean') AS spam_status,
                    i.after_scene_match,
                    COUNT(p.id) AS prediction_count,
                    SUM(CASE WHEN p.id IS NOT NULL AND COALESCE(r.status, 'pending') = 'confirmed' THEN 1 ELSE 0 END) AS confirmed_count,
                    SUM(CASE WHEN p.id IS NOT NULL AND COALESCE(r.status, 'pending') = 'pending' THEN 1 ELSE 0 END) AS pending_count
                FROM inspections i
                LEFT JOIN predictions p ON p.inspection_id = i.id
                LEFT JOIN reviews r ON r.prediction_id = p.id
                WHERE COALESCE(i.spam_status, 'clean') != 'spam_rejected'
                GROUP BY i.id
                ORDER BY (CASE WHEN COALESCE(i.repair_status, 'open') = 'open' THEN 0 ELSE 1 END) ASC,
                         i.id DESC,
                         COALESCE(i.citizen_report_count, 1) DESC
                LIMIT ?
                """,
                (recent_limit,),
            ).fetchall()

        return {
            "total_inspections": total_insp,
            "open_repair_count": open_repairs,
            "resolved_repair_count": resolved_repairs,
            "pending_audit_count": pending_audit_count,
            "crew_assigned_count": crew_assigned_count,
            "spam_count": spam_count,
            "total_detections": total_pred,
            "total_guidance_queries": total_guid,
            "manual_observation_count": manual_count,
            "review_status_counts": status_counts,
            "class_counts": class_counts,
            "confirmed_class_counts": confirmed_class_counts,
            "human_agreement": human_agreement,
            "recent_inspections": [
                {
                    "id": int(r["id"]),
                    "media_type": str(r["media_type"]),
                    "media_ref": str(r["original_filename"] or Path(str(r["file_path"])).name),
                    "corridor_id": str(r["corridor_id"] or ""),
                    "triage_priority": str(r["triage_priority"] or ""),
                    "repair_status": str(r["repair_status"] or "open"),
                    "citizen_report_count": int(r["citizen_report_count"] or 1),
                    "work_order_status": str(r["work_order_status"] or "none"),
                    "spam_status": str(r["spam_status"] or "clean"),
                    "after_scene_match": float(r["after_scene_match"]) if r["after_scene_match"] is not None else None,
                    "created_at": str(r["created_at"]),
                    "inspector_note": str(r["inspector_note"]),
                    "prediction_count": int(r["prediction_count"]),
                    "confirmed_count": int(r["confirmed_count"] or 0),
                    "pending_count": int(r["pending_count"] or 0),
                }
                for r in recent_rows
            ],
        }

    def list_guidance_history(
        self,
        inspection_id: int | None = None,
        limit: int = 30,
    ) -> list[GuidanceRecord]:
        """Return persisted RAG guidance queries ordered newest-first."""
        with self._connect() as conn:
            if inspection_id is not None:
                rows = conn.execute(
                    """
                    SELECT id, inspection_id, question, answer, abstained, citations_json, created_at,
                           max_retrieval_score, provider_used, mode, grounding_verified
                    FROM guidance_history
                    WHERE inspection_id = ?
                    ORDER BY id DESC
                    LIMIT ?
                    """,
                    (inspection_id, limit),
                ).fetchall()
            else:
                rows = conn.execute(
                    """
                    SELECT id, inspection_id, question, answer, abstained, citations_json, created_at,
                           max_retrieval_score, provider_used, mode, grounding_verified
                    FROM guidance_history
                    ORDER BY id DESC
                    LIMIT ?
                    """,
                    (limit,),
                ).fetchall()
        return [
            GuidanceRecord(
                id=int(r["id"]),
                inspection_id=int(r["inspection_id"]) if r["inspection_id"] is not None else None,
                question=str(r["question"]),
                answer=str(r["answer"]),
                abstained=bool(r["abstained"]),
                citations_json=str(r["citations_json"]),
                created_at=str(r["created_at"]),
                max_retrieval_score=(
                    float(r["max_retrieval_score"])
                    if r["max_retrieval_score"] is not None
                    else None
                ),
                provider_used=str(r["provider_used"] or ""),
                mode=str(r["mode"] or "qa"),
                grounding_verified=bool(r["grounding_verified"] if r["grounding_verified"] is not None else 1),
            )
            for r in rows
        ]

    def search_inspections(
        self,
        search: str | None = None,
        media_type: str | None = None,
        damage_class: str | None = None,
        review_status: str | None = None,
        repair_status: str | None = None,
        date_from: str | None = None,
        date_to: str | None = None,
        limit: int = 100,
        offset: int = 0,
        actor_user_id: int | None = None,
        spam_status: str | None = None,
        work_order_status: str | None = None,
        exclude_spam_rejected: bool = False,
        citizen_only: bool = False,
    ) -> list[dict]:
        """Search and filter inspections with normalized #ID matching, escaped LIKE, and repair lifecycle."""
        where_clauses: list[str] = []
        params: list[object] = []

        if exclude_spam_rejected:
            where_clauses.append("COALESCE(i.spam_status, 'clean') != 'spam_rejected'")
        if citizen_only:
            where_clauses.append(
                "(COALESCE(i.triage_priority, '') = 'Citizen Report' OR EXISTS (SELECT 1 FROM citizen_reports cr WHERE cr.inspection_id = i.id))"
            )
        if spam_status is not None:
            where_clauses.append("COALESCE(i.spam_status, 'clean') = ?")
            params.append(spam_status)
        if work_order_status is not None:
            where_clauses.append("COALESCE(i.work_order_status, 'none') = ?")
            params.append(work_order_status)

        if actor_user_id is not None:
            where_clauses.append(
                "(i.created_by_user_id = ? OR EXISTS (SELECT 1 FROM citizen_reports cr WHERE cr.inspection_id = i.id AND cr.user_id = ?))"
            )
            params.extend([actor_user_id, actor_user_id])

        if media_type is not None:
            where_clauses.append("i.media_type = ?")
            params.append(media_type)
        if repair_status is not None:
            where_clauses.append("COALESCE(i.repair_status, 'open') = ?")
            params.append(repair_status)
        if date_from:
            where_clauses.append("substr(i.created_at, 1, 10) >= ?")
            params.append(date_from)
        if date_to:
            where_clauses.append("substr(i.created_at, 1, 10) <= ?")
            params.append(date_to)
        if search and search.strip():
            raw_s = search.strip()
            id_q = raw_s.lstrip("#").strip()
            esc = raw_s.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
            term = f"%{esc}%"
            id_esc = id_q.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
            id_term = f"%{id_esc}%"
            where_clauses.append(
                """(
                    CAST(i.id AS TEXT) LIKE ? ESCAPE '\\'
                    OR i.file_path LIKE ? ESCAPE '\\'
                    OR i.original_filename LIKE ? ESCAPE '\\'
                    OR i.inspector_note LIKE ? ESCAPE '\\'
                    OR i.corridor_id LIKE ? ESCAPE '\\'
                    OR i.chainage LIKE ? ESCAPE '\\'
                    OR i.inspector_name LIKE ? ESCAPE '\\'
                    OR COALESCE(i.resolution_note, '') LIKE ? ESCAPE '\\'
                    OR EXISTS (
                        SELECT 1 FROM predictions px
                        LEFT JOIN reviews rx ON rx.prediction_id = px.id
                        WHERE px.inspection_id = i.id AND rx.reviewer_note LIKE ? ESCAPE '\\'
                    )
                    OR EXISTS (
                        SELECT 1 FROM manual_observations mx
                        WHERE mx.inspection_id = i.id AND mx.note LIKE ? ESCAPE '\\'
                    )
                )"""
            )
            params.extend([id_term, term, term, term, term, term, term, term, term, term])
        if damage_class:
            where_clauses.append(
                """
                (EXISTS (
                    SELECT 1 FROM predictions px
                    LEFT JOIN reviews rx ON rx.prediction_id = px.id
                    WHERE px.inspection_id = i.id
                      AND COALESCE(rx.status, 'pending') != 'rejected'
                      AND COALESCE(rx.corrected_class_name, px.class_name) = ?
                ) OR EXISTS (
                    SELECT 1 FROM manual_observations mx
                    WHERE mx.inspection_id = i.id AND mx.class_name = ?
                ))
                """
            )
            params.extend([damage_class, damage_class])
        if review_status:
            where_clauses.append(
                """
                EXISTS (
                    SELECT 1 FROM predictions px
                    LEFT JOIN reviews rx ON rx.prediction_id = px.id
                    WHERE px.inspection_id = i.id AND COALESCE(rx.status, 'pending') = ?
                )
                """
            )
            params.append(review_status)

        where_sql = ("WHERE " + " AND ".join(where_clauses)) if where_clauses else ""
        sql = f"""
            SELECT
                i.id, i.media_type, i.file_path, i.original_filename,
                i.corridor_id, i.chainage, i.triage_priority,
                COALESCE(i.repair_status, 'open') AS repair_status,
                i.resolved_at,
                COALESCE(i.citizen_report_count, 1) AS citizen_report_count,
                COALESCE(i.work_order_status, 'none') AS work_order_status,
                COALESCE(i.spam_status, 'clean') AS spam_status,
                i.after_scene_match,
                i.created_at, i.inspector_note,
                COUNT(p.id) AS prediction_count,
                SUM(CASE WHEN p.id IS NOT NULL AND COALESCE(r.status, 'pending') = 'confirmed' THEN 1 ELSE 0 END) AS confirmed_count,
                SUM(CASE WHEN p.id IS NOT NULL AND COALESCE(r.status, 'pending') = 'rejected' THEN 1 ELSE 0 END) AS rejected_count,
                SUM(CASE WHEN p.id IS NOT NULL AND COALESCE(r.status, 'pending') = 'uncertain' THEN 1 ELSE 0 END) AS uncertain_count,
                SUM(CASE WHEN p.id IS NOT NULL AND COALESCE(r.status, 'pending') = 'pending' THEN 1 ELSE 0 END) AS pending_count,
                GROUP_CONCAT(DISTINCT CASE
                    WHEN COALESCE(r.status, 'pending') != 'rejected'
                    THEN COALESCE(r.corrected_class_name, p.class_name)
                END) AS ai_classes_csv,
                (SELECT GROUP_CONCAT(DISTINCT mx.class_name) FROM manual_observations mx WHERE mx.inspection_id = i.id) AS manual_classes_csv,
                (SELECT COUNT(*) FROM guidance_history gh WHERE gh.inspection_id = i.id) AS guidance_count
            FROM inspections i
            LEFT JOIN predictions p ON p.inspection_id = i.id
            LEFT JOIN reviews r ON r.prediction_id = p.id
            {where_sql}
            GROUP BY i.id
            ORDER BY i.id DESC
            LIMIT ? OFFSET ?
        """
        params.extend([limit, max(0, offset)])
        with self._connect() as conn:
            rows = conn.execute(sql, tuple(params)).fetchall()

        results: list[dict] = []
        for r in rows:
            raw_ai = str(r["ai_classes_csv"] or "")
            raw_man = str(r["manual_classes_csv"] or "")
            classes = sorted(
                {c for c in (raw_ai + "," + raw_man).split(",") if c}
            )
            results.append(
                {
                    "id": int(r["id"]),
                    "media_type": str(r["media_type"]),
                    "media_ref": str(r["original_filename"] or Path(str(r["file_path"])).name),
                    "corridor_id": str(r["corridor_id"] or ""),
                    "chainage": str(r["chainage"] or ""),
                    "triage_priority": str(r["triage_priority"] or ""),
                    "repair_status": str(r["repair_status"] or "open"),
                    "resolved_at": str(r["resolved_at"]) if r["resolved_at"] else None,
                    "citizen_report_count": int(r["citizen_report_count"] or 1),
                    "work_order_status": str(r["work_order_status"] or "none"),
                    "spam_status": str(r["spam_status"] or "clean"),
                    "after_scene_match": float(r["after_scene_match"]) if r["after_scene_match"] is not None else None,
                    "created_at": str(r["created_at"]),
                    "inspector_note": str(r["inspector_note"]),
                    "prediction_count": int(r["prediction_count"]),
                    "confirmed_count": int(r["confirmed_count"] or 0),
                    "rejected_count": int(r["rejected_count"] or 0),
                    "uncertain_count": int(r["uncertain_count"] or 0),
                    "pending_count": int(r["pending_count"] or 0),
                    "classes_detected": classes,
                    "guidance_count": int(r["guidance_count"] or 0),
                }
            )
        return results

    def export_active_learning_dataset(
        self,
        storage_root: Path,
        output_zip: Path,
    ) -> dict:
        """Export human-verified image inspections & hard-negative/corrected labels as YOLO zip."""
        import cv2

        uploads_root = (storage_root / "uploads").resolve()
        inspections = [insp for insp in self.list_inspections(limit=1000) if insp.media_type == "image"]
        exported_images = 0
        total_boxes = 0
        hard_negative_images = 0

        output_zip.parent.mkdir(parents=True, exist_ok=True)
        manifest_items: list[dict] = []

        with zipfile.ZipFile(output_zip, "w", compression=zipfile.ZIP_DEFLATED) as zf:
            for insp in inspections:
                loaded = self.get_inspection(insp.id)
                if loaded is None:
                    continue
                _, preds, _ = loaded
                manual_obs = self.list_manual_observations(insp.id)

                confirmed_preds = [p for p in preds if p.review_status == "confirmed"]
                rejected_preds = [p for p in preds if p.review_status == "rejected"]
                unresolved = [p for p in preds if p.review_status in ("pending", "uncertain")]
                # Only export images where human review finished decisively or manual boxes exist
                if unresolved or (not confirmed_preds and not rejected_preds and not manual_obs):
                    continue

                img_path = (uploads_root / insp.file_path).resolve()
                if not img_path.is_file():
                    continue
                stem = f"hitl_{insp.id:05d}_{img_path.stem}"
                # EXIF-normalize and strip GPS/metadata cleanly so exported images align 1:1 with YOLO boxes.
                try:
                    with Image.open(img_path) as raw_pil:
                        clean_pil = ImageOps.exif_transpose(raw_pil).convert("RGB")
                        w, h = clean_pil.size
                        buf = io.BytesIO()
                        clean_pil.save(buf, format="JPEG", quality=92)
                        clean_bytes = buf.getvalue()
                    arc_ext = ".jpg"
                except Exception:
                    im = cv2.imread(str(img_path))
                    if im is None:
                        continue
                    h, w = im.shape[:2]
                    clean_bytes = img_path.read_bytes()
                    arc_ext = img_path.suffix.lower()
                if w <= 0 or h <= 0:
                    continue

                yolo_lines: list[str] = []
                for p in confirmed_preds:
                    cls_name = effective_confirmed_class(p)
                    cid = RDD_CLASS_MAP[cls_name]
                    xc = max(0.0, min(1.0, ((p.xmin + p.xmax) * 0.5) / w))
                    yc = max(0.0, min(1.0, ((p.ymin + p.ymax) * 0.5) / h))
                    bw = max(1e-4, min(1.0, abs(p.xmax - p.xmin) / w))
                    bh = max(1e-4, min(1.0, abs(p.ymax - p.ymin) / h))
                    yolo_lines.append(f"{cid} {xc:.6f} {yc:.6f} {bw:.6f} {bh:.6f}")

                for m in manual_obs:
                    cid = RDD_CLASS_MAP[m.class_name]
                    xc = max(0.0, min(1.0, ((m.xmin + m.xmax) * 0.5) / w))
                    yc = max(0.0, min(1.0, ((m.ymin + m.ymax) * 0.5) / h))
                    bw = max(1e-4, min(1.0, abs(m.xmax - m.xmin) / w))
                    bh = max(1e-4, min(1.0, abs(m.ymax - m.ymin) / h))
                    yolo_lines.append(f"{cid} {xc:.6f} {yc:.6f} {bw:.6f} {bh:.6f}")

                zf.writestr(f"images/train/{stem}{arc_ext}", clean_bytes)
                zf.writestr(f"labels/train/{stem}.txt", "\n".join(yolo_lines) + ("\n" if yolo_lines else ""))
                exported_images += 1
                total_boxes += len(yolo_lines)
                if not yolo_lines:
                    hard_negative_images += 1
                manifest_items.append(
                    {
                        "inspection_id": insp.id,
                        "image": f"images/train/{stem}{arc_ext}",
                        "boxes": len(yolo_lines),
                        "reclassified": sum(1 for p in confirmed_preds if p.corrected_class_name),
                        "rejected_fp": len(rejected_preds),
                        "manual_fn": len(manual_obs),
                    }
                )

            dataset_yaml = yaml.safe_dump(
                {
                    "path": ".",
                    "train": "images/train",
                    "val": "images/train",
                    "note": "HITL delta batch only — merge into training set and evaluate on your held-out val split.",
                    "names": {idx: label for label, idx in RDD_CLASS_MAP.items()},
                    "class_descriptions": CLASS_DESCRIPTIONS,
                },
                sort_keys=False,
            )
            zf.writestr("dataset.yaml", dataset_yaml)
            summary = {
                "generated_utc": utc_now_iso(),
                "exported_images": exported_images,
                "total_verified_boxes": total_boxes,
                "hard_negative_images": hard_negative_images,
                "items": manifest_items,
            }
            zf.writestr("active_learning_manifest.json", json.dumps(summary, indent=2))
        return summary

    # ------------------------------------------------------------------
    # D-018: Users, RBAC, Spot Clustering, Work Orders & Audit Timeline
    # ------------------------------------------------------------------

    def _row_to_user_dict(self, r: sqlite3.Row) -> dict:
        return {
            "id": int(r["id"]),
            "full_name": str(r["full_name"]),
            "contact_id": str(r["contact_id"]),
            "role": str(r["role"]),
            "ward_code": str(r["ward_code"] or ""),
            "trust_score": float(r["trust_score"] if r["trust_score"] is not None else 1.0),
            "spam_flags": int(r["spam_flags"] or 0),
            "is_active": bool(r["is_active"]),
            "created_at": str(r["created_at"]),
        }

    def ensure_default_accounts(self, password_hasher) -> None:
        """Seed 3 local evaluation accounts (citizen, municipal_officer, field_crew) when users table is empty."""
        with self._connect() as conn:
            cnt = int(conn.execute("SELECT COUNT(*) FROM users").fetchone()[0])
            if cnt > 0:
                return
            now = utc_now_iso()
            defaults = [
                ("Asha Citizen", "citizen@smartroad.local", password_hasher("citizen123"), "citizen", "WARD-07"),
                ("Meera Officer (PWD)", "officer@smartroad.local", password_hasher("officer123"), "municipal_officer", "WARD-07"),
                ("Suresh Gang-B Crew", "crew@smartroad.local", password_hasher("crew123"), "field_crew", "WARD-07"),
            ]
            for name, cid, ph, role, ward in defaults:
                conn.execute(
                    """
                    INSERT INTO users (full_name, contact_id, password_hash, role, ward_code, created_at)
                    VALUES (?, ?, ?, ?, ?, ?)
                    """,
                    (name, cid, ph, role, ward, now),
                )

    def create_user(
        self,
        full_name: str,
        contact_id: str,
        password_hash: str,
        role: str = "citizen",
        ward_code: str = "",
    ) -> dict:
        clean_role = validate_user_role(role)
        clean_contact = contact_id.strip().lower()
        clean_name = full_name.strip()
        if not clean_contact or not clean_name:
            raise ValueError("full_name and contact_id are required.")
        now = utc_now_iso()
        with self._connect() as conn:
            cur = conn.execute(
                """
                INSERT INTO users (full_name, contact_id, password_hash, role, ward_code, created_at)
                VALUES (?, ?, ?, ?, ?, ?)
                """,
                (clean_name, clean_contact, password_hash, clean_role, ward_code.strip(), now),
            )
            uid = int(cur.lastrowid)
            row = conn.execute("SELECT * FROM users WHERE id = ?", (uid,)).fetchone()
        assert row is not None
        return self._row_to_user_dict(row)

    def get_user_by_contact(self, contact_id: str, include_hash: bool = False) -> dict | None:
        clean = contact_id.strip().lower()
        if not clean:
            return None
        with self._connect() as conn:
            row = conn.execute("SELECT * FROM users WHERE contact_id = ?", (clean,)).fetchone()
        if row is None:
            return None
        d = self._row_to_user_dict(row)
        if include_hash:
            d["password_hash"] = str(row["password_hash"])
        return d

    def get_user_by_id(self, user_id: int) -> dict | None:
        with self._connect() as conn:
            row = conn.execute("SELECT * FROM users WHERE id = ?", (user_id,)).fetchone()
        return self._row_to_user_dict(row) if row is not None else None

    def list_users_by_role(self, role: str) -> list[dict]:
        clean_role = validate_user_role(role)
        with self._connect() as conn:
            rows = conn.execute(
                "SELECT * FROM users WHERE role = ? AND is_active = 1 ORDER BY id ASC",
                (clean_role,),
            ).fetchall()
        return [self._row_to_user_dict(r) for r in rows]

    def increment_user_spam_flag(self, user_id: int) -> dict | None:
        with self._connect() as conn:
            conn.execute(
                """
                UPDATE users
                SET spam_flags = spam_flags + 1,
                    trust_score = MAX(0.1, ROUND(trust_score - 0.25, 2))
                WHERE id = ?
                """,
                (user_id,),
            )
            row = conn.execute("SELECT * FROM users WHERE id = ?", (user_id,)).fetchone()
        return self._row_to_user_dict(row) if row is not None else None

    def count_recent_reports_by_actor(
        self,
        user_id: int | None,
        reporter_name: str,
        minutes: int = 60,
    ) -> int:
        from datetime import datetime, timedelta, timezone

        cutoff = (datetime.now(timezone.utc) - timedelta(minutes=minutes)).strftime("%Y-%m-%dT%H:%M:%SZ")
        with self._connect() as conn:
            if user_id is not None:
                row = conn.execute(
                    "SELECT COUNT(*) FROM citizen_reports WHERE user_id = ? AND reported_at >= ?",
                    (user_id, cutoff),
                ).fetchone()
                return int(row[0])
            clean_name = (reporter_name or "").strip()
            if not clean_name or clean_name == "Citizen Reporter":
                return 0
            row = conn.execute(
                "SELECT COUNT(*) FROM citizen_reports WHERE LOWER(reporter_name) = LOWER(?) AND reported_at >= ?",
                (clean_name, cutoff),
            ).fetchone()
            return int(row[0])

    def find_open_spot_by_key_or_hash(
        self,
        spot_key: str,
        media_sha256: str,
    ) -> int | None:
        clean_key = (spot_key or "").strip()
        clean_hash = (media_sha256 or "").strip()
        with self._connect() as conn:
            if clean_key:
                row = conn.execute(
                    """
                    SELECT id FROM inspections
                    WHERE spot_key = ?
                      AND COALESCE(repair_status, 'open') = 'open'
                      AND COALESCE(spam_status, 'clean') != 'spam_rejected'
                    ORDER BY id ASC LIMIT 1
                    """,
                    (clean_key,),
                ).fetchone()
                if row is not None:
                    return int(row["id"])
            if clean_hash:
                row = conn.execute(
                    """
                    SELECT id FROM inspections
                    WHERE media_sha256 = ?
                      AND COALESCE(repair_status, 'open') = 'open'
                      AND COALESCE(spam_status, 'clean') != 'spam_rejected'
                    ORDER BY id ASC LIMIT 1
                    """,
                    (clean_hash,),
                ).fetchone()
                if row is not None:
                    return int(row["id"])
        return None

    def record_initial_citizen_report(
        self,
        inspection_id: int,
        user_id: int | None,
        reporter_name: str,
        note: str,
        spot_key: str,
    ) -> None:
        now = utc_now_iso()
        with self._connect() as conn:
            conn.execute(
                """
                INSERT INTO citizen_reports (inspection_id, user_id, reporter_name, note, reported_at)
                VALUES (?, ?, ?, ?, ?)
                """,
                (inspection_id, user_id, reporter_name.strip() or "Citizen Reporter", note.strip(), now),
            )
            conn.execute(
                """
                INSERT INTO ticket_audit_log (
                    inspection_id, actor_user_id, actor_role, actor_name, action, details_json, created_at
                )
                VALUES (?, ?, 'citizen', ?, 'CITIZEN_REPORTED', ?, ?)
                """,
                (
                    inspection_id,
                    user_id,
                    reporter_name.strip() or "Citizen Reporter",
                    json.dumps({"spot_key": spot_key, "count": 1}),
                    now,
                ),
            )

    def upvote_open_spot(
        self,
        inspection_id: int,
        user_id: int | None,
        reporter_name: str,
        note: str,
    ) -> tuple[bool, int]:
        """Merge a duplicate citizen complaint into an open spot without duplicating stored images."""
        now = utc_now_iso()
        clean_name = reporter_name.strip() or "Citizen Reporter"
        with self._connect() as conn:
            if user_id is not None:
                dup_user = conn.execute(
                    "SELECT 1 FROM citizen_reports WHERE inspection_id = ? AND user_id = ? LIMIT 1",
                    (inspection_id, user_id),
                ).fetchone()
                if dup_user is not None:
                    row = conn.execute(
                        "SELECT COALESCE(citizen_report_count, 1) FROM inspections WHERE id = ?",
                        (inspection_id,),
                    ).fetchone()
                    return False, int(row[0]) if row else 1
            conn.execute(
                """
                INSERT INTO citizen_reports (inspection_id, user_id, reporter_name, note, reported_at)
                VALUES (?, ?, ?, ?, ?)
                """,
                (inspection_id, user_id, clean_name, note.strip(), now),
            )
            conn.execute(
                """
                UPDATE inspections
                SET citizen_report_count = COALESCE(citizen_report_count, 1) + 1
                WHERE id = ?
                """,
                (inspection_id,),
            )
            row = conn.execute(
                "SELECT COALESCE(citizen_report_count, 1) FROM inspections WHERE id = ?",
                (inspection_id,),
            ).fetchone()
            new_count = int(row[0]) if row else 1
            conn.execute(
                """
                INSERT INTO ticket_audit_log (
                    inspection_id, actor_user_id, actor_role, actor_name, action, details_json, created_at
                )
                VALUES (?, ?, 'citizen', ?, 'CITIZEN_UPVOTED', ?, ?)
                """,
                (
                    inspection_id,
                    user_id,
                    clean_name,
                    json.dumps({"citizen_report_count": new_count, "note": note.strip()[:180]}),
                    now,
                ),
            )
        return True, new_count

    def list_citizen_reports(self, inspection_id: int) -> list[dict]:
        with self._connect() as conn:
            rows = conn.execute(
                """
                SELECT id, inspection_id, user_id, reporter_name, note, reported_at
                FROM citizen_reports
                WHERE inspection_id = ?
                ORDER BY id DESC
                LIMIT 50
                """,
                (inspection_id,),
            ).fetchall()
        return [
            {
                "id": int(r["id"]),
                "inspection_id": int(r["inspection_id"]),
                "user_id": int(r["user_id"]) if r["user_id"] is not None else None,
                "reporter_name": str(r["reporter_name"] or ""),
                "note": str(r["note"] or ""),
                "reported_at": str(r["reported_at"]),
            }
            for r in rows
        ]

    def can_user_access_public_ticket(self, inspection_id: int, user_id: int) -> bool:
        """Verify whether a citizen created or upvoted the given ticket."""
        with self._connect() as conn:
            row = conn.execute(
                """
                SELECT 1 FROM inspections i
                WHERE i.id = ?
                  AND (
                    i.created_by_user_id = ?
                    OR EXISTS (
                        SELECT 1 FROM citizen_reports cr
                        WHERE cr.inspection_id = i.id AND cr.user_id = ?
                    )
                  )
                LIMIT 1
                """,
                (inspection_id, user_id, user_id),
            ).fetchone()
        return row is not None

    def append_audit_event(
        self,
        inspection_id: int,
        action: str,
        actor_user_id: int | None = None,
        actor_role: str = "system",
        actor_name: str = "System",
        details: dict | None = None,
    ) -> int:
        now = utc_now_iso()
        with self._connect() as conn:
            cur = conn.execute(
                """
                INSERT INTO ticket_audit_log (
                    inspection_id, actor_user_id, actor_role, actor_name, action, details_json, created_at
                )
                VALUES (?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    inspection_id,
                    actor_user_id,
                    actor_role,
                    actor_name.strip() or "System",
                    action.strip(),
                    json.dumps(details or {}),
                    now,
                ),
            )
            return int(cur.lastrowid)

    def list_audit_events(self, inspection_id: int) -> list[dict]:
        with self._connect() as conn:
            rows = conn.execute(
                """
                SELECT id, inspection_id, actor_user_id, actor_role, actor_name, action, details_json, created_at
                FROM ticket_audit_log
                WHERE inspection_id = ?
                ORDER BY id ASC
                """,
                (inspection_id,),
            ).fetchall()
        out: list[dict] = []
        for r in rows:
            try:
                det = json.loads(str(r["details_json"] or "{}"))
            except json.JSONDecodeError:
                det = {}
            out.append(
                {
                    "id": int(r["id"]),
                    "inspection_id": int(r["inspection_id"]),
                    "actor_user_id": int(r["actor_user_id"]) if r["actor_user_id"] is not None else None,
                    "actor_role": str(r["actor_role"]),
                    "actor_name": str(r["actor_name"]),
                    "action": str(r["action"]),
                    "details": det if isinstance(det, dict) else {},
                    "created_at": str(r["created_at"]),
                }
            )
        return out

    def assign_work_order(
        self,
        inspection_id: int,
        assigned_by_user_id: int | None,
        crew_user_id: int | None,
        crew_name: str,
        contractor_name: str = "",
        depth_band: str = "medium",
        priority_note: str = "",
        target_sla_date: str = "",
        estimated_cost_inr: float | None = None,
        crew_size: int | None = None,
        estimated_hours: float | None = None,
    ) -> dict | None:
        clean_depth = validate_depth_band(depth_band)
        now = utc_now_iso()
        with self._connect() as conn:
            exists = conn.execute("SELECT 1 FROM inspections WHERE id = ?", (inspection_id,)).fetchone()
            if exists is None:
                return None
            conn.execute(
                """
                INSERT INTO work_orders (
                    inspection_id, assigned_by_user_id, crew_user_id, crew_name, contractor_name,
                    depth_band, priority_note, target_sla_date, estimated_cost_inr,
                    crew_size, estimated_hours, status, assigned_at
                )
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'crew_assigned', ?)
                ON CONFLICT(inspection_id) DO UPDATE SET
                    assigned_by_user_id = excluded.assigned_by_user_id,
                    crew_user_id = excluded.crew_user_id,
                    crew_name = excluded.crew_name,
                    contractor_name = excluded.contractor_name,
                    depth_band = excluded.depth_band,
                    priority_note = excluded.priority_note,
                    target_sla_date = excluded.target_sla_date,
                    estimated_cost_inr = excluded.estimated_cost_inr,
                    crew_size = excluded.crew_size,
                    estimated_hours = excluded.estimated_hours,
                    status = 'crew_assigned',
                    assigned_at = excluded.assigned_at,
                    submitted_at = NULL,
                    resolved_at = NULL
                """,
                (
                    inspection_id,
                    assigned_by_user_id,
                    crew_user_id,
                    crew_name.strip(),
                    contractor_name.strip(),
                    clean_depth,
                    priority_note.strip(),
                    target_sla_date.strip(),
                    estimated_cost_inr,
                    crew_size,
                    estimated_hours,
                    now,
                ),
            )
            conn.execute(
                "UPDATE inspections SET work_order_status = 'crew_assigned', repair_status = 'open' WHERE id = ?",
                (inspection_id,),
            )
        return self.get_work_order_for_inspection(inspection_id)

    def get_work_order_for_inspection(self, inspection_id: int) -> dict | None:
        with self._connect() as conn:
            row = conn.execute(
                """
                SELECT w.*, COALESCE(i.repair_status, 'open') AS repair_status
                FROM work_orders w
                JOIN inspections i ON i.id = w.inspection_id
                WHERE w.inspection_id = ?
                """,
                (inspection_id,),
            ).fetchone()
        return self._row_to_work_order(row, repair_status=str(row["repair_status"])) if row is not None else None

    @staticmethod
    def _compute_is_overdue_sla(
        target_sla_date: str, status: str, repair_status: str = "open"
    ) -> bool:
        sla = (target_sla_date or "").strip()
        if not sla or repair_status == "resolved" or status == "verified_resolved":
            return False
        today_utc = utc_now_iso()[:10]
        return sla < today_utc

    def _row_to_work_order(
        self, row: sqlite3.Row, repair_status: str = "open"
    ) -> dict:
        target_sla = str(row["target_sla_date"] or "")
        status = str(row["status"])
        return {
            "id": int(row["id"]),
            "inspection_id": int(row["inspection_id"]),
            "assigned_by_user_id": int(row["assigned_by_user_id"]) if row["assigned_by_user_id"] is not None else None,
            "crew_user_id": int(row["crew_user_id"]) if row["crew_user_id"] is not None else None,
            "crew_name": str(row["crew_name"] or ""),
            "contractor_name": str(row["contractor_name"] or ""),
            "depth_band": str(row["depth_band"] or "medium"),
            "priority_note": str(row["priority_note"] or ""),
            "target_sla_date": target_sla,
            "is_overdue_sla": self._compute_is_overdue_sla(target_sla, status, repair_status),
            "estimated_cost_inr": float(row["estimated_cost_inr"]) if row["estimated_cost_inr"] is not None else None,
            "crew_size": int(row["crew_size"]) if row["crew_size"] is not None else None,
            "estimated_hours": float(row["estimated_hours"]) if row["estimated_hours"] is not None else None,
            "status": status,
            "assigned_at": str(row["assigned_at"]),
            "submitted_at": str(row["submitted_at"]) if row["submitted_at"] else None,
            "resolved_at": str(row["resolved_at"]) if row["resolved_at"] else None,
        }

    def list_work_orders(self, crew_user_id: int | None = None, limit: int = 100) -> list[dict]:
        where = "WHERE w.crew_user_id = ?" if crew_user_id is not None else ""
        params: tuple = (crew_user_id, limit) if crew_user_id is not None else (limit,)
        with self._connect() as conn:
            rows = conn.execute(
                f"""
                SELECT w.*, i.corridor_id, i.chainage, i.file_path, i.original_filename,
                       COALESCE(i.citizen_report_count, 1) AS citizen_report_count,
                       COALESCE(i.repair_status, 'open') AS repair_status,
                       i.after_image_path, i.after_scene_match, i.reused_after_from_id
                FROM work_orders w
                JOIN inspections i ON i.id = w.inspection_id
                {where}
                ORDER BY CASE WHEN w.status = 'crew_assigned' THEN 0 WHEN w.status = 'repair_submitted' THEN 1 ELSE 2 END, w.id DESC
                LIMIT ?
                """,
                params,
            ).fetchall()
        out: list[dict] = []
        for r in rows:
            rep_status = str(r["repair_status"] or "open")
            item = self._row_to_work_order(r, repair_status=rep_status)
            item["corridor_id"] = str(r["corridor_id"] or "")
            item["chainage"] = str(r["chainage"] or "")
            item["media_ref"] = str(r["original_filename"] or Path(str(r["file_path"])).name)
            item["citizen_report_count"] = int(r["citizen_report_count"] or 1)
            item["repair_status"] = rep_status
            item["after_image_path"] = str(r["after_image_path"]) if r["after_image_path"] else None
            item["after_scene_match"] = float(r["after_scene_match"]) if r["after_scene_match"] is not None else None
            item["reused_after_from_id"] = int(r["reused_after_from_id"]) if r["reused_after_from_id"] is not None else None
            out.append(item)
        return out

    def find_reused_after_image(self, after_sha256: str, exclude_inspection_id: int) -> int | None:
        clean = after_sha256.strip()
        if not clean:
            return None
        with self._connect() as conn:
            row = conn.execute(
                """
                SELECT id FROM inspections
                WHERE after_sha256 = ? AND id != ?
                ORDER BY id DESC LIMIT 1
                """,
                (clean, exclude_inspection_id),
            ).fetchone()
        return int(row["id"]) if row is not None else None

    def mark_inspection_spam(
        self,
        inspection_id: int,
        spam_status: str = "spam_rejected",
        actor_user_id: int | None = None,
        actor_name: str = "Officer",
        reason: str = "",
    ) -> dict | None:
        if spam_status not in ("clean", "quarantined", "spam_rejected"):
            raise ValueError(f"Invalid spam_status '{spam_status}'")
        now = utc_now_iso()
        with self._connect() as conn:
            row = conn.execute(
                "SELECT id, created_by_user_id, COALESCE(spam_status, 'clean') AS spam_status FROM inspections WHERE id = ?",
                (inspection_id,),
            ).fetchone()
            if row is None:
                return None
            prev_spam = str(row["spam_status"])
            creator_id = int(row["created_by_user_id"]) if row["created_by_user_id"] is not None else None
            conn.execute(
                """
                UPDATE inspections
                SET spam_status = ?,
                    work_order_status = CASE WHEN ? = 'spam_rejected' THEN 'cancelled' ELSE work_order_status END,
                    resolution_note = CASE WHEN ? != '' THEN ? ELSE resolution_note END
                WHERE id = ?
                """,
                (spam_status, spam_status, reason.strip(), reason.strip(), inspection_id),
            )
            if spam_status == "spam_rejected":
                conn.execute(
                    "UPDATE work_orders SET status = 'cancelled' WHERE inspection_id = ? AND status IN ('crew_assigned', 'repair_submitted')",
                    (inspection_id,),
                )
            if spam_status == "spam_rejected" and prev_spam != "spam_rejected" and creator_id is not None:
                conn.execute(
                    """
                    UPDATE users
                    SET spam_flags = spam_flags + 1,
                        trust_score = MAX(0.1, ROUND(trust_score - 0.25, 2))
                    WHERE id = ?
                    """,
                    (creator_id,),
                )
            conn.execute(
                """
                INSERT INTO ticket_audit_log (
                    inspection_id, actor_user_id, actor_role, actor_name, action, details_json, created_at
                )
                VALUES (?, ?, 'municipal_officer', ?, 'SPAM_FLAGGED', ?, ?)
                """,
                (
                    inspection_id,
                    actor_user_id,
                    actor_name,
                    json.dumps({"spam_status": spam_status, "reason": reason.strip()}),
                    now,
                ),
            )
        return {"inspection_id": inspection_id, "spam_status": spam_status, "flagged_user_id": creator_id}
