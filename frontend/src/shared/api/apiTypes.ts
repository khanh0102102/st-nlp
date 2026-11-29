export interface ApiEnvelope<TData, TMeta = Record<string, unknown>> {
  data: TData;
  meta?: TMeta;
}

export interface PaginationMeta {
  page: number;
  page_size: number;
  total: number;
}

export interface ApiPage<TItem> {
  data: TItem[];
  meta: PaginationMeta;
}

export interface HealthResponse {
  status?: string;
  [key: string]: unknown;
}

export type ApiMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
