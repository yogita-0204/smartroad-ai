"use client";

import { useState } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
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

const STATUS_META = [
  { key: "confirmed", label: "Confirmed", color: "#10b981" },
  { key: "pending", label: "Pending review", color: "#f59e0b" },
  { key: "uncertain", label: "Uncertain", color: "#38bdf8" },
  { key: "rejected", label: "Rejected", color: "#ef4444" },
];

export function DashboardCharts({ summary }: { summary: DashboardSummary }) {
  const [distView, setDistView] = useState<"confirmed" | "raw">("confirmed");
  const hasDetections =
    summary.total_detections > 0 || (summary.manual_observation_count ?? 0) > 0;
  const activeDist =
    distView === "confirmed" && summary.confirmed_class_distribution
      ? summary.confirmed_class_distribution
      : summary.class_distribution;
  const confirmedTotal = activeDist.reduce((acc, item) => acc + item.count, 0);

  const reviewData = STATUS_META.map((item) => ({
    name: item.label,
    count: summary.review_status_counts[item.key] ?? 0,
    color: item.color,
  }));

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
      <Card>
        <CardHeader className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <CardTitle>Damage Category Distribution</CardTitle>
            <CardDescription>
              {distView === "confirmed"
                ? "Human-confirmed observations (including class corrections & manual additions)"
                : "Raw AI predictions persisted in SQLite across canonical RDD2022 classes"}
            </CardDescription>
          </div>
          <div className="flex items-center gap-1">
            <Button
              type="button"
              size="sm"
              variant={distView === "confirmed" ? "default" : "secondary"}
              onClick={() => setDistView("confirmed")}
            >
              Confirmed
            </Button>
            <Button
              type="button"
              size="sm"
              variant={distView === "raw" ? "default" : "secondary"}
              onClick={() => setDistView("raw")}
            >
              Raw AI
            </Button>
          </div>
        </CardHeader>
        <CardContent>
          {!hasDetections ? (
            <div
              role="status"
              className="flex h-60 flex-col items-center justify-center rounded-md border border-dashed border-[#22324a] bg-[#0b111b]/60 px-6 text-center"
            >
              <p className="text-sm font-medium text-[#f1f5f9]">
                No road-damage detections recorded yet
              </p>
              <p className="mt-1 max-w-sm text-xs text-[#94a3b8]">
                Counts appear here once images or short videos are inspected
                with trained YOLO11n weights.
              </p>
            </div>
          ) : distView === "confirmed" && confirmedTotal === 0 ? (
            <div
              role="status"
              className="flex h-60 flex-col items-center justify-center rounded-md border border-dashed border-[#22324a] bg-[#0b111b]/60 px-6 text-center"
            >
              <p className="text-sm font-medium text-[#f1f5f9]">
                No confirmed defects in SQLite yet
              </p>
              <p className="mt-1 max-w-sm text-xs text-[#94a3b8]">
                Switch to Raw AI view or confirm detections inside Image/Video
                Studio to populate verified category totals.
              </p>
            </div>
          ) : (
            <div className="h-60 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={activeDist}
                  margin={{ top: 10, right: 12, left: -12, bottom: 0 }}
                >
                  <CartesianGrid stroke="#22324a" strokeDasharray="3 3" vertical={false} />
                  <XAxis
                    dataKey="class_name"
                    stroke="#94a3b8"
                    fontSize={12}
                    tickLine={false}
                    axisLine={false}
                  />
                  <YAxis
                    stroke="#94a3b8"
                    fontSize={12}
                    allowDecimals={false}
                    tickLine={false}
                    axisLine={false}
                  />
                  <Tooltip
                    cursor={{ fill: "rgba(56, 189, 248, 0.08)" }}
                    contentStyle={{
                      backgroundColor: "#111a28",
                      borderColor: "#22324a",
                      borderRadius: "6px",
                      color: "#f1f5f9",
                      fontSize: "12px",
                    }}
                    formatter={(value, _name, item) => [
                      value,
                      item.payload.description,
                    ]}
                  />
                  <Bar
                    dataKey="count"
                    fill={distView === "confirmed" ? "#10b981" : "#38bdf8"}
                    radius={[4, 4, 0, 0]}
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Human Verification Breakdown</CardTitle>
          <CardDescription>
            Reviewer decisions recorded separately from immutable AI predictions
          </CardDescription>
        </CardHeader>
        <CardContent>
          {summary.total_detections === 0 ? (
            <div
              role="status"
              className="flex h-60 flex-col items-center justify-center rounded-md border border-dashed border-[#22324a] bg-[#0b111b]/60 px-6 text-center"
            >
              <p className="text-sm font-medium text-[#f1f5f9]">
                No observations awaiting review
              </p>
              <p className="mt-1 max-w-sm text-xs text-[#94a3b8]">
                Pending, confirmed, uncertain, and rejected review totals are
                computed directly from the SQLite reviews table.
              </p>
            </div>
          ) : (
            <div className="h-60 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={reviewData}
                  layout="vertical"
                  margin={{ top: 10, right: 16, left: 12, bottom: 0 }}
                >
                  <CartesianGrid stroke="#22324a" strokeDasharray="3 3" horizontal={false} />
                  <XAxis
                    type="number"
                    stroke="#94a3b8"
                    fontSize={12}
                    allowDecimals={false}
                    tickLine={false}
                    axisLine={false}
                  />
                  <YAxis
                    type="category"
                    dataKey="name"
                    stroke="#94a3b8"
                    fontSize={12}
                    width={128}
                    tick={{ fontSize: 12, fill: "#94a3b8", width: 124 }}
                    tickLine={false}
                    axisLine={false}
                  />
                  <Tooltip
                    cursor={{ fill: "rgba(56, 189, 248, 0.08)" }}
                    contentStyle={{
                      backgroundColor: "#111a28",
                      borderColor: "#22324a",
                      borderRadius: "6px",
                      color: "#f1f5f9",
                      fontSize: "12px",
                    }}
                  />
                  <Bar dataKey="count" radius={[0, 4, 4, 0]}>
                    {reviewData.map((entry) => (
                      <Cell key={entry.name} fill={entry.color} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
