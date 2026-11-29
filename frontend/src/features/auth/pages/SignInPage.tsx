import { Link, Navigate, useSearchParams } from "react-router";
import { useAuth } from "../AuthContext";
import { ROUTE_PATHS } from "../../../app/routePaths";
import { ErrorState } from "../../../shared/components/ErrorState";
import { LoadingState } from "../../../shared/components/LoadingState";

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
  const authError = searchParams.get("auth_error");
  const authErrorMessage =
    authError && Object.prototype.hasOwnProperty.call(AUTH_ERROR_MESSAGES, authError)
      ? AUTH_ERROR_MESSAGES[authError]
      : undefined;

  if (status === "loading") {
    return <main className="public-page"><LoadingState label="Đang kiểm tra phiên đăng nhập..." /></main>;
  }

  if (status === "authenticated" && user) {
    const destination = user.role_codes.includes("CITIZEN")
      ? ROUTE_PATHS.citizen
      : user.role_codes.some((role) => ["RECEIVER", "ADMIN"].includes(role))
        ? ROUTE_PATHS.admin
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
          ST-NLP sử dụng Google OIDC để xác thực người dân. Phiên đăng nhập
          được quản lý an toàn bởi Backend.
        </p>
        {authErrorMessage ? (
          <div className="sign-in-error">
            <ErrorState title="Đăng nhập chưa thành công" message={authErrorMessage} />
          </div>
        ) : null}
        <button
          className="button button-primary sign-in-button"
          type="button"
          onClick={beginGoogleLogin}
        >
          Tiếp tục với Google
        </button>
        <p className="supporting-copy">
          Không nhập mật khẩu Google trực tiếp vào ST-NLP.
        </p>
      </section>
    </main>
  );
}
