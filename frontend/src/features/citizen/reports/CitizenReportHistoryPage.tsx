import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router";
import { ROUTE_PATHS } from "../../../app/routePaths";
import { ErrorState } from "../../../shared/components/ErrorState";
import { EmptyState } from "../../../shared/components/EmptyState";
import { LoadingState } from "../../../shared/components/LoadingState";
import { citizenReportApi } from "./reportApi";
import type { CitizenReport, CitizenReportListResponse } from "./reportTypes";

const PAGE_SIZE_OPTIONS = [10, 20, 50];

const STATUS_LABELS: Record<string, string> = {
  SUBMITTED: "Đã tiếp nhận",
  UNDER_REVIEW: "Đang được xem xét",
  IN_PROGRESS: "Đang xử lý",
  RESOLVED: "Đã xử lý",
  REJECTED: "Không được chấp nhận",
  CLOSED: "Đã đóng"
};

function formatDate(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat("vi-VN", {
    dateStyle: "medium",
    timeStyle: "short"
  }).format(date);
}

function reportSummary(report: CitizenReport): string {
  const normalized = report.raw_content.replace(/\\s+/g, " ").trim();
  return normalized.length > 180 ? normalized.slice(0, 177) + "…" : normalized;
}

function reportLocation(report: CitizenReport): string {
  if (report.address) return report.address;
  if (report.latitude !== null && report.longitude !== null) {
    return `WGS84 · ${report.latitude}, ${report.longitude}`;
  }
  return "Chưa cung cấp vị trí";
}

function predictionStatusLabel(status: string | null | undefined): string {
  switch (status) {
    case "PENDING": return "AI đang xử lý";
    case "SUCCEEDED": return "AI đã phân loại thành công";
    case "INSUFFICIENT_INFORMATION": return "AI chưa đủ thông tin";
    case "INVALID_INPUT": return "Nội dung không hợp lệ với bộ phân loại";
    case "INFERENCE_FAILED": return "AI chưa thể hoàn tất phân loại";
    default: return status ? "Trạng thái AI: " + status : "Chưa có bản ghi prediction";
  }
}

export function CitizenReportHistoryPage() {
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [reloadVersion, setReloadVersion] = useState(0);
  const [response, setResponse] = useState<CitizenReportListResponse | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const loadReports = useCallback(async (signal: AbortSignal) => {
    setIsLoading(true);
    setLoadError(null);
    try {
      const result = await citizenReportApi.listReports(page, pageSize, signal);
      if (!signal.aborted) setResponse(result);
    } catch {
      if (!signal.aborted) {
        setLoadError("Không thể tải lịch sử phản ánh. Vui lòng kiểm tra kết nối và thử lại.");
      }
    } finally {
      if (!signal.aborted) setIsLoading(false);
    }
  }, [page, pageSize]);

  useEffect(() => {
    const controller = new AbortController();
    void loadReports(controller.signal);
    return () => controller.abort();
  }, [loadReports, reloadVersion]);

  const reports = response?.data ?? [];
  const total = response?.meta.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));

  function refresh(): void {
    setReloadVersion((current) => current + 1);
  }

  return (
    <section className="citizen-history-page" aria-labelledby="citizen-history-title">
      <header className="citizen-content-heading">
        <p className="eyebrow">CITIZEN PORTAL</p>
        <h1 id="citizen-history-title">Lịch sử phản ánh</h1>
        <p>Theo dõi những phản ánh bạn đã gửi, trạng thái xử lý và kết quả phân loại được công bố.</p>
        <div className="citizen-content-actions">
          <button
            className="button button-secondary"
            type="button"
            disabled={isLoading}
            onClick={refresh}
          >
            Làm mới
          </button>
          <Link className="button button-primary" to={ROUTE_PATHS.citizenReportNew}>
            Gửi phản ánh mới
          </Link>
        </div>
      </header>

      {isLoading ? <LoadingState label="Đang tải lịch sử phản ánh..." /> : null}
      {!isLoading && loadError ? (
        <ErrorState
          title="Không thể tải lịch sử"
          message={loadError}
          onRetry={refresh}
        />
      ) : null}

      {!isLoading && !loadError && total === 0 ? (
        <EmptyState
          title="Bạn chưa gửi phản ánh nào"
          message="Khi gửi phản ánh, thông tin sẽ xuất hiện tại đây để bạn tiện theo dõi."
          action={
            <Link className="button button-primary" to={ROUTE_PATHS.citizenReportNew}>
              Tạo phản ánh đầu tiên
            </Link>
          }
        />
      ) : null}

      {!isLoading && !loadError && total > 0 ? (
        <>
          <div className="citizen-history-toolbar">
            <div className="citizen-history-meta" aria-live="polite">
              Có {total.toLocaleString("vi-VN")} phản ánh
            </div>
            <label className="citizen-page-size-control">
              Số phản ánh mỗi trang
              <select
                aria-label="Số phản ánh mỗi trang"
                value={pageSize}
                onChange={(event) => {
                  setPage(1);
                  setPageSize(Number(event.target.value));
                }}
              >
                {PAGE_SIZE_OPTIONS.map((option) => (
                  <option key={option} value={option}>{option}</option>
                ))}
              </select>
            </label>
          </div>

          <ul className="citizen-report-list">
            {reports.map((report) => (
              <li className="citizen-report-list-item" key={report.id}>
                <Link
                  className="citizen-report-list-link"
                  to={ROUTE_PATHS.citizenReportDetail(report.id)}
                >
                  <div className="citizen-report-list-topline">
                    <span className="citizen-report-id">Mã phản ánh: {report.id}</span>
                    <time dateTime={report.submitted_at}>{formatDate(report.submitted_at)}</time>
                  </div>
                  <p className="citizen-report-summary">{reportSummary(report)}</p>
                  <p className="citizen-report-location">{reportLocation(report)}</p>
                  <p className="citizen-report-prediction-status">
                    AI: {predictionStatusLabel(report.latest_prediction_status)}
                  </p>
                  <div className="citizen-report-list-bottomline">
                    <span className={"citizen-report-status citizen-report-status-" + report.status.toLowerCase()}>
                      {STATUS_LABELS[report.status] ?? report.status}
                    </span>
                    <span className="citizen-report-category">
                      {report.final_category
                        ? "Đã xác nhận: " + report.final_category.category_name
                        : "Chưa được cán bộ xác nhận danh mục"}
                    </span>
                    <span className="citizen-report-open">Xem chi tiết <span aria-hidden="true">→</span></span>
                  </div>
                </Link>
              </li>
            ))}
          </ul>

          <nav className="citizen-pagination" aria-label="Phân trang lịch sử phản ánh">
            <button
              className="button button-secondary"
              type="button"
              disabled={page <= 1 || isLoading}
              onClick={() => setPage((current) => Math.max(1, current - 1))}
            >
              Trang trước
            </button>
            <span aria-live="polite">Trang {response?.meta.page ?? page} / {totalPages}</span>
            <button
              className="button button-secondary"
              type="button"
              disabled={page >= totalPages || isLoading}
              onClick={() => setPage((current) => Math.min(totalPages, current + 1))}
            >
              Trang sau
            </button>
          </nav>
        </>
      ) : null}
    </section>
  );
}
