import { useEffect, useState } from "react";
import { Link, useParams } from "react-router";
import { ROUTE_PATHS } from "../../../app/routePaths";
import { ErrorState } from "../../../shared/components/ErrorState";
import { LoadingState } from "../../../shared/components/LoadingState";
import { citizenReportApi } from "./reportApi";
import type {
  CitizenReport,
  CitizenReportAttachment,
  CitizenReportHistoryEntry,
  CitizenReportPrediction
} from "./reportTypes";
import { CitizenLocationPicker } from "./location/CitizenLocationPicker";

const STATUS_LABELS: Record<string, string> = {
  SUBMITTED: "Đã tiếp nhận",
  UNDER_REVIEW: "Đang được xem xét",
  IN_PROGRESS: "Đang xử lý",
  RESOLVED: "Đã xử lý",
  REJECTED: "Không được chấp nhận",
  CLOSED: "Đã đóng"
};

function formatDate(value: string | null): string {
  if (!value) return "Chưa có thời gian";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat("vi-VN", {
    dateStyle: "medium",
    timeStyle: "short"
  }).format(date);
}

function formatBytes(size: number): string {
  return size >= 1024 * 1024
    ? (size / (1024 * 1024)).toFixed(2) + " MiB"
    : (size / 1024).toFixed(1) + " KiB";
}

function inferenceStatus(status: string): string {
  switch (status) {
    case "PENDING": return "AI đang xử lý";
    case "SUCCEEDED": return "AI đã phân loại thành công";
    case "INSUFFICIENT_INFORMATION": return "Nội dung chưa đủ thông tin để phân loại";
    case "INVALID_INPUT": return "Nội dung không hợp lệ đối với bộ phân loại";
    case "INFERENCE_FAILED": return "AI chưa thể hoàn tất phân loại";
    default: return "Trạng thái AI: " + status;
  }
}

function confidenceDescription(type: string | null): string {
  switch (type) {
    case "RAW_DECISION_SCORE":
      return "Điểm quyết định thô của mô hình, không phải xác suất.";
    case "MODEL_PROBABILITY_UNCALIBRATED":
      return "Xác suất mô hình chưa hiệu chỉnh; không phải xác suất đã được kiểm chứng.";
    case "CALIBRATED_PROBABILITY":
      return "Xác suất đã hiệu chỉnh theo pipeline của mô hình; không thay thế kết luận của cán bộ.";
    default:
      return "Giá trị do Backend cung cấp; ý nghĩa phụ thuộc loại confidence.";
  }
}

function eventTitle(event: CitizenReportHistoryEntry): string {
  switch (event.action) {
    case "report.submitted": return "Phản ánh đã được tiếp nhận";
    case "report.status.changed": return "Trạng thái phản ánh được cập nhật";
    case "report.reviewed": return "Cán bộ đã xem xét phân loại";
    default: return "Phản ánh được cập nhật";
  }
}

function reviewActionLabel(action: string | null): string {
  if (action === "CONFIRMED") return "Cán bộ xác nhận danh mục AI đề xuất";
  if (action === "CORRECTED") return "Cán bộ điều chỉnh danh mục";
  return "Đã có thao tác kiểm duyệt";
}

function triggerDownload(blob: Blob, filename: string): void {
  const objectUrl = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = objectUrl;
  anchor.download = filename;
  anchor.rel = "noopener";
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
}

export function CitizenReportDetailPage() {
  const { reportId } = useParams();
  const [report, setReport] = useState<CitizenReport | null>(null);
  const [attachments, setAttachments] = useState<CitizenReportAttachment[]>([]);
  const [prediction, setPrediction] = useState<CitizenReportPrediction | null>(null);
  const [history, setHistory] = useState<CitizenReportHistoryEntry[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [predictionError, setPredictionError] = useState<string | null>(null);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [downloading, setDownloading] = useState<Record<string, boolean>>({});
  const [downloadErrors, setDownloadErrors] = useState<Record<string, string>>({});

  useEffect(() => {
    const controller = new AbortController();
    if (!reportId) {
      setLoadError("Mã phản ánh không hợp lệ.");
      setIsLoading(false);
      return () => controller.abort();
    }
    // Capture the route parameter after the guard so it remains narrowed
    // inside the asynchronous loader closure.
    const activeReportId: string = reportId;

    async function loadDetail(): Promise<void> {
      setIsLoading(true);
      setLoadError(null);
      setPredictionError(null);
      setHistoryError(null);
      try {
        const [detailResult, predictionResult, historyResult] = await Promise.allSettled([
          citizenReportApi.getReport(activeReportId, controller.signal),
          citizenReportApi.getPrediction(activeReportId, controller.signal),
          citizenReportApi.getHistory(activeReportId, controller.signal)
        ]);
        if (controller.signal.aborted) return;

        if (detailResult.status === "rejected") {
          setLoadError("Không thể tải chi tiết phản ánh. Phản ánh có thể không tồn tại hoặc bạn không có quyền truy cập.");
          return;
        }
        setReport(detailResult.value.data);
        setAttachments(detailResult.value.attachments);

        if (predictionResult.status === "fulfilled") {
          setPrediction(predictionResult.value.data);
        } else {
          setPredictionError("Chưa tải được kết quả AI. Nội dung phản ánh vẫn được giữ nguyên.");
        }

        if (historyResult.status === "fulfilled") {
          setHistory(historyResult.value.data);
        } else {
          setHistoryError("Lịch sử cập nhật hiện chưa khả dụng. Vui lòng thử tải lại.");
        }
      } finally {
        if (!controller.signal.aborted) setIsLoading(false);
      }
    }

    void loadDetail();
    return () => controller.abort();
  }, [reportId]);

  async function handleDownload(attachment: CitizenReportAttachment): Promise<void> {
    if (!reportId || downloading[attachment.id]) return;
    setDownloading((current) => ({ ...current, [attachment.id]: true }));
    setDownloadErrors((current) => ({ ...current, [attachment.id]: "" }));
    try {
      const blob = await citizenReportApi.downloadAttachment(reportId, attachment.id);
      triggerDownload(blob, attachment.filename);
    } catch {
      setDownloadErrors((current) => ({
        ...current,
        [attachment.id]: "Không thể tải ảnh minh chứng. Vui lòng thử lại."
      }));
    } finally {
      setDownloading((current) => ({ ...current, [attachment.id]: false }));
    }
  }

  if (isLoading) return <LoadingState label="Đang tải chi tiết phản ánh..." />;
  if (loadError || !report) {
    return (
      <section className="citizen-detail-page">
        <ErrorState
          title="Không thể mở phản ánh"
          message={loadError ?? "Backend không trả về thông tin phản ánh."}
        />
        <p className="citizen-detail-back">
          <Link className="text-link" to={ROUTE_PATHS.citizenReports}>Quay lại lịch sử phản ánh</Link>
        </p>
      </section>
    );
  }

  return (
    <section className="citizen-detail-page" aria-labelledby="citizen-detail-title">
      <div className="citizen-detail-breadcrumb">
        <Link className="text-link" to={ROUTE_PATHS.citizenReports}>Lịch sử phản ánh</Link>
        <span aria-hidden="true">/</span>
        <span>Chi tiết</span>
      </div>

      <header className="citizen-content-heading">
        <p className="eyebrow">CITIZEN PORTAL</p>
        <h1 id="citizen-detail-title">Chi tiết phản ánh</h1>
        <p className="citizen-detail-id">Mã phản ánh: {report.id}</p>
        <div className="citizen-detail-status-row">
          <span className={"citizen-report-status citizen-report-status-" + report.status.toLowerCase()}>
            {STATUS_LABELS[report.status] ?? report.status}
          </span>
          <time dateTime={report.submitted_at}>Gửi lúc {formatDate(report.submitted_at)}</time>
        </div>
      </header>

      <section className="citizen-detail-card" aria-labelledby="report-content-title">
        <h2 id="report-content-title">Nội dung phản ánh</h2>
        <p className="citizen-report-content">{report.raw_content}</p>
        {report.address ? (
          <div className="citizen-detail-field">
            <h3>Địa chỉ người gửi cung cấp</h3>
            <p>{report.address}</p>
          </div>
        ) : null}
        {report.latitude !== null && report.longitude !== null ? (
          <div className="citizen-detail-field">
            <h3>Vị trí phản ánh</h3>
            <p className="citizen-detail-coordinates">
              WGS84 · Vĩ độ: {report.latitude} · Kinh độ: {report.longitude}
            </p>
            <CitizenLocationPicker
              value={{ latitude: report.latitude, longitude: report.longitude }}
              onChange={() => undefined}
              readOnly
            />
          </div>
        ) : (
          <div className="citizen-detail-field">
            <h3>Vị trí phản ánh</h3>
            <p className="citizen-detail-muted">Người gửi không cung cấp tọa độ cho phản ánh này.</p>
          </div>
        )}
      </section>

      <section className="citizen-detail-card" aria-labelledby="report-attachments-title">
        <h2 id="report-attachments-title">Ảnh minh chứng</h2>
        {attachments.length === 0 ? (
          <p className="citizen-detail-muted">Không có ảnh minh chứng đã tải lên thành công.</p>
        ) : (
          <ul className="citizen-attachment-list">
            {attachments.map((attachment) => (
              <li className="citizen-attachment-item" key={attachment.id}>
                <div>
                  <strong>{attachment.filename}</strong>
                  <span>{attachment.mime_type} · {formatBytes(attachment.size_bytes)}</span>
                  <time dateTime={attachment.created_at}>Tải lên {formatDate(attachment.created_at)}</time>
                  {downloadErrors[attachment.id] ? (
                    <small role="alert">{downloadErrors[attachment.id]}</small>
                  ) : null}
                </div>
                <button
                  className="button button-secondary"
                  type="button"
                  disabled={Boolean(downloading[attachment.id])}
                  onClick={() => void handleDownload(attachment)}
                >
                  {downloading[attachment.id] ? "Đang tải..." : "Tải ảnh"}
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="citizen-detail-card" aria-labelledby="report-ai-title">
        <h2 id="report-ai-title">Kết quả phân loại AI</h2>
        {predictionError ? (
          <p className="citizen-detail-muted" role="status">{predictionError}</p>
        ) : prediction ? (
          <>
            <p className="citizen-ai-status" role="status">{inferenceStatus(prediction.inference_status)}</p>
            {prediction.predicted_category ? (
              <p><strong>Danh mục AI đề xuất:</strong> {prediction.predicted_category.category_name}</p>
            ) : (
              <p className="citizen-detail-muted">Hiện chưa có danh mục AI hợp lệ được lưu cho phản ánh này.</p>
            )}
            {prediction.confidence_value !== null ? (
              <div className="citizen-detail-field">
                <h3>Điểm phân loại</h3>
                <p>
                  {new Intl.NumberFormat("vi-VN", { maximumFractionDigits: 8 }).format(prediction.confidence_value)}
                </p>
                <p className="citizen-detail-muted">{confidenceDescription(prediction.confidence_type)}</p>
              </div>
            ) : null}
            {prediction.needs_review ? (
              <p className="citizen-detail-muted">Kết quả này cần được cán bộ xem xét; đây chưa phải kết luận cuối cùng.</p>
            ) : null}
          </>
        ) : null}
      </section>

      <section className="citizen-detail-card" aria-labelledby="report-final-category-title">
        <h2 id="report-final-category-title">Danh mục đã được cán bộ xác nhận</h2>
        {report.final_category ? (
          <p><strong>{report.final_category.category_name}</strong> ({report.final_category.category_code})</p>
        ) : (
          <p className="citizen-detail-muted">Chưa có danh mục cuối cùng được cán bộ xác nhận. Kết quả AI (nếu có) chỉ mang tính đề xuất.</p>
        )}
      </section>

      <section className="citizen-detail-card" aria-labelledby="report-timeline-title">
        <h2 id="report-timeline-title">Lịch sử xử lý</h2>
        {historyError ? (
          <ErrorState title="Lịch sử tạm thời không khả dụng" message={historyError} />
        ) : history.length === 0 ? (
          <p className="citizen-detail-muted">Chưa có cập nhật nào được công bố cho phản ánh này.</p>
        ) : (
          <ol className="citizen-timeline">
            {history.map((event, index) => (
              <li className="citizen-timeline-item" key={event.action + "-" + event.timestamp + "-" + index}>
                <div className="citizen-timeline-marker" aria-hidden="true" />
                <div className="citizen-timeline-content">
                  <h3>{eventTitle(event)}</h3>
                  <time dateTime={event.timestamp ?? undefined}>{formatDate(event.timestamp)}</time>
                  {event.status ? (
                    <p>Trạng thái: {STATUS_LABELS[event.status] ?? event.status}</p>
                  ) : null}
                  {event.inference_status ? (
                    <p>{inferenceStatus(event.inference_status)}</p>
                  ) : null}
                  {event.review_action ? <p>{reviewActionLabel(event.review_action)}</p> : null}
                  {event.category_code ? <p>Danh mục đã chọn: {event.category_code}</p> : null}
                </div>
              </li>
            ))}
          </ol>
        )}
      </section>

      <div className="citizen-detail-footer">
        <Link className="button button-secondary" to={ROUTE_PATHS.citizenReports}>
          Quay lại lịch sử
        </Link>
      </div>
    </section>
  );
}
