"""Pre-inference image and frame quality checks (blur, exposure, glare, resolution)."""

from __future__ import annotations

from dataclasses import asdict, dataclass

import cv2
import numpy as np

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
    road_roi = image_bgr[int(h * 0.40) :, :] if h >= 50 else image_bgr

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
        width=int(w),
        height=int(h),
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
