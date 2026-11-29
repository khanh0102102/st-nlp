import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { citizenReportApi } from "./reportApi";
import { CitizenReportHistoryPage } from "./CitizenReportHistoryPage";

vi.mock("./reportApi", () => ({
  citizenReportApi: {
    listReports: vi.fn()
  }
}));

const mockedApi = vi.mocked(citizenReportApi);

function report(overrides: Record<string, unknown> = {}) {
  return {
    id: "report-1",
    raw_content: "Đèn tín hiệu giao thông bị hỏng tại ngã tư.",
    address: "Đường Trần Hưng Đạo",
    latitude: null,
    longitude: null,
    status: "SUBMITTED",
    final_category: null,
    latest_prediction_status: "INFERENCE_FAILED",
    submitted_at: "2026-11-29T02:00:00Z",
    created_at: "2026-11-29T02:00:00Z",
    updated_at: "2026-11-29T02:00:00Z",
    ...overrides
  };
}

function renderPage() {
  return render(<MemoryRouter><CitizenReportHistoryPage /></MemoryRouter>);
}

describe("CitizenReportHistoryPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("loads only API data, displays location and links each report to its detail page", async () => {
    mockedApi.listReports.mockResolvedValue({
      data: [report({
        final_category: {
          id: "category-1",
          category_code: "TRAFFIC_LIGHTS",
          category_name: "Đèn tín hiệu giao thông",
          sort_order: 1
        }
      })] as never,
      meta: { page: 1, page_size: 10, total: 1 }
    });

    renderPage();

    expect(await screen.findByText("Đã xác nhận: Đèn tín hiệu giao thông")).toBeTruthy();
    expect(screen.getByRole("link", { name: /Mã phản ánh/ }).getAttribute("href")).toBe("/citizen/reports/report-1");
    expect(screen.getByText("Đường Trần Hưng Đạo")).toBeTruthy();
    expect(screen.getByText("Đã tiếp nhận")).toBeTruthy();
    expect(screen.getByText("AI: AI chưa thể hoàn tất phân loại")).toBeTruthy();
    expect(screen.getByText("Có 1 phản ánh")).toBeTruthy();
    expect(mockedApi.listReports).toHaveBeenCalledWith(1, 10, expect.any(AbortSignal));
  });

  it("shows an honest empty state when the citizen has no reports", async () => {
    mockedApi.listReports.mockResolvedValue({
      data: [],
      meta: { page: 1, page_size: 10, total: 0 }
    });

    renderPage();

    expect(await screen.findByText("Bạn chưa gửi phản ánh nào")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Tạo phản ánh đầu tiên" }).getAttribute("href")).toBe("/citizen/reports/new");
  });

  it("paginates through the backend instead of loading all reports", async () => {
    mockedApi.listReports.mockImplementation(async (page = 1, pageSize = 10) => ({
      data: [report({ id: "report-" + page })] as never,
      meta: { page, page_size: pageSize, total: 11 }
    }));

    renderPage();

    await screen.findByText("Có 11 phản ánh");
    fireEvent.click(screen.getByRole("button", { name: "Trang sau" }));

    await waitFor(() => {
      expect(mockedApi.listReports).toHaveBeenCalledWith(2, 10, expect.any(AbortSignal));
    });
    expect(await screen.findByText("Mã phản ánh: report-2")).toBeTruthy();
  });

  it("changes page size by sending the supported page_size parameter to the backend", async () => {
    mockedApi.listReports.mockImplementation(async (page = 1, pageSize = 10) => ({
      data: [report({ id: `report-${page}-${pageSize}` })] as never,
      meta: { page, page_size: pageSize, total: 25 }
    }));

    renderPage();
    await screen.findByText("Có 25 phản ánh");

    fireEvent.change(screen.getByRole("combobox", { name: "Số phản ánh mỗi trang" }), {
      target: { value: "20" }
    });

    await waitFor(() => {
      expect(mockedApi.listReports).toHaveBeenLastCalledWith(1, 20, expect.any(AbortSignal));
    });
    expect(await screen.findByText("Mã phản ánh: report-1-20")).toBeTruthy();
    expect(screen.getByText("Trang 1 / 2")).toBeTruthy();
  });

  it("refreshes by re-requesting the current server-side page", async () => {
    mockedApi.listReports.mockResolvedValue({
      data: [report()] as never,
      meta: { page: 1, page_size: 10, total: 1 }
    });

    renderPage();
    await screen.findByText("Có 1 phản ánh");
    fireEvent.click(screen.getByRole("button", { name: "Làm mới" }));

    await waitFor(() => {
      expect(mockedApi.listReports).toHaveBeenCalledTimes(2);
    });
    expect(mockedApi.listReports).toHaveBeenLastCalledWith(1, 10, expect.any(AbortSignal));
  });

  it("exposes a retry action when the history request fails", async () => {
    mockedApi.listReports.mockRejectedValueOnce(new Error("offline"));
    renderPage();

    expect(await screen.findByRole("alert")).toBeTruthy();
    mockedApi.listReports.mockResolvedValue({
      data: [report()] as never,
      meta: { page: 1, page_size: 10, total: 1 }
    });
    fireEvent.click(screen.getByRole("button", { name: "Thử lại" }));

    expect(await screen.findByText("Có 1 phản ánh")).toBeTruthy();
  });
});
