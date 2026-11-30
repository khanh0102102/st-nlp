import { useEffect, useState, type FormEvent } from "react";
import { ApiError, toErrorMessage } from "../../../shared/api/apiError";
import { DataTable, type DataTableColumn } from "../../../shared/components/DataTable";
import { ErrorState } from "../../../shared/components/ErrorState";
import { LoadingState } from "../../../shared/components/LoadingState";
import { DashboardBarChart } from "../components/AdminDashboardCharts";
import { adminApi } from "../adminApi";
import type {
  AdminCategoryMetric,
  AdminDashboardFilters,
  AdminDashboardSummary
} from "../adminTypes";

type DashboardState =
  | { status: "loading" }
  | {
      status: "ready";
      filterKey: string;
      summary: AdminDashboardSummary;
      categories: AdminCategoryMetric[];
    }
  | { status: "error"; filterKey: string; error: unknown };

const EMPTY_FILTERS: AdminDashboardFilters = {
  status: "",
  category_code: "",
  created_from: "",
  created_to: ""
};

const STATUS_LABELS: Record<string, string> = {
  SUBMITTED: "Đã gửi",
  UNDER_REVIEW: "Đang xem xét",
  IN_PROGRESS: "Đang xử lý",
  RESOLVED: "Đã giải quyết",
  REJECTED: "Đã từ chối",
  CLOSED: "Đã đóng"
};

const CATEGORY_COLUMNS: readonly DataTableColumn<AdminCategoryMetric>[] = [
  {
    key: "category",
    header: "Danh mục",
    render: (row) => (
      <span className="admin-category-cell">
        <strong>{row.category_name}</strong>
        <small>{row.category_code}</small>
      </span>
    )
  },
  {
    key: "reports",
    header: "Số phản ánh đã phân loại",
    align: "end",
    render: (row) => row.report_count.toLocaleString("vi-VN")
  }
];

function SummaryCard({
  label,
  value,
  supporting
}: {
  label: string;
  value: number;
  supporting: string;
}) {
  return (
    <article className="admin-summary-card">
      <span>{label}</span>
      <strong>{value.toLocaleString("vi-VN")}</strong>
      <small>{supporting}</small>
    </article>
  );
}

export function AdminDashboardPage() {
  const [reloadKey, setReloadKey] = useState(0);
  const [filters, setFilters] = useState<AdminDashboardFilters>(EMPTY_FILTERS);
  const [draftFilters, setDraftFilters] = useState<AdminDashboardFilters>(EMPTY_FILTERS);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [state, setState] = useState<DashboardState>({ status: "loading" });
  const [filterOptions, setFilterOptions] = useState<{
    statuses: string[];
    categories: AdminCategoryMetric[];
  }>({ statuses: [], categories: [] });

  const filterKey = JSON.stringify(filters);
  const refresh = () => setReloadKey((current) => current + 1);

  useEffect(() => {
    const controller = new AbortController();
    const requestKey = filterKey;
    setState({ status: "loading" });

    void Promise.all([
      adminApi.getDashboardSummary(filters, controller.signal),
      adminApi.getDashboardCategories(filters, controller.signal)
    ])
      .then(([summaryResponse, categoryResponse]) => {
        if (!controller.signal.aborted) {
          setFilterOptions({
            statuses: Object.keys(summaryResponse.data.status_counts),
            categories: categoryResponse.data
          });
          setState({
            status: "ready",
            filterKey: requestKey,
            summary: summaryResponse.data,
            categories: categoryResponse.data
          });
        }
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted) {
          setState({ status: "error", filterKey: requestKey, error });
        }
      });

    return () => controller.abort();
  }, [filters, filterKey, reloadKey]);

  const applyFilters = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (
      draftFilters.created_from &&
      draftFilters.created_to &&
      draftFilters.created_from > draftFilters.created_to
    ) {
      setValidationError("Ngày bắt đầu phải nhỏ hơn hoặc bằng ngày kết thúc.");
      return;
    }

    setValidationError(null);
    const nextFilters = { ...draftFilters };
    if (JSON.stringify(nextFilters) === filterKey) {
      refresh();
    } else {
      setFilters(nextFilters);
    }
  };

  const resetFilters = () => {
    setValidationError(null);
    setDraftFilters(EMPTY_FILTERS);
    if (filterKey === JSON.stringify(EMPTY_FILTERS)) {
      refresh();
    } else {
      setFilters(EMPTY_FILTERS);
    }
  };

  const isStale = state.status !== "loading" && state.filterKey !== filterKey;
  const isLoading = state.status === "loading" || isStale;
  const ready = !isLoading && state.status === "ready" ? state : null;
  const hasError = !isLoading && state.status === "error";

  const activeFilterLabels: string[] = [];
  if (filters.created_from) activeFilterLabels.push(`Từ ngày ${filters.created_from}`);
  if (filters.created_to) activeFilterLabels.push(`Đến ngày ${filters.created_to}`);
  if (filters.status) activeFilterLabels.push(STATUS_LABELS[filters.status] ?? filters.status);
  if (filters.category_code) {
    const selectedCategory = filterOptions.categories.find(
      (category) => category.category_code === filters.category_code
    );
    activeFilterLabels.push(selectedCategory?.category_name ?? filters.category_code);
  }

  return (
    <section className="admin-page">
      <PageHeading onRefresh={refresh} />

      <form className="admin-panel admin-dashboard-filters" onSubmit={applyFilters}>
        <div className="admin-panel-heading">
          <div>
            <p className="eyebrow">REPORT FILTERS</p>
            <h2>Lọc số liệu tổng hợp</h2>
          </div>
        </div>
        <div className="admin-dashboard-filter-grid">
          <label className="admin-report-filter-field">
            Ngày bắt đầu (UTC)
            <input
              type="date"
              value={draftFilters.created_from}
              onChange={(event) => setDraftFilters((current) => ({
                ...current,
                created_from: event.target.value
              }))}
            />
          </label>
          <label className="admin-report-filter-field">
            Ngày kết thúc (UTC)
            <input
              type="date"
              value={draftFilters.created_to}
              onChange={(event) => setDraftFilters((current) => ({
                ...current,
                created_to: event.target.value
              }))}
            />
          </label>
          <label className="admin-report-filter-field">
            Trạng thái workflow
            <select
              value={draftFilters.status}
              onChange={(event) => setDraftFilters((current) => ({
                ...current,
                status: event.target.value
              }))}
            >
              <option value="">Tất cả trạng thái</option>
              {filterOptions.statuses.map((status) => (
                <option value={status} key={status}>
                  {STATUS_LABELS[status] ?? status}
                </option>
              ))}
            </select>
          </label>
          <label className="admin-report-filter-field">
            Danh mục cuối cùng
            <select
              value={draftFilters.category_code}
              onChange={(event) => setDraftFilters((current) => ({
                ...current,
                category_code: event.target.value
              }))}
            >
              <option value="">Tất cả danh mục</option>
              {filterOptions.categories.map((category) => (
                <option value={category.category_code} key={category.id}>
                  {category.category_name}
                </option>
              ))}
            </select>
          </label>
        </div>
        {validationError && (
          <p className="admin-dashboard-filter-error" role="alert">{validationError}</p>
        )}
        <div className="admin-report-filter-actions">
          <button className="button button-primary" type="submit">Áp dụng bộ lọc</button>
          <button className="button button-secondary" type="button" onClick={resetFilters}>
            Đặt lại
          </button>
        </div>
        {activeFilterLabels.length > 0 && (
          <div className="admin-dashboard-applied-filters" aria-live="polite">
            <strong>Đang áp dụng:</strong>
            {activeFilterLabels.map((label) => <span key={label}>{label}</span>)}
          </div>
        )}
      </form>

      {isLoading && (
        <LoadingState label="Đang tải số liệu dashboard theo bộ lọc..." />
      )}

      {hasError && state.status === "error" && (
        <ErrorState
          title={
            state.error instanceof ApiError && state.error.status === 403
              ? "Backend từ chối quyền truy cập"
              : state.error instanceof ApiError && state.error.status === 401
                ? "Phiên đăng nhập đã hết hạn"
                : "Không thể tải dashboard"
          }
          message={
            state.error instanceof ApiError && state.error.status === 403
              ? "Tài khoản hiện tại không có quyền xem số liệu quản trị này."
              : state.error instanceof ApiError && state.error.status === 401
                ? "Vui lòng đăng nhập lại để tiếp tục xem số liệu quản trị."
                : toErrorMessage(state.error)
          }
          onRetry={refresh}
        />
      )}

      {ready && (
        <>
          <div className="admin-summary-grid" aria-label="Số liệu tổng quan">
            <SummaryCard
              label="Tổng số phản ánh"
              value={ready.summary.total_reports}
              supporting="Số phản ánh khớp bộ lọc hiện tại"
            />
            <SummaryCard
              label="Chờ kiểm duyệt"
              value={ready.summary.pending_reviews}
              supporting="Prediction mới nhất cần review và chưa có review tương ứng"
            />
            <SummaryCard
              label="Danh mục đang hoạt động"
              value={ready.categories.length}
              supporting="Số danh mục active trong catalog Backend"
            />
          </div>

          <div className="admin-dashboard-chart-grid">
            <DashboardBarChart
              title="Phân bố phản ánh theo danh mục"
              description="Đếm theo nhãn cuối cùng đã được cán bộ xác nhận."
              entries={ready.categories.map((category) => ({
                key: category.id,
                label: category.category_name,
                value: category.report_count
              }))}
              emptyMessage="Backend chưa trả về danh mục nào."
            />
            <DashboardBarChart
              title="Phân bố theo trạng thái workflow"
              description="Trạng thái xử lý của report, không phải trạng thái inference."
              entries={Object.entries(ready.summary.status_counts).map(([status, count]) => ({
                key: status,
                label: STATUS_LABELS[status] ?? status,
                value: count
              }))}
              emptyMessage="Backend chưa trả về trạng thái workflow nào."
            />
          </div>

          <section className="admin-panel" aria-labelledby="admin-status-heading">
            <div className="admin-panel-heading">
              <div>
                <p className="eyebrow">REPORT WORKFLOW</p>
                <h2 id="admin-status-heading">Chi tiết tình trạng phản ánh</h2>
              </div>
              <span className="admin-live-label">Dữ liệu từ Backend</span>
            </div>
            <div className="admin-status-grid">
              {Object.entries(ready.summary.status_counts).map(([status, count]) => (
                <div className="admin-status-item" key={status}>
                  <span>{STATUS_LABELS[status] ?? status}</span>
                  <strong>{count.toLocaleString("vi-VN")}</strong>
                </div>
              ))}
            </div>
          </section>

          <section className="admin-panel" aria-labelledby="admin-category-heading">
            <div className="admin-panel-heading">
              <div>
                <p className="eyebrow">CLASSIFICATION CATALOG</p>
                <h2 id="admin-category-heading">Chi tiết theo danh mục cuối cùng</h2>
              </div>
            </div>
            <p className="admin-dashboard-chart-description">
              Danh mục có count bằng 0 vẫn được giữ trong kết quả. Phản ánh chưa có nhãn cuối cùng
              không được cộng vào bất kỳ category nào.
            </p>
            <DataTable
              caption="Thống kê theo catalog do Backend cung cấp"
              columns={CATEGORY_COLUMNS}
              rows={ready.categories}
              rowKey={(row) => row.id}
              emptyMessage="Backend chưa trả về danh mục nào."
            />
          </section>
        </>
      )}
    </section>
  );
}

function PageHeading({ onRefresh }: { onRefresh: () => void }) {
  return (
    <header className="admin-page-heading">
      <div>
        <p className="eyebrow">ADMIN PORTAL / OVERVIEW</p>
        <h1>Tổng quan hệ thống</h1>
        <p>Thông tin tổng hợp được tải từ các API quản trị có xác thực.</p>
      </div>
      <button className="button button-secondary" type="button" onClick={onRefresh}>
        Làm mới
      </button>
    </header>
  );
}
