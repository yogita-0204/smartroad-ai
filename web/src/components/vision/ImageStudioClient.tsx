"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  BookOpenCheck,
  ImagePlus,
  Loader2,
  Save,
  Sparkles,
  Trash2,
  Upload,
} from "lucide-react";
import {
  addManualObservation,
  bulkUpdateDetectionReviews,
  deleteDetection,
  deleteInspection,
  deleteManualObservation,
  detectImage,
  generateInspectionPlaybook,
  getEvidenceMediaUrl,
  getHealth,
  getInspectionDetail,
  getSourceMediaUrl,
  listInspections,
  runVlmVerification,
  updateDetectionReview,
  updateInspectionNote,
} from "@/lib/api";
import {
  ALLOWED_IMAGE_EXTENSIONS,
  DAMAGE_CLASS_DESCRIPTIONS,
  validateImageUploadMeta,
} from "@/lib/vision-helpers";
import type {
  HealthStatus,
  InspectionDetail,
  InspectionSummary,
  ReviewStatus,
} from "@/types/api";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { FormattedRagAnswer } from "@/components/rag/FormattedRagAnswer";
import { BoundingBoxCanvas } from "@/components/vision/BoundingBoxCanvas";
import { DetectionReviewPanel } from "@/components/vision/DetectionReviewPanel";
import { MunicipalWorkPlanCard } from "@/components/inspections/MunicipalWorkPlanCard";

export function ImageStudioClient() {
  const [health, setHealth] = useState<HealthStatus | null>(null);
  const [history, setHistory] = useState<InspectionSummary[]>([]);
  const [detail, setDetail] = useState<InspectionDetail | null>(null);
  const [selectedPredId, setSelectedPredId] = useState<number | null>(null);

  const [selectedFiles, setSelectedFiles] = useState<File[]>([]);
  const [batchProgress, setBatchProgress] = useState<string | null>(null);
  const [batchResults, setBatchResults] = useState<
    Array<{ id: number; name: string; count: number; duplicateOf?: number | null }>
  >([]);
  const [confThreshold, setConfThreshold] = useState(0.22);
  const [useTiling, setUseTiling] = useState(true);
  const [crossClassNms, setCrossClassNms] = useState(false);
  const [privacyBlur, setPrivacyBlur] = useState(false);
  const [uploadNote, setUploadNote] = useState("");
  const [corridorId, setCorridorId] = useState("");
  const [chainage, setChainage] = useState("");
  const [inspectorName, setInspectorName] = useState("");
  const [surfaceCondition, setSurfaceCondition] = useState("");
  const [triagePriority, setTriagePriority] = useState("");
  const [inspectionNote, setInspectionNote] = useState("");

  // Manual missed-defect draft state
  const [pendingManualBox, setPendingManualBox] = useState<
    [number, number, number, number] | null
  >(null);
  const [manualClass, setManualClass] = useState("D40");
  const [manualNote, setManualNote] = useState("");
  const [savingManual, setSavingManual] = useState(false);

  const [loadingInit, setLoadingInit] = useState(true);
  const [runningDetect, setRunningDetect] = useState(false);
  const [savingNote, setSavingNote] = useState(false);
  const [runningVlm, setRunningVlm] = useState(false);
  const [runningPlaybook, setRunningPlaybook] = useState(false);
  const [vlmError, setVlmError] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [noteStatus, setNoteStatus] = useState<string | null>(null);

  const loadWorkspace = useCallback(async () => {
    setLoadingInit(true);
    setErrorMsg(null);
    try {
      const [h, items] = await Promise.all([
        getHealth(),
        listInspections("image", 30),
      ]);
      setHealth(h);
      setHistory(items);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Failed to connect to backend."
      );
    } finally {
      setLoadingInit(false);
    }
  }, []);

  useEffect(() => {
    void loadWorkspace();
  }, [loadWorkspace]);

  function applyInspectionDetail(next: InspectionDetail) {
    setDetail(next);
    setInspectionNote(next.inspection.inspector_note ?? "");
    setSelectedPredId(next.predictions[0]?.id ?? null);
    setPendingManualBox(null);
    setNoteStatus(null);
  }

  async function handleSelectHistory(idStr: string) {
    if (!idStr) return;
    setErrorMsg(null);
    try {
      const loaded = await getInspectionDetail(Number(idStr));
      applyInspectionDetail(loaded);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Failed to open inspection."
      );
    }
  }

  function handleFilesChange(fileList: FileList | null) {
    setErrorMsg(null);
    if (!fileList || fileList.length === 0) {
      setSelectedFiles([]);
      return;
    }
    const valid: File[] = [];
    for (let i = 0; i < fileList.length; i += 1) {
      const f = fileList.item(i);
      if (!f) continue;
      const err = validateImageUploadMeta(f.name, f.size);
      if (err) {
        setErrorMsg(`${f.name}: ${err}`);
        setSelectedFiles([]);
        return;
      }
      valid.push(f);
    }
    setSelectedFiles(valid);
  }

  async function handleRunDetection(e: React.FormEvent) {
    e.preventDefault();
    if (selectedFiles.length === 0) return;

    setRunningDetect(true);
    setErrorMsg(null);
    setBatchResults([]);
    const results: Array<{ id: number; name: string; count: number; duplicateOf?: number | null }> = [];
    let lastCreated: InspectionDetail | null = null;
    try {
      for (let i = 0; i < selectedFiles.length; i += 1) {
        const f = selectedFiles[i];
        setBatchProgress(`Processing image ${i + 1} of ${selectedFiles.length}: ${f.name}...`);
        const created = await detectImage(
          f,
          uploadNote,
          confThreshold,
          useTiling,
          crossClassNms,
          {
            corridor_id: corridorId,
            chainage,
            inspector_name: inspectorName,
            surface_condition: surfaceCondition,
            triage_priority: triagePriority,
            privacy_blur: privacyBlur,
          }
        );
        lastCreated = created;
        results.push({
          id: created.inspection.id,
          name: created.inspection.media_ref,
          count: created.predictions.length,
          duplicateOf: created.duplicate_of_id,
        });
      }
      if (lastCreated) {
        applyInspectionDetail(lastCreated);
      }
      setBatchResults(results);
      setSelectedFiles([]);
      setUploadNote("");
      const updatedList = await listInspections("image", 100);
      setHistory(updatedList);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Image detection failed."
      );
    } finally {
      setRunningDetect(false);
      setBatchProgress(null);
    }
  }

  async function handleBulkReview(
    status: ReviewStatus,
    opts?: { minConfidence?: number; maxConfidence?: number; predictionIds?: number[] }
  ) {
    if (!detail) return;
    await bulkUpdateDetectionReviews(detail.inspection.id, status, opts);
    const refreshed = await getInspectionDetail(detail.inspection.id);
    setDetail(refreshed);
  }

  async function handleDeleteCurrentInspection() {
    if (!detail) return;
    if (
      typeof window !== "undefined" &&
      !window.confirm(`Delete Inspection #${detail.inspection.id} and its image permanently?`)
    ) {
      return;
    }
    try {
      await deleteInspection(detail.inspection.id);
      setDetail(null);
      setHistory(await listInspections("image", 100));
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Delete failed.");
    }
  }

  async function handleDeletePrediction(predictionId: number) {
    if (!detail) return;
    await deleteDetection(detail.inspection.id, predictionId);
    const refreshed = await getInspectionDetail(detail.inspection.id);
    setDetail(refreshed);
    if (selectedPredId === predictionId) {
      setSelectedPredId(refreshed.predictions[0]?.id ?? null);
    }
  }

  async function handleSaveReview(
    predictionId: number,
    status: ReviewStatus,
    note: string,
    correctedClassName?: string | null
  ) {
    if (!detail) return;
    await updateDetectionReview(
      detail.inspection.id,
      predictionId,
      status,
      note,
      correctedClassName
    );
    const refreshed = await getInspectionDetail(detail.inspection.id);
    setDetail(refreshed);
  }

  async function handleSaveManualObservation() {
    if (!detail || !pendingManualBox) return;
    setSavingManual(true);
    setErrorMsg(null);
    try {
      await addManualObservation(
        detail.inspection.id,
        manualClass,
        pendingManualBox,
        manualNote
      );
      const refreshed = await getInspectionDetail(detail.inspection.id);
      setDetail(refreshed);
      setPendingManualBox(null);
      setManualNote("");
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Failed to save manual defect box."
      );
    } finally {
      setSavingManual(false);
    }
  }

  async function handleDeleteManualObservation(obsId: number) {
    if (!detail) return;
    try {
      await deleteManualObservation(detail.inspection.id, obsId);
      const refreshed = await getInspectionDetail(detail.inspection.id);
      setDetail(refreshed);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Failed to remove manual box."
      );
    }
  }

  async function handleSaveInspectionNote() {
    if (!detail) return;
    setSavingNote(true);
    setNoteStatus(null);
    setErrorMsg(null);
    try {
      await updateInspectionNote(detail.inspection.id, inspectionNote);
      const refreshed = await getInspectionDetail(detail.inspection.id);
      setDetail(refreshed);
      const updatedList = await listInspections("image", 30);
      setHistory(updatedList);
      setNoteStatus("Inspection notes saved.");
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Failed to save inspection note."
      );
    } finally {
      setSavingNote(false);
    }
  }

  async function handleRunVlm() {
    if (!detail) return;
    setRunningVlm(true);
    setVlmError(null);
    try {
      await runVlmVerification(detail.inspection.id);
      const refreshed = await getInspectionDetail(detail.inspection.id);
      setDetail(refreshed);
    } catch (err) {
      setVlmError(
        err instanceof Error ? err.message : "Surface second opinion request failed."
      );
    } finally {
      setRunningVlm(false);
    }
  }

  async function handleGeneratePlaybook() {
    if (!detail) return;
    setRunningPlaybook(true);
    setVlmError(null);
    try {
      await generateInspectionPlaybook(detail.inspection.id);
      const refreshed = await getInspectionDetail(detail.inspection.id);
      setDetail(refreshed);
    } catch (err) {
      setVlmError(
        err instanceof Error ? err.message : "Repair plan generation failed."
      );
    } finally {
      setRunningPlaybook(false);
    }
  }

  const weightsReady = health?.weights_ready ?? false;
  const firstEvidenceRef =
    detail?.predictions.find((p) => p.evidence_ref)?.evidence_ref ?? null;
  const qualityStatus = detail?.quality?.status;
  const latestPlaybook = detail?.guidance_history?.[0] ?? null;

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-[var(--text-primary)]">
            Road Photo Inspection
          </h1>
          <p className="mt-0.5 text-sm text-[var(--text-secondary)]">
            Upload road photos to flag potholes and cracks, confirm affected areas, and save crew records
          </p>
        </div>
        {health && (
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant={weightsReady ? "success" : "warning"}>
              {weightsReady
                ? "Scanner Ready"
                : "Detection Unavailable — model weights missing"}
            </Badge>
          </div>
        )}
      </div>

      {!loadingInit && health && !weightsReady && (
        <Card className="border-[#f59e0b]/40">
          <CardContent className="flex items-start gap-3 p-4">
            <AlertTriangle
              className="mt-0.5 h-5 w-5 shrink-0 text-[var(--accent-text)]"
              aria-hidden="true"
            />
            <div className="text-xs text-[var(--text-secondary)]">
              <p className="font-semibold text-[var(--text-primary)]">
                AI detection is unavailable because{" "}
                <span className="font-mono">models/best.pt</span> does not exist.
              </p>
              <p className="mt-1">
                Train pretrained YOLO11n on Kaggle GPU and place the checkpoint at{" "}
                <span className="font-mono">models/best.pt</span>. No fake or
                zero-shot demo predictions are generated.
              </p>
            </div>
          </CardContent>
        </Card>
      )}

      {errorMsg && (
        <Card className="border-[#ef4444]/40">
          <CardContent
            className="flex items-center gap-2.5 p-4 text-xs text-red-600 dark:text-[#f87171]"
            role="alert"
          >
            <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{errorMsg}</span>
          </CardContent>
        </Card>
      )}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <ImagePlus className="h-4 w-4 text-[var(--accent-text)]" aria-hidden="true" />
              New Image Inspection
            </CardTitle>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleRunDetection} className="space-y-4">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor="road-image-file"
                    className="mb-1.5 block text-xs font-medium text-[var(--text-secondary)]"
                  >
                    Road image(s) — single or multi-photo corridor batch (max 25 MB each)
                  </label>
                  <input
                    id="road-image-file"
                    type="file"
                    multiple
                    accept={ALLOWED_IMAGE_EXTENSIONS.join(",")}
                    disabled={!weightsReady || runningDetect}
                    onChange={(e) => handleFilesChange(e.target.files)}
                    className="block w-full rounded-md border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3 py-2 text-xs text-[var(--text-primary)] file:mr-3 file:rounded file:border-0 file:bg-[var(--bg-elevated)] file:px-2.5 file:py-1 file:text-xs file:font-medium file:text-[var(--text-primary)] disabled:cursor-not-allowed disabled:opacity-50"
                  />
                </div>
                <div>
                  <label
                    htmlFor="initial-inspector-note"
                    className="mb-1.5 block text-xs font-medium text-[var(--text-secondary)]"
                  >
                    Initial inspector note (optional)
                  </label>
                  <input
                    id="initial-inspector-note"
                    name="inspector_note"
                    type="text"
                    maxLength={1000}
                    value={uploadNote}
                    disabled={!weightsReady || runningDetect}
                    onChange={(e) => setUploadNote(e.target.value)}
                    placeholder="e.g., Dry afternoon pass near drainage culvert"
                    className="w-full rounded-md border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3 py-2 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent-solid)] focus:outline-none disabled:cursor-not-allowed disabled:opacity-50"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                <input
                  id="img-corridor-id"
                  name="corridor_id"
                  type="text"
                  value={corridorId}
                  disabled={!weightsReady || runningDetect}
                  onChange={(e) => setCorridorId(e.target.value)}
                  placeholder="Corridor (e.g., NH-48)"
                  aria-label="Corridor ID"
                  className="min-w-0 rounded-md border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3 py-2 text-xs text-[var(--text-primary)]"
                />
                <input
                  id="img-chainage"
                  name="chainage"
                  type="text"
                  value={chainage}
                  disabled={!weightsReady || runningDetect}
                  onChange={(e) => setChainage(e.target.value)}
                  placeholder="Chainage (KM 12+400)"
                  aria-label="Chainage"
                  className="min-w-0 rounded-md border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3 py-2 text-xs text-[var(--text-primary)]"
                />
                <input
                  id="img-inspector-name"
                  name="inspector_name"
                  type="text"
                  value={inspectorName}
                  disabled={!weightsReady || runningDetect}
                  onChange={(e) => setInspectorName(e.target.value)}
                  placeholder="Inspector name"
                  aria-label="Inspector name"
                  className="min-w-0 rounded-md border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3 py-2 text-xs text-[var(--text-primary)]"
                />
                <select
                  id="img-surface-condition"
                  name="surface_condition"
                  value={surfaceCondition}
                  disabled={!weightsReady || runningDetect}
                  onChange={(e) => setSurfaceCondition(e.target.value)}
                  aria-label="Surface condition"
                  className="min-w-0 rounded-md border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3 py-2 text-xs text-[var(--text-primary)]"
                >
                  <option value="">Surface condition...</option>
                  <option value="dry">Dry</option>
                  <option value="wet">Wet / damp</option>
                  <option value="shadowed">Heavy shadow</option>
                  <option value="patched">Previously patched</option>
                </select>
                <select
                  id="img-triage-priority"
                  name="triage_priority"
                  value={triagePriority}
                  disabled={!weightsReady || runningDetect}
                  onChange={(e) => setTriagePriority(e.target.value)}
                  aria-label="Crew triage priority"
                  className="min-w-0 rounded-md border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3 py-2 text-xs text-[var(--text-primary)] sm:col-span-2 lg:col-span-2"
                >
                  <option value="">Triage queue...</option>
                  <option value="Immediate Safety Hazard">Immediate Safety Hazard</option>
                  <option value="Scheduled Patching">Scheduled Patching</option>
                  <option value="Monitor">Monitor</option>
                </select>
              </div>

              <div className="space-y-2 rounded-md border border-[var(--border-strong)] bg-[var(--bg-elevated)]/70 px-3 py-2.5">
                <div className="flex flex-wrap items-center justify-between gap-4">
                  <label
                    htmlFor="image-conf-threshold"
                    className="text-xs font-medium text-[var(--text-secondary)]"
                  >
                    Detection sensitivity:{" "}
                    <span className="font-mono text-[var(--accent-text)] tabular-nums">
                      {confThreshold.toFixed(2)}
                    </span>
                  </label>
                  <input
                    id="image-conf-threshold"
                    name="conf_threshold"
                    type="range"
                    min={0.1}
                    max={0.86}
                    step={0.02}
                    value={confThreshold}
                    disabled={!weightsReady || runningDetect}
                    onChange={(e) => setConfThreshold(Number(e.target.value))}
                    className="h-1.5 w-44 cursor-pointer accent-[#fbbf24] disabled:opacity-50"
                  />
                </div>
                <div className="flex flex-wrap items-center gap-4 border-t border-[var(--border-strong)]/60 pt-2 text-xs text-[var(--text-primary)]">
                  <label className="flex cursor-pointer items-center gap-2">
                    <input
                      type="checkbox"
                      checked={useTiling}
                      disabled={!weightsReady || runningDetect}
                      onChange={(e) => setUseTiling(e.target.checked)}
                      className="accent-[#fbbf24]"
                    />
                    <span>
                      Detailed Scan (best for small &amp; clustered potholes)
                    </span>
                  </label>
                  <label className="flex cursor-pointer items-center gap-2">
                    <input
                      type="checkbox"
                      checked={crossClassNms}
                      disabled={!weightsReady || runningDetect}
                      onChange={(e) => setCrossClassNms(e.target.checked)}
                      className="accent-[#fbbf24]"
                    />
                    <span>Suppress cross-class overlapping boxes</span>
                  </label>
                  <label className="flex cursor-pointer items-center gap-2">
                    <input
                      type="checkbox"
                      checked={privacyBlur}
                      disabled={!weightsReady || runningDetect}
                      onChange={(e) => setPrivacyBlur(e.target.checked)}
                      className="accent-[#10b981]"
                    />
                    <span>Privacy Blur (blur traffic/faces above road before saving)</span>
                  </label>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <Button
                  type="submit"
                  disabled={!weightsReady || selectedFiles.length === 0 || runningDetect}
                >
                  {runningDetect ? (
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  ) : (
                    <Upload className="h-4 w-4" aria-hidden="true" />
                  )}
                  {runningDetect
                    ? batchProgress || "Scanning Road Photo..."
                    : selectedFiles.length > 1
                      ? `Scan Batch (${selectedFiles.length} photos)`
                      : "Scan Road Photo"}
                </Button>
                {batchResults.length > 1 && (
                  <div className="flex flex-wrap gap-1.5 text-[11px]">
                    {batchResults.map((br) => (
                      <button
                        key={br.id}
                        type="button"
                        onClick={() => void handleSelectHistory(String(br.id))}
                        className="rounded border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-2 py-1 text-[var(--accent-text)] hover:border-[var(--accent-solid)]"
                      >
                        #{br.id} ({br.count} dets)
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </form>
            {runningDetect && (
              <div className="mt-4 relative overflow-hidden rounded-lg border border-[#f59e0b]/45 bg-[var(--bg-elevated)] px-4 py-3 text-xs text-[var(--accent-text)]">
                <span className="relative font-medium">
                  Scanning road photo for potholes and cracks{batchProgress ? ` (${batchProgress})` : ""}...
                </span>
              </div>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Reopen Saved Image Inspection</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2">
            {history.length === 0 ? (
              <p className="text-xs text-[var(--text-secondary)]">
                No saved image inspections in SQLite yet.
              </p>
            ) : (
              <>
                <label
                  htmlFor="saved-image-select"
                  className="block text-xs font-medium text-[var(--text-secondary)]"
                >
                  Select inspection record
                </label>
                <select
                  id="saved-image-select"
                  value={detail?.inspection.id ?? ""}
                  onChange={(e) => void handleSelectHistory(e.target.value)}
                  className="w-full rounded-md border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3 py-2 text-xs text-[var(--text-primary)] focus:border-[var(--accent-solid)] focus:outline-none"
                >
                  <option value="">Choose an inspection...</option>
                  {history.map((item) => (
                    <option key={item.id} value={item.id}>
                      #{item.id} · {item.media_ref} ({item.created_at.slice(0, 10)})
                    </option>
                  ))}
                </select>
              </>
            )}
          </CardContent>
        </Card>
      </div>

      {detail ? (
        <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
          <div className="space-y-4 xl:col-span-7">
            {qualityStatus && (
              <Card
                className={
                  qualityStatus === "poor"
                    ? "border-[#ef4444]/40"
                    : qualityStatus === "caution"
                      ? "border-[#f59e0b]/40"
                      : "border-[#10b981]/30"
                }
              >
                <CardContent className="space-y-1.5 p-3.5 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold text-[var(--text-primary)]">
                      Pre-Inference Road Quality Check
                    </span>
                    <div className="flex flex-wrap items-center gap-2">
                      {detail.inference_meta?.runtime_backend && (
                        <Badge variant="info">
                          {detail.inference_meta.runtime_backend}
                        </Badge>
                      )}
                      {detail.inference_meta?.tiling_used && (
                        <Badge variant="info">Road-ROI Tiled</Badge>
                      )}
                      <Badge
                        variant={
                          qualityStatus === "good"
                            ? "success"
                            : qualityStatus === "caution"
                              ? "warning"
                              : "danger"
                        }
                      >
                        Quality: {qualityStatus.toUpperCase()}
                      </Badge>
                    </div>
                  </div>
                  <div className="text-xs text-[var(--text-secondary)]">
                    Resolution: {detail.quality?.width}×{detail.quality?.height} px
                  </div>
                  {(detail.quality?.warnings ?? []).map((w, i) => (
                    <p key={i} className="text-[var(--accent-text)]">
                      • {w}
                    </p>
                  ))}
                </CardContent>
              </Card>
            )}

            <Card>
              <CardHeader>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <CardTitle>
                    Inspection #{detail.inspection.id} —{" "}
                    <span className="font-mono text-xs text-[var(--text-secondary)]">
                      {detail.inspection.media_ref}
                    </span>
                  </CardTitle>
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    onClick={() => void handleDeleteCurrentInspection()}
                    aria-label="Delete inspection"
                  >
                    <Trash2 className="h-3.5 w-3.5 text-red-600 dark:text-[#f87171]" aria-hidden="true" />
                    Delete
                  </Button>
                </div>
                {detail.duplicate_of_id && (
                  <p className="text-[11px] text-[var(--accent-text)]">
                    Duplicate upload note: identical media bytes already exist in Inspection #{detail.duplicate_of_id}.
                  </p>
                )}
              </CardHeader>
              <CardContent className="space-y-4">
                <BoundingBoxCanvas
                  sourceUrl={getSourceMediaUrl(detail.inspection.id)}
                  evidenceUrl={
                    firstEvidenceRef
                      ? getEvidenceMediaUrl(
                          detail.inspection.id,
                          firstEvidenceRef
                        )
                      : null
                  }
                  predictions={detail.predictions}
                  manualObservations={detail.manual_observations ?? []}
                  selectedId={selectedPredId}
                  onSelectPrediction={setSelectedPredId}
                  onAddManualBox={(bbox) => setPendingManualBox(bbox)}
                  altText={`Road inspection #${detail.inspection.id}`}
                />

                {pendingManualBox && (
                  <div className="rounded-md border border-[#34d399]/50 bg-[var(--bg-elevated)] p-3.5 text-xs">
                    <div className="font-semibold text-emerald-700 dark:text-[#34d399]">
                      Save Human-Annotated Missed Defect [{pendingManualBox.join(", ")}]
                    </div>
                    <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-3">
                      <select
                        value={manualClass}
                        onChange={(e) => setManualClass(e.target.value)}
                        aria-label="Manual defect class"
                        className="rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
                      >
                        {Object.entries(DAMAGE_CLASS_DESCRIPTIONS).map(([k, v]) => (
                          <option key={k} value={k}>
                            {k} — {v}
                          </option>
                        ))}
                      </select>
                      <input
                        type="text"
                        value={manualNote}
                        onChange={(e) => setManualNote(e.target.value)}
                        placeholder="Note on missed defect..."
                        className="rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] sm:col-span-2"
                      />
                    </div>
                    <div className="mt-2 flex items-center gap-2">
                      <Button
                        type="button"
                        size="sm"
                        disabled={savingManual}
                        onClick={() => void handleSaveManualObservation()}
                      >
                        {savingManual ? "Saving..." : "Save Missed Defect"}
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="secondary"
                        onClick={() => setPendingManualBox(null)}
                      >
                        Cancel
                      </Button>
                    </div>
                  </div>
                )}

                {(detail.manual_observations ?? []).length > 0 && (
                  <div className="space-y-1.5 border-t border-[var(--border-strong)] pt-3">
                    <div className="text-xs font-medium text-emerald-700 dark:text-[#34d399]">
                      Inspector-Added Missed Defects ({detail.manual_observations!.length})
                    </div>
                    {detail.manual_observations!.map((m) => (
                      <div
                        key={m.id}
                        className="flex items-center justify-between rounded border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3 py-1.5 text-xs"
                      >
                        <span>
                          <span className="font-mono font-semibold text-emerald-700 dark:text-[#34d399]">
                            M{m.id} {m.class_name}
                          </span>{" "}
                          <span className="text-[var(--text-secondary)]">
                            [{m.bbox_xyxy.map((v) => Math.round(v)).join(", ")}]
                            {m.note ? ` · ${m.note}` : ""}
                          </span>
                        </span>
                        <button
                          type="button"
                          aria-label={`Delete manual observation ${m.id}`}
                          onClick={() => void handleDeleteManualObservation(m.id)}
                          className="text-[var(--text-secondary)] hover:text-red-600 dark:text-[#f87171]"
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <CardTitle className="flex items-center gap-2">
                    <Sparkles className="h-4 w-4 text-[var(--accent-text)]" aria-hidden="true" />
                    Surface Second Opinion &amp; Repair Plan
                  </CardTitle>
                </div>
                <p className="text-[11px] text-[var(--text-secondary)]">
                  Get an automated surface condition review and build a step-by-step repair plan from loaded highway manuals.
                </p>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    disabled={runningVlm}
                    onClick={() => void handleRunVlm()}
                  >
                    {runningVlm ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                    ) : (
                      <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                    )}
                    {runningVlm ? "Reviewing Surface..." : "Get Surface Second Opinion"}
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    disabled={runningPlaybook}
                    onClick={() => void handleGeneratePlaybook()}
                  >
                    {runningPlaybook ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                    ) : (
                      <BookOpenCheck className="h-3.5 w-3.5" aria-hidden="true" />
                    )}
                    {runningPlaybook ? "Generating Playbook..." : "Generate Maintenance Playbook"}
                  </Button>
                  <Link
                    href={`/guidance?inspectionId=${detail.inspection.id}`}
                    className="text-xs text-[var(--accent-text)] hover:underline"
                  >
                    Open in Repair Guide -&gt;
                  </Link>
                </div>

                {vlmError && (
                  <div
                    role="alert"
                    className="flex items-center gap-2 rounded-md border border-[#ef4444]/40 bg-[#ef4444]/10 px-3 py-2 text-xs text-red-600 dark:text-[#f87171]"
                  >
                    <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span>{vlmError}</span>
                  </div>
                )}

                {detail.latest_vlm && (
                  <div className="space-y-2 rounded-md border border-[#fbbf24]/30 bg-[var(--bg-elevated)] p-3 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-[var(--text-primary)]">
                        Visual Second Opinion ({detail.latest_vlm.provider_used})
                      </span>
                      <Badge variant="info">Advisory</Badge>
                    </div>
                    <p className="text-[var(--text-primary)]">{detail.latest_vlm.surface_assessment}</p>
                    {detail.latest_vlm.potential_missed_distresses.length > 0 && (
                      <div className="text-[var(--accent-text)]">
                        Potential missed cues:{" "}
                        {detail.latest_vlm.potential_missed_distresses.join("; ")}
                      </div>
                    )}
                  </div>
                )}

                {latestPlaybook && (
                  <div className="rounded-md border border-[var(--border-strong)] bg-[var(--bg-elevated)] p-3.5 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-[var(--text-primary)]">
                        Latest Evidence-Linked Playbook
                      </span>
                      <Badge variant={latestPlaybook.abstained ? "warning" : "success"}>
                        {latestPlaybook.abstained ? "Abstained" : "Grounded"}
                      </Badge>
                    </div>
                    <FormattedRagAnswer text={latestPlaybook.answer} />
                  </div>
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>Inspector Notes & Save Inspection</CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                <label
                  htmlFor="inspection-note-box"
                  className="block text-xs font-medium text-[var(--text-secondary)]"
                >
                  Inspection-level notes (persisted in SQLite)
                </label>
                <textarea
                  id="inspection-note-box"
                  rows={2}
                  maxLength={1000}
                  value={inspectionNote}
                  onChange={(e) => setInspectionNote(e.target.value)}
                  placeholder="Record weather, lighting, road chainage, or follow-up notes..."
                  className="w-full rounded-md border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3 py-2 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent-solid)] focus:outline-none"
                />
                <div className="flex items-center gap-3">
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    disabled={savingNote}
                    onClick={() => void handleSaveInspectionNote()}
                  >
                    <Save className="h-3.5 w-3.5" aria-hidden="true" />
                    {savingNote ? "Saving..." : "Save inspection note"}
                  </Button>
                  {noteStatus && (
                    <span className="text-xs text-emerald-700 dark:text-[#34d399]" role="status">
                      {noteStatus}
                    </span>
                  )}
                </div>
              </CardContent>
            </Card>
          </div>

          <div className="xl:col-span-5">
            <DetectionReviewPanel
              predictions={detail.predictions}
              selectedId={selectedPredId}
              vlm={detail.latest_vlm}
              onSelectPrediction={setSelectedPredId}
              onSaveReview={handleSaveReview}
              onDeletePrediction={handleDeletePrediction}
              onBulkReview={handleBulkReview}
            />
          </div>

          <div className="xl:col-span-12">
            <MunicipalWorkPlanCard detail={detail} onUpdated={applyInspectionDetail} />
          </div>
        </div>
      ) : (
        <Card>
          <CardContent className="p-8 text-center">
            <p className="text-sm font-medium text-[var(--text-primary)]">
              No image inspection active
            </p>
            <p className="mt-1 text-xs text-[var(--text-secondary)]">
              {weightsReady
                ? "Upload a road image above or reopen a saved inspection to review bounding boxes."
                : "Once models/best.pt is added, upload a road image here to inspect bounding boxes and verify predictions."}
            </p>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
