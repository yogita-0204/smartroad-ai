"""Resumable subset downloader for official RDD2022 archives on Figshare."""

from __future__ import annotations

import argparse
import io
import json
import struct
import time
import urllib.error
import urllib.request
import zipfile
import zlib
from datetime import datetime, timezone
from pathlib import Path

from tqdm import tqdm

from computer_vision.config import (
    DATASET_CITATION,
    DATASET_LICENSE,
    FIGSHARE_ARTICLE_ID,
    FIGSHARE_DOI,
    FIGSHARE_ZIP_SIZE,
    FIGSHARE_ZIP_URL,
    SUPPORTED_COUNTRY_ZIPS,
    DatasetPaths,
)


class HttpRangeFile(io.RawIOBase):
    """Seekable read-only file wrapper backed by HTTP Range requests."""

    def __init__(self, url: str, total_size: int, timeout: int = 60) -> None:
        self.url = url
        self.total_size = total_size
        self.timeout = timeout
        self._pos = 0

    def readable(self) -> bool:
        return True

    def seekable(self) -> bool:
        return True

    def seek(self, offset: int, whence: int = io.SEEK_SET) -> int:
        if whence == io.SEEK_SET:
            new_pos = offset
        elif whence == io.SEEK_CUR:
            new_pos = self._pos + offset
        elif whence == io.SEEK_END:
            new_pos = self.total_size + offset
        else:
            raise ValueError(f"Unsupported whence: {whence}")
        if new_pos < 0:
            raise ValueError("Cannot seek before start of stream")
        self._pos = new_pos
        return self._pos

    def tell(self) -> int:
        return self._pos

    def read(self, size: int = -1) -> bytes:
        if size == 0 or self._pos >= self.total_size:
            return b""
        end = (
            self.total_size - 1
            if size < 0
            else min(self.total_size - 1, self._pos + size - 1)
        )
        req = urllib.request.Request(
            self.url, headers={"Range": f"bytes={self._pos}-{end}"}
        )
        with urllib.request.urlopen(req, timeout=self.timeout) as resp:
            chunk = resp.read()
        self._pos += len(chunk)
        return chunk


def _fetch_bytes(url: str, start: int, end: int, retries: int = 4) -> bytes:
    """Fetch an inclusive byte range [start, end] with simple exponential backoff."""
    last_err: Exception | None = None
    for attempt in range(retries):
        try:
            req = urllib.request.Request(
                url, headers={"Range": f"bytes={start}-{end}"}
            )
            with urllib.request.urlopen(req, timeout=60) as resp:
                data = resp.read()
            expected = end - start + 1
            if len(data) != expected:
                raise IOError(
                    f"Short read for range {start}-{end}: got {len(data)} of {expected} bytes"
                )
            return data
        except (urllib.error.URLError, TimeoutError, IOError) as exc:
            last_err = exc
            if attempt < retries - 1:
                time.sleep(2 ** attempt)
    raise RuntimeError(f"Failed fetching bytes {start}-{end}: {last_err}")


def locate_nested_zip(country: str) -> tuple[int, int, int]:
    """Locate a stored country .zip inside the official Figshare archive.

    Returns (data_start_offset, byte_size, expected_crc32).
    """
    if country not in SUPPORTED_COUNTRY_ZIPS:
        raise ValueError(
            f"Unknown subset '{country}'. Choose from: {SUPPORTED_COUNTRY_ZIPS}"
        )
    target_member = f"RDD2022/{country}.zip"
    with zipfile.ZipFile(HttpRangeFile(FIGSHARE_ZIP_URL, FIGSHARE_ZIP_SIZE)) as outer:
        info = outer.getinfo(target_member)
        if info.compress_type != zipfile.ZIP_STORED:
            raise RuntimeError(
                f"Expected stored (uncompressed) nested zip, got method {info.compress_type}"
            )
        hdr = _fetch_bytes(
            FIGSHARE_ZIP_URL, info.header_offset, info.header_offset + 29
        )
        sig, _, _, _, _, _, _, _, _, name_len, extra_len = struct.unpack(
            "<IHHHHHIIIHH", hdr
        )
        if sig != 0x04034B50:
            raise RuntimeError(f"Invalid ZIP local header signature: {hex(sig)}")
        data_offset = info.header_offset + 30 + name_len + extra_len
        return data_offset, info.file_size, info.CRC


def compute_crc32(path: Path, chunk_size: int = 4 * 1024 * 1024) -> int:
    """Compute unsigned CRC-32 checksum of a local file incrementally."""
    crc = 0
    with path.open("rb") as f:
        while block := f.read(chunk_size):
            crc = zlib.crc32(block, crc)
    return crc & 0xFFFFFFFF


def download_country_subset(
    country: str,
    paths: DatasetPaths | None = None,
    chunk_bytes: int = 4 * 1024 * 1024,
    force: bool = False,
) -> Path:
    """Download and verify a single RDD2022 country zip, then extract it idempotently."""
    paths = paths or DatasetPaths()
    paths.raw_archives_dir.mkdir(parents=True, exist_ok=True)
    paths.raw_extracted_dir.mkdir(parents=True, exist_ok=True)

    archive_path = paths.raw_archives_dir / f"{country}.zip"
    part_path = paths.raw_archives_dir / f"{country}.zip.part"
    extract_marker = paths.raw_extracted_dir / country / "train"

    data_offset, total_bytes, expected_crc = locate_nested_zip(country)

    if archive_path.exists() and not force:
        if archive_path.stat().st_size == total_bytes and compute_crc32(archive_path) == expected_crc:
            print(f"[skip] Verified archive already present: {archive_path}")
        else:
            print(f"[warn] Existing archive {archive_path} failed CRC/size check; re-downloading.")
            archive_path.unlink()

    if not archive_path.exists():
        existing_bytes = part_path.stat().st_size if (part_path.exists() and not force) else 0
        if existing_bytes > total_bytes:
            existing_bytes = 0
        mode = "ab" if existing_bytes > 0 else "wb"
        with part_path.open(mode) as f, tqdm(
            total=total_bytes,
            initial=existing_bytes,
            unit="B",
            unit_scale=True,
            desc=f"Downloading {country}.zip",
        ) as pbar:
            cursor = existing_bytes
            while cursor < total_bytes:
                span = min(chunk_bytes, total_bytes - cursor)
                remote_start = data_offset + cursor
                remote_end = remote_start + span - 1
                block = _fetch_bytes(FIGSHARE_ZIP_URL, remote_start, remote_end)
                f.write(block)
                cursor += len(block)
                pbar.update(len(block))

        actual_crc = compute_crc32(part_path)
        if actual_crc != expected_crc:
            raise RuntimeError(
                f"CRC-32 mismatch for {part_path}: expected {expected_crc:#x}, got {actual_crc:#x}"
            )
        part_path.replace(archive_path)
        print(f"[ok] Verified CRC-32 {expected_crc:#x}: {archive_path}")

    if extract_marker.exists() and not force:
        print(f"[skip] Extracted dataset already present: {extract_marker.parent}")
    else:
        print(f"[extract] Extracting {archive_path} -> {paths.raw_extracted_dir}")
        with zipfile.ZipFile(archive_path, "r") as zf:
            zf.extractall(paths.raw_extracted_dir)

    _record_provenance(paths, country, archive_path, total_bytes, expected_crc)
    return paths.raw_extracted_dir / country


def _record_provenance(
    paths: DatasetPaths,
    country: str,
    archive_path: Path,
    total_bytes: int,
    crc32: int,
) -> None:
    """Save verified source metadata and license note alongside raw data."""
    payload: dict = {}
    if paths.provenance_file.exists():
        payload = json.loads(paths.provenance_file.read_text(encoding="utf-8"))
    subsets = payload.get("subsets", {})
    subsets[country] = {
        "archive_path": str(archive_path),
        "byte_size": total_bytes,
        "crc32": f"{crc32:#010x}",
        "downloaded_utc": datetime.now(timezone.utc).isoformat(),
    }
    payload.update(
        {
            "dataset": "RDD2022 (CRDDC'2022)",
            "figshare_article_id": FIGSHARE_ARTICLE_ID,
            "doi": FIGSHARE_DOI,
            "source_url": FIGSHARE_ZIP_URL,
            "license": DATASET_LICENSE,
            "citation": DATASET_CITATION,
            "subsets": subsets,
        }
    )
    paths.provenance_file.write_text(json.dumps(payload, indent=2), encoding="utf-8")


def main() -> None:
    parser = argparse.ArgumentParser(description="Download an official RDD2022 subset from Figshare.")
    parser.add_argument(
        "--country",
        default="India",
        choices=SUPPORTED_COUNTRY_ZIPS,
        help="Country subset inside RDD2022 (default: India)",
    )
    parser.add_argument("--force", action="store_true", help="Re-download and re-extract")
    args = parser.parse_args()
    out_dir = download_country_subset(args.country, force=args.force)
    print(f"Ready: {out_dir}")


if __name__ == "__main__":
    main()
