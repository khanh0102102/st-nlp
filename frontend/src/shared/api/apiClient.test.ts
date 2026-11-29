import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "./apiError";
import {
  apiClient,
  registerCsrfTokenProvider,
  subscribeToUnauthorized
} from "./apiClient";

function mockResponse(
  status: number,
  payload: unknown,
  extraHeaders: Record<string, string> = {}
): Response {
  const headers = new Headers({
    "Content-Type": "application/json",
    ...extraHeaders
  });

  return {
    ok: status >= 200 && status < 300,
    status,
    headers,
    text: vi.fn().mockResolvedValue(
      payload === undefined ? "" : JSON.stringify(payload)
    ),
    blob: vi.fn().mockResolvedValue(new Blob(["file-content"]))
  } as unknown as Response;
}

describe("apiClient", () => {
  const fetchMock = vi.fn<typeof fetch>();

  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("sends cookie credentials and parses a typed JSON response", async () => {
    fetchMock.mockResolvedValue(mockResponse(200, { data: "ready" }));

    const response = await apiClient.get<{ data: string }>("/api/v1/test");

    expect(response.data).toBe("ready");
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/v1/test",
      expect.objectContaining({
        method: "GET",
        credentials: "include"
      })
    );
  });

  it("adds the CSRF header and JSON content type to unsafe requests", async () => {
    fetchMock.mockResolvedValue(mockResponse(201, { data: { id: "r-1" } }));

    await apiClient.post("/api/v1/citizen/reports", { raw_content: "Test" }, {
      csrfToken: "csrf-value"
    });

    const requestInit = fetchMock.mock.calls[0]?.[1];
    const headers = new Headers(requestInit?.headers);

    expect(headers.get("X-CSRF-Token")).toBe("csrf-value");
    expect(headers.get("Content-Type")).toBe("application/json");
  });

  it("rejects unsafe requests without a CSRF token before network access", async () => {
    await expect(
      apiClient.post("/api/v1/citizen/reports", { raw_content: "Test" })
    ).rejects.toMatchObject({
      code: "CSRF_TOKEN_MISSING"
    });

    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("refreshes an expired CSRF token and retries the unsafe request once", async () => {
    const refreshToken = vi.fn().mockResolvedValue("csrf-refreshed");
    const unregister = registerCsrfTokenProvider(refreshToken);
    fetchMock
      .mockResolvedValueOnce(mockResponse(403, { detail: "CSRF validation failed." }))
      .mockResolvedValueOnce(mockResponse(201, { data: { id: "report-1" } }));

    try {
      const result = await apiClient.post<{ data: { id: string } }>(
        "/api/v1/citizen/reports",
        { raw_content: "Test" },
        { csrfToken: "csrf-expired" }
      );

      expect(result.data.id).toBe("report-1");
      expect(refreshToken).toHaveBeenCalledTimes(1);
      expect(fetchMock).toHaveBeenCalledTimes(2);
      const firstHeaders = new Headers(fetchMock.mock.calls[0]?.[1]?.headers);
      const retryHeaders = new Headers(fetchMock.mock.calls[1]?.[1]?.headers);
      expect(firstHeaders.get("X-CSRF-Token")).toBe("csrf-expired");
      expect(retryHeaders.get("X-CSRF-Token")).toBe("csrf-refreshed");
    } finally {
      unregister();
    }
  });

  it("does not refresh CSRF for unrelated forbidden responses", async () => {
    const refreshToken = vi.fn().mockResolvedValue("csrf-refreshed");
    const unregister = registerCsrfTokenProvider(refreshToken);
    fetchMock.mockResolvedValue(
      mockResponse(403, { detail: "A trusted Origin header is required." })
    );

    try {
      await expect(
        apiClient.post("/api/v1/citizen/reports", {}, { csrfToken: "csrf-value" })
      ).rejects.toMatchObject({
        status: 403,
        message: "A trusted Origin header is required."
      });
      expect(refreshToken).not.toHaveBeenCalled();
      expect(fetchMock).toHaveBeenCalledTimes(1);
    } finally {
      unregister();
    }
  });

  it("converts HTTP errors and preserves request tracing metadata", async () => {
    fetchMock.mockResolvedValue(
      mockResponse(
        422,
        { detail: "Report content is required." },
        { "X-Request-ID": "request-123" }
      )
    );

    await expect(
      apiClient.post("/api/v1/citizen/reports", {}, { csrfToken: "csrf" })
    ).rejects.toMatchObject({
      name: "ApiError",
      status: 422,
      code: "HTTP_422",
      message: "Report content is required.",
      requestId: "request-123"
    });
  });

  it("notifies session observers when the backend returns 401", async () => {
    const listener = vi.fn();
    const unsubscribe = subscribeToUnauthorized(listener);
    fetchMock.mockResolvedValue(mockResponse(401, { detail: "Authentication required." }));

    try {
      await expect(apiClient.get("/api/v1/auth/me")).rejects.toBeInstanceOf(ApiError);
      expect(listener).toHaveBeenCalledTimes(1);
    } finally {
      unsubscribe();
    }
  });

  it("maps a request timeout to a stable API error", async () => {
    vi.useFakeTimers();
    fetchMock.mockImplementation(
      (_input, init) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener(
            "abort",
            () => reject(new DOMException("Aborted", "AbortError")),
            { once: true }
          );
        })
    );

    const timeoutAssertion = expect(
      apiClient.get("/api/v1/slow", { timeoutMs: 100 })
    ).rejects.toMatchObject({
      name: "ApiError",
      code: "REQUEST_TIMEOUT"
    });

    await vi.advanceTimersByTimeAsync(101);
    await timeoutAssertion;
  });

  it("does not set Content-Type for multipart form uploads", async () => {
    fetchMock.mockResolvedValue(mockResponse(201, { data: { id: "a-1" } }));
    const formData = new FormData();
    formData.append("file", new Blob(["image-bytes"]), "evidence.png");

    await apiClient.postForm("/api/v1/citizen/reports/r-1/attachments", formData, {
      csrfToken: "csrf"
    });

    const headers = new Headers(fetchMock.mock.calls[0]?.[1]?.headers);
    expect(headers.has("Content-Type")).toBe(false);
  });
});
