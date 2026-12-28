"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Loader2,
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
  const [file, setFile] = useState<File | null>(null);
  const [roadName, setRoadName] = useState("");
  const [landmark, setLandmark] = useState("");
  const [reporterName, setReporterName] = useState("");
  const [note, setNote] = useState("");
  const [privacyBlur, setPrivacyBlur] = useState(true);

  const [submitting, setSubmitting] = useState(false);
  const [signedInName, setSignedInName] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [ticket, setTicket] = useState<InspectionDetail | null>(null);

  useEffect(() => {
    void getAuthMe()
      .then((res) => {
        if (res.authenticated && res.user?.full_name) {
          setSignedInName(res.user.full_name);
        }
      })
      .catch(() => {});
  }, []);

  function handleFilePick(selected: File | null) {
    setErrorMsg(null);
    if (!selected) {
      setFile(null);
      return;
    }
    const err = validateImageUploadMeta(selected.name, selected.size);
    if (err) {
      setFile(null);
      setErrorMsg(err);
      return;
    }
    setFile(selected);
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
      setFile(null);
      setNote("");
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
    ? evidenceRef
      ? getEvidenceMediaUrl(ticket.inspection.id, evidenceRef)
      : getSourceMediaUrl(ticket.inspection.id)
    : null;

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-[#f8fafc]">
          Report a Road Hazard
        </h1>
        <p className="mt-1 text-sm leading-relaxed text-[#94a3b8]">
          Upload a clear photo of a pothole or damaged road. SmartRoad AI scans the surface, blurs people and traffic above the road for privacy, and creates a trackable repair ticket for the municipal team.
        </p>
      </div>

      {errorMsg && (
        <Card className="border-[#ef4444]/40">
          <CardContent className="flex items-center gap-2.5 p-4 text-xs text-[#f87171]" role="alert">
            <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{errorMsg}</span>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Megaphone className="h-4 w-4 text-[#38bdf8]" aria-hidden="true" />
            Submit Road Photo &amp; Location Details
          </CardTitle>
          <CardDescription>
            No technical settings needed — dense pothole scanning runs automatically.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label
                  htmlFor="citizen-road-name"
                  className="mb-1.5 block text-xs font-medium text-[#cbd5e1]"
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
                  className="w-full rounded-lg border border-[#1e2d44] bg-[#080d16] px-3 py-2 text-sm text-[#f8fafc] placeholder:text-[#64748b] focus:border-[#38bdf8] focus:outline-none"
                />
              </div>

              <div>
                <label
                  htmlFor="citizen-landmark"
                  className="mb-1.5 block text-xs font-medium text-[#cbd5e1]"
                >
                  Nearby Landmark / Section (optional)
                </label>
                <input
                  id="citizen-landmark"
                  name="landmark"
                  type="text"
                  maxLength={120}
                  value={landmark}
                  onChange={(e) => setLandmark(e.target.value)}
                  placeholder="e.g., Near Main Bus Stop"
                  className="w-full rounded-lg border border-[#1e2d44] bg-[#080d16] px-3 py-2 text-sm text-[#f8fafc] placeholder:text-[#64748b] focus:border-[#38bdf8] focus:outline-none"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label
                  htmlFor="citizen-photo-input"
                  className="mb-1.5 block text-xs font-medium text-[#cbd5e1]"
                >
                  Road Damage Photo * (.jpg, .png, .webp)
                </label>
                <input
                  id="citizen-photo-input"
                  name="photo"
                  type="file"
                  required
                  accept=".jpg,.jpeg,.png,.webp"
                  onChange={(e) => handleFilePick(e.target.files?.[0] ?? null)}
                  className="block w-full rounded-lg border border-[#1e2d44] bg-[#080d16] px-3 py-2 text-xs text-[#f1f5f9] file:mr-3 file:rounded-md file:border-0 file:bg-[#162234] file:px-3 file:py-1 file:text-xs file:font-medium file:text-[#f8fafc]"
                />
              </div>

              {signedInName ? (
                <div className="flex flex-col justify-center rounded-lg border border-[#1e2d44] bg-[#080d16] px-3 py-2 text-xs">
                  <span className="text-[11px] text-[#94a3b8]">Filing as Verified Citizen</span>
                  <span className="mt-0.5 font-medium text-[#f8fafc]">{signedInName}</span>
                </div>
              ) : (
                <div>
                  <label
                    htmlFor="citizen-reporter-name"
                    className="mb-1.5 block text-xs font-medium text-[#cbd5e1]"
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
                    className="w-full rounded-lg border border-[#1e2d44] bg-[#080d16] px-3 py-2 text-sm text-[#f8fafc] placeholder:text-[#64748b] focus:border-[#38bdf8] focus:outline-none"
                  />
                </div>
              )}
            </div>

            <div>
              <label
                htmlFor="citizen-note"
                className="mb-1.5 block text-xs font-medium text-[#cbd5e1]"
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
                className="w-full rounded-lg border border-[#1e2d44] bg-[#080d16] px-3 py-2 text-sm text-[#f8fafc] placeholder:text-[#64748b] focus:border-[#38bdf8] focus:outline-none"
              />
            </div>

            <label className="flex cursor-pointer items-center gap-2.5 rounded-lg border border-[#1e2d44] bg-[#080d16] px-3.5 py-2.5 text-xs text-[#cbd5e1]">
              <input
                type="checkbox"
                checked={privacyBlur}
                onChange={(e) => setPrivacyBlur(e.target.checked)}
                className="accent-[#10b981]"
              />
              <ShieldCheck className="h-4 w-4 shrink-0 text-[#10b981]" aria-hidden="true" />
              <span>
                <strong>Privacy Protection:</strong> Automatically blur pedestrians &amp; vehicle traffic above the road before saving.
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
              {submitting ? "Scanning Photo & Creating Ticket..." : "Submit Road Report"}
            </Button>
          </form>
        </CardContent>
      </Card>

      {ticket && (
        <Card className="border-[#10b981]/40">
          <CardHeader>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <CardTitle className="flex items-center gap-2 text-[#34d399]">
                <CheckCircle2 className="h-5 w-5" aria-hidden="true" />
                {ticket.merged_into_existing_ticket
                  ? (ticket.inspection.citizen_report_count ?? 1) > 1
                    ? `Merged into Open Spot Ticket #${ticket.inspection.id} (+1 Citizen Vote)`
                    : `Spot Already Open as Ticket #${ticket.inspection.id}`
                  : `Municipal Ticket #${ticket.inspection.id} Logged`}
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
                ? " — This spot was already open, so your report boosted its priority without storing duplicate images."
                : ""}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4 text-xs">
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              <div className="rounded-lg border border-[#1e2d44] bg-[#080d16] p-3">
                <div className="text-[#94a3b8]">AI Flagged Boxes</div>
                <div className="mt-1 font-mono text-lg font-semibold text-[#f8fafc]">
                  {ticket.predictions.length}
                </div>
              </div>
              <div className="rounded-lg border border-[#1e2d44] bg-[#080d16] p-3">
                <div className="text-[#94a3b8]">Potholes Flagged</div>
                <div className="mt-1 font-mono text-lg font-semibold text-[#fb923c]">
                  {ticket.predictions.filter((p) => p.class_name === "D40").length}
                </div>
              </div>
              <div className="col-span-2 rounded-lg border border-[#1e2d44] bg-[#080d16] p-3 sm:col-span-1">
                <div className="text-[#94a3b8]">Advisory Priority</div>
                <div className="mt-1 font-semibold text-[#f8fafc]">
                  {ticket.work_plan?.triage_label ?? "Queued for Review"}
                </div>
              </div>
            </div>

            {previewSrc && (
              <div>
                <div className="mb-1.5 text-[11px] text-[#94a3b8]">
                  Saved Ticket Preview {privacyBlur ? "(Upper background privacy-blurred)" : ""}
                </div>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={previewSrc}
                  alt={`Ticket #${ticket.inspection.id} road scan`}
                  className="max-h-72 w-full rounded-lg border border-[#1e2d44] bg-[#080d16] object-contain"
                />
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
              <span className="text-[11px] text-[#64748b]">
                Engineers verify AI flags before dispatching repair crews.
              </span>
              <div className="flex flex-wrap items-center gap-2">
                <Link
                  href={`/track?id=${ticket.inspection.id}`}
                  className="inline-flex items-center gap-1.5 rounded-md border border-[#1e2d44] bg-[#080d16] px-3.5 py-2 text-xs font-medium text-[#f8fafc] hover:border-[#38bdf8]"
                >
                  Public Tracker
                </Link>
                <Link
                  href={`/inspections/${ticket.inspection.id}`}
                  className="inline-flex items-center gap-1.5 rounded-md bg-[#38bdf8] px-3.5 py-2 text-xs font-medium text-[#080d16] hover:bg-[#7dd3fc]"
                >
                  Open Ticket #{ticket.inspection.id}
                  <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </Link>
              </div>
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
