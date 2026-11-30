import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../../../shared/api/apiError";
import { useAuth } from "../../auth/AuthContext";
import { adminApi } from "../adminApi";
import { AdminReportDetailPage } from "./AdminReportDetailPage";

vi.mock("../adminApi", () => ({
  adminApi: {
    getReport: vi.fn(),
    getReportReviews: vi.fn(),
    getReportHistory: vi.fn(),
    getCategories: vi.fn(),
    createReview: vi.fn(),
    changeReportStatus: vi.fn(),
    downloadAttachment: vi.fn()
  }
}));

vi.mock("../../../features/auth/AuthContext", () => ({
  useAuth: vi.fn()
}));

const mockedApi = vi.mocked(adminApi);
const mockedUseAuth = vi.mocked(useAuth);

const category = {
  id: "category-1",
  category_code: "ROAD_DAMAGE",
  category_name: "Hư hỏng mặt đường",
  sort_order: 1
};

const reportDetail = {
  data: {
    id: "report-1",
    raw_content: "Mặt đường có ổ gà rất lớn.\nĐã xảy ra tai nạn.",
    user_id: "sender-user-id",
    address: "Đường A",
    latitude: 15.123456,
    longitude: 108.234567,
    status: "UNDER_REVIEW",
    final_category: category,
    submitted_at: "2026-11-29T02:00:00Z",
    created_at: "2026-11-29T02:00:00Z",
    updated_at: "2026-11-29T03:00:00Z"
  },
  attachments: [{
    id: "attachment-1",
    filename: "evidence.png",
    mime_type: "image/png",
    size_bytes: 2048,
    status: "READY",
    created_at: "2026-11-29T02:05:00Z"
  }],
  predictions: [{
    id: "prediction-1",
    predicted_category_id: "category-1",
    predicted_category: category,
    model_version_id: "internal-model-id",
    model_version: "model-v1",
    preprocessing_version: "pre-v1",
    confidence_value: 0.73,
    confidence_type: "MODEL_PROBABILITY_UNCALIBRATED",
    inference_status: "SUCCEEDED",
    needs_review: true,
    created_at: "2026-11-29T02:01:00Z"
  }]
};

const reviewResponse = {
  data: [{
    id: "review-1",
    prediction_id: "prediction-1",
    reviewer: "Cán bộ kiểm duyệt",
    previous_category: null,
    selected_category: category,
    action_code: "CORRECTED",
    note: "Đã đối chiếu vị trí thực tế.",
    reviewed_at: "2026-11-29T03:00:00Z"
  }]
};

const historyResponse = {
  data: [
    {
      action: "report.submitted",
      timestamp: "2026-11-29T02:00:00Z",
      status: "SUBMITTED",
      inference_status: "SUCCEEDED",
      review_action: null,
      category_code: null
    },
    {
      action: "report.reviewed",
      timestamp: "2026-11-29T03:00:00Z",
      status: null,
      inference_status: null,
      review_action: "CORRECTED",
      category_code: "ROAD_DAMAGE"
    }
  ]
};

function renderPage() {
  return render(
    <MemoryRouter initialEntries={["/admin/reports/report-1"]}>
      <Routes>
        <Route path="/admin/reports/:reportId" element={<AdminReportDetailPage />} />
      </Routes>
    </MemoryRouter>
  );
}

describe("AdminReportDetailPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockedUseAuth.mockReturnValue({
      status: "authenticated",
      user: {
        id: "receiver-1",
        email: "receiver@example.test",
        display_name: "Receiver",
        role_codes: ["RECEIVER"]
      },
      csrfToken: "csrf-token",
      error: null,
      refreshSession: vi.fn(),
      logout: vi.fn(),
      beginGoogleLogin: vi.fn(),
      updateDisplayName: vi.fn()
    });
    mockedApi.getReport.mockResolvedValue(reportDetail as never);
    mockedApi.getReportReviews.mockResolvedValue(reviewResponse as never);
    mockedApi.getReportHistory.mockResolvedValue(historyResponse as never);
    mockedApi.getCategories.mockResolvedValue({ data: [category] } as never);
    mockedApi.createReview.mockResolvedValue({ data: { id: "review-2", action_code: "CONFIRMED" } } as never);
    mockedApi.changeReportStatus.mockResolvedValue({
      data: { id: "report-1", from_status: "UNDER_REVIEW", status: "IN_PROGRESS" },
      meta: { audit_event_recorded: true }
    } as never);
    Object.defineProperty(URL, "createObjectURL", {
      configurable: true,
      value: vi.fn(() => "blob:admin-attachment")
    });
    Object.defineProperty(URL, "revokeObjectURL", {
      configurable: true,
      value: vi.fn()
    });
    mockedApi.downloadAttachment.mockResolvedValue(
      new Blob(["verified"], { type: "image/png" })
    );
  });

  it("shows immutable original content, permitted sender identifier and human/AI history separately", async () => {
    renderPage();

    expect(await screen.findByText(/Mặt đường có ổ gà rất lớn/)).toBeTruthy();
    expect(screen.getByText("sender-user-id")).toBeTruthy();
    expect(screen.getAllByText("Hư hỏng mặt đường (ROAD_DAMAGE)").length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText("model-v1")).toBeTruthy();
    expect(screen.getByText("Cán bộ kiểm duyệt")).toBeTruthy();
    expect(screen.getByText("Đã đối chiếu vị trí thực tế.")).toBeTruthy();
    expect(screen.getByText("Lịch sử xử lý")).toBeTruthy();
    expect(screen.queryByText("internal-model-id")).toBeNull();
    expect(screen.queryByText("sender@example.test")).toBeNull();
    expect(screen.getByText(/Mặt đường có ổ gà rất lớn/).tagName).toBe("PRE");
  });

  it("loads the attachment from the private staff endpoint and opens a lightbox", async () => {
    renderPage();

    const image = await screen.findByRole("img", { name: "evidence.png" });
    expect(image.getAttribute("src")).toBe("blob:admin-attachment");
    expect(mockedApi.downloadAttachment).toHaveBeenCalledWith(
      "report-1", "attachment-1", expect.any(AbortSignal)
    );

    await userEvent.click(screen.getByRole("button", { name: "Xem ảnh kích thước lớn: evidence.png" }));
    expect(screen.getByRole("dialog", { name: "Ảnh minh chứng evidence.png" })).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Đóng" }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("does not call private storage endpoint for non-READY attachment metadata", async () => {
    mockedApi.getReport.mockResolvedValue({
      ...reportDetail,
      attachments: [{ ...reportDetail.attachments[0], status: "PENDING" }]
    } as never);

    renderPage();

    expect(await screen.findByText(/File chưa ở trạng thái READY/)).toBeTruthy();
    expect(mockedApi.downloadAttachment).not.toHaveBeenCalled();
  });

  it("submits a review with the selected category, latest prediction and CSRF token", async () => {
    const user = userEvent.setup();
    renderPage();

    await screen.findByText("Cán bộ kiểm duyệt");
    await user.clear(screen.getByLabelText(/Ghi chú nội bộ/));
    await user.type(screen.getByLabelText(/Ghi chú nội bộ/), "Đã xác minh hiện trường.");
    await user.click(screen.getByRole("button", { name: "Lưu kết quả kiểm duyệt" }));

    await waitFor(() => {
      expect(mockedApi.createReview).toHaveBeenCalledWith(
        "report-1",
        {
          category_code: "ROAD_DAMAGE",
          prediction_id: "prediction-1",
          expected_latest_review_id: "review-1",
          expected_final_category_id: "category-1",
          note: "Đã xác minh hiện trường."
        },
        "csrf-token"
      );
    });
  });

  it("requires explicit confirmation and sends the current legal transition", async () => {
    const user = userEvent.setup();
    renderPage();

    await screen.findByText("Cán bộ kiểm duyệt");
    await user.selectOptions(screen.getByRole("combobox", { name: "Trạng thái tiếp theo" }), "IN_PROGRESS");
    await user.click(screen.getByRole("button", { name: "Tiếp tục" }));
    expect(screen.getByRole("alertdialog")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Xác nhận chuyển" }));

    await waitFor(() => {
      expect(mockedApi.changeReportStatus).toHaveBeenCalledWith(
        "report-1", "IN_PROGRESS", "UNDER_REVIEW", "csrf-token"
      );
    });
  });


  it("surfaces review conflict and refreshes report and review history", async () => {
    const user = userEvent.setup();
    mockedApi.createReview.mockRejectedValue(
      new ApiError("Review state changed since it was loaded.", { status: 409 })
    );
    renderPage();

    await screen.findByText("Cán bộ kiểm duyệt");
    await user.click(screen.getByRole("button", { name: "Lưu kết quả kiểm duyệt" }));

    expect(await screen.findByText("Phản ánh vừa được cập nhật")).toBeTruthy();
    await waitFor(() => {
      expect(mockedApi.getReport).toHaveBeenCalledTimes(2);
      expect(mockedApi.getReportReviews).toHaveBeenCalledTimes(2);
    });
  });

  it("surfaces status conflict, refreshes the detail and prevents stale retry", async () => {
    const user = userEvent.setup();
    mockedApi.changeReportStatus.mockRejectedValue(
      new ApiError("Report status changed since it was loaded.", { status: 409 })
    );
    renderPage();

    await screen.findByText("Cán bộ kiểm duyệt");
    await user.selectOptions(screen.getByRole("combobox", { name: "Trạng thái tiếp theo" }), "IN_PROGRESS");
    await user.click(screen.getByRole("button", { name: "Tiếp tục" }));
    await user.click(screen.getByRole("button", { name: "Xác nhận chuyển" }));

    expect(await screen.findByText("Trạng thái đã thay đổi")).toBeTruthy();
    await waitFor(() => {
      expect(mockedApi.getReport).toHaveBeenCalledTimes(2);
    });
    expect(mockedApi.changeReportStatus).toHaveBeenCalledWith(
      "report-1", "IN_PROGRESS", "UNDER_REVIEW", "csrf-token"
    );
  });



  it("disables status confirmation controls while the transition request is pending", async () => {
    const user = userEvent.setup();
    let resolveRequest: ((value: unknown) => void) | undefined;
    mockedApi.changeReportStatus.mockReturnValue(
      new Promise((resolve) => {
        resolveRequest = resolve;
      }) as never
    );
    renderPage();

    await screen.findByText("Cán bộ kiểm duyệt");
    await user.selectOptions(screen.getByRole("combobox", { name: "Trạng thái tiếp theo" }), "IN_PROGRESS");
    await user.click(screen.getByRole("button", { name: "Tiếp tục" }));
    await user.click(screen.getByRole("button", { name: "Xác nhận chuyển" }));

    const confirmButton = await screen.findByRole("button", { name: "Đang cập nhật..." });
    expect(confirmButton.hasAttribute("disabled")).toBe(true);
    expect(screen.getByRole("button", { name: "Hủy" }).hasAttribute("disabled")).toBe(true);
    expect(mockedApi.changeReportStatus).toHaveBeenCalledTimes(1);

    resolveRequest?.({
      data: { id: "report-1", from_status: "UNDER_REVIEW", status: "IN_PROGRESS" },
      meta: { audit_event_recorded: true }
    });
    await waitFor(() => {
      expect(mockedApi.changeReportStatus).toHaveBeenCalledTimes(1);
    });
  });


  it("does not expose the ADMIN-only reopen transition to RECEIVER", async () => {
    mockedApi.getReport.mockResolvedValue({
      ...reportDetail,
      data: { ...reportDetail.data, status: "RESOLVED" }
    } as never);
    renderPage();

    await screen.findByText("Cán bộ kiểm duyệt");
    const statusSelect = screen.getByRole("combobox", { name: "Trạng thái tiếp theo" });
    expect(within(statusSelect).queryByRole("option", { name: "Đang xử lý" })).toBeNull();
    expect(within(statusSelect).getByRole("option", { name: "Đã đóng" })).toBeTruthy();
  });

  it("allows ADMIN to reopen a resolved report as permitted by the backend", async () => {
    mockedUseAuth.mockReturnValue({
      status: "authenticated",
      user: {
        id: "admin-1",
        email: "admin@example.test",
        display_name: "Admin",
        role_codes: ["ADMIN"]
      },
      csrfToken: "csrf-token",
      error: null,
      refreshSession: vi.fn(),
      logout: vi.fn(),
      beginGoogleLogin: vi.fn(),
      updateDisplayName: vi.fn()
    });
    mockedApi.getReport.mockResolvedValue({
      ...reportDetail,
      data: { ...reportDetail.data, status: "RESOLVED" }
    } as never);
    renderPage();

    await screen.findByText("Cán bộ kiểm duyệt");
    const statusSelect = screen.getByRole("combobox", { name: "Trạng thái tiếp theo" });
    expect(within(statusSelect).getByRole("option", { name: "Đang xử lý" })).toBeTruthy();
  });

  it("does not show raw content when the Backend denies or cannot find the report", async () => {
    mockedApi.getReport.mockRejectedValue(new Error("not found"));
    renderPage();

    expect(await screen.findByText("Không thể mở phản ánh")).toBeTruthy();
    expect(screen.queryByText(/Mặt đường có ổ gà rất lớn/)).toBeNull();
  });
});
