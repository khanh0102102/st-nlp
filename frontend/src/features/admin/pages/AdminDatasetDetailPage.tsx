import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { Link, useParams } from "react-router";
import { ROUTE_PATHS } from "../../../app/routePaths";
import { useAuth } from "../../auth/AuthContext";
import { ApiError, toErrorMessage } from "../../../shared/api/apiError";
import { ConfirmationDialog } from "../../../shared/components/ConfirmationDialog";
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
  AdminDataset,
  AdminDatasetSample,
  AdminDatasetSampleCreateRequest,
  AdminDatasetSampleFilters,
  AdminDatasetSamplePatchRequest,
  AdminDatasetValidationResult,
  AdminReportCategory
} from "../adminTypes";
import "./AdminDatasetDetailPage.css";

const PAGE_SIZE_OPTIONS = [10, 20, 50] as const;
const EMPTY_FILTERS: AdminDatasetSampleFilters = {
  q: "",
  category_code: "",
  split: "",
  labeling_status: ""
};

interface SampleFormState {
  text_content: string;
  category_code: string;
  labeling_status: string;
  split: string;
  source_type: string;
  source_report_id: string;
  source_review_id: string;
  label_guideline_version: string;
}

const EMPTY_SAMPLE: SampleFormState = {
  text_content: "",
  category_code: "",
  labeling_status: "LABELED",
  split: "TRAIN",
  source_type: "MANUAL",
  source_report_id: "",
  source_review_id: "",
  label_guideline_version: ""
};

function formatDate(value: string | null): string {
  if (!value) return "—";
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

function apiErrorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 403) {
      return "Backend từ chối quyền dataset.manage cho tài khoản hiện tại. Việc ẩn nút không thay thế kiểm tra quyền ở máy chủ.";
    }
    if (error.status === 401) {
      return "Phiên đăng nhập đã hết hạn hoặc bị thu hồi. Vui lòng đăng nhập lại.";
    }
    if (error.status === 404) {
      return "Dataset hoặc sample không còn tồn tại.";
    }
    if (error.status === 409) {
      return "Dataset đã thay đổi hoặc bị đóng băng bởi một thao tác khác. Dữ liệu mới nhất đã được yêu cầu tải lại.";
    }
    if (typeof error.details === "object" && error.details !== null && "message" in error.details) {
      const message = (error.details as { message?: unknown }).message;
      if (typeof message === "string") return message;
    }
  }
  return toErrorMessage(error);
}

function isReadOnly(dataset: AdminDataset): boolean {
  return dataset.dataset_status === "FROZEN" || dataset.dataset_status === "ARCHIVED";
}

function categoryLabel(category: AdminReportCategory | null): string {
  return category ? category.category_name + " (" + category.category_code + ")" : "Chưa gán nhãn";
}

export function AdminDatasetDetailPage() {
  const { datasetId = "" } = useParams();
  const { csrfToken } = useAuth();

  const [dataset, setDataset] = useState<AdminDataset | null>(null);
  const [categories, setCategories] = useState<AdminReportCategory[]>([]);
  const [datasetLoading, setDatasetLoading] = useState(true);
  const [samplesLoading, setSamplesLoading] = useState(true);
  const [datasetError, setDatasetError] = useState<string | null>(null);
  const [samplesError, setSamplesError] = useState<string | null>(null);
  const [categoriesError, setCategoriesError] = useState<string | null>(null);
  const [accessDenied, setAccessDenied] = useState(false);
  const accessDeniedRef = useRef(false);

  const [samples, setSamples] = useState<AdminDatasetSample[]>([]);
  const [filters, setFilters] = useState<AdminDatasetSampleFilters>(EMPTY_FILTERS);
  const [searchDraft, setSearchDraft] = useState("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState<number>(20);
  const [sampleTotal, setSampleTotal] = useState(0);

  const [notice, setNotice] = useState<string | null>(null);
  const [errorNotice, setErrorNotice] = useState<string | null>(null);
  const [validation, setValidation] = useState<AdminDatasetValidationResult | null>(null);
  const [childVersion, setChildVersion] = useState<AdminDataset | null>(null);

  const [metadataOpen, setMetadataOpen] = useState(false);
  const [metadataName, setMetadataName] = useState("");
  const [splitConfigText, setSplitConfigText] = useState("{}");
  const [sampleEditorOpen, setSampleEditorOpen] = useState(false);
  const [editingSample, setEditingSample] = useState<AdminDatasetSample | null>(null);
  const [sampleForm, setSampleForm] = useState<SampleFormState>(EMPTY_SAMPLE);
  const [sampleFormError, setSampleFormError] = useState<string | null>(null);
  const [sampleSaveBusy, setSampleSaveBusy] = useState(false);
  const [metadataBusy, setMetadataBusy] = useState(false);
  const [validationBusy, setValidationBusy] = useState(false);
  const [versionBusy, setVersionBusy] = useState(false);
  const [versionLabel, setVersionLabel] = useState("v2");
  const [freezeDialogOpen, setFreezeDialogOpen] = useState(false);
  const [deleteSample, setDeleteSample] = useState<AdminDatasetSample | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);

  const readOnly = accessDenied || (dataset ? isReadOnly(dataset) : true);

  const denyDatasetAccess = useCallback((): void => {
    accessDeniedRef.current = true;
    setAccessDenied(true);
    setDataset(null);
    setCategories([]);
    setSamples([]);
    setSampleTotal(0);
    setValidation(null);
    setChildVersion(null);
    setMetadataOpen(false);
    setSampleEditorOpen(false);
    setDeleteSample(null);
    setFreezeDialogOpen(false);
    setNotice(null);
    setErrorNotice(null);
  }, []);

  const loadDataset = useCallback(async (signal?: AbortSignal): Promise<void> => {
    if (!datasetId) return;
    setDatasetLoading(true);
    setDatasetError(null);
    try {
      const response = await adminApi.getDataset(datasetId, signal);
      if (signal?.aborted || accessDeniedRef.current) return;
      setDataset(response.data);
      setMetadataName(response.data.dataset_name);
      setSplitConfigText(JSON.stringify(response.data.split_config ?? {}, null, 2));
    } catch (error) {
      if (!signal?.aborted) {
        setDatasetError(apiErrorMessage(error));
        if (error instanceof ApiError && error.status === 403) denyDatasetAccess();
      }
    } finally {
      if (!signal?.aborted) setDatasetLoading(false);
    }
  }, [datasetId, denyDatasetAccess]);

  const loadCategories = useCallback(async (signal?: AbortSignal): Promise<void> => {
    setCategoriesError(null);
    try {
      const response = await adminApi.getCategories(signal);
      if (!signal?.aborted && !accessDeniedRef.current) {
        setCategories([...response.data].sort((a, b) => a.sort_order - b.sort_order));
      }
    } catch (error) {
      if (!signal?.aborted) {
        setCategoriesError(apiErrorMessage(error));
        if (error instanceof ApiError && error.status === 403) denyDatasetAccess();
      }
    }
  }, [denyDatasetAccess]);

  const loadSamples = useCallback(async (signal?: AbortSignal): Promise<void> => {
    if (!datasetId) return;
    setSamplesLoading(true);
    setSamplesError(null);
    try {
      const response = await adminApi.listDatasetSamples(datasetId, filters, page, pageSize, signal);
      if (signal?.aborted || accessDeniedRef.current) return;
      setSamples(response.data);
      setSampleTotal(response.meta.total);
    } catch (error) {
      if (!signal?.aborted) {
        setSamplesError(apiErrorMessage(error));
        if (error instanceof ApiError && error.status === 403) denyDatasetAccess();
      }
    } finally {
      if (!signal?.aborted) setSamplesLoading(false);
    }
  }, [datasetId, filters, page, pageSize, denyDatasetAccess]);

  const retryDatasetAccess = useCallback(async (): Promise<void> => {
    accessDeniedRef.current = false;
    setAccessDenied(false);
    setDatasetError(null);
    setSamplesError(null);
    setCategoriesError(null);
    await Promise.all([loadDataset(), loadCategories(), loadSamples()]);
  }, [loadDataset, loadCategories, loadSamples]);

  useEffect(() => {
    const controller = new AbortController();
    void loadDataset(controller.signal);
    void loadCategories(controller.signal);
    return () => controller.abort();
  }, [loadDataset, loadCategories]);

  useEffect(() => {
    const controller = new AbortController();
    void loadSamples(controller.signal);
    return () => controller.abort();
  }, [loadSamples]);

  const refreshCurrentData = useCallback(async (): Promise<void> => {
    await Promise.all([loadDataset(), loadSamples()]);
  }, [loadDataset, loadSamples]);

  async function runMutation<T>(operation: () => Promise<T>, successMessage: string): Promise<T | null> {
    setErrorNotice(null);
    setNotice(null);
    try {
      const result = await operation();
      setNotice(successMessage);
      return result;
    } catch (error) {
      setErrorNotice(apiErrorMessage(error));
      if (error instanceof ApiError && error.status === 403) {
        denyDatasetAccess();
      } else if (error instanceof ApiError && (error.status === 409 || error.status === 404)) {
        setValidation(null);
        await refreshCurrentData();
      }
      return null;
    }
  }

  function updateFilter<K extends keyof AdminDatasetSampleFilters>(
    key: K,
    value: AdminDatasetSampleFilters[K]
  ): void {
    setFilters((current) => ({ ...current, [key]: value }));
    setPage(1);
  }

  function openNewSample(): void {
    setEditingSample(null);
    setSampleForm(EMPTY_SAMPLE);
    setSampleFormError(null);
    setSampleEditorOpen(true);
  }

  function openEditSample(sample: AdminDatasetSample): void {
    setEditingSample(sample);
    setSampleForm({
      text_content: sample.text_content,
      category_code: sample.category?.category_code ?? "",
      labeling_status: sample.labeling_status,
      split: sample.split ?? "",
      source_type: sample.source_type,
      source_report_id: sample.source_report_id ?? "",
      source_review_id: sample.source_review_id ?? "",
      label_guideline_version: sample.label_guideline_version ?? ""
    });
    setSampleFormError(null);
    setSampleEditorOpen(true);
  }

  function updateSampleField<K extends keyof SampleFormState>(
    key: K,
    value: SampleFormState[K]
  ): void {
    setSampleForm((current) => ({
      ...current,
      [key]: value,
      ...(key === "labeling_status" && value !== "LABELED"
        ? { category_code: "", split: "" }
        : {})
    }));
  }

  async function saveSample(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (!csrfToken || sampleSaveBusy || readOnly) return;

    if ((sampleForm.source_report_id.trim() === "") !== (sampleForm.source_review_id.trim() === "")) {
      setSampleFormError("Source Report ID và Source Review ID phải được cung cấp cùng nhau.");
      return;
    }
    if (sampleForm.labeling_status === "LABELED" && (!sampleForm.category_code || !sampleForm.split)) {
      setSampleFormError("Sample LABELED cần Category và Split.");
      return;
    }
    if (sampleForm.labeling_status !== "LABELED" && (sampleForm.category_code || sampleForm.split)) {
      setSampleFormError("Sample chưa gán nhãn không được có Category hoặc Split.");
      return;
    }

    setSampleSaveBusy(true);
    setSampleFormError(null);
    const common = {
      text_content: sampleForm.text_content.trim(),
      category_code: sampleForm.labeling_status === "LABELED" ? sampleForm.category_code : null,
      labeling_status: sampleForm.labeling_status,
      split: sampleForm.labeling_status === "LABELED" ? sampleForm.split : null,
      label_guideline_version: sampleForm.label_guideline_version.trim() || null
    };

    const operation = editingSample
      ? () => adminApi.updateDatasetSample(editingSample.id, common as AdminDatasetSamplePatchRequest, csrfToken)
      : () => adminApi.createDatasetSample(datasetId, {
          ...common,
          source_type: sampleForm.source_type.trim() || "MANUAL",
          source_report_id: sampleForm.source_report_id.trim() || null,
          source_review_id: sampleForm.source_review_id.trim() || null
        } as AdminDatasetSampleCreateRequest, csrfToken);

    const result = await runMutation(
      operation,
      editingSample ? "Sample đã được cập nhật." : "Sample đã được thêm."
    );
    if (result) {
      setSampleEditorOpen(false);
      await refreshCurrentData();
      setValidation(null);
    }
    setSampleSaveBusy(false);
  }

  async function confirmDeleteSample(): Promise<void> {
    if (!deleteSample || !csrfToken || deleteBusy || readOnly) return;
    setDeleteBusy(true);
    const result = await runMutation(
      () => adminApi.deleteDatasetSample(deleteSample.id, csrfToken),
      "Sample đã được xóa theo xác nhận và Backend đã cập nhật thống kê."
    );
    if (result) {
      setDeleteSample(null);
      await refreshCurrentData();
      setValidation(null);
    }
    setDeleteBusy(false);
  }

  async function saveMetadata(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (!dataset || !csrfToken || metadataBusy || readOnly) return;
    setMetadataBusy(true);
    setErrorNotice(null);
    try {
      const splitConfig = JSON.parse(splitConfigText) as unknown;
      if (typeof splitConfig !== "object" || splitConfig === null || Array.isArray(splitConfig)) {
        throw new Error("Split configuration phải là một JSON object.");
      }
      const response = await adminApi.updateDataset(dataset.id, {
        dataset_name: metadataName.trim(),
        split_config_json: splitConfig as Record<string, unknown>
      }, csrfToken);
      setDataset(response.data);
      setMetadataOpen(false);
      setValidation(null);
      setNotice("Metadata đã được Backend cập nhật. Kết quả READY cũ đã mất hiệu lực và cần validate lại.");
    } catch (error) {
      setErrorNotice(apiErrorMessage(error));
      if (error instanceof ApiError && error.status === 403) {
        denyDatasetAccess();
      } else if (error instanceof ApiError && (error.status === 409 || error.status === 404)) {
        setValidation(null);
        await refreshCurrentData();
      }
    } finally {
      setMetadataBusy(false);
    }
  }

  async function validateCurrentDataset(): Promise<void> {
    if (!dataset || !csrfToken || validationBusy || readOnly) return;
    setValidationBusy(true);
    setErrorNotice(null);
    setNotice(null);
    try {
      const response = await adminApi.validateDataset(dataset.id, csrfToken);
      setValidation(response.data);
      setDataset((current) => current
        ? {
            ...current,
            dataset_status: response.meta.dataset_status,
            sample_count: response.data.sample_count,
            class_distribution: response.data.class_distribution
          }
        : current);
      setNotice(response.data.valid
        ? "Backend xác nhận Dataset hợp lệ. Trạng thái READY đã được lưu."
        : "Backend phát hiện lỗi validation. Dataset vẫn ở trạng thái DRAFT.");
      await loadSamples();
    } catch (error) {
      setErrorNotice(apiErrorMessage(error));
      if (error instanceof ApiError && error.status === 403) {
        denyDatasetAccess();
      } else if (error instanceof ApiError && (error.status === 409 || error.status === 404)) {
        setValidation(null);
        await refreshCurrentData();
      }
    } finally {
      setValidationBusy(false);
    }
  }

  async function confirmFreezeAndVersion(): Promise<void> {
    if (!dataset || !csrfToken || !versionLabel.trim() || versionBusy || dataset.dataset_status !== "READY") return;
    setVersionBusy(true);
    const result = await runMutation(
      () => adminApi.createDatasetVersion(dataset.id, versionLabel.trim(), csrfToken),
      "Dataset parent đã được đóng băng và version con được tạo bởi Backend."
    );
    if (result) {
      setDataset(result.data.frozen_parent);
      setChildVersion(result.data.new_version);
      setFreezeDialogOpen(false);
      await loadSamples();
    }
    setVersionBusy(false);
  }

  const columns = useMemo<readonly DataTableColumn<AdminDatasetSample>[]>(() => [
    {
      key: "text",
      header: "Sample content",
      render: (sample) => (
        <div className="dataset-sample-content">
          <strong>{sample.text_content.length > 180 ? sample.text_content.slice(0, 177) + "…" : sample.text_content}</strong>
          <small>{sample.source_type} · Tạo {formatDate(sample.created_at)} · Cập nhật {formatDate(sample.updated_at)}</small>
          <small>ID · {sample.id}</small>
          {sample.source_report_id ? <small>Source report ID · <code>{sample.source_report_id}</code></small> : null}
          {sample.source_review_id ? <small>Source review ID · <code>{sample.source_review_id}</code></small> : null}
        </div>
      )
    },
    { key: "category", header: "Category", render: (sample) => categoryLabel(sample.category) },
    { key: "split", header: "Split", render: (sample) => sample.split ?? "—" },
    { key: "label", header: "Labeling status", render: (sample) => sample.labeling_status },
    {
      key: "fingerprint",
      header: "Sample fingerprint (SHA-256)",
      render: (sample) => <code className="dataset-fingerprint">{sample.text_fingerprint}</code>
    },
    {
      key: "actions",
      header: "Thao tác",
      render: (sample) => readOnly ? "Read-only" : (
        <div className="dataset-row-actions">
          <button className="button button-secondary" type="button" onClick={() => openEditSample(sample)}>Sửa</button>
          <button className="button button-danger" type="button" onClick={() => setDeleteSample(sample)}>Xóa</button>
        </div>
      )
    }
  ], [readOnly]);

  if (accessDenied) {
    return (
      <section className="admin-page admin-dataset-detail-page">
        <ErrorState
          title="Không có quyền quản lý Dataset"
          message="Backend đã từ chối quyền dataset.manage. Nội dung Dataset và các thao tác quản lý đã bị ẩn. Hãy kiểm tra quyền được cấp rồi thử tải lại."
          onRetry={() => void retryDatasetAccess()}
        />
      </section>
    );
  }

  if (datasetLoading || samplesLoading) return <LoadingState label="Đang tải Dataset và samples..." />;
  if (datasetError || !dataset) {
    return (
      <section className="admin-page admin-dataset-detail-page">
        <ErrorState title="Không thể tải Dataset" message={datasetError ?? "Không tìm thấy Dataset."} onRetry={() => void loadDataset()} />
        <Link className="button button-secondary" to={ROUTE_PATHS.adminDatasets}>Quay lại danh sách</Link>
      </section>
    );
  }

  return (
    <section className="admin-page admin-dataset-detail-page" aria-labelledby="dataset-detail-title">
      <header className="admin-page-heading">
        <div>
          <p className="eyebrow">ADMIN PORTAL / DATA MANAGEMENT</p>
          <h1 id="dataset-detail-title">{dataset.dataset_name}</h1>
          <p>{dataset.version_label} · {statusLabel(dataset.dataset_status)} · {dataset.sample_count.toLocaleString("vi-VN")} samples</p>
        </div>
        <div className="dataset-detail-actions">
          <Link className="button button-secondary" to={ROUTE_PATHS.adminDatasets}>Danh sách Dataset</Link>
          <Link className="button button-secondary" to={ROUTE_PATHS.adminDatasets + "/import"}>Import CSV</Link>
          {!readOnly ? <button className="button button-secondary" type="button" onClick={() => setMetadataOpen((value) => !value)}>Sửa metadata</button> : null}
          {!readOnly ? <button className="button button-primary" type="button" onClick={() => void validateCurrentDataset()} disabled={validationBusy || !csrfToken}>{validationBusy ? "Đang validate..." : "Validate Dataset"}</button> : null}
        </div>
      </header>

      {notice ? <Notification tone="success" title="Thông báo" message={notice} onDismiss={() => setNotice(null)} /> : null}
      {errorNotice ? <Notification tone="error" title="Thao tác chưa hoàn tất" message={errorNotice} /> : null}
      {readOnly ? <Notification tone="info" title="Dataset chỉ đọc" message="Backend đánh dấu Dataset này là bất biến. Không thể sửa metadata hoặc samples." /> : null}
      {dataset.parent_dataset_id ? (
        <p className="dataset-parent-link">
          Parent Dataset: <Link to={ROUTE_PATHS.adminDatasets + "/" + encodeURIComponent(dataset.parent_dataset_id)}>{dataset.parent_dataset_id}</Link>
        </p>
      ) : null}
      {childVersion ? (
        <>
          <Notification tone="success" title="Version mới đã tạo" message={"Parent " + childVersion.parent_dataset_id + " đã được freeze. Version con " + childVersion.version_label + " đang ở DRAFT."} />
          <p>Version con: <Link to={ROUTE_PATHS.adminDatasets + "/" + encodeURIComponent(childVersion.id)}>{childVersion.dataset_name} · {childVersion.version_label}</Link></p>
        </>
      ) : null}

      {metadataOpen && !readOnly ? (
        <section className="admin-panel" aria-labelledby="dataset-metadata-edit-title">
          <h2 id="dataset-metadata-edit-title">Cập nhật metadata</h2>
          <form className="dataset-editor-form" onSubmit={(event) => void saveMetadata(event)}>
            <label className="admin-report-filter-field">Dataset name
              <input value={metadataName} onChange={(event) => setMetadataName(event.currentTarget.value)} maxLength={150} required />
            </label>
            <label className="admin-report-filter-field">Split configuration (JSON object)
              <textarea rows={5} value={splitConfigText} onChange={(event) => setSplitConfigText(event.currentTarget.value)} />
            </label>
            <p className="dataset-readonly-note">csv_imports là provenance do Backend quản lý; biểu mẫu không ghi đè trường này.</p>
            <div className="dataset-detail-actions">
              <button className="button button-secondary" type="button" onClick={() => setMetadataOpen(false)} disabled={metadataBusy}>Hủy</button>
              <button className="button button-primary" type="submit" disabled={metadataBusy || !csrfToken || !metadataName.trim()}>{metadataBusy ? "Đang lưu..." : "Lưu metadata"}</button>
            </div>
          </form>
        </section>
      ) : null}

      <section className="dataset-detail-grid" aria-label="Dataset metadata">
        <article className="admin-panel">
          <h2>Thông tin phiên bản</h2>
          <dl className="dataset-metadata-list">
            <div><dt>Dataset ID</dt><dd><code>{dataset.id}</code></dd></div>
            <div><dt>Version</dt><dd>{dataset.version_label}</dd></div>
            <div><dt>Label schema</dt><dd>{dataset.label_schema_version}</dd></div>
            <div><dt>Creator ID</dt><dd><code>{dataset.created_by}</code></dd></div>
            <div><dt>Created at</dt><dd>{formatDate(dataset.created_at)}</dd></div>
            <div><dt>Frozen at</dt><dd>{formatDate(dataset.frozen_at)}</dd></div>
            <div><dt>Freeze status</dt><dd>{dataset.frozen_at ? "FROZEN" : "NOT FROZEN"}</dd></div>
            <div><dt>Parent Dataset ID</dt><dd>{dataset.parent_dataset_id ?? "—"}</dd></div>
          </dl>
        </article>
        <article className="admin-panel">
          <h2>Thống kê từ Backend</h2>
          <dl className="dataset-metadata-list">
            <div><dt>Sample count</dt><dd>{dataset.sample_count.toLocaleString("vi-VN")}</dd></div>
            <div><dt>Current Dataset status</dt><dd>{statusLabel(dataset.dataset_status)}</dd></div>
            {Object.entries(dataset.class_distribution ?? {}).map(([code, count]) => (
              <div key={code}><dt>{code}</dt><dd>{count.toLocaleString("vi-VN")}</dd></div>
            ))}
          </dl>
        </article>
        <article className="admin-panel">
          <h2>Provenance summary (read-only)</h2>
          <pre className="dataset-json">{JSON.stringify(dataset.provenance_summary ?? {}, null, 2)}</pre>
        </article>
        <article className="admin-panel">
          <h2>Split configuration</h2>
          <pre className="dataset-json">{JSON.stringify(dataset.split_config ?? {}, null, 2)}</pre>
        </article>
      </section>

      {categoriesError ? <ErrorState title="Không thể tải category catalog" message={categoriesError} onRetry={() => void loadCategories()} /> : null}

      {validation ? (
        <section className="admin-panel" aria-labelledby="dataset-validation-title">
          <div className="admin-panel-heading">
            <div><p className="eyebrow">SERVER VALIDATION RESULT</p><h2 id="dataset-validation-title">Kết quả validation</h2></div>
            <span className={validation.valid ? "dataset-status dataset-status-ready" : "dataset-status dataset-status-draft"}>
              {validation.valid ? "VALID" : "INVALID"}
            </span>
          </div>
          <p className="dataset-fingerprint-heading">Dataset snapshot fingerprint (SHA-256)</p>
          <code className="dataset-fingerprint dataset-fingerprint-large">{validation.dataset_fingerprint}</code>
          <div className="dataset-validation-metrics">
            <div><span>Sample count</span><strong>{validation.sample_count}</strong></div>
            <div><span>Labeled samples</span><strong>{validation.labeled_sample_count}</strong></div>
            {Object.entries(validation.split_counts).map(([split, count]) => (
              <div key={split}><span>{split}</span><strong>{count}</strong></div>
            ))}
          </div>
          <h3>Category distribution (server result)</h3>
          <ul className="dataset-validation-category-list">
            {Object.entries(validation.class_distribution).map(([code, count]) => <li key={code}>{code}: {count}</li>)}
          </ul>
          <h3>Validation issues</h3>
          {validation.issues.length === 0
            ? <Notification tone="success" title="Không có validation errors" message="Backend trả về issues rỗng cho snapshot này." />
            : <ul className="dataset-validation-issues">{validation.issues.map((issue, index) => <li key={index}>{issue}</li>)}</ul>}
        </section>
      ) : null}

      <section className="admin-panel" aria-labelledby="dataset-samples-title">
        <div className="admin-panel-heading">
          <div><p className="eyebrow">DATASET SAMPLES</p><h2 id="dataset-samples-title">Danh sách samples</h2></div>
          {!readOnly ? <button className="button button-primary" type="button" onClick={openNewSample}>Thêm sample</button> : null}
        </div>
        <form className="dataset-sample-filters" onSubmit={(event) => { event.preventDefault(); updateFilter("q", searchDraft); }}>
          <FilterControls label="Lọc samples">
            <SearchInput label="Tìm nội dung (server-side)" value={searchDraft} onChange={setSearchDraft} placeholder="Tìm trong text_content" maxLength={100} />
            <label className="admin-report-filter-field">Category
              <select value={filters.category_code} onChange={(event) => updateFilter("category_code", event.currentTarget.value)}>
                <option value="">Tất cả category</option>
                {categories.map((item) => <option key={item.id} value={item.category_code}>{item.category_name}</option>)}
              </select>
            </label>
            <label className="admin-report-filter-field">Split
              <select value={filters.split} onChange={(event) => updateFilter("split", event.currentTarget.value)}>
                <option value="">Tất cả split</option><option value="TRAIN">TRAIN</option><option value="VALIDATION">VALIDATION</option><option value="TEST">TEST</option>
              </select>
            </label>
            <label className="admin-report-filter-field">Labeling status
              <select value={filters.labeling_status} onChange={(event) => updateFilter("labeling_status", event.currentTarget.value)}>
                <option value="">Tất cả trạng thái nhãn</option>
                <option value="LABELED">LABELED</option><option value="UNLABELED">UNLABELED</option>
                <option value="NEEDS_REVIEW">NEEDS_REVIEW</option><option value="INSUFFICIENT_INFORMATION">INSUFFICIENT_INFORMATION</option>
              </select>
            </label>
          </FilterControls>
          <div className="dataset-detail-actions">
            <button className="button button-primary" type="submit">Tìm kiếm</button>
            <button className="button button-secondary" type="button" onClick={() => { setSearchDraft(""); setFilters(EMPTY_FILTERS); setPage(1); }}>Xóa bộ lọc</button>
          </div>
        </form>
        {samplesError ? <ErrorState title="Không thể tải samples" message={samplesError} onRetry={() => void loadSamples()} /> : null}
        {samplesLoading ? <LoadingState label="Đang tải samples từ Backend..." /> : null}
        {!samplesLoading && !samplesError && samples.length > 0 ? (
          <>
            <DataTable caption="Danh sách samples đã được phân trang tại Backend" columns={columns} rows={samples} rowKey={(sample) => sample.id} />
            <Pagination currentPage={page} pageSize={pageSize} total={sampleTotal} onPageChange={setPage}
              onPageSizeChange={(size) => { setPageSize(size); setPage(1); }} pageSizeOptions={PAGE_SIZE_OPTIONS} />
          </>
        ) : null}
        {!samplesLoading && !samplesError && samples.length === 0 ? (
          <EmptyState title="Chưa có sample phù hợp" message="Dataset chưa có sample hoặc bộ lọc không có kết quả." />
        ) : null}
      </section>

      {sampleEditorOpen && !readOnly ? (
        <section className="admin-panel" aria-labelledby="dataset-sample-editor-title">
          <h2 id="dataset-sample-editor-title">{editingSample ? "Chỉnh sửa sample" : "Thêm sample"}</h2>
          <form className="dataset-editor-form" onSubmit={(event) => void saveSample(event)}>
            <label className="admin-report-filter-field">Text content
              <textarea rows={6} maxLength={20000} value={sampleForm.text_content} onChange={(event) => updateSampleField("text_content", event.currentTarget.value)} required />
            </label>
            <label className="admin-report-filter-field">Labeling status
              <select value={sampleForm.labeling_status} onChange={(event) => updateSampleField("labeling_status", event.currentTarget.value)}>
                <option value="LABELED">LABELED</option><option value="UNLABELED">UNLABELED</option>
                <option value="NEEDS_REVIEW">NEEDS_REVIEW</option><option value="INSUFFICIENT_INFORMATION">INSUFFICIENT_INFORMATION</option>
              </select>
            </label>
            {sampleForm.labeling_status === "LABELED" ? (
              <div className="dataset-form-grid">
                <label className="admin-report-filter-field">Category
                  <select required value={sampleForm.category_code} onChange={(event) => updateSampleField("category_code", event.currentTarget.value)}>
                    <option value="">Chọn category active</option>
                    {categories.map((item) => <option key={item.id} value={item.category_code}>{item.category_name} ({item.category_code})</option>)}
                  </select>
                </label>
                <label className="admin-report-filter-field">Split
                  <select required value={sampleForm.split} onChange={(event) => updateSampleField("split", event.currentTarget.value)}>
                    <option value="">Chọn split</option><option value="TRAIN">TRAIN</option><option value="VALIDATION">VALIDATION</option><option value="TEST">TEST</option>
                  </select>
                </label>
              </div>
            ) : <p className="dataset-readonly-note">Sample chưa gán nhãn không được gán Category hoặc Split.</p>}
            {!editingSample ? (
              <>
                <label className="admin-report-filter-field">Source type
                  <input value={sampleForm.source_type} onChange={(event) => updateSampleField("source_type", event.currentTarget.value)} maxLength={40} />
                </label>
                <div className="dataset-form-grid">
                  <label className="admin-report-filter-field">Source Report ID (optional)
                    <input value={sampleForm.source_report_id} onChange={(event) => updateSampleField("source_report_id", event.currentTarget.value)} />
                  </label>
                  <label className="admin-report-filter-field">Source Review ID (optional)
                    <input value={sampleForm.source_review_id} onChange={(event) => updateSampleField("source_review_id", event.currentTarget.value)} />
                  </label>
                </div>
              </>
            ) : <p className="dataset-readonly-note">Source provenance hiện có là read-only trong API PATCH sample.</p>}
            <label className="admin-report-filter-field">Label guideline version (optional)
              <input value={sampleForm.label_guideline_version} onChange={(event) => updateSampleField("label_guideline_version", event.currentTarget.value)} maxLength={40} />
            </label>
            {sampleFormError ? <Notification tone="error" title="Dữ liệu sample chưa hợp lệ" message={sampleFormError} /> : null}
            <div className="dataset-detail-actions">
              <button className="button button-secondary" type="button" disabled={sampleSaveBusy} onClick={() => setSampleEditorOpen(false)}>Hủy</button>
              <button className="button button-primary" type="submit" disabled={sampleSaveBusy || !csrfToken || !sampleForm.text_content.trim()}>
                {sampleSaveBusy ? "Đang lưu..." : "Lưu sample"}
              </button>
            </div>
          </form>
        </section>
      ) : null}

      {dataset.dataset_status === "READY" ? (
        <section className="admin-panel" aria-labelledby="dataset-freeze-title">
          <h2 id="dataset-freeze-title">Freeze và version</h2>
          <p>API hiện kết hợp hai thao tác: đóng băng parent READY và tạo một version con DRAFT trong cùng transaction.</p>
          <label className="admin-report-filter-field">Version mới
            <input value={versionLabel} onChange={(event) => setVersionLabel(event.currentTarget.value)} maxLength={60} />
          </label>
          <button className="button button-primary" type="button" disabled={!csrfToken || !versionLabel.trim() || versionBusy} onClick={() => setFreezeDialogOpen(true)}>
            Đóng băng &amp; tạo version mới
          </button>
        </section>
      ) : null}

      <ConfirmationDialog
        open={Boolean(deleteSample)}
        title="Xóa sample khỏi Dataset?"
        message={deleteSample ? "Sample “" + deleteSample.text_content.slice(0, 90) + "” sẽ bị xóa. Dataset sẽ quay về DRAFT và cần validate lại." : ""}
        confirmLabel="Xóa sample"
        danger
        busy={deleteBusy}
        onConfirm={() => void confirmDeleteSample()}
        onCancel={() => setDeleteSample(null)}
      />
      <ConfirmationDialog
        open={freezeDialogOpen}
        title="Đóng băng Dataset và tạo version?"
        message={"Dataset " + dataset.version_label + " sẽ trở thành FROZEN và bất biến. Backend sẽ tạo version " + versionLabel + " ở trạng thái DRAFT, sao chép samples trong cùng transaction."}
        confirmLabel="Đóng băng và tạo version"
        busy={versionBusy}
        onConfirm={() => void confirmFreezeAndVersion()}
        onCancel={() => setFreezeDialogOpen(false)}
      />
    </section>
  );
}
