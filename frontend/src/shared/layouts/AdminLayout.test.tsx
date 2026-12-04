import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useAuth, type AuthContextValue } from "../../features/auth/AuthContext";
import { AdminLayout } from "./AdminLayout";

vi.mock("../../features/auth/AuthContext", () => ({
  useAuth: vi.fn()
}));

const mockedUseAuth = vi.mocked(useAuth);
const logout = vi.fn().mockResolvedValue(undefined);

function authValue(roles: string[]): AuthContextValue {
  return {
    status: "authenticated",
    user: {
      id: "staff-user",
      email: "staff@example.test",
      display_name: "Staff User",
      role_codes: roles
    },
    csrfToken: "csrf-memory",
    error: null,
    refreshSession: vi.fn().mockResolvedValue(undefined),
    logout,
    beginGoogleLogin: vi.fn(),
    updateDisplayName: vi.fn()
  };
}

function renderAdmin(path: string, roles: string[]) {
  mockedUseAuth.mockReturnValue(authValue(roles));
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/admin" element={<AdminLayout />}>
          <Route path="dashboard" element={<p>Dashboard view</p>} />
          <Route path="reports" element={<p>Reports view</p>} />
          <Route path="map" element={<p>Report map view</p>} />
          <Route path="datasets" element={<p>Datasets view</p>} />
          <Route path="models" element={<p>Models view</p>} />
        </Route>
      </Routes>
    </MemoryRouter>
  );
}

describe("AdminLayout", () => {
  beforeEach(() => {
    logout.mockClear();
  });

  it("renders the independent Admin sidebar, header and breadcrumb", () => {
    renderAdmin("/admin/dashboard", ["RECEIVER"]);

    expect(screen.getByRole("navigation", { name: "Các chức năng quản trị" })).toBeTruthy();
    expect(screen.getByRole("link", { name: /Tổng quan/ }).getAttribute("aria-current")).toBe("page");
    expect(screen.getByText("Dashboard view")).toBeTruthy();
    const breadcrumb = screen.getByLabelText("Breadcrumb");
    expect(breadcrumb.querySelector('[aria-current="page"]')?.textContent).toBe("Tổng quan");
    expect(screen.getByText("Cán bộ tiếp nhận")).toBeTruthy();
  });

  it("shows only navigation backed by the current receiver/admin roles", () => {
    const receiver = renderAdmin("/admin/reports", ["RECEIVER"]);
    expect(screen.getByRole("link", { name: /Phản ánh/ })).toBeTruthy();
    expect(screen.getByRole("link", { name: /Bản đồ/ })).toBeTruthy();
    expect(screen.getByRole("link", { name: /Bộ dữ liệu/ })).toBeTruthy();
    expect(screen.getByRole("link", { name: /Mô hình AI/ })).toBeTruthy();
    receiver.unmount();

    renderAdmin("/admin/models", ["ADMIN"]);
    expect(screen.getByRole("link", { name: /Bộ dữ liệu/ })).toBeTruthy();
    expect(screen.getByRole("link", { name: /Mô hình AI/ })).toBeTruthy();
    expect(screen.getByText("Quản trị viên")).toBeTruthy();
  });

  it("exposes a keyboard-operable mobile navigation toggle", async () => {
    const user = userEvent.setup();
    renderAdmin("/admin/dashboard", ["ADMIN"]);

    const toggle = screen.getByRole("button", { name: "Mở hoặc đóng điều hướng" });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    await user.click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    await user.click(screen.getByRole("button", { name: "Đóng điều hướng" }));
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
  });
});
