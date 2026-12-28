"""Pre-inference image and frame quality checks (blur, exposure, glare, resolution)."""

from __future__ import annotations

from dataclasses import asdict, dataclass
from pathlib import Path
from typing import Any

import cv2
import numpy as np
from PIL import ExifTags, Image, ImageOps

MAX_IMAGE_PIXELS_CAP: int = 40_000_000  # 40 MP decompression-bomb safety cap for 8GB RAM

BLUR_LAP_VAR_THRESHOLD: float = 60.0
UNDEREXPOSED_LUMA_THRESHOLD: float = 50.0
DARK_RATIO_THRESHOLD: float = 0.65
GLARE_RATIO_THRESHOLD: float = 0.22
OVEREXPOSED_LUMA_THRESHOLD: float = 215.0
LOW_RESOLUTION_MAX_DIM: int = 480


@dataclass(frozen=True)
class ImageQualityReport:
    """Measured visual quality telemetry for a road image or sampled video frame."""

    width: int
    height: int
    blur_laplacian_var: float
    mean_luma: float
    dark_pixel_ratio: float
    bright_glare_ratio: float
    is_blurry: bool
    is_underexposed: bool
    is_overexposed_glare: bool
    is_low_resolution: bool
    status: str  # "good" | "caution" | "poor"
    warnings: list[str]

    def to_dict(self) -> dict:
        return asdict(self)


def assess_image_quality(image_bgr: np.ndarray) -> ImageQualityReport:
    """Compute CPU-cheap road-region quality signals (<5 ms) before/with inference.

    Evaluates sharpness, underexposure, and sun glare primarily on the lower 60%
    road-band when height >= 50px so sky regions do not skew exposure or blur.
    """
    if image_bgr is None or image_bgr.size == 0 or image_bgr.ndim < 2:
        raise ValueError("Input image array is empty.")

    h, w = image_bgr.shape[:2]
    # Apply lower-60% road crop only on landscape/dashcam views so sky doesn't skew exposure/blur;
    # portrait or square close-up smartphone road shots keep the full surface.
    road_roi = image_bgr[int(h * 0.40) :, :] if (h >= 50 and w > h * 1.15) else image_bgr

    # Normalize ROI width to 640px so Laplacian variance is comparable across resolutions.
    rh, rw = road_roi.shape[:2]
    if rw > 0 and rw != 640:
        scaled_h = max(1, int(round(rh * (640.0 / rw))))
        roi_norm = cv2.resize(road_roi, (640, scaled_h), interpolation=cv2.INTER_AREA)
    else:
        roi_norm = road_roi

    if roi_norm.ndim == 3 and roi_norm.shape[2] >= 3:
        gray = cv2.cvtColor(roi_norm[:, :, :3], cv2.COLOR_BGR2GRAY)
    else:
        gray = roi_norm

    blur_var = float(cv2.Laplacian(gray, cv2.CV_64F).var())
    mean_luma = float(gray.mean())
    dark_ratio = float((gray < 35).mean())
    glare_ratio = float((gray > 240).mean())

    is_blurry = blur_var < BLUR_LAP_VAR_THRESHOLD
    is_underexposed = (mean_luma < UNDEREXPOSED_LUMA_THRESHOLD) or (
        dark_ratio > DARK_RATIO_THRESHOLD
    )
    is_overexposed_glare = (glare_ratio > GLARE_RATIO_THRESHOLD) or (
        mean_luma > OVEREXPOSED_LUMA_THRESHOLD
    )
    is_low_resolution = max(w, h) < LOW_RESOLUTION_MAX_DIM

    warnings: list[str] = []
    if is_blurry:
        warnings.append(
            f"Motion blur or defocus detected on road surface (Laplacian variance {blur_var:.1f} < {BLUR_LAP_VAR_THRESHOLD:.0f}); thin cracks may be missed."
        )
    if is_underexposed:
        warnings.append(
            f"Low-light / dark road frame (mean luminance {mean_luma:.1f}/255); visual contrast for crack boundaries may be degraded."
        )
    if is_overexposed_glare:
        warnings.append(
            f"Strong sun glare or washed highlights detected ({glare_ratio * 100:.1f}% saturated pixels); shadows/glare may cause false positives."
        )
    if is_low_resolution:
        warnings.append(
            f"Low resolution ({w}x{h}) below {LOW_RESOLUTION_MAX_DIM}px; hairline cracks may not survive downsampling."
        )

    flag_count = sum([is_blurry, is_underexposed, is_overexposed_glare, is_low_resolution])
    if flag_count == 0:
        status = "good"
    elif flag_count == 1 and blur_var >= 25.0 and mean_luma >= 30.0:
        status = "caution"
    else:
        status = "poor"

    return ImageQualityReport(
        width=w,
        height=h,
        blur_laplacian_var=round(blur_var, 2),
        mean_luma=round(mean_luma, 2),
        dark_pixel_ratio=round(dark_ratio, 4),
        bright_glare_ratio=round(glare_ratio, 4),
        is_blurry=is_blurry,
        is_underexposed=is_underexposed,
        is_overexposed_glare=is_overexposed_glare,
        is_low_resolution=is_low_resolution,
        status=status,
        warnings=warnings,
    )


def _dms_to_decimal(dms: Any, ref: str | None) -> float | None:
    try:
        vals = [float(x) for x in dms]
        if len(vals) != 3:
            return None
        dec = vals[0] + vals[1] / 60.0 + vals[2] / 3600.0
        if str(ref or "").upper() in ("S", "W"):
            dec = -dec
        return round(dec, 6)
    except (TypeError, ValueError, ZeroDivisionError):
        return None


def inspect_and_normalize_image(
    image_path: Path,
    strip_exif_in_place: bool = False,
    max_pixels: int = MAX_IMAGE_PIXELS_CAP,
) -> tuple[np.ndarray, dict[str, Any]]:
    """Verify pixel dimensions, extract optional camera EXIF summary, and return EXIF-transposed BGR array.

    Extracted GPS (if present) is strictly camera-device EXIF metadata, NOT certified defect coordinates.
    """
    exif_summary: dict[str, Any] = {"has_exif": False}
    prev_max = Image.MAX_IMAGE_PIXELS
    Image.MAX_IMAGE_PIXELS = max_pixels
    try:
        with Image.open(image_path) as im:
            w, h = im.size
            if w <= 0 or h <= 0 or (w * h) > max_pixels:
                raise ValueError(
                    f"Image pixel dimensions {w}x{h} ({w * h:,} px) exceed {max_pixels:,} px safety cap."
                )
            try:
                raw_exif = im.getexif()
            except Exception:
                raw_exif = None

            if raw_exif:
                tag_map = {ExifTags.TAGS.get(k, str(k)): v for k, v in raw_exif.items()}
                captured_at = tag_map.get("DateTimeOriginal") or tag_map.get("DateTime")
                make = tag_map.get("Make")
                model = tag_map.get("Model")
                orientation = tag_map.get("Orientation")
                gps_ifd = None
                try:
                    gps_ifd = raw_exif.get_ifd(0x8825)
                except Exception:
                    gps_ifd = None
                gps_lat = gps_lon = None
                if isinstance(gps_ifd, dict):
                    gps_tags = {ExifTags.GPSTAGS.get(k, str(k)): v for k, v in gps_ifd.items()}
                    gps_lat = _dms_to_decimal(gps_tags.get("GPSLatitude"), gps_tags.get("GPSLatitudeRef"))
                    gps_lon = _dms_to_decimal(gps_tags.get("GPSLongitude"), gps_tags.get("GPSLongitudeRef"))

                if any(v is not None for v in (captured_at, make, model, gps_lat, gps_lon, orientation)):
                    exif_summary = {
                        "has_exif": True,
                        "captured_at_exif": str(captured_at).strip() if captured_at else None,
                        "camera_make_model": " ".join(
                            str(p).strip() for p in (make, model) if p
                        ) or None,
                        "exif_orientation": int(orientation) if orientation is not None else 1,
                        "approx_camera_lat": gps_lat,
                        "approx_camera_lon": gps_lon,
                        "gps_scope_note": (
                            "Camera device EXIF location only — NOT certified pothole/defect survey coordinates."
                            if gps_lat is not None and gps_lon is not None
                            else None
                        ),
                    }

            normalized = ImageOps.exif_transpose(im).convert("RGB")
            rgb_arr = np.asarray(normalized)
            bgr_arr = cv2.cvtColor(rgb_arr, cv2.COLOR_RGB2BGR)

            if strip_exif_in_place:
                ext = image_path.suffix.lower()
                if ext in (".jpg", ".jpeg"):
                    normalized.save(image_path, format="JPEG", quality=92)
                elif ext == ".png":
                    normalized.save(image_path, format="PNG")
                elif ext == ".webp":
                    normalized.save(image_path, format="WEBP", quality=92)
                elif ext == ".bmp":
                    normalized.save(image_path, format="BMP")
            return bgr_arr, exif_summary
    except Image.DecompressionBombError as exc:
        raise ValueError(f"Image exceeds safe pixel decompression limit ({max_pixels:,} px).") from exc
    finally:
        Image.MAX_IMAGE_PIXELS = prev_max


def apply_horizon_privacy_blur(
    image_bgr: np.ndarray,
    top_fraction: float = 0.35,
) -> np.ndarray:
    """Apply deterministic Gaussian blur to upper background (horizon/sky/oncoming traffic) before persistence.

    Keeps lower pavement ROI sharp for road distress detection while obscuring upper-frame bystanders/vehicles.
    """
    if image_bgr is None or image_bgr.size == 0:
        return image_bgr
    frac = max(0.0, min(0.55, float(top_fraction)))
    h, w = image_bgr.shape[:2]
    cut_y = int(round(h * frac))
    if cut_y < 12 or w < 12:
        return image_bgr
    out = image_bgr.copy()
    k = max(21, int(min(h, w) * 0.08) | 1)
    if k % 2 == 0:
        k += 1
    out[:cut_y, :] = cv2.GaussianBlur(out[:cut_y, :], (k, k), 0)
    return out


def save_bgr_clean(image_bgr: np.ndarray, target_path: Path) -> None:
    """Persist EXIF-free RGB image cleanly after optional privacy masking."""
    rgb = cv2.cvtColor(image_bgr, cv2.COLOR_BGR2RGB)
    pil_im = Image.fromarray(rgb)
    ext = target_path.suffix.lower()
    if ext in (".jpg", ".jpeg"):
        pil_im.save(target_path, format="JPEG", quality=92)
    elif ext == ".png":
        pil_im.save(target_path, format="PNG")
    elif ext == ".webp":
        pil_im.save(target_path, format="WEBP", quality=92)
    else:
        pil_im.save(target_path, format="BMP")


def compute_scene_similarity(
    before_bgr: np.ndarray,
    after_bgr: np.ndarray,
    before_privacy_blurred: bool = False,
) -> dict:
    """Compare non-road peripheral context between Before & After photos.

    Designed for 8GB CPU-only anti-fraud verification (<30 ms): ignores the central/lower patched road area
    (which intentionally changes after repair). When `before_privacy_blurred` is True, excludes the blurred
    top 36% band from ORB/Sobel feature matching so privacy-shielded citizen uploads compare cleanly against
    sharp roadside curbs, poles, lane dividers, and margins in After-Repair photos.
    """
    if (
        before_bgr is None
        or after_bgr is None
        or before_bgr.size == 0
        or after_bgr.size == 0
    ):
        return {
            "scene_match_score": 0.0,
            "orb_good_matches": 0,
            "hist_correlation": 0.0,
            "grad_correlation": 0.0,
            "fraud_risk": "high",
            "note": "Empty image buffer.",
        }

    w, h = 480, 360
    b_rs = cv2.resize(before_bgr, (w, h), interpolation=cv2.INTER_AREA)
    a_rs = cv2.resize(after_bgr, (w, h), interpolation=cv2.INTER_AREA)

    # Mask keeps left/right roadside margins (plus top horizon only when not privacy-blurred)
    mask = np.zeros((h, w), dtype=np.uint8)
    y_top = int(h * 0.36) if before_privacy_blurred else 0
    if not before_privacy_blurred:
        mask[: int(h * 0.40), :] = 255
    mask[y_top:, : int(w * 0.22)] = 255
    mask[y_top:, int(w * 0.78) :] = 255

    b_gray = cv2.cvtColor(b_rs, cv2.COLOR_BGR2GRAY)
    a_gray = cv2.cvtColor(a_rs, cv2.COLOR_BGR2GRAY)

    # 1) ORB keypoints across unblurred peripheral context
    orb = cv2.ORB_create(nfeatures=500)
    kp1, des1 = orb.detectAndCompute(b_gray, mask)
    kp2, des2 = orb.detectAndCompute(a_gray, mask)
    good_matches = 0
    keypoint_score = 0.0
    if des1 is not None and des2 is not None and len(des1) >= 4 and len(des2) >= 4:
        matcher = cv2.BFMatcher(cv2.NORM_HAMMING, crossCheck=True)
        matches = matcher.match(des1, des2)
        good = [m for m in matches if m.distance <= 56]
        good_matches = len(good)
        denom = max(10, min(len(kp1), len(kp2)))
        keypoint_score = min(1.0, good_matches / float(denom))

    # 2) Masked HSV Hue/Saturation color distribution similarity
    b_hsv = cv2.cvtColor(b_rs, cv2.COLOR_BGR2HSV)
    a_hsv = cv2.cvtColor(a_rs, cv2.COLOR_BGR2HSV)
    h1 = cv2.calcHist([b_hsv], [0, 1], mask, [16, 16], [0, 180, 0, 256])
    h2 = cv2.calcHist([a_hsv], [0, 1], mask, [16, 16], [0, 180, 0, 256])
    cv2.normalize(h1, h1, alpha=0, beta=1, norm_type=cv2.NORM_MINMAX)
    cv2.normalize(h2, h2, alpha=0, beta=1, norm_type=cv2.NORM_MINMAX)
    hist_corr = float(cv2.compareHist(h1, h2, cv2.HISTCMP_CORREL))
    hist_score = max(0.0, min(1.0, (hist_corr + 1.0) / 2.0 if hist_corr < 0 else hist_corr))

    # 3) Coarse Sobel structural gradient correlation inside unblurred peripheral mask
    bg_x = cv2.Sobel(b_gray, cv2.CV_32F, 1, 0, ksize=3)
    bg_y = cv2.Sobel(b_gray, cv2.CV_32F, 0, 1, ksize=3)
    ag_x = cv2.Sobel(a_gray, cv2.CV_32F, 1, 0, ksize=3)
    ag_y = cv2.Sobel(a_gray, cv2.CV_32F, 0, 1, ksize=3)
    b_mag = np.sqrt(bg_x * bg_x + bg_y * bg_y)[mask > 0]
    a_mag = np.sqrt(ag_x * ag_x + ag_y * ag_y)[mask > 0]
    b_norm = float(np.linalg.norm(b_mag))
    a_norm = float(np.linalg.norm(a_mag))
    grad_score = (
        max(0.0, min(1.0, float(np.dot(b_mag, a_mag) / (b_norm * a_norm))))
        if (b_norm > 1e-6 and a_norm > 1e-6)
        else 0.0
    )

    combined = round(
        max(0.0, min(1.0, 0.50 * keypoint_score + 0.30 * hist_score + 0.20 * grad_score)),
        4,
    )
    if combined >= 0.45:
        risk = "low"
        note = "Background context matches original complaint scene."
    elif combined >= 0.25:
        risk = "review"
        note = "Moderate background shift (camera angle/lighting difference) — verify before closing."
    else:
        risk = "high"
        note = "Low peripheral background match — possible different road location. Inspect Before vs After carefully."

    return {
        "scene_match_score": combined,
        "orb_good_matches": int(good_matches),
        "hist_correlation": round(hist_score, 4),
        "grad_correlation": round(grad_score, 4),
        "fraud_risk": risk,
        "note": note,
    }
