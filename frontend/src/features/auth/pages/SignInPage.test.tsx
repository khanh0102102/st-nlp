import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useAuth, type AuthContextValue } from "../AuthContext";
import { SignInPage } from "./SignInPage";

vi.mock("../AuthContext", () => ({
  useAuth: vi.fn()
}));

const mockedUseAuth = vi.mocked(useAuth);
const beginGoogleLogin = vi.fn();

const authValue: AuthContextValue = {
  status: "anonymous",
  user: null,
  csrfToken: null,
  error: null,
  refreshSession: vi.fn().mockResolvedValue(undefined),
  logout: vi.fn().mockResolvedValue(undefined),
  beginGoogleLogin,
  updateDisplayName: vi.fn()
};

describe("SignInPage", () => {
  beforeEach(() => {
    mockedUseAuth.mockReturnValue(authValue);
    beginGoogleLogin.mockReset();
  });

  it("starts the backend Google OIDC flow and never asks for a Google password", async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter initialEntries={["/login"]}>
        <SignInPage />
      </MemoryRouter>
    );

    await user.click(screen.getByRole("button", { name: "Tiếp tục với Google" }));

    expect(beginGoogleLogin).toHaveBeenCalledTimes(1);
    expect(screen.queryByLabelText(/mật khẩu/i)).toBeNull();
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
