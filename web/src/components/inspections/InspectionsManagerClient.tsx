"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { motion } from "framer-motion";
import {
  AlertTriangle,
  Download,
  ExternalLink,
  ImageIcon,
  RotateCcw,
  Search,
  Trash2,
  Video,
} from "lucide-react";
import {
  deleteInspection,
  getReportDownloadUrl,
  searchInspections,
  type InspectionFilterParams,
} from "@/lib/api";
import type { InspectionSummary } from "@/types/api";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";

const INITIAL_FILTERS: InspectionFilterParams = {
  search: "",
  mediaType: "",
  damageClass: "",
  reviewStatus: "",
  repairStatus: "",
  citizenOnly: false,
  dateFrom: "",
  dateTo: "",
  limit: 50,
  offset: 0,
};

function readFiltersFromUrl(): InspectionFilterParams {
  if (typeof window === "undefined") return INITIAL_FILTERS;
  const qs = new URLSearchParams(window.location.search);
  return {
    search: qs.get("search") ?? "",
    mediaType: (qs.get("media_type") as "" | "image" | "video") ?? "",
    damageClass: (qs.get("damage_class") as "" | "D00" | "D10" | "D20" | "D40") ?? "",
    reviewStatus: (qs.get("review_status") as "" | "pending" | "confirmed" | "rejected" | "uncertain") ?? "",
    repairStatus: (qs.get("repair_status") as "" | "open" | "resolved") ?? "",
    citizenOnly: qs.get("citizen_only") === "true",
    dateFrom: qs.get("date_from") ?? "",
    dateTo: qs.get("date_to") ?? "",
    limit: 50,
    offset: 0,
  };
}

export function InspectionsManagerClient() {
  const [filters, setFilters] = useState<InspectionFilterParams>(INITIAL_FILTERS);
  const [rows, setRows] = useState<InspectionSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const syncUrlParams = useCallback((f: InspectionFilterParams) => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams();
    if (f.search?.trim()) params.set("search", f.search.trim());
    if (f.mediaType) params.set("media_type", f.mediaType);
    if (f.damageClass) params.set("damage_class", f.damageClass);
    if (f.reviewStatus) params.set("review_status", f.reviewStatus);
    if (f.repairStatus) params.set("repair_status", f.repairStatus);
    if (f.citizenOnly) params.set("citizen_only", "true");
    if (f.dateFrom) params.set("date_from", f.dateFrom);
    if (f.dateTo) params.set("date_to", f.dateTo);
    const qs = params.toString();
    const nextUrl = qs ? `${window.location.pathname}?${qs}` : window.location.pathname;
    window.history.replaceState(null, "", nextUrl);
  }, []);

  const runSearch = useCallback(
    async (activeFilters: InspectionFilterParams, append = false) => {
      if (append) setLoadingMore(true);
      else setLoading(true);
      setErrorMsg(null);
      try {
        const pageSize = activeFilters.limit ?? 50;
        const data = await searchInspections(activeFilters);
        setRows((prev) => (append ? [...prev, ...data] : data));
        setHasMore(data.length >= pageSize);
      } catch (err) {
        setErrorMsg(
          err instanceof Error ? err.message : "Failed to query inspections."
        );
      } finally {
        setLoading(false);
        setLoadingMore(false);
      }
    },
    []
  );

  useEffect(() => {
    const initial = readFiltersFromUrl();
    setFilters(initial);
    void runSearch(initial);
  }, [runSearch]);

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const next = { ...filters, offset: 0 };
    setFilters(next);
    syncUrlParams(next);
    void runSearch(next, false);
  }

  function handleReset() {
    setFilters(INITIAL_FILTERS);
    syncUrlParams(INITIAL_FILTERS);
    void runSearch(INITIAL_FILTERS, false);
  }

  async function handleDelete(id: number) {
    if (typeof window !== "undefined" && !window.confirm(`Delete Inspection #${id} and its uploaded media permanently?`)) {
      return;
    }
    try {
      await deleteInspection(id);
      setRows((prev) => prev.filter((r) => r.id !== id));
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Delete failed.");
    }
  }

  function switchRepairTab(nextTab: "all" | "citizen" | "open" | "resolved") {
    const next: InspectionFilterParams = {
      ...filters,
      repairStatus: nextTab === "open" || nextTab === "resolved" ? nextTab : "",
      citizenOnly: nextTab === "citizen",
      offset: 0,
    };
    setFilters(next);
    syncUrlParams(next);
    void runSearch(next, false);
  }

  const activeQueueTab = filters.citizenOnly
    ? "citizen"
    : filters.repairStatus === "open"
      ? "open"
      : filters.repairStatus === "resolved"
        ? "resolved"
        : "all";

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-[var(--text-primary)]">
            Inspection Management
          </h1>
          <p className="mt-0.5 text-sm text-[var(--text-secondary)]">
            Review incoming citizen complaints, manage open road repair tickets, and export crew PDF/CSV reports
          </p>
        </div>
        <div
          role="group"
          aria-label="Repair ticket queue"
          className="relative inline-flex shrink-0 flex-wrap items-center self-start rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-1 sm:self-auto"
        >
          {[
            { key: "all", label: "All Tickets" },
            { key: "citizen", label: "Citizen Complaints" },
            { key: "open", label: "Open Repairs" },
            { key: "resolved", label: "Resolved Archive" },
          ].map((tab) => {
            const active = activeQueueTab === tab.key;
            return (
              <button
                key={tab.key}
                type="button"
                onClick={() => switchRepairTab(tab.key as "all" | "citizen" | "open" | "resolved")}
                className={`relative z-10 whitespace-nowrap rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                  active
                    ? "text-[var(--accent-ink)]"
                    : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                }`}
              >
                {active && (
                  <motion.span
                    layoutId="archive-filter-tab"
                    transition={{ type: "spring", duration: 0.38, bounce: 0 }}
                    className="absolute inset-0 -z-10 rounded-md bg-[#f59e0b]"
                  />
                )}
                {tab.label}
              </button>
            );
          })}
        </div>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Filter Inspection Records</CardTitle>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <div className="sm:col-span-2">
                <label
                  htmlFor="insp-search"
                  className="mb-1 block text-xs text-[var(--text-secondary)]"
                >
                  Search ID, file, or note
                </label>
                <div className="relative">
                  <Search
                    className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-[var(--text-muted)]"
                    aria-hidden="true"
                  />
                  <input
                    id="insp-search"
                    type="text"
                    value={filters.search ?? ""}
                    onChange={(e) =>
                      setFilters((prev) => ({ ...prev, search: e.target.value }))
                    }
                    placeholder="e.g., #4 or dry pass"
                    className="w-full rounded-md border border-[var(--border-strong)] bg-[var(--bg-elevated)] py-2 pl-8 pr-3 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent-solid)] focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label
                  htmlFor="insp-media-type"
                  className="mb-1 block text-xs text-[var(--text-secondary)]"
                >
                  Media type
                </label>
                <select
                  id="insp-media-type"
                  value={filters.mediaType ?? ""}
                  onChange={(e) =>
                    setFilters((prev) => ({
                      ...prev,
                      mediaType: e.target.value as "" | "image" | "video",
                    }))
                  }
                  className="w-full rounded-md border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-2.5 py-2 text-xs text-[var(--text-primary)]"
                >
                  <option value="">All media</option>
                  <option value="image">Image</option>
                  <option value="video">Video</option>
                </select>
              </div>

              <div>
                <label
                  htmlFor="insp-damage-class"
                  className="mb-1 block text-xs text-[var(--text-secondary)]"
                >
                  Damage class
                </label>
                <select
                  id="insp-damage-class"
                  value={filters.damageClass ?? ""}
                  onChange={(e) =>
                    setFilters((prev) => ({
                      ...prev,
                      damageClass: e.target.value as "" | "D00" | "D10" | "D20" | "D40",
                    }))
                  }
                  className="w-full rounded-md border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-2.5 py-2 text-xs text-[var(--text-primary)]"
                >
                  <option value="">All classes</option>
                  <option value="D00">D00 · Longitudinal</option>
                  <option value="D10">D10 · Transverse</option>
                  <option value="D20">D20 · Alligator</option>
                  <option value="D40">D40 · Pothole</option>
                </select>
              </div>

              <div>
                <label
                  htmlFor="insp-review-status"
                  className="mb-1 block text-xs text-[var(--text-secondary)]"
                >
                  Review status
                </label>
                <select
                  id="insp-review-status"
                  value={filters.reviewStatus ?? ""}
                  onChange={(e) =>
                    setFilters((prev) => ({
                      ...prev,
                      reviewStatus: e.target.value as "" | "pending" | "confirmed" | "rejected" | "uncertain",
                    }))
                  }
                  className="w-full rounded-md border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-2.5 py-2 text-xs text-[var(--text-primary)]"
                >
                  <option value="">Any status</option>
                  <option value="pending">Pending</option>
                  <option value="confirmed">Confirmed</option>
                  <option value="uncertain">Uncertain</option>
                  <option value="rejected">Rejected</option>
                </select>
              </div>

              <div>
                <label
                  htmlFor="insp-date-from"
                  className="mb-1 block text-xs text-[var(--text-secondary)]"
                >
                  From date
                </label>
                <input
                  id="insp-date-from"
                  type="date"
                  value={filters.dateFrom ?? ""}
                  onChange={(e) =>
                    setFilters((prev) => ({ ...prev, dateFrom: e.target.value }))
                  }
                  className="w-full min-w-[140px] rounded-md border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-2.5 py-2 text-xs text-[var(--text-primary)]"
                />
              </div>

              <div>
                <label
                  htmlFor="insp-date-to"
                  className="mb-1 block text-xs text-[var(--text-secondary)]"
                >
                  To date
                </label>
                <input
                  id="insp-date-to"
                  type="date"
                  value={filters.dateTo ?? ""}
                  onChange={(e) =>
                    setFilters((prev) => ({ ...prev, dateTo: e.target.value }))
                  }
                  className="w-full min-w-[140px] rounded-md border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-2.5 py-2 text-xs text-[var(--text-primary)]"
                />
              </div>

              <div className="flex items-end gap-2">
                <Button type="submit" size="sm">
                  Apply filters
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  onClick={handleReset}
                >
                  <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                  Reset
                </Button>
              </div>
            </div>
          </form>
        </CardContent>
      </Card>

      {errorMsg && (
        <Card className="border-[#ef4444]/40">
          <CardContent className="flex items-center gap-2.5 p-4 text-xs text-red-600 dark:text-[#f87171]" role="alert">
            <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{errorMsg}</span>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <CardTitle>Saved Inspections ({rows.length})</CardTitle>
          {rows.some((r) => (r.corridor_id || "").trim() !== "") && (
            <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
              <span className="text-[var(--text-secondary)]">Corridors:</span>
              {Array.from(
                rows.reduce((map, r) => {
                  const cid = (r.corridor_id || "").trim();
                  if (!cid) return map;
                  const cur = map.get(cid) ?? { open: 0, resolved: 0 };
                  if (r.repair_status === "resolved") cur.resolved += 1;
                  else cur.open += 1;
                  map.set(cid, cur);
                  return map;
                }, new Map<string, { open: number; resolved: number }>())
              )
                .slice(0, 6)
                .map(([cid, counts]) => (
                  <button
                    key={cid}
                    type="button"
                    onClick={() => {
                      const next = { ...filters, search: cid, offset: 0 };
                      setFilters(next);
                      syncUrlParams(next);
                      void runSearch(next, false);
                    }}
                    className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-0.5 text-[var(--text-primary)] hover:border-[var(--accent-solid)]"
                  >
                    <span className="font-mono font-medium">{cid}</span>
                    {counts.open > 0 && (
                      <span className="text-[var(--accent-text)]">{counts.open} open</span>
                    )}
                    {counts.resolved > 0 && (
                      <span className="text-emerald-700 dark:text-[#34d399]">{counts.resolved} fixed</span>
                    )}
                  </button>
                ))}
            </div>
          )}
        </CardHeader>
        <CardContent>
          {loading ? (
            <div className="space-y-2" role="status" aria-busy="true">
              {Array.from({ length: 4 }).map((_, i) => (
                <Skeleton key={i} className="h-12 w-full" />
              ))}
            </div>
          ) : rows.length === 0 ? (
            <div
              role="status"
              className="rounded-md border border-dashed border-[var(--border-strong)] bg-[var(--bg-elevated)]/60 p-8 text-center"
            >
              <p className="text-sm font-medium text-[var(--text-primary)]">
                No matching inspections found
              </p>
              <p className="mt-1 text-xs text-[var(--text-secondary)]">
                Adjust your filters or create an image/video inspection once
                trained weights are available.
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-[var(--border-strong)] text-[var(--text-secondary)]">
                    <th className="py-2.5 pr-3 font-medium">ID</th>
                    <th className="py-2.5 pr-3 font-medium">Media</th>
                    <th className="hidden py-2.5 pr-3 font-medium xl:table-cell">Classes</th>
                    <th className="py-2.5 pr-3 font-medium">Verification</th>
                    <th className="hidden py-2.5 pr-4 font-medium xl:table-cell">Note</th>
                    <th className="hidden py-2.5 pr-3 font-medium xl:table-cell">Created (UTC)</th>
                    <th className="py-2.5 font-medium text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#343944]">
                  {rows.map((row) => (
                    <tr key={row.id} className="hover:bg-[var(--bg-elevated)]/40">
                      <td className="py-3 pr-3 font-mono font-medium text-[var(--text-primary)]">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <Link
                            href={`/inspections/${row.id}`}
                            className="text-[var(--accent-text)] hover:underline"
                          >
                            #{row.id}
                          </Link>
                          {row.repair_status === "resolved" ? (
                            <Badge variant="success">Resolved</Badge>
                          ) : (
                            <Badge variant="warning">Open</Badge>
                          )}
                          {(row.triage_priority === "Citizen Report" || (row.citizen_report_count ?? 1) > 1) && (
                            <Badge variant="info">Citizen</Badge>
                          )}
                        </div>
                      </td>
                      <td className="py-3 pr-3">
                        <span className="inline-flex items-center gap-1.5">
                          {row.media_type === "video" ? (
                            <Video className="h-3.5 w-3.5 shrink-0 text-[var(--accent-text)]" aria-hidden="true" />
                          ) : (
                            <ImageIcon className="h-3.5 w-3.5 shrink-0 text-[var(--accent-text)]" aria-hidden="true" />
                          )}
                          <span className="max-w-[150px] truncate font-mono text-[11px] text-[var(--text-secondary)]">
                            {row.media_ref}
                          </span>
                        </span>
                      </td>
                      <td className="hidden py-3 pr-3 xl:table-cell">
                        <div className="flex flex-wrap gap-1">
                          {(row.classes_detected ?? []).length === 0 ? (
                            <span className="text-[var(--text-muted)]">None</span>
                          ) : (
                            (row.classes_detected ?? []).map((cls) => (
                              <Badge key={cls} variant="neutral">
                                <span className="font-mono">{cls}</span>
                              </Badge>
                            ))
                          )}
                        </div>
                      </td>
                      <td className="py-3 pr-3 tabular-nums">
                        <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
                          <span className="font-mono text-[var(--text-primary)]">
                            {row.prediction_count ?? 0} total
                          </span>
                          <span className="text-[var(--text-muted)]">·</span>
                          <span className="text-emerald-700 dark:text-[#34d399]">
                            {row.confirmed_count ?? 0} conf
                          </span>
                          <span className="text-[var(--accent-text)]">
                            {row.pending_count ?? 0} pend
                          </span>
                          {(row.rejected_count ?? 0) > 0 && (
                            <span className="text-red-600 dark:text-[#f87171]">
                              {row.rejected_count} rej
                            </span>
                          )}
                          {(row.uncertain_count ?? 0) > 0 && (
                            <span className="text-[var(--text-secondary)]">
                              {row.uncertain_count} unc
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="hidden max-w-[210px] py-3 pr-4 text-[var(--text-secondary)] xl:table-cell">
                        <div className="truncate" title={row.inspector_note || ""}>
                          {row.inspector_note || "—"}
                        </div>
                        {(row.corridor_id || row.triage_priority) && (
                          <div className="mt-0.5 truncate text-[10px] text-[var(--accent-text)]">
                            {[row.corridor_id, row.triage_priority].filter(Boolean).join(" · ")}
                          </div>
                        )}
                      </td>
                      <td className="hidden py-3 pr-3 font-mono text-[11px] whitespace-nowrap text-[var(--text-secondary)] xl:table-cell">
                        {row.created_at.slice(0, 16).replace("T", " ")}
                      </td>
                      <td className="py-3 text-right">
                        <div className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap">
                          <Link
                            href={`/inspections/${row.id}`}
                            className="inline-flex items-center gap-1 rounded border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-2 py-1 text-[11px] text-[var(--text-primary)] hover:bg-[var(--bg-inset)]"
                          >
                            <ExternalLink className="h-3 w-3" aria-hidden="true" />
                            Inspect
                          </Link>
                          <a
                            href={getReportDownloadUrl(row.id, "pdf")}
                            className="inline-flex items-center gap-1 rounded border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-2 py-1 text-[11px] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                          >
                            <Download className="h-3 w-3" aria-hidden="true" />
                            PDF
                          </a>
                          <a
                            href={getReportDownloadUrl(row.id, "csv")}
                            className="inline-flex items-center gap-1 rounded border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-2 py-1 text-[11px] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                          >
                            CSV
                          </a>
                          <a
                            href={getReportDownloadUrl(row.id, "json")}
                            className="inline-flex items-center gap-1 rounded border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-2 py-1 text-[11px] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                          >
                            JSON
                          </a>
                          <button
                            type="button"
                            aria-label={`Delete inspection #${row.id}`}
                            onClick={() => void handleDelete(row.id)}
                            className="inline-flex items-center rounded border border-[var(--border-strong)] bg-[var(--bg-elevated)] p-1 text-[var(--text-secondary)] hover:border-[#ef4444]/50 hover:text-red-600 dark:text-[#f87171]"
                          >
                            <Trash2 className="h-3 w-3" aria-hidden="true" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {hasMore && (
                <div className="mt-4 flex justify-center">
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    disabled={loadingMore}
                    onClick={() => {
                      const next = { ...filters, offset: rows.length };
                      setFilters(next);
                      void runSearch(next, true);
                    }}
                  >
                    {loadingMore ? "Loading..." : "Load more inspections"}
                  </Button>
                </div>
              )}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
