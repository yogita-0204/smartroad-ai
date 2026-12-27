"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  Download,
  ExternalLink,
  ImageIcon,
  RotateCcw,
  Search,
  Video,
} from "lucide-react";
import {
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
  dateFrom: "",
  dateTo: "",
  limit: 100,
};

export function InspectionsManagerClient() {
  const [filters, setFilters] = useState<InspectionFilterParams>(INITIAL_FILTERS);
  const [rows, setRows] = useState<InspectionSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const runSearch = useCallback(async (activeFilters: InspectionFilterParams) => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const data = await searchInspections(activeFilters);
      setRows(data);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Failed to query inspections."
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void runSearch(INITIAL_FILTERS);
  }, [runSearch]);

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    void runSearch(filters);
  }

  function handleReset() {
    setFilters(INITIAL_FILTERS);
    void runSearch(INITIAL_FILTERS);
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-semibold tracking-tight text-[#f1f5f9]">
          Inspection Management
        </h1>
        <p className="mt-0.5 text-sm text-[#94a3b8]">
          Search persisted SQLite inspections, inspect annotated evidence, and
          export PDF/CSV reports
        </p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Filter Inspection Records</CardTitle>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-6">
              <div className="lg:col-span-2">
                <label
                  htmlFor="insp-search"
                  className="mb-1 block text-xs text-[#94a3b8]"
                >
                  Search ID, file, or note
                </label>
                <div className="relative">
                  <Search
                    className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-[#64748b]"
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
                    className="w-full rounded-md border border-[#22324a] bg-[#0b111b] py-2 pl-8 pr-3 text-xs text-[#f1f5f9] placeholder:text-[#64748b] focus:border-[#38bdf8] focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label
                  htmlFor="insp-media-type"
                  className="mb-1 block text-xs text-[#94a3b8]"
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
                  className="w-full rounded-md border border-[#22324a] bg-[#0b111b] px-2.5 py-2 text-xs text-[#f1f5f9]"
                >
                  <option value="">All media</option>
                  <option value="image">Image</option>
                  <option value="video">Video</option>
                </select>
              </div>

              <div>
                <label
                  htmlFor="insp-damage-class"
                  className="mb-1 block text-xs text-[#94a3b8]"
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
                  className="w-full rounded-md border border-[#22324a] bg-[#0b111b] px-2.5 py-2 text-xs text-[#f1f5f9]"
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
                  className="mb-1 block text-xs text-[#94a3b8]"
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
                  className="w-full rounded-md border border-[#22324a] bg-[#0b111b] px-2.5 py-2 text-xs text-[#f1f5f9]"
                >
                  <option value="">Any status</option>
                  <option value="pending">Pending</option>
                  <option value="confirmed">Confirmed</option>
                  <option value="uncertain">Uncertain</option>
                  <option value="rejected">Rejected</option>
                </select>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label
                    htmlFor="insp-date-from"
                    className="mb-1 block text-xs text-[#94a3b8]"
                  >
                    From
                  </label>
                  <input
                    id="insp-date-from"
                    type="date"
                    value={filters.dateFrom ?? ""}
                    onChange={(e) =>
                      setFilters((prev) => ({ ...prev, dateFrom: e.target.value }))
                    }
                    className="w-full rounded-md border border-[#22324a] bg-[#0b111b] px-2 py-2 text-xs text-[#f1f5f9]"
                  />
                </div>
                <div>
                  <label
                    htmlFor="insp-date-to"
                    className="mb-1 block text-xs text-[#94a3b8]"
                  >
                    To
                  </label>
                  <input
                    id="insp-date-to"
                    type="date"
                    value={filters.dateTo ?? ""}
                    onChange={(e) =>
                      setFilters((prev) => ({ ...prev, dateTo: e.target.value }))
                    }
                    className="w-full rounded-md border border-[#22324a] bg-[#0b111b] px-2 py-2 text-xs text-[#f1f5f9]"
                  />
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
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
          </form>
        </CardContent>
      </Card>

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
          <CardTitle>Saved Inspections ({rows.length})</CardTitle>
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
              className="rounded-md border border-dashed border-[#22324a] bg-[#0b111b]/60 p-8 text-center"
            >
              <p className="text-sm font-medium text-[#f1f5f9]">
                No matching inspections found
              </p>
              <p className="mt-1 text-xs text-[#94a3b8]">
                Adjust your filters or create an image/video inspection once
                trained weights are available.
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-[#22324a] text-[#94a3b8]">
                    <th className="py-2.5 pr-3 font-medium">ID</th>
                    <th className="py-2.5 pr-3 font-medium">Media</th>
                    <th className="py-2.5 pr-3 font-medium">Classes</th>
                    <th className="py-2.5 pr-3 font-medium">Verification</th>
                    <th className="py-2.5 pr-3 font-medium">Note</th>
                    <th className="py-2.5 pr-3 font-medium">Created (UTC)</th>
                    <th className="py-2.5 font-medium text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#22324a]">
                  {rows.map((row) => (
                    <tr key={row.id} className="hover:bg-[#172334]/40">
                      <td className="py-3 pr-3 font-mono font-medium text-[#f1f5f9]">
                        <Link
                          href={`/inspections/${row.id}`}
                          className="text-[#38bdf8] hover:underline"
                        >
                          #{row.id}
                        </Link>
                      </td>
                      <td className="py-3 pr-3">
                        <span className="inline-flex items-center gap-1.5">
                          {row.media_type === "video" ? (
                            <Video className="h-3.5 w-3.5 text-[#38bdf8]" aria-hidden="true" />
                          ) : (
                            <ImageIcon className="h-3.5 w-3.5 text-[#38bdf8]" aria-hidden="true" />
                          )}
                          <span className="font-mono text-[11px] text-[#94a3b8]">
                            {row.media_ref}
                          </span>
                        </span>
                      </td>
                      <td className="py-3 pr-3">
                        <div className="flex flex-wrap gap-1">
                          {(row.classes_detected ?? []).length === 0 ? (
                            <span className="text-[#64748b]">None</span>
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
                          <span className="font-mono text-[#f1f5f9]">
                            {row.prediction_count ?? 0} total
                          </span>
                          <span className="text-[#64748b]">·</span>
                          <span className="text-[#34d399]">
                            {row.confirmed_count ?? 0} conf
                          </span>
                          <span className="text-[#fbbf24]">
                            {row.pending_count ?? 0} pend
                          </span>
                          {(row.rejected_count ?? 0) > 0 && (
                            <span className="text-[#f87171]">
                              {row.rejected_count} rej
                            </span>
                          )}
                          {(row.uncertain_count ?? 0) > 0 && (
                            <span className="text-[#94a3b8]">
                              {row.uncertain_count} unc
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="max-w-[200px] truncate py-3 pr-3 text-[#94a3b8]">
                        {row.inspector_note || "—"}
                      </td>
                      <td className="py-3 pr-3 font-mono text-[11px] text-[#94a3b8]">
                        {row.created_at.slice(0, 19).replace("T", " ")}
                      </td>
                      <td className="py-3 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          <Link
                            href={`/inspections/${row.id}`}
                            className="inline-flex items-center gap-1 rounded border border-[#22324a] bg-[#172334] px-2 py-1 text-[11px] text-[#f1f5f9] hover:bg-[#1e2d44]"
                          >
                            <ExternalLink className="h-3 w-3" aria-hidden="true" />
                            Inspect
                          </Link>
                          <a
                            href={getReportDownloadUrl(row.id, "pdf")}
                            className="inline-flex items-center gap-1 rounded border border-[#22324a] bg-[#0b111b] px-2 py-1 text-[11px] text-[#94a3b8] hover:text-[#f1f5f9]"
                          >
                            <Download className="h-3 w-3" aria-hidden="true" />
                            PDF
                          </a>
                          <a
                            href={getReportDownloadUrl(row.id, "csv")}
                            className="inline-flex items-center gap-1 rounded border border-[#22324a] bg-[#0b111b] px-2 py-1 text-[11px] text-[#94a3b8] hover:text-[#f1f5f9]"
                          >
                            CSV
                          </a>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
