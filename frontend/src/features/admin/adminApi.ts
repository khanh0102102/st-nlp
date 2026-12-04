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
  AdminDatasetCsvImportResponse,
  AdminDatasetDetailResponse,
  AdminDatasetCreateRequest,
  AdminDatasetPatchRequest,
  AdminDatasetSampleCreateRequest,
  AdminDatasetSampleFilters,
  AdminDatasetSampleListResponse,
  AdminDatasetSamplePatchRequest,
  AdminDatasetValidationResponse,
  AdminDatasetVersionResponse,
  TrainingRunListResponse,
  TrainingRunDetailResponse,
  TrainingRunCreateResponse,
  TrainingRunCreateRequest
  ,ModelDetailResponse, ModelHistoryResponse, ModelLifecycleResponse, ModelListResponse, ModelRegisterRequest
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
  listModels(page: number, pageSize: number, filters: { status?: string; modelFamily?: string }, signal?: AbortSignal): Promise<ModelListResponse> {
    const query = new URLSearchParams({ page: String(page), page_size: String(pageSize) });
    if (filters.status) query.set("status", filters.status);
    if (filters.modelFamily) query.set("model_family", filters.modelFamily);
    return apiClient.get<ModelListResponse>(`${API_PATHS.admin.models}?${query}`, { signal });
  },
  getModel(modelId: string, signal?: AbortSignal): Promise<ModelDetailResponse> {
    return apiClient.get<ModelDetailResponse>(API_PATHS.admin.modelDetail(modelId), { signal });
  },
  getModelHistory(modelId: string, signal?: AbortSignal): Promise<ModelHistoryResponse> {
    return apiClient.get<ModelHistoryResponse>(API_PATHS.admin.modelHistory(modelId), { signal });
  },
  registerModel(payload: ModelRegisterRequest, csrfToken: string): Promise<ModelLifecycleResponse> {
    return apiClient.post<ModelLifecycleResponse>(API_PATHS.admin.models, payload, { csrfToken });
  },
  approveModel(modelId: string, csrfToken: string): Promise<ModelLifecycleResponse> {
    return apiClient.post<ModelLifecycleResponse>(API_PATHS.admin.modelApprove(modelId), {}, { csrfToken });
  },
  activateModel(modelId: string, expectedActiveModelId: string | null, csrfToken: string): Promise<ModelLifecycleResponse> {
    return apiClient.post<ModelLifecycleResponse>(API_PATHS.admin.modelActivate(modelId), { expected_active_model_id: expectedActiveModelId }, { csrfToken });
  },
  rollbackModel(modelId: string, expectedActiveModelId: string | null, csrfToken: string): Promise<ModelLifecycleResponse> {
    return apiClient.post<ModelLifecycleResponse>(API_PATHS.admin.modelRollback(modelId), { expected_active_model_id: expectedActiveModelId }, { csrfToken });
  },
  listTrainingRuns(
    page: number,
    pageSize: number,
    filters: { status?: string; datasetId?: string },
    signal?: AbortSignal
  ): Promise<TrainingRunListResponse> {
    const query = new URLSearchParams({ page: String(page), page_size: String(pageSize) });
    if (filters.status) query.set("status", filters.status);
    if (filters.datasetId) query.set("dataset_id", filters.datasetId);
    return apiClient.get<TrainingRunListResponse>(
      API_PATHS.admin.trainingRuns + "?" + query.toString(), { signal }
    );
  },

  getTrainingRun(runId: string, signal?: AbortSignal): Promise<TrainingRunDetailResponse> {
    return apiClient.get<TrainingRunDetailResponse>(API_PATHS.admin.trainingRunDetail(runId), { signal });
  },

  createTrainingRun(payload: TrainingRunCreateRequest, idempotencyKey: string, csrfToken: string): Promise<TrainingRunCreateResponse> {
    return apiClient.post<TrainingRunCreateResponse>(API_PATHS.admin.trainingRuns, payload, {
      csrfToken,
      headers: { "Idempotency-Key": idempotencyKey }
    });
  },

  cancelTrainingRun(runId: string, csrfToken: string) {
    return apiClient.post<{ data: import("./adminTypes").TrainingRun }>(
      API_PATHS.admin.trainingRunCancel(runId), {}, { csrfToken }
    );
  },

  listDatasets(
    page = 1,
    pageSize = 20,
    signal?: AbortSignal,
    datasetStatus?: string
  ): Promise<AdminDatasetListResponse> {
    const query = new URLSearchParams({
      page: String(page),
      page_size: String(pageSize)
    });
    if (datasetStatus) query.set("status", datasetStatus);
    return apiClient.get<AdminDatasetListResponse>(
      API_PATHS.admin.datasets + "?" + query.toString(),
      { signal }
    );
  },

  getDataset(datasetId: string, signal?: AbortSignal): Promise<AdminDatasetDetailResponse> {
    return apiClient.get<AdminDatasetDetailResponse>(API_PATHS.admin.datasetDetail(datasetId), { signal });
  },

  createDataset(payload: AdminDatasetCreateRequest, csrfToken: string): Promise<AdminDatasetDetailResponse> {
    return apiClient.post<AdminDatasetDetailResponse>(API_PATHS.admin.datasets, payload, { csrfToken });
  },

  updateDataset(datasetId: string, payload: AdminDatasetPatchRequest, csrfToken: string): Promise<AdminDatasetDetailResponse> {
    return apiClient.patch<AdminDatasetDetailResponse>(API_PATHS.admin.datasetDetail(datasetId), payload, { csrfToken });
  },

  listDatasetSamples(
    datasetId: string,
    filters: AdminDatasetSampleFilters,
    page: number,
    pageSize: number,
    signal?: AbortSignal
  ): Promise<AdminDatasetSampleListResponse> {
    const query = new URLSearchParams({ page: String(page), page_size: String(pageSize) });
    if (filters.q.trim()) query.set("q", filters.q.trim());
    if (filters.category_code) query.set("category_code", filters.category_code);
    if (filters.split) query.set("split", filters.split);
    if (filters.labeling_status) query.set("labeling_status", filters.labeling_status);
    return apiClient.get<AdminDatasetSampleListResponse>(
      API_PATHS.admin.datasetSamples(datasetId) + "?" + query.toString(),
      { signal }
    );
  },

  createDatasetSample(datasetId: string, payload: AdminDatasetSampleCreateRequest, csrfToken: string) {
    return apiClient.post<{ data: import("./adminTypes").AdminDatasetSample }>(
      API_PATHS.admin.datasetSamples(datasetId), payload, { csrfToken }
    );
  },

  updateDatasetSample(sampleId: string, payload: AdminDatasetSamplePatchRequest, csrfToken: string) {
    return apiClient.patch<{ data: import("./adminTypes").AdminDatasetSample }>(
      API_PATHS.admin.datasetSample(sampleId), payload, { csrfToken }
    );
  },

  deleteDatasetSample(sampleId: string, csrfToken: string) {
    return apiClient.delete<{ data: { deleted_sample_id: string } }>(
      API_PATHS.admin.datasetSample(sampleId), { csrfToken }
    );
  },

  validateDataset(datasetId: string, csrfToken: string): Promise<AdminDatasetValidationResponse> {
    return apiClient.post<AdminDatasetValidationResponse>(
      API_PATHS.admin.datasetValidate(datasetId), {}, { csrfToken }
    );
  },

  createDatasetVersion(datasetId: string, versionLabel: string, csrfToken: string): Promise<AdminDatasetVersionResponse> {
    return apiClient.post<AdminDatasetVersionResponse>(
      API_PATHS.admin.datasetVersions(datasetId), { version_label: versionLabel }, { csrfToken }
    );
  },

  previewDatasetCsvImport(
    datasetId: string,
    file: File,
    csrfToken: string,
    signal?: AbortSignal
  ): Promise<AdminDatasetCsvPreviewResponse> {
    const body = new FormData();
    body.append("file", file, file.name);
    return apiClient.postForm<AdminDatasetCsvPreviewResponse>(
      API_PATHS.admin.datasetCsvPreview(datasetId),
      body,
      { csrfToken, signal }
    );
  },

  importDatasetCsv(
    datasetId: string,
    file: File,
    previewToken: string,
    csrfToken: string,
    signal?: AbortSignal
  ): Promise<AdminDatasetCsvImportResponse> {
    const body = new FormData();
    body.append("file", file, file.name);
    body.append("preview_token", previewToken);
    return apiClient.postForm<AdminDatasetCsvImportResponse>(
      API_PATHS.admin.datasetCsvImport(datasetId),
      body,
      { csrfToken, signal }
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
