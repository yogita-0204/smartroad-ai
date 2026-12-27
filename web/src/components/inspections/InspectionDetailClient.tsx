"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  ArrowLeft,
  BookOpenCheck,
  Download,
  Loader2,
  Save,
  Sparkles,
} from "lucide-react";
import {
  addManualObservation,
  generateInspectionPlaybook,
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
import { BoundingBoxCanvas } from "@/components/vision/BoundingBoxCanvas";
import { DetectionReviewPanel } from "@/components/vision/DetectionReviewPanel";
import { SyncedVideoPlayer } from "@/components/vision/SyncedVideoPlayer";
import { VideoTimeline } from "@/components/vision/VideoTimeline";

export function InspectionDetailClient({
  inspectionId,
}: {
  inspectionId: number;
}) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [detail, setDetail] = useState<InspectionDetail | null>(null);
  const [selectedPredId, setSelectedPredId] = useState<number | null>(null);
  const [noteDraft, setNoteDraft] = useState("");
  const [pendingManualBox, setPendingManualBox] = useState<
    [number, number, number, number] | null
  >(null);
  const [manualClass, setManualClass] = useState("D40");
  const [manualNote, setManualNote] = useState("");

  const [loading, setLoading] = useState(true);
  const [savingNote, setSavingNote] = useState(false);
  const [runningVlm, setRunningVlm] = useState(false);
  const [runningPlaybook, setRunningPlaybook] = useState(false);
  const [noteMsg, setNoteMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [videoError, setVideoError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    setVideoError(null);
    try {
      const data = await getInspectionDetail(inspectionId);
      setDetail(data);
      setNoteDraft(data.inspection.inspector_note ?? "");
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
      await updateInspectionNote(inspectionId, noteDraft);
      const refreshed = await getInspectionDetail(inspectionId);
      setDetail(refreshed);
      setNoteMsg("Inspection note updated.");
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Failed to update inspection note."
      );
    } finally {
      setSavingNote(false);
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
          <div className="flex items-center gap-2 text-sm text-[#f87171]">
            <AlertTriangle className="h-4 w-4" aria-hidden="true" />
            <span>{errorMsg}</span>
          </div>
          <Link
            href="/inspections"
            className="inline-flex items-center gap-1.5 text-xs text-[#38bdf8] hover:underline"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            Back to inspections
          </Link>
        </CardContent>
      </Card>
    );
  }

  if (!detail) return null;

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
            href="/inspections"
            className="mb-1 inline-flex items-center gap-1 text-xs text-[#94a3b8] hover:text-[#f1f5f9]"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            Inspections
          </Link>
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="text-xl font-semibold tracking-tight text-[#f1f5f9]">
              Inspection #{detail.inspection.id}
            </h1>
            <Badge variant="info">{detail.inspection.media_type}</Badge>
            <span className="font-mono text-xs text-[#94a3b8]">
              {detail.inspection.media_ref}
            </span>
          </div>
        </div>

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
            {runningVlm ? "Analyzing..." : "AI Visual Second Opinion"}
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
            {runningPlaybook ? "Generating..." : "Generate Playbook"}
          </Button>
          <a
            href={getReportDownloadUrl(inspectionId, "csv")}
            className="inline-flex h-8 items-center gap-1.5 rounded-md border border-[#22324a] bg-[#172334] px-3 text-xs font-medium text-[#f1f5f9] hover:bg-[#1e2d44]"
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            Export CSV
          </a>
          <a
            href={getReportDownloadUrl(inspectionId, "pdf")}
            className="inline-flex h-8 items-center gap-1.5 rounded-md bg-[#38bdf8] px-3 text-xs font-medium text-[#0b111b] hover:bg-[#7dd3fc]"
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            Export PDF
          </a>
        </div>
      </div>

      {errorMsg && (
        <Card className="border-[#ef4444]/40">
          <CardContent className="flex items-center gap-2 p-3 text-xs text-[#f87171]" role="alert">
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
                      className="max-h-72 w-full rounded-md border border-[#22324a] bg-[#0b111b] object-contain"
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
                    onAddManualBox={(bbox) => setPendingManualBox(bbox)}
                    altText={`Inspection #${inspectionId}`}
                  />
                  {pendingManualBox && (
                    <div className="rounded-md border border-[#34d399]/50 bg-[#0b111b] p-3 text-xs">
                      <div className="font-semibold text-[#34d399]">
                        Add Missed Defect [{pendingManualBox.join(", ")}]
                      </div>
                      <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-3">
                        <select
                          value={manualClass}
                          onChange={(e) => setManualClass(e.target.value)}
                          className="rounded border border-[#22324a] bg-[#111a28] px-2 py-1.5 text-xs text-[#f1f5f9]"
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
                          className="rounded border border-[#22324a] bg-[#111a28] px-2 py-1.5 text-xs text-[#f1f5f9] sm:col-span-2"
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
            </CardContent>
          </Card>

          {isVideo && (
            <VideoTimeline
              predictions={detail.predictions}
              events={detail.heuristic_events ?? []}
              onSeekTimestamp={seekVideo}
            />
          )}

          {detail.latest_vlm && (
            <Card>
              <CardHeader>
                <div className="flex items-center justify-between">
                  <CardTitle>Opt-In Visual Second Opinion</CardTitle>
                  <Badge variant="info">{detail.latest_vlm.provider_used}</Badge>
                </div>
              </CardHeader>
              <CardContent className="space-y-2 text-xs text-[#cbd5e1]">
                <p>{detail.latest_vlm.surface_assessment}</p>
                {detail.latest_vlm.potential_missed_distresses.length > 0 && (
                  <p className="text-[#fbbf24]">
                    Potential missed cues:{" "}
                    {detail.latest_vlm.potential_missed_distresses.join("; ")}
                  </p>
                )}
                <p className="text-[11px] text-[#64748b]">
                  {detail.latest_vlm.advisory_notice}
                </p>
              </CardContent>
            </Card>
          )}

          <Card>
            <CardHeader>
              <CardTitle>Inspector Notes</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              <textarea
                id="inspection-notes"
                name="inspection_notes"
                rows={2}
                maxLength={1000}
                aria-label="Inspection notes"
                value={noteDraft}
                onChange={(e) => setNoteDraft(e.target.value)}
                className="w-full rounded-md border border-[#22324a] bg-[#0b111b] px-3 py-2 text-xs text-[#f1f5f9]"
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
                  {savingNote ? "Saving..." : "Save note"}
                </Button>
                {noteMsg && (
                  <span className="text-xs text-[#34d399]" role="status">
                    {noteMsg}
                  </span>
                )}
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <div className="flex items-center justify-between gap-2">
                <CardTitle>
                  Linked RAG Maintenance Guidance ({detail.guidance_history.length})
                </CardTitle>
                <Link
                  href={`/guidance?inspectionId=${detail.inspection.id}`}
                  className="text-xs text-[#38bdf8] hover:underline"
                >
                  Open in Maintenance AI -&gt;
                </Link>
              </div>
            </CardHeader>
            <CardContent className="space-y-3">
              {detail.guidance_history.length === 0 ? (
                <p className="text-xs text-[#94a3b8]">
                  No maintenance queries linked to this inspection yet. Click
                  Generate Playbook above or visit Maintenance AI.
                </p>
              ) : (
                detail.guidance_history.map((g) => (
                  <div
                    key={g.id}
                    className="rounded-md border border-[#22324a] bg-[#0b111b] p-3.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-[#f1f5f9]">
                        {g.question}
                      </span>
                      <Badge variant={g.abstained ? "warning" : "success"}>
                        {g.abstained ? "Abstained" : "Grounded"}
                      </Badge>
                    </div>
                    <FormattedRagAnswer text={g.answer} />
                  </div>
                ))
              )}
            </CardContent>
          </Card>
        </div>

        <div className="xl:col-span-5">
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
          />
        </div>
      </div>
    </div>
  );
}
