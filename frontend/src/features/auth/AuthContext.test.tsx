import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../../shared/api/apiError";
import { apiClient } from "../../shared/api/apiClient";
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

function response(status: number, payload: unknown): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: new Headers({ "Content-Type": "application/json" }),
    text: vi.fn().mockResolvedValue(JSON.stringify(payload))
  } as unknown as Response;
}

function AuthProbe() {
  const {
    status,
    user,
    csrfToken,
    logout,
    refreshSession,
    beginGoogleLogin,
    updateDisplayName
  } = useAuth();

  return (
    <div>
      <p data-testid="auth-status">{status}</p>
      <p data-testid="auth-user">{user?.id ?? "none"}</p>
      <p data-testid="auth-display-name">{user?.display_name ?? "none"}</p>
      <p data-testid="csrf-token">{csrfToken ?? "none"}</p>
      <button type="button" onClick={() => void refreshSession()}>Refresh</button>
      <button type="button" onClick={() => void logout()}>Logout</button>
      <button type="button" onClick={beginGoogleLogin}>Google login</button>
      <button type="button" onClick={() => updateDisplayName("Updated citizen")}>Update profile name</button>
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

  it("refreshes the in-memory token when Backend rejects an expired CSRF proof", async () => {
    mockedAuthApi.getCurrentUser.mockResolvedValue(testUser);
    mockedAuthApi.getCsrfToken
      .mockResolvedValueOnce({ csrf_token: "csrf-original" })
      .mockResolvedValueOnce({ csrf_token: "csrf-rotated" });

    const fetchMock = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(response(403, { detail: "CSRF validation failed." }))
      .mockResolvedValueOnce(response(201, { data: { id: "report-1" } }));
    vi.stubGlobal("fetch", fetchMock);

    render(
      <AuthProvider>
        <AuthProbe />
      </AuthProvider>
    );

    await screen.findByText("authenticated");
    await apiClient.post("/api/v1/citizen/reports", { raw_content: "Test" }, {
      csrfToken: "csrf-original"
    });

    await waitFor(() => {
      expect(screen.getByTestId("csrf-token").textContent).toBe("csrf-rotated");
    });
    expect(mockedAuthApi.getCsrfToken).toHaveBeenCalledTimes(2);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const retryHeaders = new Headers(fetchMock.mock.calls[1]?.[1]?.headers);
    expect(retryHeaders.get("X-CSRF-Token")).toBe("csrf-rotated");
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

  it("synchronizes a successfully updated profile name into the shared session view", async () => {
    mockedAuthApi.getCurrentUser.mockResolvedValue(testUser);
    mockedAuthApi.getCsrfToken.mockResolvedValue({ csrf_token: "csrf-memory-token" });
    const user = userEvent.setup();

    render(
      <AuthProvider>
        <AuthProbe />
      </AuthProvider>
    );

    await screen.findByText("authenticated");
    await user.click(screen.getByRole("button", { name: "Update profile name" }));

    expect(screen.getByTestId("auth-display-name").textContent).toBe("Updated citizen");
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
