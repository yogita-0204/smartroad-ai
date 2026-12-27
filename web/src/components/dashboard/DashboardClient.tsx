"use client";

import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, Download, RefreshCw } from "lucide-react";
import { getActiveLearningExportUrl, getDashboardSummary } from "@/lib/api";
import type { DashboardSummary } from "@/types/api";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { KpiStrip } from "@/components/dashboard/KpiStrip";
import { DashboardCharts } from "@/components/dashboard/DashboardCharts";
import { RecentInspectionsPanel } from "@/components/dashboard/RecentInspectionsPanel";

export function DashboardClient() {
  const [summary, setSummary] = useState<DashboardSummary | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await getDashboardSummary();
      setSummary(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load dashboard.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const agr = summary?.human_agreement;
  const fieldPrecPct =
    agr?.field_precision_rate !== null && agr?.field_precision_rate !== undefined
      ? `${(agr.field_precision_rate * 100).toFixed(1)}%`
      : "No decisive reviews yet";

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-[#f1f5f9]">
            Inspection Overview
          </h1>
          <p className="mt-0.5 text-sm text-[#94a3b8]">
            Real-time SQLite metrics, human-in-the-loop agreement, and service readiness
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {summary && (
            <Badge variant={summary.services.onnx_ready ? "success" : "info"}>
              {summary.services.onnx_ready ? "ONNX FP32 Active" : "PyTorch CPU"}
            </Badge>
          )}
          <a
            href={getActiveLearningExportUrl()}
            className="inline-flex h-8 items-center gap-1.5 rounded-md border border-[#22324a] bg-[#111a28] px-3 text-xs font-medium text-[#e2e8f0] hover:bg-[#172334]"
          >
            <Download className="h-3.5 w-3.5 text-[#38bdf8]" aria-hidden="true" />
            Export YOLO Active-Learning Zip
          </a>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => void load()}
            disabled={loading}
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`}
              aria-hidden="true"
            />
            Refresh
          </Button>
        </div>
      </div>

      {loading && !summary ? (
        <div className="space-y-4" role="status" aria-busy="true" aria-label="Loading dashboard">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
            {Array.from({ length: 4 }).map((_, i) => (
              <Skeleton key={i} className="h-28 w-full" />
            ))}
          </div>
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <Skeleton className="h-72 w-full" />
            <Skeleton className="h-72 w-full" />
          </div>
        </div>
      ) : error ? (
        <Card className="border-[#ef4444]/40">
          <CardContent className="flex flex-col gap-3 p-5 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-start gap-3">
              <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-[#f87171]" aria-hidden="true" />
              <div>
                <h2 className="text-sm font-semibold text-[#f1f5f9]">
                  Backend unavailable
                </h2>
                <p className="mt-1 text-xs text-[#94a3b8]">{error}</p>
              </div>
            </div>
            <Button variant="secondary" size="sm" onClick={() => void load()}>
              Retry
            </Button>
          </CardContent>
        </Card>
      ) : summary ? (
        <>
          <KpiStrip summary={summary} />
          {agr && (
            <Card>
              <CardContent className="flex flex-wrap items-center justify-between gap-4 p-4 text-xs">
                <div className="space-y-0.5">
                  <div className="font-semibold text-[#f1f5f9]">
                    Closed-Loop Human-vs-AI Agreement
                  </div>
                  <div className="text-[#94a3b8]">
                    Live field agreement across reviewed predictions (for dataset curation & threshold feedback, not model claims).
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-4 font-mono tabular-nums">
                  <span>
                    Field Precision:{" "}
                    <strong className="text-[#34d399]">{fieldPrecPct}</strong>
                  </span>
                  <span className="text-[#cbd5e1]">
                    Decisive: {agr.decisive_reviewed}
                  </span>
                  <span className="text-[#38bdf8]">
                    Reclassified: {agr.reclassified_total}
                  </span>
                  <span className="text-[#fbbf24]">
                    Manual Missed Added: {agr.manual_added_total}
                  </span>
                </div>
              </CardContent>
            </Card>
          )}
          <DashboardCharts summary={summary} />
          <RecentInspectionsPanel summary={summary} />
        </>
      ) : null}
    </div>
  );
}
