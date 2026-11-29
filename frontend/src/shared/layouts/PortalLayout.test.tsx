import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useAuth, type AuthContextValue } from "../../features/auth/AuthContext";
import { PortalLayout } from "./PortalLayout";

vi.mock("../../features/auth/AuthContext", () => ({
  useAuth: vi.fn()
}));

const mockedUseAuth = vi.mocked(useAuth);

const authValue: AuthContextValue = {
  status: "authenticated",
  user: {
    id: "portal-user",
    email: "portal@example.test",
    display_name: "Portal User",
    role_codes: ["CITIZEN"]
  },
  csrfToken: "csrf-in-memory",
  error: null,
  refreshSession: vi.fn().mockResolvedValue(undefined),
  logout: vi.fn().mockResolvedValue(undefined),
  beginGoogleLogin: vi.fn(),
  updateDisplayName: vi.fn()
};

describe("PortalLayout", () => {
  beforeEach(() => {
    mockedUseAuth.mockReturnValue(authValue);
  });

  it("renders shared Citizen navigation with a semantic current link", () => {
    render(
      <MemoryRouter>
        <PortalLayout portal="citizen">
          <p>Shared portal content</p>
        </PortalLayout>
      </MemoryRouter>
    );

    const navigation = screen.getByRole("navigation", {
      name: "Điều hướng Không gian người dân"
    });
    const homeLink = screen.getByRole("link", { name: "Tổng quan" });

    expect(navigation).toBeTruthy();
    expect(homeLink.getAttribute("href")).toBe("/citizen");
    expect(homeLink.getAttribute("aria-current")).toBe("page");
    expect(screen.getByText("Shared portal content")).toBeTruthy();
  });

  it("shows the active profile link in the Citizen shell", () => {
    render(
      <MemoryRouter initialEntries={["/citizen/profile"]}>
        <PortalLayout portal="citizen">
          <p>Citizen profile content</p>
        </PortalLayout>
      </MemoryRouter>
    );

    expect(screen.getByRole("link", { name: "Hồ sơ" }).getAttribute("href")).toBe("/citizen/profile");
    expect(screen.getByRole("link", { name: "Hồ sơ" }).getAttribute("aria-current")).toBe("page");
    expect(screen.getByRole("link", { name: "Tổng quan" }).getAttribute("aria-current")).toBeNull();
  });

  it("shows report history navigation as current on a citizen report detail route", () => {
    render(
      <MemoryRouter initialEntries={["/citizen/reports/report-1"]}>
        <PortalLayout portal="citizen">
          <p>Citizen report detail</p>
        </PortalLayout>
      </MemoryRouter>
    );

    const historyLink = screen.getByRole("link", { name: "Lịch sử phản ánh" });
    expect(historyLink.getAttribute("href")).toBe("/citizen/reports");
    expect(historyLink.getAttribute("aria-current")).toBe("page");
    expect(screen.getByRole("link", { name: "Tổng quan" }).getAttribute("aria-current")).toBeNull();
  });

  it("reuses the shared navigation in the Admin shell without adding Admin modules", () => {
    render(
      <MemoryRouter>
        <PortalLayout portal="admin">
          <p>Admin foundation placeholder</p>
        </PortalLayout>
      </MemoryRouter>
    );

    const navigation = screen.getByRole("navigation", {
      name: "Điều hướng Không gian quản trị"
    });

    expect(navigation).toBeTruthy();
    expect(screen.getByRole("link", { name: "Tổng quan" }).getAttribute("href")).toBe("/admin");
    expect(screen.getByText("Admin foundation placeholder")).toBeTruthy();
  });
});
