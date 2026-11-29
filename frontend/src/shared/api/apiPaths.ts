export const API_PATHS = {
  healthReady: "/health/ready",
  auth: {
    googleLogin: "/api/v1/auth/google",
    currentUser: "/api/v1/auth/me",
    csrf: "/api/v1/auth/csrf",
    logout: "/api/v1/auth/logout"
  },
  citizen: {
    profile: "/api/v1/citizen/profile",
    reports: "/api/v1/citizen/reports",
    reportDetail: (reportId: string) =>
      `/api/v1/citizen/reports/${encodeURIComponent(reportId)}`,
    reportAttachments: (reportId: string) =>
      `/api/v1/citizen/reports/${encodeURIComponent(reportId)}/attachments`
  }
} as const;
