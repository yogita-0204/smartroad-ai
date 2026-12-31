"use client";

import { useEffect, useState } from "react";
import { AlertTriangle, BookOpen, Cpu, Database, Download, Upload } from "lucide-react";
import { getActiveLearningExportUrl, getSystemInfo, uploadCustomSopPdf } from "@/lib/api";
import { Button } from "@/components/ui/button";
import type { SystemInfo } from "@/types/api";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { RagPagePreviewModal } from "@/components/rag/RagPagePreviewModal";

export function SystemInfoClient() {
  const [info, setInfo] = useState<SystemInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [sopFile, setSopFile] = useState<File | null>(null);
  const [sopTitle, setSopTitle] = useState("");
  const [sopId, setSopId] = useState("");
  const [uploadingSop, setUploadingSop] = useState(false);
  const [sopStatus, setSopStatus] = useState<string | null>(null);
  const [previewDocId, setPreviewDocId] = useState<string | null>(null);

  useEffect(() => {
    (async () => {
      setLoading(true);
      try {
        setInfo(await getSystemInfo());
      } catch (err) {
        setErrorMsg(
          err instanceof Error ? err.message : "Failed to load system info."
        );
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  async function handleSopUpload(e: React.FormEvent) {
    e.preventDefault();
    if (!sopFile || !sopTitle.trim()) return;
    setUploadingSop(true);
    setSopStatus(null);
    setErrorMsg(null);
    try {
      await uploadCustomSopPdf(
        sopFile,
        sopTitle.trim(),
        sopId.trim() || "ORG-SOP"
      );
      setInfo(await getSystemInfo());
      setSopFile(null);
      setSopTitle("");
      setSopId("");
      setSopStatus("Approved SOP indexed into FAISS + BM25 cleanly.");
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "SOP upload failed.");
    } finally {
      setUploadingSop(false);
    }
  }

  if (loading) {
    return (
      <div className="space-y-4" role="status" aria-busy="true">
        <Skeleton className="h-10 w-64" />
        <Skeleton className="h-56 w-full" />
        <Skeleton className="h-56 w-full" />
      </div>
    );
  }

  if (errorMsg || !info) {
    return (
      <Card className="border-[#ef4444]/40">
        <CardContent className="flex items-center gap-2.5 p-5 text-xs text-red-600 dark:text-[#f87171]">
          <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{errorMsg ?? "System metadata unavailable."}</span>
        </CardContent>
      </Card>
    );
  }

  const ds = info.dataset as {
    splits?: Record<string, { images: number; annotated_images: number; empty_clean_images: number; total_boxes: number }>;
    audit?: {
      excluded_non_target_images?: number;
      source_totals?: Record<string, unknown>;
    };
    grouping?: { total_groups?: number; near_duplicate_links?: number; dhash_threshold?: number };
    leakage_checks?: Record<string, number>;
    split_method_limitation?: string;
  } | null;

  const datasetCountries = Object.keys(ds?.audit?.source_totals ?? {});
  const datasetTitle =
    datasetCountries.length > 0
      ? `RDD2022 Prepared Dataset (${datasetCountries.join(" + ")})`
      : "RDD2022 Prepared Dataset";

  const tm = info.model.training_metrics as {
    model?: string;
    imgsz?: number;
    epochs?: number;
    batch_used?: number;
    eval_conf_operating?: number;
    overall_test?: {
      precision?: number;
      recall?: number;
      mAP50?: number;
      mAP50_95?: number;
    };
    standard_pr_test_conf001?: {
      overall?: {
        precision?: number;
        recall?: number;
        mAP50?: number;
        mAP50_95?: number;
      };
    };
    per_class_test?: Record<
      string,
      {
        precision?: number;
        recall?: number;
        f1?: number;
        mAP50?: number;
        mAP50_95?: number;
      }
    >;
  } | null;

  const cal = info.model.calibration as {
    calibration_source?: string;
    cpu_latency_benchmark?: {
      device?: string;
      sample_images?: number;
      pytorch_ms_per_img?: number;
      onnx_fp32_ms_per_img?: number;
      speedup_ratio?: number;
    };
    tiling_ablation_val_120?: {
      baseline_conf025?: { precision?: number; recall?: number; f1?: number; tp?: number };
      tiled_road_roi_2crop?: { precision?: number; recall?: number; f1?: number; tp?: number };
    };
    classes?: Record<
      string,
      {
        optimal_f1_conf?: number;
        optimal_f1?: number;
        precision_at_opt?: number;
        recall_at_opt?: number;
      }
    >;
  } | null;

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-[var(--text-primary)]">
            System Diagnostics &amp; Manual Library
          </h1>
          <p className="mt-0.5 text-sm text-[var(--text-secondary)]">
            Inspection engine diagnostics, service health, and indexed road maintenance handbooks
          </p>
        </div>
        <a
          href={getActiveLearningExportUrl()}
          className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-elevated)]"
        >
          <Download className="h-3.5 w-3.5 text-[var(--accent-text)]" aria-hidden="true" />
          Export Verified Dataset Zip
        </a>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Cpu className="h-4 w-4 text-[var(--accent-text)]" aria-hidden="true" />
              Detector Architecture & Training Metrics
            </CardTitle>
            <CardDescription>{info.model.status_note}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4 text-xs">
            <div className="flex items-center justify-between rounded-md border border-[var(--border-strong)] bg-[var(--bg-elevated)] p-3">
              <div>
                <div className="font-medium text-[var(--text-primary)]">
                  {info.model.architecture}
                </div>
                <div className="font-mono text-[11px] text-[var(--text-secondary)]">
                  Checkpoint: {info.model.weights_ref}
                  {info.model.active_backend ? ` · Backend: ${info.model.active_backend}` : ""}
                </div>
              </div>
              <div className="flex items-center gap-1.5">
                {info.model.onnx_ready && <Badge variant="info">ONNX FP32</Badge>}
                <Badge variant={info.model.weights_ready ? "success" : "warning"}>
                  {info.model.weights_ready ? "Loaded" : "Awaiting Kaggle GPU"}
                </Badge>
              </div>
            </div>

            <div>
              <div className="mb-2 font-medium text-[var(--text-secondary)]">
                Canonical 4-Class Taxonomy
              </div>
              <div className="grid grid-cols-2 gap-2">
                {Object.entries(info.model.class_map).map(([code, id]) => (
                  <div
                    key={code}
                    className="rounded border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3 py-2"
                  >
                    <span className="font-mono font-semibold text-[var(--accent-text)]">
                      {id}: {code}
                    </span>
                    <div className="text-[11px] text-[var(--text-secondary)]">
                      {info.model.class_descriptions[code]}
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {tm?.overall_test ? (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[var(--text-secondary)]">
                  <span>
                    Held-out test metrics ({tm.model ?? "YOLO11n"}, imgsz{" "}
                    {tm.imgsz ?? 640}, {tm.epochs ?? 50} epochs, batch{" "}
                    {tm.batch_used ?? 16}
                    {typeof tm.eval_conf_operating === "number"
                      ? `, conf ${tm.eval_conf_operating.toFixed(2)}`
                      : ""}
                    )
                  </span>
                  {tm.standard_pr_test_conf001?.overall && (
                    <span className="font-mono text-[11px] text-[var(--accent-text)]">
                      PR@0.001 mAP50:{" "}
                      {tm.standard_pr_test_conf001.overall.mAP50?.toFixed(4) ?? "—"}
                    </span>
                  )}
                </div>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                  {[
                    ["Precision", tm.overall_test.precision],
                    ["Recall", tm.overall_test.recall],
                    ["mAP@50", tm.overall_test.mAP50],
                    ["mAP@50-95", tm.overall_test.mAP50_95],
                  ].map(([label, val]) => (
                    <div
                      key={String(label)}
                      className="rounded border border-[var(--border-strong)] bg-[var(--bg-elevated)] p-2.5"
                    >
                      <div className="text-[11px] text-[var(--text-secondary)]">{label}</div>
                      <div className="mt-0.5 font-mono text-sm font-semibold text-[var(--text-primary)] tabular-nums">
                        {typeof val === "number" ? val.toFixed(4) : "—"}
                      </div>
                    </div>
                  ))}
                </div>
                {tm.per_class_test && (
                  <div className="overflow-x-auto rounded border border-[var(--border-strong)] bg-[var(--bg-elevated)]">
                    <table className="w-full text-left text-[11px]">
                      <thead>
                        <tr className="border-b border-[var(--border-strong)] text-[var(--text-secondary)]">
                          <th className="px-2.5 py-2 font-medium">Class</th>
                          <th className="px-2.5 py-2 font-medium">Prec</th>
                          <th className="px-2.5 py-2 font-medium">Rec</th>
                          <th className="px-2.5 py-2 font-medium">F1</th>
                          <th className="px-2.5 py-2 font-medium">mAP@50</th>
                          <th className="px-2.5 py-2 font-medium">mAP@50-95</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#343944] font-mono tabular-nums">
                        {Object.entries(tm.per_class_test).map(([cls, m]) => (
                          <tr key={cls}>
                            <td className="px-2.5 py-1.5 font-semibold text-[var(--accent-text)]">
                              {cls}
                            </td>
                            <td className="px-2.5 py-1.5 text-[var(--text-primary)]">
                              {m.precision?.toFixed(4) ?? "—"}
                            </td>
                            <td className="px-2.5 py-1.5 text-[var(--text-primary)]">
                              {m.recall?.toFixed(4) ?? "—"}
                            </td>
                            <td className="px-2.5 py-1.5 text-[var(--text-primary)]">
                              {m.f1?.toFixed(4) ?? "—"}
                            </td>
                            <td className="px-2.5 py-1.5 text-[var(--text-primary)]">
                              {m.mAP50?.toFixed(4) ?? "—"}
                            </td>
                            <td className="px-2.5 py-1.5 text-[var(--text-primary)]">
                              {m.mAP50_95?.toFixed(4) ?? "—"}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
                {cal && (
                  <div className="space-y-2 rounded border border-[var(--border-strong)] bg-[var(--bg-elevated)]/80 p-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-[11px] font-medium text-[var(--text-primary)]">
                        Empirical Confidence Calibration & CPU Runtime
                      </span>
                      {cal.cpu_latency_benchmark?.speedup_ratio !== undefined && (
                        <Badge variant="info">
                          ONNX FP32 {cal.cpu_latency_benchmark.onnx_fp32_ms_per_img?.toFixed(1)} ms/img (
                          {cal.cpu_latency_benchmark.speedup_ratio.toFixed(2)}x vs PyTorch{" "}
                          {cal.cpu_latency_benchmark.pytorch_ms_per_img?.toFixed(1)} ms)
                        </Badge>
                      )}
                    </div>
                    {cal.tiling_ablation_val_120?.tiled_road_roi_2crop &&
                      cal.tiling_ablation_val_120?.baseline_conf025 && (
                        <p className="text-[11px] text-[var(--text-secondary)]">
                          Val-120 ablation: Single-pass Recall{" "}
                          <span className="font-mono text-[var(--text-primary)]">
                            {cal.tiling_ablation_val_120.baseline_conf025.recall?.toFixed(4)}
                          </span>{" "}
                          (TP {cal.tiling_ablation_val_120.baseline_conf025.tp}) vs 2-Tile Road-ROI{" "}
                          <span className="font-mono text-[var(--accent-text)]">
                            {cal.tiling_ablation_val_120.tiled_road_roi_2crop.recall?.toFixed(4)}
                          </span>{" "}
                          (TP {cal.tiling_ablation_val_120.tiled_road_roi_2crop.tp}).
                        </p>
                      )}
                    {cal.classes && (
                      <div className="overflow-x-auto rounded border border-[var(--border-strong)] bg-[var(--bg-elevated)]">
                        <table className="w-full text-left text-[11px]">
                          <thead>
                            <tr className="border-b border-[var(--border-strong)] text-[var(--text-secondary)]">
                              <th className="px-2.5 py-1.5 font-medium">Class</th>
                              <th className="px-2.5 py-1.5 font-medium">Opt Conf</th>
                              <th className="px-2.5 py-1.5 font-medium">Prec @ Opt</th>
                              <th className="px-2.5 py-1.5 font-medium">Rec @ Opt</th>
                              <th className="px-2.5 py-1.5 font-medium">Opt F1</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-[#343944] font-mono tabular-nums">
                            {Object.entries(cal.classes).map(([cls, c]) => (
                              <tr key={cls}>
                                <td className="px-2.5 py-1 font-semibold text-[var(--accent-text)]">
                                  {cls}
                                </td>
                                <td className="px-2.5 py-1 text-[var(--text-primary)]">
                                  {c.optimal_f1_conf?.toFixed(2) ?? "—"}
                                </td>
                                <td className="px-2.5 py-1 text-[var(--text-primary)]">
                                  {c.precision_at_opt?.toFixed(3) ?? "—"}
                                </td>
                                <td className="px-2.5 py-1 text-[var(--text-primary)]">
                                  {c.recall_at_opt?.toFixed(3) ?? "—"}
                                </td>
                                <td className="px-2.5 py-1 text-[var(--text-primary)]">
                                  {c.optimal_f1?.toFixed(3) ?? "—"}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                )}
              </div>
            ) : info.model.training_metrics ? (
              <pre className="max-h-48 overflow-auto rounded border border-[var(--border-strong)] bg-[var(--bg-elevated)] p-3 font-mono text-[11px] text-[var(--text-primary)]">
                {JSON.stringify(info.model.training_metrics, null, 2)}
              </pre>
            ) : (
              <div className="rounded-md border border-dashed border-[var(--border-strong)] bg-[var(--bg-elevated)]/60 p-3 text-[var(--text-secondary)]">
                No held-out test metrics recorded yet. Run{" "}
                <span className="font-mono text-[var(--text-primary)]">
                  notebooks/train_yolo11n_kaggle.ipynb
                </span>{" "}
                on Kaggle GPU to generate real precision, recall, F1, and mAP
                results.
              </div>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Database className="h-4 w-4 text-[var(--accent-text)]" aria-hidden="true" />
              {datasetTitle}
            </CardTitle>
            <CardDescription>
              Actual local split summary from dataset_summary.json
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3 text-xs">
            {!ds?.splits ? (
              <p className="text-[var(--text-secondary)]">
                No dataset_summary.json found at configured data root.
              </p>
            ) : (
              <>
                <div className="grid grid-cols-3 gap-2">
                  {(["train", "val", "test"] as const).map((sp) => {
                    const row = ds.splits?.[sp];
                    return (
                      <div
                        key={sp}
                        className="rounded border border-[var(--border-strong)] bg-[var(--bg-elevated)] p-2.5"
                      >
                        <div className="font-mono uppercase text-[var(--accent-text)]">
                          {sp}
                        </div>
                        <div className="mt-1 font-mono text-base font-semibold text-[var(--text-primary)] tabular-nums">
                          {row?.images.toLocaleString() ?? "0"}
                        </div>
                        <div className="text-[11px] text-[var(--text-secondary)] tabular-nums">
                          {row?.total_boxes.toLocaleString() ?? 0} boxes
                        </div>
                      </div>
                    );
                  })}
                </div>
                <div className="rounded border border-[var(--border-strong)] bg-[var(--bg-elevated)] p-3 text-[11px] text-[var(--text-secondary)]">
                  Excluded non-target images:{" "}
                  <span className="font-mono text-[var(--text-primary)]">
                    {ds.audit?.excluded_non_target_images ?? 0}
                  </span>{" "}
                  · Near-duplicate links grouped (dHash ≤{" "}
                  {ds.grouping?.dhash_threshold ?? 6}):{" "}
                  <span className="font-mono text-[var(--text-primary)]">
                    {ds.grouping?.near_duplicate_links ?? 0}
                  </span>{" "}
                  · Cross-split overlaps:{" "}
                  <span className="font-mono text-emerald-700 dark:text-[#34d399]">
                    {ds.leakage_checks?.cross_split_near_duplicate_pairs ?? 0}
                  </span>
                </div>
                {ds.split_method_limitation && (
                  <p className="text-[11px] leading-relaxed text-[var(--text-secondary)]">
                    <strong className="text-[var(--text-primary)]">Limitation:</strong>{" "}
                    {ds.split_method_limitation}
                  </p>
                )}
              </>
            )}
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <BookOpen className="h-4 w-4 text-[var(--accent-text)]" aria-hidden="true" />
            RAG Knowledge Base & Document Inventory
          </CardTitle>
          <CardDescription>
            Embedding: <span className="font-mono">{info.rag.embedding_model}</span>{" "}
            ({info.rag.dimension}-D) · {info.rag.chunk_count} chunks · Abstention
            threshold {info.rag.min_similarity_threshold} · Provider{" "}
            <span className="font-mono">{info.rag.llm_provider}</span>
          </CardDescription>
        </CardHeader>
        <CardContent>
          {info.rag.documents.length === 0 ? (
            <p className="text-xs text-[var(--text-secondary)]">
              No approved maintenance documents registered yet.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-[var(--border-strong)] text-[var(--text-secondary)]">
                    <th className="py-2 pr-3 font-medium">Identifier</th>
                    <th className="py-2 pr-3 font-medium">Title</th>
                    <th className="py-2 pr-3 font-medium">Edition</th>
                    <th className="py-2 pr-3 font-medium">License</th>
                    <th className="py-2 pr-3 font-medium">SHA-256</th>
                    <th className="py-2 font-medium">Source PDF</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-subtle)]">
                  {info.rag.documents.map((doc) => (
                    <tr key={doc.source_id}>
                      <td className="whitespace-nowrap py-2.5 pr-3 font-mono text-[var(--accent-text)]">
                        {doc.identifier}
                      </td>
                      <td className="py-2.5 pr-3 text-[var(--text-primary)]">{doc.title}</td>
                      <td className="py-2.5 pr-3 text-[var(--text-secondary)]">
                        {doc.edition}
                      </td>
                      <td className="py-2.5 pr-3 text-[var(--text-secondary)]">
                        {doc.license_status}
                      </td>
                      <td className="py-2.5 pr-3 font-mono text-[11px] text-[var(--text-muted)]">
                        {doc.sha256.slice(0, 12)}...
                      </td>
                      <td className="py-2.5">
                        <button
                          type="button"
                          onClick={() => setPreviewDocId(doc.source_id)}
                          className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--accent-text)] hover:underline"
                        >
                          <BookOpen className="h-3 w-3" aria-hidden="true" />
                          Browse Pages
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <form
            onSubmit={handleSopUpload}
            className="mt-5 space-y-3 rounded-md border border-[var(--border-strong)] bg-[var(--bg-elevated)]/80 p-4"
          >
            <div className="text-xs font-semibold text-[var(--text-primary)]">
              Add Organization-Approved SOP / Spec PDF (Local Index Only)
            </div>
            <p className="text-[11px] text-[var(--text-secondary)]">
              Upload licensed local manuals (e.g., IRC:82, MoRTH Clause 3004, State DOT Specs) to index alongside public FHWA references without redistributing them.
            </p>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <input
                type="file"
                accept=".pdf"
                aria-label="Local approved SOP PDF"
                disabled={uploadingSop}
                onChange={(e) => setSopFile(e.target.files?.[0] ?? null)}
                className="rounded border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
              />
              <input
                type="text"
                value={sopTitle}
                disabled={uploadingSop}
                onChange={(e) => setSopTitle(e.target.value)}
                placeholder="Manual title (e.g., IRC:82 Bituminous Maintenance)"
                className="rounded border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
              />
              <input
                type="text"
                value={sopId}
                disabled={uploadingSop}
                onChange={(e) => setSopId(e.target.value)}
                placeholder="Identifier (e.g., IRC-82)"
                className="rounded border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
              />
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <Button
                type="submit"
                size="sm"
                disabled={uploadingSop || !sopFile || !sopTitle.trim()}
              >
                <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                {uploadingSop ? "Indexing PDF..." : "Upload & Reindex SOP"}
              </Button>
              {sopStatus && (
                <span className="text-xs text-emerald-700 dark:text-[#34d399]" role="status">
                  {sopStatus}
                </span>
              )}
            </div>
          </form>
        </CardContent>
      </Card>

      <RagPagePreviewModal
        sourceId={previewDocId}
        pageNumber={1}
        onClose={() => setPreviewDocId(null)}
      />
    </div>
  );
}
