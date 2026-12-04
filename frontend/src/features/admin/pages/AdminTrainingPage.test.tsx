import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { ApiError } from "../../../shared/api/apiError";
import { adminApi } from "../adminApi";
import { AdminTrainingPage } from "./AdminTrainingPage";

vi.mock("../../auth/AuthContext", () => ({ useAuth: () => ({ csrfToken: "csrf-training-test" }) }));
vi.mock("../adminApi", () => ({
  adminApi: {
    listTrainingRuns: vi.fn(), getTrainingRun: vi.fn(), createTrainingRun: vi.fn(),
    cancelTrainingRun: vi.fn(), listDatasets: vi.fn()
  }
}));

const dataset = {
  id: "dataset-frozen-123", dataset_name: "Road reports", version_label: "v2",
  dataset_status: "FROZEN", label_schema_version: "stnlp-11-categories-v1", sample_count: 84,
  parent_dataset_id: null, split_config: {}, class_distribution: {}, validation_report_uri: null,
  provenance_summary: {}, created_by: "staff-id", created_at: "2026-12-01T10:00:00Z",
  frozen_at: "2026-12-02T10:00:00Z"
};

const run = {
  id: "run-12345678", dataset_id: dataset.id, model_family: "NB", algorithm_name: "MultinomialNB",
  run_status: "QUEUED" as const, progress: { stage: "QUEUED" }, attempt_count: 0, max_attempts: 3,
  created_at: "2026-12-03T10:00:00Z", started_at: null, finished_at: null, duration_ms: null,
  failure_code: null, failure_summary: null, artifact_uri: null, dataset_snapshot_sha256: "a".repeat(64)
};

function renderPage() {
  return render(<MemoryRouter initialEntries={["/admin/training"]}><AdminTrainingPage /></MemoryRouter>);
}

function setupApi() {
  vi.mocked(adminApi.listTrainingRuns).mockResolvedValue({ data: [run], meta: { page: 1, page_size: 20, total: 1 } });
  vi.mocked(adminApi.listDatasets).mockResolvedValue({ data: [dataset], meta: { page: 1, page_size: 100, total: 1 } });
  vi.mocked(adminApi.getTrainingRun).mockResolvedValue({ data: run, metrics: [] });
}

describe("AdminTrainingPage", () => {
  beforeEach(() => { vi.clearAllMocks(); setupApi(); });
  afterEach(() => { cleanup(); vi.useRealTimers(); });

  it("lists real runs with status, progress, attempts and server filters", async () => {
    const user = userEvent.setup();
    renderPage();
    expect(await screen.findByText(/MultinomialNB/)).toBeTruthy();
    expect(screen.getByText("QUEUED")).toBeTruthy();
    expect(screen.getByText("0/3")).toBeTruthy();
    await user.selectOptions(screen.getByRole("combobox", { name: "Trạng thái" }), "QUEUED");
    await waitFor(() => expect(adminApi.listTrainingRuns).toHaveBeenLastCalledWith(1, 20, { status: "QUEUED", datasetId: undefined }, expect.any(AbortSignal)));
  });

  it("requests the next run page from Backend", async () => {
    const user = userEvent.setup();
    vi.mocked(adminApi.listTrainingRuns).mockImplementation(async (page) => ({
      data: [{ ...run, id: `run-page-${page}` }], meta: { page: page ?? 1, page_size: 20, total: 25 }
    }));
    renderPage();
    await screen.findByRole("button", { name: "Xem Training Run run-page-1" });
    await user.click(screen.getByRole("button", { name: "Trang sau" }));
    await waitFor(() => expect(adminApi.listTrainingRuns).toHaveBeenLastCalledWith(2, 20, { status: undefined, datasetId: undefined }, expect.any(AbortSignal)));
  });

  it("creates with backend-supported settings, frozen Dataset and Idempotency-Key", async () => {
    const user = userEvent.setup();
    vi.mocked(adminApi.createTrainingRun).mockResolvedValue({ data: run, meta: { idempotent_replay: false } });
    renderPage();
    await screen.findByText(/MultinomialNB/);
    await user.click(screen.getByRole("button", { name: "Tạo Training Run" }));
    await user.selectOptions(screen.getByLabelText("Dataset FROZEN *"), dataset.id);
    await user.selectOptions(screen.getByLabelText("Model family *"), "SVM");
    await user.clear(screen.getByLabelText("Random seed *"));
    await user.type(screen.getByLabelText("Random seed *"), "22");
    await user.clear(screen.getByLabelText("Epochs *"));
    await user.type(screen.getByLabelText("Epochs *"), "12");
    await user.click(screen.getByRole("button", { name: "Xếp hàng huấn luyện" }));
    await waitFor(() => expect(adminApi.createTrainingRun).toHaveBeenCalledWith({
      dataset_id: dataset.id, model_family: "SVM", random_seed: 22, epochs: 12
    }, expect.any(String), "csrf-training-test"));
  });

  it("shows validation errors returned by Backend without changing the request contract", async () => {
    const user = userEvent.setup();
    vi.mocked(adminApi.createTrainingRun).mockRejectedValue(new ApiError("Frozen dataset failed validation.", { status: 422 }));
    renderPage();
    await screen.findByText(/MultinomialNB/);
    await user.click(screen.getByRole("button", { name: "Tạo Training Run" }));
    await user.selectOptions(screen.getByLabelText("Dataset FROZEN *"), dataset.id);
    await user.click(screen.getByRole("button", { name: "Xếp hàng huấn luyện" }));
    expect((await screen.findByRole("alert")).textContent).toContain("Backend từ chối cấu hình hoặc Dataset");
  });

  it("clears runs and controls after Backend permission denial", async () => {
    vi.mocked(adminApi.listTrainingRuns).mockRejectedValue(new ApiError("Forbidden", { status: 403 }));
    renderPage();
    expect(await screen.findByText("Không có quyền Training")).toBeTruthy();
    expect(screen.queryByText(/MultinomialNB/)).toBeNull();
    expect(screen.getByText(/Backend từ chối quyền training.manage/)).toBeTruthy();
  });

  it("shows only FROZEN datasets returned by Dataset API", async () => {
    vi.mocked(adminApi.listDatasets).mockResolvedValue({
      data: [dataset, { ...dataset, id: "draft", dataset_status: "DRAFT", frozen_at: null }],
      meta: { page: 1, page_size: 100, total: 2 }
    });
    const user = userEvent.setup();
    renderPage();
    await screen.findByText(/MultinomialNB/);
    await user.click(screen.getByRole("button", { name: "Tạo Training Run" }));
    const selector = screen.getByLabelText("Dataset FROZEN *");
    expect(within(selector).getByRole("option", { name: /Road reports/ })).toBeTruthy();
    expect(within(selector).queryByRole("option", { name: /draft/ })).toBeNull();
  });

  it("shows actual detail metrics and explicit gaps instead of inventing config, creator or logs", async () => {
    vi.mocked(adminApi.getTrainingRun).mockResolvedValue({ data: { ...run, run_status: "SUCCEEDED", progress: { stage: "SUCCEEDED" } }, metrics: [
      { metric_name: "f1_macro", metric_value: 0.83, data_split: "TEST", averaging: "macro", category_id: null, support_count: 42, details: null }
    ] });
    const user = userEvent.setup();
    renderPage();
    await screen.findByText(/MultinomialNB/);
    await user.click(screen.getByRole("button", { name: /Xem Training Run/ }));
    expect(await screen.findByText("0,83")).toBeTruthy();
    expect(screen.getByText("Training API chưa trả hyperparameters/config.")).toBeTruthy();
    expect(screen.getByText("Training API hiện chưa cung cấp log summary. Không hiển thị container logs hoặc filesystem path trong UI.")).toBeTruthy();
  });

  it("does not synthesize progress if Backend omits progress", async () => {
    vi.mocked(adminApi.listTrainingRuns).mockResolvedValue({ data: [{ ...run, progress: null }], meta: { page: 1, page_size: 20, total: 1 } });
    renderPage();
    expect(await screen.findByText("Backend chưa ghi stage")).toBeTruthy();
    expect(screen.queryByText(/%/)).toBeNull();
  });

  it("stops polling a terminal run", async () => {
    vi.useFakeTimers();
    vi.mocked(adminApi.listTrainingRuns).mockResolvedValue({ data: [{ ...run, run_status: "SUCCEEDED", progress: { stage: "SUCCEEDED" } }], meta: { page: 1, page_size: 20, total: 1 } });
    renderPage();
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    expect(adminApi.listTrainingRuns).toHaveBeenCalledTimes(1);
    await act(async () => { await vi.advanceTimersByTimeAsync(30000); });
    expect(adminApi.listTrainingRuns).toHaveBeenCalledTimes(1);
  });

  it("submits cancel and reports API failure", async () => {
    const user = userEvent.setup();
    vi.mocked(adminApi.cancelTrainingRun).mockRejectedValue(new ApiError("Conflict", { status: 409 }));
    vi.mocked(adminApi.getTrainingRun).mockResolvedValue({ data: run, metrics: [] });
    renderPage();
    await screen.findByText(/MultinomialNB/);
    await user.click(screen.getByRole("button", { name: /Xem Training Run/ }));
    await screen.findByText("Training API hiện chưa cung cấp log summary. Không hiển thị container logs hoặc filesystem path trong UI.");
    await user.click(screen.getByRole("button", { name: "Hủy Training Run" }));
    await user.click(screen.getByRole("button", { name: "Gửi yêu cầu hủy" }));
    expect(await screen.findByText(/Không thể hủy Training Run/)).toBeTruthy();
    expect(adminApi.cancelTrainingRun).toHaveBeenCalledWith(run.id, "csrf-training-test");
  });

  it("confirms successful cancellation from Backend response", async () => {
    const user = userEvent.setup();
    vi.mocked(adminApi.cancelTrainingRun).mockResolvedValue({ data: { ...run, run_status: "CANCELLED", progress: { stage: "CANCELLED" } } });
    vi.mocked(adminApi.getTrainingRun).mockResolvedValue({ data: run, metrics: [] });
    renderPage();
    await screen.findByText(/MultinomialNB/);
    await user.click(screen.getByRole("button", { name: /Xem Training Run/ }));
    await screen.findByText("Training API hiện chưa cung cấp log summary. Không hiển thị container logs hoặc filesystem path trong UI.");
    await user.click(screen.getByRole("button", { name: "Hủy Training Run" }));
    await user.click(screen.getByRole("button", { name: "Gửi yêu cầu hủy" }));
    expect(await screen.findByText("Backend đã xác nhận thao tác hủy. Run RUNNING chỉ dừng tại checkpoint.")).toBeTruthy();
    expect(adminApi.cancelTrainingRun).toHaveBeenCalledWith(run.id, "csrf-training-test");
  });

  it("updates detail from terminal status and metrics returned after polling", async () => {
    vi.useFakeTimers();
    vi.mocked(adminApi.getTrainingRun)
      .mockResolvedValueOnce({ data: run, metrics: [] })
      .mockResolvedValueOnce({ data: { ...run, run_status: "CANCELLED", progress: { stage: "CANCELLED" } }, metrics: [] });
    renderPage();
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    fireEvent.click(screen.getByRole("button", { name: /Xem Training Run/ }));
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    expect(adminApi.getTrainingRun).toHaveBeenCalledTimes(1);
    await act(async () => { await vi.advanceTimersByTimeAsync(3000); await Promise.resolve(); await Promise.resolve(); });
    expect(adminApi.getTrainingRun).toHaveBeenCalledTimes(2);
    expect(screen.getByText("Đã hủy", { selector: "dd" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Hủy Training Run" })).toBeNull();
  });
});
