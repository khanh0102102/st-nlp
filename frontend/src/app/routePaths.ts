export const ROUTE_PATHS = {
  home: "/",
  login: "/login",
  forbidden: "/forbidden",
  notFound: "/not-found",
  citizen: "/citizen",
  citizenProfile: "/citizen/profile",
  citizenReports: "/citizen/reports",
  citizenReportNew: "/citizen/reports/new",
  citizenReportDetail: (reportId: string) => `/citizen/reports/${encodeURIComponent(reportId)}`,
  admin: "/admin",
  adminDashboard: "/admin/dashboard",
  adminReports: "/admin/reports",
  adminMap: "/admin/map",
  adminReportDetail: (reportId: string) => `/admin/reports/${encodeURIComponent(reportId)}`,
  adminDatasets: "/admin/datasets",
  adminTraining: "/admin/training",
  adminModels: "/admin/models"
} as const;
