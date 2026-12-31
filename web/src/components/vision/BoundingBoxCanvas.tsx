"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, Pointer } from "lucide-react";
import { Check, HelpCircle, Layers, RotateCcw, Eye, SquarePen, X, ZoomIn, ZoomOut } from "lucide-react";
import {
  boxToRect,
  formatConfidencePercent,
  normalizeReviewStatus,
  REVIEW_STATUS_META,
} from "@/lib/vision-helpers";
import type { ManualObservation, Prediction } from "@/types/api";
import { Button } from "@/components/ui/button";

interface BoundingBoxCanvasProps {
  sourceUrl: string;
  evidenceUrl: string | null;
  predictions: Prediction[];
  manualObservations?: ManualObservation[];
  selectedId: number | null;
  onSelectPrediction: (id: number) => void;
  onAddManualBox?: (bbox: [number, number, number, number]) => void;
  altText: string;
}

export function BoundingBoxCanvas({
  sourceUrl,
  evidenceUrl,
  predictions,
  manualObservations = [],
  selectedId,
  onSelectPrediction,
  onAddManualBox,
  altText,
}: BoundingBoxCanvasProps) {
  const [viewMode, setViewMode] = useState<"interactive" | "annotated" | "draw">(
    "interactive"
  );
  const [labelMode, setLabelMode] = useState<"auto" | "all">("auto");
  const [hoveredId, setHoveredId] = useState<number | null>(null);
  const [overlapHint, setOverlapHint] = useState<{ count: number; idx: number } | null>(null);
  const [zoom, setZoom] = useState<number>(1);
  const [naturalSize, setNaturalSize] = useState<{
    w: number;
    h: number;
  } | null>(null);
  const [imgError, setImgError] = useState(false);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [dragStart, setDragStart] = useState<{ x: number; y: number } | null>(null);
  const [dragCur, setDragCur] = useState<{ x: number; y: number } | null>(null);

  // Reset sticky image error & stale natural dimensions whenever inspection image URL changes
  useEffect(() => {
    setImgError(false);
    setNaturalSize(null);
    setDragStart(null);
    setDragCur(null);
    setOverlapHint(null);
    setZoom(1);
  }, [sourceUrl]);

  // Render largest boxes underneath smaller boxes, and always keep hovered/selected on top
  // so small/behind detections inside crowded regions are never blocked from clicks.
  const orderedPredictions = useMemo(() => {
    const areaOf = (p: Prediction) => {
      const r = boxToRect(p.bbox_xyxy);
      return r.width * r.height;
    };
    return [...predictions].sort((a, b) => {
      const aTop = a.id === selectedId ? 2 : a.id === hoveredId ? 1 : 0;
      const bTop = b.id === selectedId ? 2 : b.id === hoveredId ? 1 : 0;
      if (aTop !== bTop) return aTop - bTop;
      return areaOf(b) - areaOf(a);
    });
  }, [predictions, selectedId, hoveredId]);

  const activeSrc =
    viewMode === "annotated" && evidenceUrl ? evidenceUrl : sourceUrl;

  const clientToImageCoords = useCallback(
    (clientX: number, clientY: number): { x: number; y: number } | null => {
      if (!svgRef.current || !naturalSize) return null;
      const rect = svgRef.current.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return null;
      const scale = Math.min(rect.width / naturalSize.w, rect.height / naturalSize.h);
      const drawnW = naturalSize.w * scale;
      const drawnH = naturalSize.h * scale;
      const offX = (rect.width - drawnW) * 0.5;
      const offY = (rect.height - drawnH) * 0.5;
      const x = Math.max(0, Math.min(naturalSize.w, (clientX - rect.left - offX) / scale));
      const y = Math.max(0, Math.min(naturalSize.h, (clientY - rect.top - offY) / scale));
      return { x: Math.round(x), y: Math.round(y) };
    },
    [naturalSize]
  );

  const handleCycleSelection = useCallback(
    (delta: number) => {
      if (predictions.length === 0) return;
      const curIdx = predictions.findIndex((p) => p.id === selectedId);
      const baseIdx = curIdx >= 0 ? curIdx : 0;
      const nextIdx = (baseIdx + delta + predictions.length) % predictions.length;
      setOverlapHint(null);
      onSelectPrediction(predictions[nextIdx].id);
    },
    [predictions, selectedId, onSelectPrediction]
  );

  const handleOverlappingHitClick = useCallback(
    (clientX: number, clientY: number, fallbackId: number) => {
      const pt = clientToImageCoords(clientX, clientY);
      if (!pt) {
        setOverlapHint(null);
        onSelectPrediction(fallbackId);
        return;
      }
      const hits = predictions
        .filter((p) => {
          const [x1, y1, x2, y2] = p.bbox_xyxy;
          const minX = Math.min(x1, x2);
          const maxX = Math.max(x1, x2);
          const minY = Math.min(y1, y2);
          const maxY = Math.max(y1, y2);
          return pt.x >= minX && pt.x <= maxX && pt.y >= minY && pt.y <= maxY;
        })
        .sort((a, b) => {
          const ra = boxToRect(a.bbox_xyxy);
          const rb = boxToRect(b.bbox_xyxy);
          return ra.width * ra.height - rb.width * rb.height;
        });

      if (hits.length <= 1) {
        setOverlapHint(null);
        onSelectPrediction(hits[0]?.id ?? fallbackId);
        return;
      }

      const curPos = hits.findIndex((p) => p.id === selectedId);
      const nextPos = curPos >= 0 ? (curPos + 1) % hits.length : 0;
      setOverlapHint({ count: hits.length, idx: nextPos + 1 });
      onSelectPrediction(hits[nextPos].id);
    },
    [clientToImageCoords, predictions, selectedId, onSelectPrediction]
  );

  function finishDrag() {
    if (viewMode === "draw" && dragStart && dragCur && onAddManualBox) {
      const x1 = Math.min(dragStart.x, dragCur.x);
      const y1 = Math.min(dragStart.y, dragCur.y);
      const x2 = Math.max(dragStart.x, dragCur.x);
      const y2 = Math.max(dragStart.y, dragCur.y);
      if (x2 - x1 >= 8 && y2 - y1 >= 8) {
        onAddManualBox([x1, y1, x2, y2]);
        setViewMode("interactive");
      }
    }
    setDragStart(null);
    setDragCur(null);
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs font-medium text-[var(--text-secondary)]">
          {viewMode === "draw"
            ? "Drag or touch-drag on road surface to mark a missed defect"
            : viewMode === "interactive"
              ? "Interactive SVG overlay on original image (click a box to inspect)"
              : "Server-rendered annotated evidence JPEG"}
        </span>
        <div className="flex flex-wrap items-center gap-1.5">
          <Button
            type="button"
            size="sm"
            variant="secondary"
            disabled={zoom <= 1}
            aria-label="Zoom out"
            onClick={() => setZoom((z) => Math.max(1, Number((z - 0.5).toFixed(1))))}
          >
            <ZoomOut className="h-3.5 w-3.5" aria-hidden="true" />
          </Button>
          <span className="px-1 font-mono text-[11px] text-[var(--text-primary)] tabular-nums">
            {zoom.toFixed(1)}x
          </span>
          <Button
            type="button"
            size="sm"
            variant="secondary"
            disabled={zoom >= 3}
            aria-label="Zoom in"
            onClick={() => setZoom((z) => Math.min(3, Number((z + 0.5).toFixed(1))))}
          >
            <ZoomIn className="h-3.5 w-3.5" aria-hidden="true" />
          </Button>
          {zoom > 1 && (
            <Button
              type="button"
              size="sm"
              variant="secondary"
              onClick={() => setZoom(1)}
              aria-label="Reset zoom"
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
            </Button>
          )}
          {viewMode === "interactive" && predictions.length > 1 && (
            <div className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-1 py-0.5">
              <Button
                type="button"
                size="sm"
                variant="secondary"
                aria-label="Previous box"
                onClick={() => handleCycleSelection(-1)}
                className="h-6 px-1.5"
              >
                <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
              </Button>
              <span className="px-1 font-mono text-[10px] text-[var(--text-secondary)]">
                Box {Math.max(1, predictions.findIndex((p) => p.id === selectedId) + 1)}/{predictions.length}
              </span>
              <Button
                type="button"
                size="sm"
                variant="secondary"
                aria-label="Next box"
                onClick={() => handleCycleSelection(1)}
                className="h-6 px-1.5"
              >
                <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
              </Button>
            </div>
          )}
          {viewMode === "interactive" && predictions.length > 5 && (
            <Button
              type="button"
              size="sm"
              variant="secondary"
              onClick={() => setLabelMode((m) => (m === "auto" ? "all" : "auto"))}
            >
              {labelMode === "auto" ? "Labels: Compact" : "Labels: Full"}
            </Button>
          )}
          <Button
            type="button"
            size="sm"
            variant={viewMode === "interactive" ? "default" : "secondary"}
            onClick={() => setViewMode("interactive")}
          >
            <Layers className="h-3.5 w-3.5" aria-hidden="true" />
            Interactive Boxes
          </Button>
          {onAddManualBox && (
            <Button
              type="button"
              size="sm"
              variant={viewMode === "draw" ? "default" : "secondary"}
              onClick={() => setViewMode("draw")}
            >
              <SquarePen className="h-3.5 w-3.5" aria-hidden="true" />
              Mark Missed Defect
            </Button>
          )}
          {evidenceUrl && (
            <Button
              type="button"
              size="sm"
              variant={viewMode === "annotated" ? "default" : "secondary"}
              onClick={() => setViewMode("annotated")}
            >
              <Eye className="h-3.5 w-3.5" aria-hidden="true" />
              Annotated Evidence
            </Button>
          )}
        </div>
      </div>

      <div className="relative overflow-auto rounded-lg border border-[var(--border-strong)] bg-[var(--bg-elevated)]">
        {imgError ? (
          <div className="flex h-80 flex-col items-center justify-center gap-2 p-6 text-center text-xs text-[var(--text-secondary)]">
            <span>Unable to load inspection image from backend media route.</span>
            <Button type="button" size="sm" variant="secondary" onClick={() => setImgError(false)}>
              Retry load
            </Button>
          </div>
        ) : (
          <div
            className="relative mx-auto select-none"
            style={{ width: `${zoom * 100}%`, minWidth: "100%" }}
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={activeSrc}
              alt={altText}
              draggable={false}
              onLoad={(e) => {
                setImgError(false);
                const el = e.currentTarget;
                if (el.naturalWidth > 0 && el.naturalHeight > 0) {
                  setNaturalSize({ w: el.naturalWidth, h: el.naturalHeight });
                }
              }}
              onError={() => setImgError(true)}
              className="block max-h-[560px] w-full object-contain"
              style={zoom > 1 ? { maxHeight: `${560 * zoom}px` } : undefined}
            />
            {viewMode !== "annotated" && naturalSize && (
              <svg
                ref={svgRef}
                viewBox={`0 0 ${naturalSize.w} ${naturalSize.h}`}
                preserveAspectRatio="xMidYMid meet"
                className={`${
                  viewMode === "draw"
                    ? "pointer-events-auto touch-none cursor-crosshair"
                    : "pointer-events-none"
                } absolute inset-0 h-full w-full`}
                aria-label="Detected and manual road damage bounding boxes"
                onPointerDown={(e) => {
                  if (viewMode !== "draw") return;
                  e.preventDefault();
                  try {
                    e.currentTarget.setPointerCapture(e.pointerId);
                  } catch {
                    // ignore synthetic event capture failures
                  }
                  const pt = clientToImageCoords(e.clientX, e.clientY);
                  if (pt) {
                    setDragStart(pt);
                    setDragCur(pt);
                  }
                }}
                onPointerMove={(e) => {
                  if (viewMode !== "draw" || !dragStart) return;
                  const pt = clientToImageCoords(e.clientX, e.clientY);
                  if (pt) setDragCur(pt);
                }}
                onPointerUp={() => finishDrag()}
                onPointerCancel={() => {
                  setDragStart(null);
                  setDragCur(null);
                }}
              >
                {orderedPredictions.map((pred) => {
                  const rect = boxToRect(pred.bbox_xyxy);
                  const status = normalizeReviewStatus(pred.review_status);
                  const meta = REVIEW_STATUS_META[status];
                  const isSelected = pred.id === selectedId;
                  const isHovered = pred.id === hoveredId;
                  const compactLabels =
                    labelMode === "auto" && predictions.length > 5 && !isSelected && !isHovered;
                  const labelY = rect.y > 22 ? rect.y - 6 : rect.y + 18;
                  const effCls = pred.corrected_class_name || pred.class_name;
                  const fontSizePx = Math.max(
                    12,
                    Math.round(naturalSize.w * (compactLabels ? 0.017 : 0.022))
                  );

                  return (
                    <g
                      key={`pred-${pred.id}`}
                      role="button"
                      tabIndex={0}
                      aria-label={`${effCls} prediction #${pred.id}, confidence ${formatConfidencePercent(pred.confidence)}, status ${meta.label}`}
                      onMouseEnter={() => setHoveredId(pred.id)}
                      onMouseLeave={() => setHoveredId((prev) => (prev === pred.id ? null : prev))}
                      onClick={(e) => {
                        if (viewMode === "interactive") {
                          e.stopPropagation();
                          handleOverlappingHitClick(e.clientX, e.clientY, pred.id);
                        }
                      }}
                      onKeyDown={(e) => {
                        if (viewMode === "interactive" && (e.key === "Enter" || e.key === " ")) {
                          e.preventDefault();
                          onSelectPrediction(pred.id);
                        }
                      }}
                      className={viewMode === "interactive" ? "pointer-events-auto cursor-pointer" : "pointer-events-none"}
                    >
                      <title>
                        {`#${pred.id} ${effCls} · ${formatConfidencePercent(pred.confidence)} (${meta.label})`}
                      </title>
                      <rect
                        x={rect.x}
                        y={rect.y}
                        width={rect.width}
                        height={rect.height}
                        fill={isSelected ? "rgba(245, 158, 11, 0.16)" : "transparent"}
                        stroke={meta.stroke}
                        strokeOpacity={selectedId !== null && !isSelected && !isHovered ? 0.72 : 1}
                        strokeWidth={isSelected ? 4 : 2.5}
                      />
                      <text
                        x={rect.x + 2}
                        y={labelY}
                        fill={meta.stroke}
                        fontSize={fontSizePx}
                        fontWeight="600"
                        paintOrder="stroke"
                        stroke="#0c0d0f"
                        strokeWidth={4}
                      >
                        {compactLabels
                          ? `#${pred.id}`
                          : `#${pred.id} ${effCls} · ${formatConfidencePercent(pred.confidence)}`}
                      </text>
                    </g>
                  );
                })}
                {manualObservations.map((m) => {
                  const rect = boxToRect(m.bbox_xyxy);
                  const labelY = rect.y > 22 ? rect.y - 6 : rect.y + 18;
                  return (
                    <g key={`manual-${m.id}`} className="pointer-events-none">
                      <rect
                        x={rect.x}
                        y={rect.y}
                        width={rect.width}
                        height={rect.height}
                        fill="rgba(217, 70, 239, 0.10)"
                        stroke="#e879f9"
                        strokeDasharray="6 4"
                        strokeWidth={2.5}
                      />
                      <text
                        x={rect.x + 2}
                        y={labelY}
                        fill="#e879f9"
                        fontSize={Math.max(13, Math.round(naturalSize.w * 0.022))}
                        fontWeight="600"
                        paintOrder="stroke"
                        stroke="#0c0d0f"
                        strokeWidth={4}
                      >
                        Manual {m.class_name}
                      </text>
                    </g>
                  );
                })}
                {dragStart && dragCur && (
                  <rect
                    x={Math.min(dragStart.x, dragCur.x)}
                    y={Math.min(dragStart.y, dragCur.y)}
                    width={Math.abs(dragCur.x - dragStart.x)}
                    height={Math.abs(dragCur.y - dragStart.y)}
                    fill="rgba(245, 158, 11, 0.18)"
                    stroke="#fbbf24"
                    strokeDasharray="5 3"
                    strokeWidth={2.5}
                  />
                )}
              </svg>
            )}
          </div>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-3 text-[11px] text-[var(--text-secondary)]">
        <span className="inline-flex items-center gap-1.5">
          <Pointer className="h-3 w-3 text-[var(--accent-text)]" aria-hidden="true" />
          {overlapHint
            ? `Overlapping boxes at cursor (${overlapHint.idx}/${overlapHint.count}) — click same spot again or use Next to cycle behind boxes`
            : "Click overlapping spots again to cycle through behind boxes, or use Box Prev/Next"}
        </span>
        {(["confirmed", "pending", "uncertain", "rejected"] as const).map((k) => {
          const meta = REVIEW_STATUS_META[k];
          return (
            <span key={k} className="inline-flex items-center gap-1.5">
              <span
                className="inline-block h-2.5 w-2.5 rounded-sm"
                style={{ backgroundColor: meta.stroke }}
              />
              {meta.label}
            </span>
          );
        })}
        <span className="inline-flex items-center gap-1.5">
          <span
            className="inline-block h-2.5 w-2.5 rounded-sm border border-dashed border-[#e879f9]"
            style={{ backgroundColor: "rgba(232,121,249,0.2)" }}
          />
          Inspector Missed Defect
        </span>
        <span className="hidden" aria-hidden="true">
          <Check /><X /><HelpCircle />
        </span>
      </div>
    </div>
  );
}
