"use client";

import { useEffect, useState, type RefObject } from "react";
import { AlertTriangle } from "lucide-react";
import {
  boxToRect,
  formatConfidencePercent,
  normalizeReviewStatus,
  REVIEW_STATUS_META,
} from "@/lib/vision-helpers";
import type { Prediction } from "@/types/api";

interface SyncedVideoPlayerProps {
  videoRef: RefObject<HTMLVideoElement | null>;
  src: string;
  predictions: Prediction[];
  selectedPredId: number | null;
  sampleIntervalSec?: number;
  videoError: string | null;
  onVideoError: (msg: string | null) => void;
}

export function SyncedVideoPlayer({
  videoRef,
  src,
  predictions,
  selectedPredId,
  sampleIntervalSec = 0.5,
  videoError,
  onVideoError,
}: SyncedVideoPlayerProps) {
  const [currentTime, setCurrentTime] = useState(0);
  const [videoDims, setVideoDims] = useState<{ w: number; h: number } | null>(null);

  useEffect(() => {
    setCurrentTime(0);
    setVideoDims(null);
  }, [src]);

  // Tighten frame-overlay window so rapid 0.25s clips don't stack 3 frames at once
  const windowSec = Math.min(0.75, Math.max(0.28, sampleIntervalSec * 0.48));
  const activePreds = predictions.filter(
    (p) =>
      p.timestamp_sec !== null &&
      p.timestamp_sec !== undefined &&
      Math.abs(p.timestamp_sec - currentTime) <= windowSec
  );

  return (
    <div className="space-y-2">
      <div className="relative overflow-hidden rounded-md border border-[var(--border-strong)] bg-black">
        <video
          ref={videoRef}
          controls
          preload="metadata"
          src={src}
          onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
          onSeeked={(e) => setCurrentTime(e.currentTarget.currentTime)}
          onLoadedMetadata={(e) => {
            const el = e.currentTarget;
            if (el.videoWidth > 0 && el.videoHeight > 0) {
              setVideoDims({ w: el.videoWidth, h: el.videoHeight });
            }
          }}
          onLoadedData={() => onVideoError(null)}
          onError={() =>
            onVideoError(
              "Inline browser playback is unavailable for this video codec (Chrome supports H.264 MP4 or WebM; OpenCV mp4v clips cannot decode inline). Annotated sampled frames below remain available."
            )
          }
          className="block max-h-[420px] w-full object-contain"
        />
        {videoDims && activePreds.length > 0 && !videoError && (
          <svg
            viewBox={`0 0 ${videoDims.w} ${videoDims.h}`}
            preserveAspectRatio="xMidYMid meet"
            className="pointer-events-none absolute inset-0 h-full w-full"
            aria-hidden="true"
          >
            {activePreds.map((pred) => {
              const rect = boxToRect(pred.bbox_xyxy);
              const meta = REVIEW_STATUS_META[normalizeReviewStatus(pred.review_status)];
              const isSel = pred.id === selectedPredId;
              const effCls = pred.corrected_class_name || pred.class_name;
              const labelY = rect.y > 20 ? rect.y - 6 : rect.y + 18;
              return (
                <g key={pred.id}>
                  <rect
                    x={rect.x}
                    y={rect.y}
                    width={rect.width}
                    height={rect.height}
                    fill={isSel ? "rgba(245, 158, 11, 0.14)" : "transparent"}
                    stroke={meta.stroke}
                    strokeWidth={isSel ? 3.5 : 2}
                  />
                  <text
                    x={rect.x + 2}
                    y={labelY}
                    fill={meta.stroke}
                    fontSize={Math.max(13, Math.round(videoDims.w * 0.022))}
                    fontWeight="600"
                    paintOrder="stroke"
                    stroke="#0c0d0f"
                    strokeWidth={3.5}
                  >
                    {pred.track_id ? `T#${pred.track_id} ` : ""}
                    {effCls} · {formatConfidencePercent(pred.confidence)}
                  </text>
                </g>
              );
            })}
          </svg>
        )}
      </div>
      {videoError && (
        <div
          role="status"
          className="flex items-start gap-2 rounded-md border border-[#f59e0b]/40 bg-[#f59e0b]/10 p-3 text-xs text-[var(--accent-text)]"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{videoError}</span>
        </div>
      )}
    </div>
  );
}
