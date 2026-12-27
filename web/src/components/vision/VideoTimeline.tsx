"use client";

import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { Clock } from "lucide-react";
import { formatTimestampSec } from "@/lib/vision-helpers";
import type { HeuristicEvent, Prediction } from "@/types/api";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

interface VideoTimelineProps {
  predictions: Prediction[];
  events: HeuristicEvent[];
  onSeekTimestamp: (sec: number) => void;
}

export function VideoTimeline({
  predictions,
  events,
  onSeekTimestamp,
}: VideoTimelineProps) {
  const bucketMap = new Map<string, { timeLabel: string; ts: number; count: number }>();
  for (const p of predictions) {
    const ts = p.timestamp_sec ?? 0;
    const key = formatTimestampSec(ts);
    const prev = bucketMap.get(key);
    if (prev) {
      prev.count += 1;
    } else {
      bucketMap.set(key, { timeLabel: key, ts, count: 1 });
    }
  }
  const chartData = Array.from(bucketMap.values()).sort((a, b) => a.ts - b.ts);

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <CardTitle>Timestamped Detection Timeline</CardTitle>
          <CardDescription>
            Raw AI frame detections by video timestamp (click a bar or event below to seek player)
          </CardDescription>
        </CardHeader>
        <CardContent>
          {chartData.length === 0 ? (
            <p className="text-xs text-[#94a3b8]">
              No timestamped detections recorded in sampled frames.
            </p>
          ) : (
            <div className="h-48 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={chartData}
                  margin={{ top: 8, right: 12, left: -16, bottom: 0 }}
                  onClick={(state) => {
                    const idx = state?.activeTooltipIndex;
                    if (typeof idx === "number" && chartData[idx]) {
                      onSeekTimestamp(chartData[idx].ts);
                    }
                  }}
                >
                  <CartesianGrid stroke="#22324a" strokeDasharray="3 3" vertical={false} />
                  <XAxis dataKey="timeLabel" stroke="#94a3b8" fontSize={11} tickLine={false} axisLine={false} />
                  <YAxis stroke="#94a3b8" fontSize={11} allowDecimals={false} tickLine={false} axisLine={false} />
                  <Tooltip
                    cursor={{ fill: "rgba(56, 189, 248, 0.08)" }}
                    contentStyle={{
                      backgroundColor: "#0b121e",
                      borderColor: "#2a3f5f",
                      borderRadius: "8px",
                      color: "#f8fafc",
                      fontSize: "12px",
                    }}
                    labelStyle={{ color: "#f8fafc", fontWeight: 600 }}
                    itemStyle={{ color: "#cbd5e1" }}
                  />
                  <Bar
                    dataKey="count"
                    name="Frame detections"
                    fill="#38bdf8"
                    radius={[3, 3, 0, 0]}
                    isAnimationActive={false}
                    className="cursor-pointer"
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Heuristic Event Groups ({events.length})</CardTitle>
          <CardDescription>
            Advisory temporal grouping for faster review — NOT a certified unique physical defect count
          </CardDescription>
        </CardHeader>
        <CardContent>
          {events.length === 0 ? (
            <p className="text-xs text-[#94a3b8]">No grouped events available.</p>
          ) : (
            <div className="space-y-2">
              {events.map((ev) => (
                <button
                  key={ev.group_id}
                  type="button"
                  onClick={() => onSeekTimestamp(ev.start_sec)}
                  className="flex w-full items-center justify-between rounded-md border border-[#22324a] bg-[#0b111b] px-3 py-2 text-left transition-colors hover:bg-[#172334]/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#38bdf8]"
                >
                  <div className="flex items-center gap-2.5">
                    <Clock className="h-3.5 w-3.5 text-[#38bdf8]" aria-hidden="true" />
                    <div>
                      <div className="text-xs font-medium text-[#f1f5f9]">
                        Group #{ev.group_id} · <span className="font-mono">{ev.class_name}</span>
                      </div>
                      <div className="font-mono text-[11px] text-[#94a3b8] tabular-nums">
                        {formatTimestampSec(ev.start_sec)} → {formatTimestampSec(ev.end_sec)} · {ev.observation_count} frame obs.
                      </div>
                    </div>
                  </div>
                  <Badge variant="neutral">Heuristic</Badge>
                </button>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
