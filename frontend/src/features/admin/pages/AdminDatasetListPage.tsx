import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router";
import { ROUTE_PATHS } from "../../../app/routePaths";
import { useAuth } from "../../auth/AuthContext";
import { ApiError, toErrorMessage } from "../../../shared/api/apiError";
import { DataTable, type DataTableColumn } from "../../../shared/components/DataTable";
import { EmptyState } from "../../../shared/components/EmptyState";
import { ErrorState } from "../../../shared/components/ErrorState";
import { FilterControls } from "../../../shared/components/FilterControls";
import { LoadingState } from "../../../shared/components/LoadingState";
import { Notification } from "../../../shared/components/Notification";
import { Pagination } from "../../../shared/components/Pagination";
import { adminApi } from "../adminApi";
import type { AdminDataset } from "../adminTypes";
import "./AdminDatasetListPage.css";

const PAGE_SIZE_OPTIONS = [10, 20, 50] as const;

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
  const labels: Record<string, string> = {
    DRAFT: "Bản nháp",
    VALIDATING: "Đang kiểm định",
    READY: "Đã kiểm định",
    FROZEN: "Đã đóng băng",
    ARCHIVED: "Đã lưu trữ"
  };
  return labels[status] ?? status;
}

function errorMessage(error: unknown): string {
  if (error instanceof ApiError && error.status === 403) {
    return "Backend từ chối quyền dataset.manage cho tài khoản hiện tại. Hãy liên hệ người quản trị để được cấp quyền.";
  }
  if (error instanceof ApiError && error.status === 401) {
    return "Phiên đăng nhập đã hết hạn hoặc bị thu hồi. Vui lòng đăng nhập lại.";
  }
  return toErrorMessage(error);
}

export function AdminDatasetListPage() {
  const navigate = useNavigate();
  const { csrfToken } = useAuth();
  const [datasets, setDatasets] = useState<AdminDataset[]>([]);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState<number>(20);
  const [status, setStatus] = useState("");
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [hasDatasetAccess, setHasDatasetAccess] = useState(false);
  const [accessDenied, setAccessDenied] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [datasetName, setDatasetName] = useState("");
  const [versionLabel, setVersionLabel] = useState("v1");
  const [saving, setSaving] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  const loadDatasets = useCallback(async (signal?: AbortSignal): Promise<void> => {
    setLoading(true);
    setLoadError(null);
    try {
      const response = await adminApi.listDatasets(page, pageSize, signal, status || undefined);
      if (signal?.aborted) return;
      setDatasets(response.data);
      setTotal(response.meta.total);
      setHasDatasetAccess(true);
      setAccessDenied(false);
    } catch (error) {
      if (!signal?.aborted) {
        setLoadError(errorMessage(error));
        if (error instanceof ApiError && error.status === 403) {
          setHasDatasetAccess(false);
          setAccessDenied(true);
          setDatasets([]);
          setTotal(0);
          setCreateOpen(false);
        }
      }
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }, [page, pageSize, status]);

  useEffect(() => {
    const controller = new AbortController();
    void loadDatasets(controller.signal);
    return () => controller.abort();
  }, [loadDatasets]);

  const columns = useMemo<readonly DataTableColumn<AdminDataset>[]>(() => [
    {
      key: "name",
      header: "Dataset",
      render: (dataset) => (
        <span className="dataset-primary-cell">
          <Link className="admin-report-row-link" to={ROUTE_PATHS.adminDatasets + "/" + encodeURIComponent(dataset.id)}>
            {dataset.dataset_name}
          </Link>
          <small>{dataset.id}</small>
        </span>
      )
    },
    { key: "version", header: "Version", render: (dataset) => dataset.version_label },
    {
      key: "parent",
      header: "Parent version",
      render: (dataset) => dataset.parent_dataset_id ? (
        <Link
          title={dataset.parent_dataset_id}
          to={ROUTE_PATHS.adminDatasets + "/" + encodeURIComponent(dataset.parent_dataset_id)}
        >
          {dataset.parent_dataset_id.slice(0, 8)}
        </Link>
      ) : "—"
    },
    {
      key: "distribution",
      header: "Phân bố category",
      render: (dataset) => {
        const entries = Object.entries(dataset.class_distribution ?? {});
        return entries.length > 0 ? (
          <details className="dataset-distribution-details">
            <summary>{entries.length} categories</summary>
            <ul>
              {entries.map(([code, count]) => (
                <li key={code}>{code}: {count.toLocaleString("vi-VN")}</li>
              ))}
            </ul>
          </details>
        ) : "—";
      }
    },
    {
      key: "status",
      header: "Trạng thái",
      render: (dataset) => (
        <span className={"dataset-status dataset-status-" + dataset.dataset_status.toLowerCase()}>
          {statusLabel(dataset.dataset_status)}
        </span>
      )
    },
    { key: "count", header: "Số mẫu", align: "end", render: (dataset) => dataset.sample_count.toLocaleString("vi-VN") },
    {
      key: "validation",
      header: "Validation",
      render: (dataset) => dataset.dataset_status === "READY" || dataset.dataset_status === "FROZEN"
        ? "Đạt ở snapshot đã kiểm định/đóng băng"
        : "Chưa có snapshot READY"
    },
    {
      key: "freeze",
      header: "Freeze status",
      render: (dataset) => dataset.dataset_status === "FROZEN"
        ? "Đã đóng băng"
        : dataset.dataset_status === "ARCHIVED" ? "Đã lưu trữ" : "Chưa đóng băng"
    },
    {
      key: "creator",
      header: "Người tạo",
      render: (dataset) => <span title={dataset.created_by}>ID · {dataset.created_by.slice(0, 8)}</span>
    },
    { key: "created", header: "Ngày tạo", render: (dataset) => formatDate(dataset.created_at) }
  ], []);

  async function handleCreate(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (!csrfToken || saving || !hasDatasetAccess || accessDenied) return;
    setSaving(true);
    setCreateError(null);
    try {
      const response = await adminApi.createDataset({
        dataset_name: datasetName.trim(),
        version_label: versionLabel.trim()
      }, csrfToken);
      navigate(ROUTE_PATHS.adminDatasets + "/" + encodeURIComponent(response.data.id));
    } catch (error) {
      setCreateError(errorMessage(error));
      if (error instanceof ApiError && error.status === 403) {
        setHasDatasetAccess(false);
        setAccessDenied(true);
        setDatasets([]);
        setTotal(0);
        setCreateOpen(false);
      } else if (error instanceof ApiError && error.status === 409) {
        void loadDatasets();
      }
    } finally {
      setSaving(false);
    }
  }

  if (accessDenied) {
    return (
      <section className="admin-page admin-dataset-list-page">
        <ErrorState
          title="Không có quyền quản lý Dataset"
          message="Backend đã từ chối quyền dataset.manage. Dataset data và các thao tác quản lý đã được ẩn. Hãy kiểm tra quyền được cấp rồi thử tải lại."
          onRetry={() => void loadDatasets()}
        />
      </section>
    );
  }

  return (
    <section className="admin-page admin-dataset-list-page" aria-labelledby="dataset-list-title">
      <header className="admin-page-heading">
        <div>
          <p className="eyebrow">ADMIN PORTAL / DATA MANAGEMENT</p>
          <h1 id="dataset-list-title">Quản lý Dataset</h1>
          <p>Theo dõi các phiên bản Dataset, số mẫu, validation và trạng thái đóng băng.</p>
        </div>
        <div className="dataset-page-actions">
          {hasDatasetAccess && !accessDenied ? (
            <Link className="button button-secondary" to={ROUTE_PATHS.adminDatasets + "/import"}>Import CSV</Link>
          ) : null}
          {hasDatasetAccess && !accessDenied ? (
            <button className="button button-primary" type="button" disabled={loading || !csrfToken} onClick={() => setCreateOpen((value) => !value)}>
              {createOpen ? "Đóng biểu mẫu" : "Tạo Dataset"}
            </button>
          ) : null}
          <button className="button button-secondary" type="button" disabled={loading} onClick={() => void loadDatasets()}>
            Làm mới
          </button>
        </div>
      </header>

      {createOpen && hasDatasetAccess && !accessDenied ? (
        <section className="admin-panel dataset-create-panel" aria-labelledby="dataset-create-heading">
          <div className="admin-panel-heading">
            <div><p className="eyebrow">NEW DATASET</p><h2 id="dataset-create-heading">Tạo Dataset</h2></div>
          </div>
          <form className="dataset-form-grid" onSubmit={(event) => void handleCreate(event)}>
            <label className="admin-report-filter-field">
              Tên Dataset
              <input value={datasetName} onChange={(event) => setDatasetName(event.currentTarget.value)} maxLength={150} required />
            </label>
            <label className="admin-report-filter-field">
              Version label
              <input value={versionLabel} onChange={(event) => setVersionLabel(event.currentTarget.value)} maxLength={60} required />
            </label>
            <p className="dataset-form-help">Backend áp dụng label schema mặc định và tạo Dataset ở trạng thái DRAFT. Cặp tên/version phải duy nhất.</p>
            {createError ? <Notification tone="error" title="Không thể tạo Dataset" message={createError} /> : null}
            <div className="dataset-form-actions">
              <button className="button button-secondary" type="button" disabled={saving} onClick={() => setCreateOpen(false)}>Hủy</button>
              <button className="button button-primary" type="submit" disabled={saving || !csrfToken || !datasetName.trim() || !versionLabel.trim()}>
                {saving ? "Đang tạo..." : "Tạo Dataset"}
              </button>
            </div>
          </form>
        </section>
      ) : null}

      <section className="admin-panel" aria-labelledby="dataset-list-panel-heading">
        <div className="admin-panel-heading">
          <div><p className="eyebrow">DATASET REGISTER</p><h2 id="dataset-list-panel-heading">Danh sách Dataset</h2></div>
        </div>
        <FilterControls label="Lọc Dataset">
          <label className="admin-report-filter-field">
            Trạng thái
            <select value={status} onChange={(event) => { setStatus(event.currentTarget.value); setPage(1); }}>
              <option value="">Tất cả trạng thái</option>
              <option value="DRAFT">DRAFT</option>
              <option value="VALIDATING">VALIDATING</option>
              <option value="READY">READY</option>
              <option value="FROZEN">FROZEN</option>
              <option value="ARCHIVED">ARCHIVED</option>
            </select>
          </label>
        </FilterControls>
        {loadError ? <ErrorState title="Không thể tải Dataset" message={loadError} onRetry={() => void loadDatasets()} /> : null}
        {loading ? <LoadingState label="Đang tải danh sách Dataset..." /> : null}
        {!loading && !loadError && datasets.length > 0 ? (
          <>
            <DataTable caption="Danh sách Dataset do Backend trả về" columns={columns} rows={datasets} rowKey={(dataset) => dataset.id} />
            <Pagination currentPage={page} pageSize={pageSize} total={total} onPageChange={setPage}
              onPageSizeChange={(size) => { setPageSize(size); setPage(1); }} pageSizeOptions={PAGE_SIZE_OPTIONS} />
          </>
        ) : null}
        {!loading && !loadError && datasets.length === 0 ? (
          <EmptyState
            title="Chưa có Dataset"
            message="Tạo Dataset đầu tiên hoặc import CSV vào một Dataset hiện có."
            action={<button className="button button-primary" type="button" onClick={() => setCreateOpen(true)}>Tạo Dataset</button>}
          />
        ) : null}
        <p className="dataset-form-help">API Dataset list hiện hỗ trợ lọc trạng thái và phân trang; chưa có tìm kiếm tên Dataset nên giao diện không tự lọc cục bộ.</p>
      </section>
    </section>
  );
}
