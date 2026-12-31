"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  ArrowLeft,
  BookOpen,
  BookOpenCheck,
  Download,
  Loader2,
  Save,
  Sparkles,
  Trash2,
} from "lucide-react";
import {
  addManualObservation,
  bulkUpdateDetectionReviews,
  deleteDetection,
  deleteInspection,
  deleteManualObservation,
  generateInspectionPlaybook,
  getAuthMe,
  getEvidenceMediaUrl,
  getInspectionDetail,
  getReportDownloadUrl,
  getSourceMediaUrl,
  runVlmVerification,
  updateDetectionReview,
  updateInspectionNote,
} from "@/lib/api";
import { DAMAGE_CLASS_DESCRIPTIONS } from "@/lib/vision-helpers";
import type { InspectionDetail, ReviewStatus } from "@/types/api";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { FormattedRagAnswer } from "@/components/rag/FormattedRagAnswer";
import { RagPagePreviewModal } from "@/components/rag/RagPagePreviewModal";
import { BoundingBoxCanvas } from "@/components/vision/BoundingBoxCanvas";
import { DetectionReviewPanel } from "@/components/vision/DetectionReviewPanel";
import { MunicipalWorkPlanCard } from "@/components/inspections/MunicipalWorkPlanCard";
import { SyncedVideoPlayer } from "@/components/vision/SyncedVideoPlayer";
import { VideoTimeline } from "@/components/vision/VideoTimeline";

export function InspectionDetailClient({
  inspectionId,
}: {
  inspectionId: number;
}) {
  const router = useRouter();
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [detail, setDetail] = useState<InspectionDetail | null>(null);
  const [viewerRole, setViewerRole] = useState<string>("municipal_officer");
  const [selectedPredId, setSelectedPredId] = useState<number | null>(null);
  const [noteDraft, setNoteDraft] = useState("");
  const [corridorDraft, setCorridorDraft] = useState("");
  const [chainageDraft, setChainageDraft] = useState("");
  const [surfaceDraft, setSurfaceDraft] = useState("");
  const [triageDraft, setTriageDraft] = useState("");
  const [pendingManualBox, setPendingManualBox] = useState<
    [number, number, number, number] | null
  >(null);
  const [manualClass, setManualClass] = useState("D40");
  const [manualNote, setManualNote] = useState("");

  const [loading, setLoading] = useState(true);
  const [savingNote, setSavingNote] = useState(false);
  const [runningVlm, setRunningVlm] = useState(false);
  const [runningPlaybook, setRunningPlaybook] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [noteMsg, setNoteMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [videoError, setVideoError] = useState<string | null>(null);
  const [pagePreview, setPagePreview] = useState<{
    sourceId: string;
    pageNumber: number;
    snippet?: string | null;
  } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    setVideoError(null);
    try {
      const [me, data] = await Promise.all([
        getAuthMe().catch(() => ({ authenticated: false, user: null })),
        getInspectionDetail(inspectionId),
      ]);
      setViewerRole(me.user?.role ?? "municipal_officer");
      setDetail(data);
      setNoteDraft(data.inspection.inspector_note ?? "");
      setCorridorDraft(data.inspection.corridor_id ?? "");
      setChainageDraft(data.inspection.chainage ?? "");
      setSurfaceDraft(data.inspection.surface_condition ?? "");
      setTriageDraft(data.inspection.triage_priority ?? "");
      setSelectedPredId(data.predictions[0]?.id ?? null);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Failed to load inspection detail."
      );
    } finally {
      setLoading(false);
    }
  }, [inspectionId]);

  useEffect(() => {
    void load();
  }, [load]);

  async function handleSaveReview(
    predictionId: number,
    status: ReviewStatus,
    note: string,
    correctedClassName?: string | null
  ) {
    await updateDetectionReview(
      inspectionId,
      predictionId,
      status,
      note,
      correctedClassName
    );
    const refreshed = await getInspectionDetail(inspectionId);
    setDetail(refreshed);
  }

  async function handleDeletePrediction(predictionId: number) {
    await deleteDetection(inspectionId, predictionId);
    const refreshed = await getInspectionDetail(inspectionId);
    setDetail(refreshed);
    if (selectedPredId === predictionId) {
      setSelectedPredId(refreshed.predictions[0]?.id ?? null);
    }
  }

  async function handleSaveManualBox() {
    if (!pendingManualBox) return;
    setErrorMsg(null);
    try {
      await addManualObservation(
        inspectionId,
        manualClass,
        pendingManualBox,
        manualNote
      );
      const refreshed = await getInspectionDetail(inspectionId);
      setDetail(refreshed);
      setPendingManualBox(null);
      setManualNote("");
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Failed to save manual observation."
      );
    }
  }

  async function handleSaveNote() {
    setSavingNote(true);
    setNoteMsg(null);
    setErrorMsg(null);
    try {
      await updateInspectionNote(inspectionId, noteDraft, {
        corridor_id: corridorDraft,
        chainage: chainageDraft,
        surface_condition: surfaceDraft,
        triage_priority: triageDraft,
      });
      const refreshed = await getInspectionDetail(inspectionId);
      setDetail(refreshed);
      setNoteMsg("Inspection metadata & note updated.");
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Failed to update inspection note."
      );
    } finally {
      setSavingNote(false);
    }
  }

  async function handleBulkReview(
    status: ReviewStatus,
    opts?: { minConfidence?: number; maxConfidence?: number; predictionIds?: number[] }
  ) {
    await bulkUpdateDetectionReviews(inspectionId, status, opts);
    const refreshed = await getInspectionDetail(inspectionId);
    setDetail(refreshed);
  }

  async function handleDeleteManualObs(obsId: number) {
    try {
      await deleteManualObservation(inspectionId, obsId);
      const refreshed = await getInspectionDetail(inspectionId);
      setDetail(refreshed);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Failed to remove manual observation."
      );
    }
  }

  async function handleDeleteInspection() {
    if (
      typeof window !== "undefined" &&
      !window.confirm(`Delete Inspection #${inspectionId} and its media permanently?`)
    ) {
      return;
    }
    setDeleting(true);
    try {
      await deleteInspection(inspectionId);
      router.push("/inspections");
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Delete failed.");
      setDeleting(false);
    }
  }

  async function handleRunVlm() {
    setRunningVlm(true);
    setErrorMsg(null);
    try {
      await runVlmVerification(inspectionId);
      const refreshed = await getInspectionDetail(inspectionId);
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
    setRunningPlaybook(true);
    setErrorMsg(null);
    try {
      await generateInspectionPlaybook(inspectionId);
      const refreshed = await getInspectionDetail(inspectionId);
      setDetail(refreshed);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Playbook generation failed."
      );
    } finally {
      setRunningPlaybook(false);
    }
  }

  function seekVideo(sec: number) {
    if (videoRef.current) {
      videoRef.current.currentTime = Math.max(0, sec);
    }
  }

  if (loading) {
    return (
      <div className="space-y-4" role="status" aria-busy="true">
        <Skeleton className="h-10 w-64" />
        <Skeleton className="h-80 w-full" />
      </div>
    );
  }

  if (errorMsg && !detail) {
    return (
      <Card className="border-[#ef4444]/40">
        <CardContent className="space-y-3 p-5">
          <div className="flex items-center gap-2 text-sm text-red-600 dark:text-[#f87171]">
            <AlertTriangle className="h-4 w-4" aria-hidden="true" />
            <span>{errorMsg}</span>
          </div>
          <Link
            href="/inspections"
            className="inline-flex items-center gap-1.5 text-xs text-[var(--accent-text)] hover:underline"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            Back to inspections
          </Link>
        </CardContent>
      </Card>
    );
  }

  if (!detail) return null;

  const isCrewView = viewerRole === "field_crew";
  const isVideo = detail.inspection.media_type === "video";
  const selectedPred =
    detail.predictions.find((p) => p.id === selectedPredId) ??
    detail.predictions[0] ??
    null;
  const firstImageEvidence =
    detail.predictions.find((p) => p.evidence_ref)?.evidence_ref ?? null;

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <Link
            href={isCrewView ? "/crew" : "/inspections"}
            className="mb-1 inline-flex items-center gap-1 text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            {isCrewView ? "Back to Assigned Jobs" : "Inspections"}
          </Link>
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="text-xl font-semibold tracking-tight text-[var(--text-primary)]">
              {isCrewView
                ? `Work Order Reference #${detail.inspection.id}`
                : `Inspection #${detail.inspection.id}`}
            </h1>
            <Badge variant="info">{detail.inspection.media_type}</Badge>
            {isCrewView && <Badge variant="warning">Field Crew Read-Only</Badge>}
            <span className="font-mono text-xs text-[var(--text-secondary)]">
              {detail.inspection.media_ref}
            </span>
          </div>
        </div>

        {!isCrewView && (
          <div className="flex flex-wrap items-center gap-2 shrink-0">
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
              {runningVlm ? "Analyzing..." : "Visual Opinion"}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="secondary"
              disabled={runningPlaybook}
              onClick={() => void handleGeneratePlaybook()}
            >
              {runningPlaybook ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <BookOpenCheck className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              {runningPlaybook ? "Generating..." : "Playbook"}
            </Button>
            <a
              href={getReportDownloadUrl(inspectionId, "csv")}
              className="inline-flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-2.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-inset)]"
            >
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              CSV
            </a>
            <a
              href={getReportDownloadUrl(inspectionId, "json")}
              className="inline-flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-2.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-inset)]"
            >
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              JSON
            </a>
            <a
              href={getReportDownloadUrl(inspectionId, "pdf")}
              className="inline-flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md bg-[#f59e0b] px-3 text-xs font-medium text-[#0c0d0f] hover:bg-[#fbbf24]"
            >
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              PDF
            </a>
            <Button
              type="button"
              size="sm"
              variant="secondary"
              disabled={deleting}
              onClick={() => void handleDeleteInspection()}
              aria-label="Delete inspection"
            >
              <Trash2 className="h-3.5 w-3.5 text-red-600 dark:text-[#f87171]" aria-hidden="true" />
            </Button>
          </div>
        )}
      </div>

      {errorMsg && (
        <Card className="border-[#ef4444]/40">
          <CardContent className="flex items-center gap-2 p-3 text-xs text-red-600 dark:text-[#f87171]" role="alert">
            <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{errorMsg}</span>
          </CardContent>
        </Card>
      )}

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
        <div className="space-y-6 xl:col-span-7">
          <Card>
            <CardHeader>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <CardTitle>Annotated Media & Evidence</CardTitle>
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
              </div>
            </CardHeader>
            <CardContent className="space-y-4">
              {isVideo ? (
                <>
                  <SyncedVideoPlayer
                    videoRef={videoRef}
                    src={getSourceMediaUrl(inspectionId)}
                    predictions={detail.predictions}
                    selectedPredId={selectedPredId}
                    sampleIntervalSec={
                      detail.inference_meta?.video_metrics?.sample_interval_sec ?? 0.5
                    }
                    videoError={videoError}
                    onVideoError={setVideoError}
                  />
                  {selectedPred?.evidence_ref && (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={getEvidenceMediaUrl(
                        inspectionId,
                        selectedPred.evidence_ref
                      )}
                      alt={`Frame evidence for prediction #${selectedPred.id}`}
                      className="max-h-72 w-full rounded-md border border-[var(--border-strong)] bg-[var(--bg-elevated)] object-contain"
                    />
                  )}
                </>
              ) : (
                <>
                  <BoundingBoxCanvas
                    sourceUrl={getSourceMediaUrl(inspectionId)}
                    evidenceUrl={
                      firstImageEvidence
                        ? getEvidenceMediaUrl(inspectionId, firstImageEvidence)
                        : null
                    }
                    predictions={detail.predictions}
                    manualObservations={detail.manual_observations ?? []}
                    selectedId={selectedPredId}
                    onSelectPrediction={setSelectedPredId}
                    onAddManualBox={isCrewView ? undefined : (bbox) => setPendingManualBox(bbox)}
                    altText={`Inspection #${inspectionId}`}
                  />
                  {pendingManualBox && !isCrewView && (
                    <div className="rounded-md border border-[#34d399]/50 bg-[var(--bg-elevated)] p-3 text-xs">
                      <div className="font-semibold text-emerald-700 dark:text-[#34d399]">
                        Add Missed Defect [{pendingManualBox.join(", ")}]
                      </div>
                      <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-3">
                        <select
                          value={manualClass}
                          onChange={(e) => setManualClass(e.target.value)}
                          className="rounded border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2 py-1.5 text-xs text-[var(--text-primary)]"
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
                          placeholder="Optional note..."
                          className="rounded border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2 py-1.5 text-xs text-[var(--text-primary)] sm:col-span-2"
                        />
                      </div>
                      <div className="mt-2 flex items-center gap-2">
                        <Button
                          type="button"
                          size="sm"
                          onClick={() => void handleSaveManualBox()}
                        >
                          Save Missed Defect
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
                </>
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
                      {!isCrewView && (
                        <button
                          type="button"
                          aria-label={`Delete manual observation ${m.id}`}
                          onClick={() => {
                            if (window.confirm(`Delete added defect M${m.id}?`)) {
                              void handleDeleteManualObs(m.id);
                            }
                          }}
                          className="text-[var(--text-secondary)] hover:text-red-600 dark:text-[#f87171]"
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>

          {isVideo && (
            <VideoTimeline
              predictions={detail.predictions}
              events={detail.heuristic_events ?? []}
              onSeekTimestamp={seekVideo}
            />
          )}

          {detail.exif?.has_exif && (
            <Card className="border-[var(--border-strong)]">
              <CardContent className="space-y-1 p-3.5 text-xs text-[var(--text-secondary)]">
                <div className="font-semibold text-[var(--text-primary)]">
                  Extracted Camera EXIF Telemetry (Stripped from Stored Media Copy)
                </div>
                <div className="flex flex-wrap gap-x-4 gap-y-1 font-mono text-[11px]">
                  {detail.exif.captured_at_exif && (
                    <span>Captured: {detail.exif.captured_at_exif}</span>
                  )}
                  {detail.exif.camera_make_model && (
                    <span>Device: {detail.exif.camera_make_model}</span>
                  )}
                  {detail.exif.approx_camera_lat !== null &&
                    detail.exif.approx_camera_lat !== undefined && (
                      <span>
                        Approx Camera Pos: {detail.exif.approx_camera_lat},{" "}
                        {detail.exif.approx_camera_lon}
                      </span>
                    )}
                </div>
                {detail.exif.gps_scope_note && (
                  <p className="text-[11px] text-[var(--accent-text)]">
                    {detail.exif.gps_scope_note}
                  </p>
                )}
              </CardContent>
            </Card>
          )}

          {detail.latest_vlm && (
            <Card>
              <CardHeader>
                <div className="flex items-center justify-between">
                  <CardTitle>Opt-In Visual Second Opinion</CardTitle>
                  <Badge variant="info">{detail.latest_vlm.provider_used}</Badge>
                </div>
              </CardHeader>
              <CardContent className="space-y-2 text-xs text-[var(--text-primary)]">
                <p>{detail.latest_vlm.surface_assessment}</p>
                {detail.latest_vlm.potential_missed_distresses.length > 0 && (
                  <p className="text-[var(--accent-text)]">
                    Potential missed cues:{" "}
                    {detail.latest_vlm.potential_missed_distresses.join("; ")}
                  </p>
                )}
                {detail.latest_vlm.suggested_rag_questions?.length > 0 && (
                  <div className="space-y-1 pt-1">
                    <div className="text-[11px] font-medium text-[var(--text-secondary)]">
                      Suggested Maintenance AI Follow-ups:
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {detail.latest_vlm.suggested_rag_questions.map((sq, i) => (
                        <Link
                          key={i}
                          href={`/guidance?inspectionId=${detail.inspection.id}&q=${encodeURIComponent(sq)}`}
                          className="rounded border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-2 py-1 text-[11px] text-[var(--accent-text)] hover:border-[var(--accent-solid)]"
                        >
                          {sq}
                        </Link>
                      ))}
                    </div>
                  </div>
                )}
                <p className="text-[11px] text-[var(--text-muted)]">
                  {detail.latest_vlm.advisory_notice}
                </p>
              </CardContent>
            </Card>
          )}

          {!isCrewView && (
            <Card>
              <CardHeader>
                <CardTitle>Field Metadata & Inspector Notes</CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <input
                    id="detail-corridor-id"
                    name="corridor_id"
                    type="text"
                    value={corridorDraft}
                    onChange={(e) => setCorridorDraft(e.target.value)}
                    placeholder="Corridor (e.g., NH-48)"
                    aria-label="Corridor ID"
                    className="min-w-0 rounded-md border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
                  />
                  <input
                    id="detail-chainage"
                    name="chainage"
                    type="text"
                    value={chainageDraft}
                    onChange={(e) => setChainageDraft(e.target.value)}
                    placeholder="Chainage (e.g., KM 12+400)"
                    aria-label="Chainage"
                    className="min-w-0 rounded-md border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
                  />
                  <select
                    id="detail-surface"
                    name="surface_condition"
                    value={surfaceDraft}
                    onChange={(e) => setSurfaceDraft(e.target.value)}
                    aria-label="Surface condition"
                    className="min-w-0 rounded-md border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
                  >
                    <option value="">Surface condition...</option>
                    <option value="dry">Dry</option>
                    <option value="wet">Wet / damp</option>
                    <option value="shadowed">Heavy shadow</option>
                    <option value="patched">Previously patched</option>
                  </select>
                  <select
                    id="detail-triage"
                    name="triage_priority"
                    value={triageDraft}
                    onChange={(e) => setTriageDraft(e.target.value)}
                    aria-label="Crew triage priority"
                    className="min-w-0 rounded-md border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
                  >
                    <option value="">Triage queue...</option>
                    <option value="Immediate Safety Hazard">Immediate Safety Hazard</option>
                    <option value="Scheduled Patching">Scheduled Patching</option>
                    <option value="Monitor">Monitor</option>
                    <option value="Resolved">Resolved</option>
                  </select>
                </div>
                <textarea
                  id="inspection-notes"
                  name="inspection_notes"
                  rows={2}
                  maxLength={1000}
                  aria-label="Inspection notes"
                  value={noteDraft}
                  onChange={(e) => setNoteDraft(e.target.value)}
                  className="w-full rounded-md border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3 py-2 text-xs text-[var(--text-primary)]"
                />
                <div className="flex items-center gap-3">
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    disabled={savingNote}
                    onClick={() => void handleSaveNote()}
                  >
                    <Save className="h-3.5 w-3.5" aria-hidden="true" />
                    {savingNote ? "Saving..." : "Save field metadata & note"}
                  </Button>
                  {noteMsg && (
                    <span className="text-xs text-emerald-700 dark:text-[#34d399]" role="status">
                      {noteMsg}
                    </span>
                  )}
                </div>
              </CardContent>
            </Card>
          )}

          {!isCrewView && (
            <Card>
              <CardHeader>
                <div className="flex items-center justify-between gap-2">
                  <CardTitle>
                    Linked Repair Recommendations ({detail.guidance_history.length})
                  </CardTitle>
                  <Link
                    href={`/guidance?inspectionId=${detail.inspection.id}`}
                    className="text-xs text-[var(--accent-text)] hover:underline"
                  >
                    Open in Repair Guide -&gt;
                  </Link>
                </div>
              </CardHeader>
              <CardContent className="space-y-3">
                {detail.guidance_history.length === 0 ? (
                  <p className="text-xs text-[var(--text-secondary)]">
                    No repair recommendations saved for this ticket yet. Generate a playbook above or open the Repair Guide.
                  </p>
                ) : (
                  detail.guidance_history.map((g) => (
                    <div
                      key={g.id}
                      className="rounded-md border border-[var(--border-strong)] bg-[var(--bg-elevated)] p-3.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-[var(--text-primary)]">
                          {g.question}
                        </span>
                        <Badge variant={g.abstained ? "warning" : "success"}>
                          {g.abstained ? "Abstained" : "Grounded"}
                        </Badge>
                      </div>
                      <FormattedRagAnswer text={g.answer} showCopy={true} />
                      {g.citations && g.citations.length > 0 && (
                        <div className="mt-2.5 flex flex-wrap gap-1.5 border-t border-[var(--border-strong)] pt-2">
                          {g.citations.map((c, ci) =>
                            c.source_id ? (
                              <button
                                key={ci}
                                type="button"
                                onClick={() =>
                                  setPagePreview({
                                    sourceId: c.source_id!,
                                    pageNumber: c.page_number ?? 1,
                                    snippet: c.snippet ?? c.full_text ?? null,
                                  })
                                }
                                className="inline-flex items-center gap-1 rounded border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2 py-0.5 text-[10px] text-[var(--accent-text)] hover:border-[var(--accent-solid)]"
                              >
                                <BookOpen className="h-2.5 w-2.5" aria-hidden="true" />
                                {c.evidence_tag ?? `E${ci + 1}`}: {c.source_id} p.{c.page_number ?? 1}
                              </button>
                            ) : null
                          )}
                        </div>
                      )}
                    </div>
                  ))
                )}
              </CardContent>
            </Card>
          )}
        </div>

        <div className="xl:col-span-5">
          {isCrewView ? (
            <Card>
              <CardHeader>
                <CardTitle>Reported Defects Summary ({detail.predictions.length})</CardTitle>
              </CardHeader>
              <CardContent className="space-y-2 text-xs">
                <p className="text-[var(--text-secondary)]">
                  Reference bounding boxes flagged for field crew verification. Upload completed work proof from{" "}
                  <Link href="/crew" className="text-[var(--accent-text)] hover:underline">
                    Assigned Jobs
                  </Link>
                  .
                </p>
                {detail.predictions.length === 0 ? (
                  <p className="text-[var(--text-muted)]">No AI defect boxes logged.</p>
                ) : (
                  <div className="max-h-[420px] space-y-1.5 overflow-y-auto pr-1">
                    {detail.predictions.map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => setSelectedPredId(p.id)}
                        className={`flex w-full items-center justify-between rounded border px-3 py-2 text-left transition-colors ${
                          selectedPredId === p.id
                            ? "border-[#fbbf24] bg-[var(--bg-elevated)]"
                            : "border-[var(--border-subtle)] bg-[var(--bg-elevated)] hover:border-[var(--border-strong)]"
                        }`}
                      >
                        <span className="font-mono text-[var(--text-primary)]">
                          #{p.id} {p.corrected_class_name || p.class_name} ·{" "}
                          {DAMAGE_CLASS_DESCRIPTIONS[p.corrected_class_name || p.class_name] ?? "Damage"}
                        </span>
                        <Badge variant={p.review_status === "confirmed" ? "success" : "neutral"}>
                          {p.review_status}
                        </Badge>
                      </button>
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>
          ) : (
            <DetectionReviewPanel
              predictions={detail.predictions}
              selectedId={selectedPredId}
              vlm={detail.latest_vlm}
              onSelectPrediction={(id) => {
                setSelectedPredId(id);
                const found = detail.predictions.find((p) => p.id === id);
                if (
                  isVideo &&
                  found?.timestamp_sec !== null &&
                  found?.timestamp_sec !== undefined
                ) {
                  seekVideo(found.timestamp_sec);
                }
              }}
              onSaveReview={handleSaveReview}
              onDeletePrediction={handleDeletePrediction}
              onBulkReview={handleBulkReview}
            />
          )}
        </div>

        <RagPagePreviewModal
          sourceId={pagePreview?.sourceId ?? null}
          pageNumber={pagePreview?.pageNumber}
          snippetHighlight={pagePreview?.snippet}
          onClose={() => setPagePreview(null)}
        />

        {detail.work_plan && (
          <div className="xl:col-span-12">
            <MunicipalWorkPlanCard
              detail={detail}
              readOnlyCrew={isCrewView}
              onUpdated={(next) => setDetail(next)}
            />
          </div>
        )}
      </div>
    </div>
  );
}
