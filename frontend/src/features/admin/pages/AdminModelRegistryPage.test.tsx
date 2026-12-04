import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { ApiError } from "../../../shared/api/apiError";
import { adminApi } from "../adminApi";
import { AdminModelRegistryPage } from "./AdminModelRegistryPage";

vi.mock("../../auth/AuthContext", () => ({ useAuth: () => ({ csrfToken: "csrf-model-test" }) }));
vi.mock("../adminApi", () => ({ adminApi: { listModels: vi.fn(), getModel: vi.fn(), getModelHistory: vi.fn(), registerModel: vi.fn(), approveModel: vi.fn(), activateModel: vi.fn(), rollbackModel: vi.fn() } }));

const model = {
  id: "model-01", model_family: "SVM", algorithm_name: "LinearSVC", version_label: "v3", text_representation: "tfidf", preprocessing_version: "prep-v1", label_schema_version: "stnlp-11-categories-v1", training_run_id: "run-01", training_run_status: "SUCCEEDED", training_run_created_at: "2026-12-01T00:00:00Z", training_run_finished_at: "2026-12-02T00:00:00Z", dataset: { id: "data-01", name: "Fixture", version_label: "v2", status: "FROZEN", label_schema_version: "stnlp-11-categories-v1" }, dataset_snapshot_sha256: "a".repeat(64), artifact_uri: "registry/model.bin", artifact_checksum: "b".repeat(64), hyperparameters: null, metrics_summary: null, status: "EVALUATED" as const, is_active: false, registered_by: "staff-1", approved_by: null, approved_at: null, activated_at: null, retired_at: null, created_at: "2026-12-03T00:00:00Z", score_type: "RAW_DECISION_SCORE", calibration_status: "NOT_APPLICABLE"
};
const list = { data: [model], meta: { page: 1, page_size: 20, total: 1 } };
const detail = { data: model, metrics: [{ metric_name: "f1_macro", metric_value: 0.61, data_split: "TEST", averaging: "MACRO", category_id: null, support_count: 80, details: null }], approval: { eligible: true, blockers: [], thresholds_configured: false } };
function renderPage() { return render(<MemoryRouter><AdminModelRegistryPage /></MemoryRouter>); }
function setup() {
  vi.mocked(adminApi.listModels).mockResolvedValue(list);
  vi.mocked(adminApi.getModel).mockResolvedValue(detail);
  vi.mocked(adminApi.getModelHistory).mockResolvedValue({ data: [{ action: "model.registered", timestamp: "2026-12-03T00:00:00Z", actor_id: "staff-1", outcome: "SUCCEEDED" }] });
}

describe("AdminModelRegistryPage", () => {
  beforeEach(() => { vi.clearAllMocks(); setup(); });
  afterEach(() => { cleanup(); vi.useRealTimers(); });

  it("loads paginated registry data and server filters", async () => {
    const user = userEvent.setup(); renderPage();
    expect(await screen.findByText("v3")).toBeTruthy();
    expect(adminApi.listModels).toHaveBeenCalledWith(1, 20, { status: undefined, modelFamily: undefined }, expect.any(AbortSignal));
    await user.selectOptions(screen.getByLabelText("Status"), "EVALUATED");
    await waitFor(() => expect(adminApi.listModels).toHaveBeenCalledWith(1, 20, { status: "EVALUATED", modelFamily: undefined }, expect.any(AbortSignal)));
  });

  it("shows API detail, score semantics and real metrics; does not fabricate progress", async () => {
    const user = userEvent.setup(); renderPage();
    await user.click(await screen.findByRole("button", { name: /v3/ }));
    expect(await screen.findByText(/RAW_DECISION_SCORE · NOT_APPLICABLE/)).toBeTruthy();
    expect(await screen.findByText("0.61")).toBeTruthy();
    expect(screen.queryByText(/progress|% complete/i)).toBeNull();
    expect(await screen.findByText("model.registered")).toBeTruthy();
  });

  it("requires backend approval eligibility", async () => {
    vi.mocked(adminApi.getModel).mockResolvedValue({ ...detail, approval: { eligible: false, blockers: ["Missing test metrics"], thresholds_configured: false } });
    const user = userEvent.setup(); renderPage();
    await user.click(await screen.findByRole("button", { name: /v3/ }));
    const approve = await screen.findByRole("button", { name: "Approve" });
    expect(approve.hasAttribute("disabled")).toBe(true);
    expect(await screen.findByText("Missing test metrics")).toBeTruthy();
  });

  it("sends the observed active id when activating and renders stale conflicts", async () => {
    const active = { ...model, id: "model-current", version_label: "v2", status: "ACTIVE" as const, is_active: true };
    vi.mocked(adminApi.listModels).mockImplementation(async (_page, _pageSize, filters) => filters.status === "ACTIVE"
      ? { data: [active], meta: { page: 1, page_size: 1, total: 1 } }
      : { data: [{ ...model, status: "APPROVED" }, active], meta: { page: 1, page_size: 20, total: 2 } });
    vi.mocked(adminApi.getModel).mockResolvedValue({ ...detail, data: { ...model, status: "APPROVED" } });
    vi.mocked(adminApi.activateModel).mockRejectedValue(new ApiError("Conflict", { status: 409 }));
    const user = userEvent.setup(); renderPage();
    await user.click(await screen.findByRole("button", { name: /v3/ }));
    await user.click(await screen.findByRole("button", { name: "Activate" }));
    const dialog = await screen.findByRole("alertdialog");
    await user.click(within(dialog).getByRole("button", { name: "Activate" }));
    await waitFor(() => expect(adminApi.activateModel).toHaveBeenCalledWith("model-01", "model-current", "csrf-model-test"));
    expect(await screen.findByText(/registry đã thay đổi/)).toBeTruthy();
  });

  it("renders backend permission denial and validation errors", async () => {
    vi.mocked(adminApi.listModels).mockRejectedValueOnce(new ApiError("Forbidden", { status: 403 }));
    renderPage();
    expect(await screen.findByText("Không có quyền Model Registry")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Đăng ký model" }).hasAttribute("disabled")).toBe(true);
  });

  it("shows the empty state and a real loading state", async () => {
    vi.mocked(adminApi.listModels).mockResolvedValue({ data: [], meta: { page: 1, page_size: 20, total: 0 } });
    const { unmount } = renderPage();
    expect(await screen.findByText("Chưa có model version")).toBeTruthy();
    unmount();
    let resolveList!: (value: typeof list) => void;
    vi.mocked(adminApi.listModels).mockReturnValue(new Promise((resolve) => { resolveList = resolve; }));
    renderPage();
    expect(screen.getByText("Đang tải Model Registry…")).toBeTruthy();
    resolveList(list);
    expect(await screen.findByText("v3")).toBeTruthy();
  });

  it("confirms rollback target and reports a backend rollback failure", async () => {
    const active = { ...model, id: "model-active", version_label: "v2", status: "ACTIVE" as const, is_active: true };
    const retired = { ...model, status: "RETIRED" as const, approved_at: "2026-12-02T00:00:00Z" };
    vi.mocked(adminApi.listModels).mockImplementation(async (_page, _pageSize, filters) => filters.status === "ACTIVE"
      ? { data: [active], meta: { page: 1, page_size: 1, total: 1 } }
      : { data: [retired], meta: { page: 1, page_size: 20, total: 1 } });
    vi.mocked(adminApi.getModel).mockResolvedValue({ ...detail, data: retired });
    vi.mocked(adminApi.rollbackModel).mockRejectedValue(new ApiError("Conflict", { status: 409 }));
    const user = userEvent.setup(); renderPage();
    await user.click(await screen.findByRole("button", { name: /v3/ }));
    await user.click(await screen.findByRole("button", { name: "Rollback to this model" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog.textContent).toContain("Model đích v3");
    await user.click(within(dialog).getByRole("button", { name: "Rollback" }));
    await waitFor(() => expect(adminApi.rollbackModel).toHaveBeenCalledWith("model-01", "model-active", "csrf-model-test"));
    expect(await screen.findByText(/registry đã thay đổi/)).toBeTruthy();
  });

  it("stops detail polling after a terminal lifecycle status", async () => {
    const active = { ...model, status: "ACTIVE" as const, is_active: true };
    vi.mocked(adminApi.listModels).mockResolvedValue({ data: [active], meta: { page: 1, page_size: 20, total: 1 } });
    vi.mocked(adminApi.getModel).mockResolvedValue({ ...detail, data: active });
    renderPage();
    const rowButton = await screen.findByRole("button", { name: /v3/ });
    vi.useFakeTimers();
    await act(async () => { fireEvent.click(rowButton); await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); });
    expect(adminApi.getModel).toHaveBeenCalledTimes(1);
    act(() => { vi.advanceTimersByTime(120_000); });
    expect(adminApi.getModel).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
  });

  it("submits the existing registration contract and reports API validation failures", async () => {
    const user = userEvent.setup();
    vi.mocked(adminApi.registerModel).mockRejectedValue(new ApiError("Checksum mismatch", { status: 422 }));
    renderPage(); await user.click(await screen.findByRole("button", { name: "Đăng ký model" }));
    for (const [label, value] of [["algorithm name *", "LinearSVC"], ["version label *", "v4"], ["text representation *", "tfidf"], ["preprocessing version *", "prep-v1"], ["label schema version *", "stnlp-11-categories-v1"], ["artifact uri *", "registry/model.bin"], ["artifact checksum *", "c".repeat(64)]] as const) await user.type(screen.getByLabelText(label), value);
    await user.click(screen.getByRole("button", { name: "Đăng ký" }));
    expect(await screen.findByText(/Checksum mismatch/)).toBeTruthy();
    expect(adminApi.registerModel).toHaveBeenCalledWith(expect.objectContaining({ model_family: "NB", algorithm_name: "LinearSVC", artifact_checksum: "c".repeat(64) }), "csrf-model-test");
  });
});
