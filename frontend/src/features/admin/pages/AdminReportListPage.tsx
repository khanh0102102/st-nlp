import { useEffect, useState, type FormEvent } from "react";
import { Link } from "react-router";
import { ROUTE_PATHS } from "../../../app/routePaths";
import { ApiError, toErrorMessage } from "../../../shared/api/apiError";
import { DataTable, type DataTableColumn } from "../../../shared/components/DataTable";
import { EmptyState } from "../../../shared/components/EmptyState";
import { ErrorState } from "../../../shared/components/ErrorState";
import { FilterControls } from "../../../shared/components/FilterControls";
import { LoadingState } from "../../../shared/components/LoadingState";
import { Notification } from "../../../shared/components/Notification";
import { Pagination } from "../../../shared/components/Pagination";
import { SearchInput } from "../../../shared/components/SearchInput";
import { adminApi } from "../adminApi";
import type {
  AdminReportCategory,
  AdminReportFilters,
  AdminReportListItem,
  AdminReportListResponse
} from "../adminTypes";

const PAGE_SIZE_OPTIONS = [10, 20, 50] as const;

const STATUS_OPTIONS = [
  ["SUBMITTED", "Đã tiếp nhận"],
  ["UNDER_REVIEW", "Đang xem xét"],
  ["IN_PROGRESS", "Đang xử lý"],
  ["RESOLVED", "Đã giải quyết"],
  ["REJECTED", "Đã từ chối"],
  ["CLOSED", "Đã đóng"]
] as const;

const PREDICTION_OPTIONS = [
  ["PENDING", "Đang xử lý"],
  ["SUCCEEDED", "Thành công"],
  ["INSUFFICIENT_INFORMATION", "Thiếu thông tin"],
  ["INVALID_INPUT", "Dữ liệu không hợp lệ"],
  ["INFERENCE_FAILED", "Thất bại"]
] as const;

const EMPTY_FILTERS: AdminReportFilters = {
  q: "",
  status: "",
  category_code: "",
  created_from: "",
  created_to: "",
  prediction_status: ""
};

function formatDate(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat("vi-VN", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Asia/Ho_Chi_Minh"
  }).format(date);
}

function statusLabel(status: string): string {
  return STATUS_OPTIONS.find(([value]) => value === status)?.[1] ?? status;
}

function predictionLabel(status: string | null): string {
  if (!status) return "Chưa có bản ghi AI";
  return PREDICTION_OPTIONS.find(([value]) => value === status)?.[1] ?? status;
}

function reviewLabel(status: AdminReportListItem["review_status"]): string {
  return status === "REVIEWED" ? "Đã có kiểm duyệt" : "Chưa kiểm duyệt";
}

function reportSummary(report: AdminReportListItem): string {
  const value = report.raw_content.trim();
  return value.length > 180 ? value.slice(0, 177) + "…" : value;
}

function reportLocation(report: AdminReportListItem): string {
  if (report.address) return report.address;
  if (report.latitude !== null && report.longitude !== null) {
    return `WGS84 ${report.latitude}, ${report.longitude}`;
  }
  return "Chưa có thông tin địa điểm";
}

function reportDetailPath(reportId: string): string {
  return ROUTE_PATHS.adminReports + "/" + encodeURIComponent(reportId);
}

const COLUMNS: readonly DataTableColumn<AdminReportListItem>[] = [
  {
    key: "report",
    header: "Mã phản ánh / nội dung",
    render: (report) => (
      <span className="admin-report-primary-cell">
        <Link to={reportDetailPath(report.id)} className="admin-report-row-link">
          {report.id}
        </Link>
        <span>{reportSummary(report)}</span>
      </span>
    )
  },
  {
    key: "sender",
    header: "Người gửi",
    render: (report) => (
      <span className="admin-report-sender" title={report.user_id}>
        TK · {report.user_id.slice(0, 8)}
      </span>
    )
  },
  {
    key: "category",
    header: "Danh mục",
    render: (report) => report.final_category
      ? (
        <span className="admin-category-cell">
          <strong>{report.final_category.category_name}</strong>
          <small>{report.final_category.category_code}</small>
        </span>
      )
      : "Chưa xác nhận"
  },
  {
    key: "created",
    header: "Thời gian tạo",
    render: (report) => (
      <time dateTime={report.created_at}>{formatDate(report.created_at)}</time>
    )
  },
  {
    key: "location",
    header: "Địa điểm",
    render: (report) => reportLocation(report)
  },
  {
    key: "workflow",
    header: "Xử lý",
    render: (report) => (
      <span className={"admin-report-state admin-report-state-" + report.status.toLowerCase()}>
        {statusLabel(report.status)}
      </span>
    )
  },
  {
    key: "prediction",
    header: "AI prediction",
    render: (report) => (
      <span className="admin-report-muted-state">
        {predictionLabel(report.latest_prediction_status)}
      </span>
    )
  },
  {
    key: "review",
    header: "Human review",
    render: (report) => (
      <span className={report.review_status === "REVIEWED"
        ? "admin-report-review-state is-reviewed"
        : "admin-report-review-state"}>
        {reviewLabel(report.review_status)}
      </span>
    )
  },
  {
    key: "action",
    header: "",
    align: "end",
    render: (report) => (
      <Link className="admin-report-open-link" to={reportDetailPath(report.id)}>
        Chi tiết →
      </Link>
    )
  }
];

export function AdminReportListPage() {
  const [draftFilters, setDraftFilters] = useState<AdminReportFilters>(EMPTY_FILTERS);
  const [filters, setFilters] = useState<AdminReportFilters>(EMPTY_FILTERS);
  const [categories, setCategories] = useState<AdminReportCategory[]>([]);
  const [response, setResponse] = useState<AdminReportListResponse | null>(null);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState<number>(20);
  const [reloadKey, setReloadKey] = useState(0);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    setIsLoading(true);
    setLoadError(null);

    void Promise.all([
      adminApi.listReports(filters, page, pageSize, controller.signal),
      adminApi.getCategories(controller.signal)
    ]).then(([reportsResult, categoriesResult]) => {
      if (controller.signal.aborted) return;
      setResponse(reportsResult);
      setCategories(categoriesResult.data);
    }).catch((error: unknown) => {
      if (!controller.signal.aborted) {
        setLoadError(error instanceof ApiError && error.status === 403
          ? "Tài khoản hiện tại không được phép tra cứu phản ánh."
          : toErrorMessage(error));
      }
    }).finally(() => {
      if (!controller.signal.aborted) setIsLoading(false);
    });

    return () => controller.abort();
  }, [filters, page, pageSize, reloadKey]);

  function applyFilters(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    setPage(1);
    setFilters({ ...draftFilters });
  }

  function resetFilters(): void {
    setDraftFilters(EMPTY_FILTERS);
    setFilters(EMPTY_FILTERS);
    setPage(1);
  }

  function refresh(): void {
    setReloadKey((current) => current + 1);
  }

  function updateDraft<K extends keyof AdminReportFilters>(
    key: K,
    value: AdminReportFilters[K]
  ): void {
    setDraftFilters((current) => ({ ...current, [key]: value }));
  }

  const rows = response?.data ?? [];
  const total = response?.meta.total ?? 0;

  return (
    <section className="admin-page" aria-labelledby="admin-report-list-title">
      <header className="admin-page-heading">
        <div>
          <p className="eyebrow">ADMIN PORTAL / REPORT MANAGEMENT</p>
          <h1 id="admin-report-list-title">Quản lý phản ánh</h1>
          <p>Tra cứu phản ánh từ Backend, lọc dữ liệu trên máy chủ và mở hồ sơ chi tiết để xử lý.</p>
        </div>
        <button className="button button-secondary" type="button" onClick={refresh} disabled={isLoading}>
          Làm mới
        </button>
      </header>

      <form className="admin-panel admin-report-filters" onSubmit={applyFilters}>
        <div className="admin-panel-heading">
          <div>
            <p className="eyebrow">SERVER-SIDE FILTERS</p>
            <h2>Tìm kiếm và lọc</h2>
          </div>
        </div>
        <div className="admin-report-search-row">
          <SearchInput
            label="Mã hoặc nội dung phản ánh"
            value={draftFilters.q}
            placeholder="Nhập mã UUID hoặc từ khóa nội dung"
            onChange={(value) => updateDraft("q", value)}
          />
        </div>
        <FilterControls label="Bộ lọc phản ánh">
          <label className="admin-report-filter-field">
            <span>Trạng thái xử lý</span>
            <select
              aria-label="Trạng thái xử lý"
              value={draftFilters.status}
              onChange={(event) => updateDraft("status", event.currentTarget.value)}
            >
              <option value="">Tất cả trạng thái</option>
              {STATUS_OPTIONS.map(([value, label]) => (
                <option key={value} value={value}>{label}</option>
              ))}
            </select>
          </label>
          <label className="admin-report-filter-field">
            <span>Danh mục cuối cùng</span>
            <select
              aria-label="Danh mục cuối cùng"
              value={draftFilters.category_code}
              onChange={(event) => updateDraft("category_code", event.currentTarget.value)}
            >
              <option value="">Tất cả danh mục</option>
              {categories.map((category) => (
                <option key={category.id} value={category.category_code}>
                  {category.category_name}
                </option>
              ))}
            </select>
          </label>
          <label className="admin-report-filter-field">
            <span>AI prediction</span>
            <select
              aria-label="Trạng thái AI"
              value={draftFilters.prediction_status}
              onChange={(event) => updateDraft("prediction_status", event.currentTarget.value)}
            >
              <option value="">Tất cả trạng thái AI</option>
              {PREDICTION_OPTIONS.map(([value, label]) => (
                <option key={value} value={value}>{label}</option>
              ))}
            </select>
          </label>
          <label className="admin-report-filter-field">
            <span>Tạo từ ngày (UTC)</span>
            <input
              aria-label="Tạo từ ngày"
              type="date"
              value={draftFilters.created_from}
              onChange={(event) => updateDraft("created_from", event.currentTarget.value)}
            />
          </label>
          <label className="admin-report-filter-field">
            <span>Đến ngày (UTC)</span>
            <input
              aria-label="Đến ngày"
              type="date"
              value={draftFilters.created_to}
              onChange={(event) => updateDraft("created_to", event.currentTarget.value)}
            />
          </label>
        </FilterControls>
        <div className="admin-report-filter-actions">
          <button className="button button-primary" type="submit">
            Áp dụng bộ lọc
          </button>
          <button className="button button-secondary" type="button" onClick={resetFilters}>
            Xóa bộ lọc
          </button>
        </div>
      </form>

      {loadError ? (
        <ErrorState
          title="Không thể tải danh sách phản ánh"
          message={loadError}
          onRetry={refresh}
        />
      ) : null}

      {isLoading ? <LoadingState label="Đang tải phản ánh từ Backend..." /> : null}

      {!isLoading && !loadError && response && total === 0 ? (
        <EmptyState
          title="Không tìm thấy phản ánh"
          message="Không có phản ánh phù hợp với điều kiện tìm kiếm hiện tại. Hãy thử xóa bớt bộ lọc."
        />
      ) : null}

      {!isLoading && !loadError && response && total > 0 ? (
        <section className="admin-panel" aria-labelledby="admin-report-results-title">
          <div className="admin-panel-heading">
            <div>
              <p className="eyebrow">REPORT REGISTER</p>
              <h2 id="admin-report-results-title">Danh sách phản ánh</h2>
            </div>
            <span className="admin-live-label">{total.toLocaleString("vi-VN")} bản ghi</span>
          </div>
          {rows.length > 0 ? (
            <DataTable
              caption="Danh sách phản ánh từ Backend"
              columns={COLUMNS}
              rows={rows}
              rowKey={(row) => row.id}
              emptyMessage="Trang hiện tại không có dữ liệu."
            />
          ) : (
            <EmptyState title="Trang hiện tại không có dữ liệu" message="Hãy quay lại trang trước." />
          )}
          <Pagination
            currentPage={response.meta.page}
            pageSize={pageSize}
            total={total}
            pageSizeOptions={PAGE_SIZE_OPTIONS}
            onPageChange={setPage}
            onPageSizeChange={(nextSize) => {
              setPage(1);
              setPageSize(nextSize);
            }}
          />
        </section>
      ) : null}
    </section>
  );
}
