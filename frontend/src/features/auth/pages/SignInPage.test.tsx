import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useAuth, type AuthContextValue } from "../AuthContext";
import { authApi } from "../authApi";
import { SignInPage } from "./SignInPage";

vi.mock("../AuthContext", () => ({
  useAuth: vi.fn()
}));

vi.mock("../authApi", () => ({
  authApi: {
    loginStaff: vi.fn()
  }
}));

const mockedUseAuth = vi.mocked(useAuth);
const mockedAuthApi = vi.mocked(authApi);
const beginGoogleLogin = vi.fn();
const refreshSession = vi.fn().mockResolvedValue(undefined);

const authValue: AuthContextValue = {
  status: "anonymous",
  user: null,
  csrfToken: null,
  error: null,
  refreshSession,
  logout: vi.fn().mockResolvedValue(undefined),
  beginGoogleLogin,
  updateDisplayName: vi.fn()
};

describe("SignInPage", () => {
  beforeEach(() => {
    mockedUseAuth.mockReturnValue(authValue);
    beginGoogleLogin.mockReset();
    refreshSession.mockReset().mockResolvedValue(undefined);
    mockedAuthApi.loginStaff.mockReset();
  });

  it("starts the Google OIDC flow without asking for a Google password", async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter initialEntries={["/login"]}>
        <SignInPage />
      </MemoryRouter>
    );

    await user.click(screen.getByRole("button", { name: "Tiếp tục với Google" }));

    expect(beginGoogleLogin).toHaveBeenCalledTimes(1);
    expect(screen.getByLabelText("Mật khẩu cán bộ")).toBeTruthy();
    expect(screen.queryByText(/mật khẩu Google/i)).toBeTruthy();
  });

  it("uses the existing staff login API and restores the issued cookie session", async () => {
    mockedAuthApi.loginStaff.mockResolvedValue({
      id: "receiver-1",
      email: "receiver@example.test",
      display_name: "Receiver",
      role_codes: ["RECEIVER"]
    });
    const user = userEvent.setup();
    render(
      <MemoryRouter initialEntries={["/login"]}>
        <SignInPage />
      </MemoryRouter>
    );

    await user.type(screen.getByLabelText("Email cán bộ"), "receiver@example.test");
    await user.type(screen.getByLabelText("Mật khẩu cán bộ"), "staff-secret");
    await user.click(screen.getByRole("button", { name: "Đăng nhập cán bộ" }));

    expect(mockedAuthApi.loginStaff).toHaveBeenCalledWith(
      "receiver@example.test",
      "staff-secret"
    );
    expect(refreshSession).toHaveBeenCalledTimes(1);
  });

  it("shows a safe authentication message when staff credentials are rejected", async () => {
    mockedAuthApi.loginStaff.mockRejectedValue(
      new Error("Email hoặc mật khẩu cán bộ không chính xác.")
    );
    const user = userEvent.setup();
    render(
      <MemoryRouter initialEntries={["/login"]}>
        <SignInPage />
      </MemoryRouter>
    );

    await user.type(screen.getByLabelText("Email cán bộ"), "unknown@example.test");
    await user.type(screen.getByLabelText("Mật khẩu cán bộ"), "wrong");
    await user.click(screen.getByRole("button", { name: "Đăng nhập cán bộ" }));

    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(screen.getByText("Email hoặc mật khẩu cán bộ không chính xác.")).toBeTruthy();
    expect(refreshSession).not.toHaveBeenCalled();
  });

  it("displays a safe message for the backend callback failure code", () => {
    render(
      <MemoryRouter initialEntries={["/login?auth_error=google_signin_failed"]}>
        <SignInPage />
      </MemoryRouter>
    );

    expect(
      screen.getByText("Không thể hoàn tất xác thực Google. Bạn có thể thử đăng nhập lại.")
    ).toBeTruthy();
  });

  it("ignores inherited object property names as authentication error codes", () => {
    render(
      <MemoryRouter initialEntries={["/login?auth_error=constructor"]}>
        <SignInPage />
      </MemoryRouter>
    );

    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByRole("button", { name: "Tiếp tục với Google" })).toBeTruthy();
  });

  it("does not render arbitrary provider error text from the URL", () => {
    render(
      <MemoryRouter initialEntries={["/login?auth_error=access_denied&error_description=private"]}>
        <SignInPage />
      </MemoryRouter>
    );

    expect(screen.queryByText("private")).toBeNull();
    expect(screen.getByRole("button", { name: "Tiếp tục với Google" })).toBeTruthy();
  });
});
