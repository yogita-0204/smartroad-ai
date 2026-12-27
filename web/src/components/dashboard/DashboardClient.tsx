"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  ArrowRight,
  BookOpenCheck,
  ImageIcon,
  RefreshCw,
  Video,
} from "lucide-react";
import { getDashboardSummary } from "@/lib/api";
import type { DashboardSummary } from "@/types/api";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { KpiStrip } from "@/components/dashboard/KpiStrip";
import { DashboardCharts } from "@/components/dashboard/DashboardCharts";
import { RecentInspectionsPanel } from "@/components/dashboard/RecentInspectionsPanel";

const QUICK_WORKFLOWS = [
  {
    href: "/inspect/image",
    title: "Inspect Road Photo",
    description:
      "Upload road photos to detect potholes and cracks, verify boxes, and save crew notes.",
    action: "Open Image Studio",
    icon: ImageIcon,
    accent: "text-[#38bdf8] bg-[#38bdf8]/10 border-[#38bdf8]/25",
  },
  {
    href: "/inspect/video",
    title: "Analyze Survey Video",
    description:
      "Scan dashcam footage frame-by-frame, group repeated potholes into tracks, and review keyframes.",
    action: "Open Video Workspace",
    icon: Video,
    accent: "text-[#10b981] bg-[#10b981]/10 border-[#10b981]/25",
  },
  {
    href: "/guidance",
    title: "Ask Repair Manuals",
    description:
      "Query loaded FHWA asphalt and concrete repair standards with exact page-number citations.",
    action: "Ask Maintenance AI",
    icon: BookOpenCheck,
    accent: "text-[#fbbf24] bg-[#fbbf24]/10 border-[#fbbf24]/25",
  },
];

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

  return (
    <div className="space-y-8">
      {/* Calm Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[#f8fafc]">
            Inspection Operations
          </h1>
          <p className="mt-1 max-w-2xl text-sm leading-relaxed text-[#94a3b8]">
            Start a new road inspection, verify AI-flagged potholes and cracks,
            and review confirmed damage counts across your survey archive.
          </p>
        </div>
        <Button
          variant="secondary"
          size="sm"
          onClick={() => void load()}
          disabled={loading}
          className="self-start sm:self-auto"
        >
          <RefreshCw
            className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`}
            aria-hidden="true"
          />
          Refresh Data
        </Button>
      </div>

      {/* Quick Workflows — Every button explains itself clearly */}
      <section aria-label="Primary workflows" className="grid grid-cols-1 gap-4 md:grid-cols-3">
        {QUICK_WORKFLOWS.map((wf) => {
          const Icon = wf.icon;
          return (
            <Link
              key={wf.href}
              href={wf.href}
              className="group flex flex-col justify-between rounded-xl border border-[#1e2d44] bg-[#0f1724] p-5 transition-all duration-150 hover:border-[#324869] hover:bg-[#131e30] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#38bdf8]"
            >
              <div>
                <div className="flex items-center gap-3">
                  <span
                    className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border ${wf.accent}`}
                  >
                    <Icon className="h-4 w-4" aria-hidden="true" />
                  </span>
                  <h2 className="text-sm font-semibold text-[#f8fafc]">
                    {wf.title}
                  </h2>
                </div>
                <p className="mt-3 text-xs leading-relaxed text-[#94a3b8]">
                  {wf.description}
                </p>
              </div>
              <div className="mt-4 inline-flex items-center gap-1.5 text-xs font-medium text-[#38bdf8]">
                <span>{wf.action}</span>
                <ArrowRight
                  className="h-3.5 w-3.5 transition-transform duration-150 group-hover:translate-x-0.5"
                  aria-hidden="true"
                />
              </div>
            </Link>
          );
        })}
      </section>

      {loading && !summary ? (
        <div
          className="space-y-6"
          role="status"
          aria-busy="true"
          aria-label="Loading dashboard"
        >
          <Skeleton className="h-28 w-full rounded-xl" />
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
            <Skeleton className="h-80 w-full rounded-xl lg:col-span-7" />
            <Skeleton className="h-80 w-full rounded-xl lg:col-span-5" />
          </div>
          <Skeleton className="h-72 w-full rounded-xl" />
        </div>
      ) : error ? (
        <Card className="border-[#ef4444]/40">
          <CardContent className="flex flex-col gap-3 p-6 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-start gap-3">
              <AlertTriangle
                className="mt-0.5 h-5 w-5 shrink-0 text-[#f87171]"
                aria-hidden="true"
              />
              <div>
                <h2 className="text-sm font-semibold text-[#f1f5f9]">
                  Cannot reach inspection backend
                </h2>
                <p className="mt-1 text-xs text-[#94a3b8]">{error}</p>
              </div>
            </div>
            <Button variant="secondary" size="sm" onClick={() => void load()}>
              Retry Connection
            </Button>
          </CardContent>
        </Card>
      ) : summary ? (
        <>
          <KpiStrip summary={summary} />
          <DashboardCharts summary={summary} />
          <RecentInspectionsPanel summary={summary} />
        </>
      ) : null}
    </div>
  );
}
