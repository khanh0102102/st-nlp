import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent } from "react";
import { ROUTE_PATHS } from "../../../app/routePaths";
import { useAuth } from "../../auth/AuthContext";
import { ApiError, toErrorMessage } from "../../../shared/api/apiError";
import { ErrorState } from "../../../shared/components/ErrorState";
import { LoadingState } from "../../../shared/components/LoadingState";
import { Notification } from "../../../shared/components/Notification";
import { adminApi } from "../adminApi";
import type {
  AdminDatasetCsvImportReceipt,
  AdminDatasetCsvPreview,
  AdminDatasetCsvError,
  AdminDatasetSummary
} from "../adminTypes";
import "./AdminDatasetImportPage.css";

const ALLOWED_DATASET_STATUSES = new Set(["DRAFT", "READY", "VALIDATING"]);

function formatBytes(value: number): string {
  if (value < 1024) return `${value} B`;
  return `${(value / 1024 / 1024).toFixed(1)} MiB`;
}

function formatDate(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat("vi-VN", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Asia/Ho_Chi_Minh"
  }).format(date);
}

function structuredCsvErrors(error: unknown): AdminDatasetCsvError[] {
  if (!(error instanceof ApiError) || typeof error.details !== "object" || error.details === null) {
    return [];
  }
  const values = (error.details as { errors?: unknown }).errors;
  return Array.isArray(values) ? values as AdminDatasetCsvError[] : [];
}

function datasetLabel(dataset: AdminDatasetSummary): string {
  return `${dataset.dataset_name} · ${dataset.version_label} · ${dataset.dataset_status} · ${dataset.sample_count.toLocaleString("vi-VN")} mẫu`;
}

function apiErrorMessage(error: unknown): string {
  if (
    error instanceof ApiError &&
    typeof error.details === "object" &&
    error.details !== null &&
    "message" in error.details &&
    typeof error.details.message === "string"
  ) {
    return error.details.message;
  }
  if (error instanceof ApiError && error.status === 403) {
    return "Tài khoản chưa được cấp quyền dataset.manage. Hãy liên hệ quản trị hệ thống để được cấp quyền.";
  }
  if (error instanceof ApiError && error.status === 401) {
    return "Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.";
  }
  return toErrorMessage(error);
}

export function AdminDatasetImportPage() {
  const { csrfToken } = useAuth();
  const [datasets, setDatasets] = useState<AdminDatasetSummary[]>([]);
  const [isLoadingDatasets, setIsLoadingDatasets] = useState(true);
  const [datasetsError, setDatasetsError] = useState<string | null>(null);
  const [accessDenied, setAccessDenied] = useState(false);
  const accessDeniedRef = useRef(false);
  const [selectedDatasetId, setSelectedDatasetId] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<AdminDatasetCsvPreview | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [importError, setImportError] = useState<string | null>(null);
  const [serverErrors, setServerErrors] = useState<AdminDatasetCsvError[]>([]);
  const [receipt, setReceipt] = useState<AdminDatasetCsvImportReceipt | null>(null);
  const [isPreviewing, setIsPreviewing] = useState(false);
  const [isImporting, setIsImporting] = useState(false);
  const [limits, setLimits] = useState<{ max_file_bytes: number; max_rows: number } | null>(null);

  const selectableDatasets = useMemo(
    () => datasets.filter((dataset) => ALLOWED_DATASET_STATUSES.has(dataset.dataset_status)),
    [datasets]
  );
  const selectedDataset = selectableDatasets.find(
    (dataset) => dataset.id === selectedDatasetId
  ) ?? null;

  const denyDatasetAccess = useCallback((): void => {
    accessDeniedRef.current = true;
    setAccessDenied(true);
    setDatasets([]);
    setSelectedDatasetId("");
    setFile(null);
    setPreview(null);
    setReceipt(null);
    setServerErrors([]);
    setPreviewError(null);
    setImportError(null);
  }, []);

  const loadDatasets = useCallback(async (signal?: AbortSignal): Promise<void> => {
    setIsLoadingDatasets(true);
    setDatasetsError(null);
    try {
      const response = await adminApi.listDatasets(1, 100, signal);
      if (signal?.aborted || accessDeniedRef.current) return;
      setDatasets(response.data);
    } catch (error) {
      if (!signal?.aborted) {
        setDatasetsError(apiErrorMessage(error));
        if (error instanceof ApiError && error.status === 403) denyDatasetAccess();
      }
    } finally {
      if (!signal?.aborted) setIsLoadingDatasets(false);
    }
  }, [denyDatasetAccess]);

  const retryDatasetAccess = useCallback(async (): Promise<void> => {
    accessDeniedRef.current = false;
    setAccessDenied(false);
    setDatasetsError(null);
    await loadDatasets();
  }, [loadDatasets]);

  useEffect(() => {
    const controller = new AbortController();
    void loadDatasets(controller.signal);
    return () => controller.abort();
  }, [loadDatasets]);

  function resetPreview(): void {
    setPreview(null);
    setPreviewError(null);
    setImportError(null);
    setServerErrors([]);
    setReceipt(null);
  }

  function handleDatasetChange(value: string): void {
    if (accessDeniedRef.current) return;
    setSelectedDatasetId(value);
    resetPreview();
  }

  function handleFileChange(event: ChangeEvent<HTMLInputElement>): void {
    if (accessDeniedRef.current) return;
    const nextFile = event.currentTarget.files?.[0] ?? null;
    resetPreview();
    if (nextFile && !nextFile.name.toLocaleLowerCase("en-US").endsWith(".csv")) {
      setFile(null);
      setPreviewError("Chỉ chọn file có phần mở rộng .csv.");
      event.currentTarget.value = "";
      return;
    }
    setFile(nextFile);
  }

  async function handlePreview(): Promise<void> {
    if (!selectedDataset || !file || isPreviewing || isImporting || accessDeniedRef.current) return;
    setIsPreviewing(true);
    setPreviewError(null);
    setImportError(null);
    setServerErrors([]);
    setReceipt(null);
    setPreview(null);
    try {
      const response = await adminApi.previewDatasetCsvImport(selectedDataset.id, file, csrfToken ?? "");
      setPreview(response.data);
      setReceipt(response.data.already_imported ? response.data.existing_import ?? null : null);
      setLimits({
        max_file_bytes: response.meta.max_file_bytes,
        max_rows: response.meta.max_rows
      });
    } catch (error) {
      setPreviewError(apiErrorMessage(error));
      setServerErrors(structuredCsvErrors(error));
      if (error instanceof ApiError && error.status === 403) denyDatasetAccess();
    } finally {
      setIsPreviewing(false);
    }
  }

  async function handleImport(): Promise<void> {
    if (
      !selectedDataset ||
      !file ||
      !preview?.can_import ||
      !preview.preview_token ||
      isImporting ||
      isPreviewing ||
      accessDeniedRef.current
    ) return;

    setIsImporting(true);
    setImportError(null);
    setServerErrors([]);
    try {
      const response = await adminApi.importDatasetCsv(
        selectedDataset.id,
        file,
        preview.preview_token,
        csrfToken ?? ""
      );
      setReceipt(response.data.import);
      setPreview(null);
      setFile(null);
      const input = document.getElementById("dataset-csv-file") as HTMLInputElement | null;
      if (input) input.value = "";
      await loadDatasets();
    } catch (error) {
      setImportError(apiErrorMessage(error));
      setServerErrors(structuredCsvErrors(error));
      if (error instanceof ApiError && error.status === 403) denyDatasetAccess();
    } finally {
      setIsImporting(false);
    }
  }

  const previewHeaders = preview?.preview_rows[0]
    ? Object.keys(preview.preview_rows[0]).filter((key) => key !== "line_number")
    : [];

  if (accessDenied) {
    return (
      <section className="admin-page admin-dataset-import-page">
        <ErrorState
          title="Không có quyền quản lý Dataset"
          message="Backend đã từ chối quyền dataset.manage. Dataset, preview và import receipt đã được ẩn. Hãy kiểm tra quyền được cấp rồi thử tải lại."
          onRetry={() => void retryDatasetAccess()}
        />
      </section>
    );
  }

  return (
    <section className="admin-page admin-dataset-import-page" aria-labelledby="dataset-import-title">
      <header className="admin-page-heading">
        <div>
          <p className="eyebrow">ADMIN PORTAL / DATA MANAGEMENT</p>
          <h1 id="dataset-import-title">Nhập Dataset từ CSV</h1>
          <p>
            Chọn Dataset, xem trước và kiểm tra từng dòng. Dữ liệu chỉ được ghi sau khi
            bạn xác nhận import.
          </p>
        </div>
        <button
          className="button button-secondary"
          type="button"
          disabled={isLoadingDatasets}
          onClick={() => void loadDatasets()}
        >
          Làm mới danh sách
        </button>
      </header>

      {datasetsError ? (
        <ErrorState
          title="Không thể tải Dataset"
          message={datasetsError}
          onRetry={() => void loadDatasets()}
        />
      ) : null}

      {isLoadingDatasets ? <LoadingState label="Đang tải danh sách Dataset..." /> : null}

      {!isLoadingDatasets && !datasetsError ? (
        <section className="admin-panel" aria-labelledby="dataset-import-source-heading">
          <div className="admin-panel-heading">
            <div>
              <p className="eyebrow">IMPORT SOURCE</p>
              <h2 id="dataset-import-source-heading">1. Chọn Dataset và file CSV</h2>
            </div>
          </div>

          <div className="dataset-import-form-grid">
            <label className="admin-report-filter-field">
              Dataset đích
              <select
                value={selectedDatasetId}
                onChange={(event) => handleDatasetChange(event.currentTarget.value)}
                disabled={isPreviewing || isImporting}
              >
                <option value="">Chọn Dataset...</option>
                {selectableDatasets.map((dataset) => (
                  <option key={dataset.id} value={dataset.id}>
                    {datasetLabel(dataset)}
                  </option>
                ))}
              </select>
            </label>

            <label className="admin-report-filter-field">
              File CSV (UTF-8)
              <input
                id="dataset-csv-file"
                type="file"
                accept=".csv,text/csv"
                onChange={handleFileChange}
                disabled={isPreviewing || isImporting}
              />
            </label>
          </div>

          <p className="dataset-import-help">
            File được đọc giới hạn trong request để preview/import, không được lưu vào public
            storage. Dataset FROZEN/ARCHIVED không cho phép ghi thêm mẫu.
            {limits ? ` Giới hạn hiện tại: ${formatBytes(limits.max_file_bytes)} và ${limits.max_rows.toLocaleString("vi-VN")} dòng.` : ""}
          </p>

          {selectableDatasets.length === 0 ? (
            <Notification
              tone="info"
              title="Chưa có Dataset có thể nhận dữ liệu"
              message="Hãy tạo Dataset ở trạng thái DRAFT hoặc chuyển một Dataset hợp lệ sang READY trước khi import."
            />
          ) : null}

          {file ? (
            <p className="dataset-import-selected-file">
              Đã chọn: <strong>{file.name}</strong> · {formatBytes(file.size)}
              <span> Chưa upload; nhấn “Xem trước và kiểm tra” để gửi file tới Backend.</span>
            </p>
          ) : null}

          {previewError ? (
            <Notification
              tone="error"
              title="Không thể xem trước CSV"
              message={previewError}
            />
          ) : null}
          {serverErrors.length > 0 && !preview ? (
            <div className="dataset-import-errors" role="alert">
              <h3>Lỗi cấu trúc file ({serverErrors.length})</h3>
              <ErrorList errors={serverErrors} truncated={false} />
            </div>
          ) : null}

          <div className="admin-report-filter-actions">
            <button
              className="button button-primary"
              type="button"
              disabled={!selectedDataset || !file || !csrfToken || isPreviewing || isImporting}
              onClick={() => void handlePreview()}
            >
              {isPreviewing ? "Đang kiểm tra..." : "Xem trước và kiểm tra"}
            </button>
            <button
              className="button button-secondary"
              type="button"
              disabled={!file || isPreviewing || isImporting}
              onClick={() => {
                setFile(null);
                resetPreview();
                const input = document.getElementById("dataset-csv-file") as HTMLInputElement | null;
                if (input) input.value = "";
              }}
            >
              Xóa file
            </button>
          </div>
        </section>
      ) : null}

      {preview ? (
        <section className="admin-panel" aria-labelledby="dataset-import-preview-heading">
          <div className="admin-panel-heading">
            <div>
              <p className="eyebrow">SERVER VALIDATION</p>
              <h2 id="dataset-import-preview-heading">2. Kết quả preview và validation</h2>
            </div>
            <span className={preview.can_import ? "dataset-import-status is-valid" : "dataset-import-status is-invalid"}>
              {preview.can_import ? "Sẵn sàng import" : "Không thể import"}
            </span>
          </div>

          <div className="dataset-import-metrics" aria-label="Kết quả kiểm tra CSV">
            <div><span>Tổng dòng</span><strong>{preview.total_rows.toLocaleString("vi-VN")}</strong></div>
            <div><span>Hợp lệ</span><strong>{preview.valid_rows.toLocaleString("vi-VN")}</strong></div>
            <div><span>Bị từ chối</span><strong>{preview.rejected_rows.toLocaleString("vi-VN")}</strong></div>
            <div><span>Encoding</span><strong>{preview.encoding}</strong></div>
          </div>

          <dl className="dataset-import-metadata">
            <div><dt>Dataset version</dt><dd>{preview.dataset_version}</dd></div>
            <div><dt>File SHA-256</dt><dd><code>{preview.file_sha256}</code></dd></div>
            <div><dt>Idempotency key</dt><dd><code>{preview.idempotency_key}</code></dd></div>
          </dl>

          {preview.preview_rows.length > 0 ? (
            <div className="dataset-import-table-wrap">
              <h3>Preview tối đa 20 dòng</h3>
              <table className="dataset-import-table">
                <thead>
                  <tr>
                    <th>Dòng</th>
                    {previewHeaders.map((header) => <th key={header}>{header}</th>)}
                  </tr>
                </thead>
                <tbody>
                  {preview.preview_rows.map((row, index) => (
                    <tr key={String(row.line_number ?? index)}>
                      <td>{row.line_number}</td>
                      {previewHeaders.map((header) => (
                        <td key={header}>{String(row[header] ?? "—")}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}

          {preview.already_imported ? (
            <Notification
              tone="info"
              title="File này đã được import trước đó"
              message="Hệ thống trả lại import receipt cũ theo Dataset + SHA-256. Không có sample mới nào được ghi."
            />
          ) : preview.error_count > 0 ? (
            <div className="dataset-import-errors" role="alert">
              <h3>Lỗi validation ({preview.error_count.toLocaleString("vi-VN")})</h3>
              <ErrorList errors={preview.errors} truncated={preview.errors_truncated} />
            </div>
          ) : (
            <Notification
              tone="success"
              title="Validation thành công"
              message="Không phát hiện lỗi theo CSV contract và validation nguồn hiện có. Đây không phải xác nhận license hoặc phê duyệt sử dụng dữ liệu."
            />
          )}

          <p className="dataset-import-warning">
            Preview không ghi DatasetSample. Khi xác nhận, Backend phân tích lại file,
            kiểm tra token preview, khóa Dataset và chạy validation lần cuối trong transaction.
            Mọi lỗi sẽ rollback toàn bộ import.
          </p>
        </section>
      ) : null}

      {preview && preview.can_import ? (
        <section className="admin-panel" aria-labelledby="dataset-import-confirm-heading">
          <div className="admin-panel-heading">
            <div>
              <p className="eyebrow">EXPLICIT CONFIRMATION</p>
              <h2 id="dataset-import-confirm-heading">3. Xác nhận ghi dữ liệu</h2>
            </div>
          </div>
          <p>
            Bạn sắp thêm {preview.valid_rows.toLocaleString("vi-VN")} mẫu vào
            Dataset {preview.dataset_version}. Dataset sẽ trở về trạng thái DRAFT
            và cần validation lại trước khi freeze.
          </p>
          {importError ? (
            <Notification tone="error" title="Import chưa thành công" message={importError} />
          ) : null}
          {serverErrors.length > 0 ? (
            <ErrorList errors={serverErrors} truncated={false} />
          ) : null}
          <button
            className="button button-primary"
            type="button"
            disabled={isImporting || isPreviewing || !file || !csrfToken}
            onClick={() => void handleImport()}
          >
            {isImporting ? "Đang import theo transaction..." : "Xác nhận import"}
          </button>
        </section>
      ) : null}

      {receipt ? (
        <section className="admin-panel" aria-labelledby="dataset-import-receipt-heading">
          <div className="admin-panel-heading">
            <div>
              <p className="eyebrow">IMPORT RECEIPT</p>
              <h2 id="dataset-import-receipt-heading">4. Kết quả import</h2>
            </div>
            <span className="dataset-import-status is-valid">Đã commit</span>
          </div>
          <Notification
            tone="success"
            title="Đã import thành công"
            message={`${receipt.imported_sample_count.toLocaleString("vi-VN")} mẫu đã được thêm trong một transaction. Import receipt đã được lưu trong provenance_summary.csv_imports.`}
          />
          <dl className="dataset-import-metadata">
            <div><dt>Import ID</dt><dd><code>{receipt.import_id}</code></dd></div>
            <div><dt>Người import</dt><dd><code>{receipt.imported_by}</code></dd></div>
            <div><dt>Thời gian</dt><dd>{formatDate(receipt.imported_at)}</dd></div>
            <div><dt>SHA-256 file</dt><dd><code>{receipt.file_sha256}</code></dd></div>
            <div><dt>Idempotency key</dt><dd><code>{receipt.idempotency_key}</code></dd></div>
            <div><dt>Tên file</dt><dd>{receipt.filename}</dd></div>
            <div><dt>Dataset version</dt><dd>{receipt.dataset_version}</dd></div>
            <div><dt>Tổng số dòng</dt><dd>{receipt.total_rows.toLocaleString("vi-VN")}</dd></div>
            <div><dt>Số mẫu đã thêm</dt><dd>{receipt.imported_sample_count.toLocaleString("vi-VN")}</dd></div>
            <div><dt>Validation result</dt><dd>{receipt.validation_result}</dd></div>
            <div><dt>Import result</dt><dd>{receipt.result}</dd></div>
          </dl>
          <p className="dataset-import-warning">
            Import thành công chỉ xác nhận file vượt qua các kiểm tra kỹ thuật đã triển khai.
            Hệ thống không tự xác nhận license, consent, anonymization hoặc quyền tái sử dụng nguồn.
          </p>
          <a className="button button-primary" href={ROUTE_PATHS.adminDatasets + "/" + encodeURIComponent(receipt.dataset_id)}>
            Mở Dataset đã cập nhật để xem samples và thống kê
          </a>
        </section>
      ) : null}
    </section>
  );
}

function ErrorList({
  errors,
  truncated
}: {
  errors: AdminDatasetCsvError[];
  truncated: boolean;
}) {
  return (
    <>
      <div className="dataset-import-table-wrap">
        <table className="dataset-import-table">
          <thead>
            <tr><th>Dòng</th><th>Cột</th><th>Mã lỗi</th><th>Chi tiết</th></tr>
          </thead>
          <tbody>
            {errors.map((error, index) => (
              <tr key={`${error.line_number ?? "file"}-${error.code}-${index}`}>
                <td>{error.line_number ?? "File"}</td>
                <td>{error.column ?? "—"}</td>
                <td><code>{error.code}</code></td>
                <td>{error.message}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {truncated ? <p>Danh sách lỗi đã được giới hạn; API trả thêm số lượng lỗi tổng.</p> : null}
    </>
  );
}
