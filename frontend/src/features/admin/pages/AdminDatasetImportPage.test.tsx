import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ApiError } from "../../../shared/api/apiError";
import { MemoryRouter } from "react-router";

import { AdminDatasetImportPage } from "./AdminDatasetImportPage";
import { adminApi } from "../adminApi";

vi.mock("../../auth/AuthContext", () => ({
  useAuth: () => ({ csrfToken: "csrf-test-token" })
}));

vi.mock("../adminApi", () => ({
  adminApi: {
    listDatasets: vi.fn(),
    previewDatasetCsvImport: vi.fn(),
    importDatasetCsv: vi.fn()
  }
}));

const datasetList = {
  data: [{
    id: "dataset-1",
    dataset_name: "Demo traffic dataset",
    version_label: "v1",
    dataset_status: "READY",
    label_schema_version: "stnlp-11-categories-v1",
    sample_count: 12,
    parent_dataset_id: null,
    split_config: {},
    class_distribution: {},
    validation_report_uri: null,
    provenance_summary: {},
    created_by: "staff-1",
    created_at: "2026-12-01T10:00:00Z",
    frozen_at: null
  }],
  meta: { page: 1, page_size: 100, total: 1 }
};

const validPreview = {
  data: {
    dataset_id: "dataset-1",
    dataset_version: "v1",
    filename: "samples.csv",
    file_sha256: "a".repeat(64),
    encoding: "UTF-8",
    total_rows: 1,
    valid_rows: 1,
    rejected_rows: 0,
    valid: true,
    can_import: true,
    preview_rows: [{
      line_number: 2,
      text_content: "Đường hỏng",
      category_code: "ROAD_BRIDGE_INFRA_DAMAGE",
      split: "TRAIN"
    }],
    errors: [],
    error_count: 0,
    errors_truncated: false,
    preview_token: "12345.signed-preview-token",
    idempotency_key: "b".repeat(64)
  },
  meta: {
    max_file_bytes: 5 * 1024 * 1024,
    max_rows: 10_000,
    preview_rows: 20,
    audit_event_recorded: true
  }
};

const importResponse = {
  data: {
    import: {
      import_id: "import-123",
      idempotency_key: "b".repeat(64),
      dataset_id: "dataset-1",
      dataset_version: "v1",
      imported_by: "staff-1",
      imported_at: "2026-12-03T08:00:00Z",
      filename: "samples.csv",
      file_sha256: "a".repeat(64),
      encoding: "UTF-8",
      total_rows: 1,
      valid_rows: 1,
      rejected_rows: 0,
      imported_sample_count: 1,
      source_type_counts: { CSV_IMPORT: 1 },
      result: "COMMITTED",
      validation_result: "PASSED",
      format_version: "stnlp-dataset-csv-v1"
    },
    dataset_status: "DRAFT",
    sample_count: 13,
    class_distribution: { ROAD_BRIDGE_INFRA_DAMAGE: 2 }
  },
  meta: { idempotent_replay: false, audit_event_recorded: true }
};

describe("AdminDatasetImportPage", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(adminApi.listDatasets).mockResolvedValue(datasetList);
    vi.mocked(adminApi.previewDatasetCsvImport).mockResolvedValue(validPreview);
    vi.mocked(adminApi.importDatasetCsv).mockResolvedValue(importResponse);
  });

  afterEach(() => {
    cleanup();
  });

  it("does not upload a selected file until Preview is explicitly requested, then confirms import", async () => {
    const user = userEvent.setup();
    render(<MemoryRouter><AdminDatasetImportPage /></MemoryRouter>);

    await waitFor(() => {
      expect(adminApi.listDatasets).toHaveBeenCalledWith(1, 100, expect.any(AbortSignal));
    });

    await user.selectOptions(screen.getByLabelText("Dataset đích"), "dataset-1");
    const file = new File(
      [
        "text_content,category_code,split\nĐường hỏng,ROAD_BRIDGE_INFRA_DAMAGE,TRAIN\n"
      ],
      "samples.csv",
      { type: "text/csv" }
    );
    await user.upload(screen.getByLabelText("File CSV (UTF-8)"), file);

    expect(adminApi.previewDatasetCsvImport).not.toHaveBeenCalled();
    expect(await screen.findByText(/Chưa upload/)).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "Xem trước và kiểm tra" }));
    await waitFor(() => {
      expect(adminApi.previewDatasetCsvImport).toHaveBeenCalledWith(
        "dataset-1",
        file,
        "csrf-test-token"
      );
    });
    expect(await screen.findByText("Sẵn sàng import")).toBeTruthy();
    expect(screen.getByText("Đường hỏng")).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "Xác nhận import" }));
    await waitFor(() => {
      expect(adminApi.importDatasetCsv).toHaveBeenCalledWith(
        "dataset-1",
        file,
        "12345.signed-preview-token",
        "csrf-test-token"
      );
    });
    expect(await screen.findByText("Đã import thành công")).toBeTruthy();
    expect(screen.getByText("import-123")).toBeTruthy();
    expect(screen.getByText("samples.csv")).toBeTruthy();
    expect(screen.getByText("Tổng số dòng").parentElement?.textContent).toContain("1");
    expect(screen.getByText("Validation result").parentElement?.textContent).toContain("PASSED");
    expect(screen.getByText("Import result").parentElement?.textContent).toContain("COMMITTED");
    expect(screen.getByText(/1 mẫu đã được thêm/)).toBeTruthy();
  });

  it("hides Dataset data and confirmation after Backend denies CSV preview permission", async () => {
    const user = userEvent.setup();
    vi.mocked(adminApi.previewDatasetCsvImport).mockRejectedValue(
      new ApiError("Forbidden", { status: 403 })
    );
    render(<MemoryRouter><AdminDatasetImportPage /></MemoryRouter>);
    await screen.findByLabelText("Dataset đích");
    await user.selectOptions(screen.getByLabelText("Dataset đích"), "dataset-1");
    const file = new File(["text_content\\nPhản ánh\\n"], "samples.csv", { type: "text/csv" });
    await user.upload(screen.getByLabelText("File CSV (UTF-8)"), file);
    await user.click(screen.getByRole("button", { name: "Xem trước và kiểm tra" }));

    expect(await screen.findByText("Không có quyền quản lý Dataset")).toBeTruthy();
    expect(screen.queryByLabelText("Dataset đích")).toBeNull();
    expect(screen.queryByRole("button", { name: "Xác nhận import" })).toBeNull();
    expect(adminApi.importDatasetCsv).not.toHaveBeenCalled();
  });

  it("shows row and column validation errors and does not offer confirm when preview rejects a row", async () => {
    const user = userEvent.setup();
    vi.mocked(adminApi.previewDatasetCsvImport).mockResolvedValue({
      ...validPreview,
      data: {
        ...validPreview.data,
        valid: false,
        can_import: false,
        valid_rows: 0,
        rejected_rows: 1,
        errors: [{
          line_number: 2,
          column: "category_code",
          code: "INVALID_OR_INACTIVE_CATEGORY",
          message: "Category không hợp lệ."
        }],
        error_count: 1
      }
    });
    render(<MemoryRouter><AdminDatasetImportPage /></MemoryRouter>);
    await waitFor(() => {
      expect(adminApi.listDatasets).toHaveBeenCalledWith(1, 100, expect.any(AbortSignal));
    });

    await user.selectOptions(screen.getByLabelText("Dataset đích"), "dataset-1");
    const file = new File(["text_content,category_code\nBad,NOT_A_CATEGORY\n"], "bad.csv", {
      type: "text/csv"
    });
    await user.upload(screen.getByLabelText("File CSV (UTF-8)"), file);
    await user.click(screen.getByRole("button", { name: "Xem trước và kiểm tra" }));

    expect(await screen.findByText("Không thể import")).toBeTruthy();
    expect(screen.getByText("INVALID_OR_INACTIVE_CATEGORY")).toBeTruthy();
    expect(within(screen.getByRole("alert")).getByText("category_code")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Xác nhận import" })).toBeNull();
    expect(adminApi.importDatasetCsv).not.toHaveBeenCalled();
  });
});
