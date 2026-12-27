import {
  BookOpen,
  CheckCircle2,
  ClipboardList,
  ScanSearch,
} from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import type { DashboardSummary } from "@/types/api";

export function KpiStrip({ summary }: { summary: DashboardSummary }) {
  const { review_status_counts: rev, services } = summary;
  const items = [
    {
      label: "Total inspections",
      value: summary.total_inspections.toLocaleString(),
      sub: "Saved image & video records",
      icon: ClipboardList,
    },
    {
      label: "AI detections logged",
      value: summary.total_detections.toLocaleString(),
      sub: "Immutable model predictions",
      icon: ScanSearch,
    },
    {
      label: "Human verification",
      value: `${rev.confirmed} confirmed`,
      sub: `${rev.pending} pending · ${rev.rejected} rejected · ${rev.uncertain} uncertain`,
      icon: CheckCircle2,
    },
    {
      label: "Indexed KB chunks",
      value: services.chunk_count.toLocaleString(),
      sub: `${services.doc_count} approved manual(s) · ${summary.total_guidance_queries} RAG queries`,
      icon: BookOpen,
    },
  ];

  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
      {items.map((item) => {
        const Icon = item.icon;
        return (
          <Card key={item.label}>
            <CardContent className="p-5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-[#94a3b8]">
                  {item.label}
                </span>
                <Icon className="h-4 w-4 text-[#38bdf8]" aria-hidden="true" />
              </div>
              <div className="mt-2 font-mono text-2xl font-semibold tracking-tight text-[#f1f5f9] tabular-nums">
                {item.value}
              </div>
              <p className="mt-1 text-xs text-[#94a3b8] tabular-nums">
                {item.sub}
              </p>
            </CardContent>
          </Card>
        );
      })}
    </div>
  );
}
