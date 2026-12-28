"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  HardHat,
  Loader2,
  ShieldAlert,
  ShieldCheck,
  Upload,
} from "lucide-react";
import {
  getAfterEvidenceMediaUrl,
  getAuthMe,
  getSourceMediaUrl,
  listWorkOrders,
  verifyAfterRepair,
} from "@/lib/api";
import {
  formatRoleLabel,
  formatWorkOrderStatus,
  validateImageUploadMeta,
} from "@/lib/vision-helpers";
import type { InspectionDetail, UserAccount, WorkOrderItem } from "@/types/api";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

export function CrewPortalClient() {
  const [user, setUser] = useState<UserAccount | null>(null);
  const [orders, setOrders] = useState<WorkOrderItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [activeTicketId, setActiveTicketId] = useState<number | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [note, setNote] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [lastResult, setLastResult] = useState<InspectionDetail | null>(null);

  async function refreshOrders() {
    setLoading(true);
    try {
      const me = await getAuthMe();
      setUser(me.user);
      const rows = await listWorkOrders(me.user?.role === "field_crew");
      setOrders(rows);
      if (rows.length > 0 && activeTicketId === null) {
        setActiveTicketId(rows[0].inspection_id);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Could not load work orders.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void refreshOrders();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function handleUploadProof(e: React.FormEvent, inspectionId: number) {
    e.preventDefault();
    if (!file) return;
    const err = validateImageUploadMeta(file.name, file.size);
    if (err) {
      setErrorMsg(err);
      return;
    }
    setSubmitting(true);
    setErrorMsg(null);
    try {
      const updated = await verifyAfterRepair(
        inspectionId,
        file,
        note.trim() || "Submitted repaired road proof from Field Crew portal.",
        false,
        0.22
      );
      setLastResult(updated);
      setFile(null);
      setNote("");
      await refreshOrders();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Upload failed.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[var(--text-primary)]">
            Field Crew Work-Order Portal
          </h1>
          <p className="mt-1 text-sm text-[var(--text-secondary)]">
            Assigned municipal repair jobs. Upload completed road photos for automatic background location-match &amp; pothole clearance audit.
          </p>
        </div>
        <div className="flex items-center gap-2 text-xs">
          {user ? (
            <Badge variant="info">
              {user.full_name} · {formatRoleLabel(user.role)}
            </Badge>
          ) : (
            <Link
              href="/login"
              className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5 text-[var(--text-primary)] hover:border-[var(--accent-solid)]"
            >
              Sign in as Field Crew
            </Link>
          )}
        </div>
      </div>

      {errorMsg && (
        <Card className="border-[#ef4444]/40">
          <CardContent className="flex items-center gap-2 p-4 text-xs text-red-600 dark:text-[#f87171]" role="alert">
            <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{errorMsg}</span>
          </CardContent>
        </Card>
      )}

      {lastResult && (
        <Card className={lastResult.fraud_check?.fraud_risk === "high" ? "border-[#ef4444]/50" : "border-[#10b981]/40"}>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-sm">
              {lastResult.fraud_check?.fraud_risk === "high" ? (
                <>
                  <ShieldAlert className="h-4 w-4 text-red-600 dark:text-[#f87171]" aria-hidden="true" />
                  Submitted — Flagged for Municipal Anti-Fraud Audit
                </>
              ) : (
                <>
                  <ShieldCheck className="h-4 w-4 text-emerald-700 dark:text-[#34d399]" aria-hidden="true" />
                  Repair Proof Submitted for Ticket #{lastResult.inspection.id}
                </>
              )}
            </CardTitle>
            <CardDescription>
              Scene background similarity:{" "}
              {lastResult.fraud_check?.scene_match_score !== undefined &&
              lastResult.fraud_check?.scene_match_score !== null
                ? `${(lastResult.fraud_check.scene_match_score * 100).toFixed(0)}% (${lastResult.fraud_check.fraud_risk} risk)`
                : "Checked"}
              {lastResult.reused_after_from_id
                ? ` · WARNING: Duplicate photo also used on Ticket #${lastResult.reused_after_from_id}!`
                : ""}
            </CardDescription>
          </CardHeader>
          <CardContent className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={getSourceMediaUrl(lastResult.inspection.id)}
              alt="Original road damage"
              className="max-h-52 w-full rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] object-contain"
            />
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={getAfterEvidenceMediaUrl(lastResult.inspection.id)}
              alt="After repair proof scan"
              className="max-h-52 w-full rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] object-contain"
            />
          </CardContent>
        </Card>
      )}

      {loading ? (
        <Card>
          <CardContent className="p-8 text-center text-xs text-[var(--text-secondary)]">
            Loading work orders...
          </CardContent>
        </Card>
      ) : orders.length === 0 ? (
        <Card>
          <CardContent className="space-y-3 p-8 text-center text-xs text-[var(--text-secondary)]">
            <p className="text-sm font-medium text-[var(--text-primary)]">No field work orders assigned yet</p>
            <p>
              Open any ticket as Municipal Officer and use <strong>Assign Repair Crew</strong> inside the work-order panel to dispatch a job here.
            </p>
            <Link
              href="/inspections"
              className="inline-flex items-center rounded-md bg-[#f59e0b] px-3.5 py-2 font-medium text-[#0c0d0f]"
            >
              Browse Municipal Queue
            </Link>
          </CardContent>
        </Card>
      ) : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {orders.map((wo) => {
            const isSelected = activeTicketId === wo.inspection_id;
            return (
              <Card key={wo.id} className={isSelected ? "border-[#fbbf24]/50" : undefined}>
                <CardHeader>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <CardTitle className="flex items-center gap-2 text-sm">
                      <HardHat className="h-4 w-4 text-[var(--accent-text)]" aria-hidden="true" />
                      Ticket #{wo.inspection_id} · {wo.corridor_id || wo.media_ref}
                    </CardTitle>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Badge
                        variant={
                          wo.status === "verified_resolved"
                            ? "success"
                            : wo.status === "repair_submitted"
                            ? "info"
                            : "warning"
                        }
                      >
                        {formatWorkOrderStatus(wo.status)}
                      </Badge>
                      {wo.is_overdue_sla && (
                        <Badge variant="danger">SLA Overdue</Badge>
                      )}
                    </div>
                  </div>
                  <CardDescription>
                    Crew: {wo.crew_name} {wo.contractor_name ? `(${wo.contractor_name})` : ""} · Depth:{" "}
                    {wo.depth_band} {wo.target_sla_date ? `· SLA ${wo.target_sla_date}` : ""}
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-3 text-xs">
                  <div className="flex flex-wrap items-center gap-2 text-[11px] text-[var(--text-secondary)]">
                    <span>{wo.chainage || "Road surface location"}</span>
                    <span>&bull;</span>
                    <span>{wo.citizen_report_count ?? 1} citizen report(s)</span>
                    {wo.estimated_cost_inr !== null && wo.estimated_cost_inr !== undefined && (
                      <>
                        <span>&bull;</span>
                        <span className="font-mono text-emerald-700 dark:text-[#34d399]">
                          Est. INR {wo.estimated_cost_inr.toLocaleString()}
                        </span>
                      </>
                    )}
                  </div>

                  {wo.priority_note && (
                    <p className="rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-2.5 text-[var(--text-primary)]">
                      Note: {wo.priority_note}
                    </p>
                  )}

                  {wo.reused_after_from_id && (
                    <div className="rounded border border-[#ef4444]/40 bg-[#ef4444]/10 p-2 text-red-600 dark:text-[#f87171]">
                      Anti-Fraud Alert: Duplicate photo already linked to Ticket #{wo.reused_after_from_id}
                    </div>
                  )}

                  <form
                    onSubmit={(e) => void handleUploadProof(e, wo.inspection_id)}
                    className="space-y-2.5 border-t border-[var(--border-subtle)] pt-3"
                  >
                    <label className="block text-[11px] font-medium text-[var(--text-primary)]">
                      Upload Completed Repair Photo (same road angle)
                    </label>
                    <input
                      type="file"
                      accept=".jpg,.jpeg,.png,.webp"
                      onChange={(e) => {
                        setActiveTicketId(wo.inspection_id);
                        setFile(e.target.files?.[0] ?? null);
                      }}
                      className="block w-full text-xs text-[var(--text-secondary)] file:mr-2 file:rounded file:border file:border-[var(--border-subtle)] file:bg-[var(--bg-elevated)] file:px-2.5 file:py-1 file:text-[var(--text-primary)]"
                    />
                    <input
                      type="text"
                      value={isSelected ? note : ""}
                      onFocus={() => setActiveTicketId(wo.inspection_id)}
                      onChange={(e) => {
                        setActiveTicketId(wo.inspection_id);
                        setNote(e.target.value);
                      }}
                      placeholder="Patch materials used / field remarks..."
                      className="w-full rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
                    />
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <Link
                        href={`/inspections/${wo.inspection_id}`}
                        className="text-[11px] text-[var(--accent-text)] hover:underline"
                      >
                        View Reference Ticket
                      </Link>
                      <Button
                        type="submit"
                        size="sm"
                        disabled={submitting || !file || !isSelected}
                      >
                        {submitting && isSelected ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                        ) : (
                          <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                        )}
                        Submit Repair Proof
                      </Button>
                    </div>
                  </form>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}
