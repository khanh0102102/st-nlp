import { apiClient } from "../../shared/api/apiClient";
import { API_PATHS } from "../../shared/api/apiPaths";
import type {
  AdminCategoryMetric,
  AdminDashboardFilters,
  AdminDataResponse,
  AdminDashboardSummary,
  AdminMapReportFilters,
  AdminMapReportResponse,
  AdminReportCategory,
  AdminReportDetail,
  AdminReportFilters,
  AdminReportHistoryResponse,
  AdminReportListResponse,
  AdminReportReview,
  AdminReviewCreateRequest,
  AdminStatusChangeResponse,
  AdminDatasetListResponse,
  AdminDatasetCsvPreviewResponse,
  AdminDatasetCsvImportResponse
} from "./adminTypes";

function dashboardPath(path: string, filters: AdminDashboardFilters): string {
  const query = new URLSearchParams();
  if (filters.status) query.set("status", filters.status);
  if (filters.category_code) query.set("category_code", filters.category_code);
  if (filters.created_from) query.set("created_from", filters.created_from);
  if (filters.created_to) query.set("created_to", filters.created_to);
  const suffix = query.toString();
  return suffix ? `${path}?${suffix}` : path;
}

export const adminApi = {
  listDatasets(
    page = 1,
    pageSize = 100,
    signal?: AbortSignal
  ): Promise<AdminDatasetListResponse> {
    const query = new URLSearchParams({
      page: String(page),
      page_size: String(pageSize)
    });
    return apiClient.get<AdminDatasetListResponse>(
      API_PATHS.admin.datasets + "?" + query.toString(),
      { signal }
    );
  },

  previewDatasetCsvImport(
    datasetId: string,
    file: File,
    signal?: AbortSignal
  ): Promise<AdminDatasetCsvPreviewResponse> {
    const body = new FormData();
    body.append("file", file, file.name);
    return apiClient.postForm<AdminDatasetCsvPreviewResponse>(
      API_PATHS.admin.datasetCsvPreview(datasetId),
      body,
      { signal }
    );
  },

  importDatasetCsv(
    datasetId: string,
    file: File,
    previewToken: string,
    signal?: AbortSignal
  ): Promise<AdminDatasetCsvImportResponse> {
    const body = new FormData();
    body.append("file", file, file.name);
    body.append("preview_token", previewToken);
    return apiClient.postForm<AdminDatasetCsvImportResponse>(
      API_PATHS.admin.datasetCsvImport(datasetId),
      body,
      { signal }
    );
  },

  listMapReports(
    filters: AdminMapReportFilters,
    page: number,
    pageSize: number,
    signal?: AbortSignal
  ): Promise<AdminMapReportResponse> {
    const query = new URLSearchParams({
      page: String(page),
      page_size: String(pageSize)
    });
    if (filters.status) query.set("status", filters.status);
    if (filters.category_code) query.set("category_code", filters.category_code);
    if (filters.created_from) query.set("created_from", filters.created_from);
    if (filters.created_to) query.set("created_to", filters.created_to);

    return apiClient.get<AdminMapReportResponse>(
      API_PATHS.admin.mapReports + "?" + query.toString(),
      { signal }
    );
  },


  getDashboardSummary(
    filters: AdminDashboardFilters,
    signal?: AbortSignal
  ): Promise<AdminDataResponse<AdminDashboardSummary>> {
    return apiClient.get<AdminDataResponse<AdminDashboardSummary>>(
      dashboardPath(API_PATHS.admin.dashboardSummary, filters),
      { signal }
    );
  },

  getDashboardCategories(
    filters: AdminDashboardFilters,
    signal?: AbortSignal
  ): Promise<AdminDataResponse<AdminCategoryMetric[]>> {
    return apiClient.get<AdminDataResponse<AdminCategoryMetric[]>>(
      dashboardPath(API_PATHS.admin.dashboardCategories, filters),
      { signal }
    );
  },

  getCategories(signal?: AbortSignal): Promise<AdminDataResponse<AdminReportCategory[]>> {
    return apiClient.get<AdminDataResponse<AdminReportCategory[]>>(
      API_PATHS.admin.categories,
      { signal }
    );
  },

  listReports(
    filters: AdminReportFilters,
    page: number,
    pageSize: number,
    signal?: AbortSignal
  ): Promise<AdminReportListResponse> {
    const query = new URLSearchParams({
      page: String(page),
      page_size: String(pageSize)
    });
    if (filters.q.trim()) query.set("q", filters.q.trim());
    if (filters.status) query.set("status", filters.status);
    if (filters.category_code) query.set("category_code", filters.category_code);
    if (filters.created_from) query.set("created_from", filters.created_from);
    if (filters.created_to) query.set("created_to", filters.created_to);
    if (filters.prediction_status) query.set("prediction_status", filters.prediction_status);

    return apiClient.get<AdminReportListResponse>(
      API_PATHS.admin.reports + "?" + query.toString(),
      { signal }
    );
  },

  getReport(reportId: string, signal?: AbortSignal): Promise<AdminReportDetail> {
    return apiClient.get<AdminReportDetail>(API_PATHS.admin.reportDetail(reportId), { signal });
  },

  getReportReviews(reportId: string, signal?: AbortSignal): Promise<AdminDataResponse<AdminReportReview[]>> {
    return apiClient.get<AdminDataResponse<AdminReportReview[]>>(
      API_PATHS.admin.reportReviews(reportId),
      { signal }
    );
  },

  getReportHistory(reportId: string, signal?: AbortSignal): Promise<AdminReportHistoryResponse> {
    return apiClient.get<AdminReportHistoryResponse>(
      API_PATHS.admin.reportHistory(reportId),
      { signal }
    );
  },

  downloadAttachment(
    reportId: string,
    attachmentId: string,
    signal?: AbortSignal
  ): Promise<Blob> {
    return apiClient.requestBlob(
      API_PATHS.admin.reportAttachment(reportId, attachmentId),
      { signal }
    );
  },

  createReview(
    reportId: string,
    payload: AdminReviewCreateRequest,
    csrfToken: string
  ): Promise<AdminDataResponse<{ id: string; action_code: string }>> {
    return apiClient.post<AdminDataResponse<{ id: string; action_code: string }>>(
      API_PATHS.admin.reportReviews(reportId),
      payload,
      { csrfToken }
    );
  },

  changeReportStatus(
    reportId: string,
    status: string,
    expectedStatus: string,
    csrfToken: string
  ): Promise<AdminStatusChangeResponse> {
    return apiClient.patch<AdminStatusChangeResponse>(
      API_PATHS.admin.reportStatus(reportId),
      { status, expected_status: expectedStatus },
      { csrfToken }
    );
  }
};
