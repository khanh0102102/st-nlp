import { useState, type FormEvent } from "react";
import { Link, Navigate, useSearchParams } from "react-router";
import { useAuth } from "../AuthContext";
import { authApi } from "../authApi";
import { ROUTE_PATHS } from "../../../app/routePaths";
import { ApiError, toErrorMessage } from "../../../shared/api/apiError";
import { ErrorState } from "../../../shared/components/ErrorState";
import { LoadingState } from "../../../shared/components/LoadingState";
import { Notification } from "../../../shared/components/Notification";

const AUTH_ERROR_MESSAGES: Record<string, string> = {
  google_unavailable:
    "Dịch vụ đăng nhập Google hiện chưa khả dụng. Vui lòng thử lại sau hoặc liên hệ quản trị hệ thống.",
  google_signin_failed:
    "Không thể hoàn tất xác thực Google. Bạn có thể thử đăng nhập lại.",
  account_inactive:
    "Tài khoản hiện không hoạt động. Vui lòng liên hệ đơn vị quản trị để được hỗ trợ."
};

export function SignInPage() {
  const { status, user, error, refreshSession, beginGoogleLogin } = useAuth();
  const [searchParams] = useSearchParams();
  const [staffEmail, setStaffEmail] = useState("");
  const [staffPassword, setStaffPassword] = useState("");
  const [staffSubmitting, setStaffSubmitting] = useState(false);
  const [staffError, setStaffError] = useState<string | null>(null);
  const authError = searchParams.get("auth_error");
  const authErrorMessage =
    authError && Object.prototype.hasOwnProperty.call(AUTH_ERROR_MESSAGES, authError)
      ? AUTH_ERROR_MESSAGES[authError]
      : undefined;

  if (status === "loading") {
    return <main className="public-page"><LoadingState label="Đang kiểm tra phiên đăng nhập..." /></main>;
  }

  if (status === "authenticated" && user) {
    const isStaff = user.role_codes.some((role) => ["RECEIVER", "ADMIN"].includes(role));
    const destination = isStaff
      ? ROUTE_PATHS.adminDashboard
      : user.role_codes.includes("CITIZEN")
        ? ROUTE_PATHS.citizen
        : ROUTE_PATHS.forbidden;
    return <Navigate to={destination} replace />;
  }

  if (status === "error") {
    return (
      <main className="public-page">
        <ErrorState
          title="Không thể kết nối dịch vụ xác thực"
          message={error ?? "Vui lòng kiểm tra kết nối và thử lại."}
          onRetry={() => void refreshSession()}
        />
      </main>
    );
  }

  async function handleStaffLogin(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setStaffError(null);
    setStaffSubmitting(true);
    try {
      await authApi.loginStaff(staffEmail.trim(), staffPassword);
      await refreshSession();
    } catch (loginError) {
      if (loginError instanceof ApiError && loginError.status === 401) {
        setStaffError("Email hoặc mật khẩu cán bộ không chính xác.");
      } else if (loginError instanceof ApiError && loginError.status === 429) {
        setStaffError("Tài khoản hoặc địa chỉ truy cập tạm thời bị giới hạn. Vui lòng thử lại sau.");
      } else {
        setStaffError(toErrorMessage(loginError));
      }
    } finally {
      setStaffSubmitting(false);
    }
  }

  return (
    <main className="public-page">
      <Link className="brand" to="/" aria-label="ST-NLP trang chủ">
        <span className="brand-mark" aria-hidden="true">ST</span>
        <span className="brand-name">ST-NLP</span>
      </Link>
      <section className="sign-in-panel" aria-labelledby="sign-in-title">
        <p className="eyebrow">XÁC THỰC TÀI KHOẢN</p>
        <h1 id="sign-in-title">Đăng nhập để tiếp tục</h1>
        <p>
          Người dân xác thực bằng Google. Cán bộ sử dụng tài khoản nội bộ
          đã được cấp và phân quyền bởi đơn vị quản trị.
        </p>
        {authErrorMessage ? (
          <div className="sign-in-error">
            <ErrorState title="Đăng nhập Google chưa thành công" message={authErrorMessage} />
          </div>
        ) : null}

        <form className="staff-login-form" onSubmit={(event) => void handleStaffLogin(event)}>
          <h2>Đăng nhập cán bộ</h2>
          {staffError ? (
            <Notification tone="error" title="Không thể đăng nhập" message={staffError} />
          ) : null}
          <label className="staff-login-field">
            <span>Email cán bộ</span>
            <input
              type="email"
              name="staff-email"
              autoComplete="username"
              value={staffEmail}
              onChange={(event) => setStaffEmail(event.currentTarget.value)}
              maxLength={320}
              required
            />
          </label>
          <label className="staff-login-field">
            <span>Mật khẩu cán bộ</span>
            <input
              type="password"
              name="staff-password"
              autoComplete="current-password"
              value={staffPassword}
              onChange={(event) => setStaffPassword(event.currentTarget.value)}
              maxLength={128}
              required
            />
          </label>
          <button
            className="button button-primary staff-login-submit"
            type="submit"
            disabled={staffSubmitting}
          >
            {staffSubmitting ? "Đang xác thực..." : "Đăng nhập cán bộ"}
          </button>
        </form>

        <div className="sign-in-divider"><span>hoặc</span></div>
        <button
          className="button button-secondary sign-in-button"
          type="button"
          onClick={beginGoogleLogin}
        >
          Tiếp tục với Google
        </button>
        <p className="supporting-copy">
          Không nhập mật khẩu Google trực tiếp vào ST-NLP. Backend chỉ chấp nhận
          tài khoản cán bộ ACTIVE có role RECEIVER hoặc ADMIN.
        </p>
      </section>
    </main>
  );
}
