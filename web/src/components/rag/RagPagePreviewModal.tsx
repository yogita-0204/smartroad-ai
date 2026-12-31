"use client";

import { useCallback, useEffect, useState } from "react";
import { BookOpenCheck, ChevronLeft, ChevronRight, FileText, Loader2, X } from "lucide-react";
import { getRagDocumentPage } from "@/lib/api";
import type { RagDocumentPagePreview } from "@/types/api";
import { Button } from "@/components/ui/button";

interface RagPagePreviewModalProps {
  sourceId: string | null;
  pageNumber?: number;
  snippetHighlight?: string | null;
  onClose: () => void;
}

export function RagPagePreviewModal({
  sourceId,
  pageNumber = 1,
  snippetHighlight,
  onClose,
}: RagPagePreviewModalProps) {
  const [pageOverride, setPageOverride] = useState<{
    sid: string;
    page: number;
  } | null>(null);
  const [preview, setPreview] = useState<RagDocumentPagePreview | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const effectivePage =
    sourceId && pageOverride?.sid === sourceId
      ? pageOverride.page
      : Math.max(1, pageNumber || 1);

  const loadPage = useCallback(async (sid: string, pg: number) => {
    setLoading(true);
    setError(null);
    try {
      const data = await getRagDocumentPage(sid, pg);
      setPreview(data);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Could not load manual page."
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!sourceId) {
      setPreview(null);
      setPageOverride(null);
      return;
    }
    void loadPage(sourceId, effectivePage);
  }, [sourceId, effectivePage, loadPage]);

  useEffect(() => {
    if (!sourceId) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [sourceId, onClose]);

  if (!sourceId) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="In-app manual page preview"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-3 sm:p-5"
      onClick={onClose}
    >
      <div
        className="flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-4 py-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2 text-xs font-semibold text-[var(--text-primary)]">
              <BookOpenCheck className="h-4 w-4 shrink-0 text-[var(--accent-text)]" aria-hidden="true" />
              <span className="truncate">
                {preview?.source_title ?? sourceId}
              </span>
            </div>
            <div className="mt-0.5 font-mono text-[11px] text-[var(--text-secondary)]">
              {preview
                ? `${preview.identifier} · Page ${preview.page_number} of ${preview.total_pages} (In-app preview — no file downloaded)`
                : `Loading ${sourceId} page ${effectivePage}...`}
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            {preview && (
              <>
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  disabled={loading || preview.page_number <= 1}
                  aria-label="Previous manual page"
                  onClick={() =>
                    setPageOverride({
                      sid: preview.source_id,
                      page: Math.max(1, preview.page_number - 1),
                    })
                  }
                >
                  <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
                  Prev
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  disabled={loading || preview.page_number >= preview.total_pages}
                  aria-label="Next manual page"
                  onClick={() =>
                    setPageOverride({
                      sid: preview.source_id,
                      page: Math.min(preview.total_pages, preview.page_number + 1),
                    })
                  }
                >
                  Next
                  <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                </Button>
              </>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close manual reader"
              className="rounded-md p-1.5 text-[var(--text-secondary)] hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="grid flex-1 grid-cols-1 gap-4 overflow-y-auto overscroll-contain p-4 lg:grid-cols-12">
          {loading && !preview ? (
            <div className="flex h-64 items-center justify-center gap-2 text-xs text-[var(--text-secondary)] lg:col-span-12">
              <Loader2 className="h-4 w-4 animate-spin text-[var(--accent-text)]" aria-hidden="true" />
              Rendering manual page inside app...
            </div>
          ) : error ? (
            <div className="rounded-lg border border-[#ef4444]/40 bg-[#ef4444]/10 p-4 text-xs text-red-600 dark:text-[#f87171] lg:col-span-12">
              {error}
            </div>
          ) : preview ? (
            <>
              <div className="lg:col-span-7">
                <div className="overflow-hidden rounded-lg border border-[var(--border-subtle)] bg-white p-1">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={preview.image_data_url}
                    alt={`${preview.source_title} page ${preview.page_number}`}
                    className="h-auto w-full object-contain"
                  />
                </div>
              </div>
              <div className="space-y-3 lg:col-span-5">
                {snippetHighlight && (
                  <div className="rounded-lg border border-[#f59e0b]/40 bg-[var(--accent-soft)] p-3 text-xs">
                    <div className="font-semibold text-[var(--accent-text)]">
                      Cited Passage
                    </div>
                    <p className="mt-1 whitespace-pre-wrap leading-relaxed text-[var(--text-primary)]">
                      {snippetHighlight}
                    </p>
                  </div>
                )}
                <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3">
                  <div className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold text-[var(--text-primary)]">
                    <FileText className="h-3.5 w-3.5 text-[var(--accent-text)]" aria-hidden="true" />
                    Page {preview.page_number} Extracted Text
                  </div>
                  <p className="whitespace-pre-wrap text-xs leading-relaxed text-[var(--text-secondary)]">
                    {preview.text || "No selectable text found on this scanned page."}
                  </p>
                </div>
              </div>
            </>
          ) : null}
        </div>
      </div>
    </div>
  );
}
