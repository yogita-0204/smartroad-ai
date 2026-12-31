"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Loader2,
  MapPin,
  Megaphone,
  ShieldCheck,
  Upload,
} from "lucide-react";
import {
  getAuthMe,
  getEvidenceMediaUrl,
  getSourceMediaUrl,
  submitCitizenReport,
} from "@/lib/api";
import { validateImageUploadMeta } from "@/lib/vision-helpers";
import type { InspectionDetail } from "@/types/api";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

export function CitizenReportClient() {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const ticketSectionRef = useRef<HTMLDivElement | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [localPreviewUrl, setLocalPreviewUrl] = useState<string | null>(null);
  const [roadName, setRoadName] = useState("");
  const [landmark, setLandmark] = useState("");
  const [reporterName, setReporterName] = useState("");
  const [note, setNote] = useState("");
  const [privacyBlur, setPrivacyBlur] = useState(true);
  const [locating, setLocating] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [signedInName, setSignedInName] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [ticket, setTicket] = useState<InspectionDetail | null>(null);
  const [imgFallbackToSource, setImgFallbackToSource] = useState(false);
  const [ticketImgFailed, setTicketImgFailed] = useState(false);

  useEffect(() => {
    void getAuthMe()
      .then((res) => {
        if (res.authenticated && res.user?.full_name) {
          setSignedInName(res.user.full_name);
        }
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (!file) {
      setLocalPreviewUrl(null);
      return;
    }
    const url = URL.createObjectURL(file);
    setLocalPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  function handleFilePick(selected: File | null) {
    setErrorMsg(null);
    if (!selected) {
      setFile(null);
      return;
    }
    const err = validateImageUploadMeta(selected.name, selected.size);
    if (err) {
      setFile(null);
      if (fileInputRef.current) fileInputRef.current.value = "";
      setErrorMsg(err);
      return;
    }
    setFile(selected);
  }

  function handleUseGps() {
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      setErrorMsg("GPS location is not supported on this browser.");
      return;
    }
    setLocating(true);
    setErrorMsg(null);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const coords = `GPS ${pos.coords.latitude.toFixed(5)}, ${pos.coords.longitude.toFixed(5)}`;
        setLandmark((prev) => (prev.trim() ? `${prev.trim()} (${coords})` : coords));
        setLocating(false);
      },
      () => {
        setErrorMsg("Unable to read GPS coordinates. Please enter the road & landmark manually.");
        setLocating(false);
      },
      { enableHighAccuracy: true, timeout: 8000 }
    );
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!file || roadName.trim().length < 2) return;
    setSubmitting(true);
    setErrorMsg(null);
    try {
      const created = await submitCitizenReport(
        file,
        roadName.trim(),
        landmark.trim(),
        reporterName.trim(),
        note.trim(),
        privacyBlur
      );
      setTicket(created);
      setImgFallbackToSource(false);
      setTicketImgFailed(false);
      setFile(null);
      setRoadName("");
      setLandmark("");
      setNote("");
      if (fileInputRef.current) fileInputRef.current.value = "";
      if (typeof window !== "undefined") {
        window.requestAnimationFrame(() => {
          ticketSectionRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
        });
      }
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Could not submit road hazard report."
      );
    } finally {
      setSubmitting(false);
    }
  }

  const evidenceRef = ticket?.predictions.find((p) => p.evidence_ref)?.evidence_ref ?? null;
  const previewSrc = ticket
    ? !imgFallbackToSource && evidenceRef
      ? getEvidenceMediaUrl(ticket.inspection.id, evidenceRef)
      : getSourceMediaUrl(ticket.inspection.id)
    : null;

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <span className="inline-flex items-center gap-1.5 rounded-full border border-[#f59e0b]/40 bg-[var(--accent-soft)] px-2.5 py-0.5 text-[11px] font-medium text-[var(--accent-text)]">
            Citizen Road Service
          </span>
          <h1 className="mt-2 font-display text-2xl font-bold tracking-tight text-[var(--text-primary)]">
            Report a Road Hazard
          </h1>
          <p className="mt-1 text-sm text-[var(--text-secondary)]">
            Upload a pothole or road crack photo. Pedestrians and number plates are automatically blurred before saving.
          </p>
        </div>
        <Link
          href="/track"
          className="inline-flex items-center gap-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3.5 py-2 text-xs font-medium text-[var(--text-primary)] hover:border-[var(--accent-solid)]"
        >
          My Complaints
          <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
        </Link>
      </div>

      {errorMsg && (
        <Card className="border-[#ef4444]/40">
          <CardContent className="flex items-center gap-2.5 p-4 text-xs text-red-600 dark:text-[#f87171]" role="alert">
            <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{errorMsg}</span>
          </CardContent>
        </Card>
      )}

      {ticket && (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#10b981]/45 bg-[#10b981]/10 px-4 py-3 text-xs"
        >
          <div className="flex items-center gap-2 font-medium text-emerald-800 dark:text-[#34d399]">
            <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>
              Complaint #{ticket.inspection.id} saved and sent to the Municipal Officer review queue.
            </span>
          </div>
          <Link
            href={`/track?id=${ticket.inspection.id}`}
            className="inline-flex items-center gap-1 font-semibold text-[var(--accent-text)] hover:underline"
          >
            Open My Complaints
            <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
          </Link>
        </div>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Megaphone className="h-4 w-4 text-[var(--accent-text)]" aria-hidden="true" />
            Submit Road Photo &amp; Location Details
          </CardTitle>
          <CardDescription>
            Take or upload a clear photo of the road surface so repair teams can locate and schedule the fix.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label
                  htmlFor="citizen-road-name"
                  className="mb-1.5 block text-xs font-medium text-[var(--text-primary)]"
                >
                  Road / Area Name *
                </label>
                <input
                  id="citizen-road-name"
                  name="road_name"
                  type="text"
                  required
                  minLength={2}
                  maxLength={120}
                  value={roadName}
                  onChange={(e) => setRoadName(e.target.value)}
                  placeholder="e.g., MG Road, Ward 7"
                  className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent-solid)] focus:outline-none"
                />
              </div>

              <div>
                <div className="mb-1.5 flex items-center justify-between gap-2">
                  <label
                    htmlFor="citizen-landmark"
                    className="block text-xs font-medium text-[var(--text-primary)]"
                  >
                    Nearby Landmark / Section (optional)
                  </label>
                  <button
                    type="button"
                    onClick={handleUseGps}
                    disabled={locating}
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--accent-text)] hover:underline disabled:opacity-50"
                  >
                    <MapPin className="h-3 w-3" aria-hidden="true" />
                    {locating ? "Locating..." : "Pin GPS"}
                  </button>
                </div>
                <input
                  id="citizen-landmark"
                  name="landmark"
                  type="text"
                  maxLength={120}
                  value={landmark}
                  onChange={(e) => setLandmark(e.target.value)}
                  placeholder="e.g., Near Main Bus Stop"
                  className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent-solid)] focus:outline-none"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label
                  htmlFor="citizen-photo-input"
                  className="mb-1.5 block text-xs font-medium text-[var(--text-primary)]"
                >
                  Road Damage Photo * (.jpg, .png, .webp)
                </label>
                <input
                  ref={fileInputRef}
                  id="citizen-photo-input"
                  name="photo"
                  type="file"
                  required
                  accept="image/*,.jpg,.jpeg,.png,.webp"
                  capture="environment"
                  onChange={(e) => handleFilePick(e.target.files?.[0] ?? null)}
                  className="block w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2 text-xs text-[var(--text-primary)] file:mr-3 file:rounded-md file:border-0 file:bg-[var(--bg-surface)] file:px-3 file:py-1 file:text-xs file:font-medium file:text-[var(--text-primary)]"
                />
              </div>

              {signedInName ? (
                <div className="flex flex-col justify-center rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2 text-xs">
                  <span className="text-[11px] text-[var(--text-secondary)]">Submitting as Verified Citizen</span>
                  <span className="mt-0.5 font-medium text-[var(--text-primary)]">{signedInName}</span>
                </div>
              ) : (
                <div>
                  <label
                    htmlFor="citizen-reporter-name"
                    className="mb-1.5 block text-xs font-medium text-[var(--text-primary)]"
                  >
                    Your Name (optional)
                  </label>
                  <input
                    id="citizen-reporter-name"
                    name="reporter_name"
                    type="text"
                    maxLength={120}
                    value={reporterName}
                    onChange={(e) => setReporterName(e.target.value)}
                    placeholder="e.g., Ward Resident"
                    className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent-solid)] focus:outline-none"
                  />
                </div>
              )}
            </div>

            {localPreviewUrl && (
              <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3">
                <div className="mb-1.5 flex items-center justify-between text-[11px] text-[var(--text-secondary)]">
                  <span>Selected Photo Preview ({file?.name})</span>
                  <button
                    type="button"
                    onClick={() => handleFilePick(null)}
                    className="font-medium text-red-600 hover:underline dark:text-[#f87171]"
                  >
                    Remove
                  </button>
                </div>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={localPreviewUrl}
                  alt="Selected road photo preview"
                  className="max-h-52 w-full rounded object-contain"
                />
              </div>
            )}

            <div>
              <label
                htmlFor="citizen-note"
                className="mb-1.5 block text-xs font-medium text-[var(--text-primary)]"
              >
                Short Description (optional)
              </label>
              <textarea
                id="citizen-note"
                name="note"
                rows={2}
                maxLength={1000}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="e.g., Deep water-filled potholes near left curb causing two-wheeler skids"
                className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent-solid)] focus:outline-none"
              />
            </div>

            <label className="flex cursor-pointer items-center gap-2.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3.5 py-2.5 text-xs text-[var(--text-primary)]">
              <input
                type="checkbox"
                checked={privacyBlur}
                onChange={(e) => setPrivacyBlur(e.target.checked)}
                className="accent-[#10b981]"
              />
              <ShieldCheck className="h-4 w-4 shrink-0 text-[#10b981]" aria-hidden="true" />
              <span>
                <strong>Privacy Protection:</strong> Automatically blur pedestrians &amp; vehicle plates above the road before saving.
              </span>
            </label>

            <Button
              type="submit"
              disabled={!file || roadName.trim().length < 2 || submitting}
            >
              {submitting ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              ) : (
                <Upload className="h-4 w-4" aria-hidden="true" />
              )}
              {submitting ? "Submitting & Scanning Photo..." : "Submit Road Report"}
            </Button>

            {submitting && (
              <div className="relative overflow-hidden rounded-lg border border-[#f59e0b]/40 bg-[var(--bg-elevated)] px-4 py-3 text-xs text-[var(--accent-text)]">
                <span className="relative font-medium">
                  Scanning road damage, applying privacy blur, and checking existing spot reports...
                </span>
              </div>
            )}
          </form>
        </CardContent>
      </Card>

      {ticket && (
        <div ref={ticketSectionRef}>
        <Card className="border-[#10b981]/40">
          <CardHeader>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <CardTitle className="flex items-center gap-2 text-emerald-700 dark:text-[#34d399]">
                <CheckCircle2 className="h-5 w-5" aria-hidden="true" />
                {ticket.merged_into_existing_ticket
                  ? (ticket.inspection.citizen_report_count ?? 1) > 1
                    ? `Combined with Open Spot Ticket #${ticket.inspection.id} (+1 Report)`
                    : `Spot Already Open as Ticket #${ticket.inspection.id}`
                  : `Road Complaint #${ticket.inspection.id} Submitted`}
              </CardTitle>
              <div className="flex flex-wrap items-center gap-1.5">
                <Badge variant="info">
                  {ticket.inspection.citizen_report_count ?? 1} citizen report(s)
                </Badge>
                <Badge variant="warning">Open · Pending Review</Badge>
              </div>
            </div>
            <CardDescription>
              Location: {ticket.inspection.corridor_id || "Submitted Road"}
              {ticket.inspection.chainage ? ` (${ticket.inspection.chainage})` : ""}
              {ticket.merged_into_existing_ticket
                ? " — Another resident already reported this exact street location, so your report was combined onto the existing open ticket to boost priority."
                : ""}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4 text-xs">
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3">
                <div className="text-[var(--text-secondary)]">Detected Road Hazards</div>
                <div className="mt-1 font-mono text-lg font-semibold text-[var(--text-primary)]">
                  {ticket.predictions.length}
                </div>
              </div>
              <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3">
                <div className="text-[var(--text-secondary)]">Potholes Found</div>
                <div className="mt-1 font-mono text-lg font-semibold text-orange-700 dark:text-[#fb923c]">
                  {ticket.predictions.filter((p) => p.class_name === "D40").length}
                </div>
              </div>
              <div className="col-span-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3 sm:col-span-1">
                <div className="text-[var(--text-secondary)]">Priority Status</div>
                <div className="mt-1 font-semibold text-[var(--text-primary)]">
                  {ticket.work_plan?.triage_label ?? "Queued for Review"}
                </div>
              </div>
            </div>

            {previewSrc && (
              <div>
                <div className="mb-1.5 text-[11px] text-[var(--text-secondary)]">
                  Saved Ticket Photo {privacyBlur ? "(Upper background privacy-blurred)" : ""}
                </div>
                {ticketImgFailed ? (
                  <div className="rounded-lg border border-dashed border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-4 text-center text-xs text-[var(--text-secondary)]">
                    Photo saved on Ticket #{ticket.inspection.id} — open &ldquo;Track Complaint #{ticket.inspection.id}&rdquo; to refresh preview.
                  </div>
                ) : (
                  /* eslint-disable-next-line @next/next/no-img-element */
                  <img
                    src={previewSrc}
                    alt={`Ticket #${ticket.inspection.id} road scan`}
                    onError={() => {
                      if (!imgFallbackToSource && evidenceRef) {
                        setImgFallbackToSource(true);
                      } else {
                        setTicketImgFailed(true);
                      }
                    }}
                    className="max-h-72 w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] object-contain"
                  />
                )}
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
              <span className="text-[11px] text-[var(--text-muted)]">
                Municipal engineers review all submitted photos before dispatching repair crews.
              </span>
              <Link
                href={`/track?id=${ticket.inspection.id}`}
                className="inline-flex items-center gap-1.5 rounded-md bg-[#f59e0b] px-4 py-2 text-xs font-medium text-[#0c0d0f] hover:bg-[#fbbf24]"
              >
                Track Complaint #{ticket.inspection.id}
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </Link>
            </div>
          </CardContent>
        </Card>
        </div>
      )}
    </div>
  );
}
