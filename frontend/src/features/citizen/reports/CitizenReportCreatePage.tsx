import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from "react";
import { Link } from "react-router";
import { ROUTE_PATHS } from "../../../app/routePaths";
import { useAuth } from "../../auth/AuthContext";
import { isApiError, toErrorMessage } from "../../../shared/api/apiError";
import { ErrorState } from "../../../shared/components/ErrorState";
import { SuccessState } from "../../../shared/components/SuccessState";
import { citizenReportApi } from "./reportApi";
import type {
  CitizenReport,
  CitizenReportAttachment,
  CitizenReportPrediction,
  CreateCitizenReportRequest
} from "./reportTypes";
import { CitizenLocationPicker } from "./location/CitizenLocationPicker";
import {
  hasSupportedCoordinatePrecision,
  isValidWgs84Coordinates,
  type Wgs84Coordinates
} from "./location/coordinates";

const MAX_CONTENT_CODE_POINTS = 20_000;
const MAX_ADDRESS_CODE_POINTS = 2_000;
const MAX_FILE_BYTES = 10 * 1024 * 1024;
const MAX_FILES_PER_REPORT = 5;

const MIME_BY_EXTENSION: Record<string, string> = {
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp"
};

type AttachmentStatus = "selected" | "uploading" | "uploaded" | "failed" | "unknown";

interface SelectedAttachment {
  id: string;
  file: File;
  previewUrl: string;
  status: AttachmentStatus;
  message?: string;
  serverFilename?: string;
}

interface SubmissionResult {
  report: CitizenReport;
  prediction: CitizenReportPrediction;
  auditEventRecorded: boolean;
  locationVerification: "not_provided" | "verified" | "mismatch" | "unavailable";
}

interface FieldErrors {
  rawContent?: string;
  address?: string;
  coordinates?: string;
}

function codePointLength(value: string): number {
  return Array.from(value).length;
}

export function validateReportInput(
  rawContent: string,
  address: string,
  latitude: string,
  longitude: string
): FieldErrors {
  const errors: FieldErrors = {};
  if (!rawContent.trim()) {
    errors.rawContent = "Vui lòng nhập nội dung phản ánh.";
  } else if (codePointLength(rawContent) > MAX_CONTENT_CODE_POINTS) {
    errors.rawContent = `Nội dung không được vượt quá ${MAX_CONTENT_CODE_POINTS.toLocaleString("vi-VN")} ký tự.`;
  }

  if (codePointLength(address) > MAX_ADDRESS_CODE_POINTS) {
    errors.address = `Thông tin địa điểm không được vượt quá ${MAX_ADDRESS_CODE_POINTS.toLocaleString("vi-VN")} ký tự.`;
  }

  const hasLatitude = latitude.trim() !== "";
  const hasLongitude = longitude.trim() !== "";
  if (hasLatitude !== hasLongitude) {
    errors.coordinates = "Vui lòng nhập cả vĩ độ và kinh độ, hoặc để trống cả hai.";
  } else if (hasLatitude && hasLongitude) {
    const lat = Number(latitude);
    const lon = Number(longitude);
    if (
      !Number.isFinite(lat) ||
      !Number.isFinite(lon) ||
      !isValidWgs84Coordinates(lat, lon)
    ) {
      errors.coordinates = "Tọa độ WGS84 không hợp lệ. Vĩ độ từ -90 đến 90, kinh độ từ -180 đến 180.";
    } else if (
      !hasSupportedCoordinatePrecision(lat) ||
      !hasSupportedCoordinatePrecision(lon)
    ) {
      errors.coordinates = "Backend lưu tọa độ tối đa 6 chữ số thập phân. Vui lòng giảm độ chính xác trước khi gửi.";
    }
  }

  return errors;
}

function parseWgs84Coordinates(
  latitude: string,
  longitude: string
): Wgs84Coordinates | null {
  if (!latitude.trim() || !longitude.trim()) return null;
  const lat = Number(latitude);
  const lon = Number(longitude);
  return isValidWgs84Coordinates(lat, lon)
    ? { latitude: lat, longitude: lon }
    : null;
}

function locationVerificationLabel(
  status: SubmissionResult["locationVerification"]
): string {
  switch (status) {
    case "verified":
      return "Vị trí đã được xác minh bằng API chi tiết phản ánh.";
    case "mismatch":
      return "Cảnh báo: tọa độ API chi tiết trả về khác tọa độ đã gửi. Hãy kiểm tra lại vị trí đã lưu.";
    case "unavailable":
      return "Chưa xác minh lại được tọa độ từ API chi tiết. Thông tin bên dưới là response tạo phản ánh.";
    case "not_provided":
      return "Phản ánh này không gửi tọa độ.";
  }
}

function expectedMimeType(file: File): string | null {
  const extension = file.name.toLowerCase().match(/\.[^.]+$/)?.[0];
  if (!extension) return null;
  const mimeType = MIME_BY_EXTENSION[extension];
  if (!mimeType) return null;
  if (file.type && file.type !== mimeType) return null;
  return mimeType;
}

export function validateSelectedFile(file: File): string | null {
  if (file.size <= 0) return "Ảnh không được để trống.";
  if (file.size > MAX_FILE_BYTES) return "Mỗi ảnh không được vượt quá 10 MiB.";
  if (!expectedMimeType(file)) {
    return "Chỉ chấp nhận ảnh JPEG, PNG hoặc WebP có phần mở rộng phù hợp.";
  }
  return null;
}

function formatFileSize(size: number): string {
  return size >= 1024 * 1024
    ? `${(size / (1024 * 1024)).toFixed(2)} MiB`
    : `${(size / 1024).toFixed(1)} KiB`;
}

function normalizeStoredFilename(file: File): string {
  const basename = file.name.replace(/\\/g, "/").split("/").pop() ?? file.name;
  return basename.replace(/[^A-Za-z0-9._-]/g, "_");
}

function isAmbiguousWriteError(error: unknown): boolean {
  if (!isApiError(error)) return true;
  return (
    error.status === 0 ||
    error.status === 408 ||
    error.status >= 500 ||
    error.code === "INVALID_RESPONSE_FORMAT"
  );
}

function errorMessage(error: unknown): string {
  if (isApiError(error) && Array.isArray(error.details)) {
    const messages = error.details.flatMap((detail) => {
      if (typeof detail !== "object" || detail === null || !("msg" in detail)) return [];
      const message = (detail as { msg?: unknown }).msg;
      return typeof message === "string" ? [message.replace(/^Value error,\s*/i, "")] : [];
    });
    if (messages.length) return messages.join(" ");
  }
  return toErrorMessage(error);
}

function inferenceStatusLabel(status: string): string {
  switch (status) {
    case "PENDING":
      return "AI đang xử lý";
    case "SUCCEEDED":
      return "AI đã phân loại thành công";
    case "INSUFFICIENT_INFORMATION":
      return "Nội dung chưa đủ thông tin để phân loại";
    case "INVALID_INPUT":
      return "Nội dung không hợp lệ đối với bộ phân loại";
    case "INFERENCE_FAILED":
      return "AI chưa thể hoàn tất phân loại";
    default:
      return `Trạng thái AI: ${status}`;
  }
}

function confidenceTypeLabel(type: string | null): string {
  switch (type) {
    case "RAW_DECISION_SCORE":
      return "điểm quyết định thô, không phải xác suất";
    case "MODEL_PROBABILITY_UNCALIBRATED":
      return "xác suất mô hình chưa hiệu chỉnh";
    case "CALIBRATED_PROBABILITY":
      return "xác suất đã hiệu chỉnh";
    default:
      return type ?? "chưa có thông tin loại điểm";
  }
}

function statusLabel(status: AttachmentStatus): string {
  switch (status) {
    case "selected": return "Chưa tải lên";
    case "uploading": return "Đang tải lên";
    case "uploaded": return "Đã tải lên";
    case "failed": return "Tải lên thất bại";
    case "unknown": return "Chưa xác minh";
  }
}

export function CitizenReportCreatePage() {
  const { csrfToken } = useAuth();
  const [rawContent, setRawContent] = useState("");
  const [address, setAddress] = useState("");
  const [latitude, setLatitude] = useState("");
  const [longitude, setLongitude] = useState("");
  const [attachments, setAttachments] = useState<SelectedAttachment[]>([]);
  const attachmentsRef = useRef<SelectedAttachment[]>([]);
  const submitLock = useRef(false);
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [fileError, setFileError] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submissionUncertain, setSubmissionUncertain] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [result, setResult] = useState<SubmissionResult | null>(null);
  const [resultNotice, setResultNotice] = useState<string | null>(null);

  useEffect(() => () => {
    for (const item of attachmentsRef.current) {
      URL.revokeObjectURL(item.previewUrl);
    }
  }, []);

  function replaceAttachments(next: SelectedAttachment[]): void {
    const retained = new Set(next.map((item) => item.id));
    for (const item of attachmentsRef.current) {
      if (!retained.has(item.id)) URL.revokeObjectURL(item.previewUrl);
    }
    attachmentsRef.current = next;
    setAttachments(next);
  }

  function updateAttachment(id: string, patch: Partial<SelectedAttachment>): void {
    const next = attachmentsRef.current.map((item) =>
      item.id === id ? { ...item, ...patch } : item
    );
    attachmentsRef.current = next;
    setAttachments(next);
  }

  function handleFileChange(event: ChangeEvent<HTMLInputElement>): void {
    const files = Array.from(event.target.files ?? []);
    event.target.value = "";
    setFileError(null);
    if (attachmentsRef.current.length + files.length > MAX_FILES_PER_REPORT) {
      setFileError("Mỗi phản ánh chỉ được đính kèm tối đa 5 ảnh.");
      return;
    }

    const invalid = files.find((file) => validateSelectedFile(file));
    if (invalid) {
      setFileError(`${invalid.name}: ${validateSelectedFile(invalid)}`);
      return;
    }

    const added = files.map((file) => ({
      id: crypto.randomUUID(),
      file,
      previewUrl: URL.createObjectURL(file),
      status: "selected" as const
    }));
    const next = [...attachmentsRef.current, ...added];
    attachmentsRef.current = next;
    setAttachments(next);
  }

  function removeAttachment(id: string): void {
    const item = attachmentsRef.current.find((candidate) => candidate.id === id);
    if (!item || item.status === "uploading") return;
    replaceAttachments(attachmentsRef.current.filter((candidate) => candidate.id !== id));
  }

  async function uploadSelectedFiles(
    reportId: string,
    selected: SelectedAttachment[]
  ): Promise<void> {
    let baselineIds = new Set<string>();
    let baselineAvailable = false;
    try {
      const detail = await citizenReportApi.getReport(reportId);
      baselineIds = new Set(detail.attachments.map((item) => item.id));
      baselineAvailable = true;
    } catch {
      // Upload still proceeds. A later GET is required before claiming an
      // ambiguous upload succeeded.
    }

    for (const item of selected) {
      updateAttachment(item.id, { status: "uploading", message: undefined });
      try {
        const uploaded = await citizenReportApi.uploadAttachment(
          reportId,
          item.file,
          csrfToken as string
        );
        baselineIds.add(uploaded.data.id);
        updateAttachment(item.id, {
          status: "uploaded",
          serverFilename: uploaded.data.filename,
          message: uploaded.meta.audit_event_recorded
            ? undefined
            : "Ảnh đã lưu nhưng audit event chưa được xác nhận."
        });
        continue;
      } catch (error) {
        if (!isAmbiguousWriteError(error)) {
          updateAttachment(item.id, {
            status: "failed",
            message: errorMessage(error)
          });
          continue;
        }

        let reconciled: CitizenReportAttachment | undefined;
        if (baselineAvailable) {
          try {
            const detail = await citizenReportApi.getReport(reportId);
            const matches = detail.attachments.filter((attachment) =>
              !baselineIds.has(attachment.id) &&
              attachment.filename === normalizeStoredFilename(item.file) &&
              attachment.mime_type === expectedMimeType(item.file) &&
              attachment.size_bytes === item.file.size
            );
            if (matches.length === 1) reconciled = matches[0];
          } catch {
            // A failed read-back cannot prove whether the upload was stored.
          }
        }

        if (reconciled) {
          baselineIds.add(reconciled.id);
          updateAttachment(item.id, {
            status: "uploaded",
            serverFilename: reconciled.filename,
            message: "Đã xác minh ảnh được lưu bằng API chi tiết phản ánh."
          });
        } else {
          updateAttachment(item.id, {
            status: "unknown",
            message: "Không xác minh được kết quả upload. Ảnh có thể đã được lưu; hệ thống không tự gửi lại."
          });
          break;
        }
      }
    }

    const latest = attachmentsRef.current;
    if (latest.some((item) => item.status === "failed")) {
      setResultNotice("Phản ánh đã được lưu. Một hoặc nhiều ảnh tải lên thất bại; bạn có thể kiểm tra trạng thái từng ảnh bên dưới.");
    } else if (latest.some((item) => item.status === "unknown")) {
      setResultNotice("Phản ánh đã được lưu. Có ảnh chưa xác minh được kết quả upload; không gửi lại ảnh đó để tránh tạo bản trùng.");
    }
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (submitLock.current || result || submissionUncertain) return;
    setSubmitError(null);
    setResultNotice(null);
    const errors = validateReportInput(rawContent, address, latitude, longitude);
    setFieldErrors(errors);
    if (Object.keys(errors).length > 0) return;

    if (!csrfToken) {
      setSubmitError("Phiên bảo mật chưa sẵn sàng. Vui lòng tải lại trang sau khi đăng nhập.");
      return;
    }

    const payload: CreateCitizenReportRequest = {
      raw_content: rawContent,
      address: address.trim() || null,
      latitude: latitude.trim() ? Number(latitude) : null,
      longitude: longitude.trim() ? Number(longitude) : null
    };

    submitLock.current = true;
    setIsSubmitting(true);
    try {
      const created = await citizenReportApi.createReport(payload, csrfToken);
      if (!created?.data?.id || !created?.meta?.prediction) {
        setSubmissionUncertain(true);
        setSubmitError("Máy chủ đã phản hồi nhưng thiếu thông tin xác nhận. Phản ánh có thể đã được lưu; không gửi lại để tránh tạo bản trùng.");
        return;
      }

      let reportForDisplay = created.data;
      let locationVerification: SubmissionResult["locationVerification"] = "not_provided";
      if (payload.latitude !== null && payload.longitude !== null) {
        locationVerification = "unavailable";
        try {
          const persisted = await citizenReportApi.getReport(created.data.id);
          reportForDisplay = persisted.data;
          locationVerification =
            persisted.data.latitude === payload.latitude &&
            persisted.data.longitude === payload.longitude
              ? "verified"
              : "mismatch";
        } catch {
          // Report creation is already committed. A read-back failure must not
          // turn a successful POST into a retryable submission error.
        }
      }

      setResult({
        report: reportForDisplay,
        prediction: created.meta.prediction,
        auditEventRecorded: created.meta.audit_event_recorded,
        locationVerification
      });

      const notices: string[] = [];
      if (!created.meta.audit_event_recorded) {
        notices.push("Phản ánh và kết quả AI đã được lưu, nhưng hệ thống chưa xác nhận ghi nhận audit event.");
      }
      if (
        locationVerification === "mismatch" ||
        locationVerification === "unavailable"
      ) {
        notices.push(locationVerificationLabel(locationVerification));
      }
      if (notices.length > 0) setResultNotice(notices.join(" "));

      const selected = attachmentsRef.current;
      if (selected.length > 0) {
        await uploadSelectedFiles(created.data.id, selected);
      }
    } catch (error) {
      if (isAmbiguousWriteError(error)) {
        setSubmissionUncertain(true);
        setSubmitError("Không xác định được máy chủ đã lưu phản ánh hay chưa. Không gửi lại yêu cầu này. Hãy kiểm tra lịch sử phản ánh hoặc liên hệ bộ phận quản trị trước khi tạo phản ánh khác.");
      } else {
        submitLock.current = false;
        setSubmitError(errorMessage(error));
      }
    } finally {
      setIsSubmitting(false);
    }
  }

  const contentLength = codePointLength(rawContent);
  const uploadedCount = attachments.filter((item) => item.status === "uploaded").length;

  return (
    <section className="report-page" aria-labelledby="report-title">
      <header className="report-heading">
        <p className="eyebrow">CITIZEN PORTAL</p>
        <h1 id="report-title">Gửi phản ánh mới</h1>
        <p>Chia sẻ nội dung và địa điểm xảy ra sự việc. Danh mục sẽ được hệ thống AI đề xuất sau khi tiếp nhận.</p>
      </header>

      {result ? (
        <section className="report-result" aria-labelledby="report-result-title">
          <SuccessState
            title="Phản ánh đã được tiếp nhận"
            message={`Mã phản ánh: ${result.report.id}. Trạng thái: ${result.report.status}.`}
          />
          {resultNotice ? <p className="report-notice" role="status">{resultNotice}</p> : null}
          {result.auditEventRecorded === false ? (
            <ErrorState title="Cảnh báo audit" message="Phản ánh đã được lưu nhưng audit sink chưa xác nhận ghi nhận sự kiện." />
          ) : null}

          <div className="report-location-result">
            <h2>Vị trí phản ánh đã lưu</h2>
            <p
              className={`report-location-verification report-location-verification-${result.locationVerification}`}
              role="status"
            >
              {locationVerificationLabel(result.locationVerification)}
            </p>
            {result.report.latitude !== null && result.report.longitude !== null ? (
              <>
                <p className="report-help">
                  WGS84 · Vĩ độ: {result.report.latitude} · Kinh độ: {result.report.longitude}
                </p>
                <CitizenLocationPicker
                  value={{
                    latitude: result.report.latitude,
                    longitude: result.report.longitude
                  }}
                  onChange={() => undefined}
                  readOnly
                />
              </>
            ) : (
              <p className="report-help">Phản ánh chưa lưu tọa độ vị trí.</p>
            )}
          </div>

          <div className="report-result-card">
            <h2>Kết quả phân loại AI</h2>
            <p className="report-ai-status" role="status">{inferenceStatusLabel(result.prediction.inference_status)}</p>
            {result.prediction.predicted_category ? (
              <p><strong>Danh mục AI đề xuất:</strong> {result.prediction.predicted_category.category_name}</p>
            ) : null}
            {result.prediction.confidence_value !== null ? (
              <p>
                <strong>Giá trị confidence do Backend trả về:</strong>{" "}
                {String(result.prediction.confidence_value)} ({confidenceTypeLabel(result.prediction.confidence_type)}).
              </p>
            ) : null}
            {result.prediction.model_version ? (
              <p><strong>Phiên bản mô hình:</strong> {result.prediction.model_version}</p>
            ) : null}
            {result.prediction.needs_review ? (
              <p className="report-help">Kết quả cần được cán bộ xem xét.</p>
            ) : null}
            {result.prediction.error_code ? (
              <p className="report-help">Mã lỗi inference: {result.prediction.error_code}</p>
            ) : null}
          </div>

          {attachments.length > 0 ? (
            <div className="report-attachment-summary">
              <h2>Ảnh đính kèm</h2>
              <p>{uploadedCount}/{attachments.length} ảnh đã được xác nhận tải lên.</p>
              <ul className="report-file-list">
                {attachments.map((item) => (
                  <li className="report-file-item" key={item.id}>
                    <img src={item.previewUrl} alt={`Xem trước ${item.file.name}`} />
                    <div>
                      <strong>{item.file.name}</strong>
                      <span>{formatFileSize(item.file.size)}</span>
                      <span className={`report-attachment-status report-attachment-status-${item.status}`}>{statusLabel(item.status)}</span>
                      {item.message ? <small>{item.message}</small> : null}
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          <div className="report-actions">
            <Link className="button button-secondary" to={ROUTE_PATHS.citizen}>Về tổng quan</Link>
          </div>
        </section>
      ) : (
        <div className="report-card">
          <form onSubmit={(event) => void handleSubmit(event)} noValidate>
            <div className="report-field">
              <label htmlFor="report-content">Nội dung phản ánh <span aria-hidden="true">*</span></label>
              <textarea
                id="report-content"
                value={rawContent}
                onChange={(event) => {
                  setRawContent(event.target.value);
                  setFieldErrors((current) => ({ ...current, rawContent: undefined }));
                }}
                rows={7}
                maxLength={MAX_CONTENT_CODE_POINTS * 2}
                disabled={submissionUncertain || isSubmitting}
                aria-invalid={Boolean(fieldErrors.rawContent)}
                aria-describedby="report-content-help"
              />
              <div className="report-field-meta">
                <p id="report-content-help" className="report-help">Không quá 20.000 ký tự Unicode. Nội dung gốc sẽ được lưu nguyên văn.</p>
                <span>{contentLength.toLocaleString("vi-VN")}/20.000</span>
              </div>
              {fieldErrors.rawContent ? <p className="report-field-error">{fieldErrors.rawContent}</p> : null}
            </div>

            <div className="report-field">
              <label htmlFor="report-address">Địa chỉ hoặc thông tin địa điểm</label>
              <input
                id="report-address"
                type="text"
                maxLength={MAX_ADDRESS_CODE_POINTS * 2}
                value={address}
                onChange={(event) => {
                  setAddress(event.target.value);
                  setFieldErrors((current) => ({ ...current, address: undefined }));
                }}
                disabled={submissionUncertain || isSubmitting}
                aria-invalid={Boolean(fieldErrors.address)}
              />
              <p className="report-help">Tối đa 2.000 ký tự. Có thể nhập địa chỉ, tên đường hoặc mô tả vị trí.</p>
              {fieldErrors.address ? <p className="report-field-error">{fieldErrors.address}</p> : null}
            </div>

            <div className="report-field">
              <label>Vị trí xảy ra sự việc</label>
              <CitizenLocationPicker
                value={parseWgs84Coordinates(latitude, longitude)}
                onChange={(coordinates) => {
                  setLatitude(String(coordinates.latitude));
                  setLongitude(String(coordinates.longitude));
                  setFieldErrors((current) => ({ ...current, coordinates: undefined }));
                }}
                disabled={submissionUncertain || isSubmitting}
              />
              <p className="report-help">
                Có thể nhấn trên bản đồ, kéo marker hoặc dùng vị trí thiết bị. Nếu tile bản đồ lỗi, bạn vẫn có thể nhập tọa độ thủ công.
              </p>
            </div>

            <div className="report-location-grid">
              <div className="report-field">
                <label htmlFor="report-latitude">Vĩ độ (latitude)</label>
                <input
                  id="report-latitude"
                  type="number"
                  step="any"
                  min="-90"
                  max="90"
                  value={latitude}
                  onChange={(event) => {
                    setLatitude(event.target.value);
                    setFieldErrors((current) => ({ ...current, coordinates: undefined }));
                  }}
                  disabled={submissionUncertain || isSubmitting}
                />
              </div>
              <div className="report-field">
                <label htmlFor="report-longitude">Kinh độ (longitude)</label>
                <input
                  id="report-longitude"
                  type="number"
                  step="any"
                  min="-180"
                  max="180"
                  value={longitude}
                  onChange={(event) => {
                    setLongitude(event.target.value);
                    setFieldErrors((current) => ({ ...current, coordinates: undefined }));
                  }}
                  disabled={submissionUncertain || isSubmitting}
                />
              </div>
            </div>
            <p className="report-help">
              Có thể để trống cả hai tọa độ. Nếu nhập, cần có đủ vĩ độ và kinh độ theo WGS84; backend lưu tối đa 6 chữ số thập phân. Địa chỉ có thể nhập thủ công.
            </p>
            {fieldErrors.coordinates ? <p className="report-field-error">{fieldErrors.coordinates}</p> : null}

            <div className="report-field">
              <div className="report-field-title">
                <label htmlFor="report-images">Hình ảnh minh chứng</label>
                <span>{attachments.length}/5 ảnh</span>
              </div>
              <input
                id="report-images"
                type="file"
                accept="image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp"
                multiple
                onChange={handleFileChange}
                disabled={submissionUncertain || isSubmitting}
              />
              <p className="report-help">JPEG, PNG hoặc WebP; tối đa 5 ảnh, 10 MiB/ảnh. Có thể gửi phản ánh không kèm ảnh.</p>
              {fileError ? <p className="report-field-error" role="alert">{fileError}</p> : null}
              {attachments.length > 0 ? (
                <ul className="report-file-list">
                  {attachments.map((item) => (
                    <li className="report-file-item" key={item.id}>
                      <img src={item.previewUrl} alt={`Xem trước ${item.file.name}`} />
                      <div className="report-file-details">
                        <strong>{item.file.name}</strong>
                        <span>{formatFileSize(item.file.size)}</span>
                          <span className={`report-attachment-status report-attachment-status-${item.status}`}>{statusLabel(item.status)}</span>
                        {item.message ? <small>{item.message}</small> : null}
                      </div>
                      <button
                        className="button button-secondary report-remove-button"
                        type="button"
                        onClick={() => removeAttachment(item.id)}
                        disabled={item.status === "uploading" || isSubmitting}
                        aria-label={`Xóa ảnh ${item.file.name}`}
                      >
                        Xóa
                      </button>
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>

            {submitError ? (
              <div className="report-error">
                <ErrorState title={submissionUncertain ? "Chưa xác định được kết quả gửi" : "Không thể gửi phản ánh"} message={submitError} />
              </div>
            ) : null}
            {submissionUncertain ? (
              <p className="report-warning" role="alert">Biểu mẫu đã bị khóa để tránh gửi trùng. Không gửi lại yêu cầu chưa xác minh.</p>
            ) : null}

            <div className="report-actions">
              <button className="button button-primary" type="submit" disabled={isSubmitting || submissionUncertain}>
                {isSubmitting ? "Đang gửi phản ánh..." : "Gửi phản ánh"}
              </button>
            </div>
          </form>
        </div>
      )}
    </section>
  );
}

export { inferenceStatusLabel };
