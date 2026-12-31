"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { AlertTriangle, BookOpenCheck, Loader2, Save, Sparkles, Trash2, Upload, Video } from "lucide-react";
import {
  bulkUpdateDetectionReviews,
  deleteDetection,
  deleteInspection,
  detectVideo,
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
  ALLOWED_VIDEO_EXTENSIONS,
  formatTimestampSec,
  validateVideoUploadMeta,
} from "@/lib/vision-helpers";
import type {
  HealthStatus,
  HeuristicEvent,
  InspectionDetail,
  InspectionSummary,
  ReviewStatus,
  VideoMetrics,
} from "@/types/api";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { FormattedRagAnswer } from "@/components/rag/FormattedRagAnswer";
import { DetectionReviewPanel } from "@/components/vision/DetectionReviewPanel";
import { MunicipalWorkPlanCard } from "@/components/inspections/MunicipalWorkPlanCard";
import { SyncedVideoPlayer } from "@/components/vision/SyncedVideoPlayer";
import { VideoTimeline } from "@/components/vision/VideoTimeline";

export function VideoWorkspaceClient() {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [health, setHealth] = useState<HealthStatus | null>(null);
  const [history, setHistory] = useState<InspectionSummary[]>([]);
  const [detail, setDetail] = useState<InspectionDetail | null>(null);
  const [metrics, setMetrics] = useState<VideoMetrics | null>(null);
  const [events, setEvents] = useState<HeuristicEvent[]>([]);
  const [selectedPredId, setSelectedPredId] = useState<number | null>(null);

  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [sampleInterval, setSampleInterval] = useState(0.5);
  const [confThreshold, setConfThreshold] = useState(0.25);
  const [uploadNote, setUploadNote] = useState("");
  const [corridorId, setCorridorId] = useState("");
  const [chainage, setChainage] = useState("");
  const [inspectorName, setInspectorName] = useState("");
  const [surfaceCondition, setSurfaceCondition] = useState("");
  const [triagePriority, setTriagePriority] = useState("");
  const [inspectionNote, setInspectionNote] = useState("");

  const [loadingInit, setLoadingInit] = useState(true);
  const [processing, setProcessing] = useState(false);
  const [savingNote, setSavingNote] = useState(false);
  const [runningVlm, setRunningVlm] = useState(false);
  const [runningPlaybook, setRunningPlaybook] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [noteStatus, setNoteStatus] = useState<string | null>(null);
  const [videoError, setVideoError] = useState<string | null>(null);

  const loadWorkspace = useCallback(async () => {
    setLoadingInit(true);
    setErrorMsg(null);
    try {
      const [h, items] = await Promise.all([
        getHealth(),
        listInspections("video", 30),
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

  function applyDetail(
    next: InspectionDetail,
    nextMetrics: VideoMetrics | null,
    nextEvents: HeuristicEvent[]
  ) {
    setDetail(next);
    setMetrics(nextMetrics);
    setEvents(nextEvents);
    setInspectionNote(next.inspection.inspector_note ?? "");
    setSelectedPredId(next.predictions[0]?.id ?? null);
    setNoteStatus(null);
    setVideoError(null);
  }

  function seekTo(seconds: number | null | undefined) {
    if (seconds === null || seconds === undefined || !videoRef.current) return;
    videoRef.current.currentTime = Math.max(0, seconds);
  }

  function handleSelectPrediction(predId: number) {
    setSelectedPredId(predId);
    const found = detail?.predictions.find((p) => p.id === predId);
    if (found?.timestamp_sec !== null && found?.timestamp_sec !== undefined) {
      seekTo(found.timestamp_sec);
    }
  }

  async function handleSelectHistory(idStr: string) {
    if (!idStr) return;
    setErrorMsg(null);
    try {
      const loaded = await getInspectionDetail(Number(idStr));
      const persistedMetrics = loaded.inference_meta?.video_metrics ?? null;
      applyDetail(loaded, persistedMetrics, loaded.heuristic_events ?? []);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Failed to load video inspection."
      );
    }
  }

  function handleFileChange(file: File | null) {
    setErrorMsg(null);
    if (!file) {
      setSelectedFile(null);
      return;
    }
    const err = validateVideoUploadMeta(file.name, file.size);
    if (err) {
      setSelectedFile(null);
      setErrorMsg(err);
      return;
    }
    setSelectedFile(file);
  }

  async function handleRunVideo(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedFile) return;
    const err = validateVideoUploadMeta(selectedFile.name, selectedFile.size);
    if (err) {
      setErrorMsg(err);
      return;
    }

    setProcessing(true);
    setErrorMsg(null);
    try {
      const res = await detectVideo(
        selectedFile,
        sampleInterval,
        uploadNote,
        confThreshold,
        {
          corridor_id: corridorId,
          chainage,
          inspector_name: inspectorName,
          surface_condition: surfaceCondition,
          triage_priority: triagePriority,
        }
      );
      applyDetail(res.detail, res.metrics, res.heuristic_events);
      setSelectedFile(null);
      setUploadNote("");
      setHistory(await listInspections("video", 30));
    } catch (e2) {
      setErrorMsg(
        e2 instanceof Error ? e2.message : "Video processing failed."
      );
    } finally {
      setProcessing(false);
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
    if (refreshed.heuristic_events) setEvents(refreshed.heuristic_events);
  }

  async function handleDeletePrediction(predictionId: number) {
    if (!detail) return;
    await deleteDetection(detail.inspection.id, predictionId);
    const refreshed = await getInspectionDetail(detail.inspection.id);
    setDetail(refreshed);
    if (refreshed.heuristic_events) setEvents(refreshed.heuristic_events);
    if (selectedPredId === predictionId) {
      setSelectedPredId(refreshed.predictions[0]?.id ?? null);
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
    if (refreshed.heuristic_events) setEvents(refreshed.heuristic_events);
  }

  async function handleDeleteCurrent() {
    if (!detail) return;
    if (
      typeof window !== "undefined" &&
      !window.confirm(`Delete Video Inspection #${detail.inspection.id} permanently?`)
    ) {
      return;
    }
    try {
      await deleteInspection(detail.inspection.id);
      setDetail(null);
      setMetrics(null);
      setEvents([]);
      setHistory(await listInspections("video", 30));
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Delete failed.");
    }
  }

  async function handleRunVlm() {
    if (!detail) return;
    setRunningVlm(true);
    setErrorMsg(null);
    try {
      await runVlmVerification(detail.inspection.id);
      const refreshed = await getInspectionDetail(detail.inspection.id);
      setDetail(refreshed);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Visual second opinion failed."
      );
    } finally {
      setRunningVlm(false);
    }
  }

  async function handleGeneratePlaybook() {
    if (!detail) return;
    setRunningPlaybook(true);
    setErrorMsg(null);
    try {
      await generateInspectionPlaybook(detail.inspection.id);
      const refreshed = await getInspectionDetail(detail.inspection.id);
      setDetail(refreshed);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Playbook generation failed."
      );
    } finally {
      setRunningPlaybook(false);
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
      setHistory(await listInspections("video", 30));
      setNoteStatus("Inspection note saved to SQLite.");
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Failed to save inspection note."
      );
    } finally {
      setSavingNote(false);
    }
  }

  const weightsReady = health?.weights_ready ?? false;
  const selectedPred =
    detail?.predictions.find((p) => p.id === selectedPredId) ??
    detail?.predictions[0] ??
    null;

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-[var(--text-primary)]">
            Road Video Inspection
          </h1>
          <p className="mt-0.5 text-sm text-[var(--text-secondary)]">
            Scan road dashcam footage frame-by-frame to review damage along a corridor
          </p>
        </div>
        {health && (
          <Badge variant={weightsReady ? "success" : "warning"}>
            {weightsReady
              ? "Video Scanner Ready"
              : "Detection Unavailable — model weights missing"}
          </Badge>
        )}
      </div>

      {!loadingInit && health && !weightsReady && (
        <Card className="border-[#f59e0b]/40">
          <CardContent className="flex items-start gap-3 p-4">
            <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-[var(--accent-text)]" aria-hidden="true" />
            <div className="text-xs text-[var(--text-secondary)]">
              <p className="font-semibold text-[var(--text-primary)]">
                Video inference is unavailable until{" "}
                <span className="font-mono">models/best.pt</span> exists.
              </p>
              <p className="mt-1">
                Train YOLO11n on Kaggle GPU using{" "}
                <span className="font-mono">
                  notebooks/train_yolo11n_kaggle.ipynb
                </span>
                . Existing saved video inspections can still be reopened and
                verified below.
              </p>
            </div>
          </CardContent>
        </Card>
      )}

      {errorMsg && (
        <Card className="border-[#ef4444]/40">
          <CardContent className="flex items-center gap-2.5 p-4 text-xs text-red-600 dark:text-[#f87171]" role="alert">
            <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{errorMsg}</span>
          </CardContent>
        </Card>
      )}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Video className="h-4 w-4 text-[var(--accent-text)]" aria-hidden="true" />
              Upload Road Video Clip
            </CardTitle>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleRunVideo} className="space-y-4">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                <div>
                  <label
                    htmlFor="road-video-file"
                    className="mb-1.5 block text-xs font-medium text-[var(--text-secondary)]"
                  >
                    Video ({ALLOWED_VIDEO_EXTENSIONS.join(", ")}, max 200 MB)
                  </label>
                  <input
                    id="road-video-file"
                    type="file"
                    accept={ALLOWED_VIDEO_EXTENSIONS.join(",")}
                    disabled={!weightsReady || processing}
                    onChange={(e) =>
                      handleFileChange(e.target.files?.[0] ?? null)
                    }
                    className="block w-full rounded-md border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3 py-2 text-xs text-[var(--text-primary)] file:mr-3 file:rounded file:border-0 file:bg-[var(--bg-elevated)] file:px-2.5 file:py-1 file:text-xs file:font-medium file:text-[var(--text-primary)] disabled:cursor-not-allowed disabled:opacity-50"
                  />
                </div>
                <div>
                  <label
                    htmlFor="sample-interval-select"
                    className="mb-1.5 block text-xs font-medium text-[var(--text-secondary)]"
                  >
                    Sample interval (seconds)
                  </label>
                  <select
                    id="sample-interval-select"
                    value={sampleInterval}
                    disabled={!weightsReady || processing}
                    onChange={(e) => setSampleInterval(Number(e.target.value))}
                    className="w-full rounded-md border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3 py-2 text-xs text-[var(--text-primary)] disabled:opacity-50"
                  >
                    <option value={0.25}>0.25 s (dense)</option>
                    <option value={0.5}>0.50 s (recommended)</option>
                    <option value={1.0}>1.00 s (fast)</option>
                    <option value={2.0}>2.00 s (coarse)</option>
                  </select>
                </div>
                <div>
                  <label
                    htmlFor="video-inspector-note"
                    className="mb-1.5 block text-xs font-medium text-[var(--text-secondary)]"
                  >
                    Inspector note (optional)
                  </label>
                  <input
                    id="video-inspector-note"
                    name="inspector_note"
                    type="text"
                    maxLength={1000}
                    value={uploadNote}
                    disabled={!weightsReady || processing}
                    onChange={(e) => setUploadNote(e.target.value)}
                    placeholder="e.g., Ward 14 dashcam clip"
                    className="w-full rounded-md border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3 py-2 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] disabled:opacity-50"
                  />
                </div>
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                <input
                  id="vid-corridor-id"
                  name="corridor_id"
                  type="text"
                  value={corridorId}
                  disabled={!weightsReady || processing}
                  onChange={(e) => setCorridorId(e.target.value)}
                  placeholder="Corridor (e.g., NH-48)"
                  aria-label="Corridor ID"
                  className="min-w-0 rounded-md border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3 py-2 text-xs text-[var(--text-primary)]"
                />
                <input
                  id="vid-chainage"
                  name="chainage"
                  type="text"
                  value={chainage}
                  disabled={!weightsReady || processing}
                  onChange={(e) => setChainage(e.target.value)}
                  placeholder="Chainage (KM 12+400)"
                  aria-label="Chainage"
                  className="min-w-0 rounded-md border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3 py-2 text-xs text-[var(--text-primary)]"
                />
                <input
                  id="vid-inspector-name"
                  name="inspector_name"
                  type="text"
                  value={inspectorName}
                  disabled={!weightsReady || processing}
                  onChange={(e) => setInspectorName(e.target.value)}
                  placeholder="Inspector name"
                  aria-label="Inspector name"
                  className="min-w-0 rounded-md border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3 py-2 text-xs text-[var(--text-primary)]"
                />
                <select
                  id="vid-surface-condition"
                  name="surface_condition"
                  value={surfaceCondition}
                  disabled={!weightsReady || processing}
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
                  id="vid-triage-priority"
                  name="triage_priority"
                  value={triagePriority}
                  disabled={!weightsReady || processing}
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
              <div className="flex flex-wrap items-center justify-between gap-4 rounded-md border border-[var(--border-strong)] bg-[var(--bg-elevated)]/70 px-3 py-2">
                <label
                  htmlFor="video-conf-threshold"
                  className="text-xs font-medium text-[var(--text-secondary)]"
                >
                  Detection sensitivity:{" "}
                  <span className="font-mono text-[var(--accent-text)] tabular-nums">
                    {confThreshold.toFixed(2)}
                  </span>
                </label>
                <input
                  id="video-conf-threshold"
                  name="conf_threshold"
                  type="range"
                  min={0.1}
                  max={0.85}
                  step={0.05}
                  value={confThreshold}
                  disabled={!weightsReady || processing}
                  onChange={(e) => setConfThreshold(Number(e.target.value))}
                  className="h-1.5 w-44 cursor-pointer accent-[#fbbf24] disabled:opacity-50"
                />
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <Button
                  type="submit"
                  disabled={!weightsReady || !selectedFile || processing}
                >
                  {processing ? (
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  ) : (
                    <Upload className="h-4 w-4" aria-hidden="true" />
                  )}
                  {processing
                    ? "Sampling frames incrementally..."
                    : "Process Video"}
                </Button>
                {processing && (
                  <span className="text-xs text-[var(--text-secondary)]" role="status">
                    Processing frames one-by-one on CPU without buffering the
                    full video in RAM.
                  </span>
                )}
              </div>
            </form>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Reopen Saved Video Inspection</CardTitle>
          </CardHeader>
          <CardContent>
            {history.length === 0 ? (
              <p className="text-xs text-[var(--text-secondary)]">
                No saved video inspections in SQLite yet.
              </p>
            ) : (
              <select
                id="saved-video-select"
                name="saved_video_id"
                aria-label="Select saved video inspection"
                value={detail?.inspection.id ?? ""}
                onChange={(e) => void handleSelectHistory(e.target.value)}
                className="w-full rounded-md border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3 py-2 text-xs text-[var(--text-primary)]"
              >
                <option value="">Choose a video inspection...</option>
                {history.map((item) => (
                  <option key={item.id} value={item.id}>
                    #{item.id} · {item.media_ref} ({item.created_at.slice(0, 10)})
                  </option>
                ))}
              </select>
            )}
          </CardContent>
        </Card>
      </div>

      {metrics && (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-6">
          {[
            ["Duration", metrics.duration_sec !== null ? `${metrics.duration_sec}s` : "—"],
            ["Resolution", `${metrics.width}×${metrics.height}`],
            ["Sampled Frames", `${metrics.sampled_frames} / ${metrics.total_frames_read}`],
            ["Elapsed", `${metrics.elapsed_sec}s`],
            ["Effective FPS", `${metrics.effective_processed_fps}`],
            ["Peak RSS", `${metrics.peak_rss_mb} MB`],
          ].map(([k, v]) => (
            <Card key={k}>
              <CardContent className="p-3">
                <div className="text-[11px] text-[var(--text-secondary)]">{k}</div>
                <div className="mt-1 font-mono text-sm font-semibold text-[var(--text-primary)] tabular-nums">
                  {v}
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      {detail ? (
        <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
          <div className="space-y-6 xl:col-span-7">
            <Card>
              <CardHeader>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <CardTitle>
                    Video Player — Inspection #{detail.inspection.id}
                  </CardTitle>
                  <div className="flex flex-wrap items-center gap-2">
                    {detail.quality?.status && (
                      <Badge
                        variant={
                          detail.quality.status === "good"
                            ? "success"
                            : detail.quality.status === "caution"
                              ? "warning"
                              : "danger"
                        }
                      >
                        Quality: {String(detail.quality.status).toUpperCase()}
                      </Badge>
                    )}
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      onClick={() => void handleDeleteCurrent()}
                      aria-label="Delete inspection"
                    >
                      <Trash2 className="h-3.5 w-3.5 text-red-600 dark:text-[#f87171]" aria-hidden="true" />
                      Delete
                    </Button>
                  </div>
                </div>
              </CardHeader>
              <CardContent className="space-y-4">
                <SyncedVideoPlayer
                  videoRef={videoRef}
                  src={getSourceMediaUrl(detail.inspection.id)}
                  predictions={detail.predictions}
                  selectedPredId={selectedPredId}
                  sampleIntervalSec={metrics?.sample_interval_sec ?? sampleInterval}
                  videoError={videoError}
                  onVideoError={setVideoError}
                />
                {metrics?.quality_warnings && metrics.quality_warnings.length > 0 && (
                  <div className="rounded-md border border-[#f59e0b]/40 bg-[#f59e0b]/10 p-3 text-xs text-[var(--accent-text)]">
                    <div className="font-semibold">Frame Quality Advisory</div>
                    {metrics.quality_warnings.map((w, i) => (
                      <div key={i}>• {w}</div>
                    ))}
                  </div>
                )}
                {selectedPred?.evidence_ref && (
                  <div className="space-y-1.5">
                    <div className="text-xs font-medium text-[var(--text-secondary)]">
                      Sampled Frame Evidence (Prediction #{selectedPred.id} at{" "}
                      <span className="font-mono">
                        {formatTimestampSec(selectedPred.timestamp_sec)}
                      </span>
                      )
                    </div>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={getEvidenceMediaUrl(
                        detail.inspection.id,
                        selectedPred.evidence_ref
                      )}
                      alt={`Sampled frame evidence for prediction #${selectedPred.id}`}
                      className="max-h-72 w-full rounded-md border border-[var(--border-strong)] bg-[var(--bg-elevated)] object-contain"
                    />
                  </div>
                )}
              </CardContent>
            </Card>

            <VideoTimeline
              predictions={detail.predictions}
              events={events}
              onSeekTimestamp={(sec) => seekTo(sec)}
            />

            <Card>
              <CardHeader>
                <CardTitle>Opt-In Visual Second Opinion & Playbook</CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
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
                    {runningVlm ? "Analyzing frame..." : "VLM Second Opinion (Peak Frame)"}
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
                    {runningPlaybook ? "Generating..." : "Generate Maintenance Playbook"}
                  </Button>
                  <Link
                    href={`/guidance?inspectionId=${detail.inspection.id}`}
                    className="text-xs text-[var(--accent-text)] hover:underline"
                  >
                    Open in Maintenance AI -&gt;
                  </Link>
                </div>
                {detail.latest_vlm && (
                  <div className="rounded-md border border-[#fbbf24]/30 bg-[var(--bg-elevated)] p-3 text-xs text-[var(--text-primary)]">
                    <div className="font-semibold text-[var(--text-primary)]">
                      Visual Cue ({detail.latest_vlm.provider_used})
                    </div>
                    <p className="mt-1">{detail.latest_vlm.surface_assessment}</p>
                  </div>
                )}
                {detail.guidance_history[0] && (
                  <div className="rounded-md border border-[var(--border-strong)] bg-[var(--bg-elevated)] p-3 text-xs">
                    <div className="font-semibold text-[var(--text-primary)]">Latest Playbook</div>
                    <FormattedRagAnswer text={detail.guidance_history[0].answer} />
                  </div>
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>Inspector Notes</CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                <textarea
                  id="video-inspection-notes"
                  name="video_inspection_notes"
                  rows={2}
                  maxLength={1000}
                  aria-label="Inspection notes"
                  value={inspectionNote}
                  onChange={(e) => setInspectionNote(e.target.value)}
                  className="w-full rounded-md border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3 py-2 text-xs text-[var(--text-primary)]"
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
                    {savingNote ? "Saving..." : "Save inspection"}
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
              onSelectPrediction={handleSelectPrediction}
              onSaveReview={handleSaveReview}
              onDeletePrediction={handleDeletePrediction}
              onBulkReview={handleBulkReview}
            />
          </div>

          {detail.work_plan && (
            <div className="xl:col-span-12">
              <MunicipalWorkPlanCard
                detail={detail}
                onUpdated={(next) => applyDetail(next, next.inference_meta?.video_metrics ?? metrics, next.heuristic_events ?? events)}
              />
            </div>
          )}
        </div>
      ) : (
        <Card>
          <CardContent className="p-8 text-center">
            <p className="text-sm font-medium text-[var(--text-primary)]">
              No video inspection active
            </p>
            <p className="mt-1 text-xs text-[var(--text-secondary)]">
              {weightsReady
                ? "Upload a short clip above or reopen a saved video inspection to review timestamped predictions."
                : "Once models/best.pt is added, upload a short road clip to sample frames and review detections."}
            </p>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
