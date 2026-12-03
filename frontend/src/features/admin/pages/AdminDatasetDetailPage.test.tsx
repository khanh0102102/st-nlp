import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router";
import { ApiError } from "../../../shared/api/apiError";
import { adminApi } from "../adminApi";
import { AdminDatasetDetailPage } from "./AdminDatasetDetailPage";

vi.mock("../../auth/AuthContext", () => ({ useAuth: () => ({ csrfToken: "csrf-test-token" }) }));
vi.mock("../adminApi", () => ({
  adminApi: {
    getDataset: vi.fn(), getCategories: vi.fn(), listDatasetSamples: vi.fn(),
    createDatasetSample: vi.fn(), updateDatasetSample: vi.fn(), deleteDatasetSample: vi.fn(),
    updateDataset: vi.fn(), validateDataset: vi.fn(), createDatasetVersion: vi.fn()
  }
}));

const category = { id: "category-1", category_code: "ROAD_BRIDGE_INFRA_DAMAGE", category_name: "Hư hỏng hạ tầng đường bộ", sort_order: 1 };
const dataset = {
  id: "dataset-1", dataset_name: "Traffic dataset", version_label: "v1",
  parent_dataset_id: null, dataset_status: "DRAFT", label_schema_version: "stnlp-11-categories-v1",
  split_config: {}, sample_count: 1, class_distribution: { ROAD_BRIDGE_INFRA_DAMAGE: 1 },
  validation_report_uri: null, provenance_summary: { source: "manual" },
  created_by: "staff-1", created_at: "2026-12-01T10:00:00Z", frozen_at: null
};
const sample = {
  id: "sample-1", dataset_id: "dataset-1", text_content: "Đường có ổ gà lớn.", category,
  labeling_status: "LABELED", split: "TRAIN", source_type: "MANUAL",
  source_report_id: "report-123", source_review_id: "review-456", text_fingerprint: "a".repeat(64),
  label_guideline_version: null, created_at: "2026-12-01T10:00:00Z", updated_at: "2026-12-01T10:00:00Z"
} as const;
function renderPage() {
  return render(<MemoryRouter initialEntries={["/admin/datasets/dataset-1"]}>
    <Routes><Route path="/admin/datasets/:datasetId" element={<AdminDatasetDetailPage />} /></Routes>
  </MemoryRouter>);
}

describe("AdminDatasetDetailPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(adminApi.getDataset).mockResolvedValue({ data: dataset });
    vi.mocked(adminApi.getCategories).mockResolvedValue({ data: [category] });
    vi.mocked(adminApi.listDatasetSamples).mockResolvedValue({ data: [sample], meta: { page: 1, page_size: 20, total: 1 } });
  });
  afterEach(cleanup);

  it("renders metadata and separately labels sample and Dataset snapshot fingerprints", async () => {
    const user = userEvent.setup();
    vi.mocked(adminApi.validateDataset).mockResolvedValue({
      data: {
        dataset_id: "dataset-1", dataset_name: "Traffic dataset", version_label: "v1",
        label_schema_version: "stnlp-11-categories-v1", dataset_fingerprint: "b".repeat(64),
        valid: false, issues: ["TRAIN split is missing categories: OTHER"], sample_count: 1,
        labeled_sample_count: 1, split_counts: { TRAIN: 1, VALIDATION: 0, TEST: 0 },
        class_distribution: { ROAD_BRIDGE_INFRA_DAMAGE: 1 }
      },
      meta: { dataset_status: "DRAFT", audit_event_recorded: true }
    });
    renderPage();
    expect(await screen.findByText("Traffic dataset")).toBeTruthy();
    expect(screen.getByText("Creator ID")).toBeTruthy();
    expect(screen.getByText("Provenance summary (read-only)")).toBeTruthy();
    expect(screen.getByText(/Sample fingerprint/)).toBeTruthy();
    expect(screen.getByText("a".repeat(64))).toBeTruthy();
    expect(screen.getByText(/Source report ID/)).toBeTruthy();
    expect(screen.getByText("report-123")).toBeTruthy();
    expect(screen.getByText("review-456")).toBeTruthy();
    expect(screen.getByText(/Cập nhật/)).toBeTruthy();
    expect((screen.getByRole("searchbox", { name: "Tìm nội dung (server-side)" }) as HTMLInputElement).maxLength).toBe(100);
    await user.click(screen.getByRole("button", { name: "Validate Dataset" }));
    expect(await screen.findByText("b".repeat(64))).toBeTruthy();
    expect(screen.getByText("TRAIN split is missing categories: OTHER")).toBeTruthy();
    expect(adminApi.validateDataset).toHaveBeenCalledWith("dataset-1", "csrf-test-token");
  });

  it("applies category, split, labeling status and text search on the server", async () => {
    const user = userEvent.setup();
    vi.mocked(adminApi.listDatasetSamples).mockImplementation(async (_id, filters, page, pageSize) => ({
      data: [sample], meta: { page, page_size: pageSize, total: 1 }
    }));
    renderPage();
    await screen.findByText("Đường có ổ gà lớn.");
    await user.selectOptions(screen.getByRole("combobox", { name: "Category" }), category.category_code);
    await user.selectOptions(screen.getByRole("combobox", { name: "Split" }), "TRAIN");
    await user.selectOptions(screen.getByRole("combobox", { name: "Labeling status" }), "LABELED");
    await user.type(screen.getByRole("searchbox", { name: "Tìm nội dung (server-side)" }), "ổ gà");
    await user.click(screen.getByRole("button", { name: "Tìm kiếm" }));
    await waitFor(() => expect(adminApi.listDatasetSamples).toHaveBeenLastCalledWith(
      "dataset-1",
      { q: "ổ gà", category_code: category.category_code, split: "TRAIN", labeling_status: "LABELED" },
      1, 20, expect.any(AbortSignal)
    ));
  });

  it("creates a sample and uses CSRF proof", async () => {
    const user = userEvent.setup();
    vi.mocked(adminApi.createDatasetSample).mockResolvedValue({ data: sample });
    renderPage();
    await screen.findByText("Đường có ổ gà lớn.");
    await user.click(screen.getByRole("button", { name: "Thêm sample" }));
    await user.type(screen.getByLabelText("Text content"), "Phản ánh mới.");
    const categorySelects = screen.getAllByRole("combobox", { name: "Category" });
    await user.selectOptions(categorySelects[categorySelects.length - 1], category.category_code);
    const splitSelects = screen.getAllByRole("combobox", { name: "Split" });
    await user.selectOptions(splitSelects[splitSelects.length - 1], "VALIDATION");
    await user.click(screen.getByRole("button", { name: "Lưu sample" }));
    await waitFor(() => expect(adminApi.createDatasetSample).toHaveBeenCalledWith(
      "dataset-1",
      expect.objectContaining({ text_content: "Phản ánh mới.", category_code: category.category_code, split: "VALIDATION" }),
      "csrf-test-token"
    ));
  });

  it("edits a sample through the PATCH API", async () => {
    const user = userEvent.setup();
    vi.mocked(adminApi.updateDatasetSample).mockResolvedValue({ data: sample });
    renderPage();
    await screen.findByText("Đường có ổ gà lớn.");
    await user.click(screen.getByRole("button", { name: "Sửa" }));
    const textArea = screen.getByLabelText("Text content");
    await user.clear(textArea);
    await user.type(textArea, "Đường đã được ghi nhận hư hỏng.");
    await user.click(screen.getByRole("button", { name: "Lưu sample" }));
    await waitFor(() => expect(adminApi.updateDatasetSample).toHaveBeenCalledWith(
      "sample-1",
      expect.objectContaining({ text_content: "Đường đã được ghi nhận hư hỏng." }),
      "csrf-test-token"
    ));
  });

  it("hides Dataset data and mutations when the sample API denies dataset.manage", async () => {
    const user = userEvent.setup();
    vi.mocked(adminApi.listDatasetSamples)
      .mockRejectedValueOnce(new ApiError("Forbidden", { status: 403 }))
      .mockResolvedValueOnce({ data: [sample], meta: { page: 1, page_size: 20, total: 1 } });
    renderPage();
    expect(await screen.findByText("Không có quyền quản lý Dataset")).toBeTruthy();
    expect(screen.queryByText("Traffic dataset")).toBeNull();
    expect(screen.queryByRole("button", { name: "Thêm sample" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Validate Dataset" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Thử lại" }));
    expect(await screen.findByText("Traffic dataset")).toBeTruthy();
    expect(screen.getByText("Đường có ổ gà lớn.")).toBeTruthy();
  });

  it("requires confirmation before deleting a sample", async () => {
    const user = userEvent.setup();
    vi.mocked(adminApi.deleteDatasetSample).mockResolvedValue({ data: { deleted_sample_id: "sample-1" } });
    renderPage();
    await screen.findByText("Đường có ổ gà lớn.");
    await user.click(screen.getByRole("button", { name: "Xóa" }));
    await user.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Xóa sample" }));
    await waitFor(() => expect(adminApi.deleteDatasetSample).toHaveBeenCalledWith("sample-1", "csrf-test-token"));
  });

  it("freezes READY parent only after confirmation and shows the child version", async () => {
    const user = userEvent.setup();
    vi.mocked(adminApi.getDataset).mockResolvedValue({ data: { ...dataset, dataset_status: "READY" } });
    vi.mocked(adminApi.createDatasetVersion).mockResolvedValue({
      data: {
        frozen_parent: { ...dataset, dataset_status: "FROZEN", frozen_at: "2026-12-03T10:00:00Z" },
        new_version: { ...dataset, id: "dataset-child", version_label: "v2", parent_dataset_id: "dataset-1", dataset_status: "DRAFT" }
      },
      meta: { audit_event_recorded: true, freeze_audit_event_recorded: true, version_audit_event_recorded: true }
    });
    renderPage();
    await screen.findByText("Traffic dataset");
    await user.click(screen.getByRole("button", { name: "Đóng băng & tạo version mới" }));
    await user.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Đóng băng và tạo version" }));
    await waitFor(() => expect(adminApi.createDatasetVersion).toHaveBeenCalledWith("dataset-1", "v2", "csrf-test-token"));
    expect(await screen.findByText("Version con:")).toBeTruthy();
    expect(screen.getByRole("link", { name: /v2/ })).toBeTruthy();
  });

  it("does not expose mutations for FROZEN data", async () => {
    vi.mocked(adminApi.getDataset).mockResolvedValue({ data: { ...dataset, dataset_status: "FROZEN", frozen_at: "2026-12-03T10:00:00Z" } });
    renderPage();
    await screen.findByText("Traffic dataset");
    expect(screen.queryByRole("button", { name: "Thêm sample" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Sửa metadata" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Validate Dataset" })).toBeNull();
  });

  it("handles concurrent 409 and reloads data", async () => {
    const user = userEvent.setup();
    vi.mocked(adminApi.deleteDatasetSample).mockRejectedValue(new ApiError("Conflict", { status: 409 }));
    renderPage();
    await screen.findByText("Đường có ổ gà lớn.");
    const before = vi.mocked(adminApi.getDataset).mock.calls.length;
    await user.click(screen.getByRole("button", { name: "Xóa" }));
    await user.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Xóa sample" }));
    expect(await screen.findByText(/Dataset đã thay đổi/)).toBeTruthy();
    await waitFor(() => expect(adminApi.getDataset).toHaveBeenCalledTimes(before + 1));
  });

  it("handles Backend 403 when route role does not grant dataset.manage", async () => {
    vi.mocked(adminApi.getDataset).mockRejectedValue(new ApiError("Forbidden", { status: 403 }));
    renderPage();
    expect(await screen.findByText("Không có quyền quản lý Dataset")).toBeTruthy();
    expect(screen.queryByText("Traffic dataset")).toBeNull();
  });
});
