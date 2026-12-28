"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  CheckCircle2,
  Clock,
  HardHat,
  Search,
  ShieldCheck,
  Users,
  Wrench,
} from "lucide-react";
import {
  getAfterSourceMediaUrl,
  getPublicTicket,
  getSourceMediaUrl,
  listPublicTickets,
} from "@/lib/api";
import {
  formatAuditAction,
  formatLocalTimestamp,
  formatWorkOrderStatus,
} from "@/lib/vision-helpers";
import type { InspectionDetail, InspectionSummary } from "@/types/api";
import { BeforeAfterSlider } from "@/components/inspections/BeforeAfterSlider";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

function getStageIndex(detail: InspectionDetail): number {
  const insp = detail.inspection;
  if (insp.repair_status === "resolved") return 3;
  if (insp.has_after_image || insp.work_order_status === "repair_submitted") return 2;
  if ((detail.work_order && detail.work_order.id) || insp.work_order_status === "crew_assigned") {
    return 1;
  }
  return 0;
}

const STAGES = [
  { label: "Reported", desc: "Hazard photo & location logged" },
  { label: "Crew Assigned", desc: "PWD officer dispatched repair team" },
  { label: "Repair Uploaded", desc: "Crew uploaded post-fix road photo" },
  { label: "Verified Fixed", desc: "Before vs After audit closed ticket" },
];

export function CitizenTrackClient() {
  const searchParams = useSearchParams();
  const initialId = Number(searchParams.get("id") || "0") || null;

  const [tickets, setTickets] = useState<InspectionSummary[]>([]);
  const [searchQuery, setSearchQuery] = useState("");
  const [selected, setSelected] = useState<InspectionDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  async function loadList(query = "") {
    setLoading(true);
    setErrorMsg(null);
    try {
      const rows = await listPublicTickets(query);
      setTickets(rows);
      const targetId = initialId || rows[0]?.id || null;
      if (targetId && !selected) {
        try {
          const detail = await getPublicTicket(targetId);
          setSelected(detail);
        } catch {
          // ignore if missing
        }
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Could not load public tickets.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadList("");
    const onAuth = () => {
      setSelected(null);
      void loadList("");
    };
    window.addEventListener("smartroad-auth-changed", onAuth);
    return () => window.removeEventListener("smartroad-auth-changed", onAuth);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function handleSelectTicket(id: number) {
    setErrorMsg(null);
    try {
      const d = await getPublicTicket(id);
      setSelected(d);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Could not load ticket details.");
    }
  }

  const stageIdx = selected ? getStageIndex(selected) : 0;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[var(--text-primary)]">
            Track Your Road Complaints
          </h1>
          <p className="mt-1 text-sm text-[var(--text-secondary)]">
            Follow only the complaints you submitted or supported — from crew dispatch to verified Before/After repair proof.
          </p>
        </div>
        <Link
          href="/report"
          className="inline-flex items-center gap-1.5 rounded-md bg-[#f59e0b] px-3.5 py-2 text-xs font-medium text-[#0c0d0f] hover:bg-[#fbbf24]"
        >
          Report Another Spot
        </Link>
      </div>

      {errorMsg && (
        <Card className="border-[#ef4444]/40">
          <CardContent className="p-4 text-xs text-red-600 dark:text-[#f87171]" role="alert">
            {errorMsg}
          </CardContent>
        </Card>
      )}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Left: Searchable Public Tickets */}
        <Card className="lg:col-span-5">
          <CardHeader>
            <CardTitle className="text-sm">Your Submitted Tickets</CardTitle>
            <CardDescription>Search your complaints by Ticket #ID, road corridor, or landmark.</CardDescription>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void loadList(searchQuery);
              }}
              className="mt-2 flex gap-2"
            >
              <label htmlFor="track-search" className="sr-only">
                Search ticket or road
              </label>
              <input
                id="track-search"
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Ticket #20 or MG Road..."
                className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-1.5 text-xs text-[var(--text-primary)]"
              />
              <Button type="submit" size="sm" variant="secondary">
                <Search className="h-3.5 w-3.5" aria-hidden="true" />
                Find
              </Button>
            </form>
          </CardHeader>
          <CardContent className="max-h-[540px] space-y-2 overflow-y-auto">
            {loading ? (
              <div className="py-8 text-center text-xs text-[var(--text-secondary)]">Loading public queue...</div>
            ) : tickets.length === 0 ? (
              <div className="py-8 text-center text-xs text-[var(--text-secondary)]">
                No public tickets found.
              </div>
            ) : (
              tickets.map((t) => {
                const isActive = selected?.inspection.id === t.id;
                const isFixed = t.repair_status === "resolved";
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => void handleSelectTicket(t.id)}
                    className={`w-full rounded-lg border p-3 text-left text-xs transition-colors ${
                      isActive
                        ? "border-[#fbbf24] bg-[var(--bg-elevated)]"
                        : "border-[var(--border-subtle)] bg-[var(--bg-elevated)] hover:border-[var(--border-strong)]"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono font-semibold text-[var(--text-primary)]">
                        #{t.id} · {t.corridor_id || t.media_ref}
                      </span>
                      <Badge variant={isFixed ? "success" : "warning"}>
                        {isFixed ? "Fixed" : formatWorkOrderStatus(t.work_order_status)}
                      </Badge>
                    </div>
                    <div className="mt-1 flex flex-wrap items-center justify-between gap-2 text-[11px] text-[var(--text-secondary)]">
                      <span>{t.chainage || "Road surface spot"}</span>
                      <span className="inline-flex items-center gap-1 text-[var(--accent-text)]">
                        <Users className="h-3 w-3" aria-hidden="true" />
                        {t.citizen_report_count ?? 1} reported
                      </span>
                    </div>
                  </button>
                );
              })
            )}
          </CardContent>
        </Card>

        {/* Right: Ticket Lifecycle Stepper, Before/After Slider & Audit Timeline */}
        <div className="space-y-4 lg:col-span-7">
          {!selected ? (
            <Card>
              <CardContent className="p-8 text-center text-xs text-[var(--text-secondary)]">
                Select any ticket on the left to inspect its live progress and proof photos.
              </CardContent>
            </Card>
          ) : (
            <>
              <Card>
                <CardHeader>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <CardTitle>
                        Ticket #{selected.inspection.id} — {selected.inspection.corridor_id || "Road Spot"}
                      </CardTitle>
                      <CardDescription className="mt-1">
                        {selected.inspection.chainage || selected.inspection.media_ref}
                      </CardDescription>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge variant="info">
                        {selected.inspection.citizen_report_count ?? 1} citizen report(s)
                      </Badge>
                      <Badge variant={selected.inspection.repair_status === "resolved" ? "success" : "warning"}>
                        {selected.inspection.repair_status === "resolved" ? "Verified Fixed" : "Active Repair"}
                      </Badge>
                    </div>
                  </div>
                </CardHeader>
                <CardContent className="space-y-5">
                  {/* 4-Stage Visual Stepper */}
                  <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                    {STAGES.map((st, idx) => {
                      const done = idx <= stageIdx;
                      return (
                        <div
                          key={st.label}
                          className={`rounded-lg border p-3 text-xs ${
                            done
                              ? "border-[#10b981]/40 bg-[#10b981]/10"
                              : "border-[var(--border-subtle)] bg-[var(--bg-elevated)] opacity-70"
                          }`}
                        >
                          <div className="flex items-center gap-1.5 font-semibold text-[var(--text-primary)]">
                            {done ? (
                              <CheckCircle2 className="h-3.5 w-3.5 text-emerald-700 dark:text-[#34d399]" aria-hidden="true" />
                            ) : (
                              <Clock className="h-3.5 w-3.5 text-[var(--text-muted)]" aria-hidden="true" />
                            )}
                            {st.label}
                          </div>
                          <div className="mt-1 text-[11px] text-[var(--text-secondary)]">{st.desc}</div>
                        </div>
                      );
                    })}
                  </div>

                  {selected.work_order && (
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3 text-xs">
                      <div className="flex items-center gap-2 text-[var(--text-primary)]">
                        <HardHat className="h-4 w-4 text-[var(--accent-text)]" aria-hidden="true" />
                        <span>
                          Assigned Crew: <strong>{selected.work_order.crew_name}</strong>
                          {selected.work_order.contractor_name ? ` (${selected.work_order.contractor_name})` : ""}
                        </span>
                      </div>
                      {selected.work_order.target_sla_date && (
                        <span className="font-mono text-[11px] text-[var(--text-secondary)]">
                          Target SLA: {selected.work_order.target_sla_date}
                        </span>
                      )}
                    </div>
                  )}

                  {/* Before vs After Interactive Comparison OR Before Photo */}
                  {selected.inspection.has_after_image ? (
                    <div className="space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                        <span className="font-semibold text-[var(--text-primary)]">
                          Before vs After Repair Proof
                        </span>
                        {selected.inspection.after_scene_match !== null &&
                          selected.inspection.after_scene_match !== undefined && (
                            <Badge variant={selected.inspection.after_scene_match >= 0.45 ? "success" : "warning"}>
                              Scene Match {(selected.inspection.after_scene_match * 100).toFixed(0)}%
                            </Badge>
                          )}
                      </div>
                      <BeforeAfterSlider
                        beforeUrl={getSourceMediaUrl(selected.inspection.id)}
                        afterUrl={getAfterSourceMediaUrl(selected.inspection.id)}
                      />
                    </div>
                  ) : (
                    <div className="space-y-1.5">
                      <div className="text-xs font-medium text-[var(--text-secondary)]">
                        Reported Hazard Photo (Privacy Protected)
                      </div>
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={getSourceMediaUrl(selected.inspection.id)}
                        alt={`Reported spot #${selected.inspection.id}`}
                        className="max-h-72 w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] object-contain"
                      />
                    </div>
                  )}
                </CardContent>
              </Card>

              <Card>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2 text-sm">
                    <ShieldCheck className="h-4 w-4 text-[#10b981]" aria-hidden="true" />
                    Public Verification Timeline
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-2 text-xs">
                  {(selected.audit_timeline ?? []).length === 0 ? (
                    <div className="flex items-center gap-2 text-[var(--text-secondary)]">
                      <Wrench className="h-3.5 w-3.5" aria-hidden="true" />
                      Ticket #{selected.inspection.id} logged on{" "}
                      {formatLocalTimestamp(selected.inspection.created_at)}.
                    </div>
                  ) : (
                    selected.audit_timeline!.map((ev) => (
                      <div
                        key={ev.id}
                        className="flex flex-wrap items-center justify-between gap-2 rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2"
                      >
                        <div>
                          <span className="font-medium text-[var(--accent-text)]">
                            {formatAuditAction(ev.action)}
                          </span>
                          <span className="ml-2 text-[var(--text-primary)]">by {ev.actor_name}</span>
                        </div>
                        <span className="font-mono text-[11px] text-[var(--text-muted)]">
                          {formatLocalTimestamp(ev.created_at)}
                        </span>
                      </div>
                    ))
                  )}
                </CardContent>
              </Card>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
