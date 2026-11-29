import { apiClient, buildApiUrl } from "../../shared/api/apiClient";
import { API_PATHS } from "../../shared/api/apiPaths";
import type { AuthenticatedUser, CsrfTokenResponse } from "./authTypes";

export const authApi = {
  getCurrentUser(signal?: AbortSignal): Promise<AuthenticatedUser> {
    return apiClient.get<AuthenticatedUser>(API_PATHS.auth.currentUser, { signal });
  },

  getCsrfToken(signal?: AbortSignal): Promise<CsrfTokenResponse> {
    return apiClient.get<CsrfTokenResponse>(API_PATHS.auth.csrf, { signal });
  },

  loginStaff(email: string, password: string): Promise<AuthenticatedUser> {
    return apiClient.post<AuthenticatedUser>(
      API_PATHS.auth.staffLogin,
      { email, password },
      { skipCsrf: true }
    );
  },

  logout(csrfToken: string): Promise<void> {
    return apiClient.request<void>(API_PATHS.auth.logout, {
      method: "POST",
      csrfToken
    });
  },

  beginGoogleLogin(): void {
    window.location.assign(buildApiUrl(API_PATHS.auth.googleLogin));
  }
};
