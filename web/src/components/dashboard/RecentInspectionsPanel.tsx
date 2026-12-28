import Link from "next/link";
import { ArrowRight, ImageIcon, Video } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import type { DashboardSummary } from "@/types/api";

function getTriageBadge(priority?: string) {
  const norm = (priority || "").toLowerCase();
  if (!norm || norm === "normal") return null;
  if (norm.includes("immediate") || norm.includes("high")) {
    return <Badge variant="danger">{priority}</Badge>;
  }
  return <Badge variant="warning">{priority}</Badge>;
}

export function RecentInspectionsPanel({ summary }: { summary: DashboardSummary }) {
  const { recent_inspections } = summary;

  return (
    <Card>
      <CardHeader className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <CardTitle>Recent Road Inspections</CardTitle>
          <CardDescription className="mt-1">
            Latest photo and dashcam inspections saved in your workspace. Open any item to inspect bounding boxes, confirm defects, or download crew PDF/CSV reports.
          </CardDescription>
        </div>
        <Link
          href="/inspections"
          className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap text-xs font-medium text-[#38bdf8] hover:underline"
        >
          View full archive ({summary.total_inspections})
          <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
        </Link>
      </CardHeader>

      <CardContent>
        {recent_inspections.length === 0 ? (
          <div
            role="status"
            className="rounded-lg border border-dashed border-[#1e2d44] bg-[#080d16]/70 p-8 text-center"
          >
            <p className="text-sm font-medium text-[#f1f5f9]">
              No inspections recorded yet
            </p>
            <p className="mt-1 text-xs text-[#94a3b8]">
              Use &ldquo;Inspect Road Photo&rdquo; or &ldquo;Analyze Survey Video&rdquo; above to create your first saved inspection.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-[#1e2d44] text-[#94a3b8]">
                  <th className="py-2.5 pr-4 font-medium">Inspection</th>
                  <th className="py-2.5 pr-4 font-medium">Road / Priority</th>
                  <th className="py-2.5 pr-4 font-medium">AI Findings</th>
                  <th className="py-2.5 pr-4 font-medium">Review Progress</th>
                  <th className="hidden py-2.5 pr-4 font-medium xl:table-cell">Recorded (UTC)</th>
                  <th className="py-2.5 text-right font-medium">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1e2d44]/70">
                {recent_inspections.map((row) => {
                  const total = Math.max(row.prediction_count, 1);
                  const reviewedCount = Math.max(
                    0,
                    row.prediction_count - row.pending_count
                  );
                  const reviewedPct =
                    row.prediction_count > 0
                      ? Math.round((reviewedCount / total) * 100)
                      : 0;
                  const isVideo = row.media_type === "video";

                  return (
                    <tr
                      key={row.id}
                      className="transition-colors hover:bg-[#162234]/45"
                    >
                      <td className="py-3.5 pr-4">
                        <div className="flex items-center gap-3">
                          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[#1e2d44] bg-[#080d16] text-[#38bdf8]">
                            {isVideo ? (
                              <Video className="h-4 w-4" aria-hidden="true" />
                            ) : (
                              <ImageIcon className="h-4 w-4" aria-hidden="true" />
                            )}
                          </span>
                          <div className="min-w-0">
                            <div className="flex items-center gap-2">
                              <Link
                                href={`/inspections/${row.id}`}
                                className="font-mono text-xs font-semibold text-[#f8fafc] hover:text-[#38bdf8]"
                              >
                                #{row.id}
                              </Link>
                              <span className="rounded bg-[#162234] px-1.5 py-0.5 text-[10px] font-medium text-[#cbd5e1]">
                                {isVideo ? "Video" : "Photo"}
                              </span>
                            </div>
                            <div className="mt-0.5 max-w-[170px] truncate text-[11px] text-[#94a3b8] xl:max-w-[240px]">
                              {row.media_ref}
                            </div>
                          </div>
                        </div>
                      </td>

                      <td className="py-3.5 pr-4">
                        <div className="flex flex-wrap items-center gap-1.5">
                          {row.repair_status === "resolved" ? (
                            <Badge variant="success">Resolved</Badge>
                          ) : row.work_order_status === "repair_submitted" ? (
                            <Badge variant="info">Pending Audit</Badge>
                          ) : row.work_order_status === "crew_assigned" ? (
                            <Badge variant="info">Crew Assigned</Badge>
                          ) : (
                            getTriageBadge(row.triage_priority)
                          )}
                          {(row.citizen_report_count ?? 1) > 1 && (
                            <Badge variant="warning">
                              {row.citizen_report_count} reports
                            </Badge>
                          )}
                          {row.after_scene_match !== null &&
                            row.after_scene_match !== undefined &&
                            row.after_scene_match < 0.25 && (
                              <Badge variant="danger">
                                Match {(row.after_scene_match * 100).toFixed(0)}%
                              </Badge>
                            )}
                          {row.corridor_id ? (
                            <span className="font-mono text-[11px] text-[#cbd5e1]">
                              {row.corridor_id}
                            </span>
                          ) : !row.triage_priority && row.repair_status !== "resolved" ? (
                            <span className="text-[#64748b]">—</span>
                          ) : null}
                        </div>
                      </td>

                      <td className="py-3.5 pr-4 whitespace-nowrap font-mono text-xs text-[#f1f5f9] tabular-nums">
                        {row.prediction_count} {row.prediction_count === 1 ? "box" : "boxes"}
                      </td>

                      <td className="py-3.5 pr-4">
                        {row.prediction_count === 0 ? (
                          <span className="text-[11px] text-[#64748b]">
                            0 AI detections
                          </span>
                        ) : (
                          <div className="w-28 space-y-1.5 xl:w-36">
                            <div className="flex items-center justify-between gap-2 text-[11px] tabular-nums">
                              <span className="text-[#34d399]">
                                {row.confirmed_count} conf
                              </span>
                              <span className="text-[#fbbf24]">
                                {row.pending_count} pend
                              </span>
                            </div>
                            <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#080d16]">
                              <div
                                className="h-full rounded-full bg-[#10b981]"
                                style={{ width: `${reviewedPct}%` }}
                              />
                            </div>
                          </div>
                        )}
                      </td>

                      <td className="hidden py-3.5 pr-4 font-mono text-[11px] text-[#94a3b8] tabular-nums xl:table-cell">
                        {row.created_at.slice(0, 16).replace("T", " ")}
                      </td>

                      <td className="py-3.5 text-right">
                        <Link
                          href={`/inspections/${row.id}`}
                          className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-md border border-[#1e2d44] bg-[#162234] px-2.5 py-1.5 text-xs font-medium text-[#f1f5f9] transition-colors hover:border-[#38bdf8]/50 hover:text-[#38bdf8]"
                        >
                          Open & Review
                          <ArrowRight className="h-3 w-3" aria-hidden="true" />
                        </Link>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
