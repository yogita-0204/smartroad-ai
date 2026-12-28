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
import { RoadCorridorHero } from "@/components/ui/RoadCorridorHero";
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
    action: "Open Photo Inspection",
    icon: ImageIcon,
    accent: "text-[var(--accent-text)] bg-[#f59e0b]/12 border-[#f59e0b]/30",
  },
  {
    href: "/inspect/video",
    title: "Analyze Survey Video",
    description:
      "Scan dashcam footage frame-by-frame, group repeated potholes into tracks, and review keyframes.",
    action: "Open Survey Video",
    icon: Video,
    accent: "text-emerald-700 dark:text-[#34d399] bg-[#10b981]/12 border-[#10b981]/30",
  },
  {
    href: "/guidance",
    title: "Ask Repair Manuals",
    description:
      "Search loaded highway asphalt and concrete maintenance manuals with exact page citations.",
    action: "Open Repair Guide",
    icon: BookOpenCheck,
    accent: "text-orange-700 dark:text-[#fb923c] bg-[#f97316]/12 border-[#f97316]/30",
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
      <RoadCorridorHero
        variant="compact"
        badgeText="Municipal Road Operations"
        headline="Road Maintenance Overview"
        subline="Review reported road hazards, assign repair crews, and confirm completed roadwork across your city."
      />

      {/* Action Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h2 className="font-display text-lg font-semibold tracking-tight text-[var(--text-primary)]">
            Operations &amp; Priority Actions
          </h2>
          <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
            Start a road inspection or filter tickets waiting for verification below.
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
              className="road-card-interactive group flex flex-col justify-between rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5 hover:border-[#f59e0b]/45 hover:bg-[var(--bg-elevated)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#f59e0b]"
            >
              <div>
                <div className="flex items-center gap-3">
                  <span
                    className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border ${wf.accent}`}
                  >
                    <Icon className="h-4 w-4" aria-hidden="true" />
                  </span>
                  <h2 className="text-sm font-semibold text-[var(--text-primary)]">
                    {wf.title}
                  </h2>
                </div>
                <p className="mt-3 text-xs leading-relaxed text-[var(--text-secondary)]">
                  {wf.description}
                </p>
              </div>
              <div className="mt-4 inline-flex items-center gap-1.5 text-xs font-medium text-[var(--accent-text)]">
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
                className="mt-0.5 h-5 w-5 shrink-0 text-red-600 dark:text-[#f87171]"
                aria-hidden="true"
              />
              <div>
                <h2 className="text-sm font-semibold text-[var(--text-primary)]">
                  Cannot reach inspection backend
                </h2>
                <p className="mt-1 text-xs text-[var(--text-secondary)]">{error}</p>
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
