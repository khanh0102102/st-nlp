import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { adminApi } from "../adminApi";
import type { AdminMapReportItem } from "../adminTypes";
import { AdminReportMapPage } from "./AdminReportMapPage";

vi.mock("../adminApi", () => ({
  adminApi: {
    listMapReports: vi.fn(),
    getCategories: vi.fn()
  }
}));

vi.mock("../components/AdminReportMap", () => ({
  AdminReportMap: ({
    reports,
    onSelect
  }: {
    reports: AdminMapReportItem[];
    onSelect: (report: AdminMapReportItem) => void;
  }) => (
    <div data-testid="map">
      {reports.map((report) => (
        <button key={report.id} type="button" onClick={() => onSelect(report)}>
          Marker {report.id}
        </button>
      ))}
    </div>
  )
}));

const mockedApi = vi.mocked(adminApi);
const category = {
  id: "category-1",
  category_code: "ROAD_DAMAGE",
  category_name: "Hư hỏng mặt đường",
  sort_order: 1
};
const report: AdminMapReportItem = {
  id: "11111111-1111-4111-8111-111111111111",
  summary: "Ổ gà lớn trên đường Nguyễn Huệ.",
  category,
  status: "UNDER_REVIEW",
  submitted_at: "2026-11-15T02:00:00Z",
  latitude: 15.1,
  longitude: 108.2
};

function renderPage() {
  return render(
    <MemoryRouter>
      <AdminReportMapPage />
    </MemoryRouter>
  );
}

describe("AdminReportMapPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockedApi.getCategories.mockResolvedValue({ data: [category] } as never);
    mockedApi.listMapReports.mockResolvedValue({
      data: [report],
      meta: { page: 1, page_size: 50, total: 1 }
    } as never);
  });

  it("loads a bounded marker page and opens the selected report detail", async () => {
    const user = userEvent.setup();
    renderPage();

    expect(await screen.findByTestId("map")).toBeTruthy();
    expect(mockedApi.listMapReports).toHaveBeenCalledWith(
      { status: "", category_code: "", created_from: "", created_to: "" },
      1,
      50,
      expect.any(AbortSignal)
    );
    await user.click(screen.getByRole("button", { name: "Marker " + report.id }));
    expect(screen.getByText(report.summary)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Mở chi tiết phản ánh →" }).getAttribute("href"))
      .toBe("/admin/reports/" + report.id);
  });

  it("applies category, status and date filters to the map API", async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByTestId("map");

    await user.selectOptions(screen.getByLabelText("Trạng thái xử lý"), "IN_PROGRESS");
    await user.selectOptions(screen.getByLabelText("Danh mục cuối cùng"), "ROAD_DAMAGE");
    fireEvent.change(screen.getByLabelText("Tạo từ ngày"), {
      target: { value: "2026-11-01" }
    });
    fireEvent.change(screen.getByLabelText("Đến ngày"), {
      target: { value: "2026-11-20" }
    });
    await user.click(screen.getByRole("button", { name: "Áp dụng bộ lọc" }));

    await waitFor(() => {
      expect(mockedApi.listMapReports).toHaveBeenLastCalledWith(
        {
          status: "IN_PROGRESS",
          category_code: "ROAD_DAMAGE",
          created_from: "2026-11-01",
          created_to: "2026-11-20"
        },
        1,
        50,
        expect.any(AbortSignal)
      );
    });
  });

  it("moves between server pages without changing the page-size cap", async () => {
    const user = userEvent.setup();
    mockedApi.listMapReports.mockImplementation(async (_filters, page, pageSize) => ({
      data: [report],
      meta: { page, page_size: pageSize, total: 101 }
    }) as never);
    renderPage();
    await screen.findByTestId("map");
    await user.click(screen.getByRole("button", { name: "Trang sau" }));

    await waitFor(() => {
      expect(mockedApi.listMapReports).toHaveBeenLastCalledWith(
        { status: "", category_code: "", created_from: "", created_to: "" },
        2,
        50,
        expect.any(AbortSignal)
      );
    });
  });

  it("shows an honest empty state for reports without stored coordinates", async () => {
    mockedApi.listMapReports.mockResolvedValue({
      data: [],
      meta: { page: 1, page_size: 50, total: 0 }
    } as never);
    renderPage();
    expect(await screen.findByText("Không có phản ánh có vị trí phù hợp")).toBeTruthy();
    expect(screen.queryByTestId("map")).toBeNull();
  });

  it("shows API failure and retries the same server query", async () => {
    const user = userEvent.setup();
    mockedApi.listMapReports
      .mockRejectedValueOnce(new Error("Backend unavailable"))
      .mockResolvedValueOnce({
        data: [report],
        meta: { page: 1, page_size: 50, total: 1 }
      } as never);
    renderPage();
    expect(await screen.findByText("Không thể tải dữ liệu bản đồ")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Thử lại" }));
    expect(await screen.findByTestId("map")).toBeTruthy();
  });
});
