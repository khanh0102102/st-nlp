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
    address: null,
    latitude: null,
    longitude: null,
    status: "SUBMITTED",
    final_category: null,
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

  it("loads only API data and links each citizen report to its detail page", async () => {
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
    expect(screen.getByText("Đã tiếp nhận")).toBeTruthy();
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

  it("paginates using the backend page and page_size values", async () => {
    mockedApi.listReports.mockImplementation(async (page = 1) => ({
      data: [report({ id: "report-" + page })] as never,
      meta: { page, page_size: 10, total: 11 }
    }));

    renderPage();

    await screen.findByText("Có 11 phản ánh");
    fireEvent.click(screen.getByRole("button", { name: "Trang sau" }));

    await waitFor(() => {
      expect(mockedApi.listReports).toHaveBeenCalledWith(2, 10, expect.any(AbortSignal));
    });
    expect(await screen.findByText("Mã phản ánh: report-2")).toBeTruthy();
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
