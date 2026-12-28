"use client";

import { useState } from "react";
import Link from "next/link";
import { ArrowUpRight } from "lucide-react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  LabelList,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import type { DashboardSummary } from "@/types/api";

const CLASS_META: Record<
  string,
  { readable: string; shortDesc: string; color: string }
> = {
  D40: {
    readable: "Pothole (D40)",
    shortDesc: "Bowl-shaped road depression needing patching",
    color: "#f97316",
  },
  D20: {
    readable: "Alligator Crack (D20)",
    shortDesc: "Interconnected web-like fatigue cracking",
    color: "#10b981",
  },
  D00: {
    readable: "Longitudinal Crack (D00)",
    shortDesc: "Crack running parallel along the lane",
    color: "#38bdf8",
  },
  D10: {
    readable: "Transverse Crack (D10)",
    shortDesc: "Crack cutting across the lane width",
    color: "#a78bfa",
  },
};

const PIPELINE_ROWS = [
  {
    key: "confirmed",
    label: "Confirmed Defect",
    meaning: "Verified by an inspector as real road damage",
    barColor: "bg-[#10b981]",
    dotColor: "bg-[#10b981]",
    textColor: "text-[#34d399]",
  },
  {
    key: "pending",
    label: "Needs Human Review",
    meaning: "AI flagged this box; awaiting inspector check",
    barColor: "bg-[#f59e0b]",
    dotColor: "bg-[#f59e0b]",
    textColor: "text-[#fbbf24]",
  },
  {
    key: "uncertain",
    label: "Uncertain / Recheck",
    meaning: "Blurry, dusty, or borderline spot needing field check",
    barColor: "bg-[#38bdf8]",
    dotColor: "bg-[#38bdf8]",
    textColor: "text-[#38bdf8]",
  },
  {
    key: "rejected",
    label: "Rejected False Alarm",
    meaning: "Shadow, tar joint, or manhole wrongly flagged by AI",
    barColor: "bg-[#ef4444]",
    dotColor: "bg-[#ef4444]",
    textColor: "text-[#f87171]",
  },
];

export function DashboardCharts({ summary }: { summary: DashboardSummary }) {
  const [distView, setDistView] = useState<"confirmed" | "raw">("confirmed");

  const hasDetections =
    summary.total_detections > 0 || (summary.manual_observation_count ?? 0) > 0;

  const activeDist =
    distView === "confirmed" && summary.confirmed_class_distribution
      ? summary.confirmed_class_distribution
      : summary.class_distribution;

  const chartData = [...activeDist]
    .map((item) => {
      const meta = CLASS_META[item.class_name];
      return {
        class_name: item.class_name,
        readable: meta?.readable ?? `${item.description} (${item.class_name})`,
        shortDesc: meta?.shortDesc ?? item.description,
        color: meta?.color ?? "#38bdf8",
        count: item.count,
      };
    })
    .sort((a, b) => b.count - a.count);

  const viewTotal = chartData.reduce((acc, item) => acc + item.count, 0);
  const topDamage = chartData.find((d) => d.count > 0);
  const topSharePct =
    topDamage && viewTotal > 0
      ? Math.round((topDamage.count / viewTotal) * 100)
      : 0;

  const reviewTotal = PIPELINE_ROWS.reduce(
    (sum, item) => sum + (summary.review_status_counts[item.key] ?? 0),
    0
  );

  return (
    <section
      aria-label="Damage analytics and verification progress"
      className="grid grid-cols-1 gap-5 xl:grid-cols-12"
    >
      {/* Left: Human-Readable Damage Category Graph */}
      <Card className="xl:col-span-7">
        <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <CardTitle>What Damage Was Found</CardTitle>
            <CardDescription className="mt-1 max-w-lg">
              {distView === "confirmed"
                ? "This graph shows count of human-verified defects by damage type (including manual additions). Use this view for repair planning."
                : "This graph shows every raw box predicted by AI across uploaded media — includes unreviewed boxes and possible false alarms."}
            </CardDescription>
          </div>

          <div
            role="group"
            aria-label="Damage count source"
            className="inline-flex shrink-0 items-center rounded-lg border border-[#1e2d44] bg-[#080d16] p-1"
          >
            <Button
              type="button"
              size="sm"
              variant={distView === "confirmed" ? "default" : "ghost"}
              onClick={() => setDistView("confirmed")}
              className="h-7 px-3 text-xs"
            >
              Human-Verified
            </Button>
            <Button
              type="button"
              size="sm"
              variant={distView === "raw" ? "default" : "ghost"}
              onClick={() => setDistView("raw")}
              className="h-7 px-3 text-xs"
            >
              All AI Scans
            </Button>
          </div>
        </CardHeader>

        <CardContent>
          {!hasDetections ? (
            <div
              role="status"
              className="flex h-64 flex-col items-center justify-center rounded-lg border border-dashed border-[#1e2d44] bg-[#080d16]/70 px-6 text-center"
            >
              <p className="text-sm font-medium text-[#f1f5f9]">
                No road damage recorded yet
              </p>
              <p className="mt-1 max-w-sm text-xs text-[#94a3b8]">
                Upload a road photo or dashcam video above to see pothole and crack counts broken down here.
              </p>
            </div>
          ) : distView === "confirmed" && viewTotal === 0 ? (
            <div
              role="status"
              className="flex h-64 flex-col items-center justify-center rounded-lg border border-dashed border-[#1e2d44] bg-[#080d16]/70 px-6 text-center"
            >
              <p className="text-sm font-medium text-[#f1f5f9]">
                No confirmed defects yet
              </p>
              <p className="mt-1 max-w-sm text-xs text-[#94a3b8]">
                Switch to &ldquo;All AI Scans&rdquo; or confirm boxes inside an inspection to populate verified repair counts.
              </p>
            </div>
          ) : (
            <div className="space-y-4">
              <div className="h-56 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={chartData}
                    layout="vertical"
                    margin={{ top: 6, right: 42, left: 6, bottom: 6 }}
                    barCategoryGap="24%"
                  >
                    <CartesianGrid
                      stroke="#1e2d44"
                      strokeDasharray="3 3"
                      horizontal={false}
                    />
                    <XAxis
                      type="number"
                      stroke="#64748b"
                      fontSize={12}
                      allowDecimals={false}
                      tickLine={false}
                      axisLine={false}
                    />
                    <YAxis
                      type="category"
                      dataKey="readable"
                      width={198}
                      stroke="#cbd5e1"
                      tick={{ fontSize: 12, fill: "#cbd5e1" }}
                      tickLine={false}
                      axisLine={false}
                    />
                    <Tooltip
                      cursor={{ fill: "rgba(56, 189, 248, 0.06)" }}
                      contentStyle={{
                        backgroundColor: "#0b121e",
                        borderColor: "#2a3f5f",
                        borderRadius: "8px",
                        color: "#f8fafc",
                        fontSize: "12px",
                      }}
                      labelStyle={{ color: "#f8fafc", fontWeight: 600, marginBottom: "2px" }}
                      itemStyle={{ color: "#cbd5e1" }}
                      formatter={(value, _name, item) => [
                        `${value} detections`,
                        item.payload.shortDesc,
                      ]}
                    />
                    <Bar dataKey="count" radius={[0, 6, 6, 0]} isAnimationActive={false}>
                      {chartData.map((entry) => (
                        <Cell key={entry.class_name} fill={entry.color} />
                      ))}
                      <LabelList
                        dataKey="count"
                        position="right"
                        fill="#e2e8f0"
                        fontSize={12}
                      />
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>

              {topDamage && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#1e2d44] bg-[#080d16]/70 px-3.5 py-2.5 text-xs">
                  <span className="text-[#94a3b8]">
                    Most frequent in this view:{" "}
                    <strong className="text-[#f8fafc]">{topDamage.readable}</strong>{" "}
                    — {topDamage.count} of {viewTotal} ({topSharePct}%)
                  </span>
                  <Link
                    href={`/inspections?damage_class=${topDamage.class_name}`}
                    className="inline-flex items-center gap-1 font-medium text-[#38bdf8] hover:underline"
                  >
                    Filter {topDamage.class_name}
                    <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </Link>
                </div>
              )}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Right: Self-Explanatory Verification Pipeline (No duplicate bar chart!) */}
      <Card className="xl:col-span-5">
        <CardHeader>
          <CardTitle>Verification Progress</CardTitle>
          <CardDescription className="mt-1">
            Shows how many AI-predicted boxes have been checked by a human inspector vs still waiting in queue. Click any row to filter inspections.
          </CardDescription>
        </CardHeader>

        <CardContent className="space-y-5">
          {reviewTotal === 0 ? (
            <div
              role="status"
              className="flex h-64 flex-col items-center justify-center rounded-lg border border-dashed border-[#1e2d44] bg-[#080d16]/70 px-6 text-center"
            >
              <p className="text-sm font-medium text-[#f1f5f9]">
                No detections to review yet
              </p>
              <p className="mt-1 max-w-xs text-xs text-[#94a3b8]">
                Once AI scans an image or video, verification progress appears here.
              </p>
            </div>
          ) : (
            <>
              {/* Proportional Stacked Bar */}
              <div>
                <div className="mb-2 flex items-center justify-between text-xs text-[#94a3b8]">
                  <span>Total AI boxes tracked</span>
                  <span className="font-mono font-medium text-[#f8fafc] tabular-nums">
                    {reviewTotal.toLocaleString()} boxes
                  </span>
                </div>
                <div
                  className="flex h-3 w-full overflow-hidden rounded-full bg-[#080d16]"
                  role="img"
                  aria-label="Verification status proportions"
                >
                  {PIPELINE_ROWS.map((row) => {
                    const count = summary.review_status_counts[row.key] ?? 0;
                    const pct = reviewTotal > 0 ? (count / reviewTotal) * 100 : 0;
                    if (pct <= 0) return null;
                    return (
                      <div
                        key={row.key}
                        className={`${row.barColor} h-full transition-all duration-300`}
                        style={{ width: `${pct}%` }}
                        title={`${row.label}: ${count} (${pct.toFixed(1)}%)`}
                      />
                    );
                  })}
                </div>
              </div>

              {/* Clean Interactive Rows (largest-remainder rounding so percentages sum to 100%) */}
              <div className="divide-y divide-[#1e2d44] rounded-lg border border-[#1e2d44] bg-[#080d16]/50">
                {(() => {
                  const rawPcts = PIPELINE_ROWS.map((row) => {
                    const c = summary.review_status_counts[row.key] ?? 0;
                    const exact = reviewTotal > 0 ? (c / reviewTotal) * 100 : 0;
                    return { key: row.key, floor: Math.floor(exact), rem: exact - Math.floor(exact) };
                  });
                  const remUnits = reviewTotal > 0 ? 100 - rawPcts.reduce((s, r) => s + r.floor, 0) : 0;
                  const byRem = [...rawPcts].sort((a, b) => b.rem - a.rem);
                  const bonus = new Set<string>();
                  for (let i = 0; i < remUnits && i < byRem.length; i += 1) {
                    bonus.add(byRem[i].key);
                  }
                  const pctMap = Object.fromEntries(
                    rawPcts.map((r) => [r.key, r.floor + (bonus.has(r.key) ? 1 : 0)])
                  );

                  return PIPELINE_ROWS.map((row) => {
                    const count = summary.review_status_counts[row.key] ?? 0;
                    const pct = reviewTotal > 0 ? pctMap[row.key] ?? 0 : 0;
                    return (
                      <Link
                        key={row.key}
                        href={`/inspections?review_status=${row.key}`}
                        className="flex items-center justify-between gap-3 px-4 py-3 transition-colors hover:bg-[#162234]/60"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span
                              className={`h-2 w-2 shrink-0 rounded-full ${row.dotColor}`}
                              aria-hidden="true"
                            />
                            <span className="text-xs font-medium text-[#f1f5f9]">
                              {row.label}
                            </span>
                          </div>
                          <div className="mt-0.5 truncate pl-4 text-[11px] text-[#94a3b8]">
                            {row.meaning}
                          </div>
                        </div>
                        <div className="shrink-0 text-right font-mono tabular-nums">
                          <div className={`text-sm font-semibold ${row.textColor}`}>
                            {count}
                          </div>
                          <div className="text-[11px] text-[#64748b]">{pct}%</div>
                        </div>
                      </Link>
                    );
                  });
                })()}
              </div>
            </>
          )}
        </CardContent>
      </Card>
    </section>
  );
}
