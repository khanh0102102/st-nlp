import { apiClient } from "../../../shared/api/apiClient";
import { API_PATHS } from "../../../shared/api/apiPaths";
import type {
  CreateCitizenReportRequest,
  CreateCitizenReportResponse,
  CitizenReportDetailResponse,
  UploadReportAttachmentResponse,
  CitizenReportListResponse,
  CitizenReportHistoryResponse,
  CitizenReportPredictionResponse
} from "./reportTypes";

export const citizenReportApi = {
  createReport(
    payload: CreateCitizenReportRequest,
    csrfToken: string
  ): Promise<CreateCitizenReportResponse> {
    return apiClient.post<CreateCitizenReportResponse>(
      API_PATHS.citizen.reports,
      payload,
      { csrfToken }
    );
  },

  uploadAttachment(
    reportId: string,
    file: File,
    csrfToken: string
  ): Promise<UploadReportAttachmentResponse> {
    const form = new FormData();
    form.append("file", file);
    return apiClient.postForm<UploadReportAttachmentResponse>(
      API_PATHS.citizen.reportAttachments(reportId),
      form,
      { csrfToken }
    );
  },

  listReports(
    page = 1,
    pageSize = 20,
    signal?: AbortSignal
  ): Promise<CitizenReportListResponse> {
    const query = new URLSearchParams({ page: String(page), page_size: String(pageSize) });
    return apiClient.get<CitizenReportListResponse>(
      API_PATHS.citizen.reports + "?" + query.toString(),
      { signal }
    );
  },

  getReport(
    reportId: string,
    signal?: AbortSignal
  ): Promise<CitizenReportDetailResponse> {
    return apiClient.get<CitizenReportDetailResponse>(
      API_PATHS.citizen.reportDetail(reportId),
      { signal }
    );
  },

  getPrediction(
    reportId: string,
    signal?: AbortSignal
  ): Promise<CitizenReportPredictionResponse> {
    return apiClient.get<CitizenReportPredictionResponse>(
      API_PATHS.citizen.reportPrediction(reportId),
      { signal }
    );
  },

  getHistory(
    reportId: string,
    signal?: AbortSignal
  ): Promise<CitizenReportHistoryResponse> {
    return apiClient.get<CitizenReportHistoryResponse>(
      API_PATHS.citizen.reportHistory(reportId),
      { signal }
    );
  },

  downloadAttachment(
    reportId: string,
    attachmentId: string,
    signal?: AbortSignal
  ): Promise<Blob> {
    return apiClient.requestBlob(
      API_PATHS.citizen.reportAttachment(reportId, attachmentId),
      { signal }
    );
  }
};
