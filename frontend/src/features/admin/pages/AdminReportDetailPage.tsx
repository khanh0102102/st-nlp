import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { Link, useParams } from "react-router";
import { ROUTE_PATHS } from "../../../app/routePaths";
import { useAuth } from "../../auth/AuthContext";
import { ApiError, toErrorMessage } from "../../../shared/api/apiError";
import { ConfirmationDialog } from "../../../shared/components/ConfirmationDialog";
import { ErrorState } from "../../../shared/components/ErrorState";
import { LoadingState } from "../../../shared/components/LoadingState";
import { Notification } from "../../../shared/components/Notification";
import { adminApi } from "../adminApi";
import type {
  AdminReportCategory,
  AdminReportDetail,
  AdminReportHistoryEntry,
  AdminReportReview
} from "../adminTypes";
import { AdminReportAttachmentPreview } from "./AdminReportAttachmentPreview";

const STATUS_LABELS: Record<string, string> = {
  SUBMITTED: "Đã tiếp nhận",
  UNDER_REVIEW: "Đang xem xét",
  IN_PROGRESS: "Đang xử lý",
  RESOLVED: "Đã giải quyết",
  REJECTED: "Không được chấp nhận",
  CLOSED: "Đã đóng"
};

const INFERENCE_LABELS: Record<string, string> = {
  PENDING: "Đang xử lý",
  SUCCEEDED: "Thành công",
  INSUFFICIENT_INFORMATION: "Thiếu thông tin",
  INVALID_INPUT: "Dữ liệu không hợp lệ",
  INFERENCE_FAILED: "Thất bại"
};

function formatDate(value: string | null | undefined): string {
  if (!value) return "Chưa có thời gian";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat("vi-VN", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Asia/Ho_Chi_Minh"
  }).format(date);
}

function confidenceDescription(type: string | null): string {
  switch (type) {
    case "RAW_DECISION_SCORE":
      return "Điểm quyết định thô, không phải xác suất.";
    case "MODEL_PROBABILITY_UNCALIBRATED":
      return "Xác suất mô hình chưa hiệu chỉnh.";
    case "CALIBRATED_PROBABILITY":
      return "Xác suất đã hiệu chỉnh theo pipeline của mô hình.";
    default:
      return "Ý nghĩa điểm phụ thuộc loại confidence do Backend cung cấp.";
  }
}

function historyTitle(event: AdminReportHistoryEntry): string {
  if (event.action === "report.submitted") return "Phản ánh được tiếp nhận";
  if (event.action === "report.status.changed") return "Trạng thái xử lý được cập nhật";
  if (event.action === "report.reviewed") return "Cán bộ đã kiểm duyệt";
  return "Phản ánh được cập nhật";
}

function nextStatuses(current: string, isAdmin: boolean): string[] {
  switch (current) {
    case "SUBMITTED": return ["UNDER_REVIEW", "REJECTED"];
    case "UNDER_REVIEW": return ["IN_PROGRESS", "REJECTED"];
    case "IN_PROGRESS": return ["RESOLVED", "REJECTED"];
    case "RESOLVED": return isAdmin ? ["CLOSED", "IN_PROGRESS"] : ["CLOSED"];
    case "REJECTED": return ["CLOSED"];
    default: return [];
  }
}

function categoryLabel(category: AdminReportCategory | null): string {
  return category ? `${category.category_name} (${category.category_code})` : "Chưa có danh mục";
}

export function AdminReportDetailPage() {
  const { reportId } = useParams();
  const { user, csrfToken } = useAuth();
  const isAdmin = Boolean(user?.role_codes.includes("ADMIN"));
  const [reloadKey, setReloadKey] = useState(0);
  const [detail, setDetail] = useState<AdminReportDetail | null>(null);
  const [reviews, setReviews] = useState<AdminReportReview[]>([]);
  const [history, setHistory] = useState<AdminReportHistoryEntry[]>([]);
  const [categories, setCategories] = useState<AdminReportCategory[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [secondaryError, setSecondaryError] = useState<string | null>(null);
  const [selectedCategory, setSelectedCategory] = useState("");
  const [reviewNote, setReviewNote] = useState("");
  const [selectedStatus, setSelectedStatus] = useState("");
  const [isSavingReview, setIsSavingReview] = useState(false);
  const [isSavingStatus, setIsSavingStatus] = useState(false);
  const [confirmStatusOpen, setConfirmStatusOpen] = useState(false);
  const [notification, setNotification] = useState<{ tone: "success" | "error"; title: string; message: string } | null>(null);
  const reviewSubmitLockRef = useRef(false);
  const statusSubmitLockRef = useRef(false);

  const refresh = useCallback(() => {
    setReloadKey((current) => current + 1);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    if (!reportId) {
      setDetailError("Mã phản ánh không hợp lệ.");
      setIsLoading(false);
      return () => controller.abort();
    }

    const activeReportId = reportId;
    setIsLoading(true);
    setDetailError(null);
    setSecondaryError(null);
    setDetail(null);
    setReviews([]);
    setHistory([]);
    setCategories([]);

    void Promise.allSettled([
      adminApi.getReport(activeReportId, controller.signal),
      adminApi.getReportReviews(activeReportId, controller.signal),
      adminApi.getReportHistory(activeReportId, controller.signal),
      adminApi.getCategories(controller.signal)
    ]).then(([detailResult, reviewResult, historyResult, categoriesResult]) => {
      if (controller.signal.aborted) return;

      if (detailResult.status === "rejected") {
        setDetailError(isApiForbidden(detailResult.reason)
          ? "Tài khoản hiện tại không có quyền xem phản ánh này."
          : "Không thể mở phản ánh. Mã có thể không tồn tại hoặc API đang tạm thời không khả dụng.");
        return;
      }

      setDetail(detailResult.value);
      setSelectedCategory(
        detailResult.value.data.final_category?.category_code ??
        detailResult.value.predictions[0]?.predicted_category?.category_code ??
        ""
      );
      setSelectedStatus("");
      if (reviewResult.status === "fulfilled") {
        setReviews(reviewResult.value.data);
      } else {
        setSecondaryError("Lịch sử kiểm duyệt hiện chưa khả dụng.");
      }
      if (historyResult.status === "fulfilled") {
        setHistory(historyResult.value.data);
      } else {
        setSecondaryError("Lịch sử xử lý hiện chưa khả dụng.");
      }
      if (categoriesResult.status === "fulfilled") {
        setCategories(categoriesResult.value.data);
      } else {
        setSecondaryError("Danh mục hiện chưa khả dụng; không thể tạo kiểm duyệt mới.");
      }
    }).finally(() => {
      if (!controller.signal.aborted) setIsLoading(false);
    });

    return () => controller.abort();
  }, [reportId, reloadKey]);

  const availableTransitions = useMemo(() => (
    detail ? nextStatuses(detail.data.status, isAdmin) : []
  ), [detail, isAdmin]);

  if (isLoading) return <LoadingState label="Đang tải hồ sơ phản ánh..." />;

  if (detailError || !detail) {
    return (
      <section className="admin-page">
        <ErrorState
          title="Không thể mở phản ánh"
          message={detailError ?? "Backend không trả về hồ sơ phản ánh."}
          onRetry={refresh}
        />
        <Link className="button button-secondary" to={ROUTE_PATHS.adminReports}>
          Quay lại danh sách
        </Link>
      </section>
    );
  }

  const report = detail.data;
  const latestPrediction = detail.predictions[0] ?? null;

  async function submitReview(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (
      !reportId ||
      !csrfToken ||
      !latestPrediction ||
      !selectedCategory ||
      reviewSubmitLockRef.current
    ) return;

    reviewSubmitLockRef.current = true;
    setIsSavingReview(true);
    setNotification(null);
    try {
      await adminApi.createReview(reportId, {
        category_code: selectedCategory,
        prediction_id: latestPrediction.id,
        expected_latest_review_id: reviews.length > 0 ? reviews[reviews.length - 1].id : null,
        expected_final_category_id: report.final_category?.id ?? null,
        note: reviewNote.trim() || undefined
      }, csrfToken);
      setReviewNote("");
      setNotification({
        tone: "success",
        title: "Đã ghi nhận kiểm duyệt",
        message: "Review và danh mục cuối cùng đã được lưu trong cùng transaction. Lịch sử được làm mới."
      });
      refresh();
    } catch (error) {
      const isConflict = error instanceof ApiError && error.status === 409;
      setNotification({
        tone: "error",
        title: isConflict ? "Phản ánh vừa được cập nhật" : "Không thể lưu kiểm duyệt",
        message: isConflict
          ? "Một cán bộ khác đã đánh giá phản ánh này. Hệ thống đang tải lại review mới nhất; hãy kiểm tra lịch sử trước khi gửi lại."
          : error instanceof ApiError && error.status === 403
            ? "Backend từ chối thao tác với tài khoản hiện tại."
            : toErrorMessage(error)
      });
      if (isConflict) refresh();
    } finally {
      reviewSubmitLockRef.current = false;
      setIsSavingReview(false);
    }
  }

  async function confirmStatusChange(): Promise<void> {
    if (!reportId || !csrfToken || !selectedStatus || statusSubmitLockRef.current) return;
    statusSubmitLockRef.current = true;
    setIsSavingStatus(true);
    setNotification(null);
    try {
      await adminApi.changeReportStatus(reportId, selectedStatus, report.status, csrfToken);
      setNotification({
        tone: "success",
        title: "Đã cập nhật trạng thái",
        message: `Trạng thái mới: ${STATUS_LABELS[selectedStatus] ?? selectedStatus}.`
      });
      setConfirmStatusOpen(false);
      refresh();
    } catch (error) {
      const isConflict = error instanceof ApiError && error.status === 409;
      setNotification({
        tone: "error",
        title: isConflict ? "Trạng thái đã thay đổi" : "Không thể chuyển trạng thái",
        message: isConflict
          ? "Một người dùng khác đã cập nhật trạng thái trước thao tác này. Hệ thống đang tải lại trạng thái mới nhất."
          : error instanceof ApiError && error.status === 403
            ? "Backend từ chối quyền thực hiện chuyển trạng thái này."
            : toErrorMessage(error)
      });
      if (isConflict) {
        setConfirmStatusOpen(false);
        refresh();
      }
    } finally {
      statusSubmitLockRef.current = false;
      setIsSavingStatus(false);
    }
  }

  return (
    <section className="admin-page" aria-labelledby="admin-report-detail-title">
      <div className="admin-report-breadcrumb">
        <Link to={ROUTE_PATHS.adminReports}>Quản lý phản ánh</Link>
        <span aria-hidden="true">/</span>
        <span>Chi tiết hồ sơ</span>
      </div>

      <header className="admin-page-heading">
        <div>
          <p className="eyebrow">ADMIN PORTAL / REPORT DETAIL</p>
          <h1 id="admin-report-detail-title">Chi tiết phản ánh</h1>
          <p className="admin-report-id">Mã phản ánh: {report.id}</p>
          <div className="admin-report-detail-status">
            <span className={"admin-report-state admin-report-state-" + report.status.toLowerCase()}>
              {STATUS_LABELS[report.status] ?? report.status}
            </span>
            <time dateTime={report.submitted_at}>Gửi lúc {formatDate(report.submitted_at)}</time>
          </div>
        </div>
        <div className="admin-report-detail-heading-actions">
          <button className="button button-secondary" type="button" onClick={refresh}>
            Làm mới
          </button>
          <Link className="button button-secondary" to={ROUTE_PATHS.adminReports}>
            Quay lại danh sách
          </Link>
        </div>
      </header>

      {notification ? (
        <Notification
          tone={notification.tone}
          title={notification.title}
          message={notification.message}
          onDismiss={() => setNotification(null)}
        />
      ) : null}
      {secondaryError ? (
        <Notification
          tone="error"
          title="Một phần thông tin chưa tải được"
          message={secondaryError}
        />
      ) : null}

      <section className="admin-panel" aria-labelledby="admin-original-content-title">
        <div className="admin-panel-heading">
          <div>
            <p className="eyebrow">IMMUTABLE SOURCE</p>
            <h2 id="admin-original-content-title">Nội dung gốc phản ánh</h2>
          </div>
          <span className="admin-readonly-label">Chỉ đọc</span>
        </div>
        <pre className="admin-report-raw-content" aria-label="Nội dung gốc chỉ đọc">
          {report.raw_content}
        </pre>
        <div className="admin-report-information-grid">
          <InfoField label="Mã tài khoản người gửi" value={report.user_id} />
          <InfoField label="Thời gian tạo" value={formatDate(report.created_at)} />
          <InfoField label="Địa chỉ" value={report.address ?? "Chưa cung cấp"} />
          <InfoField
            label="Tọa độ WGS84"
            value={report.latitude !== null && report.longitude !== null
              ? `${report.latitude}, ${report.longitude}`
              : "Chưa có tọa độ"}
          />
          <InfoField
            label="Danh mục cuối cùng"
            value={categoryLabel(report.final_category)}
          />
          <InfoField
            label="Trạng thái kiểm duyệt"
            value={reviews.length > 0 ? "Đã có human review" : "Chưa có human review"}
          />
        </div>
      </section>

      <section className="admin-panel" aria-labelledby="admin-attachment-title">
        <div className="admin-panel-heading">
          <div>
            <p className="eyebrow">PRIVATE EVIDENCE</p>
            <h2 id="admin-attachment-title">Ảnh minh chứng</h2>
          </div>
        </div>
        {detail.attachments.length === 0 ? (
          <p className="admin-report-muted">Không có attachment trong hồ sơ.</p>
        ) : (
          <ul className="admin-report-attachment-list">
            {detail.attachments.map((attachment) => (
              <AdminReportAttachmentPreview
                key={attachment.id}
                reportId={report.id}
                attachment={attachment}
              />
            ))}
          </ul>
        )}
      </section>

      <section className="admin-panel" aria-labelledby="admin-prediction-title">
        <div className="admin-panel-heading">
          <div>
            <p className="eyebrow">AI INFERENCE HISTORY</p>
            <h2 id="admin-prediction-title">Lịch sử dự đoán AI</h2>
          </div>
          <span className="admin-live-label">{detail.predictions.length} bản ghi</span>
        </div>
        {detail.predictions.length === 0 ? (
          <p className="admin-report-muted">Backend chưa có prediction được lưu cho phản ánh này.</p>
        ) : (
          <div className="admin-report-record-list">
            {detail.predictions.map((prediction) => (
              <article className="admin-report-record" key={prediction.id}>
                <div className="admin-report-record-heading">
                  <strong>{INFERENCE_LABELS[prediction.inference_status] ?? prediction.inference_status}</strong>
                  <time dateTime={prediction.created_at}>{formatDate(prediction.created_at)}</time>
                </div>
                <InfoField
                  label="Danh mục AI đề xuất"
                  value={categoryLabel(prediction.predicted_category)}
                />
                <InfoField label="Phiên bản mô hình" value={prediction.model_version ?? "Chưa xác định"} />
                <InfoField
                  label="Phiên bản tiền xử lý"
                  value={prediction.preprocessing_version ?? "Chưa xác định"}
                />
                {prediction.confidence_value !== null ? (
                  <div className="admin-report-confidence">
                    <strong>Confidence:</strong>{" "}
                    {new Intl.NumberFormat("vi-VN", { maximumFractionDigits: 8 }).format(prediction.confidence_value)}
                    <p>{confidenceDescription(prediction.confidence_type)}</p>
                  </div>
                ) : (
                  <p className="admin-report-muted">Không có confidence được lưu.</p>
                )}
                <p className="admin-report-muted">
                  {prediction.needs_review ? "AI yêu cầu cán bộ xem xét." : "Prediction không đánh dấu cần review."}
                </p>
              </article>
            ))}
          </div>
        )}
      </section>

      <section className="admin-panel" aria-labelledby="admin-review-title">
        <div className="admin-panel-heading">
          <div>
            <p className="eyebrow">HUMAN REVIEW</p>
            <h2 id="admin-review-title">Lịch sử kiểm duyệt</h2>
          </div>
          <span className="admin-live-label">{reviews.length} lượt review</span>
        </div>
        {reviews.length === 0 ? (
          <p className="admin-report-muted">Chưa có lượt kiểm duyệt nào được lưu.</p>
        ) : (
          <div className="admin-report-record-list">
            {reviews.map((review) => (
              <article className="admin-report-record" key={review.id}>
                <div className="admin-report-record-heading">
                  <strong>{review.action_code === "CONFIRMED" ? "Xác nhận dự đoán" : "Điều chỉnh danh mục"}</strong>
                  <time dateTime={review.reviewed_at}>{formatDate(review.reviewed_at)}</time>
                </div>
                <InfoField label="Người kiểm duyệt" value={review.reviewer ?? "Không xác định"} />
                <InfoField
                  label="Kết quả đánh giá"
                  value={review.action_code === "CONFIRMED" ? "Xác nhận nhãn AI" : "Điều chỉnh nhãn AI"}
                />
                <InfoField label="Danh mục trước đánh giá" value={categoryLabel(review.previous_category)} />
                <InfoField label="Danh mục đã chọn" value={categoryLabel(review.selected_category)} />
                {(() => {
                  const reviewedPrediction = detail.predictions.find(
                    (prediction) => prediction.id === review.prediction_id
                  );
                  return reviewedPrediction ? (
                    <InfoField
                      label="Prediction được đánh giá"
                      value={`${INFERENCE_LABELS[reviewedPrediction.inference_status] ?? reviewedPrediction.inference_status} · ${categoryLabel(reviewedPrediction.predicted_category)}`}
                    />
                  ) : null;
                })()}
                {review.note ? (
                  <div className="admin-report-review-note">
                    <strong>Ghi chú nội bộ:</strong>
                    <p>{review.note}</p>
                  </div>
                ) : null}
              </article>
            ))}
          </div>
        )}
      </section>

      <section className="admin-panel" aria-labelledby="admin-history-title">
        <div className="admin-panel-heading">
          <div>
            <p className="eyebrow">AUDIT TIMELINE</p>
            <h2 id="admin-history-title">Lịch sử xử lý</h2>
          </div>
        </div>
        {history.length === 0 ? (
          <p className="admin-report-muted">Chưa có sự kiện xử lý được ghi nhận trong audit timeline.</p>
        ) : (
          <ol className="admin-report-timeline">
            {history.map((event, index) => (
              <li key={event.action + "-" + event.timestamp + "-" + index}>
                <strong>{historyTitle(event)}</strong>
                <time dateTime={event.timestamp ?? undefined}>{formatDate(event.timestamp)}</time>
                {event.status ? <p>Trạng thái: {STATUS_LABELS[event.status] ?? event.status}</p> : null}
                {event.inference_status ? <p>AI: {INFERENCE_LABELS[event.inference_status] ?? event.inference_status}</p> : null}
                {event.review_action ? <p>Thao tác review: {event.review_action}</p> : null}
                {event.category_code ? <p>Danh mục đã chọn: {event.category_code}</p> : null}
              </li>
            ))}
          </ol>
        )}
      </section>

      <div className="admin-report-actions-grid">
        <section className="admin-panel" aria-labelledby="admin-create-review-title">
          <h2 id="admin-create-review-title">Ghi nhận human review</h2>
          {!latestPrediction ? (
            <p className="admin-report-muted">Chưa có prediction record. Backend chưa cho phép tạo review khi chưa có bản ghi dự đoán.</p>
          ) : (
            <form className="admin-report-action-form" onSubmit={(event) => void submitReview(event)}>
              <label className="admin-report-filter-field">
                <span>Danh mục cán bộ xác nhận</span>
                <select
                  aria-label="Danh mục cán bộ xác nhận"
                  value={selectedCategory}
                  onChange={(event) => setSelectedCategory(event.currentTarget.value)}
                  required
                  disabled={categories.length === 0}
                >
                  <option value="">Chọn danh mục</option>
                  {categories.map((category) => (
                    <option key={category.id} value={category.category_code}>
                      {category.category_name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="admin-report-filter-field">
                <span>Ghi chú nội bộ (không công khai trên Citizen Portal)</span>
                <textarea
                  value={reviewNote}
                  onChange={(event) => setReviewNote(event.currentTarget.value)}
                  maxLength={2000}
                  rows={3}
                  placeholder="Nhập ghi chú kiểm duyệt nếu cần..."
                />
              </label>
              <button
                className="button button-primary"
                type="submit"
                disabled={isSavingReview || !csrfToken || !selectedCategory || categories.length === 0}
              >
                {isSavingReview ? "Đang lưu..." : "Lưu kết quả kiểm duyệt"}
              </button>
            </form>
          )}
        </section>

        <section className="admin-panel" aria-labelledby="admin-change-status-title">
          <h2 id="admin-change-status-title">Chuyển trạng thái xử lý</h2>
          {availableTransitions.length === 0 ? (
            <p className="admin-report-muted">Trạng thái hiện tại không còn transition hợp lệ.</p>
          ) : (
            <div className="admin-report-action-form">
              <label className="admin-report-filter-field">
                <span>Trạng thái tiếp theo</span>
                <select
                  aria-label="Trạng thái tiếp theo"
                  value={selectedStatus}
                  onChange={(event) => setSelectedStatus(event.currentTarget.value)}
                >
                  <option value="">Chọn trạng thái</option>
                  {availableTransitions.map((status) => (
                    <option key={status} value={status}>{STATUS_LABELS[status] ?? status}</option>
                  ))}
                </select>
              </label>
              <button
                className="button button-primary"
                type="button"
                disabled={!selectedStatus || !csrfToken || isSavingStatus}
                onClick={() => setConfirmStatusOpen(true)}
              >
                Tiếp tục
              </button>
            </div>
          )}
        </section>
      </div>

      <ConfirmationDialog
        open={confirmStatusOpen}
        title="Xác nhận chuyển trạng thái"
        message={`Bạn đang chuyển hồ sơ sang trạng thái “${STATUS_LABELS[selectedStatus] ?? selectedStatus}”. Backend sẽ kiểm tra lại transition và quyền của tài khoản.`}
        confirmLabel={isSavingStatus ? "Đang cập nhật..." : "Xác nhận chuyển"}
        cancelLabel="Hủy"
        busy={isSavingStatus}
        onConfirm={() => void confirmStatusChange()}
        onCancel={() => setConfirmStatusOpen(false)}
      />
    </section>
  );
}

function InfoField({ label, value }: { label: string; value: string }) {
  return (
    <div className="admin-report-info-field">
      <span>{label}</span>
      <strong>{value}</strong>
    </div>
  );
}

function isApiForbidden(error: unknown): boolean {
  return error instanceof ApiError && error.status === 403;
}
