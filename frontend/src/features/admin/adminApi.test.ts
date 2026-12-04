import { beforeEach, describe, expect, it, vi } from "vitest";
import { apiClient } from "../../shared/api/apiClient";
import { adminApi } from "./adminApi";

vi.mock("../../shared/api/apiClient", () => ({
  apiClient: {
    get: vi.fn(),
    post: vi.fn(),
    patch: vi.fn(),
    delete: vi.fn(),
    postForm: vi.fn(),
    requestBlob: vi.fn()
  }
}));

const mockedClient = vi.mocked(apiClient);

describe("adminApi report management", () => {
  beforeEach(() => vi.clearAllMocks());

  it("sends search, status, category, date and prediction filters to the Backend", async () => {
    mockedClient.get.mockResolvedValue({ data: [], meta: { page: 2, page_size: 10, total: 0 } } as never);
    const filters = {
      q: "RPT-001",
      status: "UNDER_REVIEW",
      category_code: "ROAD_DAMAGE",
      created_from: "2026-11-01",
      created_to: "2026-11-20",
      prediction_status: "INFERENCE_FAILED"
    };

    await adminApi.listReports(filters, 2, 10);

    expect(mockedClient.get).toHaveBeenCalledWith(
      expect.stringContaining("/api/v1/admin/reports?page=2&page_size=10"),
      { signal: undefined }
    );
    const requestedUrl = String(mockedClient.get.mock.calls[0][0]);
    const query = new URLSearchParams(requestedUrl.split("?")[1]);
    for (const [key, value] of Object.entries(filters)) {
      expect(query.get(key)).toBe(value);
    }
  });


  it("sends map filters and a bounded pagination request to the protected map endpoint", async () => {
    mockedClient.get.mockResolvedValue({
      data: [],
      meta: { page: 2, page_size: 50, total: 0 }
    } as never);
    const filters = {
      status: "IN_PROGRESS",
      category_code: "ROAD_DAMAGE",
      created_from: "2026-11-01",
      created_to: "2026-11-20"
    };

    await adminApi.listMapReports(filters, 2, 50);

    expect(mockedClient.get).toHaveBeenCalledWith(
      expect.stringContaining("/api/v1/admin/map/reports?page=2&page_size=50"),
      { signal: undefined }
    );
    const requestedUrl = String(mockedClient.get.mock.calls[0][0]);
    const query = new URLSearchParams(requestedUrl.split("?")[1]);
    for (const [key, value] of Object.entries(filters)) {
      expect(query.get(key)).toBe(value);
    }
  });

  it("omits empty map filters instead of sending placeholder values", async () => {
    mockedClient.get.mockResolvedValue({
      data: [],
      meta: { page: 1, page_size: 50, total: 0 }
    } as never);
    await adminApi.listMapReports({
      status: "",
      category_code: "",
      created_from: "",
      created_to: ""
    }, 1, 50);

    expect(mockedClient.get).toHaveBeenCalledWith(
      "/api/v1/admin/map/reports?page=1&page_size=50",
      { signal: undefined }
    );
  });

  it("sends the same non-empty dashboard filters to both aggregate endpoints", async () => {
    mockedClient.get.mockResolvedValue({ data: {} } as never);
    const filters = {
      status: "IN_PROGRESS",
      category_code: "ROAD_BRIDGE_INFRA_DAMAGE",
      created_from: "2026-11-01",
      created_to: "2026-11-20"
    };

    await adminApi.getDashboardSummary(filters);
    await adminApi.getDashboardCategories(filters);

    const summaryUrl = String(mockedClient.get.mock.calls[0][0]);
    const categoriesUrl = String(mockedClient.get.mock.calls[1][0]);
    const summaryQuery = new URLSearchParams(summaryUrl.split("?")[1]);
    const categoriesQuery = new URLSearchParams(categoriesUrl.split("?")[1]);

    expect(summaryUrl).toContain("/api/v1/admin/dashboard/summary?");
    expect(categoriesUrl).toContain("/api/v1/admin/dashboard/categories?");
    for (const [key, value] of Object.entries(filters)) {
      expect(summaryQuery.get(key)).toBe(value);
      expect(categoriesQuery.get(key)).toBe(value);
    }
    expect(summaryQuery.get("")).toBeNull();
    expect(summaryQuery.toString()).toBe(categoriesQuery.toString());
  });

  it("does not append empty dashboard query parameters", async () => {
    mockedClient.get.mockResolvedValue({ data: {} } as never);
    await adminApi.getDashboardSummary({
      status: "",
      category_code: "",
      created_from: "",
      created_to: ""
    });

    expect(mockedClient.get).toHaveBeenCalledWith(
      "/api/v1/admin/dashboard/summary",
      { signal: undefined }
    );
  });

  it("downloads staff attachments only through the protected API blob endpoint", async () => {
    const blob = new Blob(["image"], { type: "image/png" });
    mockedClient.requestBlob.mockResolvedValue(blob);

    const result = await adminApi.downloadAttachment("report/1", "attachment?1");

    expect(result).toBe(blob);
    expect(mockedClient.requestBlob).toHaveBeenCalledWith(
      "/api/v1/admin/reports/report%2F1/attachments/attachment%3F1",
      { signal: undefined }
    );
  });

  it("sends server-side sample filters and CSRF proofs for Dataset actions", async () => {
    mockedClient.get.mockResolvedValue({ data: [], meta: { page: 2, page_size: 10, total: 0 } } as never);
    mockedClient.post.mockResolvedValue({ data: {} } as never);
    mockedClient.delete.mockResolvedValue({ data: {} } as never);
    await adminApi.listDatasets(2, 10, undefined, "READY");
    await adminApi.listDatasetSamples("dataset-1", {
      q: "road 10%", category_code: "ROAD_BRIDGE_INFRA_DAMAGE", split: "TRAIN", labeling_status: "LABELED"
    }, 2, 10);
    await adminApi.createDataset({ dataset_name: "Dataset A", version_label: "v1" }, "csrf-token");
    await adminApi.deleteDatasetSample("sample-1", "csrf-token");
    expect(mockedClient.get).toHaveBeenNthCalledWith(1, "/api/v1/admin/datasets?page=2&page_size=10&status=READY", { signal: undefined });
    const sampleQuery = new URLSearchParams(String(mockedClient.get.mock.calls[1][0]).split("?")[1]);
    expect(sampleQuery.get("q")).toBe("road 10%");
    expect(sampleQuery.get("category_code")).toBe("ROAD_BRIDGE_INFRA_DAMAGE");
    expect(sampleQuery.get("split")).toBe("TRAIN");
    expect(sampleQuery.get("labeling_status")).toBe("LABELED");
    expect(mockedClient.post).toHaveBeenCalledWith("/api/v1/admin/datasets", { dataset_name: "Dataset A", version_label: "v1" }, { csrfToken: "csrf-token" });
    expect(mockedClient.delete).toHaveBeenCalledWith("/api/v1/admin/datasets/samples/sample-1", { csrfToken: "csrf-token" });
  });

  it("sends CSRF proof for review creation and workflow status changes", async () => {
    mockedClient.post.mockResolvedValue({ data: { id: "review-1", action_code: "CORRECTED" } } as never);
    mockedClient.patch.mockResolvedValue({
      data: { id: "report-1", from_status: "UNDER_REVIEW", status: "IN_PROGRESS" },
      meta: { audit_event_recorded: true }
    } as never);

    await adminApi.createReview(
      "report-1",
      {
        category_code: "ROAD_DAMAGE",
        prediction_id: "prediction-1",
        expected_latest_review_id: "review-0",
        expected_final_category_id: "category-0",
        note: "Đã kiểm tra"
      },
      "csrf-token"
    );
    await adminApi.changeReportStatus("report-1", "IN_PROGRESS", "UNDER_REVIEW", "csrf-token");

    expect(mockedClient.post).toHaveBeenCalledWith(
      "/api/v1/admin/reports/report-1/reviews",
      {
        category_code: "ROAD_DAMAGE",
        prediction_id: "prediction-1",
        expected_latest_review_id: "review-0",
        expected_final_category_id: "category-0",
        note: "Đã kiểm tra"
      },
      { csrfToken: "csrf-token" }
    );
    expect(mockedClient.patch).toHaveBeenCalledWith(
      "/api/v1/admin/reports/report-1/status",
      { status: "IN_PROGRESS", expected_status: "UNDER_REVIEW" },
      { csrfToken: "csrf-token" }
    );
  });
});

describe("adminApi Model Registry", () => {
  beforeEach(() => vi.clearAllMocks());

  it("sends model filters and pagination through the registry contract", async () => {
    mockedClient.get.mockResolvedValue({ data: [], meta: { page: 2, page_size: 10, total: 0 } } as never);
    await adminApi.listModels(2, 10, { status: "EVALUATED", modelFamily: "SVM" });
    const url = String(mockedClient.get.mock.calls[0][0]);
    const query = new URLSearchParams(url.split("?")[1]);
    expect(url).toContain("/api/v1/admin/models?");
    expect(query.get("page")).toBe("2");
    expect(query.get("page_size")).toBe("10");
    expect(query.get("status")).toBe("EVALUATED");
    expect(query.get("model_family")).toBe("SVM");
  });

  it("sends CSRF and optimistic active model expectation on lifecycle mutations", async () => {
    mockedClient.post.mockResolvedValue({ data: {}, meta: { audit_event_recorded: true } } as never);
    await adminApi.registerModel({ model_family: "NB", algorithm_name: "NB", version_label: "v1", text_representation: "tfidf", preprocessing_version: "prep-v1", label_schema_version: "taxonomy-v1", artifact_uri: "model.bin", artifact_checksum: "a".repeat(64) }, "csrf");
    await adminApi.approveModel("model-1", "csrf");
    await adminApi.activateModel("model-1", null, "csrf");
    await adminApi.rollbackModel("model-2", "model-1", "csrf");
    expect(mockedClient.post).toHaveBeenNthCalledWith(1, "/api/v1/admin/models", expect.any(Object), { csrfToken: "csrf" });
    expect(mockedClient.post).toHaveBeenNthCalledWith(2, "/api/v1/admin/models/model-1/approve", {}, { csrfToken: "csrf" });
    expect(mockedClient.post).toHaveBeenNthCalledWith(3, "/api/v1/admin/models/model-1/activate", { expected_active_model_id: null }, { csrfToken: "csrf" });
    expect(mockedClient.post).toHaveBeenNthCalledWith(4, "/api/v1/admin/models/model-2/rollback", { expected_active_model_id: "model-1" }, { csrfToken: "csrf" });
  });
});
