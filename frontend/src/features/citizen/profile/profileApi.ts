import { apiClient } from "../../../shared/api/apiClient";
import { API_PATHS } from "../../../shared/api/apiPaths";
import type {
  CitizenProfilePatch,
  CitizenProfileResponse
} from "./profileTypes";

export const citizenProfileApi = {
  getProfile(signal?: AbortSignal): Promise<CitizenProfileResponse> {
    return apiClient.get<CitizenProfileResponse>(API_PATHS.citizen.profile, { signal });
  },

  updateProfile(
    payload: CitizenProfilePatch,
    csrfToken: string,
    signal?: AbortSignal
  ): Promise<CitizenProfileResponse> {
    return apiClient.patch<CitizenProfileResponse>(
      API_PATHS.citizen.profile,
      payload,
      { csrfToken, signal }
    );
  }
};
