import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../../shared/api/apiError";
import { AuthProvider, useAuth } from "./AuthContext";
import { authApi } from "./authApi";

vi.mock("./authApi", () => ({
  authApi: {
    getCurrentUser: vi.fn(),
    getCsrfToken: vi.fn(),
    logout: vi.fn(),
    beginGoogleLogin: vi.fn()
  }
}));

const mockedAuthApi = vi.mocked(authApi);

const testUser = {
  id: "user-1",
  email: "citizen@example.test",
  display_name: "Test Citizen",
  role_codes: ["CITIZEN"],
  auth_provider: "GOOGLE"
};

function AuthProbe() {
  const {
    status,
    user,
    csrfToken,
    logout,
    refreshSession,
    beginGoogleLogin
  } = useAuth();

  return (
    <div>
      <p data-testid="auth-status">{status}</p>
      <p data-testid="auth-user">{user?.id ?? "none"}</p>
      <p data-testid="csrf-token">{csrfToken ?? "none"}</p>
      <button type="button" onClick={() => void refreshSession()}>Refresh</button>
      <button type="button" onClick={() => void logout()}>Logout</button>
      <button type="button" onClick={beginGoogleLogin}>Google login</button>
    </div>
  );
}

describe("AuthProvider", () => {
  beforeEach(() => {
    mockedAuthApi.getCurrentUser.mockReset();
    mockedAuthApi.getCsrfToken.mockReset();
    mockedAuthApi.logout.mockReset();
    mockedAuthApi.beginGoogleLogin.mockReset();
  });

  it("restores the backend cookie session and keeps the CSRF token in context memory", async () => {
    mockedAuthApi.getCurrentUser.mockResolvedValue(testUser);
    mockedAuthApi.getCsrfToken.mockResolvedValue({ csrf_token: "csrf-memory-token" });

    render(
      <AuthProvider>
        <AuthProbe />
      </AuthProvider>
    );

    await waitFor(() => {
      expect(screen.getByTestId("auth-status").textContent).toBe("authenticated");
    });

    expect(screen.getByTestId("auth-user").textContent).toBe("user-1");
    expect(screen.getByTestId("csrf-token").textContent).toBe("csrf-memory-token");
    expect(mockedAuthApi.getCurrentUser).toHaveBeenCalledTimes(1);
  });

  it("treats an expired or missing backend session as anonymous", async () => {
    mockedAuthApi.getCurrentUser.mockRejectedValue(
      new ApiError("Authentication required.", { status: 401, code: "HTTP_401" })
    );

    render(
      <AuthProvider>
        <AuthProbe />
      </AuthProvider>
    );

    await waitFor(() => {
      expect(screen.getByTestId("auth-status").textContent).toBe("anonymous");
    });

    expect(screen.getByTestId("csrf-token").textContent).toBe("none");
    expect(mockedAuthApi.getCsrfToken).not.toHaveBeenCalled();
  });

  it("sends logout with the current CSRF token and clears the in-memory session", async () => {
    mockedAuthApi.getCurrentUser.mockResolvedValue(testUser);
    mockedAuthApi.getCsrfToken.mockResolvedValue({ csrf_token: "csrf-for-logout" });
    mockedAuthApi.logout.mockResolvedValue(undefined);

    const user = userEvent.setup();

    render(
      <AuthProvider>
        <AuthProbe />
      </AuthProvider>
    );

    await screen.findByText("authenticated");
    await user.click(screen.getByRole("button", { name: "Logout" }));

    await waitFor(() => {
      expect(screen.getByTestId("auth-status").textContent).toBe("anonymous");
    });
    expect(mockedAuthApi.logout).toHaveBeenCalledWith("csrf-for-logout");
  });

  it("keeps provider failure distinct from an anonymous session", async () => {
    mockedAuthApi.getCurrentUser.mockRejectedValue(new Error("Backend unavailable."));

    render(
      <AuthProvider>
        <AuthProbe />
      </AuthProvider>
    );

    await waitFor(() => {
      expect(screen.getByTestId("auth-status").textContent).toBe("error");
    });
  });
});
