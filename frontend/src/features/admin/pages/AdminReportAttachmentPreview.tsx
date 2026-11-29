import { useEffect, useState } from "react";
import { adminApi } from "../adminApi";
import type { AdminReportAttachment } from "../adminTypes";

interface AdminReportAttachmentPreviewProps {
  reportId: string;
  attachment: AdminReportAttachment;
}

const ALLOWED_IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);

function downloadBlob(blob: Blob, filename: string): void {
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

export function AdminReportAttachmentPreview({
  reportId,
  attachment
}: AdminReportAttachmentPreviewProps) {
  const [reloadVersion, setReloadVersion] = useState(0);
  const [blob, setBlob] = useState<Blob | null>(null);
  const [objectUrl, setObjectUrl] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [imageError, setImageError] = useState(false);
  const [isExpanded, setIsExpanded] = useState(false);
  const canDownload = attachment.status === "READY";

  useEffect(() => {
    const controller = new AbortController();
    let createdUrl: string | null = null;
    setBlob(null);
    setObjectUrl(null);
    setLoadError(null);
    setImageError(false);
    setIsExpanded(false);

    if (!canDownload) {
      setIsLoading(false);
      return () => controller.abort();
    }

    setIsLoading(true);
    void adminApi.downloadAttachment(reportId, attachment.id, controller.signal)
      .then((file) => {
        if (controller.signal.aborted) return;
        const mimeType = file.type.toLowerCase().split(";")[0].trim();
        if (!ALLOWED_IMAGE_TYPES.has(mimeType) || mimeType !== attachment.mime_type) {
          throw new Error("Attachment MIME type does not match its verified metadata.");
        }
        createdUrl = URL.createObjectURL(file);
        setBlob(file);
        setObjectUrl(createdUrl);
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setLoadError("Không thể tải ảnh minh chứng. Backend đã từ chối hoặc không thể phục vụ file này.");
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setIsLoading(false);
      });

    return () => {
      controller.abort();
      if (createdUrl) URL.revokeObjectURL(createdUrl);
    };
  }, [reportId, attachment.id, attachment.mime_type, canDownload, reloadVersion]);

  return (
    <li className="admin-report-attachment">
      <div className="admin-report-attachment-main">
        <div>
          <strong>{attachment.filename ?? "Ảnh minh chứng"}</strong>
          <p>{attachment.mime_type} · {(attachment.size_bytes / 1024).toFixed(1)} KiB</p>
          <span className="admin-report-muted">{attachment.created_at
            ? "Tải lên " + new Intl.DateTimeFormat("vi-VN", {
              dateStyle: "medium",
              timeStyle: "short",
              timeZone: "Asia/Ho_Chi_Minh"
            }).format(new Date(attachment.created_at))
            : "Thời điểm tải lên không có trong metadata"}</span>
        </div>
        <span className={"admin-report-attachment-status is-" + attachment.status.toLowerCase()}>
          {attachment.status}
        </span>
      </div>

      {!canDownload ? (
        <p className="admin-report-muted">File chưa ở trạng thái READY; không gọi endpoint tải file.</p>
      ) : isLoading ? (
        <p role="status">Đang tải ảnh qua API riêng tư...</p>
      ) : loadError ? (
        <div role="alert" className="admin-report-inline-error">
          <p>{loadError}</p>
          <button className="button button-secondary" type="button"
            onClick={() => setReloadVersion((current) => current + 1)}>
            Thử lại
          </button>
        </div>
      ) : imageError || !objectUrl ? (
        <p className="admin-report-muted">Không thể hiển thị ảnh xem trước.</p>
      ) : (
        <div className="admin-report-attachment-preview">
          <button
            className="admin-report-thumbnail-button"
            type="button"
            onClick={() => setIsExpanded(true)}
            aria-label={`Xem ảnh kích thước lớn: ${attachment.filename ?? attachment.id}`}
          >
            <img src={objectUrl} alt={attachment.filename ?? "Ảnh minh chứng"} onError={() => setImageError(true)} />
            <span>Xem ảnh lớn</span>
          </button>
          <button className="button button-secondary" type="button"
            disabled={!blob}
            onClick={() => blob && downloadBlob(blob, attachment.filename ?? "attachment")}>
            Tải ảnh
          </button>
        </div>
      )}

      {isExpanded && objectUrl && !imageError ? (
        <div className="admin-report-lightbox" role="dialog" aria-modal="true"
          aria-label={`Ảnh minh chứng ${attachment.filename ?? attachment.id}`}
          onKeyDown={(event) => {
            if (event.key === "Escape") setIsExpanded(false);
          }}>
          <div className="admin-report-lightbox-content">
            <div>
              <strong>{attachment.filename ?? "Ảnh minh chứng"}</strong>
              <button className="button button-secondary" autoFocus type="button"
                onClick={() => setIsExpanded(false)}>
                Đóng
              </button>
            </div>
            <img src={objectUrl} alt={attachment.filename ?? "Ảnh minh chứng"} />
          </div>
        </div>
      ) : null}
    </li>
  );
}
