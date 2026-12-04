export const API_PATHS = {
  healthReady: "/health/ready",
  auth: {
    googleLogin: "/api/v1/auth/google",
    staffLogin: "/api/v1/auth/staff/login",
    currentUser: "/api/v1/auth/me",
    csrf: "/api/v1/auth/csrf",
    logout: "/api/v1/auth/logout"
  },
  citizen: {
    profile: "/api/v1/citizen/profile",
    reports: "/api/v1/citizen/reports",
    reportDetail: (reportId: string) =>
      `/api/v1/citizen/reports/${encodeURIComponent(reportId)}`,
    reportPrediction: (reportId: string) =>
      `/api/v1/citizen/reports/${encodeURIComponent(reportId)}/prediction`,
    reportHistory: (reportId: string) =>
      `/api/v1/citizen/reports/${encodeURIComponent(reportId)}/history`,
    reportAttachment: (reportId: string, attachmentId: string) =>
      `/api/v1/citizen/reports/${encodeURIComponent(reportId)}/attachments/${encodeURIComponent(attachmentId)}`,
    reportAttachments: (reportId: string) =>
      `/api/v1/citizen/reports/${encodeURIComponent(reportId)}/attachments`
  },
  admin: {
    datasets: "/api/v1/admin/datasets",
    models: "/api/v1/admin/models",
    modelDetail: (modelId: string) => `/api/v1/admin/models/${encodeURIComponent(modelId)}`,
    modelHistory: (modelId: string) => `/api/v1/admin/models/${encodeURIComponent(modelId)}/history`,
    modelApprove: (modelId: string) => `/api/v1/admin/models/${encodeURIComponent(modelId)}/approve`,
    modelActivate: (modelId: string) => `/api/v1/admin/models/${encodeURIComponent(modelId)}/activate`,
    modelRollback: (modelId: string) => `/api/v1/admin/models/${encodeURIComponent(modelId)}/rollback`,
    trainingRuns: "/api/v1/admin/training-runs",
    trainingRunDetail: (runId: string) =>
      `/api/v1/admin/training-runs/${encodeURIComponent(runId)}`,
    trainingRunCancel: (runId: string) =>
      `/api/v1/admin/training-runs/${encodeURIComponent(runId)}/cancel`,
    datasetCsvPreview: (datasetId: string) =>
      `/api/v1/admin/datasets/${encodeURIComponent(datasetId)}/imports/csv/preview`,
    datasetCsvImport: (datasetId: string) =>
      `/api/v1/admin/datasets/${encodeURIComponent(datasetId)}/imports/csv`,
    datasetDetail: (datasetId: string) =>
      `/api/v1/admin/datasets/${encodeURIComponent(datasetId)}`,
    datasetSamples: (datasetId: string) =>
      `/api/v1/admin/datasets/${encodeURIComponent(datasetId)}/samples`,
    datasetSample: (sampleId: string) =>
      `/api/v1/admin/datasets/samples/${encodeURIComponent(sampleId)}`,
    datasetValidate: (datasetId: string) =>
      `/api/v1/admin/datasets/${encodeURIComponent(datasetId)}/validate`,
    datasetVersions: (datasetId: string) =>
      `/api/v1/admin/datasets/${encodeURIComponent(datasetId)}/versions`,
    dashboardSummary: "/api/v1/admin/dashboard/summary",
    dashboardCategories: "/api/v1/admin/dashboard/categories",
    categories: "/api/v1/admin/categories",
    mapReports: "/api/v1/admin/map/reports",
    reports: "/api/v1/admin/reports",
    reportDetail: (reportId: string) =>
      `/api/v1/admin/reports/${encodeURIComponent(reportId)}`,
    reportPredictions: (reportId: string) =>
      `/api/v1/admin/reports/${encodeURIComponent(reportId)}/predictions`,
    reportReviews: (reportId: string) =>
      `/api/v1/admin/reports/${encodeURIComponent(reportId)}/reviews`,
    reportHistory: (reportId: string) =>
      `/api/v1/admin/reports/${encodeURIComponent(reportId)}/history`,
    reportStatus: (reportId: string) =>
      `/api/v1/admin/reports/${encodeURIComponent(reportId)}/status`,
    reportAttachment: (reportId: string, attachmentId: string) =>
      `/api/v1/admin/reports/${encodeURIComponent(reportId)}/attachments/${encodeURIComponent(attachmentId)}`
  }
} as const;
