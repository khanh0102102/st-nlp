import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { ApiError, toErrorMessage } from "../../../shared/api/apiError";
import { ConfirmationDialog } from "../../../shared/components/ConfirmationDialog";
import { DataTable, type DataTableColumn } from "../../../shared/components/DataTable";
import { EmptyState } from "../../../shared/components/EmptyState";
import { ErrorState } from "../../../shared/components/ErrorState";
import { LoadingState } from "../../../shared/components/LoadingState";
import { Notification } from "../../../shared/components/Notification";
import { Pagination } from "../../../shared/components/Pagination";
import { useAuth } from "../../auth/AuthContext";
import { adminApi } from "../adminApi";
import type { AdminDataset, TrainingMetric, TrainingRun, TrainingRunDetailResponse } from "../adminTypes";
import "./AdminTrainingPage.css";

const PAGE_SIZE = 20;
const MAX_AUTO_POLLS = 10;
const TERMINAL = new Set(["SUCCEEDED", "FAILED", "CANCELLED"]);
const FAMILIES = ["NB", "SVM", "CNN_1D", "LSTM"] as const;
const STATUS_LABELS: Record<string, string> = {
  QUEUED: "Đang chờ",
  RUNNING: "Đang chạy",
  SUCCEEDED: "Thành công",
  FAILED: "Thất bại",
  CANCELLED: "Đã hủy"
};

function isActive(run: TrainingRun): boolean {
  return !TERMINAL.has(run.run_status);
}

function formatDate(value: string | null): string {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat("vi-VN", {
    dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Ho_Chi_Minh"
  }).format(date);
}

function datasetLabel(dataset: AdminDataset | undefined, id: string): string {
  return dataset ? `${dataset.dataset_name} · ${dataset.version_label}` : `Dataset ${id.slice(0, 8)}`;
}

function progressLabel(run: TrainingRun): string {
  const stage = run.progress?.stage;
  if (typeof stage !== "string") return "Backend chưa ghi stage";
  const attempt = run.progress?.attempt;
  const cancelRequested = run.progress?.cancel_requested === true;
  return `${stage}${typeof attempt === "number" ? ` · lần thử ${attempt}` : ""}${cancelRequested ? " · đang chờ hủy" : ""}`;
}

function ApiFailure({ error, onRetry }: { error: string; onRetry: () => void }) {
  return <ErrorState title="Không tải được Training Runs" message={error} onRetry={onRetry} />;
}

export function AdminTrainingPage() {
  const { csrfToken } = useAuth();
  const [runs, setRuns] = useState<TrainingRun[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [statusFilter, setStatusFilter] = useState("");
  const [datasetFilter, setDatasetFilter] = useState("");
  const [loading, setLoading] = useState(true);
  const [accessDenied, setAccessDenied] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [lastUpdated, setLastUpdated] = useState<string | null>(null);
  const [stale, setStale] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);
  const [datasets, setDatasets] = useState<AdminDataset[]>([]);
  const [datasetError, setDatasetError] = useState<string | null>(null);
  const [datasetAccessDenied, setDatasetAccessDenied] = useState(false);
  const [selected, setSelected] = useState<TrainingRunDetailResponse | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [selectedDataset, setSelectedDataset] = useState("");
  const [modelFamily, setModelFamily] = useState<(typeof FAMILIES)[number]>("NB");
  const [randomSeed, setRandomSeed] = useState("42");
  const [epochs, setEpochs] = useState("15");
  const [createError, setCreateError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [cancelTarget, setCancelTarget] = useState<TrainingRun | null>(null);
  const [cancelling, setCancelling] = useState(false);
  const [actionMessage, setActionMessage] = useState<string | null>(null);
  const activeRunsRef = useRef(false);
  const hadListDataRef = useRef(false);

  const reload = useCallback(() => setRefreshKey((current) => current + 1), []);

  useEffect(() => {
    const controller = new AbortController();
    let mounted = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let pollCount = 0;
    let delay = 3000;
    setLoading(true);
    setLoadError(null);
    setStale(hadListDataRef.current);

    const load = async (): Promise<void> => {
      try {
        const response = await adminApi.listTrainingRuns(page, PAGE_SIZE, {
          status: statusFilter || undefined,
          datasetId: datasetFilter || undefined
        }, controller.signal);
        if (!mounted || controller.signal.aborted) return;
        setRuns(response.data);
        activeRunsRef.current = response.data.some(isActive);
        hadListDataRef.current = true;
        setTotal(response.meta.total);
        setLastUpdated(new Date().toISOString());
        setLoadError(null);
        setAccessDenied(false);
        setLoading(false);
        if (activeRunsRef.current && pollCount < MAX_AUTO_POLLS) {
          timer = setTimeout(() => {
            pollCount += 1;
            void load();
          }, delay);
          delay = Math.min(delay * 2, 15000);
        } else if (activeRunsRef.current) {
          setStale(true);
        }
      } catch (error) {
        if (!mounted || controller.signal.aborted) return;
        if (error instanceof ApiError && error.status === 403) {
          setAccessDenied(true);
          setRuns([]);
          setTotal(0);
          setSelected(null);
          setLoadError("Backend từ chối quyền training.manage. Dữ liệu và thao tác Training đã được ẩn.");
          activeRunsRef.current = false;
          hadListDataRef.current = false;
        } else {
          setLoadError(toErrorMessage(error));
          setStale(hadListDataRef.current);
          if (activeRunsRef.current && pollCount < MAX_AUTO_POLLS) {
            timer = setTimeout(() => {
              pollCount += 1;
              void load();
            }, delay);
            delay = Math.min(delay * 2, 15000);
          }
        }
        setLoading(false);
      }
    };

    void load();
    return () => {
      mounted = false;
      controller.abort();
      if (timer) clearTimeout(timer);
    };
  }, [page, statusFilter, datasetFilter, refreshKey]);

  useEffect(() => {
    const controller = new AbortController();
    let mounted = true;
    const loadAllFrozenDatasets = async (): Promise<void> => {
      setDatasetError(null);
      try {
        const first = await adminApi.listDatasets(1, 100, controller.signal, "FROZEN");
        const all = [...first.data];
        const pages = Math.ceil(first.meta.total / 100);
        for (let currentPage = 2; currentPage <= pages; currentPage += 1) {
          const response = await adminApi.listDatasets(currentPage, 100, controller.signal, "FROZEN");
          all.push(...response.data);
        }
        if (mounted && !controller.signal.aborted) {
          setDatasets(all.filter((dataset) => dataset.dataset_status === "FROZEN" && Boolean(dataset.frozen_at)));
          setDatasetAccessDenied(false);
        }
      } catch (error) {
        if (!mounted || controller.signal.aborted) return;
        if (error instanceof ApiError && error.status === 403) {
          setDatasetAccessDenied(true);
          setDatasets([]);
          setDatasetError("Backend không cấp quyền đọc Dataset cho tài khoản này. Training API vẫn kiểm tra lại trạng thái FROZEN và validation khi tạo run.");
        } else {
          setDatasetError(toErrorMessage(error));
        }
      }
    };
    void loadAllFrozenDatasets();
    return () => {
      mounted = false;
      controller.abort();
    };
  }, [refreshKey]);

  useEffect(() => {
    if (!selected) return undefined;
    const controller = new AbortController();
    let mounted = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let pollCount = 0;
    let delay = 3000;
    const runId = selected.data.id;
    setDetailLoading(true);
    setDetailError(null);

    const load = async (): Promise<void> => {
      try {
        const result = await adminApi.getTrainingRun(runId, controller.signal);
        if (!mounted || controller.signal.aborted) return;
        setSelected(result);
        setDetailLoading(false);
        if (isActive(result.data) && pollCount < MAX_AUTO_POLLS) {
          timer = setTimeout(() => {
            pollCount += 1;
            void load();
          }, delay);
          delay = Math.min(delay * 2, 15000);
        }
      } catch (error) {
        if (!mounted || controller.signal.aborted) return;
        setDetailError(toErrorMessage(error));
        setDetailLoading(false);
      }
    };
    void load();
    return () => {
      mounted = false;
      controller.abort();
      if (timer) clearTimeout(timer);
    };
  }, [selected?.data.id, refreshKey]);

  const datasetById = useMemo(() => new Map(datasets.map((dataset) => [dataset.id, dataset])), [datasets]);
  const columns = useMemo<readonly DataTableColumn<TrainingRun>[]>(() => [
    {
      key: "run", header: "Training Run", render: (run) => (
        <button className="training-run-link" type="button" onClick={() => {
          setSelected({ data: run, metrics: [] });
          setActionMessage(null);
        }} aria-label={`Xem Training Run ${run.id}`}>
          <strong>{run.id.slice(0, 8)}</strong><small>{run.model_family} · {run.algorithm_name}</small>
        </button>
      )
    },
    { key: "dataset", header: "Dataset snapshot", render: (run) => <span>{datasetLabel(datasetById.get(run.dataset_id), run.dataset_id)}</span> },
    { key: "status", header: "Trạng thái", render: (run) => <span className={`training-status training-status-${run.run_status.toLowerCase()}`}>{STATUS_LABELS[run.run_status] ?? run.run_status}</span> },
    { key: "progress", header: "Tiến độ Backend", render: (run) => progressLabel(run) },
    { key: "attempt", header: "Attempt", align: "end", render: (run) => `${run.attempt_count}/${run.max_attempts}` },
    { key: "created", header: "Tạo lúc", render: (run) => formatDate(run.created_at) }
  ], [datasetById]);

  async function handleCreate(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (!csrfToken || creating || !selectedDataset || datasetAccessDenied || accessDenied) return;
    const seed = Number(randomSeed);
    const epochCount = Number(epochs);
    if (!Number.isInteger(seed) || seed < 0 || seed > 2147483647) {
      setCreateError("Random seed phải là số nguyên từ 0 đến 2.147.483.647.");
      return;
    }
    if (!Number.isInteger(epochCount) || epochCount < 1 || epochCount > 500) {
      setCreateError("Epochs phải là số nguyên từ 1 đến 500.");
      return;
    }
    setCreating(true);
    setCreateError(null);
    try {
      const result = await adminApi.createTrainingRun({
        dataset_id: selectedDataset, model_family: modelFamily, random_seed: seed, epochs: epochCount
      }, crypto.randomUUID(), csrfToken);
      setCreateOpen(false);
      setSelected({ data: result.data, metrics: [] });
      setActionMessage("Training Run đã được xếp hàng theo xác nhận của Backend.");
      setPage(1);
      reload();
    } catch (error) {
      if (error instanceof ApiError && error.status === 403) {
        setAccessDenied(true);
        setRuns([]);
        setSelected(null);
        setCreateOpen(false);
      }
      setCreateError(error instanceof ApiError && error.status === 422
        ? `Backend từ chối cấu hình hoặc Dataset: ${error.message}`
        : toErrorMessage(error));
    } finally {
      setCreating(false);
    }
  }

  async function handleCancel(): Promise<void> {
    if (!cancelTarget || !csrfToken || cancelling || accessDenied) return;
    setCancelling(true);
    setActionMessage(null);
    try {
      const response = await adminApi.cancelTrainingRun(cancelTarget.id, csrfToken);
      setSelected((current) => current?.data.id === response.data.id
        ? { ...current, data: response.data }
        : current);
      setCancelTarget(null);
      setActionMessage("Backend đã xác nhận thao tác hủy. Run RUNNING chỉ dừng tại checkpoint.");
      reload();
    } catch (error) {
      if (error instanceof ApiError && error.status === 403) {
        setAccessDenied(true);
        setRuns([]);
        setSelected(null);
      }
      setActionMessage(`Không thể hủy Training Run: ${toErrorMessage(error)}`);
      setCancelTarget(null);
    } finally {
      setCancelling(false);
    }
  }

  function metricColumns(): readonly DataTableColumn<TrainingMetric>[] {
    return [
      { key: "name", header: "Metric", render: (metric) => metric.metric_name },
      { key: "split", header: "Tập dữ liệu", render: (metric) => metric.data_split },
      { key: "category", header: "Category ID", render: (metric) => metric.category_id ?? "Tổng thể" },
      { key: "value", header: "Giá trị thực", align: "end", render: (metric) => metric.metric_value.toLocaleString("vi-VN", { maximumFractionDigits: 6 }) },
      { key: "averaging", header: "Averaging", render: (metric) => metric.averaging ?? "—" },
      { key: "support", header: "Support", align: "end", render: (metric) => metric.support_count?.toLocaleString("vi-VN") ?? "—" }
    ];
  }

  return (
    <section className="admin-page admin-training-page">
      <header className="admin-page-heading">
        <div><p className="eyebrow">ADMIN PORTAL / AI &amp; DATA</p><h1>Training Runs</h1>
          <p>Tạo và theo dõi các lần huấn luyện. Backend xác thực quyền, Dataset snapshot và cấu hình trước khi xếp hàng.</p></div>
        <button className="button button-primary" type="button" onClick={() => { setCreateError(null); setCreateOpen(true); }} disabled={accessDenied || datasetAccessDenied || datasets.length === 0}>
          Tạo Training Run
        </button>
      </header>

      {actionMessage ? <Notification tone={actionMessage.startsWith("Không thể") ? "error" : "success"} title="Training Run" message={actionMessage} onDismiss={() => setActionMessage(null)} /> : null}
      {datasetError ? <Notification tone="error" title="Dataset selector chưa sẵn sàng" message={datasetError} onDismiss={() => setDatasetError(null)} /> : null}
      {datasetError && !datasetAccessDenied ? <button className="button button-secondary" type="button" onClick={reload}>Tải lại Dataset</button> : null}

      <section className="admin-panel training-filters" aria-label="Bộ lọc Training Runs">
        <label className="admin-report-filter-field"><span>Trạng thái</span>
          <select value={statusFilter} onChange={(event) => { setPage(1); setStatusFilter(event.currentTarget.value); }}>
            <option value="">Tất cả trạng thái</option>
            {Object.entries(STATUS_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>
        <label className="admin-report-filter-field"><span>Dataset</span>
          <select value={datasetFilter} onChange={(event) => { setPage(1); setDatasetFilter(event.currentTarget.value); }}>
            <option value="">Tất cả Dataset</option>
            {datasets.map((dataset) => <option key={dataset.id} value={dataset.id}>{dataset.dataset_name} · {dataset.version_label}</option>)}
          </select>
        </label>
        <div className="training-filter-actions"><button className="button button-secondary" type="button" onClick={reload}>Làm mới</button>
          {lastUpdated ? <span className={stale ? "training-freshness is-stale" : "training-freshness"}>{stale ? "Dữ liệu có thể đã cũ" : "Cập nhật lúc " + formatDate(lastUpdated)}</span> : null}</div>
      </section>

      {accessDenied ? <ErrorState title="Không có quyền Training" message={loadError ?? "Backend từ chối quyền training.manage. Dữ liệu Training đã được xóa khỏi giao diện."} onRetry={reload} /> : null}
      {!accessDenied && loading ? <LoadingState label="Đang tải Training Runs..." /> : null}
      {!accessDenied && !loading && loadError ? <ApiFailure error={loadError} onRetry={reload} /> : null}
      {!accessDenied && !loading && !loadError && runs.length === 0 ? <EmptyState title="Chưa có Training Run" message="Tạo một run từ Dataset đã đóng băng và được Backend xác nhận hợp lệ." action={datasets.length > 0 ? <button className="button button-primary" type="button" onClick={() => setCreateOpen(true)}>Tạo Training Run</button> : undefined} /> : null}
      {!accessDenied && runs.length > 0 ? <>
        <DataTable caption="Danh sách Training Runs từ Backend" columns={columns} rows={runs} rowKey={(run) => run.id} />
        <Pagination currentPage={page} pageSize={PAGE_SIZE} total={total} onPageChange={setPage} />
      </> : null}

      {createOpen && !accessDenied ? <section className="admin-panel training-form-panel" aria-labelledby="training-create-title">
        <div className="training-panel-heading"><div><p className="eyebrow">TẠO RUN</p><h2 id="training-create-title">Cấu hình huấn luyện</h2></div>
          <button className="button button-secondary" type="button" onClick={() => setCreateOpen(false)} disabled={creating}>Đóng</button></div>
        {datasetAccessDenied ? <ErrorState title="Không đọc được Dataset" message={datasetError ?? "Backend từ chối quyền dataset.manage."} /> : null}
        {!datasetAccessDenied && datasets.length === 0 ? <EmptyState title="Không có Dataset đủ điều kiện" message="Selector chỉ nhận Dataset có status FROZEN và frozen_at từ Dataset API. Backend sẽ kiểm tra lại validation khi submit." /> : null}
        <form className="training-create-form" onSubmit={(event) => void handleCreate(event)}>
          <label className="admin-report-filter-field"><span>Dataset FROZEN *</span>
            <select required value={selectedDataset} onChange={(event) => setSelectedDataset(event.currentTarget.value)} disabled={creating || datasets.length === 0}>
              <option value="">Chọn Dataset đã đóng băng</option>
              {datasets.map((dataset) => <option key={dataset.id} value={dataset.id}>{dataset.dataset_name} · {dataset.version_label} · {dataset.sample_count} mẫu</option>)}
            </select>
          </label>
          <label className="admin-report-filter-field"><span>Model family *</span>
            <select value={modelFamily} onChange={(event) => setModelFamily(event.currentTarget.value as (typeof FAMILIES)[number])} disabled={creating}>
              {FAMILIES.map((family) => <option key={family} value={family}>{family}</option>)}
            </select>
          </label>
          <label className="admin-report-filter-field"><span>Random seed *</span><input type="number" min="0" max="2147483647" step="1" required value={randomSeed} onChange={(event) => setRandomSeed(event.currentTarget.value)} disabled={creating} /></label>
          <label className="admin-report-filter-field"><span>Epochs *</span><input type="number" min="1" max="500" step="1" required value={epochs} onChange={(event) => setEpochs(event.currentTarget.value)} disabled={creating} /></label>
          {createError ? <p className="training-inline-error" role="alert">{createError}</p> : null}
          <div className="training-form-actions"><button className="button button-secondary" type="button" onClick={() => setCreateOpen(false)} disabled={creating}>Hủy</button>
            <button className="button button-primary" type="submit" disabled={creating || !csrfToken || datasets.length === 0 || datasetAccessDenied}>{creating ? "Đang gửi..." : "Xếp hàng huấn luyện"}</button></div>
        </form>
      </section> : null}

      {selected && !accessDenied ? <section className="admin-panel training-detail" aria-labelledby="training-detail-title" aria-live="polite">
        <div className="training-panel-heading"><div><p className="eyebrow">CHI TIẾT TRAINING RUN</p><h2 id="training-detail-title">{selected.data.id}</h2></div>
          <button className="button button-secondary" type="button" onClick={() => setSelected(null)}>Đóng chi tiết</button></div>
        {detailLoading ? <LoadingState label="Đang cập nhật trạng thái và metrics..." /> : null}
        {detailError ? <ErrorState title="Không cập nhật được chi tiết" message={detailError} onRetry={reload} /> : null}
        <dl className="training-detail-grid">
          <div><dt>Status</dt><dd>{STATUS_LABELS[selected.data.run_status] ?? selected.data.run_status}</dd></div>
          <div><dt>Progress do Backend ghi</dt><dd>{progressLabel(selected.data)}</dd></div>
          <div><dt>Dataset snapshot</dt><dd>{datasetLabel(datasetById.get(selected.data.dataset_id), selected.data.dataset_id)}</dd></div>
          <div><dt>Snapshot SHA-256</dt><dd className="training-hash">{selected.data.dataset_snapshot_sha256 ?? "Backend chưa trả snapshot hash"}</dd></div>
          <div><dt>Model family</dt><dd>{selected.data.model_family} · {selected.data.algorithm_name}</dd></div>
          <div><dt>Thời gian tạo</dt><dd>{formatDate(selected.data.created_at)}</dd></div>
          <div><dt>Bắt đầu</dt><dd>{formatDate(selected.data.started_at)}</dd></div>
          <div><dt>Kết thúc</dt><dd>{formatDate(selected.data.finished_at)}</dd></div>
          <div><dt>Attempt</dt><dd>{selected.data.attempt_count}/{selected.data.max_attempts}</dd></div>
          <div><dt>Thời lượng</dt><dd>{selected.data.duration_ms === null ? "—" : `${selected.data.duration_ms.toLocaleString("vi-VN")} ms`}</dd></div>
          <div><dt>Người tạo</dt><dd>Training API chưa cung cấp trường người tạo.</dd></div>
          <div><dt>Cấu hình lưu cho run</dt><dd>Training API chưa trả hyperparameters/config.</dd></div>
          <div className="training-detail-wide"><dt>Failure summary</dt><dd>{selected.data.failure_summary ?? "Backend chưa có failure summary."}</dd></div>
          <div className="training-detail-wide"><dt>Log summary</dt><dd>Training API hiện chưa cung cấp log summary. Không hiển thị container logs hoặc filesystem path trong UI.</dd></div>
        </dl>
        <section className="training-metrics" aria-labelledby="training-metrics-title">
          <h3 id="training-metrics-title">Metrics do Backend trả</h3>
          {selected.metrics.length > 0 ? <DataTable caption="Training metrics" columns={metricColumns()} rows={selected.metrics} rowKey={(metric) => [metric.data_split, metric.metric_name, metric.category_id ?? "", metric.averaging ?? ""].join(":")} /> : <p className="training-muted">{selected.data.run_status === "SUCCEEDED" ? "Backend chưa trả metric cho run này." : "Metrics sẽ hiển thị khi Backend lưu kết quả."}</p>}
        </section>
        {selected.data.run_status === "FAILED" ? <p className="training-failure-code">Failure code: {selected.data.failure_code ?? "Backend chưa cung cấp"}</p> : null}
        {isActive(selected.data) ? <button className="button button-danger" type="button" onClick={() => setCancelTarget(selected.data)} disabled={accessDenied}>Hủy Training Run</button> : null}
      </section> : null}

      <ConfirmationDialog open={Boolean(cancelTarget)} title="Hủy Training Run?" message={cancelTarget?.run_status === "RUNNING" ? "Backend sẽ nhận yêu cầu hủy; run đang chạy dừng tại checkpoint tiếp theo." : "Run đang QUEUED sẽ được Backend chuyển sang CANCELLED."} confirmLabel="Gửi yêu cầu hủy" danger busy={cancelling} onConfirm={() => void handleCancel()} onCancel={() => setCancelTarget(null)} />
    </section>
  );
}
