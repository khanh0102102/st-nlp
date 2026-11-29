import { apiClient } from "../../../shared/api/apiClient";
import { API_PATHS } from "../../../shared/api/apiPaths";
import type {
  CreateCitizenReportRequest,
  CreateCitizenReportResponse,
  CitizenReportDetailResponse,
  UploadReportAttachmentResponse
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
    form.append("file", file, file.name);
    return apiClient.postForm<UploadReportAttachmentResponse>(
      API_PATHS.citizen.reportAttachments(reportId),
      form,
      { csrfToken }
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
  }
};
