import { useEffect, useState } from "react";
import type { CitizenReportAttachment } from "./reportTypes";
import { citizenReportApi } from "./reportApi";

interface CitizenAttachmentPreviewProps {
  reportId: string;
  attachment: CitizenReportAttachment;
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

export function CitizenAttachmentPreview({
  reportId,
  attachment
}: CitizenAttachmentPreviewProps) {
  const [reloadVersion, setReloadVersion] = useState(0);
  const [blob, setBlob] = useState<Blob | null>(null);
  const [objectUrl, setObjectUrl] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [imageError, setImageError] = useState(false);
  const [isExpanded, setIsExpanded] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    let createdUrl: string | null = null;
    setIsLoading(true);
    setLoadError(null);
    setImageError(false);
    setBlob(null);
    setObjectUrl(null);
    setIsExpanded(false);

    async function loadImage(): Promise<void> {
      try {
        const file = await citizenReportApi.downloadAttachment(
          reportId,
          attachment.id,
          controller.signal
        );
        if (controller.signal.aborted) return;

        const contentType = file.type.toLowerCase().split(";")[0].trim();
        if (!ALLOWED_IMAGE_TYPES.has(contentType) || contentType !== attachment.mime_type) {
          throw new Error("Attachment content type does not match the verified image metadata.");
        }

        createdUrl = URL.createObjectURL(file);
        setBlob(file);
        setObjectUrl(createdUrl);
      } catch {
        if (!controller.signal.aborted) {
          setLoadError("Không thể tải ảnh minh chứng. Ảnh vẫn được bảo vệ bởi quyền truy cập của tài khoản.");
        }
      } finally {
        if (!controller.signal.aborted) setIsLoading(false);
      }
    }

    void loadImage();
    return () => {
      controller.abort();
      if (createdUrl) URL.revokeObjectURL(createdUrl);
    };
  }, [reportId, attachment.id, attachment.mime_type, reloadVersion]);

  return (
    <li className="citizen-attachment-item">
      <div className="citizen-attachment-preview">
        {isLoading ? (
          <div className="citizen-attachment-thumbnail-placeholder" role="status">
            Đang tải ảnh xem trước…
          </div>
        ) : loadError ? (
          <div className="citizen-attachment-preview-error" role="alert">
            <span>{loadError}</span>
            <button
              className="button button-secondary"
              type="button"
              onClick={() => setReloadVersion((current) => current + 1)}
            >
              Thử tải lại ảnh
            </button>
          </div>
        ) : imageError || !objectUrl ? (
          <p className="citizen-detail-muted" role="status">
            Không thể hiển thị bản xem trước của ảnh này. Bạn vẫn có thể tải file gốc.
          </p>
        ) : (
          <button
            className="citizen-attachment-thumbnail-button"
            type="button"
            onClick={() => setIsExpanded(true)}
            aria-label={`Xem ảnh kích thước lớn: ${attachment.filename}`}
          >
            <img
              className="citizen-attachment-thumbnail"
              src={objectUrl}
              alt={attachment.filename}
              onError={() => setImageError(true)}
            />
            <span>Xem ảnh lớn</span>
          </button>
        )}
      </div>

      <div className="citizen-attachment-details">
        <strong>{attachment.filename}</strong>
        <span>{attachment.mime_type} · {attachment.size_bytes >= 1024 * 1024
          ? (attachment.size_bytes / (1024 * 1024)).toFixed(2) + " MiB"
          : (attachment.size_bytes / 1024).toFixed(1) + " KiB"}</span>
        <time dateTime={attachment.created_at}>
          Tải lên {new Intl.DateTimeFormat("vi-VN", {
            dateStyle: "medium",
            timeStyle: "short"
          }).format(new Date(attachment.created_at))}
        </time>
        <button
          className="button button-secondary"
          type="button"
          disabled={!blob}
          onClick={() => blob && downloadBlob(blob, attachment.filename)}
        >
          Tải ảnh
        </button>
      </div>

      {isExpanded && objectUrl && !imageError ? (
        <div
          className="citizen-image-lightbox"
          role="dialog"
          aria-modal="true"
          aria-label={`Ảnh minh chứng ${attachment.filename}`}
          tabIndex={-1}
          onKeyDown={(event) => {
            if (event.key === "Escape") setIsExpanded(false);
          }}
        >
          <div className="citizen-image-lightbox-content">
            <div className="citizen-image-lightbox-header">
              <strong>{attachment.filename}</strong>
              <button
                className="button button-secondary"
                type="button"
                autoFocus
                onClick={() => setIsExpanded(false)}
              >
                Đóng
              </button>
            </div>
            <img src={objectUrl} alt={attachment.filename} />
          </div>
        </div>
      ) : null}
    </li>
  );
}
