import { ApiError, createHttpError } from "./apiError";
import type { ApiMethod } from "./apiTypes";

type ApiRequestOptions = {
  method?: ApiMethod;
  headers?: HeadersInit;
  body?: BodyInit | null;
  json?: unknown;
  csrfToken?: string | null;
  skipCsrf?: boolean;
  signal?: AbortSignal;
  timeoutMs?: number;
};

type CsrfTokenProvider = () => Promise<string>;

const DEFAULT_TIMEOUT_MS = parseTimeout(import.meta.env.VITE_API_TIMEOUT_MS);
const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL ?? "").trim().replace(/\/+$/, "");
const UNSAFE_METHODS = new Set<ApiMethod>(["POST", "PUT", "PATCH", "DELETE"]);
const unauthorizedListeners = new Set<() => void>();
let csrfTokenProvider: CsrfTokenProvider | null = null;
let csrfRefreshInFlight: Promise<string> | null = null;

export function buildApiUrl(path: string): string {
  if (!path.startsWith("/") || path.startsWith("//")) {
    throw new ApiError("API path must be a same-origin absolute path.", {
      code: "INVALID_API_PATH"
    });
  }

  return `${API_BASE_URL}${path}`;
}

export function subscribeToUnauthorized(
  listener: () => void
): () => void {
  unauthorizedListeners.add(listener);
  return () => unauthorizedListeners.delete(listener);
}

export function registerCsrfTokenProvider(
  provider: CsrfTokenProvider
): () => void {
  csrfTokenProvider = provider;
  return () => {
    if (csrfTokenProvider === provider) {
      csrfTokenProvider = null;
      csrfRefreshInFlight = null;
    }
  };
}

function notifyUnauthorized(): void {
  for (const listener of unauthorizedListeners) {
    try {
      listener();
    } catch {
      // A session observer must not prevent the original HTTP error from surfacing.
    }
  }
}

async function refreshCsrfToken(): Promise<string> {
  if (!csrfTokenProvider) {
    throw new ApiError("Không thể làm mới CSRF token.", {
      status: 403,
      code: "CSRF_REFRESH_UNAVAILABLE"
    });
  }

  if (!csrfRefreshInFlight) {
    csrfRefreshInFlight = csrfTokenProvider().finally(() => {
      csrfRefreshInFlight = null;
    });
  }

  return csrfRefreshInFlight;
}

function isCsrfValidationFailure(payload: unknown): boolean {
  if (typeof payload !== "object" || payload === null || Array.isArray(payload)) {
    return false;
  }

  return "detail" in payload && payload.detail === "CSRF validation failed.";
}

class ApiClient {
  async get<TResponse>(
    path: string,
    options: Omit<ApiRequestOptions, "method" | "body" | "json"> = {}
  ): Promise<TResponse> {
    return this.request<TResponse>(path, { ...options, method: "GET" });
  }

  async post<TResponse>(
    path: string,
    json: unknown,
    options: Omit<ApiRequestOptions, "method" | "body"> = {}
  ): Promise<TResponse> {
    return this.request<TResponse>(path, { ...options, method: "POST", json });
  }

  async postForm<TResponse>(
    path: string,
    body: FormData,
    options: Omit<ApiRequestOptions, "method" | "json"> = {}
  ): Promise<TResponse> {
    return this.request<TResponse>(path, { ...options, method: "POST", body });
  }

  async patch<TResponse>(
    path: string,
    json: unknown,
    options: Omit<ApiRequestOptions, "method" | "body"> = {}
  ): Promise<TResponse> {
    return this.request<TResponse>(path, { ...options, method: "PATCH", json });
  }

  async delete<TResponse>(
    path: string,
    options: Omit<ApiRequestOptions, "method" | "body" | "json"> = {}
  ): Promise<TResponse> {
    return this.request<TResponse>(path, { ...options, method: "DELETE" });
  }

  async request<TResponse>(
    path: string,
    options: ApiRequestOptions = {}
  ): Promise<TResponse> {
    const method = options.method ?? "GET";
    let response = await this.execute(path, options);
    let payload = await readResponsePayload(response);

    // The backend CSRF token expires before the cookie session. Only retry an
    // unsafe request when the backend explicitly reports CSRF validation failure.
    // The middleware rejects this before the endpoint executes, so one replay
    // with a freshly issued token cannot duplicate a completed business action.
    if (
      !response.ok &&
      response.status === 403 &&
      UNSAFE_METHODS.has(method) &&
      !options.skipCsrf &&
      isCsrfValidationFailure(payload) &&
      csrfTokenProvider
    ) {
      let refreshedToken: string;
      try {
        refreshedToken = await refreshCsrfToken();
      } catch (error) {
        throw new ApiError("Không thể làm mới phiên bảo mật. Vui lòng thử lại.", {
          status: 403,
          code: "CSRF_REFRESH_FAILED",
          cause: error
        });
      }

      response = await this.execute(path, {
        ...options,
        csrfToken: refreshedToken
      });
      payload = await readResponsePayload(response);
    }

    if (!response.ok) {
      if (response.status === 401) {
        notifyUnauthorized();
      }
      throw createHttpError(response.status, payload, response.headers);
    }

    return payload as TResponse;
  }

  async requestBlob(
    path: string,
    options: Omit<ApiRequestOptions, "json"> = {}
  ): Promise<Blob> {
    const response = await this.execute(path, options);

    if (!response.ok) {
      const payload = await readResponsePayload(response);
      if (response.status === 401) {
        notifyUnauthorized();
      }
      throw createHttpError(response.status, payload, response.headers);
    }

    return response.blob();
  }

  private async execute(
    path: string,
    options: ApiRequestOptions
  ): Promise<Response> {
    const method = options.method ?? "GET";
    const headers = new Headers(options.headers);
    headers.set("Accept", "application/json");

    if (UNSAFE_METHODS.has(method) && !options.skipCsrf) {
      if (!options.csrfToken) {
        throw new ApiError("CSRF token is required for this request.", {
          code: "CSRF_TOKEN_MISSING"
        });
      }
      headers.set("X-CSRF-Token", options.csrfToken);
    }

    let body = options.body;
    if (options.json !== undefined) {
      headers.set("Content-Type", "application/json");
      body = JSON.stringify(options.json);
    }

    const controller = new AbortController();
    let timedOut = false;
    const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    const timeoutId = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);

    const handleExternalAbort = (): void => {
      controller.abort(options.signal?.reason);
    };

    if (options.signal?.aborted) {
      handleExternalAbort();
    } else {
      options.signal?.addEventListener("abort", handleExternalAbort, {
        once: true
      });
    }

    try {
      const init: RequestInit = {
        method,
        headers,
        credentials: "include",
        signal: controller.signal
      };

      if (body !== undefined) {
        init.body = body;
      }

      return await fetch(buildApiUrl(path), init);
    } catch (error) {
      if (timedOut) {
        throw new ApiError("Yêu cầu đã hết thời gian chờ.", {
          code: "REQUEST_TIMEOUT",
          cause: error
        });
      }

      if (options.signal?.aborted) {
        throw options.signal.reason ?? error;
      }

      throw new ApiError("Không thể kết nối đến máy chủ.", {
        code: "NETWORK_ERROR",
        cause: error
      });
    } finally {
      clearTimeout(timeoutId);
      options.signal?.removeEventListener("abort", handleExternalAbort);
    }
  }
}

async function readResponsePayload(response: Response): Promise<unknown> {
  if (response.status === 204) {
    return undefined;
  }

  const text = await response.text();
  if (!text) {
    return undefined;
  }

  try {
    return JSON.parse(text) as unknown;
  } catch {
    if (response.ok) {
      throw new ApiError("Máy chủ trả về dữ liệu không đúng định dạng JSON.", {
        status: response.status,
        code: "INVALID_RESPONSE_FORMAT",
        requestId: response.headers.get("X-Request-ID")
      });
    }
    return text;
  }
}

function parseTimeout(value: string | undefined): number {
  if (!value) {
    return 15_000;
  }

  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 1_000 && parsed <= 120_000
    ? parsed
    : 15_000;
}

export const apiClient = new ApiClient();
