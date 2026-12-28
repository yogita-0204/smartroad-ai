"use client";

import { useEffect, useState } from "react";
import {
  AlertTriangle,
  Calculator,
  CheckCircle2,
  Clock,
  Flag,
  Hammer,
  HardHat,
  Loader2,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  Users,
  Wrench,
} from "lucide-react";
import {
  assignInspectionCrew,
  auditRepairSubmission,
  flagInspectionSpam,
  getAfterEvidenceMediaUrl,
  getAfterSourceMediaUrl,
  getInspectionDetail,
  getMunicipalRateCard,
  getSourceMediaUrl,
  getEvidenceMediaUrl,
  listCrewMembers,
  reopenInspection,
  updateAfterDetectionStatus,
  updateMunicipalRateCard,
  verifyAfterRepair,
} from "@/lib/api";
import {
  formatAuditAction,
  formatLocalTimestamp,
  formatWorkOrderStatus,
  validateImageUploadMeta,
} from "@/lib/vision-helpers";
import type { InspectionDetail, MunicipalRateCard, UserAccount } from "@/types/api";
import { BeforeAfterSlider } from "@/components/inspections/BeforeAfterSlider";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

const CLASS_DISPLAY: Record<string, string> = {
  D40: "Potholes (D40)",
  D20: "Alligator Cracks (D20)",
  D00: "Longitudinal Cracks (D00)",
  D10: "Transverse Cracks (D10)",
};

const TRIAGE_STYLE: Record<string, { badge: "danger" | "warning" | "info" | "success"; border: string }> = {
  immediate: { badge: "danger", border: "border-[#ef4444]/40" },
  scheduled: { badge: "warning", border: "border-[#f59e0b]/40" },
  routine: { badge: "info", border: "border-[#fbbf24]/40" },
  clean: { badge: "success", border: "border-[#10b981]/40" },
};

export function MunicipalWorkPlanCard({
  detail,
  onUpdated,
  readOnlyCrew = false,
}: {
  detail: InspectionDetail;
  onUpdated: (next: InspectionDetail) => void;
  readOnlyCrew?: boolean;
}) {
  const plan = detail.work_plan;
  const isResolved = detail.inspection.repair_status === "resolved";

  const [showRates, setShowRates] = useState(false);
  const [rateDraft, setRateDraft] = useState<Omit<MunicipalRateCard, "updated_at">>({
    currency: "INR",
    agency_name: "",
    cost_per_pothole: 0,
    cost_per_alligator_patch: 0,
    cost_per_linear_crack: 0,
    minutes_per_pothole: 0,
    minutes_per_alligator_patch: 0,
    minutes_per_linear_crack: 0,
    crew_size_pothole: 0,
    crew_size_structural: 0,
  });
  const [savingRates, setSavingRates] = useState(false);
  const [rateMsg, setRateMsg] = useState<string | null>(null);

  const [afterFile, setAfterFile] = useState<File | null>(null);
  const [resolutionNote, setResolutionNote] = useState("");
  const [markResolvedOnCheck, setMarkResolvedOnCheck] = useState(true);
  const [verifyingAfter, setVerifyingAfter] = useState(false);
  const [reopening, setReopening] = useState(false);
  const [updatingAfterIdx, setUpdatingAfterIdx] = useState<number | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [crewMembers, setCrewMembers] = useState<UserAccount[]>([]);
  const [showAssignForm, setShowAssignForm] = useState(false);
  const [crewUserId, setCrewUserId] = useState<string>("");
  const [crewName, setCrewName] = useState("Ward 07 Gang-B");
  const [contractorName, setContractorName] = useState("PWD Maintenance Unit");
  const [depthBand, setDepthBand] = useState<"shallow" | "medium" | "deep">(
    ((detail.work_order?.depth_band as "shallow" | "medium" | "deep") || "medium")
  );
  const [targetSla, setTargetSla] = useState("");
  const [crewNote, setCrewNote] = useState("");
  const [assigningCrew, setAssigningCrew] = useState(false);
  const [flaggingSpam, setFlaggingSpam] = useState(false);
  const [auditingRepair, setAuditingRepair] = useState(false);
  const [auditNote, setAuditNote] = useState("");
  const [showSlider, setShowSlider] = useState(false);
  const [showUploadOverride, setShowUploadOverride] = useState(false);

  useEffect(() => {
    if (readOnlyCrew) return;
    void (async () => {
      try {
        const [rc, crews] = await Promise.all([
          getMunicipalRateCard(),
          listCrewMembers().catch(() => [] as UserAccount[]),
        ]);
        setCrewMembers(crews);
        if (crews.length > 0 && !crewUserId) {
          setCrewUserId(String(crews[0].id));
          setCrewName(crews[0].full_name);
        }
        setRateDraft({
          currency: rc.currency || "INR",
          agency_name: rc.agency_name || "",
          cost_per_pothole: rc.cost_per_pothole || 0,
          cost_per_alligator_patch: rc.cost_per_alligator_patch || 0,
          cost_per_linear_crack: rc.cost_per_linear_crack || 0,
          minutes_per_pothole: rc.minutes_per_pothole || 0,
          minutes_per_alligator_patch: rc.minutes_per_alligator_patch || 0,
          minutes_per_linear_crack: rc.minutes_per_linear_crack || 0,
          crew_size_pothole: rc.crew_size_pothole || 0,
          crew_size_structural: rc.crew_size_structural || 0,
        });
      } catch {
        // non-blocking
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function handleSaveRateCard(e: React.FormEvent) {
    e.preventDefault();
    setSavingRates(true);
    setRateMsg(null);
    setErrorMsg(null);
    try {
      await updateMunicipalRateCard(rateDraft);
      const refreshed = await getInspectionDetail(detail.inspection.id);
      onUpdated(refreshed);
      setRateMsg("Municipal rate card saved and budget updated.");
      setShowRates(false);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to save rate card.");
    } finally {
      setSavingRates(false);
    }
  }

  async function handleVerifyAfter(e: React.FormEvent) {
    e.preventDefault();
    if (!afterFile) return;
    const valErr = validateImageUploadMeta(afterFile.name, afterFile.size);
    if (valErr) {
      setErrorMsg(valErr);
      return;
    }
    setVerifyingAfter(true);
    setErrorMsg(null);
    try {
      const updated = await verifyAfterRepair(
        detail.inspection.id,
        afterFile,
        resolutionNote,
        markResolvedOnCheck,
        0.22
      );
      setAfterFile(null);
      setResolutionNote("");
      onUpdated(updated);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "After-repair verification failed."
      );
    } finally {
      setVerifyingAfter(false);
    }
  }

  async function handleReopen() {
    if (!window.confirm("Reopen this resolved repair ticket for follow-up work?")) return;
    setReopening(true);
    setErrorMsg(null);
    try {
      const updated = await reopenInspection(detail.inspection.id);
      onUpdated(updated);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to reopen ticket.");
    } finally {
      setReopening(false);
    }
  }

  async function handleAfterDetectionStatus(
    detIndex: number,
    nextStatus: "confirmed" | "false_positive"
  ) {
    setUpdatingAfterIdx(detIndex);
    setErrorMsg(null);
    try {
      const updated = await updateAfterDetectionStatus(
        detail.inspection.id,
        detIndex,
        nextStatus
      );
      onUpdated(updated);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Failed to update after-repair check."
      );
    } finally {
      setUpdatingAfterIdx(null);
    }
  }

  async function handleAssignCrew(e: React.FormEvent) {
    e.preventDefault();
    if (!crewName.trim()) return;
    setAssigningCrew(true);
    setErrorMsg(null);
    try {
      const updated = await assignInspectionCrew(detail.inspection.id, {
        crew_user_id: crewUserId ? Number(crewUserId) : null,
        crew_name: crewName.trim(),
        contractor_name: contractorName.trim(),
        depth_band: depthBand,
        priority_note: crewNote.trim(),
        target_sla_date: targetSla.trim(),
      });
      onUpdated(updated);
      setShowAssignForm(false);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to assign crew.");
    } finally {
      setAssigningCrew(false);
    }
  }

  async function handleFlagSpam() {
    const nextSpam = detail.inspection.spam_status === "spam_rejected" ? "clean" : "spam_rejected";
    if (
      nextSpam === "spam_rejected" &&
      !window.confirm("Flag this upload as spam/invalid and exclude it from active operational queues?")
    ) {
      return;
    }
    setFlaggingSpam(true);
    setErrorMsg(null);
    try {
      await flagInspectionSpam(
        detail.inspection.id,
        nextSpam,
        nextSpam === "spam_rejected" ? "Flagged by Municipal Officer as invalid/non-road upload." : "Restored to clean queue."
      );
      const refreshed = await getInspectionDetail(detail.inspection.id);
      onUpdated(refreshed);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to update spam status.");
    } finally {
      setFlaggingSpam(false);
    }
  }

  async function handleAuditRepair(action: "approve" | "reject") {
    if (
      action === "reject" &&
      !window.confirm("Reject this crew repair proof and send the job back for re-work?")
    ) {
      return;
    }
    setAuditingRepair(true);
    setErrorMsg(null);
    try {
      const updated = await auditRepairSubmission(
        detail.inspection.id,
        action,
        auditNote.trim()
      );
      setAuditNote("");
      onUpdated(updated);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to audit repair submission.");
    } finally {
      setAuditingRepair(false);
    }
  }

  const triageMeta = TRIAGE_STYLE[plan?.triage_level ?? "clean"] ?? TRIAGE_STYLE.clean;
  const countsMap =
    plan?.basis === "confirmed" ? plan.confirmed_counts : plan?.active_counts;

  const firstBeforeEv =
    detail.predictions.find((p) => p.evidence_ref)?.evidence_ref ?? null;
  const beforeImgUrl = firstBeforeEv
    ? getEvidenceMediaUrl(detail.inspection.id, firstBeforeEv)
    : getSourceMediaUrl(detail.inspection.id);
  const afterDets = detail.after_detections ?? [];
  const activeAfterDets = afterDets.filter((d) => d.status !== "false_positive");
  const afterPotholes = activeAfterDets.filter((d) => d.class_name === "D40").length;

  return (
    <Card className={triageMeta.border}>
      <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <CardTitle className="flex items-center gap-2">
              <Wrench className="h-4 w-4 text-[var(--accent-text)]" aria-hidden="true" />
              Municipal Action Plan &amp; Repair Verification
            </CardTitle>
            <Badge variant={isResolved ? "success" : triageMeta.badge}>
              {isResolved ? "Repaired / Resolved" : plan?.triage_label ?? "Open"}
            </Badge>
            {(detail.inspection.citizen_report_count ?? 1) > 1 && (
              <Badge variant="info">
                {detail.inspection.citizen_report_count} citizen reports
              </Badge>
            )}
            {detail.inspection.spam_status === "spam_rejected" && (
              <Badge variant="danger">Spam Rejected</Badge>
            )}
          </div>
          <CardDescription className="mt-1">
            {plan?.triage_reason}
          </CardDescription>
        </div>

        {!readOnlyCrew && (
          <div className="flex flex-wrap items-center gap-2">
            {!isResolved && (
              <Button
                type="button"
                size="sm"
                variant="secondary"
                onClick={() => setShowAssignForm((v) => !v)}
              >
                <HardHat className="h-3.5 w-3.5" aria-hidden="true" />
                {detail.work_order ? "Reassign Crew" : "Assign Repair Crew"}
              </Button>
            )}
            <Button
              type="button"
              size="sm"
              variant="secondary"
              disabled={flaggingSpam}
              onClick={() => void handleFlagSpam()}
            >
              <Flag className="h-3.5 w-3.5" aria-hidden="true" />
              {detail.inspection.spam_status === "spam_rejected" ? "Unflag Spam" : "Flag Spam"}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="secondary"
              onClick={() => setShowRates((v) => !v)}
            >
              <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
              {showRates ? "Hide City Rates" : "Set City Rate-Card (SoR)"}
            </Button>
          </div>
        )}
      </CardHeader>

      <CardContent className="space-y-6">
        {errorMsg && (
          <div
            role="alert"
            className="flex items-center gap-2 rounded-lg border border-[#ef4444]/40 bg-[#ef4444]/10 p-3 text-xs text-red-600 dark:text-[#f87171]"
          >
            <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{errorMsg}</span>
          </div>
        )}

        {/* 1. Readable Defect Summary + Basis */}
        <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-medium text-[var(--text-primary)]">
              {plan?.basis === "confirmed"
                ? "Verified Defect Counts (Human-Confirmed)"
                : readOnlyCrew
                ? "AI-Flagged Defect Counts (Pending Municipal Verification)"
                : "Pending AI Preview Counts (Confirm boxes on right to lock work order)"}
            </span>
            <span className="text-[11px] text-[var(--text-muted)]">
              {plan?.advisory_notice}
            </span>
          </div>
          <div className="mt-3 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
            {Object.entries(CLASS_DISPLAY).map(([code, label]) => {
              const cnt = countsMap?.[code] ?? 0;
              return (
                <div
                  key={code}
                  className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2.5"
                >
                  <div className="text-[11px] text-[var(--text-secondary)]">{label}</div>
                  <div className="mt-1 font-mono text-lg font-semibold text-[var(--text-primary)] tabular-nums">
                    {cnt}
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Work-Order Crew Dispatch Form & Status */}
        {(showAssignForm || detail.work_order) && (
          <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-4 text-xs space-y-3">
            {detail.work_order && (
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-[var(--text-primary)]">
                  <HardHat className="h-4 w-4 text-[var(--accent-text)]" aria-hidden="true" />
                  <span>
                    Assigned Crew: <strong>{detail.work_order.crew_name}</strong>
                    {detail.work_order.contractor_name ? ` (${detail.work_order.contractor_name})` : ""}
                    {" · "}Depth Band: <span className="font-mono uppercase">{detail.work_order.depth_band}</span>
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  {detail.work_order.target_sla_date && (
                    <span className="font-mono text-[11px] text-[var(--text-secondary)]">
                      Target SLA: {detail.work_order.target_sla_date}
                    </span>
                  )}
                  {detail.work_order.is_overdue_sla && (
                    <Badge variant="danger">SLA Overdue</Badge>
                  )}
                  <Badge variant="info">{formatWorkOrderStatus(detail.work_order.status)}</Badge>
                </div>
              </div>
            )}

            {showAssignForm && (
              <form onSubmit={handleAssignCrew} className="space-y-3 border-t border-[var(--border-subtle)] pt-3">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
                  <div>
                    <label className="mb-1 block text-[var(--text-secondary)]">Field Crew Account</label>
                    <select
                      value={crewUserId}
                      onChange={(e) => {
                        setCrewUserId(e.target.value);
                        const match = crewMembers.find((c) => String(c.id) === e.target.value);
                        if (match) setCrewName(match.full_name);
                      }}
                      className="w-full rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-[var(--text-primary)]"
                    >
                      <option value="">Manual crew entry</option>
                      {crewMembers.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.full_name} ({c.ward_code || "Crew"})
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="mb-1 block text-[var(--text-secondary)]">Crew / Gang Name *</label>
                    <input
                      type="text"
                      required
                      value={crewName}
                      onChange={(e) => setCrewName(e.target.value)}
                      className="w-full rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-[var(--text-primary)]"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[var(--text-secondary)]">Contractor / Unit</label>
                    <input
                      type="text"
                      value={contractorName}
                      onChange={(e) => setContractorName(e.target.value)}
                      className="w-full rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-[var(--text-primary)]"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[var(--text-secondary)]">Approx Depth Band</label>
                    <select
                      value={depthBand}
                      onChange={(e) => setDepthBand(e.target.value as "shallow" | "medium" | "deep")}
                      className="w-full rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-[var(--text-primary)]"
                    >
                      <option value="shallow">Shallow (&lt;25 mm)</option>
                      <option value="medium">Medium (25–50 mm)</option>
                      <option value="deep">Deep (&gt;50 mm)</option>
                    </select>
                  </div>
                  <div>
                    <label className="mb-1 block text-[var(--text-secondary)]">Target SLA Date</label>
                    <input
                      type="date"
                      value={targetSla}
                      onChange={(e) => setTargetSla(e.target.value)}
                      className="w-full rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-[var(--text-primary)]"
                    />
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-3">
                  <input
                    type="text"
                    value={crewNote}
                    onChange={(e) => setCrewNote(e.target.value)}
                    placeholder="Dispatch instruction for gang (barricades, tack coat, compactor)..."
                    className="min-w-[240px] flex-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-[var(--text-primary)]"
                  />
                  <Button type="submit" size="sm" disabled={assigningCrew}>
                    {assigningCrew ? "Dispatching..." : "Dispatch Crew & Lock Brief"}
                  </Button>
                </div>
              </form>
            )}
          </div>
        )}

        {/* 2. Editable Municipal Rate-Card Form (Only when toggled open) */}
        {showRates && (
          <form
            onSubmit={handleSaveRateCard}
            className="space-y-4 rounded-lg border border-[#fbbf24]/40 bg-[var(--bg-elevated)] p-4 text-xs"
          >
            <div>
              <h3 className="font-semibold text-[var(--text-primary)]">
                Municipal Schedule of Rates (SoR) — Agency Inputs Only
              </h3>
              <p className="mt-0.5 text-[11px] text-[var(--text-secondary)]">
                Enter your city or PWD&apos;s standard per-defect repair cost, crew size, and minutes per patch. SmartRoad AI multiplies confirmed counts by your entered rates — zero invented prices.
              </p>
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
              <div>
                <label className="mb-1 block text-[var(--text-secondary)]">City / Ward Name</label>
                <input
                  type="text"
                  value={rateDraft.agency_name}
                  onChange={(e) => setRateDraft((p) => ({ ...p, agency_name: e.target.value }))}
                  placeholder="e.g., Pune Ward 4"
                  className="w-full rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-[var(--text-primary)]"
                />
              </div>
              <div>
                <label className="mb-1 block text-[var(--text-secondary)]">Currency</label>
                <input
                  type="text"
                  value={rateDraft.currency}
                  onChange={(e) => setRateDraft((p) => ({ ...p, currency: e.target.value }))}
                  className="w-full rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-[var(--text-primary)]"
                />
              </div>
              <div>
                <label className="mb-1 block text-[var(--text-secondary)]">Cost / Pothole (D40)</label>
                <input
                  type="number"
                  min={0}
                  step="any"
                  value={rateDraft.cost_per_pothole}
                  onChange={(e) =>
                    setRateDraft((p) => ({ ...p, cost_per_pothole: Number(e.target.value) || 0 }))
                  }
                  className="w-full rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-[var(--text-primary)]"
                />
              </div>
              <div>
                <label className="mb-1 block text-[var(--text-secondary)]">Cost / Alligator (D20)</label>
                <input
                  type="number"
                  min={0}
                  step="any"
                  value={rateDraft.cost_per_alligator_patch}
                  onChange={(e) =>
                    setRateDraft((p) => ({
                      ...p,
                      cost_per_alligator_patch: Number(e.target.value) || 0,
                    }))
                  }
                  className="w-full rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-[var(--text-primary)]"
                />
              </div>
              <div>
                <label className="mb-1 block text-[var(--text-secondary)]">Cost / Linear Crack</label>
                <input
                  type="number"
                  min={0}
                  step="any"
                  value={rateDraft.cost_per_linear_crack}
                  onChange={(e) =>
                    setRateDraft((p) => ({
                      ...p,
                      cost_per_linear_crack: Number(e.target.value) || 0,
                    }))
                  }
                  className="w-full rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-[var(--text-primary)]"
                />
              </div>
              <div>
                <label className="mb-1 block text-[var(--text-secondary)]">Mins / Pothole</label>
                <input
                  type="number"
                  min={0}
                  step="any"
                  value={rateDraft.minutes_per_pothole}
                  onChange={(e) =>
                    setRateDraft((p) => ({
                      ...p,
                      minutes_per_pothole: Number(e.target.value) || 0,
                    }))
                  }
                  className="w-full rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-[var(--text-primary)]"
                />
              </div>
              <div>
                <label className="mb-1 block text-[var(--text-secondary)]">Mins / Alligator</label>
                <input
                  type="number"
                  min={0}
                  step="any"
                  value={rateDraft.minutes_per_alligator_patch}
                  onChange={(e) =>
                    setRateDraft((p) => ({
                      ...p,
                      minutes_per_alligator_patch: Number(e.target.value) || 0,
                    }))
                  }
                  className="w-full rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-[var(--text-primary)]"
                />
              </div>
              <div>
                <label className="mb-1 block text-[var(--text-secondary)]">Mins / Linear Crack</label>
                <input
                  type="number"
                  min={0}
                  step="any"
                  value={rateDraft.minutes_per_linear_crack}
                  onChange={(e) =>
                    setRateDraft((p) => ({
                      ...p,
                      minutes_per_linear_crack: Number(e.target.value) || 0,
                    }))
                  }
                  className="w-full rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-[var(--text-primary)]"
                />
              </div>
              <div>
                <label className="mb-1 block text-[var(--text-secondary)]">Crew (Patching)</label>
                <input
                  type="number"
                  min={0}
                  value={rateDraft.crew_size_pothole}
                  onChange={(e) =>
                    setRateDraft((p) => ({ ...p, crew_size_pothole: Number(e.target.value) || 0 }))
                  }
                  className="w-full rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-[var(--text-primary)]"
                />
              </div>
              <div>
                <label className="mb-1 block text-[var(--text-secondary)]">Crew (Structural)</label>
                <input
                  type="number"
                  min={0}
                  value={rateDraft.crew_size_structural}
                  onChange={(e) =>
                    setRateDraft((p) => ({
                      ...p,
                      crew_size_structural: Number(e.target.value) || 0,
                    }))
                  }
                  className="w-full rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-[var(--text-primary)]"
                />
              </div>
            </div>
            <div className="flex items-center gap-3">
              <Button type="submit" size="sm" disabled={savingRates}>
                {savingRates ? "Saving..." : "Save City Rate-Card"}
              </Button>
            </div>
          </form>
        )}

        {rateMsg && (
          <div className="rounded-md border border-[#10b981]/35 bg-[#10b981]/10 px-3 py-2 text-xs text-emerald-700 dark:text-[#34d399]" role="status">
            {rateMsg}
          </div>
        )}

        {/* 3. Crew, Equipment & Rate-Card Summary + Repair Steps */}
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
          <div className="space-y-3 lg:col-span-7">
            {(plan?.repair_actions ?? []).length === 0 ? (
              <div className="rounded-lg border border-dashed border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-4 text-xs text-[var(--text-secondary)]">
                No repair actions needed right now.
              </div>
            ) : (
              plan!.repair_actions.map((act) => (
                <div
                  key={act.class_code}
                  className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-4 text-xs"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold text-[var(--text-primary)]">
                      {act.title} × {act.count}
                    </span>
                    <Badge variant={act.class_code === "D40" ? "danger" : "info"}>
                      {act.urgency}
                    </Badge>
                  </div>
                  <p className="mt-1.5 leading-relaxed text-[var(--text-primary)]">{act.method}</p>
                  <ul className="mt-2 space-y-1 text-[11px] text-[var(--text-secondary)]">
                    {act.equipment.map((eq, i) => (
                      <li key={i} className="flex items-start gap-1.5">
                        <Hammer className="mt-0.5 h-3 w-3 shrink-0 text-[var(--accent-text)]" aria-hidden="true" />
                        <span>{eq}</span>
                      </li>
                    ))}
                  </ul>
                  <div className="mt-2 text-[10px] text-[var(--text-muted)]">
                    Manual source: {act.manual_ref}
                  </div>
                </div>
              ))
            )}
          </div>

          <div className="lg:col-span-5">
            <div className="h-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-4 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-[var(--text-primary)]">
                  {readOnlyCrew ? "Crew & Time Estimate" : "Crew, Time & Agency Budget"}
                </span>
                <Calculator className="h-4 w-4 text-[var(--accent-text)]" aria-hidden="true" />
              </div>

              {plan?.rates_configured ? (
                <div className="mt-4 space-y-3">
                  <div className="flex items-center justify-between border-b border-[var(--border-subtle)] pb-2">
                    <span className="flex items-center gap-1.5 text-[var(--text-secondary)]">
                      <Users className="h-3.5 w-3.5 text-[var(--accent-text)]" aria-hidden="true" />
                      Crew needed
                    </span>
                    <span className="shrink-0 whitespace-nowrap font-mono text-sm font-semibold text-[var(--text-primary)]">
                      {plan.recommended_crew_size ?? "—"} workers
                    </span>
                  </div>
                  <div className="flex items-center justify-between border-b border-[var(--border-subtle)] pb-2">
                    <span className="flex items-center gap-1.5 text-[var(--text-secondary)]">
                      <Clock className="h-3.5 w-3.5 text-[var(--accent-text)]" aria-hidden="true" />
                      Est. field time
                    </span>
                    <span className="shrink-0 whitespace-nowrap font-mono text-sm font-semibold text-[var(--text-primary)]">
                      {plan.estimated_hours !== null
                        ? `${plan.estimated_hours} hrs (${plan.estimated_minutes} min)`
                        : "—"}
                    </span>
                  </div>
                  {!readOnlyCrew && (
                    <>
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[var(--text-secondary)]">Indicative agency budget</span>
                        <span className="shrink-0 whitespace-nowrap font-mono text-base font-semibold text-emerald-700 dark:text-[#34d399]">
                          {plan.currency} {plan.estimated_cost?.toLocaleString() ?? "0"}
                        </span>
                      </div>
                      <p className="pt-1 text-[11px] leading-relaxed text-[var(--text-muted)]">
                        Calculated strictly from {plan.agency_name || "saved municipal"} SoR rates ({plan.basis === "confirmed" ? "verified counts" : "pending AI preview"} · {plan.depth_label ?? "Medium band"}).
                      </p>
                    </>
                  )}
                  {plan.depth_materials_note && (
                    <p className="rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-2 text-[11px] leading-relaxed text-[var(--text-primary)]">
                      <strong>Materials ({plan.depth_band}):</strong> {plan.depth_materials_note}
                    </p>
                  )}
                </div>
              ) : (
                <div className="mt-4 space-y-3">
                  <p className="leading-relaxed text-[var(--text-secondary)]">
                    Cost and crew duration are not auto-guessed. Click{" "}
                    <strong className="text-[var(--text-primary)]">Set City Rate-Card (SoR)</strong>{" "}
                    above to enter your municipal per-patch rates and crew size.
                  </p>
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    onClick={() => setShowRates(true)}
                  >
                    Enter Municipal Rates
                  </Button>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* 4. Before vs After Repair Verification & Resolve Lifecycle */}
        <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="flex items-center gap-2 text-xs font-semibold text-[var(--text-primary)]">
                <ShieldCheck className="h-4 w-4 text-[#10b981]" aria-hidden="true" />
                After-Repair Verification (Before vs After Road Check)
              </h3>
              <p className="mt-0.5 text-[11px] text-[var(--text-secondary)]">
                Once the crew finishes repairing this road section, upload a fresh photo to check if potholes are cleared and archive this ticket as Resolved.
              </p>
            </div>
            {isResolved && !readOnlyCrew && (
              <Button
                type="button"
                size="sm"
                variant="secondary"
                disabled={reopening}
                onClick={() => void handleReopen()}
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                {reopening ? "Reopening..." : "Reopen Repair Ticket"}
              </Button>
            )}
          </div>

          {detail.inspection.has_after_image && (
            <div className="mt-4 space-y-4">
              {/* Anti-Fraud Scene Match & Cross-Ticket Duplicate Check Banner */}
              {(detail.fraud_check || detail.inspection.after_scene_match !== null || detail.reused_after_from_id) && (
                <div
                  className={`flex flex-wrap items-center justify-between gap-2 rounded-md border p-3 text-xs ${
                    detail.reused_after_from_id || detail.fraud_check?.fraud_risk === "high"
                      ? "border-[#ef4444]/50 bg-[#ef4444]/10 text-red-600 dark:text-[#f87171]"
                      : detail.fraud_check?.fraud_risk === "review"
                      ? "border-[#f59e0b]/40 bg-[#f59e0b]/10 text-[var(--accent-text)]"
                      : "border-[#10b981]/40 bg-[#10b981]/10 text-emerald-700 dark:text-[#34d399]"
                  }`}
                >
                  <div className="flex items-center gap-2">
                    <ShieldAlert className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>
                      <strong>Site Location Match:</strong>{" "}
                      {detail.inspection.after_scene_match !== null &&
                      detail.inspection.after_scene_match !== undefined
                        ? `${(detail.inspection.after_scene_match * 100).toFixed(0)}% background match`
                        : "Checked"}
                      {detail.reused_after_from_id
                        ? ` · DUPLICATE PHOTO DETECTED (same file already used on Ticket #${detail.reused_after_from_id})`
                        : detail.fraud_check?.note
                        ? ` · ${detail.fraud_check.note}`
                        : ""}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowSlider((v) => !v)}
                    className="rounded border border-current/40 px-2.5 py-1 text-[11px] font-medium hover:opacity-85"
                  >
                    {showSlider ? "Side-by-Side View" : "Interactive Swipe Slider"}
                  </button>
                </div>
              )}

              {showSlider ? (
                <BeforeAfterSlider
                  beforeUrl={getSourceMediaUrl(detail.inspection.id)}
                  afterUrl={getAfterSourceMediaUrl(detail.inspection.id)}
                />
              ) : (
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <div className="text-[11px] font-medium text-[var(--accent-text)]">
                      Before Repair ({detail.inspection.prediction_count ?? 0} flagged areas)
                    </div>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={beforeImgUrl}
                      alt="Before road repair"
                      className="max-h-56 w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] object-contain"
                    />
                  </div>
                  <div className="space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                      <span className="font-medium text-emerald-700 dark:text-[#34d399]">
                        After Repair Scan ({activeAfterDets.length} active · {afterPotholes} potholes)
                      </span>
                      {activeAfterDets.length === 0 ? (
                        <Badge variant="success" className="shrink-0 whitespace-nowrap">
                          Clean Surface
                        </Badge>
                      ) : (
                        <Badge variant="warning" className="shrink-0 whitespace-nowrap">
                          {activeAfterDets.length} Flagged
                        </Badge>
                      )}
                    </div>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={getAfterEvidenceMediaUrl(detail.inspection.id)}
                      alt="After road repair verification"
                      className="max-h-56 w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] object-contain"
                    />
                    {afterDets.length > 0 && (
                      <div className="space-y-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-2.5 text-[11px]">
                        <div className="font-medium text-[var(--text-primary)]">
                          Verify After-Repair AI Flags ({afterDets.length}):
                        </div>
                        {afterDets.map((det, idx) => {
                          const isFp = det.status === "false_positive";
                          const isConf = det.status === "confirmed";
                          return (
                            <div
                              key={idx}
                              className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-subtle)] pt-1.5"
                            >
                              <span className={isFp ? "line-through text-[var(--text-muted)]" : "text-[var(--text-primary)]"}>
                                #{idx + 1} {det.class_name} · {(det.confidence * 100).toFixed(0)}%
                                {isFp ? " (Dismissed FP)" : isConf ? " (Remaining defect)" : ""}
                              </span>
                              {!readOnlyCrew && (
                                <div className="flex items-center gap-1">
                                  <button
                                    type="button"
                                    disabled={updatingAfterIdx === idx}
                                    onClick={() => void handleAfterDetectionStatus(idx, "false_positive")}
                                    className={`rounded px-2 py-0.5 text-[10px] font-medium transition-colors ${
                                      isFp
                                        ? "bg-[#71717a]/30 text-[var(--text-primary)]"
                                        : "border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                                    }`}
                                  >
                                    False Alarm
                                  </button>
                                  <button
                                    type="button"
                                    disabled={updatingAfterIdx === idx}
                                    onClick={() => void handleAfterDetectionStatus(idx, "confirmed")}
                                    className={`rounded px-2 py-0.5 text-[10px] font-medium transition-colors ${
                                      isConf
                                        ? "bg-[#f59e0b]/25 text-[var(--accent-text)]"
                                        : "border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--accent-text)]"
                                    }`}
                                  >
                                    Still Damaged
                                  </button>
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                    {detail.inspection.resolution_note && (
                      <p className="text-[11px] text-[var(--text-secondary)]">
                        Crew note: {detail.inspection.resolution_note}
                      </p>
                    )}
                  </div>
                </div>
              )}

              {showSlider && detail.inspection.resolution_note && (
                <p className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-[11px] text-[var(--text-secondary)]">
                  <strong>Crew note:</strong> {detail.inspection.resolution_note}
                </p>
              )}

              {!isResolved && !readOnlyCrew && (
                <div className="rounded-lg border border-[#fbbf24]/40 bg-[var(--bg-surface)] p-3.5 text-xs space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold text-[var(--text-primary)]">
                      Officer Audit Decision (Existing Crew Photo)
                    </span>
                    <span className="text-[11px] text-[var(--text-secondary)]">
                      Approve &amp; close ticket without re-uploading, or reject back to crew.
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      type="text"
                      value={auditNote}
                      onChange={(e) => setAuditNote(e.target.value)}
                      placeholder="Optional officer audit remarks..."
                      className="min-w-[200px] flex-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
                    />
                    <Button
                      type="button"
                      size="sm"
                      disabled={auditingRepair}
                      onClick={() => void handleAuditRepair("approve")}
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                      {auditingRepair ? "Saving..." : "Approve Crew Proof & Resolve"}
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      disabled={auditingRepair}
                      onClick={() => void handleAuditRepair("reject")}
                    >
                      <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                      Reject Back to Crew
                    </Button>
                  </div>
                </div>
              )}
            </div>
          )}

          {(detail.audit_timeline ?? []).length > 0 && (
            <div className="mt-4 space-y-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3 text-xs">
              <div className="font-semibold text-[var(--text-primary)]">
                Ticket Lifecycle Audit Trail ({detail.audit_timeline!.length})
              </div>
              <div className="space-y-1">
                {detail.audit_timeline!.map((ev) => (
                  <div key={ev.id} className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                    <span>
                      <span className="font-medium text-[var(--accent-text)]">
                        {formatAuditAction(ev.action)}
                      </span>
                      <span className="ml-1.5 text-[var(--text-primary)]">by {ev.actor_name}</span>
                    </span>
                    <span className="font-mono text-[var(--text-muted)]">
                      {formatLocalTimestamp(ev.created_at)}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {!readOnlyCrew && (
            <>
              {(detail.inspection.has_after_image || isResolved) && (
                <div className="mt-4 flex items-center justify-between border-t border-[var(--border-subtle)] pt-3 text-xs">
                  <span className="text-[var(--text-secondary)]">
                    Need to replace the current After-Repair verification photo?
                  </span>
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    onClick={() => setShowUploadOverride((v) => !v)}
                  >
                    {showUploadOverride ? "Hide Upload Form" : "Re-upload After Photo"}
                  </Button>
                </div>
              )}

              {(!detail.inspection.has_after_image || showUploadOverride) && !isResolved && (
                <form onSubmit={handleVerifyAfter} className="mt-4 space-y-3 border-t border-[var(--border-subtle)] pt-4">
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <label className="mb-1 block text-xs text-[var(--text-secondary)]">
                        Upload After-Repair road photo
                      </label>
                      <input
                        type="file"
                        accept=".jpg,.jpeg,.png,.webp"
                        onChange={(e) => setAfterFile(e.target.files?.[0] ?? null)}
                        className="block w-full text-xs text-[var(--text-secondary)] file:mr-3 file:rounded-md file:border file:border-[var(--border-subtle)] file:bg-[var(--bg-surface)] file:px-3 file:py-1.5 file:text-xs file:font-medium file:text-[var(--text-primary)]"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs text-[var(--text-secondary)]">
                        Completion / contractor note
                      </label>
                      <input
                        type="text"
                        value={resolutionNote}
                        onChange={(e) => setResolutionNote(e.target.value)}
                        placeholder="e.g., Cold-mix compacted, road opened cleanly"
                        className="w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs text-[var(--text-primary)]"
                      />
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <label className="flex cursor-pointer items-center gap-2 text-xs text-[var(--text-primary)]">
                      <input
                        type="checkbox"
                        checked={markResolvedOnCheck}
                        onChange={(e) => setMarkResolvedOnCheck(e.target.checked)}
                        className="accent-[#10b981]"
                      />
                      <span>Mark ticket as Resolved (archive from active repair queue)</span>
                    </label>

                    <Button
                      type="submit"
                      size="sm"
                      disabled={!afterFile || verifyingAfter}
                    >
                      {verifyingAfter ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                      ) : (
                        <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                      )}
                      {verifyingAfter ? "Checking After-Repair Photo..." : "Verify & Close Repair Ticket"}
                    </Button>
                  </div>
                </form>
              )}
            </>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
