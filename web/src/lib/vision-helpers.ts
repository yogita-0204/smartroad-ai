import type { ReviewStatus } from "@/types/api";

export const ALLOWED_IMAGE_EXTENSIONS = [
  ".jpg",
  ".jpeg",
  ".png",
  ".bmp",
  ".webp",
] as const;

export const ALLOWED_VIDEO_EXTENSIONS = [
  ".mp4",
  ".avi",
  ".mov",
  ".mkv",
  ".webm",
] as const;

export const MAX_IMAGE_BYTES = 25 * 1024 * 1024;
export const MAX_VIDEO_BYTES = 200 * 1024 * 1024;

export const DAMAGE_CLASS_DESCRIPTIONS: Record<string, string> = {
  D00: "Longitudinal crack",
  D10: "Transverse crack",
  D20: "Alligator crack",
  D40: "Pothole",
};

export const REVIEW_STATUS_META: Record<
  ReviewStatus,
  { label: string; stroke: string; badgeVariant: "warning" | "success" | "danger" | "info" }
> = {
  pending: { label: "Pending review", stroke: "#f59e0b", badgeVariant: "warning" },
  confirmed: { label: "Confirmed", stroke: "#10b981", badgeVariant: "success" },
  rejected: { label: "Rejected", stroke: "#ef4444", badgeVariant: "danger" },
  uncertain: { label: "Uncertain", stroke: "#fb923c", badgeVariant: "warning" },
};

export function validateImageUploadMeta(
  fileName: string,
  byteSize: number
): string | null {
  const dotIdx = fileName.lastIndexOf(".");
  const ext = dotIdx >= 0 ? fileName.slice(dotIdx).toLowerCase() : "";
  if (
    !ALLOWED_IMAGE_EXTENSIONS.includes(
      ext as (typeof ALLOWED_IMAGE_EXTENSIONS)[number]
    )
  ) {
    return `Unsupported format "${ext || "unknown"}". Use JPG, PNG, BMP, or WEBP.`;
  }
  if (byteSize <= 0) {
    return "Selected file is empty.";
  }
  if (byteSize > MAX_IMAGE_BYTES) {
    return `File exceeds the ${MAX_IMAGE_BYTES / (1024 * 1024)} MB upload limit.`;
  }
  return null;
}

export function validateVideoUploadMeta(
  fileName: string,
  byteSize: number
): string | null {
  const dotIdx = fileName.lastIndexOf(".");
  const ext = dotIdx >= 0 ? fileName.slice(dotIdx).toLowerCase() : "";
  if (
    !ALLOWED_VIDEO_EXTENSIONS.includes(
      ext as (typeof ALLOWED_VIDEO_EXTENSIONS)[number]
    )
  ) {
    return `Unsupported format "${ext || "unknown"}". Use MP4, AVI, MOV, MKV, or WEBM.`;
  }
  if (byteSize <= 0) {
    return "Selected video file is empty.";
  }
  if (byteSize > MAX_VIDEO_BYTES) {
    return `Video exceeds the ${MAX_VIDEO_BYTES / (1024 * 1024)} MB upload limit.`;
  }
  return null;
}

export function normalizeReviewStatus(status: string): ReviewStatus {
  const s = status.trim().toLowerCase();
  if (s === "confirmed" || s === "rejected" || s === "uncertain") {
    return s;
  }
  return "pending";
}

export function formatConfidencePercent(confidence: number): string {
  const clamped = Math.max(0, Math.min(1, confidence));
  return `${(clamped * 100).toFixed(1)}%`;
}

export function formatTimestampSec(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined || Number.isNaN(seconds)) {
    return "—";
  }
  const safe = Math.max(0, seconds);
  const mins = Math.floor(safe / 60);
  const secs = safe - mins * 60;
  return `${String(mins).padStart(2, "0")}:${secs.toFixed(1).padStart(4, "0")}`;
}

export const RELIABILITY_TIER_META: Record<
  string,
  { label: string; variant: "success" | "info" | "warning" }
> = {
  high: { label: "High cal. precision", variant: "success" },
  moderate: { label: "Moderate precision", variant: "info" },
  low: { label: "Low — verify carefully", variant: "warning" },
};

export function boxToRect(bbox: number[]): {
  x: number;
  y: number;
  width: number;
  height: number;
} {
  const [x1 = 0, y1 = 0, x2 = 0, y2 = 0] = bbox;
  return {
    x: Math.min(x1, x2),
    y: Math.min(y1, y2),
    width: Math.max(1, Math.abs(x2 - x1)),
    height: Math.max(1, Math.abs(y2 - y1)),
  };
}

const ROLE_LABELS: Record<string, string> = {
  citizen: "Citizen",
  municipal_officer: "PWD Officer",
  field_crew: "Field Crew",
};

export function formatRoleLabel(role: string | null | undefined): string {
  const key = (role ?? "").trim().toLowerCase();
  return ROLE_LABELS[key] ?? (role || "Guest");
}

const WORK_ORDER_LABELS: Record<string, string> = {
  none: "Unassigned",
  crew_assigned: "Crew Dispatched",
  repair_submitted: "Proof Awaiting Audit",
  verified_resolved: "Verified Fixed",
};

export function formatWorkOrderStatus(status: string | null | undefined): string {
  const key = (status ?? "").trim().toLowerCase();
  return WORK_ORDER_LABELS[key] ?? (status || "Open");
}

const AUDIT_ACTION_LABELS: Record<string, string> = {
  CITIZEN_REPORTED: "Reported by Citizen",
  CITIZEN_UPVOTED: "Spot Confirmed (+1 Citizen)",
  CREW_ASSIGNED: "Crew Dispatched",
  REPAIR_SUBMITTED: "Repair Proof Uploaded",
  FRAUD_WARNING_FLAGGED: "Scene Mismatch Alert",
  TICKET_RESOLVED: "Verified & Resolved",
  TICKET_REOPENED: "Reopened by Officer",
  REPAIR_REJECTED: "Returned to Crew",
  MARKED_SPAM: "Flagged as Spam",
  UNFLAGGED_SPAM: "Restored from Spam",
};

export function formatAuditAction(action: string | null | undefined): string {
  const key = (action ?? "").trim().toUpperCase();
  return AUDIT_ACTION_LABELS[key] ?? action?.replaceAll("_", " ") ?? "Updated";
}

export function formatLocalTimestamp(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) {
    return iso.slice(0, 16).replace("T", " ");
  }
  return d.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}
