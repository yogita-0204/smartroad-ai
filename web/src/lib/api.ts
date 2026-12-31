import type {
  DashboardSummary,
  GuidanceHistoryItem,
  HealthStatus,
  InspectionDetail,
  InspectionSummary,
  ManualObservation,
  MunicipalRateCard,
  RagAskResponse,
  RagDocumentPagePreview,
  ReviewStatus,
  SystemInfo,
  UserAccount,
  VideoInspectionResult,
  VlmVerification,
  WorkOrderItem,
} from "@/types/api";

export interface InspectionFilterParams {
  search?: string;
  mediaType?: "" | "image" | "video";
  damageClass?: "" | "D00" | "D10" | "D20" | "D40";
  reviewStatus?: "" | ReviewStatus;
  repairStatus?: "" | "open" | "resolved";
  citizenOnly?: boolean;
  dateFrom?: string;
  dateTo?: string;
  limit?: number;
  offset?: number;
}

export interface FieldMetadataPayload {
  inspector_note?: string;
  corridor_id?: string;
  chainage?: string;
  inspector_name?: string;
  surface_condition?: string;
  triage_priority?: string;
  privacy_blur?: boolean;
}

export function buildInspectionFilterQuery(
  filters: InspectionFilterParams
): string {
  const params = new URLSearchParams();
  params.set("limit", String(filters.limit ?? 100));
  if (filters.offset && filters.offset > 0) {
    params.set("offset", String(filters.offset));
  }
  if (filters.mediaType) params.set("media_type", filters.mediaType);
  if (filters.search?.trim()) params.set("search", filters.search.trim());
  if (filters.damageClass) params.set("damage_class", filters.damageClass);
  if (filters.reviewStatus) params.set("review_status", filters.reviewStatus);
  if (filters.repairStatus) params.set("repair_status", filters.repairStatus);
  if (filters.citizenOnly) params.set("citizen_only", "true");
  if (filters.dateFrom) params.set("date_from", filters.dateFrom);
  if (filters.dateTo) params.set("date_to", filters.dateTo);
  return params.toString();
}

const API_BASE = "/api/backend";

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

async function fetchJson<T>(path: string, init?: RequestInit): Promise<T> {
  let resp: Response;
  try {
    resp = await fetch(`${API_BASE}${path}`, {
      ...init,
      cache: "no-store",
      credentials: "include",
    });
  } catch {
    throw new ApiError(
      "Service temporarily unreachable. Please check your connection and try again.",
      0
    );
  }

  if (!resp.ok) {
    let detail = `Backend returned HTTP ${resp.status}`;
    try {
      const data = await resp.json();
      if (typeof data?.detail === "string") {
        detail = data.detail;
      }
    } catch {
      // keep default detail
    }
    throw new ApiError(detail, resp.status);
  }

  return (await resp.json()) as T;
}

export function getHealth(): Promise<HealthStatus> {
  return fetchJson<HealthStatus>("/health");
}

export function getDashboardSummary(): Promise<DashboardSummary> {
  return fetchJson<DashboardSummary>("/dashboard/summary");
}

export function getSystemInfo(): Promise<SystemInfo> {
  return fetchJson<SystemInfo>("/system/info");
}

export function listInspections(
  mediaType?: "image" | "video",
  limit = 50
): Promise<InspectionSummary[]> {
  const qs = buildInspectionFilterQuery({ mediaType: mediaType ?? "", limit });
  return fetchJson<InspectionSummary[]>(`/inspections?${qs}`);
}

export function searchInspections(
  filters: InspectionFilterParams
): Promise<InspectionSummary[]> {
  const qs = buildInspectionFilterQuery(filters);
  return fetchJson<InspectionSummary[]>(`/inspections?${qs}`);
}

export function getInspectionDetail(
  inspectionId: number
): Promise<InspectionDetail> {
  return fetchJson<InspectionDetail>(`/inspections/${inspectionId}`);
}

export function detectImage(
  file: File,
  inspectorNote: string,
  confThreshold = 0.25,
  tiling = false,
  crossClassNms = false,
  fieldMeta?: Omit<FieldMetadataPayload, "inspector_note">
): Promise<InspectionDetail> {
  const form = new FormData();
  form.append("file", file);
  form.append("inspector_note", inspectorNote);
  form.append("conf_threshold", String(confThreshold));
  form.append("tiling", String(tiling));
  form.append("cross_class_nms", String(crossClassNms));
  if (fieldMeta?.corridor_id) form.append("corridor_id", fieldMeta.corridor_id);
  if (fieldMeta?.chainage) form.append("chainage", fieldMeta.chainage);
  if (fieldMeta?.inspector_name) form.append("inspector_name", fieldMeta.inspector_name);
  if (fieldMeta?.surface_condition) form.append("surface_condition", fieldMeta.surface_condition);
  if (fieldMeta?.triage_priority) form.append("triage_priority", fieldMeta.triage_priority);
  if (fieldMeta?.privacy_blur !== undefined) form.append("privacy_blur", String(fieldMeta.privacy_blur));
  return fetchJson<InspectionDetail>("/detect/image", {
    method: "POST",
    body: form,
  });
}

export function submitCitizenReport(
  file: File,
  roadName: string,
  landmark = "",
  reporterName = "",
  note = "",
  privacyBlur = true
): Promise<InspectionDetail> {
  const form = new FormData();
  form.append("file", file);
  form.append("road_name", roadName);
  form.append("landmark", landmark);
  form.append("reporter_name", reporterName);
  form.append("note", note);
  form.append("privacy_blur", String(privacyBlur));
  return fetchJson<InspectionDetail>("/citizen/report", {
    method: "POST",
    body: form,
  });
}

export function detectVideo(
  file: File,
  sampleIntervalSec: number,
  inspectorNote: string,
  confThreshold = 0.25,
  fieldMeta?: Omit<FieldMetadataPayload, "inspector_note">
): Promise<VideoInspectionResult> {
  const form = new FormData();
  form.append("file", file);
  form.append("sample_interval_sec", String(sampleIntervalSec));
  form.append("inspector_note", inspectorNote);
  form.append("conf_threshold", String(confThreshold));
  if (fieldMeta?.corridor_id) form.append("corridor_id", fieldMeta.corridor_id);
  if (fieldMeta?.chainage) form.append("chainage", fieldMeta.chainage);
  if (fieldMeta?.inspector_name) form.append("inspector_name", fieldMeta.inspector_name);
  if (fieldMeta?.surface_condition) form.append("surface_condition", fieldMeta.surface_condition);
  if (fieldMeta?.triage_priority) form.append("triage_priority", fieldMeta.triage_priority);
  return fetchJson<VideoInspectionResult>("/detect/video", {
    method: "POST",
    body: form,
  });
}

export function updateDetectionReview(
  inspectionId: number,
  predictionId: number,
  status: ReviewStatus,
  reviewerNote: string,
  correctedClassName?: string | null
): Promise<{ updated: boolean; status: string; corrected_class_name?: string | null }> {
  return fetchJson<{ updated: boolean; status: string; corrected_class_name?: string | null }>(
    `/inspections/${inspectionId}/detections/${predictionId}`,
    {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        status,
        reviewer_note: reviewerNote,
        corrected_class_name: correctedClassName || null,
      }),
    }
  );
}

export function deleteDetection(
  inspectionId: number,
  predictionId: number
): Promise<{ deleted: boolean; inspection_id: number; prediction_id: number }> {
  return fetchJson<{ deleted: boolean; inspection_id: number; prediction_id: number }>(
    `/inspections/${inspectionId}/detections/${predictionId}`,
    { method: "DELETE" }
  );
}

export function addManualObservation(
  inspectionId: number,
  className: string,
  bboxXyxy: [number, number, number, number],
  note: string,
  timestampSec?: number | null,
  frameIndex?: number | null
): Promise<ManualObservation> {
  return fetchJson<ManualObservation>(
    `/inspections/${inspectionId}/manual-observations`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        class_name: className,
        bbox_xyxy: bboxXyxy,
        note,
        timestamp_sec: timestampSec ?? null,
        frame_index: frameIndex ?? null,
      }),
    }
  );
}

export function deleteManualObservation(
  inspectionId: number,
  obsId: number
): Promise<{ deleted: boolean }> {
  return fetchJson<{ deleted: boolean }>(
    `/inspections/${inspectionId}/manual-observations/${obsId}`,
    { method: "DELETE" }
  );
}

export function runVlmVerification(
  inspectionId: number
): Promise<VlmVerification> {
  return fetchJson<VlmVerification>(`/inspections/${inspectionId}/vlm-verify`, {
    method: "POST",
  });
}

export function generateInspectionPlaybook(
  inspectionId: number,
  topK = 6
): Promise<RagAskResponse> {
  return fetchJson<RagAskResponse>(
    `/inspections/${inspectionId}/playbook?top_k=${topK}`,
    { method: "POST" }
  );
}

export function updateInspectionNote(
  inspectionId: number,
  inspectorNote: string,
  extraMeta?: Omit<FieldMetadataPayload, "inspector_note">
): Promise<{ updated: boolean; inspector_note: string | null }> {
  return fetchJson<{ updated: boolean; inspector_note: string | null }>(
    `/inspections/${inspectionId}`,
    {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ inspector_note: inspectorNote, ...extraMeta }),
    }
  );
}

export function bulkUpdateDetectionReviews(
  inspectionId: number,
  status: ReviewStatus,
  options?: {
    minConfidence?: number;
    maxConfidence?: number;
    reviewerNote?: string;
    onlyPending?: boolean;
    predictionIds?: number[];
  }
): Promise<{ updated_count: number; status: string }> {
  return fetchJson<{ updated_count: number; status: string }>(
    `/inspections/${inspectionId}/detections/bulk`,
    {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        status,
        reviewer_note: options?.reviewerNote ?? "",
        min_confidence: options?.minConfidence ?? null,
        max_confidence: options?.maxConfidence ?? null,
        only_pending: options?.onlyPending ?? true,
        prediction_ids: options?.predictionIds ?? null,
      }),
    }
  );
}

export function getMunicipalRateCard(): Promise<MunicipalRateCard> {
  return fetchJson<MunicipalRateCard>("/municipal/rate-card");
}

export function updateMunicipalRateCard(
  payload: Omit<MunicipalRateCard, "updated_at">
): Promise<MunicipalRateCard> {
  return fetchJson<MunicipalRateCard>("/municipal/rate-card", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
}

export function verifyAfterRepair(
  inspectionId: number,
  file: File,
  resolutionNote: string,
  markResolved = true,
  confThreshold = 0.22
): Promise<InspectionDetail> {
  const form = new FormData();
  form.append("file", file);
  form.append("resolution_note", resolutionNote);
  form.append("mark_resolved", String(markResolved));
  form.append("conf_threshold", String(confThreshold));
  return fetchJson<InspectionDetail>(`/inspections/${inspectionId}/verify-repair`, {
    method: "POST",
    body: form,
  });
}

export function reopenInspection(
  inspectionId: number,
  note = ""
): Promise<InspectionDetail> {
  const qs = note ? `?note=${encodeURIComponent(note)}` : "";
  return fetchJson<InspectionDetail>(`/inspections/${inspectionId}/reopen${qs}`, {
    method: "POST",
  });
}

export function updateAfterDetectionStatus(
  inspectionId: number,
  detIndex: number,
  status: "confirmed" | "false_positive" | "pending"
): Promise<InspectionDetail> {
  return fetchJson<InspectionDetail>(
    `/inspections/${inspectionId}/after-detections/${detIndex}`,
    {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status }),
    }
  );
}

export function getAfterSourceMediaUrl(inspectionId: number): string {
  return `${API_BASE}/media/inspections/${inspectionId}/after-source`;
}

export function getAfterEvidenceMediaUrl(inspectionId: number): string {
  return `${API_BASE}/media/inspections/${inspectionId}/after-evidence`;
}

export function deleteInspection(
  inspectionId: number
): Promise<{ deleted: boolean; inspection_id: number }> {
  return fetchJson<{ deleted: boolean; inspection_id: number }>(
    `/inspections/${inspectionId}`,
    { method: "DELETE" }
  );
}

export function uploadCustomSopPdf(
  file: File,
  title: string,
  identifier: string,
  edition = "Organization-Approved Local SOP"
): Promise<{ document: Record<string, unknown>; index: Record<string, unknown> }> {
  const form = new FormData();
  form.append("file", file);
  form.append("title", title);
  form.append("identifier", identifier);
  form.append("edition", edition);
  return fetchJson<{ document: Record<string, unknown>; index: Record<string, unknown> }>(
    "/rag/documents",
    { method: "POST", body: form }
  );
}

export function askRag(
  question: string,
  inspectionId: number | null,
  topK = 5,
  mode: "qa" | "playbook" = "qa",
  sourceIds?: string[] | null
): Promise<RagAskResponse> {
  return fetchJson<RagAskResponse>("/rag/ask", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      question,
      inspection_id: inspectionId,
      top_k: topK,
      mode,
      source_ids: sourceIds && sourceIds.length > 0 ? sourceIds : null,
    }),
  });
}

export function getRagHistory(
  inspectionId?: number | null,
  limit = 30
): Promise<GuidanceHistoryItem[]> {
  const params = new URLSearchParams({ limit: String(limit) });
  if (inspectionId !== null && inspectionId !== undefined) {
    params.set("inspection_id", String(inspectionId));
  }
  return fetchJson<GuidanceHistoryItem[]>(`/rag/history?${params.toString()}`);
}

export function getSourceMediaUrl(inspectionId: number): string {
  return `${API_BASE}/media/inspections/${inspectionId}/source`;
}

export function getEvidenceMediaUrl(
  inspectionId: number,
  evidenceRef: string
): string {
  return `${API_BASE}/media/inspections/${inspectionId}/evidence/${encodeURIComponent(evidenceRef)}`;
}

export function getReportDownloadUrl(
  inspectionId: number,
  format: "pdf" | "csv" | "json"
): string {
  return `${API_BASE}/reports/${inspectionId}?format=${format}`;
}

export function getRagDocumentPage(
  sourceId: string,
  pageNumber = 1
): Promise<RagDocumentPagePreview> {
  return fetchJson<RagDocumentPagePreview>(
    `/rag/documents/${encodeURIComponent(sourceId)}/page/${Math.max(1, pageNumber)}`
  );
}

export function getRagDocumentPdfUrl(
  sourceId: string,
  pageNumber?: number
): string {
  const base = `${API_BASE}/rag/documents/${encodeURIComponent(sourceId)}/pdf`;
  return pageNumber ? `${base}#page=${pageNumber}` : base;
}

export function getActiveLearningExportUrl(): string {
  return `${API_BASE}/datasets/active-learning-export`;
}

export function registerCitizen(payload: {
  full_name: string;
  contact_id: string;
  password: string;
  ward_code?: string;
}): Promise<UserAccount> {
  return fetchJson<UserAccount>("/auth/register", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
}

export function loginUser(contact_id: string, password: string): Promise<UserAccount> {
  return fetchJson<UserAccount>("/auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ contact_id, password }),
  });
}

export function logoutUser(): Promise<{ logged_out: boolean }> {
  return fetchJson<{ logged_out: boolean }>("/auth/logout", { method: "POST" });
}

export function getAuthMe(): Promise<{ authenticated: boolean; user: UserAccount | null }> {
  return fetchJson<{ authenticated: boolean; user: UserAccount | null }>("/auth/me");
}

export function listCrewMembers(): Promise<UserAccount[]> {
  return fetchJson<UserAccount[]>("/auth/crew-members");
}

export function assignInspectionCrew(
  inspectionId: number,
  payload: {
    crew_user_id?: number | null;
    crew_name: string;
    contractor_name?: string;
    depth_band?: "shallow" | "medium" | "deep";
    priority_note?: string;
    target_sla_date?: string;
  }
): Promise<InspectionDetail> {
  return fetchJson<InspectionDetail>(`/inspections/${inspectionId}/assign-crew`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
}

export function listWorkOrders(mineOnly = false): Promise<WorkOrderItem[]> {
  const qs = mineOnly ? "?mine_only=true" : "";
  return fetchJson<WorkOrderItem[]>(`/work-orders${qs}`);
}

export function flagInspectionSpam(
  inspectionId: number,
  spamStatus: "clean" | "quarantined" | "spam_rejected",
  reason = ""
): Promise<{ inspection_id: number; spam_status: string }> {
  return fetchJson<{ inspection_id: number; spam_status: string }>(
    `/inspections/${inspectionId}/flag-spam`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ spam_status: spamStatus, reason }),
    }
  );
}

export function listPublicTickets(search = ""): Promise<InspectionSummary[]> {
  const qs = search.trim() ? `?search=${encodeURIComponent(search.trim())}` : "";
  return fetchJson<InspectionSummary[]>(`/public/tickets${qs}`);
}

export function getPublicTicket(inspectionId: number): Promise<InspectionDetail> {
  return fetchJson<InspectionDetail>(`/public/tickets/${inspectionId}`);
}

export function auditRepairSubmission(
  inspectionId: number,
  action: "approve" | "reject",
  note = ""
): Promise<InspectionDetail> {
  return fetchJson<InspectionDetail>(`/inspections/${inspectionId}/audit-repair`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action, note }),
  });
}
