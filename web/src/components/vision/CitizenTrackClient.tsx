"use client";

import { useCallback, useEffect, useState } from "react";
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
  X,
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
  { label: "Crew Assigned", desc: "Municipal engineer assigned crew" },
  { label: "Repair Uploaded", desc: "Crew uploaded completed fix photo" },
  { label: "Verified Fixed", desc: "Final repair verification closed ticket" },
];

type StatusFilter = "all" | "open" | "assigned" | "resolved";

export function CitizenTrackClient() {
  const searchParams = useSearchParams();
  const urlTicketId = Number(searchParams.get("id") || "0") || null;

  const [tickets, setTickets] = useState<InspectionSummary[]>([]);
  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [selected, setSelected] = useState<InspectionDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [imgError, setImgError] = useState(false);

  const loadList = useCallback(
    async (query = "", preferId: number | null = urlTicketId) => {
      setLoading(true);
      setErrorMsg(null);
      try {
        const rows = await listPublicTickets(query);
        setTickets(rows);
        const targetId = preferId || rows[0]?.id || null;
        if (targetId) {
          try {
            const detail = await getPublicTicket(targetId);
            setSelected(detail);
          } catch (err) {
            if (preferId) {
              setErrorMsg(err instanceof Error ? err.message : "Could not load requested complaint.");
            }
          }
        } else {
          setSelected(null);
        }
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : "Could not load your complaints.");
      } finally {
        setLoading(false);
      }
    },
    [urlTicketId]
  );

  useEffect(() => {
    void loadList("", urlTicketId);
    const onAuth = () => {
      setSelected(null);
      void loadList("", urlTicketId);
    };
    window.addEventListener("smartroad-auth-changed", onAuth);
    return () => window.removeEventListener("smartroad-auth-changed", onAuth);
  }, [loadList, urlTicketId]);

  async function handleSelectTicket(id: number) {
    setErrorMsg(null);
    setImgError(false);
    if (typeof window !== "undefined") {
      const nextUrl = new URL(window.location.href);
      nextUrl.searchParams.set("id", String(id));
      window.history.replaceState(null, "", nextUrl.toString());
    }
    try {
      const d = await getPublicTicket(id);
      setSelected(d);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Could not load ticket details.");
    }
  }

  const filteredTickets = tickets.filter((t) => {
    if (statusFilter === "resolved") return t.repair_status === "resolved";
    if (statusFilter === "assigned")
      return t.repair_status !== "resolved" && (t.work_order_status === "crew_assigned" || t.work_order_status === "repair_submitted");
    if (statusFilter === "open")
      return t.repair_status !== "resolved" && t.work_order_status !== "crew_assigned" && t.work_order_status !== "repair_submitted";
    return true;
  });

  const stageIdx = selected ? getStageIndex(selected) : 0;
  const selectedStatusLabel = selected
    ? selected.inspection.repair_status === "resolved"
      ? "Verified Fixed"
      : formatWorkOrderStatus(selected.inspection.work_order_status)
    : "";

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[var(--text-primary)]">
            My Road Complaints
          </h1>
          <p className="mt-1 text-sm text-[var(--text-secondary)]">
            Follow the status of complaints you submitted or supported — from crew assignment to verified repair photos.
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
        {/* Left: Searchable Citizen Complaints */}
        <Card className="lg:col-span-5">
          <CardHeader className="space-y-3">
            <div>
              <CardTitle className="text-sm">Your Submitted Complaints</CardTitle>
              <CardDescription>Search by Ticket #ID, road name, or landmark.</CardDescription>
            </div>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void loadList(searchQuery, null);
              }}
              className="flex gap-2"
            >
              <label htmlFor="track-search" className="sr-only">
                Search ticket or road
              </label>
              <div className="relative flex-1">
                <input
                  id="track-search"
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Ticket #20 or MG Road..."
                  className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] py-1.5 pr-7 pl-3 text-xs text-[var(--text-primary)]"
                />
                {searchQuery && (
                  <button
                    type="button"
                    aria-label="Clear search"
                    onClick={() => {
                      setSearchQuery("");
                      void loadList("", null);
                    }}
                    className="absolute top-1/2 right-2 -translate-y-1/2 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
              <Button type="submit" size="sm" variant="secondary">
                <Search className="h-3.5 w-3.5" aria-hidden="true" />
                Find
              </Button>
            </form>
            <div className="flex flex-wrap gap-1.5 text-[11px]">
              {(
                [
                  { id: "all", label: "All" },
                  { id: "open", label: "Unassigned" },
                  { id: "assigned", label: "In Progress" },
                  { id: "resolved", label: "Fixed" },
                ] as const
              ).map((pill) => (
                <button
                  key={pill.id}
                  type="button"
                  onClick={() => setStatusFilter(pill.id)}
                  className={`rounded-md border px-2.5 py-1 font-medium transition-colors ${
                    statusFilter === pill.id
                      ? "border-[#f59e0b] bg-[var(--accent-soft)] text-[var(--accent-text)]"
                      : "border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                  }`}
                >
                  {pill.label}
                </button>
              ))}
            </div>
          </CardHeader>
          <CardContent className="max-h-[540px] space-y-2 overflow-y-auto">
            {loading ? (
              <div className="py-8 text-center text-xs text-[var(--text-secondary)]">Loading complaints...</div>
            ) : filteredTickets.length === 0 ? (
              <div className="py-8 text-center text-xs text-[var(--text-secondary)]">
                No matching complaints found.
              </div>
            ) : (
              filteredTickets.map((t) => {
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

        {/* Right: Ticket Lifecycle Stepper & Before/After Photos */}
        <div className="space-y-4 lg:col-span-7">
          {!selected ? (
            <Card>
              <CardContent className="p-8 text-center text-xs text-[var(--text-secondary)]">
                Select any complaint on the left to check its repair progress and proof photos.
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
                        {selected.inspection.chainage || selected.inspection.media_ref} · Submitted{" "}
                        {formatLocalTimestamp(selected.inspection.created_at)}
                      </CardDescription>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge variant="info">
                        {selected.inspection.citizen_report_count ?? 1} citizen report(s)
                      </Badge>
                      <Badge variant={selected.inspection.repair_status === "resolved" ? "success" : "warning"}>
                        {selectedStatusLabel}
                      </Badge>
                    </div>
                  </div>
                </CardHeader>
                <CardContent className="space-y-5">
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
                          Target Completion: {selected.work_order.target_sla_date}
                        </span>
                      )}
                    </div>
                  )}

                  {!selected.work_order && selected.inspection.repair_status !== "resolved" && (
                    <div className="rounded-lg border border-[#f59e0b]/35 bg-[var(--accent-soft)] p-3 text-xs text-[var(--accent-text)]">
                      Waiting for Municipal Officer to inspect this photo, confirm damage severity, and assign a repair crew.
                    </div>
                  )}

                  {selected.inspection.has_after_image ? (
                    <div className="space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                        <span className="font-semibold text-[var(--text-primary)]">
                          Before vs After Repair Photos
                        </span>
                        {selected.inspection.repair_status === "resolved" && (
                          <Badge variant="success">Verified Complete</Badge>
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
                      {imgError ? (
                        <div className="flex h-44 flex-col items-center justify-center gap-2 rounded-lg border border-dashed border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-4 text-center text-xs text-[var(--text-secondary)]">
                          <span>Could not display ticket photo yet. Click Refresh Photo to retry.</span>
                          <Button type="button" size="sm" variant="secondary" onClick={() => setImgError(false)}>
                            Refresh Photo
                          </Button>
                        </div>
                      ) : (
                        /* eslint-disable-next-line @next/next/no-img-element */
                        <img
                          src={getSourceMediaUrl(selected.inspection.id)}
                          alt={`Reported spot #${selected.inspection.id}`}
                          onError={() => setImgError(true)}
                          className="max-h-72 w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] object-contain"
                        />
                      )}
                    </div>
                  )}
                </CardContent>
              </Card>

              <Card>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2 text-sm">
                    <ShieldCheck className="h-4 w-4 text-[#10b981]" aria-hidden="true" />
                    Status Updates
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-2 text-xs">
                  {(selected.audit_timeline ?? []).length === 0 ? (
                    <div className="flex items-center gap-2 text-[var(--text-secondary)]">
                      <Wrench className="h-3.5 w-3.5" aria-hidden="true" />
                      Ticket #{selected.inspection.id} logged on{" "}
                      {formatLocalTimestamp(selected.inspection.created_at)}.
                      {selected.work_order?.crew_name
                        ? ` Crew ${selected.work_order.crew_name} assigned.`
                        : ""}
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
