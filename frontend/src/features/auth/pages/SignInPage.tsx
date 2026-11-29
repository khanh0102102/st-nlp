import { Link, Navigate } from "react-router";
import { useAuth } from "../AuthContext";
import { ROUTE_PATHS } from "../../../app/routePaths";
import { ErrorState } from "../../../shared/components/ErrorState";
import { LoadingState } from "../../../shared/components/LoadingState";

export function SignInPage() {
  const { status, user, error, refreshSession, beginGoogleLogin } = useAuth();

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
