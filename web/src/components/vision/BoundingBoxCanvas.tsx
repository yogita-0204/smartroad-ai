"use client";

import { useRef, useState } from "react";
import { Eye, Layers, SquarePen } from "lucide-react";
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
  const [naturalSize, setNaturalSize] = useState<{
    w: number;
    h: number;
  } | null>(null);
  const [imgError, setImgError] = useState(false);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [dragStart, setDragStart] = useState<{ x: number; y: number } | null>(null);
  const [dragCur, setDragCur] = useState<{ x: number; y: number } | null>(null);

  const activeSrc =
    viewMode === "annotated" && evidenceUrl ? evidenceUrl : sourceUrl;

  function clientToImageCoords(clientX: number, clientY: number): { x: number; y: number } | null {
    if (!svgRef.current || !naturalSize) return null;
    const rect = svgRef.current.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    // Account for preserveAspectRatio="xMidYMid meet" padding if any
    const scale = Math.min(rect.width / naturalSize.w, rect.height / naturalSize.h);
    const drawnW = naturalSize.w * scale;
    const drawnH = naturalSize.h * scale;
    const offX = (rect.width - drawnW) * 0.5;
    const offY = (rect.height - drawnH) * 0.5;
    const x = Math.max(0, Math.min(naturalSize.w, (clientX - rect.left - offX) / scale));
    const y = Math.max(0, Math.min(naturalSize.h, (clientY - rect.top - offY) / scale));
    return { x: Math.round(x), y: Math.round(y) };
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs font-medium text-[#94a3b8]">
          {viewMode === "draw"
            ? "Drag on the road image to mark a missed defect box"
            : viewMode === "interactive"
              ? "Interactive SVG overlay on original image (click a box to inspect)"
              : "Server-rendered annotated evidence JPEG"}
        </span>
        <div className="flex flex-wrap items-center gap-1.5">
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

      <div className="relative overflow-hidden rounded-lg border border-[#22324a] bg-[#0b111b]">
        {imgError ? (
          <div className="flex h-80 items-center justify-center p-6 text-center text-xs text-[#94a3b8]">
            Unable to load inspection image from backend media route.
          </div>
        ) : (
          <div className="relative mx-auto w-full select-none">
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
            />
            {viewMode !== "annotated" && naturalSize && (
              <svg
                ref={svgRef}
                viewBox={`0 0 ${naturalSize.w} ${naturalSize.h}`}
                preserveAspectRatio="xMidYMid meet"
                className={`${
                  viewMode === "draw" ? "pointer-events-auto cursor-crosshair" : "pointer-events-none"
                } absolute inset-0 h-full w-full`}
                aria-label="Detected and manual road damage bounding boxes"
                onMouseDown={(e) => {
                  if (viewMode !== "draw") return;
                  const pt = clientToImageCoords(e.clientX, e.clientY);
                  if (pt) {
                    setDragStart(pt);
                    setDragCur(pt);
                  }
                }}
                onMouseMove={(e) => {
                  if (viewMode !== "draw" || !dragStart) return;
                  const pt = clientToImageCoords(e.clientX, e.clientY);
                  if (pt) setDragCur(pt);
                }}
                onMouseUp={() => {
                  if (viewMode !== "draw" || !dragStart || !dragCur || !onAddManualBox) {
                    setDragStart(null);
                    setDragCur(null);
                    return;
                  }
                  const x1 = Math.min(dragStart.x, dragCur.x);
                  const y1 = Math.min(dragStart.y, dragCur.y);
                  const x2 = Math.max(dragStart.x, dragCur.x);
                  const y2 = Math.max(dragStart.y, dragCur.y);
                  setDragStart(null);
                  setDragCur(null);
                  if (x2 - x1 >= 8 && y2 - y1 >= 8) {
                    onAddManualBox([x1, y1, x2, y2]);
                    setViewMode("interactive");
                  }
                }}
              >
                {predictions.map((pred) => {
                  const rect = boxToRect(pred.bbox_xyxy);
                  const status = normalizeReviewStatus(pred.review_status);
                  const meta = REVIEW_STATUS_META[status];
                  const isSelected = pred.id === selectedId;
                  const labelY = rect.y > 22 ? rect.y - 6 : rect.y + 18;
                  const effCls = pred.corrected_class_name || pred.class_name;

                  return (
                    <g
                      key={`pred-${pred.id}`}
                      role="button"
                      tabIndex={0}
                      aria-label={`${effCls} prediction #${pred.id}, confidence ${formatConfidencePercent(pred.confidence)}, status ${meta.label}`}
                      className={`${viewMode === "draw" ? "pointer-events-none" : "pointer-events-auto cursor-pointer"} focus:outline-none`}
                      onClick={() => onSelectPrediction(pred.id)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          onSelectPrediction(pred.id);
                        }
                      }}
                    >
                      <rect
                        x={rect.x}
                        y={rect.y}
                        width={rect.width}
                        height={rect.height}
                        fill={
                          isSelected
                            ? "rgba(56, 189, 248, 0.16)"
                            : "transparent"
                        }
                        stroke={meta.stroke}
                        strokeWidth={isSelected ? 4 : 2.5}
                      />
                      <text
                        x={rect.x + 2}
                        y={labelY}
                        fill={meta.stroke}
                        fontSize={Math.max(14, Math.round(naturalSize.w * 0.021))}
                        fontWeight="600"
                        paintOrder="stroke"
                        stroke="#0b111b"
                        strokeWidth={4}
                      >
                        #{pred.id} {effCls} · {formatConfidencePercent(pred.confidence)}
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
                        fill="rgba(52, 211, 153, 0.12)"
                        stroke="#34d399"
                        strokeDasharray="6 4"
                        strokeWidth={2.5}
                      />
                      <text
                        x={rect.x + 2}
                        y={labelY}
                        fill="#34d399"
                        fontSize={Math.max(14, Math.round(naturalSize.w * 0.02))}
                        fontWeight="600"
                        paintOrder="stroke"
                        stroke="#0b111b"
                        strokeWidth={4}
                      >
                        Human M{m.id} {m.class_name}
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
                    fill="rgba(56, 189, 248, 0.18)"
                    stroke="#38bdf8"
                    strokeDasharray="4 4"
                    strokeWidth={2.5}
                  />
                )}
              </svg>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
