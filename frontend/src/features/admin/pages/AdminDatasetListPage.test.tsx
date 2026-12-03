import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { ApiError } from "../../../shared/api/apiError";
import { adminApi } from "../adminApi";
import { AdminDatasetListPage } from "./AdminDatasetListPage";

vi.mock("../../auth/AuthContext", () => ({
  useAuth: () => ({ csrfToken: "csrf-test-token" })
}));

vi.mock("../adminApi", () => ({
  adminApi: {
    listDatasets: vi.fn(),
    createDataset: vi.fn()
  }
}));

const sampleDataset = {
  id: "dataset-123",
  dataset_name: "Traffic dataset",
  version_label: "v1",
  dataset_status: "DRAFT",
  label_schema_version: "stnlp-11-categories-v1",
  sample_count: 12,
  parent_dataset_id: "parent-dataset-1234",
  split_config: {},
  class_distribution: { ROAD_BRIDGE_INFRA_DAMAGE: 8, POWER_LIGHTING: 4 },
  validation_report_uri: null,
  provenance_summary: {},
  created_by: "staff-12345678",
  created_at: "2026-12-01T10:00:00Z",
  frozen_at: null
};

function renderPage() {
  return render(<MemoryRouter initialEntries={["/admin/datasets"]}><AdminDatasetListPage /></MemoryRouter>);
}

describe("AdminDatasetListPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(adminApi.listDatasets).mockResolvedValue({
      data: [sampleDataset],
      meta: { page: 1, page_size: 20, total: 1 }
    });
  });
  afterEach(cleanup);

  it("renders server Dataset metadata and uses server pagination", async () => {
    renderPage();
    expect(await screen.findByText("Traffic dataset")).toBeTruthy();
    expect(screen.getByText("v1")).toBeTruthy();
    expect(screen.getByText("12")).toBeTruthy();
    expect(screen.getByText(/ID · staff-12/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "parent-d" })).toBeTruthy();
    expect(screen.getByText("ROAD_BRIDGE_INFRA_DAMAGE: 8")).toBeTruthy();
    expect(adminApi.listDatasets).toHaveBeenCalledWith(1, 20, expect.any(AbortSignal), undefined);
  });

  it("sends status filters to the Backend and resets the page", async () => {
    const user = userEvent.setup();
    vi.mocked(adminApi.listDatasets).mockImplementation(async (page, pageSize) => ({
      data: [sampleDataset],
      meta: { page: page ?? 1, page_size: pageSize ?? 20, total: 42 }
    }));
    renderPage();
    await screen.findByText("Traffic dataset");
    await user.selectOptions(screen.getByRole("combobox", { name: "Trạng thái" }), "READY");
    await waitFor(() => {
      expect(adminApi.listDatasets).toHaveBeenLastCalledWith(1, 20, expect.any(AbortSignal), "READY");
    });
  });

  it("creates a Dataset through the protected API with a CSRF token", async () => {
    const user = userEvent.setup();
    vi.mocked(adminApi.createDataset).mockResolvedValue({ data: { ...sampleDataset, id: "new-dataset" } });
    renderPage();
    await screen.findByText("Traffic dataset");
    await user.click(screen.getByRole("button", { name: "Tạo Dataset" }));
    await user.clear(screen.getByLabelText("Tên Dataset"));
    await user.type(screen.getByLabelText("Tên Dataset"), "New training source");
    await user.click(screen.getByRole("button", { name: "Tạo Dataset" }));
    await waitFor(() => {
      expect(adminApi.createDataset).toHaveBeenCalledWith({
        dataset_name: "New training source",
        version_label: "v1"
      }, "csrf-test-token");
    });
  });

  it("hides Dataset data after create is rejected with 403 and restores it only after retry", async () => {
    const user = userEvent.setup();
    vi.mocked(adminApi.createDataset).mockRejectedValue(new ApiError("Forbidden", { status: 403 }));
    renderPage();
    await screen.findByText("Traffic dataset");
    await user.click(screen.getByRole("button", { name: "Tạo Dataset" }));
    await user.type(screen.getByLabelText("Tên Dataset"), "New source");
    await user.click(screen.getByRole("button", { name: "Tạo Dataset" }));

    expect(adminApi.createDataset).toHaveBeenCalled();
    expect(await screen.findByText("Không có quyền quản lý Dataset")).toBeTruthy();
    expect(screen.queryByText("Traffic dataset")).toBeNull();
    expect(screen.queryByRole("button", { name: "Tạo Dataset" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Thử lại" }));
    expect(await screen.findByText("Traffic dataset")).toBeTruthy();
  });

  it("shows backend access denied and provides retry", async () => {
    const user = userEvent.setup();
    vi.mocked(adminApi.listDatasets)
      .mockRejectedValueOnce(new ApiError("Forbidden", { status: 403 }))
      .mockResolvedValueOnce({ data: [], meta: { page: 1, page_size: 20, total: 0 } });
    renderPage();
    expect(await screen.findByText("Không có quyền quản lý Dataset")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Tạo Dataset" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Import CSV" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Thử lại" }));
    expect(await screen.findByText("Chưa có Dataset")).toBeTruthy();
  });
});
