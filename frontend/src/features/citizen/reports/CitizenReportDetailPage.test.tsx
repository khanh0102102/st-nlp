import { fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../../../shared/api/apiError";
import { citizenReportApi } from "./reportApi";
import { CitizenReportDetailPage } from "./CitizenReportDetailPage";

vi.mock("./reportApi", () => ({
  citizenReportApi: {
    getReport: vi.fn(),
    getPrediction: vi.fn(),
    getHistory: vi.fn(),
    downloadAttachment: vi.fn()
  }
}));

vi.mock("./location/CitizenLocationPicker", () => ({
  CitizenLocationPicker: ({ value }: { value: { latitude: number; longitude: number } }) => (
    <div data-testid="saved-location">
      {value.latitude},{value.longitude}
    </div>
  )
}));

const mockedApi = vi.mocked(citizenReportApi);

const reportDetail = {
  data: {
    id: "report-1",
    raw_content: "Đèn tín hiệu giao thông bị hỏng.\nVị trí gần trường học.",
    address: "Đường A",
    latitude: 15.123456,
    longitude: 108.234567,
    status: "UNDER_REVIEW",
    final_category: {
      id: "final-category",
      category_code: "TRAFFIC_LIGHTS",
      category_name: "Đèn tín hiệu giao thông",
      sort_order: 1
    },
    submitted_at: "2026-11-29T02:00:00Z",
    created_at: "2026-11-29T02:00:00Z",
    updated_at: "2026-11-29T03:00:00Z"
  },
  attachments: [{
    id: "attachment-1",
    filename: "evidence.png",
    mime_type: "image/png",
    size_bytes: 2048,
    created_at: "2026-11-29T02:05:00Z"
  }]
};

const prediction = {
  id: "prediction-1",
  predicted_category_id: "ai-category",
  predicted_category: {
    id: "ai-category",
    category_code: "ROAD_DAMAGE",
    category_name: "Hư hỏng mặt đường",
    sort_order: 2
  },
  model_version_id: "internal-model-id",
  model_version: "model-v1",
  preprocessing_run_id: "internal-preprocessing-id",
  preprocessing_version: "pre-v1",
  confidence_value: 0.73,
  confidence_type: "MODEL_PROBABILITY_UNCALIBRATED",
  inference_status: "SUCCEEDED",
  needs_review: true,
  error_code: null,
  processing_time_ms: 24,
  created_at: "2026-11-29T02:01:00Z"
};

function renderPage() {
  return render(
    <MemoryRouter initialEntries={["/citizen/reports/report-1"]}>
      <Routes>
        <Route path="/citizen/reports/:reportId" element={<CitizenReportDetailPage />} />
      </Routes>
    </MemoryRouter>
  );
}

describe("CitizenReportDetailPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    Object.defineProperty(URL, "createObjectURL", {
      configurable: true,
      writable: true,
      value: vi.fn(() => "blob:citizen-preview")
    });
    Object.defineProperty(URL, "revokeObjectURL", {
      configurable: true,
      writable: true,
      value: vi.fn()
    });
    mockedApi.getReport.mockResolvedValue(reportDetail as never);
    mockedApi.getPrediction.mockResolvedValue({ data: prediction } as never);
    mockedApi.getHistory.mockResolvedValue({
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
          category_code: "TRAFFIC_LIGHTS"
        }
      ]
    } as never);
    mockedApi.downloadAttachment.mockResolvedValue(
      new Blob(["verified image bytes"], { type: "image/png" })
    );
  });

  it("keeps AI suggestion separate from final review and shows model metadata without internal IDs", async () => {
    renderPage();

    expect(await screen.findByText(/Đèn tín hiệu giao thông bị hỏng/)).toBeTruthy();
    expect(screen.getAllByText(/TRAFFIC_LIGHTS/).length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText("Hư hỏng mặt đường")).toBeTruthy();
    expect(screen.getByText("Phiên bản mô hình:")).toBeTruthy();
    expect(screen.getByText("model-v1")).toBeTruthy();
    expect(screen.getByText(/Thời điểm dự đoán:/)).toBeTruthy();
    expect(screen.getByText(/Xác suất mô hình chưa hiệu chỉnh/)).toBeTruthy();
    expect(screen.getByTestId("saved-location").textContent).toBe("15.123456,108.234567");
    expect(screen.getByText("Cán bộ đã xem xét phân loại")).toBeTruthy();
    expect(screen.queryByText("internal-model-id")).toBeNull();
    expect(screen.queryByText("internal-preprocessing-id")).toBeNull();
  });

  it("previews a private attachment and opens an enlarged view", async () => {
    renderPage();

    const preview = await screen.findByRole("img", { name: "evidence.png" });
    expect(preview.getAttribute("src")).toBe("blob:citizen-preview");
    expect(mockedApi.downloadAttachment).toHaveBeenCalledWith(
      "report-1",
      "attachment-1",
      expect.any(AbortSignal)
    );

    fireEvent.click(screen.getByRole("button", { name: "Xem ảnh kích thước lớn: evidence.png" }));
    expect(screen.getByRole("dialog", { name: "Ảnh minh chứng evidence.png" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Đóng" }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("downloads the private image blob without constructing a public storage URL", async () => {
    const anchorClick = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => undefined);
    renderPage();

    await screen.findByRole("img", { name: "evidence.png" });
    fireEvent.click(screen.getByRole("button", { name: "Tải ảnh" }));

    expect(anchorClick).toHaveBeenCalled();
    expect(mockedApi.downloadAttachment).toHaveBeenCalledTimes(1);
  });

  it("offers retry when the private attachment endpoint fails", async () => {
    mockedApi.downloadAttachment.mockRejectedValueOnce(new Error("attachment unavailable"));
    renderPage();

    expect(await screen.findByRole("alert")).toBeTruthy();
    mockedApi.downloadAttachment.mockResolvedValue(
      new Blob(["verified image bytes"], { type: "image/png" })
    );
    fireEvent.click(screen.getByRole("button", { name: "Thử tải lại ảnh" }));

    expect(await screen.findByRole("img", { name: "evidence.png" })).toBeTruthy();
  });

  it("handles reports without attachments or coordinates and displays a real pending prediction", async () => {
    mockedApi.getReport.mockResolvedValue({
      data: {
        ...reportDetail.data,
        address: null,
        latitude: null,
        longitude: null,
        final_category: null
      },
      attachments: []
    } as never);
    mockedApi.getPrediction.mockResolvedValue({
      data: {
        ...prediction,
        predicted_category: null,
        confidence_value: null,
        confidence_type: null,
        model_version: null,
        inference_status: "PENDING",
        needs_review: true
      }
    } as never);

    renderPage();

    expect(await screen.findByText("Không có ảnh minh chứng đã tải lên thành công.")).toBeTruthy();
    expect(screen.getByText("Người gửi không cung cấp tọa độ cho phản ánh này.")).toBeTruthy();
    expect(screen.getByText("AI đang xử lý")).toBeTruthy();
    expect(screen.getByText(/Chưa có danh mục cuối cùng được cán bộ xác nhận/)).toBeTruthy();
    expect(screen.queryByTestId("saved-location")).toBeNull();
  });

  it("renders multiple private attachment previews independently", async () => {
    mockedApi.getReport.mockResolvedValue({
      data: reportDetail.data,
      attachments: [
        ...reportDetail.attachments,
        {
          id: "attachment-2",
          filename: "evidence-second.webp",
          mime_type: "image/webp",
          size_bytes: 4096,
          created_at: "2026-11-29T02:06:00Z"
        }
      ]
    } as never);
    mockedApi.downloadAttachment
      .mockResolvedValueOnce(new Blob(["first image"], { type: "image/png" }))
      .mockResolvedValueOnce(new Blob(["second image"], { type: "image/webp" }));

    renderPage();

    expect(await screen.findByRole("img", { name: "evidence.png" })).toBeTruthy();
    expect(await screen.findByRole("img", { name: "evidence-second.webp" })).toBeTruthy();
    expect(mockedApi.downloadAttachment).toHaveBeenCalledTimes(2);
    expect(mockedApi.downloadAttachment).toHaveBeenNthCalledWith(
      1, "report-1", "attachment-1", expect.any(AbortSignal)
    );
    expect(mockedApi.downloadAttachment).toHaveBeenNthCalledWith(
      2, "report-1", "attachment-2", expect.any(AbortSignal)
    );
  });

  it("shows a persisted INFERENCE_FAILED prediction without inventing a category or confidence", async () => {
    mockedApi.getPrediction.mockResolvedValue({
      data: {
        ...prediction,
        predicted_category: null,
        predicted_category_id: null,
        confidence_value: null,
        confidence_type: null,
        inference_status: "INFERENCE_FAILED",
        needs_review: true,
        model_version: null
      }
    } as never);

    renderPage();

    const failedStatus = await screen.findByText("AI chưa thể hoàn tất phân loại");
    expect(failedStatus).toBeTruthy();
    const predictionSection = screen.getByRole("heading", { name: "Kết quả phân loại AI" }).closest("section");
    expect(predictionSection).not.toBeNull();
    expect(within(predictionSection as HTMLElement).queryByText("Danh mục AI đề xuất:")).toBeNull();
    expect(within(predictionSection as HTMLElement).queryByText("Điểm phân loại")).toBeNull();
  });

  it("does not claim a prediction exists when backend returns 404", async () => {
    mockedApi.getPrediction.mockRejectedValue(new ApiError("Prediction not found.", { status: 404 }));
    renderPage();

    expect(await screen.findByText(/Chưa có bản ghi dự đoán AI được lưu/)).toBeTruthy();
    const predictionSection = screen.getByRole("heading", { name: "Kết quả phân loại AI" }).closest("section");
    expect(predictionSection).not.toBeNull();
    expect(within(predictionSection as HTMLElement).queryByText("AI đã phân loại thành công")).toBeNull();
  });

  it("preserves the report detail when prediction or timeline reads are temporarily unavailable", async () => {
    mockedApi.getPrediction.mockRejectedValue(new Error("prediction offline"));
    mockedApi.getHistory.mockRejectedValue(new Error("audit offline"));

    renderPage();

    expect(await screen.findByText(/Đèn tín hiệu giao thông bị hỏng/)).toBeTruthy();
    expect(screen.getByText(/Không thể tải kết quả AI lúc này/)).toBeTruthy();
    expect(screen.getByRole("alert").textContent).toContain("Lịch sử cập nhật hiện chưa khả dụng");
  });

  it("does not show fabricated details when the owner-scoped detail API fails and offers retry", async () => {
    mockedApi.getReport.mockRejectedValue(new Error("not found"));

    renderPage();

    expect(await screen.findByText("Không thể mở phản ánh")).toBeTruthy();
    expect(screen.queryByText(/Đèn tín hiệu giao thông bị hỏng/)).toBeNull();
    expect(screen.getByRole("link", { name: "Quay lại lịch sử phản ánh" }).getAttribute("href")).toBe("/citizen/reports");
    expect(screen.getByRole("button", { name: "Thử lại" })).toBeTruthy();
  });
});
