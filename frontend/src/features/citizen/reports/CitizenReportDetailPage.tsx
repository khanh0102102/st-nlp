import { useEffect, useState } from "react";
import { Link, useParams } from "react-router";
import { ROUTE_PATHS } from "../../../app/routePaths";
import { isApiError } from "../../../shared/api/apiError";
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
import { CitizenAttachmentPreview } from "./CitizenAttachmentPreview";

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

export function CitizenReportDetailPage() {
  const { reportId } = useParams();
  const [reloadVersion, setReloadVersion] = useState(0);
  const [report, setReport] = useState<CitizenReport | null>(null);
  const [attachments, setAttachments] = useState<CitizenReportAttachment[]>([]);
  const [prediction, setPrediction] = useState<CitizenReportPrediction | null>(null);
  const [history, setHistory] = useState<CitizenReportHistoryEntry[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [predictionError, setPredictionError] = useState<string | null>(null);
  const [historyError, setHistoryError] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    if (!reportId) {
      setLoadError("Mã phản ánh không hợp lệ.");
      setIsLoading(false);
      return () => controller.abort();
    }
    const activeReportId: string = reportId;

    async function loadDetail(): Promise<void> {
      setIsLoading(true);
      setLoadError(null);
      setPredictionError(null);
      setHistoryError(null);
      setReport(null);
      setAttachments([]);
      setPrediction(null);
      setHistory([]);

      try {
        const [detailResult, predictionResult, historyResult] = await Promise.allSettled([
          citizenReportApi.getReport(activeReportId, controller.signal),
          citizenReportApi.getPrediction(activeReportId, controller.signal),
          citizenReportApi.getHistory(activeReportId, controller.signal)
        ]);
        if (controller.signal.aborted) return;

        if (detailResult.status === "rejected") {
          setLoadError(
            "Không thể tải chi tiết phản ánh. Phản ánh có thể không tồn tại hoặc bạn không có quyền truy cập."
          );
          return;
        }

        setReport(detailResult.value.data);
        setAttachments(detailResult.value.attachments);

        if (predictionResult.status === "fulfilled") {
          setPrediction(predictionResult.value.data);
        } else if (
          isApiError(predictionResult.reason) &&
          predictionResult.reason.status === 404
        ) {
          setPredictionError(
            "Chưa có bản ghi dự đoán AI được lưu cho phản ánh này. Hệ thống không hiển thị kết quả chưa được lưu."
          );
        } else {
          setPredictionError("Không thể tải kết quả AI lúc này. Vui lòng thử tải lại.");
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
  }, [reportId, reloadVersion]);

  function refresh(): void {
    setReloadVersion((current) => current + 1);
  }

  if (isLoading) return <LoadingState label="Đang tải chi tiết phản ánh..." />;

  if (loadError || !report) {
    return (
      <section className="citizen-detail-page">
        <ErrorState
          title="Không thể mở phản ánh"
          message={loadError ?? "Backend không trả về thông tin phản ánh."}
          onRetry={refresh}
        />
        <p className="citizen-detail-back">
          <Link className="text-link" to={ROUTE_PATHS.citizenReports}>
            Quay lại lịch sử phản ánh
          </Link>
        </p>
      </section>
    );
  }

  return (
    <section className="citizen-detail-page" aria-labelledby="citizen-detail-title">
      <div className="citizen-detail-breadcrumb">
        <Link className="text-link" to={ROUTE_PATHS.citizenReports}>
          Lịch sử phản ánh
        </Link>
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
          <button className="button button-secondary" type="button" onClick={refresh}>
            Làm mới dữ liệu
          </button>
        </div>
      </header>

      <section className="citizen-detail-card" aria-labelledby="report-content-title">
        <h2 id="report-content-title">Nội dung phản ánh</h2>
        <p className="citizen-report-content">{report.raw_content}</p>
        <div className="citizen-detail-field">
          <h3>Thời gian tạo</h3>
          <p>{formatDate(report.created_at)}</p>
        </div>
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
            <p className="citizen-detail-muted">
              Người gửi không cung cấp tọa độ cho phản ánh này.
            </p>
          </div>
        )}
      </section>

      <section className="citizen-detail-card" aria-labelledby="report-attachments-title">
        <h2 id="report-attachments-title">Ảnh minh chứng</h2>
        {attachments.length === 0 ? (
          <p className="citizen-detail-muted">
            Không có ảnh minh chứng đã tải lên thành công.
          </p>
        ) : (
          <ul className="citizen-attachment-list">
            {attachments.map((attachment) => (
              <CitizenAttachmentPreview
                key={attachment.id}
                reportId={report.id}
                attachment={attachment}
              />
            ))}
          </ul>
        )}
      </section>

      <section className="citizen-detail-card" aria-labelledby="report-ai-title">
        <h2 id="report-ai-title">Kết quả phân loại AI</h2>
        {predictionError ? (
          <div className="citizen-detail-inline-error">
            <p className="citizen-detail-muted" role="status">{predictionError}</p>
            <button className="button button-secondary" type="button" onClick={refresh}>
              Tải lại kết quả
            </button>
          </div>
        ) : prediction ? (
          <>
            <p className="citizen-ai-status" role="status">
              {inferenceStatus(prediction.inference_status)}
            </p>
            {prediction.predicted_category ? (
              <p>
                <strong>Danh mục AI đề xuất:</strong> {prediction.predicted_category.category_name}
              </p>
            ) : (
              <p className="citizen-detail-muted">
                Hiện chưa có danh mục AI hợp lệ được lưu cho phản ánh này.
              </p>
            )}
            {prediction.model_version ? (
              <p>
                <strong>Phiên bản mô hình:</strong> {prediction.model_version}
              </p>
            ) : null}
            <p className="citizen-detail-muted">
              Thời điểm dự đoán: {formatDate(prediction.created_at)}
            </p>
            {prediction.confidence_value !== null ? (
              <div className="citizen-detail-field">
                <h3>Điểm phân loại</h3>
                <p>
                  {new Intl.NumberFormat("vi-VN", {
                    maximumFractionDigits: 8
                  }).format(prediction.confidence_value)}
                </p>
                <p className="citizen-detail-muted">
                  {confidenceDescription(prediction.confidence_type)}
                </p>
              </div>
            ) : null}
            {prediction.needs_review ? (
              <p className="citizen-detail-muted">
                Kết quả này cần được cán bộ xem xét; đây chưa phải kết luận cuối cùng.
              </p>
            ) : null}
          </>
        ) : null}
      </section>

      <section className="citizen-detail-card" aria-labelledby="report-final-category-title">
        <h2 id="report-final-category-title">Danh mục đã được cán bộ xác nhận</h2>
        {report.final_category ? (
          <p>
            <strong>{report.final_category.category_name}</strong> ({report.final_category.category_code})
          </p>
        ) : (
          <p className="citizen-detail-muted">
            Chưa có danh mục cuối cùng được cán bộ xác nhận. Kết quả AI (nếu có) chỉ mang tính đề xuất.
          </p>
        )}
      </section>

      <section className="citizen-detail-card" aria-labelledby="report-timeline-title">
        <h2 id="report-timeline-title">Lịch sử xử lý</h2>
        {historyError ? (
          <ErrorState
            title="Lịch sử tạm thời không khả dụng"
            message={historyError}
            onRetry={refresh}
          />
        ) : history.length === 0 ? (
          <p className="citizen-detail-muted">
            Chưa có cập nhật nào được công bố cho phản ánh này.
          </p>
        ) : (
          <ol className="citizen-timeline">
            {history.map((event, index) => (
              <li
                className="citizen-timeline-item"
                key={event.action + "-" + event.timestamp + "-" + index}
              >
                <div className="citizen-timeline-marker" aria-hidden="true" />
                <div className="citizen-timeline-content">
                  <h3>{eventTitle(event)}</h3>
                  <time dateTime={event.timestamp ?? undefined}>
                    {formatDate(event.timestamp)}
                  </time>
                  {event.status ? (
                    <p>Trạng thái: {STATUS_LABELS[event.status] ?? event.status}</p>
                  ) : null}
                  {event.inference_status ? (
                    <p>{inferenceStatus(event.inference_status)}</p>
                  ) : null}
                  {event.review_action ? (
                    <p>{reviewActionLabel(event.review_action)}</p>
                  ) : null}
                  {event.category_code ? (
                    <p>Danh mục đã chọn: {event.category_code}</p>
                  ) : null}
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
