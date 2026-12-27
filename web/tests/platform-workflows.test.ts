import assert from "node:assert/strict";
import test from "node:test";
import {
  formatTimestampSec,
  validateVideoUploadMeta,
} from "../src/lib/vision-helpers.ts";
import {
  askRag,
  buildInspectionFilterQuery,
  detectImage,
  detectVideo,
  generateInspectionPlaybook,
  getActiveLearningExportUrl,
  getRagDocumentPdfUrl,
  getRagHistory,
  getReportDownloadUrl,
  runVlmVerification,
  searchInspections,
} from "../src/lib/api.ts";

test("validateVideoUploadMeta and formatTimestampSec validate short video constraints", () => {
  assert.equal(validateVideoUploadMeta("dashcam.mp4", 1024 * 1024), null);
  assert.equal(validateVideoUploadMeta("clip.AVI", 5000), null);
  assert.equal(validateVideoUploadMeta("clip.webm", 5000), null);
  assert.match(validateVideoUploadMeta("clip.txt", 100) ?? "", /WEBM/);
  assert.match(validateVideoUploadMeta("empty.mp4", 0) ?? "", /empty/);
  assert.match(
    validateVideoUploadMeta("huge.mp4", 205 * 1024 * 1024) ?? "",
    /200 MB/
  );

  assert.equal(formatTimestampSec(0), "00:00.0");
  assert.equal(formatTimestampSec(65.4), "01:05.4");
  assert.equal(formatTimestampSec(null), "—");
});

test("buildInspectionFilterQuery builds clean URL query parameters", () => {
  const qs = buildInspectionFilterQuery({
    search: " NH-48 ",
    mediaType: "video",
    damageClass: "D40",
    reviewStatus: "confirmed",
    repairStatus: "resolved",
    dateFrom: "2026-12-01",
    dateTo: "2026-12-15",
    limit: 50,
  });
  const params = new URLSearchParams(qs);
  assert.equal(params.get("search"), "NH-48");
  assert.equal(params.get("media_type"), "video");
  assert.equal(params.get("damage_class"), "D40");
  assert.equal(params.get("review_status"), "confirmed");
  assert.equal(params.get("repair_status"), "resolved");
  assert.equal(params.get("date_from"), "2026-12-01");
  assert.equal(params.get("date_to"), "2026-12-15");
  assert.equal(params.get("limit"), "50");
});

test("API client handles video upload, RAG ask/history, filtered search, and report URLs", async () => {
  const originalFetch = globalThis.fetch;
  const calls: Array<{ url: string; method: string; body?: string; rawBody?: BodyInit | null }> = [];

  try {
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      calls.push({
        url,
        method,
        body: typeof init?.body === "string" ? init.body : undefined,
        rawBody: init?.body ?? null,
      });

      if (url.endsWith("/rag/ask")) {
        return new Response(
          JSON.stringify({
            question: "How to patch potholes?",
            answer: "Use semipermanent patching.",
            abstained: false,
            max_retrieval_score: 0.74,
            provider_used: "gemini:gemini-3.5-flash-lite",
            citations: [{ evidence_tag: "E1", page_number: 16 }],
            inspection_context_used: true,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      if (url.startsWith("/api/backend/rag/history")) {
        return new Response(JSON.stringify([]), { status: 200 });
      }
      if (url.startsWith("/api/backend/inspections")) {
        return new Response(JSON.stringify([]), { status: 200 });
      }
      return new Response(
        JSON.stringify({
          detail: { inspection: { id: 9 }, predictions: [], guidance_history: [] },
          metrics: { sampled_frames: 3 },
          heuristic_events: [],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }) as typeof fetch;

    const fakeVid = new File(["vid"], "clip.mp4", { type: "video/mp4" });
    const vRes = await detectVideo(fakeVid, 0.5, "Corridor pass");
    assert.equal(vRes.metrics.sampled_frames, 3);
    assert.equal(calls[0].url, "/api/backend/detect/video");
    assert.equal(calls[0].method, "POST");

    const rag = await askRag("How to patch potholes?", 9, 5);
    assert.equal(rag.abstained, false);
    assert.equal(rag.inspection_context_used, true);
    assert.equal(calls[1].url, "/api/backend/rag/ask");

    await getRagHistory(9, 10);
    assert.equal(calls[2].url, "/api/backend/rag/history?limit=10&inspection_id=9");

    await searchInspections({ damageClass: "D40", reviewStatus: "confirmed" });
    assert.match(calls[3].url, /damage_class=D40/);
    assert.match(calls[3].url, /review_status=confirmed/);

    assert.equal(getReportDownloadUrl(9, "pdf"), "/api/backend/reports/9?format=pdf");
    assert.equal(getReportDownloadUrl(9, "csv"), "/api/backend/reports/9?format=csv");
    assert.equal(
      getRagDocumentPdfUrl("fhwa_rd_99_168", 25),
      "/api/backend/rag/documents/fhwa_rd_99_168/pdf#page=25"
    );
    assert.equal(
      getActiveLearningExportUrl(),
      "/api/backend/datasets/active-learning-export"
    );

    const imgFile = new File(["img"], "road.jpg", { type: "image/jpeg" });
    await detectImage(imgFile, "tiled", 0.2, true, true);
    const detForm = calls[calls.length - 1].rawBody as FormData;
    assert.equal(detForm.get("tiling"), "true");
    assert.equal(detForm.get("cross_class_nms"), "true");

    await runVlmVerification(9);
    assert.equal(calls[calls.length - 1].url, "/api/backend/inspections/9/vlm-verify");
    await generateInspectionPlaybook(9, 6);
    assert.equal(calls[calls.length - 1].url, "/api/backend/inspections/9/playbook?top_k=6");
  } finally {
    globalThis.fetch = originalFetch;
  }
});
