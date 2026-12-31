"use client";

import { useCallback, useEffect, useState } from "react";
import { motion } from "framer-motion";
import {
  AlertTriangle,
  BookOpen,
  BookOpenCheck,
  History,
  Loader2,
  Send,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  Table2,
  X,
} from "lucide-react";
import {
  askRag,
  getRagHistory,
  getSystemInfo,
  listInspections,
} from "@/lib/api";
import type {
  GuidanceHistoryItem,
  InspectionSummary,
  RagCitation,
  SystemInfo,
} from "@/types/api";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { FormattedRagAnswer } from "@/components/rag/FormattedRagAnswer";
import { RagPagePreviewModal } from "@/components/rag/RagPagePreviewModal";

const QUICK_PROMPTS = [
  {
    label: "India PMGSY rainy-season potholes & primer",
    query:
      "Why do potholes develop rapidly during the rainy season in rural Indian roads and what bitumen primer steps are required?",
  },
  {
    label: "Permanent vs throw-and-roll patching",
    query:
      "For severe asphalt potholes, when should crews use semi-permanent repair vs throw-and-roll patching, and what compaction is required?",
  },
  {
    label: "Alligator cracking before overlay",
    query:
      "Before applying a thin hot-mix asphalt overlay on a pavement with D20 alligator cracking, what structural checks apply?",
  },
  {
    label: "Crack cleaning & sealing",
    query:
      "How should longitudinal and transverse cracks be cleaned and prepared before applying crack sealant?",
  },
  {
    label: "India PMGSY rural road potholes",
    query:
      "How does the NRRDA PMGSY rural roads manual specify cleaning, tack coat, and compaction for pothole patching?",
  },
];

export function MaintenanceAiClient() {
  const [sysInfo, setSysInfo] = useState<SystemInfo | null>(null);
  const [inspections, setInspections] = useState<InspectionSummary[]>([]);
  const [history, setHistory] = useState<GuidanceHistoryItem[]>([]);
  const [activeHistoryId, setActiveHistoryId] = useState<number | null>(null);

  const [showSources, setShowSources] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const [showOptions, setShowOptions] = useState(false);
  const [highlightedTag, setHighlightedTag] = useState<string | null>(null);
  const [expandedChunks, setExpandedChunks] = useState<Record<string, boolean>>({});
  const [pagePreview, setPagePreview] = useState<{
    sourceId: string;
    pageNumber: number;
    snippet?: string | null;
  } | null>(null);

  const [selectedInspectionId, setSelectedInspectionId] = useState<number | null>(null);
  const [selectedSourceId, setSelectedSourceId] = useState<string>("");
  const [mode, setMode] = useState<"qa" | "playbook">("qa");
  const [question, setQuestion] = useState("");
  const [loadingInit, setLoadingInit] = useState(true);
  const [asking, setAsking] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const loadAll = useCallback(async () => {
    setLoadingInit(true);
    setErrorMsg(null);
    try {
      const [info, insps, hist] = await Promise.all([
        getSystemInfo(),
        listInspections(undefined, 50),
        getRagHistory(undefined, 25),
      ]);
      setSysInfo(info);
      setInspections(insps);
      setHistory(hist);
      if (hist.length > 0) {
        setActiveHistoryId(hist[0].id);
      }

      if (typeof window !== "undefined") {
        const qs = new URLSearchParams(window.location.search);
        const inspParam = qs.get("inspectionId");
        if (inspParam && /^\d+$/.test(inspParam)) {
          setSelectedInspectionId(Number(inspParam));
          setShowOptions(true);
        }
        const qParam = qs.get("q");
        if (qParam) setQuestion(qParam);
      }
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Failed to load Maintenance Assistant."
      );
    } finally {
      setLoadingInit(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const activeItem =
    history.find((item) => item.id === activeHistoryId) ?? history[0] ?? null;
  const activeCitations: RagCitation[] = activeItem?.citations ?? [];

  function handleJumpToCitation(tag: string) {
    setShowSources(true);
    setHighlightedTag(tag);
    setTimeout(() => {
      const el = document.getElementById(`citation-card-${tag}`);
      if (el) {
        el.scrollIntoView({ behavior: "smooth", block: "nearest" });
      }
    }, 60);
  }

  async function handleAsk(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = question.trim();
    if (trimmed.length < 2) return;

    setAsking(true);
    setErrorMsg(null);
    setHighlightedTag(null);
    try {
      await askRag(
        trimmed,
        selectedInspectionId,
        5,
        mode,
        selectedSourceId ? [selectedSourceId] : null
      );
      const updatedHist = await getRagHistory(undefined, 25);
      setHistory(updatedHist);
      if (updatedHist.length > 0) {
        setActiveHistoryId(updatedHist[0].id);
      }
      setQuestion("");
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Assistant request failed.");
    } finally {
      setAsking(false);
    }
  }

  const ragReady =
    (sysInfo?.rag.index_ready ?? false) && (sysInfo?.rag.llm_configured ?? false);
  const manualCount = sysInfo?.rag.documents.length ?? 8;
  const drawerOpen = showSources && Boolean(activeItem && !activeItem.abstained && activeCitations.length > 0);

  return (
    <div className={drawerOpen ? "space-y-6" : "mx-auto max-w-4xl space-y-6"}>
      {/* Clean Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[var(--text-primary)]">
            Road Repair Guide
          </h1>
          <p className="mt-1 max-w-2xl text-sm leading-relaxed text-[var(--text-secondary)]">
            Ask pavement repair and maintenance questions grounded in {manualCount} loaded highway &amp; rural road engineering handbooks. Every answer cites exact manual pages.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
          <Button
            type="button"
            variant={showHistory ? "default" : "secondary"}
            size="sm"
            onClick={() => setShowHistory((v) => !v)}
          >
            <History className="h-3.5 w-3.5" aria-hidden="true" />
            Past Questions ({history.length})
          </Button>
          {activeItem && !activeItem.abstained && activeCitations.length > 0 && showSources && (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => setShowSources(false)}
            >
              <BookOpen className="h-3.5 w-3.5" aria-hidden="true" />
              Hide Sources
            </Button>
          )}
        </div>
      </div>

      {!loadingInit && sysInfo && !ragReady && (
        <Card className="border-[#f59e0b]/40">
          <CardContent className="flex items-start gap-3 p-4 text-xs text-[var(--text-secondary)]">
            <AlertTriangle
              className="mt-0.5 h-4 w-4 shrink-0 text-[var(--accent-text)]"
              aria-hidden="true"
            />
            <div>
              <p className="font-semibold text-[var(--text-primary)]">
                Repair guide is currently unavailable
              </p>
              <p className="mt-1">
                Both the handbook document index and assistant API credentials must be active.
              </p>
            </div>
          </CardContent>
        </Card>
      )}

      {errorMsg && (
        <Card className="border-[#ef4444]/40">
          <CardContent
            className="flex items-center gap-2.5 p-4 text-xs text-red-600 dark:text-[#f87171]"
            role="alert"
          >
            <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{errorMsg}</span>
          </CardContent>
        </Card>
      )}

      {/* Optional Past Questions Drawer (Hidden by default) */}
      {showHistory && (
        <section
          aria-label="Past maintenance questions"
          className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4"
        >
          <div className="mb-3 flex items-center justify-between">
            <div>
              <h2 className="text-sm font-semibold text-[var(--text-primary)]">
                Recent Questions ({history.length})
              </h2>
              <p className="text-xs text-[var(--text-secondary)]">
                Pick any previous question to view its answer and manual proof.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowHistory(false)}
              className="rounded-md p-1 text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]"
              aria-label="Close past questions"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
          {history.length === 0 ? (
            <p className="py-3 text-xs text-[var(--text-secondary)]">
              No saved questions yet. Ask one below.
            </p>
          ) : (
            <div className="max-h-64 divide-y divide-[var(--border-subtle)] overflow-y-auto rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)]">
              {history.map((item) => {
                const isSelected = activeItem?.id === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setActiveHistoryId(item.id);
                      setHighlightedTag(null);
                      setShowHistory(false);
                    }}
                    className={`flex w-full items-center justify-between gap-4 px-4 py-3 text-left transition-colors hover:bg-[var(--bg-elevated)]/60 ${
                      isSelected ? "bg-[var(--bg-elevated)]" : ""
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-xs font-medium text-[var(--text-primary)]">
                        {item.question}
                      </div>
                      <div className="mt-1 flex items-center gap-2 text-[11px] text-[var(--text-muted)]">
                        <span>
                          {item.abstained
                            ? "Not found in manuals"
                            : `${item.citations?.length ?? 0} manual citation(s)`}
                        </span>
                        {item.inspection_id && (
                          <span>· Linked to Inspection #{item.inspection_id}</span>
                        )}
                      </div>
                    </div>
                    <span className="shrink-0 font-mono text-[11px] text-[var(--text-muted)]">
                      {item.created_at.slice(0, 10)}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* Main Centered Studio (or Split cleanly ONLY when Sources panel is open) */}
      <div
        className={
          drawerOpen
            ? "grid grid-cols-1 gap-6 xl:grid-cols-12"
            : "space-y-6"
        }
      >
        {/* Focused Ask + Active Answer Column */}
        <div
          className={
            drawerOpen
              ? "space-y-6 xl:col-span-7"
              : "space-y-6"
          }
        >
          {/* Clean Question Composer */}
          <Card>
            <CardContent className="p-5 sm:p-6">
              <form onSubmit={handleAsk} className="space-y-4">
                <div>
                  <label
                    htmlFor="rag-question-input"
                    className="mb-2 block text-sm font-medium text-[var(--text-primary)]"
                  >
                    What would you like to ask the repair manuals?
                  </label>
                  <textarea
                    id="rag-question-input"
                    rows={3}
                    maxLength={1000}
                    value={question}
                    disabled={!(sysInfo?.rag.index_ready ?? false) || asking}
                    onChange={(e) => setQuestion(e.target.value)}
                    placeholder="Example: How should crews patch deep asphalt potholes in wet conditions?"
                    className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-4 py-3 text-sm leading-relaxed text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent-solid)] focus:outline-none disabled:opacity-50"
                  />
                </div>

                {/* Calm Controls Row */}
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <div
                      role="group"
                      aria-label="Answer format"
                      className="relative inline-flex items-center rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-1"
                    >
                      {(
                        [
                          { id: "qa", label: "Quick Answer" },
                          { id: "playbook", label: "Step-by-Step Repair Plan" },
                        ] as const
                      ).map((opt) => {
                        const active = mode === opt.id;
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() => setMode(opt.id)}
                            className={`relative z-10 rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                              active
                                ? "text-[var(--accent-ink)]"
                                : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                            }`}
                          >
                            {active && (
                              <motion.span
                                layoutId="rag-mode-tab"
                                transition={{ type: "spring", duration: 0.38, bounce: 0 }}
                                className="absolute inset-0 -z-10 rounded-md bg-[#f59e0b]"
                              />
                            )}
                            {opt.label}
                          </button>
                        );
                      })}
                    </div>

                    <button
                      type="button"
                      onClick={() => setShowOptions((v) => !v)}
                      className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs transition-colors ${
                        showOptions || selectedInspectionId || selectedSourceId
                          ? "border-[#fbbf24]/40 bg-[#f59e0b]/10 text-[var(--accent-text)]"
                          : "border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                      }`}
                    >
                      <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
                      {selectedInspectionId
                        ? `Linked: Inspection #${selectedInspectionId}`
                        : "Attach Inspection / Manual"}
                    </button>
                  </div>

                  <Button
                    type="submit"
                    disabled={
                      !(sysInfo?.rag.index_ready ?? false) ||
                      asking ||
                      question.trim().length < 2
                    }
                  >
                    {asking ? (
                      <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                    ) : (
                      <Send className="h-4 w-4" aria-hidden="true" />
                    )}
                    {asking ? "Checking manuals..." : "Ask Assistant"}
                  </Button>
                </div>

                {/* Collapsible Context & Manual Scope (Hidden unless toggled!) */}
                {showOptions && (
                  <div className="grid grid-cols-1 gap-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-4 sm:grid-cols-2">
                    <div>
                      <label
                        htmlFor="rag-inspection-context"
                        className="mb-1.5 block text-xs font-medium text-[var(--text-secondary)]"
                      >
                        Attach a saved road inspection (optional)
                      </label>
                      <select
                        id="rag-inspection-context"
                        value={selectedInspectionId ?? ""}
                        onChange={(e) =>
                          setSelectedInspectionId(
                            e.target.value ? Number(e.target.value) : null
                          )
                        }
                        className="w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-xs text-[var(--text-primary)]"
                      >
                        <option value="">None (general question)</option>
                        {inspections.map((insp) => (
                          <option key={insp.id} value={insp.id}>
                            #{insp.id} · {insp.media_type} · {insp.media_ref}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label
                        htmlFor="rag-source-filter"
                        className="mb-1.5 block text-xs font-medium text-[var(--text-secondary)]"
                      >
                        Limit to one manual (optional)
                      </label>
                      <select
                        id="rag-source-filter"
                        value={selectedSourceId}
                        onChange={(e) => setSelectedSourceId(e.target.value)}
                        className="w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-xs text-[var(--text-primary)]"
                      >
                        <option value="">
                          Search all {manualCount} manuals
                        </option>
                        {(sysInfo?.rag.documents ?? []).map((d) => (
                          <option key={d.source_id} value={d.source_id}>
                            {d.title}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                )}

                {/* Compact Suggestion Pills */}
                <div className="flex flex-wrap items-center gap-2 border-t border-[var(--border-subtle)] pt-3">
                  <span className="text-[11px] text-[var(--text-muted)]">Try:</span>
                  {QUICK_PROMPTS.map((item) => (
                    <button
                      key={item.label}
                      type="button"
                      onClick={() => setQuestion(item.query)}
                      className="rounded-full border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-1 text-xs text-[var(--text-secondary)] transition-colors hover:border-[var(--accent-solid)]/40 hover:text-[var(--text-primary)]"
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
              </form>
            </CardContent>
          </Card>

          {/* Clean Active Answer View (1 answer in focus — zero wall of past logs) */}
          {activeItem ? (
            <Card>
              <CardContent className="p-6">
                <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[var(--border-subtle)] pb-4">
                  <div className="space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge variant={activeItem.abstained ? "warning" : "success"}>
                        {activeItem.abstained
                          ? "Not Covered in Manuals"
                          : "Answered from Manuals"}
                      </Badge>
                      {activeItem.mode === "playbook" && (
                        <Badge variant="info">Repair Plan</Badge>
                      )}
                      {activeItem.inspection_id && (
                        <Badge variant="neutral">
                          Inspection #{activeItem.inspection_id}
                        </Badge>
                      )}
                    </div>
                    <h2 className="text-base font-semibold leading-snug text-[var(--text-primary)]">
                      {activeItem.question}
                    </h2>
                  </div>

                  {!activeItem.abstained && activeCitations.length > 0 && (
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      onClick={() => setShowSources((v) => !v)}
                    >
                      <BookOpenCheck className="h-3.5 w-3.5 text-[var(--accent-text)]" aria-hidden="true" />
                      {showSources
                        ? "Hide Sources"
                        : `Verify in Manuals (${activeCitations.length})`}
                    </Button>
                  )}
                </div>

                {activeItem.abstained ? (
                  <div className="mt-4 flex items-start gap-3 rounded-lg border border-[#f59e0b]/30 bg-[#f59e0b]/10 p-4 text-sm leading-relaxed text-[var(--accent-text)]">
                    <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
                    <div>
                      <p className="font-medium">No matching rule found in loaded manuals</p>
                      <p className="mt-1 text-xs text-amber-900 dark:text-[#fde68a]/90">
                        {activeItem.answer}
                      </p>
                    </div>
                  </div>
                ) : (
                  <FormattedRagAnswer
                    text={activeItem.answer}
                    onClickCitationTag={handleJumpToCitation}
                    showCopy={true}
                  />
                )}

                <div className="mt-5 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-subtle)] pt-4 text-xs text-[var(--text-muted)]">
                  <span className="inline-flex items-center gap-1.5">
                    {!activeItem.abstained && activeItem.grounding_verified !== false && (
                      <>
                        <ShieldCheck
                          className="h-3.5 w-3.5 text-emerald-700 dark:text-[#34d399]"
                          aria-hidden="true"
                        />
                        <span className="text-[var(--text-secondary)]">
                          All citation tags match retrieved PDF pages
                        </span>
                      </>
                    )}
                    {!activeItem.abstained && activeItem.grounding_verified === false && (
                      <span className="text-[var(--accent-text)]">
                        Manual verification advised for inline tags
                      </span>
                    )}
                  </span>
                  <span className="font-mono text-[11px]">
                    {activeItem.created_at.slice(0, 16).replace("T", " ")} UTC
                  </span>
                </div>
              </CardContent>
            </Card>
          ) : !loadingInit ? (
            <div className="rounded-xl border border-dashed border-[var(--border-subtle)] bg-[var(--bg-surface)]/50 p-10 text-center">
              <BookOpenCheck
                className="mx-auto h-7 w-7 text-[var(--accent-text)]"
                aria-hidden="true"
              />
              <p className="mt-3 text-sm font-medium text-[var(--text-primary)]">
                Ask your first maintenance question above
              </p>
              <p className="mt-1 text-xs text-[var(--text-secondary)]">
                Click any sample chip or type a repair question — manual page citations only open when you ask to verify them.
              </p>
            </div>
          ) : null}
        </div>

        {/* On-Demand Verified Manual Sources Drawer (Opens ONLY when clicked or [E#] pressed) */}
        {drawerOpen && (
          <aside
            aria-label="Verified manual sources"
            className="xl:col-span-5"
          >
            <Card className="sticky top-20">
              <CardContent className="p-5">
                <div className="flex items-start justify-between gap-2 border-b border-[var(--border-subtle)] pb-3">
                  <div>
                    <h3 className="text-sm font-semibold text-[var(--text-primary)]">
                      Verified Manual Pages ({activeCitations.length})
                    </h3>
                    <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
                      Exact excerpts from loaded PDFs used to write this answer.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowSources(false)}
                    className="rounded-md p-1 text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]"
                    aria-label="Close verified sources"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>

                <div className="mt-4 max-h-[70vh] space-y-3 overflow-y-auto pr-1">
                  {activeCitations.map((c, idx) => {
                    const tag = c.evidence_tag ?? `E${idx + 1}`;
                    const isHl = highlightedTag === tag;
                    const chunkKey = c.chunk_id ?? String(idx);
                    const isExpanded = Boolean(expandedChunks[chunkKey]);

                    return (
                      <div
                        key={chunkKey}
                        id={`citation-card-${tag}`}
                        className={`rounded-lg border p-4 transition-colors ${
                          isHl
                            ? "border-[#fbbf24] bg-[var(--bg-elevated)]"
                            : "border-[var(--border-subtle)] bg-[var(--bg-elevated)]"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <span className="rounded bg-[#f59e0b]/15 px-2 py-0.5 font-mono text-xs font-medium text-[var(--accent-text)]">
                              {tag}
                            </span>
                            <span className="text-xs font-medium text-[var(--text-primary)]">
                              Page {c.page_number ?? "?"}
                            </span>
                          </div>
                          {c.source_id && (
                            <button
                              type="button"
                              onClick={() =>
                                setPagePreview({
                                  sourceId: c.source_id!,
                                  pageNumber: c.page_number ?? 1,
                                  snippet: c.snippet ?? c.full_text ?? null,
                                })
                              }
                              className="inline-flex items-center gap-1 text-xs font-medium text-[var(--accent-text)] hover:underline"
                            >
                              <BookOpen className="h-3 w-3" aria-hidden="true" />
                              View Manual Page
                            </button>
                          )}
                        </div>

                        <div className="mt-2 text-xs font-medium text-[var(--text-primary)]">
                          {c.source_title ?? c.source_id ?? "Approved Manual"}
                        </div>
                        {c.section_heading && (
                          <div className="mt-0.5 text-[11px] text-[var(--text-muted)]">
                            Section: {c.section_heading}
                          </div>
                        )}

                        {c.possible_table_flag && (
                          <div className="mt-2 inline-flex items-center gap-1 rounded border border-[#f59e0b]/30 bg-[#f59e0b]/10 px-2 py-0.5 text-[10px] text-[var(--accent-text)]">
                            <Table2 className="h-3 w-3" aria-hidden="true" />
                            Source page contains a data table
                          </div>
                        )}

                        {c.snippet && (
                          <div className="mt-2.5 space-y-1.5 rounded-md bg-[var(--bg-surface)] p-3">
                            <p className="whitespace-pre-wrap text-xs leading-relaxed text-[var(--text-secondary)]">
                              {isExpanded && c.full_text ? c.full_text : c.snippet}
                            </p>
                            {c.full_text &&
                              c.full_text.length > (c.snippet?.length ?? 0) && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setExpandedChunks((prev) => ({
                                      ...prev,
                                      [chunkKey]: !prev[chunkKey],
                                    }))
                                  }
                                  className="text-xs font-medium text-[var(--accent-text)] hover:underline"
                                >
                                  {isExpanded
                                    ? "Show shorter excerpt"
                                    : "Read full manual section"}
                                </button>
                              )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </CardContent>
            </Card>
          </aside>
        )}
      </div>

      <RagPagePreviewModal
        sourceId={pagePreview?.sourceId ?? null}
        pageNumber={pagePreview?.pageNumber}
        snippetHighlight={pagePreview?.snippet}
        onClose={() => setPagePreview(null)}
      />
    </div>
  );
}
