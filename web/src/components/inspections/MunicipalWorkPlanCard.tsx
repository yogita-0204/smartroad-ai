"use client";

import { useEffect, useState } from "react";
import {
  AlertTriangle,
  Calculator,
  CheckCircle2,
  Clock,
  Hammer,
  Loader2,
  RotateCcw,
  ShieldCheck,
  SlidersHorizontal,
  Users,
  Wrench,
} from "lucide-react";
import {
  getAfterEvidenceMediaUrl,
  getMunicipalRateCard,
  getSourceMediaUrl,
  getEvidenceMediaUrl,
  reopenInspection,
  updateAfterDetectionStatus,
  updateMunicipalRateCard,
  verifyAfterRepair,
} from "@/lib/api";
import { validateImageUploadMeta } from "@/lib/vision-helpers";
import type { InspectionDetail, MunicipalRateCard } from "@/types/api";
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
  routine: { badge: "info", border: "border-[#38bdf8]/40" },
  clean: { badge: "success", border: "border-[#10b981]/40" },
};

export function MunicipalWorkPlanCard({
  detail,
  onUpdated,
}: {
  detail: InspectionDetail;
  onUpdated: (next: InspectionDetail) => void;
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

  useEffect(() => {
    void (async () => {
      try {
        const rc = await getMunicipalRateCard();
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
  }, []);

  async function handleSaveRateCard(e: React.FormEvent) {
    e.preventDefault();
    setSavingRates(true);
    setRateMsg(null);
    setErrorMsg(null);
    try {
      await updateMunicipalRateCard(rateDraft);
      // Reload inspection so server recomputes work_plan from persisted SQLite rate card
      const resp = await fetch(`/api/backend/inspections/${detail.inspection.id}`, {
        cache: "no-store",
      });
      if (resp.ok) {
        onUpdated((await resp.json()) as InspectionDetail);
      }
      setRateMsg("Agency rate card saved to SQLite & budget updated.");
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
              <Wrench className="h-4 w-4 text-[#38bdf8]" aria-hidden="true" />
              Municipal Action Plan &amp; Repair Verification
            </CardTitle>
            <Badge variant={isResolved ? "success" : triageMeta.badge}>
              {isResolved ? "Repaired / Resolved" : plan?.triage_label ?? "Open"}
            </Badge>
          </div>
          <CardDescription className="mt-1">
            {plan?.triage_reason}
          </CardDescription>
        </div>

        <Button
          type="button"
          size="sm"
          variant="secondary"
          onClick={() => setShowRates((v) => !v)}
        >
          <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
          {showRates ? "Hide City Rates" : "Set City Rate-Card (SoR)"}
        </Button>
      </CardHeader>

      <CardContent className="space-y-6">
        {errorMsg && (
          <div
            role="alert"
            className="flex items-center gap-2 rounded-lg border border-[#ef4444]/40 bg-[#ef4444]/10 p-3 text-xs text-[#f87171]"
          >
            <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{errorMsg}</span>
          </div>
        )}

        {/* 1. Readable Defect Summary + Basis */}
        <div className="rounded-lg border border-[#1e2d44] bg-[#080d16] p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-medium text-[#cbd5e1]">
              {plan?.basis === "confirmed"
                ? "Verified Defect Counts (Human-Confirmed)"
                : "Pending AI Preview Counts (Confirm boxes on right to lock work order)"}
            </span>
            <span className="text-[11px] text-[#64748b]">
              {plan?.advisory_notice}
            </span>
          </div>
          <div className="mt-3 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
            {Object.entries(CLASS_DISPLAY).map(([code, label]) => {
              const cnt = countsMap?.[code] ?? 0;
              return (
                <div
                  key={code}
                  className="rounded-md border border-[#1e2d44] bg-[#0f1724] px-3 py-2.5"
                >
                  <div className="text-[11px] text-[#94a3b8]">{label}</div>
                  <div className="mt-1 font-mono text-lg font-semibold text-[#f8fafc] tabular-nums">
                    {cnt}
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* 2. Editable Municipal Rate-Card Form (Only when toggled open) */}
        {showRates && (
          <form
            onSubmit={handleSaveRateCard}
            className="space-y-4 rounded-lg border border-[#38bdf8]/40 bg-[#080d16] p-4 text-xs"
          >
            <div>
              <h3 className="font-semibold text-[#f8fafc]">
                Municipal Schedule of Rates (SoR) — Agency Inputs Only
              </h3>
              <p className="mt-0.5 text-[11px] text-[#94a3b8]">
                Enter your city or PWD&apos;s standard per-defect repair cost, crew size, and minutes per patch. SmartRoad AI multiplies confirmed counts by your entered rates — zero invented prices.
              </p>
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
              <div>
                <label className="mb-1 block text-[#94a3b8]">City / Ward Name</label>
                <input
                  type="text"
                  value={rateDraft.agency_name}
                  onChange={(e) => setRateDraft((p) => ({ ...p, agency_name: e.target.value }))}
                  placeholder="e.g., Pune Ward 4"
                  className="w-full rounded border border-[#1e2d44] bg-[#0f1724] px-2.5 py-1.5 text-[#f1f5f9]"
                />
              </div>
              <div>
                <label className="mb-1 block text-[#94a3b8]">Currency</label>
                <input
                  type="text"
                  value={rateDraft.currency}
                  onChange={(e) => setRateDraft((p) => ({ ...p, currency: e.target.value }))}
                  className="w-full rounded border border-[#1e2d44] bg-[#0f1724] px-2.5 py-1.5 text-[#f1f5f9]"
                />
              </div>
              <div>
                <label className="mb-1 block text-[#94a3b8]">Cost / Pothole (D40)</label>
                <input
                  type="number"
                  min={0}
                  step="any"
                  value={rateDraft.cost_per_pothole}
                  onChange={(e) =>
                    setRateDraft((p) => ({ ...p, cost_per_pothole: Number(e.target.value) || 0 }))
                  }
                  className="w-full rounded border border-[#1e2d44] bg-[#0f1724] px-2.5 py-1.5 text-[#f1f5f9]"
                />
              </div>
              <div>
                <label className="mb-1 block text-[#94a3b8]">Cost / Alligator (D20)</label>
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
                  className="w-full rounded border border-[#1e2d44] bg-[#0f1724] px-2.5 py-1.5 text-[#f1f5f9]"
                />
              </div>
              <div>
                <label className="mb-1 block text-[#94a3b8]">Cost / Linear Crack</label>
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
                  className="w-full rounded border border-[#1e2d44] bg-[#0f1724] px-2.5 py-1.5 text-[#f1f5f9]"
                />
              </div>
              <div>
                <label className="mb-1 block text-[#94a3b8]">Mins / Pothole</label>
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
                  className="w-full rounded border border-[#1e2d44] bg-[#0f1724] px-2.5 py-1.5 text-[#f1f5f9]"
                />
              </div>
              <div>
                <label className="mb-1 block text-[#94a3b8]">Mins / Alligator</label>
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
                  className="w-full rounded border border-[#1e2d44] bg-[#0f1724] px-2.5 py-1.5 text-[#f1f5f9]"
                />
              </div>
              <div>
                <label className="mb-1 block text-[#94a3b8]">Mins / Linear Crack</label>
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
                  className="w-full rounded border border-[#1e2d44] bg-[#0f1724] px-2.5 py-1.5 text-[#f1f5f9]"
                />
              </div>
              <div>
                <label className="mb-1 block text-[#94a3b8]">Crew (Patching)</label>
                <input
                  type="number"
                  min={0}
                  value={rateDraft.crew_size_pothole}
                  onChange={(e) =>
                    setRateDraft((p) => ({ ...p, crew_size_pothole: Number(e.target.value) || 0 }))
                  }
                  className="w-full rounded border border-[#1e2d44] bg-[#0f1724] px-2.5 py-1.5 text-[#f1f5f9]"
                />
              </div>
              <div>
                <label className="mb-1 block text-[#94a3b8]">Crew (Structural)</label>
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
                  className="w-full rounded border border-[#1e2d44] bg-[#0f1724] px-2.5 py-1.5 text-[#f1f5f9]"
                />
              </div>
            </div>
            <div className="flex items-center gap-3">
              <Button type="submit" size="sm" disabled={savingRates}>
                {savingRates ? "Saving..." : "Save City Rate-Card"}
              </Button>
              {rateMsg && <span className="text-[#34d399]">{rateMsg}</span>}
            </div>
          </form>
        )}

        {/* 3. Crew, Equipment & Rate-Card Summary + Repair Steps */}
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
          <div className="space-y-3 lg:col-span-7">
            {(plan?.repair_actions ?? []).length === 0 ? (
              <div className="rounded-lg border border-dashed border-[#1e2d44] bg-[#080d16] p-4 text-xs text-[#94a3b8]">
                No repair actions needed right now.
              </div>
            ) : (
              plan!.repair_actions.map((act) => (
                <div
                  key={act.class_code}
                  className="rounded-lg border border-[#1e2d44] bg-[#080d16] p-4 text-xs"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold text-[#f8fafc]">
                      {act.title} × {act.count}
                    </span>
                    <Badge variant={act.class_code === "D40" ? "danger" : "info"}>
                      {act.urgency}
                    </Badge>
                  </div>
                  <p className="mt-1.5 leading-relaxed text-[#cbd5e1]">{act.method}</p>
                  <ul className="mt-2 space-y-1 text-[11px] text-[#94a3b8]">
                    {act.equipment.map((eq, i) => (
                      <li key={i} className="flex items-start gap-1.5">
                        <Hammer className="mt-0.5 h-3 w-3 shrink-0 text-[#38bdf8]" aria-hidden="true" />
                        <span>{eq}</span>
                      </li>
                    ))}
                  </ul>
                  <div className="mt-2 text-[10px] text-[#64748b]">
                    Manual source: {act.manual_ref}
                  </div>
                </div>
              ))
            )}
          </div>

          <div className="lg:col-span-5">
            <div className="h-full rounded-lg border border-[#1e2d44] bg-[#080d16] p-4 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-[#f8fafc]">
                  Crew, Time &amp; Agency Budget
                </span>
                <Calculator className="h-4 w-4 text-[#38bdf8]" aria-hidden="true" />
              </div>

              {plan?.rates_configured ? (
                <div className="mt-4 space-y-3">
                  <div className="flex items-center justify-between border-b border-[#1e2d44] pb-2">
                    <span className="flex items-center gap-1.5 text-[#94a3b8]">
                      <Users className="h-3.5 w-3.5 text-[#38bdf8]" aria-hidden="true" />
                      Crew needed
                    </span>
                    <span className="shrink-0 whitespace-nowrap font-mono text-sm font-semibold text-[#f8fafc]">
                      {plan.recommended_crew_size ?? "—"} workers
                    </span>
                  </div>
                  <div className="flex items-center justify-between border-b border-[#1e2d44] pb-2">
                    <span className="flex items-center gap-1.5 text-[#94a3b8]">
                      <Clock className="h-3.5 w-3.5 text-[#38bdf8]" aria-hidden="true" />
                      Est. field time
                    </span>
                    <span className="shrink-0 whitespace-nowrap font-mono text-sm font-semibold text-[#f8fafc]">
                      {plan.estimated_hours !== null
                        ? `${plan.estimated_hours} hrs (${plan.estimated_minutes} min)`
                        : "—"}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[#94a3b8]">Indicative agency budget</span>
                    <span className="shrink-0 whitespace-nowrap font-mono text-base font-semibold text-[#34d399]">
                      {plan.currency} {plan.estimated_cost?.toLocaleString() ?? "0"}
                    </span>
                  </div>
                  <p className="pt-1 text-[11px] leading-relaxed text-[#64748b]">
                    Calculated strictly from {plan.agency_name || "saved municipal"} SoR rates ({plan.basis === "confirmed" ? "verified counts" : "pending AI preview"}).
                  </p>
                </div>
              ) : (
                <div className="mt-4 space-y-3">
                  <p className="leading-relaxed text-[#94a3b8]">
                    Cost and crew duration are not auto-guessed. Click{" "}
                    <strong className="text-[#f8fafc]">Set City Rate-Card (SoR)</strong>{" "}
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
        <div className="rounded-lg border border-[#1e2d44] bg-[#080d16] p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="flex items-center gap-2 text-xs font-semibold text-[#f8fafc]">
                <ShieldCheck className="h-4 w-4 text-[#10b981]" aria-hidden="true" />
                After-Repair Verification (Before vs After Road Check)
              </h3>
              <p className="mt-0.5 text-[11px] text-[#94a3b8]">
                Once the crew finishes repairing this road section, upload a fresh photo to check if potholes are cleared and archive this ticket as Resolved.
              </p>
            </div>
            {isResolved && (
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
            <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <div className="text-[11px] font-medium text-[#fbbf24]">
                  Before Repair ({detail.inspection.prediction_count ?? 0} AI detections logged)
                </div>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={beforeImgUrl}
                  alt="Before road repair"
                  className="max-h-56 w-full rounded-md border border-[#1e2d44] bg-[#0f1724] object-contain"
                />
              </div>
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                  <span className="font-medium text-[#34d399]">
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
                  className="max-h-56 w-full rounded-md border border-[#1e2d44] bg-[#0f1724] object-contain"
                />
                {afterDets.length > 0 && (
                  <div className="space-y-1.5 rounded-md border border-[#1e2d44] bg-[#0f1724] p-2.5 text-[11px]">
                    <div className="font-medium text-[#cbd5e1]">
                      Verify After-Repair AI Flags ({afterDets.length}):
                    </div>
                    {afterDets.map((det, idx) => {
                      const isFp = det.status === "false_positive";
                      const isConf = det.status === "confirmed";
                      return (
                        <div
                          key={idx}
                          className="flex flex-wrap items-center justify-between gap-2 border-t border-[#1e2d44]/60 pt-1.5"
                        >
                          <span className={isFp ? "line-through text-[#64748b]" : "text-[#e2e8f0]"}>
                            #{idx + 1} {det.class_name} · {(det.confidence * 100).toFixed(0)}%
                            {isFp ? " (Dismissed FP)" : isConf ? " (Remaining defect)" : ""}
                          </span>
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              disabled={updatingAfterIdx === idx}
                              onClick={() => void handleAfterDetectionStatus(idx, "false_positive")}
                              className={`rounded px-2 py-0.5 text-[10px] font-medium transition-colors ${
                                isFp
                                  ? "bg-[#64748b]/30 text-[#f8fafc]"
                                  : "border border-[#1e2d44] text-[#94a3b8] hover:text-[#f8fafc]"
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
                                  ? "bg-[#f59e0b]/25 text-[#fbbf24]"
                                  : "border border-[#1e2d44] text-[#94a3b8] hover:text-[#fbbf24]"
                              }`}
                            >
                              Still Damaged
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
                {detail.inspection.resolution_note && (
                  <p className="text-[11px] text-[#94a3b8]">
                    Crew note: {detail.inspection.resolution_note}
                  </p>
                )}
              </div>
            </div>
          )}

          <form onSubmit={handleVerifyAfter} className="mt-4 space-y-3 border-t border-[#1e2d44] pt-4">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs text-[#94a3b8]">
                  Upload After-Repair road photo
                </label>
                <input
                  type="file"
                  accept=".jpg,.jpeg,.png,.webp"
                  onChange={(e) => setAfterFile(e.target.files?.[0] ?? null)}
                  className="block w-full text-xs text-[#94a3b8] file:mr-3 file:rounded-md file:border file:border-[#1e2d44] file:bg-[#0f1724] file:px-3 file:py-1.5 file:text-xs file:font-medium file:text-[#f1f5f9]"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs text-[#94a3b8]">
                  Completion / contractor note
                </label>
                <input
                  type="text"
                  value={resolutionNote}
                  onChange={(e) => setResolutionNote(e.target.value)}
                  placeholder="e.g., Cold-mix compacted, road opened cleanly"
                  className="w-full rounded-md border border-[#1e2d44] bg-[#0f1724] px-3 py-1.5 text-xs text-[#f1f5f9]"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <label className="flex cursor-pointer items-center gap-2 text-xs text-[#cbd5e1]">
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
        </div>
      </CardContent>
    </Card>
  );
}
