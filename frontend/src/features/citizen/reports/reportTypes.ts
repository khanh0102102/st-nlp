export interface CitizenReportCategory {
  id: string;
  category_code: string;
  category_name: string;
  sort_order: number;
}

export interface CitizenReport {
  id: string;
  raw_content: string;
  address: string | null;
  latitude: number | null;
  longitude: number | null;
  status: string;
  final_category: CitizenReportCategory | null;
  latest_prediction_status?: string | null;
  submitted_at: string;
  created_at: string;
  updated_at: string;
}

export interface CitizenReportPrediction {
  id: string;
  predicted_category_id: string | null;
  predicted_category: CitizenReportCategory | null;
  model_version_id: string | null;
  model_version: string | null;
  preprocessing_run_id: string;
  preprocessing_version: string | null;
  confidence_value: number | null;
  confidence_type: string | null;
  inference_status: string;
  needs_review: boolean;
  error_code: string | null;
  processing_time_ms: number | null;
  created_at: string;
}

export interface CitizenReportListResponse {
  data: CitizenReport[];
  meta: {
    page: number;
    page_size: number;
    total: number;
  };
}

export interface CitizenReportHistoryEntry {
  action: string;
  timestamp: string | null;
  status: string | null;
  inference_status: string | null;
  review_action: string | null;
  category_code: string | null;
}

export interface CitizenReportHistoryResponse {
  data: CitizenReportHistoryEntry[];
}

export interface CitizenReportPredictionResponse {
  data: CitizenReportPrediction;
}

export interface CreateCitizenReportRequest {
  raw_content: string;
  address: string | null;
  latitude: number | null;
  longitude: number | null;
}

export interface CreateCitizenReportResponse {
  data: CitizenReport;
  meta: {
    prediction: CitizenReportPrediction;
    audit_event_recorded: boolean;
  };
}

export interface CitizenReportAttachment {
  id: string;
  filename: string;
  mime_type: string;
  size_bytes: number;
  created_at: string;
}

export interface CitizenReportDetailResponse {
  data: CitizenReport;
  attachments: CitizenReportAttachment[];
}

export interface UploadReportAttachmentResponse {
  data: {
    id: string;
    filename: string;
    mime_type: string;
    size_bytes: number;
  };
  meta: {
    audit_event_recorded: boolean;
  };
}
