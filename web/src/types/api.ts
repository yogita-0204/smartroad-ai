export type ReviewStatus = "pending" | "confirmed" | "rejected" | "uncertain";

export interface ClassDistributionItem {
  class_name: string;
  description: string;
  count: number;
}

export interface RecentInspectionRow {
  id: number;
  media_type: "image" | "video" | string;
  media_ref: string;
  corridor_id?: string;
  triage_priority?: string;
  repair_status?: string;
  citizen_report_count?: number;
  work_order_status?: string;
  spam_status?: string;
  after_scene_match?: number | null;
  created_at: string;
  inspector_note: string;
  prediction_count: number;
  confirmed_count: number;
  pending_count: number;
}

export interface ServiceReadiness {
  weights_ready: boolean;
  rag_index_ready: boolean;
  doc_count: number;
  chunk_count: number;
  llm_configured: boolean;
  onnx_ready?: boolean;
}

export interface HumanAgreementStats {
  decisive_reviewed: number;
  confirmed_total: number;
  rejected_total: number;
  reclassified_total: number;
  manual_added_total: number;
  field_precision_rate: number | null;
  per_class?: Record<
    string,
    { confirmed_same: number; reclassified: number; rejected: number }
  >;
}

export interface DashboardSummary {
  total_inspections: number;
  open_repair_count?: number;
  resolved_repair_count?: number;
  total_detections: number;
  total_guidance_queries: number;
  manual_observation_count?: number;
  review_status_counts: {
    pending: number;
    confirmed: number;
    rejected: number;
    uncertain: number;
    [key: string]: number;
  };
  class_distribution: ClassDistributionItem[];
  confirmed_class_distribution?: ClassDistributionItem[];
  human_agreement?: HumanAgreementStats;
  recent_inspections: RecentInspectionRow[];
  services: ServiceReadiness;
}

export interface HealthStatus {
  status: string;
  weights_ready: boolean;
  rag_index_ready: boolean;
  onnx_ready?: boolean;
}

export interface Prediction {
  id: number;
  class_id: number;
  class_name: string;
  confidence: number;
  bbox_xyxy: [number, number, number, number] | number[];
  timestamp_sec: number | null;
  frame_index: number | null;
  model_name: string;
  model_version: string;
  evidence_ref: string | null;
  track_id?: number | null;
  calibrated_precision?: number | null;
  reliability_tier?: "high" | "moderate" | "low" | string | null;
  review_status: ReviewStatus | string;
  reviewer_note: string;
  reviewed_at: string | null;
  corrected_class_name?: string | null;
}

export interface ManualObservation {
  id: number;
  inspection_id: number;
  class_id: number;
  class_name: string;
  bbox_xyxy: [number, number, number, number] | number[];
  timestamp_sec: number | null;
  frame_index: number | null;
  note: string;
  created_at: string;
}

export interface VlmPredictionNote {
  prediction_id: number;
  agreement: "agree" | "uncertain" | "possible_false_positive" | "possible_reclassify" | string;
  suggested_class: string | null;
  visual_cues: string[];
  rationale: string;
}

export interface VlmVerification {
  inspection_id: number;
  provider_used: string;
  surface_assessment: string;
  per_prediction_reviews: VlmPredictionNote[];
  potential_missed_distresses: string[];
  suggested_rag_questions: string[];
  advisory_notice: string;
  created_at?: string;
}

export interface QualityReport {
  width?: number;
  height?: number;
  blur_laplacian_var?: number;
  mean_luma?: number;
  dark_pixel_ratio?: number;
  bright_glare_ratio?: number;
  is_blurry?: boolean;
  is_underexposed?: boolean;
  is_overexposed_glare?: boolean;
  is_low_resolution?: boolean;
  status?: "good" | "caution" | "poor" | string;
  warnings?: string[];
  blurry_frames?: number;
  underexposed_frames?: number;
  glare_frames?: number;
}

export interface InspectionSummary {
  id: number;
  media_type: "image" | "video" | string;
  media_ref: string;
  created_at: string;
  inspector_note: string;
  corridor_id?: string;
  chainage?: string;
  inspector_name?: string;
  surface_condition?: string;
  triage_priority?: string;
  prediction_count?: number;
  confirmed_count?: number;
  rejected_count?: number;
  uncertain_count?: number;
  pending_count?: number;
  classes_detected?: string[];
  guidance_count?: number;
  repair_status?: "open" | "resolved" | string;
  resolved_at?: string | null;
  resolution_note?: string;
  has_after_image?: boolean;
  citizen_report_count?: number;
  work_order_status?: string;
  spam_status?: string;
  after_scene_match?: number | null;
}

export interface MunicipalRateCard {
  currency: string;
  agency_name: string;
  cost_per_pothole: number;
  cost_per_alligator_patch: number;
  cost_per_linear_crack: number;
  minutes_per_pothole: number;
  minutes_per_alligator_patch: number;
  minutes_per_linear_crack: number;
  crew_size_pothole: number;
  crew_size_structural: number;
  updated_at?: string | null;
}

export interface MunicipalRepairAction {
  class_code: string;
  title: string;
  count: number;
  urgency: string;
  method: string;
  equipment: string[];
  manual_ref: string;
}

export interface MunicipalWorkPlan {
  basis: "confirmed" | "pending_preview" | string;
  video_track_deduped?: boolean;
  depth_band?: "shallow" | "medium" | "deep" | string;
  depth_label?: string;
  depth_materials_note?: string;
  confirmed_counts: Record<string, number>;
  active_counts: Record<string, number>;
  confirmed_total: number;
  active_total: number;
  pending_count: number;
  triage_level: "immediate" | "scheduled" | "routine" | "clean" | string;
  triage_label: string;
  triage_reason: string;
  advisory_notice: string;
  repair_actions: MunicipalRepairAction[];
  rates_configured: boolean;
  currency: string;
  agency_name: string;
  estimated_cost: number | null;
  estimated_hours: number | null;
  estimated_minutes: number | null;
  recommended_crew_size: number | null;
}

export interface AfterDetectionItem {
  class_id: number;
  class_name: string;
  confidence: number;
  bbox_xyxy: number[];
  status?: "pending" | "confirmed" | "false_positive" | string;
}

export interface RagCitation {
  evidence_tag?: string;
  source_id?: string;
  source_title?: string;
  page_number?: number;
  section_heading?: string;
  chunk_id?: string;
  score?: number;
  bm25_score?: number;
  possible_table_flag?: boolean;
  snippet?: string;
  full_text?: string;
}

export interface GuidanceHistoryItem {
  id: number;
  inspection_id: number | null;
  question: string;
  answer: string;
  abstained: boolean;
  citations: RagCitation[];
  created_at: string;
  max_retrieval_score?: number | null;
  provider_used?: string;
  mode?: "qa" | "playbook" | string;
  grounding_verified?: boolean;
}

export interface HeuristicEvent {
  group_id: number;
  class_id: number;
  class_name: string;
  start_sec: number;
  end_sec: number;
  observation_count: number;
  max_confidence: number;
  is_certified_unique_count: boolean;
  track_id?: number | null;
}

export interface UserAccount {
  id: number;
  full_name: string;
  contact_id: string;
  role: "citizen" | "municipal_officer" | "field_crew" | string;
  ward_code: string;
  trust_score: number;
  spam_flags: number;
}

export interface WorkOrderItem {
  id: number;
  inspection_id: number;
  assigned_by_user_id?: number | null;
  crew_user_id?: number | null;
  crew_name: string;
  contractor_name: string;
  depth_band: "shallow" | "medium" | "deep" | string;
  priority_note: string;
  target_sla_date: string;
  is_overdue_sla?: boolean;
  estimated_cost_inr?: number | null;
  crew_size?: number | null;
  estimated_hours?: number | null;
  status: string;
  assigned_at: string;
  submitted_at?: string | null;
  resolved_at?: string | null;
  corridor_id?: string;
  chainage?: string;
  media_ref?: string;
  citizen_report_count?: number;
  repair_status?: string;
  after_image_path?: string | null;
  after_scene_match?: number | null;
  reused_after_from_id?: number | null;
}

export interface AuditEventItem {
  id: number;
  inspection_id: number;
  actor_user_id?: number | null;
  actor_role: string;
  actor_name: string;
  action: string;
  details: Record<string, unknown>;
  created_at: string;
}

export interface CitizenReportEntry {
  id: number;
  inspection_id: number;
  user_id?: number | null;
  reporter_name: string;
  note: string;
  reported_at: string;
}

export interface FraudCheckResult {
  scene_match_score?: number | null;
  orb_good_matches?: number;
  hist_correlation?: number;
  grad_correlation?: number;
  fraud_risk?: "low" | "review" | "high" | string;
  reused_after_from_id?: number | null;
  note?: string;
}

export interface InspectionDetail {
  inspection: InspectionSummary;
  predictions: Prediction[];
  manual_observations?: ManualObservation[];
  guidance_history: GuidanceHistoryItem[];
  heuristic_events?: HeuristicEvent[];
  quality?: QualityReport;
  inference_meta?: {
    conf_threshold?: number;
    imgsz?: number;
    runtime_backend?: string;
    tiling_used?: boolean;
    cross_class_nms?: boolean;
    video_metrics?: VideoMetrics;
  };
  latest_vlm?: VlmVerification | null;
  exif?: {
    has_exif?: boolean;
    captured_at_exif?: string | null;
    camera_make_model?: string | null;
    approx_camera_lat?: number | null;
    approx_camera_lon?: number | null;
    gps_scope_note?: string | null;
  };
  duplicate_of_id?: number | null;
  after_quality?: QualityReport;
  after_detections?: AfterDetectionItem[];
  after_evidence_ref?: string | null;
  work_plan?: MunicipalWorkPlan;
  work_order?: WorkOrderItem | null;
  audit_timeline?: AuditEventItem[];
  citizen_reports?: CitizenReportEntry[];
  reused_after_from_id?: number | null;
  merged_into_existing_ticket?: boolean;
  fraud_check?: FraudCheckResult | null;
}

export interface VideoMetrics {
  duration_sec: number | null;
  width: number;
  height: number;
  source_fps: number | null;
  sample_interval_sec: number;
  total_frames_read: number;
  sampled_frames: number;
  failed_frames: number;
  missing_timestamp_frames: number;
  elapsed_sec: number;
  effective_processed_fps: number;
  peak_rss_mb: number;
  conf_threshold?: number;
  blurry_frames?: number;
  underexposed_frames?: number;
  glare_frames?: number;
  quality_status?: string;
  quality_warnings?: string[];
}

export interface VideoInspectionResult {
  detail: InspectionDetail;
  metrics: VideoMetrics;
  heuristic_events: HeuristicEvent[];
}

export interface RagAskResponse {
  question: string;
  answer: string;
  abstained: boolean;
  max_retrieval_score: number;
  provider_used: string;
  citations: RagCitation[];
  inspection_context_used: boolean;
  cited_tags?: string[];
  grounding_verified?: boolean;
  mode?: string;
}

export interface RagDocumentPagePreview {
  source_id: string;
  source_title: string;
  identifier: string;
  edition: string;
  page_number: number;
  total_pages: number;
  text: string;
  image_data_url: string;
}

export interface SystemDocumentInfo {
  source_id: string;
  title: string;
  identifier: string;
  edition: string;
  publication_date: string;
  amendments: string;
  source_url: string;
  license_status: string;
  local_filename: string;
  sha256: string;
  date_acquired_utc: string;
}

export interface SystemInfo {
  model: {
    architecture: string;
    weights_ready: boolean;
    onnx_ready?: boolean;
    active_backend?: string;
    weights_ref: string;
    onnx_ref?: string | null;
    class_map: Record<string, number>;
    class_descriptions: Record<string, string>;
    training_metrics: Record<string, unknown> | null;
    calibration?: Record<string, unknown> | null;
    status_note: string;
  };
  dataset: Record<string, unknown> | null;
  rag: {
    embedding_model: string;
    index_ready: boolean;
    chunk_count: number;
    dimension: number;
    index_bytes: number;
    built_utc: string | null;
    min_similarity_threshold: number;
    llm_provider: string;
    llm_configured: boolean;
    documents: SystemDocumentInfo[];
  };
}
