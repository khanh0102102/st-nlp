import { render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { RequireAuthentication } from "./RequireAuthentication";
import { RequireRoles } from "./RequireRoles";
import { useAuth, type AuthContextValue } from "../AuthContext";

vi.mock("../AuthContext", () => ({
  useAuth: vi.fn()
}));

const mockedUseAuth = vi.mocked(useAuth);

function authValue(
  overrides: Partial<AuthContextValue> = {}
): AuthContextValue {
  return {
    status: "anonymous",
    user: null,
    csrfToken: null,
    error: null,
    refreshSession: vi.fn().mockResolvedValue(undefined),
    logout: vi.fn().mockResolvedValue(undefined),
    beginGoogleLogin: vi.fn(),
    updateDisplayName: vi.fn(),
    ...overrides
  };
}

function renderProtectedRoute(
  allowedRoles: readonly string[] = ["CITIZEN"]
) {
  return render(
    <MemoryRouter initialEntries={["/protected"]}>
      <Routes>
        <Route
          path="/protected"
          element={
            <RequireAuthentication>
              <RequireRoles allowedRoles={allowedRoles}>
                <p>Protected content</p>
              </RequireRoles>
            </RequireAuthentication>
          }
        />
        <Route path="/login" element={<p>Login destination</p>} />
        <Route path="/forbidden" element={<p>Forbidden destination</p>} />
      </Routes>
    </MemoryRouter>
  );
}

describe("route guards", () => {
  beforeEach(() => {
    mockedUseAuth.mockReset();
  });

  it("shows a loading state while the session is being restored", () => {
    mockedUseAuth.mockReturnValue(authValue({ status: "loading" }));
    renderProtectedRoute();
    expect(screen.getByRole("status").textContent).toContain("Đang kiểm tra phiên");
  });

  it("redirects anonymous users to the shared login route", () => {
    mockedUseAuth.mockReturnValue(authValue({ status: "anonymous" }));
    renderProtectedRoute();
    expect(screen.getByText("Login destination")).toBeTruthy();
  });

  it("allows an authenticated user with the required role", () => {
    mockedUseAuth.mockReturnValue(authValue({
      status: "authenticated",
      user: {
        id: "citizen-1",
        email: "citizen@example.test",
        display_name: "Citizen",
        role_codes: ["CITIZEN"]
      }
    }));
    renderProtectedRoute();
    expect(screen.getByText("Protected content")).toBeTruthy();
  });

  it("redirects an authenticated user without the required role", () => {
    mockedUseAuth.mockReturnValue(authValue({
      status: "authenticated",
      user: {
        id: "staff-1",
        email: "staff@example.test",
        display_name: "Staff",
        role_codes: ["RECEIVER"]
      }
    }));
    renderProtectedRoute();
    expect(screen.getByText("Forbidden destination")).toBeTruthy();
  });

  it("permits RECEIVER for the staff workspace but does not grant ADMIN-only access", () => {
    mockedUseAuth.mockReturnValue(authValue({
      status: "authenticated",
      user: {
        id: "receiver-1",
        email: "receiver@example.test",
        display_name: "Receiver",
        role_codes: ["RECEIVER"]
      }
    }));

    const staffRoute = renderProtectedRoute(["RECEIVER", "ADMIN"]);
    expect(screen.getByText("Protected content")).toBeTruthy();
    staffRoute.unmount();

    renderProtectedRoute(["ADMIN"]);
    expect(screen.getByText("Forbidden destination")).toBeTruthy();
  });

  it("allows only ADMIN on an ADMIN-only route", () => {
    mockedUseAuth.mockReturnValue(authValue({
      status: "authenticated",
      user: {
        id: "admin-1",
        email: "admin@example.test",
        display_name: "Admin",
        role_codes: ["ADMIN"]
      }
    }));
    renderProtectedRoute(["ADMIN"]);
    expect(screen.getByText("Protected content")).toBeTruthy();
  });

  it("shows a retryable error state if session restoration fails", () => {
    mockedUseAuth.mockReturnValue(authValue({
      status: "error",
      error: "Backend unavailable."
    }));
    renderProtectedRoute();
    expect(screen.getByRole("alert").textContent).toContain("Không thể kiểm tra phiên");
    expect(screen.getByRole("button", { name: "Thử lại" })).toBeTruthy();
  });
});
