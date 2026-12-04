import { useState } from "react";
import { Link, Outlet, useLocation } from "react-router";
import { ROUTE_PATHS } from "../../app/routePaths";
import { useAuth } from "../../features/auth/AuthContext";
import { Notification } from "../components/Notification";

interface AdminNavItem {
  label: string;
  path: string;
  description: string;
  roles: readonly string[];
  icon: string;
}

const ADMIN_NAVIGATION: readonly AdminNavItem[] = [
  {
    label: "Tổng quan",
    path: ROUTE_PATHS.adminDashboard,
    description: "Số liệu tổng hợp",
    roles: ["RECEIVER", "ADMIN"],
    icon: "◫"
  },
  {
    label: "Phản ánh",
    path: ROUTE_PATHS.adminReports,
    description: "Tra cứu và kiểm duyệt",
    roles: ["RECEIVER", "ADMIN"],
    icon: "▤"
  },
  {
    label: "Bản đồ",
    path: ROUTE_PATHS.adminMap,
    description: "Tra cứu phản ánh theo vị trí",
    roles: ["RECEIVER", "ADMIN"],
    icon: "⌖"
  },
  {
    label: "Bộ dữ liệu",
    path: ROUTE_PATHS.adminDatasets,
    description: "Quản lý dữ liệu huấn luyện",
    roles: ["RECEIVER", "ADMIN"],
    icon: "▦"
  },
  {
    label: "Huấn luyện",
    path: ROUTE_PATHS.adminTraining,
    description: "Training runs và metrics",
    roles: ["RECEIVER", "ADMIN"],
    icon: "▶"
  },
  {
    label: "Mô hình AI",
    path: ROUTE_PATHS.adminModels,
    description: "Model registry",
    roles: ["RECEIVER", "ADMIN"],
    icon: "◇"
  }
];

function getPageTitle(pathname: string): string {
  const item = ADMIN_NAVIGATION.find((entry) =>
    pathname === entry.path || pathname.startsWith(entry.path + "/")
  );
  return item?.label ?? "Không tìm thấy trang";
}

function getRoleLabel(roleCodes: readonly string[] = []): string {
  if (roleCodes.includes("ADMIN")) {
    return "Quản trị viên";
  }
  if (roleCodes.includes("RECEIVER")) {
    return "Cán bộ tiếp nhận";
  }
  return "Tài khoản nội bộ";
}

export function AdminLayout() {
  const { user, logout } = useAuth();
  const location = useLocation();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [logoutError, setLogoutError] = useState<string | null>(null);
  const visibleItems = ADMIN_NAVIGATION.filter((item) =>
    item.roles.some((role) => user?.role_codes.includes(role))
  );
  const pageTitle = getPageTitle(location.pathname);

  async function handleLogout(): Promise<void> {
    setLogoutError(null);
    try {
      await logout();
    } catch {
      setLogoutError("Không thể đăng xuất an toàn. Vui lòng thử lại.");
    }
  }

  function isActive(item: AdminNavItem): boolean {
    return location.pathname === item.path ||
      location.pathname.startsWith(item.path + "/");
  }

  return (
    <div className="admin-shell">
      <a className="skip-link" href="#admin-main-content">Bỏ qua điều hướng</a>
      <aside
        id="admin-sidebar"
        className={sidebarOpen ? "admin-sidebar is-open" : "admin-sidebar"}
        aria-label="Điều hướng quản trị"
      >
        <Link className="admin-brand" to={ROUTE_PATHS.adminDashboard}>
          <span className="brand-mark" aria-hidden="true">ST</span>
          <span>
            <strong>ST-NLP</strong>
            <small>ADMIN PORTAL</small>
          </span>
        </Link>

        <div className="admin-sidebar-account">
          <span className="admin-account-avatar" aria-hidden="true">
            {(user?.display_name ?? user?.email ?? "A").slice(0, 1).toUpperCase()}
          </span>
          <span className="admin-account-copy">
            <strong>{user?.display_name ?? "Cán bộ"}</strong>
            <small>{getRoleLabel(user?.role_codes)}</small>
          </span>
        </div>

        <nav className="admin-sidebar-nav" aria-label="Các chức năng quản trị">
          <p className="admin-nav-heading">KHÔNG GIAN LÀM VIỆC</p>
          {visibleItems.map((item) => {
            const active = isActive(item);
            return (
              <Link
                key={item.path}
                className={active ? "admin-nav-link is-active" : "admin-nav-link"}
                to={item.path}
                aria-current={active ? "page" : undefined}
                onClick={() => setSidebarOpen(false)}
              >
                <span className="admin-nav-icon" aria-hidden="true">{item.icon}</span>
                <span className="admin-nav-copy">
                  <strong>{item.label}</strong>
                  <small>{item.description}</small>
                </span>
              </Link>
            );
          })}
        </nav>

        <div className="admin-sidebar-footer">
          <span>Phân quyền được xác minh bởi Backend</span>
        </div>
      </aside>

      {sidebarOpen ? (
        <button
          className="admin-sidebar-backdrop"
          type="button"
          aria-label="Đóng điều hướng"
          onClick={() => setSidebarOpen(false)}
        />
      ) : null}

      <div className="admin-main-column">
        <header className="admin-topbar">
          <button
            className="admin-menu-toggle"
            type="button"
            aria-label="Mở hoặc đóng điều hướng"
            aria-expanded={sidebarOpen}
            aria-controls="admin-sidebar"
            onClick={() => setSidebarOpen((current) => !current)}
          >
            ☰
          </button>
          <div className="admin-breadcrumbs" aria-label="Breadcrumb">
            <Link to={ROUTE_PATHS.adminDashboard}>Quản trị</Link>
            <span aria-hidden="true">/</span>
            <span aria-current="page">{pageTitle}</span>
          </div>
          <div className="admin-topbar-account">
            <span>{user?.display_name ?? user?.email ?? "Tài khoản nội bộ"}</span>
            <button
              className="button button-secondary"
              type="button"
              onClick={() => void handleLogout()}
            >
              Đăng xuất
            </button>
          </div>
        </header>

        <main id="admin-main-content" className="admin-workspace">
          {logoutError ? (
            <Notification
              tone="error"
              title="Đăng xuất chưa hoàn tất"
              message={logoutError}
              onDismiss={() => setLogoutError(null)}
            />
          ) : null}
          <Outlet />
        </main>
      </div>
    </div>
  );
}
