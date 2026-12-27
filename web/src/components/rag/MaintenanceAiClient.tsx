"use client";

import { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  BookOpenCheck,
  ExternalLink,
  Loader2,
  Send,
  ShieldAlert,
  ShieldCheck,
  Table2,
} from "lucide-react";
import {
  askRag,
  getRagDocumentPdfUrl,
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
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { FormattedRagAnswer } from "@/components/rag/FormattedRagAnswer";

const SUGGESTED_QUESTIONS = [
  "What steps should be used for permanent pothole patching in asphalt pavements?",
  "Before applying a thin hot-mix asphalt overlay on a pavement with D20 alligator cracking, what structural checks apply?",
  "How should cracks be cleaned and prepared before applying crack sealant?",
  "What is the current municipal tender cost per square meter in INR for pothole repair?",
];

export function MaintenanceAiClient() {
  const [sysInfo, setSysInfo] = useState<SystemInfo | null>(null);
  const [inspections, setInspections] = useState<InspectionSummary[]>([]);
  const [history, setHistory] = useState<GuidanceHistoryItem[]>([]);
  const [selectedCitations, setSelectedCitations] = useState<RagCitation[]>([]);
  const [activeHistoryId, setActiveHistoryId] = useState<number | null>(null);
  const [activeQuestion, setActiveQuestion] = useState<string>("");
  const [highlightedTag, setHighlightedTag] = useState<string | null>(null);

  const [selectedInspectionId, setSelectedInspectionId] = useState<number | null>(
    null
  );
  const [selectedSourceId, setSelectedSourceId] = useState<string>("");
  const [expandedChunks, setExpandedChunks] = useState<Record<string, boolean>>({});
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
        setSelectedCitations(hist[0].citations ?? []);
        setActiveHistoryId(hist[0].id);
        setActiveQuestion(hist[0].question);
      }

      if (typeof window !== "undefined") {
        const qs = new URLSearchParams(window.location.search);
        const inspParam = qs.get("inspectionId");
        if (inspParam && /^\d+$/.test(inspParam)) {
          setSelectedInspectionId(Number(inspParam));
        }
        const qParam = qs.get("q");
        if (qParam) setQuestion(qParam);
      }
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Failed to load RAG workspace."
      );
    } finally {
      setLoadingInit(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  function handleJumpToCitation(tag: string) {
    setHighlightedTag(tag);
    const el = document.getElementById(`citation-card-${tag}`);
    if (el) {
      el.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }
  }

  async function handleAsk(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = question.trim();
    if (trimmed.length < 2) return;

    setAsking(true);
    setErrorMsg(null);
    setHighlightedTag(null);
    try {
      const res = await askRag(
        trimmed,
        selectedInspectionId,
        5,
        mode,
        selectedSourceId ? [selectedSourceId] : null
      );
      const updatedHist = await getRagHistory(undefined, 25);
      setHistory(updatedHist);
      setSelectedCitations(res.citations);
      if (updatedHist.length > 0) {
        setActiveHistoryId(updatedHist[0].id);
      }
      setActiveQuestion(res.question);
      setQuestion("");
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "RAG query failed.");
    } finally {
      setAsking(false);
    }
  }

  const ragReady =
    (sysInfo?.rag.index_ready ?? false) && (sysInfo?.rag.llm_configured ?? false);

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-[#f1f5f9]">
            Maintenance Intelligence (RAG)
          </h1>
          <p className="mt-0.5 text-sm text-[#94a3b8]">
            Hybrid Union FAISS + BM25 RRF over {sysInfo?.rag.documents.length ?? 5} public-domain FHWA manuals with verified PDF links and abstention gating
          </p>
        </div>
        {sysInfo && (
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant={sysInfo.rag.index_ready ? "success" : "danger"}>
              FAISS+BM25: {sysInfo.rag.chunk_count} chunks
            </Badge>
            <Badge variant={sysInfo.rag.llm_configured ? "info" : "warning"}>
              {sysInfo.rag.llm_provider}
            </Badge>
          </div>
        )}
      </div>

      {!loadingInit && sysInfo && !ragReady && (
        <Card className="border-[#f59e0b]/40">
          <CardContent className="flex items-start gap-3 p-4 text-xs text-[#94a3b8]">
            <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-[#fbbf24]" aria-hidden="true" />
            <div>
              <p className="font-semibold text-[#f1f5f9]">
                RAG assistant requires both a built FAISS index and a backend
                GEMINI_API_KEY in .env.
              </p>
              <p className="mt-1">
                Index ready: {String(sysInfo.rag.index_ready)} · LLM configured:{" "}
                {String(sysInfo.rag.llm_configured)}
              </p>
            </div>
          </CardContent>
        </Card>
      )}

      {errorMsg && (
        <Card className="border-[#ef4444]/40">
          <CardContent className="flex items-center gap-2.5 p-4 text-xs text-[#f87171]" role="alert">
            <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{errorMsg}</span>
          </CardContent>
        </Card>
      )}

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
        <div className="space-y-4 xl:col-span-7">
          <Card>
            <CardHeader>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <CardTitle className="flex items-center gap-2">
                  <BookOpenCheck className="h-4 w-4 text-[#38bdf8]" aria-hidden="true" />
                  Ask Grounded Maintenance Question
                </CardTitle>
                <div className="flex items-center gap-1">
                  <Button
                    type="button"
                    size="sm"
                    variant={mode === "qa" ? "default" : "secondary"}
                    onClick={() => setMode("qa")}
                  >
                    Direct Q&amp;A
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant={mode === "playbook" ? "default" : "secondary"}
                    onClick={() => setMode("playbook")}
                  >
                    Maintenance Playbook
                  </Button>
                </div>
              </div>
              <CardDescription>
                Similarity abstention gate:{" "}
                <span className="font-mono">
                  {sysInfo?.rag.min_similarity_threshold ?? 0.55}
                </span>{" "}
                cosine score. Click any inline <span className="font-mono">[E#]</span> tag to highlight its PDF source chunk.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <form onSubmit={handleAsk} className="space-y-4">
                <div>
                  <label
                    htmlFor="rag-inspection-context"
                    className="mb-1.5 block text-xs font-medium text-[#94a3b8]"
                  >
                    Optional saved inspection context (confirmed &amp; corrected observations boost retrieval)
                  </label>
                  <select
                    id="rag-inspection-context"
                    value={selectedInspectionId ?? ""}
                    onChange={(e) =>
                      setSelectedInspectionId(
                        e.target.value ? Number(e.target.value) : null
                      )
                    }
                    className="w-full rounded-md border border-[#22324a] bg-[#0b111b] px-3 py-2 text-xs text-[#f1f5f9]"
                  >
                    <option value="">None (general maintenance question)</option>
                    {inspections.map((insp) => (
                      <option key={insp.id} value={insp.id}>
                        Inspection #{insp.id} · {insp.media_type} ·{" "}
                        {insp.media_ref}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label
                    htmlFor="rag-source-filter"
                    className="mb-1.5 block text-xs font-medium text-[#94a3b8]"
                  >
                    Filter manual scope (optional)
                  </label>
                  <select
                    id="rag-source-filter"
                    value={selectedSourceId}
                    onChange={(e) => setSelectedSourceId(e.target.value)}
                    className="w-full rounded-md border border-[#22324a] bg-[#0b111b] px-3 py-2 text-xs text-[#f1f5f9]"
                  >
                    <option value="">All approved manuals ({sysInfo?.rag.documents.length ?? 8})</option>
                    {(sysInfo?.rag.documents ?? []).map((d) => (
                      <option key={d.source_id} value={d.source_id}>
                        {d.identifier} — {d.title}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label
                    htmlFor="rag-question-input"
                    className="mb-1.5 block text-xs font-medium text-[#94a3b8]"
                  >
                    Question
                  </label>
                  <textarea
                    id="rag-question-input"
                    rows={3}
                    maxLength={1000}
                    value={question}
                    disabled={!(sysInfo?.rag.index_ready ?? false) || asking}
                    onChange={(e) => setQuestion(e.target.value)}
                    placeholder="Ask about pothole patching, D20 alligator cracking thin-overlay prep, full-depth concrete repair, microsurfacing..."
                    className="w-full rounded-md border border-[#22324a] bg-[#0b111b] px-3 py-2 text-sm text-[#f1f5f9] placeholder:text-[#64748b] focus:border-[#38bdf8] focus:outline-none disabled:opacity-50"
                  />
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <Button
                    type="submit"
                    disabled={!(sysInfo?.rag.index_ready ?? false) || asking || question.trim().length < 2}
                  >
                    {asking ? (
                      <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                    ) : (
                      <Send className="h-4 w-4" aria-hidden="true" />
                    )}
                    {asking
                      ? "Retrieving & verifying..."
                      : mode === "playbook"
                        ? "Generate Playbook"
                        : "Ask Assistant"}
                  </Button>
                  <span className="text-[11px] text-[#64748b]">
                    Citations verified against FAISS/BM25 chunk metadata
                  </span>
                </div>
              </form>

              <div className="mt-4 border-t border-[#22324a] pt-3">
                <div className="mb-2 text-[11px] font-medium text-[#94a3b8]">
                  Try sample queries (includes D20 overlay prep &amp; out-of-scope abstention test):
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {SUGGESTED_QUESTIONS.map((q) => (
                    <button
                      key={q}
                      type="button"
                      onClick={() => setQuestion(q)}
                      className="rounded-md border border-[#22324a] bg-[#0b111b] px-2.5 py-1 text-left text-[11px] text-[#94a3b8] transition-colors hover:border-[#38bdf8]/50 hover:text-[#f1f5f9]"
                    >
                      {q}
                    </button>
                  ))}
                </div>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Guidance Conversation Log ({history.length})</CardTitle>
              <CardDescription>
                Click any entry to inspect its retrieved source citations and open exact PDF pages
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              {history.length === 0 ? (
                <p className="text-xs text-[#94a3b8]">
                  No maintenance questions recorded in SQLite yet. Ask a
                  question above to begin.
                </p>
              ) : (
                history.map((item) => (
                  <div
                    key={item.id}
                    role="button"
                    tabIndex={0}
                    onClick={() => {
                      setSelectedCitations(item.citations ?? []);
                      setActiveHistoryId(item.id);
                      setActiveQuestion(item.question);
                      setHighlightedTag(null);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        setSelectedCitations(item.citations ?? []);
                        setActiveHistoryId(item.id);
                        setActiveQuestion(item.question);
                        setHighlightedTag(null);
                      }
                    }}
                    className={`cursor-pointer rounded-md border p-4 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#38bdf8] ${
                      activeHistoryId === item.id
                        ? "border-[#38bdf8] bg-[#172334]/70"
                        : "border-[#22324a] bg-[#0b111b] hover:bg-[#172334]/40"
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-[#f1f5f9]">
                        {item.question}
                      </span>
                      <div className="flex flex-wrap items-center gap-1.5">
                        {item.mode === "playbook" && (
                          <Badge variant="info">Playbook</Badge>
                        )}
                        {item.inspection_id && (
                          <Badge variant="info">
                            Inspection #{item.inspection_id}
                          </Badge>
                        )}
                        <Badge variant={item.abstained ? "warning" : "success"}>
                          {item.abstained ? "Abstained" : "Grounded"}
                        </Badge>
                      </div>
                    </div>

                    {item.abstained ? (
                      <div className="mt-2.5 flex items-start gap-2 rounded border border-[#f59e0b]/30 bg-[#f59e0b]/10 p-2.5 text-xs text-[#fbbf24]">
                        <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                        <span>{item.answer}</span>
                      </div>
                    ) : (
                      <FormattedRagAnswer
                        text={item.answer}
                        onClickCitationTag={handleJumpToCitation}
                        showCopy={true}
                      />
                    )}

                    <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#64748b]">
                      <span className="flex items-center gap-2">
                        <span>{item.citations?.length ?? 0} citation(s)</span>
                        {!item.abstained && item.grounding_verified !== false && (
                          <span className="inline-flex items-center gap-1 text-[#34d399]">
                            <ShieldCheck className="h-3 w-3" aria-hidden="true" />
                            Verified
                          </span>
                        )}
                        {!item.abstained && item.grounding_verified === false && (
                          <span className="inline-flex items-center gap-1 text-[#fbbf24]">
                            <ShieldAlert className="h-3 w-3" aria-hidden="true" />
                            Unverified citation tags
                          </span>
                        )}
                      </span>
                      <span className="font-mono">
                        {item.created_at.slice(0, 19).replace("T", " ")} UTC
                      </span>
                    </div>
                  </div>
                ))
              )}
            </CardContent>
          </Card>
        </div>

        <div className="xl:col-span-5">
          <Card className="sticky top-20">
            <CardHeader>
              <CardTitle>Verified Source Citations</CardTitle>
              <CardDescription>
                {activeQuestion
                  ? `Evidence chunks for: "${activeQuestion.slice(0, 80)}${activeQuestion.length > 80 ? "..." : ""}"`
                  : "Select or submit a question to inspect retrieved PDF pages"}
              </CardDescription>
            </CardHeader>
            <CardContent className="max-h-[75vh] space-y-3 overflow-y-auto">
              {selectedCitations.length === 0 ? (
                <p className="text-xs text-[#94a3b8]">
                  No retrieved source chunks to display.
                </p>
              ) : (
                selectedCitations.map((c, idx) => {
                  const tag = c.evidence_tag ?? `E${idx + 1}`;
                  const isHl = highlightedTag === tag;
                  return (
                    <div
                      key={`${c.chunk_id ?? idx}`}
                      id={`citation-card-${tag}`}
                      className={`rounded-md border p-3.5 transition-colors ${
                        isHl
                          ? "border-[#38bdf8] bg-[#172334]"
                          : "border-[#22324a] bg-[#0b111b]"
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <Badge variant="info">
                          {tag} · Page {c.page_number ?? "?"}
                        </Badge>
                        <span className="font-mono text-[11px] text-[#94a3b8] tabular-nums">
                          Cosine {typeof c.score === "number" ? c.score.toFixed(4) : "—"}
                          {typeof c.bm25_score === "number" && c.bm25_score > 0
                            ? ` · BM25 ${c.bm25_score.toFixed(1)}`
                            : ""}
                        </span>
                      </div>
                      <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                        <div className="text-xs font-medium text-[#f1f5f9]">
                          {c.source_title ?? c.source_id ?? "Approved Document"}
                        </div>
                        {c.source_id && (
                          <a
                            href={getRagDocumentPdfUrl(c.source_id, c.page_number)}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 text-[11px] text-[#38bdf8] hover:underline"
                          >
                            Open PDF p.{c.page_number}
                            <ExternalLink className="h-3 w-3" aria-hidden="true" />
                          </a>
                        )}
                      </div>
                      <div className="mt-0.5 font-mono text-[11px] text-[#64748b]">
                        {c.source_id} · {c.section_heading || "Document section"}
                      </div>
                      {c.possible_table_flag && (
                        <div className="mt-2 inline-flex items-center gap-1 rounded border border-[#f59e0b]/30 bg-[#f59e0b]/10 px-2 py-0.5 text-[10px] text-[#fbbf24]">
                          <Table2 className="h-3 w-3" aria-hidden="true" />
                          Structured table detected on source page
                        </div>
                      )}
                      {c.snippet && (
                        <div className="mt-2 space-y-1.5 border-l-2 border-[#324869] pl-2.5">
                          <p className="whitespace-pre-wrap text-xs leading-relaxed text-[#94a3b8]">
                            {expandedChunks[c.chunk_id ?? String(idx)] && c.full_text
                              ? c.full_text
                              : c.snippet}
                          </p>
                          {c.full_text && c.full_text.length > (c.snippet?.length ?? 0) && (
                            <button
                              type="button"
                              onClick={() =>
                                setExpandedChunks((prev) => ({
                                  ...prev,
                                  [c.chunk_id ?? String(idx)]: !prev[c.chunk_id ?? String(idx)],
                                }))
                              }
                              className="text-[11px] text-[#38bdf8] hover:underline"
                            >
                              {expandedChunks[c.chunk_id ?? String(idx)]
                                ? "Show compact excerpt"
                                : "Show full source section"}
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
