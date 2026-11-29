import { useState, type ReactNode } from "react";
import { Link, useLocation } from "react-router";
import { ROUTE_PATHS } from "../../app/routePaths";
import { useAuth } from "../../features/auth/AuthContext";
import { ErrorState } from "../components/ErrorState";

type PortalKind = "citizen" | "admin";

interface PortalLayoutProps {
  portal: PortalKind;
  children: ReactNode;
}

const PORTAL_LABELS: Record<PortalKind, string> = {
  citizen: "Không gian người dân",
  admin: "Không gian quản trị"
};

const PORTAL_HOME_PATHS: Record<PortalKind, string> = {
  citizen: ROUTE_PATHS.citizen,
  admin: ROUTE_PATHS.admin
};

export function PortalLayout({ portal, children }: PortalLayoutProps) {
  const { user, logout } = useAuth();
  const location = useLocation();
  const isCitizenProfile = portal === "citizen" && location.pathname === ROUTE_PATHS.citizenProfile;
  const isCitizenReportCreate = portal === "citizen" && location.pathname === ROUTE_PATHS.citizenReportNew;
  const isCitizenReportHistory = portal === "citizen" && (
    location.pathname === ROUTE_PATHS.citizenReports ||
    (location.pathname.startsWith(ROUTE_PATHS.citizenReports + "/") && !isCitizenReportCreate)
  );
  const isCitizenHome = portal === "citizen" && !isCitizenProfile && !isCitizenReportCreate && !isCitizenReportHistory;
  const [logoutError, setLogoutError] = useState<string | null>(null);

  async function handleLogout(): Promise<void> {
    setLogoutError(null);
    try {
      await logout();
    } catch {
      setLogoutError("Không thể đăng xuất an toàn. Vui lòng thử lại.");
    }
  }

  return (
    <div className="portal-shell">
      <a className="skip-link" href="#main-content">Bỏ qua điều hướng</a>
      <header className="app-header">
        <Link className="brand" to="/" aria-label="ST-NLP trang chủ">
          <span className="brand-mark" aria-hidden="true">ST</span>
          <span className="brand-name">ST-NLP</span>
        </Link>
        <nav className="portal-nav" aria-label={`Điều hướng ${PORTAL_LABELS[portal]}`}>
          <Link
            className="portal-nav-link"
            to={PORTAL_HOME_PATHS[portal]}
            aria-current={portal === "citizen" ? (isCitizenHome ? "page" : undefined) : "page"}
          >
            Tổng quan
          </Link>
          {portal === "citizen" ? (
            <>
              <Link
                className="portal-nav-link"
                to={ROUTE_PATHS.citizenReports}
                aria-current={isCitizenReportHistory ? "page" : undefined}
              >
                Lịch sử phản ánh
              </Link>
              <Link
                className="portal-nav-link"
                to={ROUTE_PATHS.citizenReportNew}
                aria-current={isCitizenReportCreate ? "page" : undefined}
              >
                Gửi phản ánh
              </Link>
              <Link
                className="portal-nav-link"
                to={ROUTE_PATHS.citizenProfile}
                aria-current={isCitizenProfile ? "page" : undefined}
              >
                Hồ sơ
              </Link>
            </>
          ) : null}
        </nav>
        <div className="header-actions">
          <span className="portal-label">{PORTAL_LABELS[portal]}</span>
          <span className="user-label">{user?.display_name ?? user?.email ?? "Tài khoản"}</span>
          <button className="button button-secondary" type="button" onClick={() => void handleLogout()}>
            Đăng xuất
          </button>
        </div>
      </header>
      {logoutError ? (
        <div className="content-width">
          <ErrorState title="Đăng xuất chưa hoàn tất" message={logoutError} />
        </div>
      ) : null}
      <main id="main-content" className="content-width portal-content">
        {children}
      </main>
    </div>
  );
}
