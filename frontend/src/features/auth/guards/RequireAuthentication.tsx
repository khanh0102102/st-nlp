import type { ReactNode } from "react";
import { Navigate, Outlet, useLocation } from "react-router";
import { useAuth } from "../AuthContext";
import { ErrorState } from "../../../shared/components/ErrorState";
import { LoadingState } from "../../../shared/components/LoadingState";

interface RequireAuthenticationProps {
  children?: ReactNode;
}

export function RequireAuthentication({
  children
}: RequireAuthenticationProps) {
  const { status, refreshSession } = useAuth();
  const location = useLocation();

  if (status === "loading") {
    return <LoadingState label="Đang kiểm tra phiên đăng nhập..." />;
  }

  if (status === "error") {
    return (
      <ErrorState
        title="Không thể kiểm tra phiên đăng nhập"
        message="Không thể kết nối hoặc xác minh phiên với Backend."
        detail={undefined}
        onRetry={() => void refreshSession()}
      />
    );
  }

  if (status === "anonymous") {
    const returnTo = `${location.pathname}${location.search}${location.hash}`;
    return (
      <Navigate
        to="/login"
        replace
        state={{ returnTo }}
      />
    );
  }

  return children ?? <Outlet />;
}
