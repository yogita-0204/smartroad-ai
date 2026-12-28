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
      className="grid grid-cols-1 divide-y divide-[var(--border-subtle)] rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] md:grid-cols-3 md:divide-x md:divide-y-0"
    >
      {/* Metric 1 */}
      <div className="p-6">
        <div className="text-xs font-medium text-[var(--text-secondary)]">
          Saved Road Surveys
        </div>
        <div className="mt-2 font-mono text-3xl font-semibold tracking-tight text-[var(--text-primary)] tabular-nums">
          {summary.total_inspections.toLocaleString()}
        </div>
        <p className="mt-2 text-xs leading-relaxed text-[var(--text-secondary)]">
          Total road photos and dashcam video clips stored with inspection evidence.
        </p>
      </div>

      {/* Metric 2 */}
      <div className="p-6">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-medium text-[var(--text-secondary)]">
            Awaiting Human Review
          </span>
          {rev.pending > 0 && (
            <Link
              href="/inspections?review_status=pending"
              className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap text-xs font-medium text-[var(--accent-text)] hover:underline"
            >
              Review queue
              <ArrowRight className="h-3 w-3" aria-hidden="true" />
            </Link>
          )}
        </div>
        <div className="mt-2 font-mono text-3xl font-semibold tracking-tight text-[var(--accent-text)] tabular-nums">
          {rev.pending.toLocaleString()}
          <span className="ml-2 text-sm font-normal text-[var(--text-muted)]">
            / {summary.total_detections.toLocaleString()} AI boxes
          </span>
        </div>
        <p className="mt-2 text-xs leading-relaxed text-[var(--text-secondary)]">
          Candidate detections flagged by AI that still need an inspector to Confirm or Reject.
        </p>
      </div>

      {/* Metric 3 */}
      <div className="p-6">
        <div className="text-xs font-medium text-[var(--text-secondary)]">
          Verified Road Defects
        </div>
        <div className="mt-2 font-mono text-3xl font-semibold tracking-tight text-emerald-700 dark:text-[#34d399] tabular-nums">
          {rev.confirmed.toLocaleString()}
        </div>
        <p className="mt-2 text-xs leading-relaxed text-[var(--text-secondary)]">
          Confirmed real damage ready for repair reports ·{" "}
          <span className="text-[var(--text-primary)]">{fieldPrecPct}</span>.
        </p>
      </div>
    </section>
  );
}
