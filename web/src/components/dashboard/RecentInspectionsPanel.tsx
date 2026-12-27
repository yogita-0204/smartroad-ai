import Link from "next/link";
import { CheckCircle2, Clock, FileText, Video, ImageIcon } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import type { DashboardSummary } from "@/types/api";

export function RecentInspectionsPanel({ summary }: { summary: DashboardSummary }) {
  const { services, recent_inspections } = summary;

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
      <Card className="lg:col-span-2">
        <CardHeader className="flex flex-row items-center justify-between">
          <div>
            <CardTitle>Recent Inspections</CardTitle>
            <CardDescription>
              Latest inspection records persisted in local SQLite
            </CardDescription>
          </div>
          <Link
            href="/inspections"
            className="text-xs font-medium text-[#38bdf8] hover:underline"
          >
            View all
          </Link>
        </CardHeader>
        <CardContent>
          {recent_inspections.length === 0 ? (
            <div
              role="status"
              className="rounded-md border border-dashed border-[#22324a] bg-[#0b111b]/60 p-6 text-center"
            >
              <p className="text-sm font-medium text-[#f1f5f9]">
                No inspections saved in SQLite yet
              </p>
              <p className="mt-1 text-xs text-[#94a3b8]">
                Once `models/best.pt` is loaded, new image and video inspections
                will appear here with verification status counts.
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-[#22324a] text-[#94a3b8]">
                    <th className="py-2 pr-3 font-medium">ID</th>
                    <th className="py-2 pr-3 font-medium">Media</th>
                    <th className="py-2 pr-3 font-medium">Detections</th>
                    <th className="py-2 pr-3 font-medium">Verification</th>
                    <th className="py-2 font-medium">Created (UTC)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#22324a]">
                  {recent_inspections.map((row) => (
                    <tr key={row.id} className="hover:bg-[#172334]/40">
                      <td className="py-2.5 pr-3 font-mono text-[#f1f5f9]">
                        <Link
                          href={`/inspections/${row.id}`}
                          className="text-[#38bdf8] hover:underline"
                        >
                          #{row.id}
                        </Link>
                      </td>
                      <td className="py-2.5 pr-3">
                        <span className="inline-flex items-center gap-1.5 text-[#f1f5f9]">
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
                      <td className="py-2.5 pr-3 font-mono tabular-nums">
                        {row.prediction_count}
                      </td>
                      <td className="py-2.5 pr-3 tabular-nums">
                        <span className="text-[#34d399]">{row.confirmed_count} confirmed</span>
                        <span className="text-[#64748b]"> / </span>
                        <span className="text-[#fbbf24]">{row.pending_count} pending</span>
                      </td>
                      <td className="py-2.5 font-mono text-[11px] text-[#94a3b8]">
                        {row.created_at.slice(0, 19).replace("T", " ")}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Model & RAG Service Status</CardTitle>
          <CardDescription>
            Live readiness reported by FastAPI /dashboard/summary
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3 text-xs">
          <div className="flex items-center justify-between rounded-md border border-[#22324a] bg-[#0b111b] p-3">
            <div>
              <div className="font-medium text-[#f1f5f9]">YOLO11n Detector</div>
              <div className="text-[11px] text-[#94a3b8]">models/best.pt</div>
            </div>
            {services.weights_ready ? (
              <Badge variant="success">
                <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                Ready
              </Badge>
            ) : (
              <Badge variant="warning">
                <Clock className="h-3 w-3" aria-hidden="true" />
                Awaiting Kaggle
              </Badge>
            )}
          </div>

          <div className="flex items-center justify-between rounded-md border border-[#22324a] bg-[#0b111b] p-3">
            <div>
              <div className="font-medium text-[#f1f5f9]">FAISS Vector Index</div>
              <div className="text-[11px] text-[#94a3b8]">
                {services.doc_count} docs · {services.chunk_count} chunks
              </div>
            </div>
            {services.rag_index_ready ? (
              <Badge variant="success">
                <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                Ready
              </Badge>
            ) : (
              <Badge variant="danger">Not built</Badge>
            )}
          </div>

          <div className="flex items-center justify-between rounded-md border border-[#22324a] bg-[#0b111b] p-3">
            <div>
              <div className="font-medium text-[#f1f5f9]">Gemini Synthesis</div>
              <div className="text-[11px] text-[#94a3b8]">
                Server-side .env credential
              </div>
            </div>
            {services.llm_configured ? (
              <Badge variant="success">
                <FileText className="h-3 w-3" aria-hidden="true" />
                Configured
              </Badge>
            ) : (
              <Badge variant="warning">Key missing</Badge>
            )}
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
