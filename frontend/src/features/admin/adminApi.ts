import { apiClient } from "../../shared/api/apiClient";
import { API_PATHS } from "../../shared/api/apiPaths";
import type {
  AdminCategoryMetric,
  AdminDashboardSummary,
  AdminDataResponse
} from "./adminTypes";

export const adminApi = {
  getDashboardSummary(signal?: AbortSignal): Promise<AdminDataResponse<AdminDashboardSummary>> {
    return apiClient.get<AdminDataResponse<AdminDashboardSummary>>(
      API_PATHS.admin.dashboardSummary,
      { signal }
    );
  },

  getDashboardCategories(signal?: AbortSignal): Promise<AdminDataResponse<AdminCategoryMetric[]>> {
    return apiClient.get<AdminDataResponse<AdminCategoryMetric[]>>(
      API_PATHS.admin.dashboardCategories,
      { signal }
    );
  }
};
