import Link from "next/link";
import { ArrowRight } from "lucide-react";
import type { DashboardSummary } from "@/types/api";

export function KpiStrip({ summary }: { summary: DashboardSummary }) {
  const { review_status_counts: rev, human_agreement: agr } = summary;
  const fieldPrecPct =
    agr?.field_precision_rate !== null && agr?.field_precision_rate !== undefined
      ? `${(agr.field_precision_rate * 100).toFixed(0)}% AI accuracy on reviewed boxes`
      : "No decisive inspector reviews yet";

  return (
    <section
      aria-label="Key inspection metrics"
      className="grid grid-cols-1 divide-y divide-[#1e2d44] rounded-xl border border-[#1e2d44] bg-[#0f1724] md:grid-cols-3 md:divide-x md:divide-y-0"
    >
      {/* Metric 1 */}
      <div className="p-6">
        <div className="text-xs font-medium text-[#94a3b8]">
          Saved Road Surveys
        </div>
        <div className="mt-2 font-mono text-3xl font-semibold tracking-tight text-[#f8fafc] tabular-nums">
          {summary.total_inspections.toLocaleString()}
        </div>
        <p className="mt-2 text-xs leading-relaxed text-[#94a3b8]">
          Total road photos and dashcam video clips stored with inspection evidence.
        </p>
      </div>

      {/* Metric 2 */}
      <div className="p-6">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-medium text-[#94a3b8]">
            Awaiting Human Review
          </span>
          {rev.pending > 0 && (
            <Link
              href="/inspections?review_status=pending"
              className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap text-xs font-medium text-[#fbbf24] hover:underline"
            >
              Review queue
              <ArrowRight className="h-3 w-3" aria-hidden="true" />
            </Link>
          )}
        </div>
        <div className="mt-2 font-mono text-3xl font-semibold tracking-tight text-[#fbbf24] tabular-nums">
          {rev.pending.toLocaleString()}
          <span className="ml-2 text-sm font-normal text-[#64748b]">
            / {summary.total_detections.toLocaleString()} AI boxes
          </span>
        </div>
        <p className="mt-2 text-xs leading-relaxed text-[#94a3b8]">
          Candidate detections flagged by AI that still need an inspector to Confirm or Reject.
        </p>
      </div>

      {/* Metric 3 */}
      <div className="p-6">
        <div className="text-xs font-medium text-[#94a3b8]">
          Verified Road Defects
        </div>
        <div className="mt-2 font-mono text-3xl font-semibold tracking-tight text-[#34d399] tabular-nums">
          {rev.confirmed.toLocaleString()}
        </div>
        <p className="mt-2 text-xs leading-relaxed text-[#94a3b8]">
          Confirmed real damage ready for repair reports ·{" "}
          <span className="text-[#cbd5e1]">{fieldPrecPct}</span>.
        </p>
      </div>
    </section>
  );
}
