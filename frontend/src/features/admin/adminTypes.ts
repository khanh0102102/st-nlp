export interface AdminMapReportFilters {
  status: string;
  category_code: string;
  created_from: string;
  created_to: string;
}

export interface AdminMapReportItem {
  id: string;
  summary: string;
  category: AdminReportCategory | null;
  status: string;
  submitted_at: string;
  latitude: number;
  longitude: number;
}

export interface AdminMapReportResponse {
  data: AdminMapReportItem[];
  meta: { page: number; page_size: number; total: number };
}

export interface AdminDashboardFilters {
  status: string;
  category_code: string;
  created_from: string;
  created_to: string;
}

export interface AdminDashboardSummary {
  total_reports: number;
  pending_reviews: number;
  status_counts: Record<string, number>;
}

export interface AdminCategoryMetric {
  id: string;
  category_code: string;
  category_name: string;
  sort_order: number;
  report_count: number;
}

export interface AdminDataResponse<T> {
  data: T;
}

export interface AdminReportCategory {
  id: string;
  category_code: string;
  category_name: string;
  sort_order: number;
}

export interface AdminReportFilters {
  q: string;
  status: string;
  category_code: string;
  created_from: string;
  created_to: string;
  prediction_status: string;
}

export interface AdminReportListItem {
  id: string;
  raw_content: string;
  user_id: string;
  address: string | null;
  latitude: number | null;
  longitude: number | null;
  status: string;
  final_category: AdminReportCategory | null;
  latest_prediction_status: string | null;
  review_status: "REVIEWED" | "PENDING_REVIEW";
  submitted_at: string;
  created_at: string;
  updated_at: string;
}

export interface AdminReportListResponse {
  data: AdminReportListItem[];
  meta: {
    page: number;
    page_size: number;
    total: number;
  };
}

export interface AdminReportAttachment {
  id: string;
  filename: string | null;
  mime_type: string;
  size_bytes: number;
  status: "READY" | "PENDING" | "FAILED" | "QUARANTINED" | string;
  created_at?: string;
}

export interface AdminReportPrediction {
  id: string;
  predicted_category_id: string | null;
  predicted_category: AdminReportCategory | null;
  model_version_id: string | null;
  model_version: string | null;
  preprocessing_version: string | null;
  confidence_value: number | null;
  confidence_type: string | null;
  inference_status: string;
  needs_review: boolean;
  created_at: string;
}

export interface AdminReportDetailData {
  id: string;
  raw_content: string;
  user_id: string;
  address: string | null;
  latitude: number | null;
  longitude: number | null;
  status: string;
  final_category: AdminReportCategory | null;
  submitted_at: string;
  created_at: string;
  updated_at: string;
}

export interface AdminReportDetail {
  data: AdminReportDetailData;
  attachments: AdminReportAttachment[];
  predictions: AdminReportPrediction[];
}

export interface AdminReportReview {
  id: string;
  prediction_id: string;
  reviewer: string | null;
  previous_category: AdminReportCategory | null;
  selected_category: AdminReportCategory | null;
  action_code: "CONFIRMED" | "CORRECTED" | string;
  note: string | null;
  reviewed_at: string;
}

export interface AdminReportHistoryEntry {
  action: string;
  timestamp: string | null;
  status: string | null;
  inference_status: string | null;
  review_action: string | null;
  category_code: string | null;
}

export interface AdminReportHistoryResponse {
  data: AdminReportHistoryEntry[];
}

export interface AdminReviewCreateRequest {
  category_code: string;
  prediction_id: string;
  expected_latest_review_id: string | null;
  expected_final_category_id: string | null;
  note?: string;
}

export interface AdminStatusChangeResponse {
  data: {
    id: string;
    from_status: string;
    status: string;
  };
  meta: {
    audit_event_recorded: boolean;
  };
}


export interface AdminDatasetSummary {
  id: string;
  dataset_name: string;
  version_label: string;
  dataset_status: "DRAFT" | "VALIDATING" | "READY" | "FROZEN" | "ARCHIVED" | string;
  label_schema_version: string;
  sample_count: number;
}

export interface AdminDatasetListResponse {
  data: AdminDataset[];
  meta: { page: number; page_size: number; total: number };
}

export type TrainingRunStatus = "QUEUED" | "RUNNING" | "SUCCEEDED" | "FAILED" | "CANCELLED";

export interface TrainingRun {
  id: string;
  dataset_id: string;
  model_family: string;
  algorithm_name: string;
  run_status: TrainingRunStatus;
  progress: Record<string, unknown> | null;
  attempt_count: number;
  max_attempts: number;
  created_at: string;
  started_at: string | null;
  finished_at: string | null;
  duration_ms: number | null;
  failure_code: string | null;
  failure_summary: string | null;
  artifact_uri: string | null;
  dataset_snapshot_sha256: string | null;
}

export interface TrainingMetric {
  metric_name: string;
  metric_value: number;
  data_split: string;
  averaging: string | null;
  category_id: string | null;
  support_count: number | null;
  details: Record<string, unknown> | null;
}

export interface TrainingRunListResponse {
  data: TrainingRun[];
  meta: { page: number; page_size: number; total: number };
}

export interface TrainingRunDetailResponse {
  data: TrainingRun;
  metrics: TrainingMetric[];
}

export interface TrainingRunCreateResponse {
  data: TrainingRun;
  meta: { idempotent_replay: boolean };
}

export interface TrainingRunCreateRequest {
  dataset_id: string;
  model_family: "NB" | "SVM" | "CNN_1D" | "LSTM";
  random_seed: number;
  epochs: number;
}

export type ModelStatus = "REGISTERED" | "EVALUATED" | "APPROVED" | "ACTIVE" | "RETIRED" | "REJECTED";
export interface ModelVersion {
  id: string; model_family: string; algorithm_name: string; version_label: string;
  text_representation: string; preprocessing_version: string; label_schema_version: string;
  training_run_id: string | null; training_run_status: string | null;
  training_run_created_at: string | null; training_run_finished_at: string | null;
  dataset: { id: string; name: string; version_label: string; status: string; label_schema_version: string } | null;
  dataset_snapshot_sha256: string | null; artifact_uri: string; artifact_checksum: string;
  hyperparameters: Record<string, unknown> | null; metrics_summary: Record<string, unknown> | null;
  status: ModelStatus; is_active: boolean; registered_by: string | null; approved_by: string | null;
  approved_at: string | null; activated_at: string | null; retired_at: string | null; created_at: string;
  score_type: string; calibration_status: string;
}
export type ModelMetric = TrainingMetric;
export interface ModelListResponse { data: ModelVersion[]; meta: { page: number; page_size: number; total: number }; }
export interface ModelDetailResponse {
  data: ModelVersion; metrics: ModelMetric[];
  approval: { eligible: boolean; blockers: string[]; thresholds_configured: boolean };
}
export interface ModelHistoryEvent {
  actor_id?: string; action?: string; resource_type?: string; resource_id?: string;
  timestamp?: string; outcome?: string; request_id?: string | null; details?: Record<string, unknown>;
}
export interface ModelHistoryResponse { data: ModelHistoryEvent[]; }
export interface ModelRegisterRequest {
  model_family: "NB" | "SVM" | "CNN_1D" | "LSTM"; algorithm_name: string; version_label: string;
  text_representation: string; preprocessing_version: string; label_schema_version: string;
  artifact_uri: string; artifact_checksum: string; training_run_id?: string | null;
  hyperparameters_json?: Record<string, unknown> | null; metrics_summary_json?: Record<string, unknown> | null;
}
export interface ModelLifecycleResponse { data: ModelVersion; meta: { audit_event_recorded: boolean }; }

export interface AdminDatasetCsvError {
  line_number: number | null;
  column: string | null;
  code: string;
  message: string;
}

export interface AdminDatasetCsvPreview {
  dataset_id: string;
  dataset_version: string;
  filename: string;
  file_sha256: string;
  encoding: string;
  total_rows: number;
  valid_rows: number;
  rejected_rows: number;
  valid: boolean;
  can_import: boolean;
  already_imported?: boolean;
  existing_import?: AdminDatasetCsvImportReceipt;
  preview_rows: Array<Record<string, string | number>>;
  errors: AdminDatasetCsvError[];
  error_count: number;
  errors_truncated: boolean;
  preview_token: string;
  idempotency_key: string;
}

export interface AdminDatasetCsvPreviewResponse {
  data: AdminDatasetCsvPreview;
  meta: {
    max_file_bytes: number;
    max_rows: number;
    preview_rows: number;
    audit_event_recorded: boolean;
  };
}

export interface AdminDatasetCsvImportReceipt {
  import_id: string;
  idempotency_key: string;
  dataset_id: string;
  dataset_version: string;
  imported_by: string;
  imported_at: string;
  filename: string;
  file_sha256: string;
  encoding: string;
  total_rows: number;
  valid_rows: number;
  rejected_rows: number;
  imported_sample_count: number;
  source_type_counts: Record<string, number>;
  result: "COMMITTED" | string;
  validation_result: "PASSED" | string;
  format_version: string;
}

export interface AdminDatasetCsvImportResponse {
  data: {
    import: AdminDatasetCsvImportReceipt;
    dataset_status: string;
    sample_count: number;
    class_distribution: Record<string, number>;
  };
  meta: {
    idempotent_replay: boolean;
    audit_event_recorded: boolean;
  };
}


export interface AdminDataset extends AdminDatasetSummary {
  parent_dataset_id: string | null;
  split_config: Record<string, unknown> | null;
  class_distribution: Record<string, number>;
  validation_report_uri: string | null;
  provenance_summary: Record<string, unknown> | null;
  created_by: string;
  created_at: string;
  frozen_at: string | null;
}
export interface AdminDatasetDetailResponse { data: AdminDataset; }
export interface AdminDatasetCreateRequest { dataset_name: string; version_label: string; }
export interface AdminDatasetPatchRequest {
  dataset_name?: string;
  split_config_json?: Record<string, unknown> | null;
}
export interface AdminDatasetSample {
  id: string;
  dataset_id: string;
  text_content: string;
  category: AdminReportCategory | null;
  labeling_status: "LABELED" | "UNLABELED" | "NEEDS_REVIEW" | "INSUFFICIENT_INFORMATION" | string;
  split: "TRAIN" | "VALIDATION" | "TEST" | null;
  source_type: string;
  source_report_id: string | null;
  source_review_id: string | null;
  text_fingerprint: string;
  label_guideline_version: string | null;
  created_at: string;
  updated_at: string;
}
export interface AdminDatasetSampleListResponse {
  data: AdminDatasetSample[];
  meta: { page: number; page_size: number; total: number };
}
export interface AdminDatasetSampleFilters {
  q: string;
  category_code: string;
  split: string;
  labeling_status: string;
}
export interface AdminDatasetSampleCreateRequest {
  text_content: string;
  category_code: string | null;
  labeling_status: string;
  split: string | null;
  source_type: string;
  source_report_id?: string | null;
  source_review_id?: string | null;
  label_guideline_version?: string | null;
}
export interface AdminDatasetSamplePatchRequest {
  text_content: string;
  category_code: string | null;
  labeling_status: string;
  split: string | null;
  label_guideline_version: string | null;
}
export interface AdminDatasetValidationResult {
  dataset_id: string;
  dataset_name: string;
  version_label: string;
  label_schema_version: string;
  dataset_fingerprint: string;
  valid: boolean;
  issues: string[];
  sample_count: number;
  labeled_sample_count: number;
  split_counts: Record<string, number>;
  class_distribution: Record<string, number>;
}
export interface AdminDatasetValidationResponse {
  data: AdminDatasetValidationResult;
  meta: { dataset_status: string; audit_event_recorded: boolean };
}
export interface AdminDatasetVersionResponse {
  data: { frozen_parent: AdminDataset; new_version: AdminDataset };
  meta: {
    audit_event_recorded: boolean;
    freeze_audit_event_recorded: boolean;
    version_audit_event_recorded: boolean;
  };
}
