import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { useAuth } from "../../auth/AuthContext";
import { isApiError, toErrorMessage } from "../../../shared/api/apiError";
import { ErrorState } from "../../../shared/components/ErrorState";
import { LoadingState } from "../../../shared/components/LoadingState";
import { SuccessState } from "../../../shared/components/SuccessState";
import { citizenProfileApi } from "./profileApi";
import type { CitizenProfile, CitizenProfilePatch } from "./profileTypes";

function hasUnsupportedControlCharacters(value: string): boolean {
  for (const character of value) {
    const codePoint = character.codePointAt(0) ?? 0;
    if (codePoint < 32 || codePoint === 127) {
      return true;
    }
  }
  return false;
}

function validateProfileInput(displayName: string, avatarUrl: string): string | null {
  if (displayName.length > 150) {
    return "Tên hiển thị không được vượt quá 150 ký tự.";
  }
  if (hasUnsupportedControlCharacters(displayName)) {
    return "Tên hiển thị chứa ký tự không được hỗ trợ.";
  }
  if (avatarUrl.length > 2048) {
    return "URL ảnh đại diện không được vượt quá 2048 ký tự.";
  }

  const normalizedAvatarUrl = avatarUrl.trim();
  if (normalizedAvatarUrl) {
    try {
      const parsed = new URL(normalizedAvatarUrl);
      if (
        parsed.protocol !== "https:" ||
        !parsed.hostname ||
        parsed.username ||
        parsed.password ||
        parsed.hash
      ) {
        return "URL ảnh đại diện phải là HTTPS hợp lệ và không chứa thông tin đăng nhập hoặc fragment.";
      }
    } catch {
      return "Vui lòng nhập URL ảnh đại diện hợp lệ.";
    }
  }

  return null;
}

function formatBackendError(error: unknown): string {
  if (isApiError(error)) {
    if (Array.isArray(error.details)) {
      const messages = error.details.flatMap((item) => {
        if (typeof item !== "object" || item === null || !("msg" in item)) {
          return [];
        }
        const message = (item as { msg?: unknown }).msg;
        return typeof message === "string"
          ? [message.replace(/^Value error,\s*/i, "")]
          : [];
      });
      if (messages.length > 0) {
        return messages.join(" ");
      }
    }
    if (typeof error.details === "string" && error.details.trim()) {
      return error.details;
    }
    if (error.status === 403) {
      return "Backend từ chối quyền truy cập hồ sơ người dân.";
    }
  }

  return toErrorMessage(error);
}

export function CitizenProfilePage() {
  const { csrfToken, updateDisplayName } = useAuth();
  const [profile, setProfile] = useState<CitizenProfile | null>(null);
  const [displayName, setDisplayName] = useState("");
  const [avatarUrl, setAvatarUrl] = useState("");
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  const loadProfile = useCallback(async () => {
    setIsLoading(true);
    setLoadError(null);
    setSaveError(null);
    try {
      const response = await citizenProfileApi.getProfile();
      setProfile(response.data);
      setDisplayName(response.data.display_name ?? "");
      setAvatarUrl(response.data.avatar_url ?? "");
    } catch (error) {
      setLoadError(formatBackendError(error));
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadProfile();
  }, [loadProfile]);

  const normalizedDisplayName = displayName.trim() || null;
  const normalizedAvatarUrl = avatarUrl.trim() || null;
  const isDirty = useMemo(() => {
    if (!profile) return false;
    return (
      normalizedDisplayName !== profile.display_name ||
      normalizedAvatarUrl !== profile.avatar_url
    );
  }, [profile, normalizedDisplayName, normalizedAvatarUrl]);

  async function handleSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setSaveError(null);
    setValidationError(null);
    setSuccessMessage(null);

    const validationMessage = validateProfileInput(displayName, avatarUrl);
    if (validationMessage) {
      setValidationError(validationMessage);
      return;
    }

    if (!profile || !isDirty) {
      return;
    }

    if (!csrfToken) {
      setSaveError("Phiên bảo mật chưa sẵn sàng. Vui lòng tải lại hồ sơ.");
      return;
    }

    const payload: CitizenProfilePatch = {};
    if (normalizedDisplayName !== profile.display_name) {
      payload.display_name = normalizedDisplayName;
    }
    if (normalizedAvatarUrl !== profile.avatar_url) {
      payload.avatar_url = normalizedAvatarUrl;
    }

    setIsSaving(true);
    try {
      const response = await citizenProfileApi.updateProfile(payload, csrfToken);
      setProfile(response.data);
      setDisplayName(response.data.display_name ?? "");
      setAvatarUrl(response.data.avatar_url ?? "");
      updateDisplayName(response.data.display_name);
      setSuccessMessage(
        response.meta.audit_event_recorded === false
          ? "Thông tin hồ sơ đã được cập nhật. Hệ thống chưa xác nhận ghi nhận audit event."
          : "Thông tin hồ sơ đã được cập nhật."
      );
    } catch (error) {
      setSaveError(formatBackendError(error));
    } finally {
      setIsSaving(false);
    }
  }

  if (isLoading) {
    return <LoadingState label="Đang tải hồ sơ người dân..." />;
  }

  if (loadError || !profile) {
    return (
      <div className="profile-page">
        <ErrorState
          title="Không thể tải hồ sơ"
          message={loadError ?? "Backend không trả về hồ sơ người dân."}
          onRetry={() => void loadProfile()}
        />
      </div>
    );
  }

  return (
    <section className="profile-page" aria-labelledby="profile-title">
      <header className="profile-heading">
        <p className="eyebrow">TÀI KHOẢN NGƯỜI DÂN</p>
        <h1 id="profile-title">Hồ sơ cá nhân</h1>
        <p>Quản lý thông tin hiển thị gắn với tài khoản ST-NLP của bạn.</p>
      </header>

      <div className="profile-card">
        <form onSubmit={(event) => void handleSubmit(event)} noValidate>
          <div className="profile-fields">
            <div className="profile-field">
              <label htmlFor="profile-email">Email tài khoản</label>
              <input
                id="profile-email"
                className="profile-input"
                type="email"
                value={profile.email ?? ""}
                readOnly
                aria-describedby="profile-email-help"
              />
              <p className="profile-help" id="profile-email-help">
                Email được xác thực qua Google và hiện không thể chỉnh sửa tại đây.
              </p>
            </div>

            <div className="profile-field">
              <label htmlFor="profile-display-name">Tên hiển thị</label>
              <input
                id="profile-display-name"
                className="profile-input"
                type="text"
                maxLength={150}
                value={displayName}
                onChange={(event) => {
                  setDisplayName(event.target.value);
                  setValidationError(null);
                  setSuccessMessage(null);
                }}
                autoComplete="name"
                aria-invalid={Boolean(validationError)}
                aria-describedby="profile-name-help"
              />
              <p className="profile-help" id="profile-name-help">
                Tối đa 150 ký tự. Để trống nếu bạn muốn xóa tên hiển thị.
              </p>
            </div>

            <div className="profile-field">
              <label htmlFor="profile-avatar-url">URL ảnh đại diện</label>
              <input
                id="profile-avatar-url"
                className="profile-input"
                type="url"
                maxLength={2048}
                inputMode="url"
                placeholder="https://example.com/avatar.png"
                value={avatarUrl}
                onChange={(event) => {
                  setAvatarUrl(event.target.value);
                  setValidationError(null);
                  setSuccessMessage(null);
                }}
                aria-invalid={Boolean(validationError)}
                aria-describedby="profile-avatar-help"
              />
              <p className="profile-help" id="profile-avatar-help">
                Chỉ hỗ trợ URL HTTPS. Để trống nếu bạn muốn xóa URL ảnh.
              </p>
            </div>
          </div>

          <p className="profile-note">
            Backend hiện chỉ cho phép chỉnh sửa tên hiển thị và URL ảnh đại diện.
            Email, định danh tài khoản và vai trò được quản lý phía máy chủ.
          </p>

          {validationError ? (
            <div className="profile-save-error">
              <ErrorState title="Dữ liệu chưa hợp lệ" message={validationError} />
            </div>
          ) : null}
          {saveError ? (
            <div className="profile-save-error">
              <ErrorState title="Không thể cập nhật hồ sơ" message={saveError} />
            </div>
          ) : null}
          {successMessage ? (
            <div className="profile-save-error">
              <SuccessState title="Cập nhật thành công" message={successMessage} />
            </div>
          ) : null}

          <div className="profile-actions">
            <button
              className="button button-primary"
              type="submit"
              disabled={!isDirty || isSaving}
            >
              {isSaving ? "Đang lưu..." : "Lưu thay đổi"}
            </button>
          </div>
        </form>
      </div>
    </section>
  );
}

export { validateProfileInput };
