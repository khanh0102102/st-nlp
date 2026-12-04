import { createBrowserRouter, Navigate, Outlet } from "react-router";
import { ROUTE_PATHS } from "./routePaths";
import { RequireAuthentication } from "../features/auth/guards/RequireAuthentication";
import { RequireRoles } from "../features/auth/guards/RequireRoles";
import { ForbiddenPage } from "../features/system/pages/ForbiddenPage";
import { FoundationHomePage } from "../features/system/pages/FoundationHomePage";
import { NotFoundPage } from "../features/system/pages/NotFoundPage";
import { PortalFoundationPage } from "../features/system/pages/PortalFoundationPage";
import { CitizenProfilePage } from "../features/citizen/profile/CitizenProfilePage";
import { CitizenReportCreatePage } from "../features/citizen/reports/CitizenReportCreatePage";
import { CitizenReportHistoryPage } from "../features/citizen/reports/CitizenReportHistoryPage";
import { CitizenReportDetailPage } from "../features/citizen/reports/CitizenReportDetailPage";
import { AdminDashboardPage } from "../features/admin/pages/AdminDashboardPage";
import { AdminReportListPage } from "../features/admin/pages/AdminReportListPage";
import { AdminReportMapPage } from "../features/admin/pages/AdminReportMapPage";
import { AdminReportDetailPage } from "../features/admin/pages/AdminReportDetailPage";
import { AdminSectionPage } from "../features/admin/pages/AdminSectionPage";
import { AdminDatasetImportPage } from "../features/admin/pages/AdminDatasetImportPage";
import { AdminDatasetListPage } from "../features/admin/pages/AdminDatasetListPage";
import { AdminDatasetDetailPage } from "../features/admin/pages/AdminDatasetDetailPage";
import { AdminTrainingPage } from "../features/admin/pages/AdminTrainingPage";
import { SignInPage } from "../features/auth/pages/SignInPage";
import { AdminLayout } from "../shared/layouts/AdminLayout";
import { PortalLayout } from "../shared/layouts/PortalLayout";

export const router = createBrowserRouter([
  {
    path: ROUTE_PATHS.home,
    element: <FoundationHomePage />
  },
  {
    path: ROUTE_PATHS.login,
    element: <SignInPage />
  },
  {
    path: ROUTE_PATHS.forbidden,
    element: <ForbiddenPage />
  },
  {
    path: ROUTE_PATHS.citizenProfile,
    element: (
      <RequireAuthentication>
        <RequireRoles allowedRoles={["CITIZEN"]}>
          <PortalLayout portal="citizen">
            <CitizenProfilePage />
          </PortalLayout>
        </RequireRoles>
      </RequireAuthentication>
    )
  },
  {
    path: ROUTE_PATHS.citizenReports,
    element: (
      <RequireAuthentication>
        <RequireRoles allowedRoles={["CITIZEN"]}>
          <PortalLayout portal="citizen">
            <CitizenReportHistoryPage />
          </PortalLayout>
        </RequireRoles>
      </RequireAuthentication>
    )
  },
  {
    path: "/citizen/reports/:reportId",
    element: (
      <RequireAuthentication>
        <RequireRoles allowedRoles={["CITIZEN"]}>
          <PortalLayout portal="citizen">
            <CitizenReportDetailPage />
          </PortalLayout>
        </RequireRoles>
      </RequireAuthentication>
    )
  },
  {
    path: ROUTE_PATHS.citizenReportNew,
    element: (
      <RequireAuthentication>
        <RequireRoles allowedRoles={["CITIZEN"]}>
          <PortalLayout portal="citizen">
            <CitizenReportCreatePage />
          </PortalLayout>
        </RequireRoles>
      </RequireAuthentication>
    )
  },
  {
    path: `${ROUTE_PATHS.citizen}/*`,
    element: (
      <RequireAuthentication>
        <RequireRoles allowedRoles={["CITIZEN"]}>
          <PortalLayout portal="citizen">
            <PortalFoundationPage portal="citizen" />
          </PortalLayout>
        </RequireRoles>
      </RequireAuthentication>
    )
  },
  {
    path: ROUTE_PATHS.admin,
    element: (
      <RequireAuthentication>
        <RequireRoles allowedRoles={["RECEIVER", "ADMIN"]}>
          <AdminLayout />
        </RequireRoles>
      </RequireAuthentication>
    ),
    children: [
      {
        index: true,
        element: <Navigate to={ROUTE_PATHS.adminDashboard} replace />
      },
      {
        path: "dashboard",
        element: <AdminDashboardPage />
      },
      {
        path: "map",
        element: <AdminReportMapPage />
      },
      {
        path: "reports",
        children: [
          { index: true, element: <AdminReportListPage /> },
          { path: ":reportId", element: <AdminReportDetailPage /> }
        ]
      },
      {
        path: "datasets",
        element: (
          <RequireRoles allowedRoles={["RECEIVER", "ADMIN"]}>
            <Outlet />
          </RequireRoles>
        ),
        children: [
          { index: true, element: <AdminDatasetListPage /> },
          { path: "import", element: <AdminDatasetImportPage /> },
          { path: ":datasetId", element: <AdminDatasetDetailPage /> }
        ]
      },
      {
        path: "training",
        element: (
          <RequireRoles allowedRoles={["RECEIVER", "ADMIN"]}>
            <AdminTrainingPage />
          </RequireRoles>
        )
      },
      {
        path: "models/*",
        element: (
          <RequireRoles allowedRoles={["ADMIN"]}>
            <AdminSectionPage
              eyebrow="ADMIN PORTAL / MODEL REGISTRY"
              title="Quản lý mô hình AI"
              description="Theo dõi model registry và vòng đời phiên bản mô hình."
              apiDescription="API model registry hiện chỉ cho phép role ADMIN; giao diện này chưa thực hiện thao tác thay đổi trạng thái mô hình."
            />
          </RequireRoles>
        )
      },
      {
        path: "*",
        element: <NotFoundPage />
      }
    ]
  },
  {
    path: "*",
    element: <NotFoundPage />
  }
]);
