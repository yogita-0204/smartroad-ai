"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Check, HelpCircle, Save, Trash2, X } from "lucide-react";
import {
  DAMAGE_CLASS_DESCRIPTIONS,
  formatConfidencePercent,
  formatTimestampSec,
  normalizeReviewStatus,
  RELIABILITY_TIER_META,
  REVIEW_STATUS_META,
} from "@/lib/vision-helpers";
import type { Prediction, ReviewStatus, VlmVerification } from "@/types/api";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

interface DetectionReviewPanelProps {
  predictions: Prediction[];
  selectedId: number | null;
  vlm?: VlmVerification | null;
  onSelectPrediction: (id: number) => void;
  onSaveReview: (
    predictionId: number,
    status: ReviewStatus,
    note: string,
    correctedClassName?: string | null
  ) => Promise<void>;
  onDeletePrediction?: (predictionId: number) => Promise<void>;
  onBulkReview?: (
    status: ReviewStatus,
    opts?: { minConfidence?: number; maxConfidence?: number; predictionIds?: number[] }
  ) => Promise<void>;
}

const REVIEW_SORT_ORDER: Record<ReviewStatus, number> = {
  pending: 0,
  uncertain: 1,
  confirmed: 2,
  rejected: 3,
};

const GROUP_HEADINGS: Record<ReviewStatus, string> = {
  pending: "Pending Review",
  uncertain: "Marked Uncertain",
  confirmed: "Confirmed (Moved Below)",
  rejected: "Rejected",
};

export function DetectionReviewPanel({
  predictions,
  selectedId,
  vlm,
  onSelectPrediction,
  onSaveReview,
  onDeletePrediction,
  onBulkReview,
}: DetectionReviewPanelProps) {
  const sortedPredictions = useMemo(() => {
    return [...predictions].sort((a, b) => {
      const sa = REVIEW_SORT_ORDER[normalizeReviewStatus(a.review_status)] ?? 0;
      const sb = REVIEW_SORT_ORDER[normalizeReviewStatus(b.review_status)] ?? 0;
      if (sa !== sb) return sa - sb;
      if (b.confidence !== a.confidence) return b.confidence - a.confidence;
      return a.id - b.id;
    });
  }, [predictions]);

  const selected =
    predictions.find((p) => p.id === selectedId) ?? sortedPredictions[0] ?? null;

  const [draftStatus, setDraftStatus] = useState<ReviewStatus>("pending");
  const [draftNote, setDraftNote] = useState("");
  const [draftCorrectedClass, setDraftCorrectedClass] = useState<string>("");
  const [checkedIds, setCheckedIds] = useState<Record<number, boolean>>({});
  const [saving, setSaving] = useState(false);
  const [deletingId, setDeletingId] = useState<number | null>(null);
  const [bulkSaving, setBulkSaving] = useState(false);
  const [saveMessage, setSaveMessage] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const prevSelectedIdRef = useRef<number | null>(null);
  const itemRefs = useRef<Record<number, HTMLButtonElement | null>>({});

  useEffect(() => {
    if (!selected) return;
    setDraftStatus(normalizeReviewStatus(selected.review_status));
    setDraftNote(selected.reviewer_note ?? "");
    setDraftCorrectedClass(selected.corrected_class_name ?? "");
    // Only scroll & reset feedback when the user actually switches to a different box
    if (prevSelectedIdRef.current !== selected.id) {
      setSaveMessage(null);
      setSaveError(null);
      prevSelectedIdRef.current = selected.id;
      const el = itemRefs.current[selected.id];
      if (el && typeof el.scrollIntoView === "function") {
        el.scrollIntoView({ block: "nearest", behavior: "smooth" });
      }
    }
  }, [selected]);

  const handleDelete = useCallback(
    async (predictionId: number) => {
      if (!onDeletePrediction) return;
      setDeletingId(predictionId);
      setSaveMessage(null);
      setSaveError(null);
      try {
        await onDeletePrediction(predictionId);
      } catch (err) {
        setSaveError(
          err instanceof Error ? err.message : "Failed to delete detection."
        );
      } finally {
        setDeletingId(null);
      }
    },
    [onDeletePrediction]
  );

  // Pre-select clear high-confidence (>=55%) pending detections for optional 1-click batch approval
  useEffect(() => {
    const init: Record<number, boolean> = {};
    for (const p of predictions) {
      if (normalizeReviewStatus(p.review_status) === "pending" && p.confidence >= 0.55) {
        init[p.id] = true;
      }
    }
    setCheckedIds(init);
  }, [predictions]);

  const handleSave = useCallback(
    async (nextStatus: ReviewStatus) => {
      if (!selected) return;
      setSaving(true);
      setSaveMessage(null);
      setSaveError(null);
      const classOverride =
        draftCorrectedClass && draftCorrectedClass !== selected.class_name
          ? draftCorrectedClass
          : null;
      try {
        await onSaveReview(selected.id, nextStatus, draftNote, classOverride);
        setDraftStatus(nextStatus);
        setSaveMessage(
          `Saved #${selected.id} as ${REVIEW_STATUS_META[nextStatus].label}${
            classOverride ? ` (${classOverride})` : ""
          }.`
        );
      } catch (err) {
        setSaveError(
          err instanceof Error ? err.message : "Failed to save review."
        );
      } finally {
        setSaving(false);
      }
    },
    [selected, draftCorrectedClass, draftNote, onSaveReview]
  );

  const [bulkMessage, setBulkMessage] = useState<string | null>(null);

  // Scoped safe keyboard review shortcuts (only C/R/U; never hijack Arrow scroll!)
  useEffect(() => {
    if (!selected || saving) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || tag === "BUTTON" || tag === "A") return;
      const k = e.key.toLowerCase();
      if (k === "c") {
        e.preventDefault();
        void handleSave("confirmed");
      } else if (k === "r") {
        e.preventDefault();
        void handleSave("rejected");
      } else if (k === "u") {
        e.preventDefault();
        void handleSave("uncertain");
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [selected, saving, handleSave]);

  if (predictions.length === 0) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>AI Predictions & Verification</CardTitle>
        </CardHeader>
        <CardContent>
          <p className="text-xs text-[var(--text-secondary)]">
            No AI predictions exceeded the confidence threshold for this media.
            You can mark any missed defects manually on the image canvas.
          </p>
        </CardContent>
      </Card>
    );
  }

  const vlmById = new Map(
    (vlm?.per_prediction_reviews ?? []).map((n) => [n.prediction_id, n])
  );
  const selectedVlmNote = selected ? vlmById.get(selected.id) : undefined;
  const selectedTier =
    selected?.reliability_tier && RELIABILITY_TIER_META[selected.reliability_tier];

  const pendingList = predictions.filter(
    (p) => normalizeReviewStatus(p.review_status) === "pending"
  );
  const pendingCount = pendingList.length;
  const selectedBatchIds = pendingList
    .filter((p) => checkedIds[p.id])
    .map((p) => p.id);

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <CardTitle>AI Predictions ({predictions.length})</CardTitle>
            {onBulkReview && pendingCount > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                {selectedBatchIds.length > 0 && (
                  <Button
                    type="button"
                    size="sm"
                    disabled={bulkSaving}
                    onClick={async () => {
                      setBulkSaving(true);
                      setBulkMessage(null);
                      try {
                        await onBulkReview("confirmed", {
                          predictionIds: selectedBatchIds,
                        });
                        setBulkMessage(`Confirmed ${selectedBatchIds.length} detection(s).`);
                      } finally {
                        setBulkSaving(false);
                      }
                    }}
                  >
                    Approve Selected ({selectedBatchIds.length})
                  </Button>
                )}
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  disabled={bulkSaving}
                  onClick={async () => {
                    setBulkSaving(true);
                    setBulkMessage(null);
                    try {
                      await onBulkReview("rejected", { maxConfidence: 0.25 });
                      setBulkMessage("Rejected low-confidence detections (<= 25%).");
                    } finally {
                      setBulkSaving(false);
                    }
                  }}
                >
                  Reject &lt;=25%
                </Button>
              </div>
            )}
          </div>
          {bulkMessage && (
            <div className="text-xs font-medium text-emerald-700 dark:text-[#34d399]" role="status">
              {bulkMessage}
            </div>
          )}
          <p className="text-[11px] text-[var(--text-secondary)]">
            Clear detections are pre-selected — uncheck any uncertain area or click Approve Selected.
          </p>
        </CardHeader>
        <CardContent className="max-h-72 space-y-2 overflow-y-auto">
          {sortedPredictions.map((pred, idx) => {
            const st = normalizeReviewStatus(pred.review_status);
            const prevSt =
              idx > 0
                ? normalizeReviewStatus(sortedPredictions[idx - 1].review_status)
                : null;
            const showGroupHeader = prevSt !== st;
            const groupCount = sortedPredictions.filter(
              (p) => normalizeReviewStatus(p.review_status) === st
            ).length;
            const meta = REVIEW_STATUS_META[st];
            const isActive = selected?.id === pred.id;
            const vlmNote = vlmById.get(pred.id);
            const isPending = st === "pending";
            return (
              <div key={pred.id} className="space-y-1.5">
                {showGroupHeader && (
                  <div className="flex items-center justify-between px-0.5 pt-1 text-[10px] font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                    <span>{GROUP_HEADINGS[st]}</span>
                    <span className="font-mono">{groupCount}</span>
                  </div>
                )}
                <div
                  className={`flex items-center gap-2 rounded-md border px-2.5 py-2 transition-colors ${
                    isActive
                      ? "border-[#fbbf24] bg-[var(--bg-elevated)]"
                      : st === "confirmed"
                        ? "border-[#10b981]/30 bg-[var(--bg-elevated)]/65 opacity-85 hover:opacity-100"
                        : "border-[var(--border-strong)] bg-[var(--bg-elevated)] hover:bg-[var(--bg-elevated)]/50"
                  }`}
                >
                  {onBulkReview && isPending && (
                    <input
                      type="checkbox"
                      aria-label={`Select prediction #${pred.id} for batch approval`}
                      checked={Boolean(checkedIds[pred.id])}
                      onChange={(e) =>
                        setCheckedIds((prev) => ({
                          ...prev,
                          [pred.id]: e.target.checked,
                        }))
                      }
                      className="h-3.5 w-3.5 shrink-0 accent-[#10b981]"
                    />
                  )}
                  <button
                    ref={(el) => {
                      itemRefs.current[pred.id] = el;
                    }}
                    type="button"
                    onClick={() => onSelectPrediction(pred.id)}
                    className="flex min-w-0 flex-1 items-center justify-between gap-2 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#fbbf24]"
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5 text-xs font-semibold text-[var(--text-primary)]">
                        <span className="font-mono">#{pred.id} {pred.class_name}</span>
                        {pred.corrected_class_name && (
                          <span className="rounded bg-[#f59e0b]/15 px-1 font-mono text-[10px] text-[var(--accent-text)]">
                            -&gt; {pred.corrected_class_name}
                          </span>
                        )}
                        <span className="font-normal text-[var(--text-secondary)]">
                          {DAMAGE_CLASS_DESCRIPTIONS[pred.corrected_class_name || pred.class_name] ?? ""}
                        </span>
                        {pred.track_id !== null && pred.track_id !== undefined && (
                          <span className="font-mono text-[10px] text-[var(--text-secondary)]">
                            · Track #{pred.track_id}
                          </span>
                        )}
                      </div>
                      <div className="mt-0.5 font-mono text-[11px] text-[var(--text-secondary)] tabular-nums">
                        Conf {formatConfidencePercent(pred.confidence)}
                        {pred.calibrated_precision !== null &&
                          pred.calibrated_precision !== undefined && (
                            <span>
                              {" "}
                              (val prec ~{(pred.calibrated_precision * 100).toFixed(0)}%)
                            </span>
                          )}
                        {pred.timestamp_sec !== null && pred.timestamp_sec !== undefined
                          ? ` · ${formatTimestampSec(pred.timestamp_sec)}`
                          : ""}
                      </div>
                      {vlmNote && (
                        <div className="mt-1 text-[10px] text-[var(--accent-text)]">
                          VLM: {vlmNote.agreement.replaceAll("_", " ")}
                          {vlmNote.suggested_class ? ` (${vlmNote.suggested_class})` : ""}
                        </div>
                      )}
                    </div>
                    <Badge variant={meta.badgeVariant}>{meta.label}</Badge>
                  </button>
                  {onDeletePrediction && (
                    <button
                      type="button"
                      disabled={deletingId === pred.id}
                      aria-label={`Delete detection #${pred.id}`}
                      title="Delete detection"
                      onClick={() => void handleDelete(pred.id)}
                      className="shrink-0 rounded p-1 text-[var(--text-muted)] transition-colors hover:bg-[#ef4444]/15 hover:text-red-600 disabled:opacity-40 dark:hover:text-[#f87171]"
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </CardContent>
      </Card>

      {selected && (
        <Card>
          <CardHeader>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <CardTitle>
                Human Review — Prediction #{selected.id} ({selected.class_name})
              </CardTitle>
              <div className="flex items-center gap-2">
                {selectedTier && (
                  <Badge variant={selectedTier.variant}>{selectedTier.label}</Badge>
                )}
                {onDeletePrediction && (
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    disabled={deletingId === selected.id}
                    onClick={() => void handleDelete(selected.id)}
                    aria-label={`Delete selected detection #${selected.id}`}
                    className="h-7 px-2 text-[11px] text-red-600 hover:bg-[#ef4444]/15 dark:text-[#f87171]"
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    Delete
                  </Button>
                )}
              </div>
            </div>
            <p className="text-[11px] text-[var(--text-secondary)]">
              Model: <span className="font-mono">{selected.model_name}</span> (
              <span className="font-mono">{selected.model_version}</span>)
            </p>
          </CardHeader>
          <CardContent className="space-y-4">
            {selectedVlmNote && (
              <div className="rounded-md border border-[#fbbf24]/30 bg-[#f59e0b]/5 p-2.5 text-xs">
                <div className="font-medium text-[var(--accent-text)]">
                  Advisory VLM Cue ({selectedVlmNote.agreement.replaceAll("_", " ")}
                  {selectedVlmNote.suggested_class
                    ? ` -> ${selectedVlmNote.suggested_class}`
                    : ""}
                  )
                </div>
                <p className="mt-1 text-[var(--text-primary)]">{selectedVlmNote.rationale}</p>
                {selectedVlmNote.visual_cues.length > 0 && (
                  <p className="mt-1 font-mono text-[10px] text-[var(--text-secondary)]">
                    Cues: {selectedVlmNote.visual_cues.join(", ")}
                  </p>
                )}
              </div>
            )}

            <div className="grid grid-cols-3 gap-2">
              <Button
                type="button"
                size="sm"
                variant={draftStatus === "confirmed" ? "default" : "secondary"}
                disabled={saving}
                onClick={() => void handleSave("confirmed")}
              >
                <Check className="h-3.5 w-3.5" aria-hidden="true" />
                Confirm
              </Button>
              <Button
                type="button"
                size="sm"
                variant={draftStatus === "rejected" ? "default" : "secondary"}
                disabled={saving}
                onClick={() => void handleSave("rejected")}
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
                Reject
              </Button>
              <Button
                type="button"
                size="sm"
                variant={draftStatus === "uncertain" ? "default" : "secondary"}
                disabled={saving}
                onClick={() => void handleSave("uncertain")}
              >
                <HelpCircle className="h-3.5 w-3.5" aria-hidden="true" />
                Uncertain
              </Button>
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="review-class-override"
                className="block text-xs font-medium text-[var(--text-secondary)]"
              >
                Verified damage class (override only if YOLO misclassified)
              </label>
              <select
                id="review-class-override"
                value={draftCorrectedClass || selected.class_name}
                onChange={(e) => setDraftCorrectedClass(e.target.value)}
                className="w-full rounded-md border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3 py-2 text-xs text-[var(--text-primary)] focus:border-[var(--accent-solid)] focus:outline-none"
              >
                {Object.entries(DAMAGE_CLASS_DESCRIPTIONS).map(([code, desc]) => (
                  <option key={code} value={code}>
                    {code} — {desc}
                    {code === selected.class_name ? " (AI original)" : ""}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="reviewer-note-input"
                className="block text-xs font-medium text-[var(--text-secondary)]"
              >
                Reviewer note
              </label>
              <textarea
                id="reviewer-note-input"
                name="reviewer_note"
                rows={2}
                maxLength={1000}
                value={draftNote}
                onChange={(e) => setDraftNote(e.target.value)}
                placeholder="Add field verification note (e.g., shadow artifact, edge spalling)..."
                className="w-full rounded-md border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3 py-2 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent-solid)] focus:outline-none"
              />
            </div>

            <div className="flex items-center justify-between gap-2">
              <Button
                type="button"
                size="sm"
                variant="secondary"
                disabled={saving}
                onClick={() => void handleSave(draftStatus)}
              >
                <Save className="h-3.5 w-3.5" aria-hidden="true" />
                {saving ? "Saving..." : "Save note & review"}
              </Button>
              {saveMessage && (
                <span className="text-xs text-emerald-700 dark:text-[#34d399]" role="status">
                  {saveMessage}
                </span>
              )}
              {saveError && (
                <span className="text-xs text-red-600 dark:text-[#f87171]" role="alert">
                  {saveError}
                </span>
              )}
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
