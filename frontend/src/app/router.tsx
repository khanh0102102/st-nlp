import { createBrowserRouter } from "react-router";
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
import { SignInPage } from "../features/auth/pages/SignInPage";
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
    path: `${ROUTE_PATHS.admin}/*`,
    element: (
      <RequireAuthentication>
        <RequireRoles allowedRoles={["RECEIVER", "ADMIN"]}>
          <PortalLayout portal="admin">
            <PortalFoundationPage portal="admin" />
          </PortalLayout>
        </RequireRoles>
      </RequireAuthentication>
    )
  },
  {
    path: "*",
    element: <NotFoundPage />
  }
]);
