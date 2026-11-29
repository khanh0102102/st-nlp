import type { ReactNode } from "react";
import { Navigate, Outlet } from "react-router";
import { useAuth } from "../AuthContext";

interface RequireRolesProps {
  allowedRoles: readonly string[];
  children?: ReactNode;
}

export function RequireRoles({
  allowedRoles,
  children
}: RequireRolesProps) {
  const { user, status } = useAuth();

  if (status !== "authenticated" || !user) {
    return <Navigate to="/login" replace />;
  }

  const hasRequiredRole = user.role_codes.some((role) =>
    allowedRoles.includes(role)
  );

  if (!hasRequiredRole) {
    return <Navigate to="/forbidden" replace />;
  }

  return children ?? <Outlet />;
}
