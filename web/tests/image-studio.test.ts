import assert from "node:assert/strict";
import test from "node:test";
import {
  boxToRect,
  formatConfidencePercent,
  normalizeReviewStatus,
  validateImageUploadMeta,
} from "../src/lib/vision-helpers.ts";
import {
  ApiError,
  detectImage,
  getEvidenceMediaUrl,
  getSourceMediaUrl,
  updateDetectionReview,
  updateInspectionNote,
} from "../src/lib/api.ts";

test("validateImageUploadMeta enforces allowed formats and 25 MB cap", () => {
  assert.equal(validateImageUploadMeta("road_01.jpg", 1024), null);
  assert.equal(validateImageUploadMeta("road_02.PNG", 2048), null);
  assert.match(validateImageUploadMeta("payload.exe", 512) ?? "", /Unsupported format/);
  assert.match(validateImageUploadMeta("empty.jpg", 0) ?? "", /empty/);
  assert.match(
    validateImageUploadMeta("huge.jpg", 26 * 1024 * 1024) ?? "",
    /25 MB/
  );
});

test("boxToRect, normalizeReviewStatus, and formatConfidencePercent behave deterministically", () => {
  assert.deepEqual(boxToRect([10, 20, 90, 140]), {
    x: 10,
    y: 20,
    width: 80,
    height: 120,
  });
  assert.equal(normalizeReviewStatus("CONFIRMED"), "confirmed");
  assert.equal(normalizeReviewStatus("rejected"), "rejected");
  assert.equal(normalizeReviewStatus("uncertain"), "uncertain");
  assert.equal(normalizeReviewStatus("unexpected"), "pending");
  assert.equal(formatConfidencePercent(0.875), "87.5%");
});

test("Image Studio API client handles upload, review updates, notes, and 503 missing weights", async () => {
  const originalFetch = globalThis.fetch;
  const calls: Array<{ url: string; method: string; body?: unknown }> = [];

  try {
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      calls.push({ url, method, body: init?.body });

      if (url.endsWith("/detect/image")) {
        return new Response(
          JSON.stringify({
            detail: "Trained YOLO11n weights not found at models/best.pt.",
          }),
          { status: 503, headers: { "Content-Type": "application/json" } }
        );
      }
      return new Response(JSON.stringify({ updated: true, status: "confirmed" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }) as typeof fetch;

    const fakeFile = new File(["bytes"], "road.jpg", { type: "image/jpeg" });
    await assert.rejects(
      () => detectImage(fakeFile, "test note", 0.4),
      (err: unknown) => err instanceof ApiError && err.status === 503
    );
    const postedForm = calls[0].body as FormData;
    assert.equal(postedForm.get("conf_threshold"), "0.4");

    const rev = await updateDetectionReview(7, 12, "confirmed", "Clear pothole");
    assert.equal(rev.updated, true);
    assert.equal(calls[1].url, "/api/backend/inspections/7/detections/12");
    assert.equal(calls[1].method, "PATCH");

    await updateInspectionNote(7, "Dry morning run");
    assert.equal(calls[2].url, "/api/backend/inspections/7");
    assert.equal(calls[2].method, "PATCH");

    assert.equal(getSourceMediaUrl(7), "/api/backend/media/inspections/7/source");
    assert.equal(
      getEvidenceMediaUrl(7, "abc_pred.jpg"),
      "/api/backend/media/inspections/7/evidence/abc_pred.jpg"
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});
