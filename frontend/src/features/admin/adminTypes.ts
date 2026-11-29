export interface AdminDashboardSummary {
  total_reports: number;
  pending_reviews: number;
  status_counts: Record<string, number>;
}

export interface AdminCategoryMetric {
  id: string;
  category_code: string;
  category_name: string;
  sort_order: number;
  report_count: number;
}

export interface AdminDataResponse<T> {
  data: T;
}
