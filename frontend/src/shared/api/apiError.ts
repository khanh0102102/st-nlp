export interface ApiErrorPayload {
  readonly code?: string;
  readonly message?: string;
  readonly detail?: unknown;
}

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly requestId: string | null;
  readonly retryAfterSeconds: number | null;
  readonly details: unknown;

  constructor(
    message: string,
    options: {
      status?: number;
      code?: string;
      requestId?: string | null;
      retryAfterSeconds?: number | null;
      details?: unknown;
      cause?: unknown;
    } = {}
  ) {
    super(message, { cause: options.cause });
    this.name = "ApiError";
    this.status = options.status ?? 0;
    this.code = options.code ?? "API_ERROR";
    this.requestId = options.requestId ?? null;
    this.retryAfterSeconds = options.retryAfterSeconds ?? null;
    this.details = options.details;
  }
}

export function isApiError(error: unknown): error is ApiError {
  return error instanceof ApiError;
}

export function isUnauthorizedError(error: unknown): error is ApiError {
  return isApiError(error) && error.status === 401;
}

export function toErrorMessage(error: unknown): string {
  if (error instanceof Error && error.message.trim()) {
    return error.message;
  }

  return "Đã xảy ra lỗi không xác định. Vui lòng thử lại.";
}

export function createHttpError(
  status: number,
  payload: unknown,
  headers: Headers
): ApiError {
  const record = isRecord(payload) ? payload : null;
  const detail = record?.detail;
  const message =
    (typeof detail === "string" && detail) ||
    (typeof record?.message === "string" && record.message) ||
    (typeof payload === "string" && payload) ||
    defaultHttpMessage(status);

  const code =
    (typeof record?.code === "string" && record.code) ||
    `HTTP_${status}`;

  const retryAfterHeader = headers.get("Retry-After");
  const parsedRetryAfter = retryAfterHeader ? Number(retryAfterHeader) : NaN;

  return new ApiError(message, {
    status,
    code,
    requestId: headers.get("X-Request-ID"),
    retryAfterSeconds:
      Number.isFinite(parsedRetryAfter) && parsedRetryAfter >= 0
        ? parsedRetryAfter
        : null,
    details: detail ?? payload
  });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function defaultHttpMessage(status: number): string {
  switch (status) {
    case 400:
      return "Yêu cầu không hợp lệ.";
    case 401:
      return "Phiên đăng nhập không còn hiệu lực. Vui lòng đăng nhập lại.";
    case 403:
      return "Bạn không có quyền thực hiện thao tác này.";
    case 404:
      return "Không tìm thấy tài nguyên được yêu cầu.";
    case 409:
      return "Dữ liệu đã thay đổi hoặc xảy ra xung đột.";
    case 422:
      return "Dữ liệu gửi lên không hợp lệ.";
    case 429:
      return "Bạn đã thực hiện quá nhiều yêu cầu. Vui lòng thử lại sau.";
    default:
      return status >= 500
        ? "Dịch vụ đang gặp sự cố. Vui lòng thử lại sau."
        : "Không thể hoàn thành yêu cầu.";
  }
}
