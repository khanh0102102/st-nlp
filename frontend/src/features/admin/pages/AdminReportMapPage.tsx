import { useEffect, useState, type FormEvent } from "react";
import { Link } from "react-router";
import { ROUTE_PATHS } from "../../../app/routePaths";
import { ApiError, toErrorMessage } from "../../../shared/api/apiError";
import { EmptyState } from "../../../shared/components/EmptyState";
import { ErrorState } from "../../../shared/components/ErrorState";
import { LoadingState } from "../../../shared/components/LoadingState";
import { Pagination } from "../../../shared/components/Pagination";
import { adminApi } from "../adminApi";
import type {
  AdminMapReportFilters,
  AdminMapReportItem,
  AdminMapReportResponse,
  AdminReportCategory
} from "../adminTypes";
import { AdminReportMap } from "../components/AdminReportMap";

const MAP_PAGE_SIZE = 50;
const EMPTY_FILTERS: AdminMapReportFilters = {
  status: "",
  category_code: "",
  created_from: "",
  created_to: ""
};

const STATUS_OPTIONS = [
  ["SUBMITTED", "Đã tiếp nhận"],
  ["UNDER_REVIEW", "Đang xem xét"],
  ["IN_PROGRESS", "Đang xử lý"],
  ["RESOLVED", "Đã giải quyết"],
  ["REJECTED", "Đã từ chối"],
  ["CLOSED", "Đã đóng"]
] as const;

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

export function AdminReportMapPage() {
  const [draftFilters, setDraftFilters] = useState<AdminMapReportFilters>(EMPTY_FILTERS);
  const [filters, setFilters] = useState<AdminMapReportFilters>(EMPTY_FILTERS);
  const [categories, setCategories] = useState<AdminReportCategory[]>([]);
  const [categoryError, setCategoryError] = useState<string | null>(null);
  const [response, setResponse] = useState<AdminMapReportResponse | null>(null);
  const [selectedReport, setSelectedReport] = useState<AdminMapReportItem | null>(null);
  const [page, setPage] = useState(1);
  const [reloadKey, setReloadKey] = useState(0);
  const [categoryReloadKey, setCategoryReloadKey] = useState(0);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    setCategoryError(null);
    void adminApi.getCategories(controller.signal).then((result) => {
      if (!controller.signal.aborted) setCategories(result.data);
    }).catch((error: unknown) => {
      if (!controller.signal.aborted) setCategoryError(toErrorMessage(error));
    });
    return () => controller.abort();
  }, [categoryReloadKey]);

  useEffect(() => {
    const controller = new AbortController();
    setIsLoading(true);
    setLoadError(null);
    void adminApi.listMapReports(filters, page, MAP_PAGE_SIZE, controller.signal)
      .then((result) => {
        if (controller.signal.aborted) return;
        setResponse(result);
        setSelectedReport(null);
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted) {
          setLoadError(error instanceof ApiError && error.status === 403
            ? "Tài khoản hiện tại không được phép xem bản đồ phản ánh."
            : toErrorMessage(error));
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setIsLoading(false);
      });

    return () => controller.abort();
  }, [filters, page, reloadKey]);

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

  function updateDraft<K extends keyof AdminMapReportFilters>(
    key: K,
    value: AdminMapReportFilters[K]
  ): void {
    setDraftFilters((current) => ({ ...current, [key]: value }));
  }

  const rows = response?.data ?? [];
  const total = response?.meta.total ?? 0;

  return (
    <section className="admin-page" aria-labelledby="admin-report-map-title">
      <header className="admin-page-heading">
        <div>
          <p className="eyebrow">ADMIN PORTAL / INCIDENT LOCATION</p>
          <h1 id="admin-report-map-title">Bản đồ phản ánh</h1>
          <p>Tra cứu vị trí phản ánh đã được người dân cung cấp. Bản đồ chỉ hiển thị tọa độ WGS84 hợp lệ từ dữ liệu Backend.</p>
        </div>
        <button
          className="button button-secondary"
          type="button"
          onClick={() => setReloadKey((current) => current + 1)}
          disabled={isLoading}
        >
          Làm mới
        </button>
      </header>

      <form className="admin-panel admin-report-map-filters" onSubmit={applyFilters}>
        <div className="admin-panel-heading">
          <div>
            <p className="eyebrow">SERVER-SIDE FILTERS</p>
            <h2>Tìm kiếm vị trí phản ánh</h2>
          </div>
        </div>
        <div className="admin-filter-controls" role="group" aria-label="Bộ lọc bản đồ phản ánh">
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
            <span>Tạo từ ngày</span>
            <input
              aria-label="Tạo từ ngày"
              type="date"
              value={draftFilters.created_from}
              onChange={(event) => updateDraft("created_from", event.currentTarget.value)}
            />
          </label>
          <label className="admin-report-filter-field">
            <span>Đến ngày</span>
            <input
              aria-label="Đến ngày"
              type="date"
              value={draftFilters.created_to}
              onChange={(event) => updateDraft("created_to", event.currentTarget.value)}
            />
          </label>
        </div>
        {categoryError ? (
          <p className="admin-report-map-filter-error" role="alert">
            Không thể tải danh mục lọc. <button type="button" onClick={() => setCategoryReloadKey((current) => current + 1)}>Thử tải lại</button>
            <span>{categoryError}</span>
          </p>
        ) : null}
        <div className="admin-report-map-filter-actions">
          <button className="button button-primary" type="submit">Áp dụng bộ lọc</button>
          <button className="button button-secondary" type="button" onClick={resetFilters}>Xóa bộ lọc</button>
        </div>
      </form>

      {loadError ? (
        <ErrorState
          title="Không thể tải dữ liệu bản đồ"
          message={loadError}
          onRetry={() => setReloadKey((current) => current + 1)}
        />
      ) : null}

      {isLoading ? <LoadingState label="Đang tải vị trí phản ánh từ Backend..." /> : null}

      {!isLoading && !loadError && response && total === 0 ? (
        <EmptyState
          title="Không có phản ánh có vị trí phù hợp"
          message="Không tìm thấy phản ánh có tọa độ WGS84 hợp lệ với bộ lọc hiện tại. Hệ thống không tự tạo hoặc gán vị trí cho phản ánh thiếu tọa độ."
        />
      ) : null}

      {!isLoading && !loadError && response && total > 0 ? (
        <section className="admin-panel" aria-labelledby="admin-report-map-results-title">
          <div className="admin-panel-heading">
            <div>
              <p className="eyebrow">GEOLOCATED REPORTS</p>
              <h2 id="admin-report-map-results-title">Vị trí trên bản đồ</h2>
            </div>
            <span className="admin-live-label">{total.toLocaleString("vi-VN")} vị trí</span>
          </div>
          <div className="admin-report-map-legend" aria-label="Chú giải trạng thái">
            {STATUS_OPTIONS.map(([value, label]) => (
              <span key={value}>
                <i className={"admin-map-legend-dot admin-map-marker-pin--" + value.toLowerCase()} aria-hidden="true" />
                {label}
              </span>
            ))}
          </div>
          <div className="admin-report-map-layout">
            <div className="admin-report-map-main">
              <AdminReportMap reports={rows} onSelect={setSelectedReport} />
              <p className="admin-report-map-help">
                Đang hiển thị tối đa {MAP_PAGE_SIZE} vị trí trong trang này. Dùng phân trang để xem thêm; thao tác kéo hoặc phóng to bản đồ không tạo request mới.
              </p>
            </div>
            <aside className="admin-report-map-selection" aria-live="polite">
              {selectedReport ? (
                <>
                  <p className="eyebrow">ĐIỂM ĐANG CHỌN</p>
                  <h3>Mã phản ánh</h3>
                  <strong className="admin-report-map-selection-id">{selectedReport.id}</strong>
                  <p>{selectedReport.summary}</p>
                  <dl>
                    <div>
                      <dt>Danh mục</dt>
                      <dd>{selectedReport.category?.category_name ?? "Chưa xác nhận"}</dd>
                    </div>
                    <div>
                      <dt>Thời gian gửi</dt>
                      <dd>{formatDate(selectedReport.submitted_at)}</dd>
                    </div>
                    <div>
                      <dt>Trạng thái xử lý</dt>
                      <dd>{statusLabel(selectedReport.status)}</dd>
                    </div>
                  </dl>
                  <Link
                    className="admin-report-open-link"
                    to={ROUTE_PATHS.adminReportDetail(selectedReport.id)}
                  >
                    Mở chi tiết phản ánh →
                  </Link>
                </>
              ) : (
                <p>Chọn một marker trên bản đồ để xem thông tin tóm tắt và mở hồ sơ phản ánh.</p>
              )}
            </aside>
          </div>
          <Pagination
            currentPage={response.meta.page}
            pageSize={response.meta.page_size}
            total={total}
            onPageChange={setPage}
          />
        </section>
      ) : null}
    </section>
  );
}
