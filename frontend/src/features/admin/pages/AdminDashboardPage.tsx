import { useEffect, useState } from "react";
import { ApiError, toErrorMessage } from "../../../shared/api/apiError";
import { DataTable, type DataTableColumn } from "../../../shared/components/DataTable";
import { ErrorState } from "../../../shared/components/ErrorState";
import { LoadingState } from "../../../shared/components/LoadingState";
import { adminApi } from "../adminApi";
import type { AdminCategoryMetric, AdminDashboardSummary } from "../adminTypes";

type DashboardState =
  | { status: "loading" }
  | { status: "ready"; summary: AdminDashboardSummary; categories: AdminCategoryMetric[] }
  | { status: "error"; error: unknown };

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
  const [state, setState] = useState<DashboardState>({ status: "loading" });
  const refresh = () => setReloadKey((current) => current + 1);

  useEffect(() => {
    const controller = new AbortController();
    setState({ status: "loading" });

    void Promise.all([
      adminApi.getDashboardSummary(controller.signal),
      adminApi.getDashboardCategories(controller.signal)
    ])
      .then(([summaryResponse, categoryResponse]) => {
        if (!controller.signal.aborted) {
          setState({
            status: "ready",
            summary: summaryResponse.data,
            categories: categoryResponse.data
          });
        }
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted) {
          setState({ status: "error", error });
        }
      });

    return () => controller.abort();
  }, [reloadKey]);

  if (state.status === "loading") {
    return (
      <section className="admin-page">
        <PageHeading onRefresh={refresh} />
        <LoadingState label="Đang tải số liệu quản trị từ Backend..." />
      </section>
    );
  }

  if (state.status === "error") {
    const forbidden = state.error instanceof ApiError && state.error.status === 403;
    return (
      <section className="admin-page">
        <PageHeading onRefresh={refresh} />
        <ErrorState
          title={forbidden ? "Backend từ chối quyền truy cập" : "Không thể tải dashboard"}
          message={forbidden
            ? "Tài khoản hiện tại không có quyền xem số liệu quản trị này."
            : toErrorMessage(state.error)}
          onRetry={refresh}
        />
      </section>
    );
  }

  return (
    <section className="admin-page">
      <PageHeading onRefresh={refresh} />
      <div className="admin-summary-grid" aria-label="Số liệu tổng quan">
        <SummaryCard
          label="Tổng số phản ánh"
          value={state.summary.total_reports}
          supporting="Tổng số bản ghi hiện có"
        />
        <SummaryCard
          label="Chờ kiểm duyệt"
          value={state.summary.pending_reviews}
          supporting="Theo trạng thái review từ Backend"
        />
        <SummaryCard
          label="Danh mục đang hoạt động"
          value={state.categories.length}
          supporting="Danh mục do Backend cung cấp"
        />
      </div>

      <section className="admin-panel" aria-labelledby="admin-status-heading">
        <div className="admin-panel-heading">
          <div>
            <p className="eyebrow">REPORT WORKFLOW</p>
            <h2 id="admin-status-heading">Tình trạng phản ánh</h2>
          </div>
          <span className="admin-live-label">Dữ liệu trực tiếp</span>
        </div>
        <div className="admin-status-grid">
          {Object.entries(state.summary.status_counts).map(([status, count]) => (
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
            <h2 id="admin-category-heading">Phản ánh theo danh mục cuối cùng</h2>
          </div>
        </div>
        <DataTable
          caption="Thống kê theo danh mục do Backend trả về"
          columns={CATEGORY_COLUMNS}
          rows={state.categories}
          rowKey={(row) => row.id}
          emptyMessage="Backend chưa trả về danh mục nào."
        />
      </section>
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
