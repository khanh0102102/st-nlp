import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { adminApi } from "../adminApi";
import { AdminReportListPage } from "./AdminReportListPage";

vi.mock("../adminApi", () => ({
  adminApi: {
    listReports: vi.fn(),
    getCategories: vi.fn()
  }
}));

const mockedApi = vi.mocked(adminApi);

const categories = {
  data: [
    { id: "cat-1", category_code: "ROAD_DAMAGE", category_name: "Hư hỏng mặt đường", sort_order: 1 },
    { id: "cat-2", category_code: "OTHER", category_name: "Khác", sort_order: 11 }
  ]
};

const rows = [
  {
    id: "11111111-1111-4111-8111-111111111111",
    raw_content: "Ổ gà lớn trên đường Nguyễn Huệ.",
    user_id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    address: "Đường Nguyễn Huệ",
    latitude: 15.1,
    longitude: 108.2,
    status: "UNDER_REVIEW",
    final_category: categories.data[0],
    latest_prediction_status: "INFERENCE_FAILED",
    review_status: "PENDING_REVIEW" as const,
    submitted_at: "2026-11-15T02:00:00Z",
    created_at: "2026-11-15T02:00:00Z",
    updated_at: "2026-11-15T03:00:00Z"
  }
];

function renderPage() {
  return render(
    <MemoryRouter>
      <AdminReportListPage />
    </MemoryRouter>
  );
}

describe("AdminReportListPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockedApi.listReports.mockResolvedValue({
      data: rows,
      meta: { page: 1, page_size: 20, total: 1 }
    } as never);
    mockedApi.getCategories.mockResolvedValue(categories as never);
  });

  it("renders real Backend fields including sender id, location and separate AI/review status", async () => {
    renderPage();

    expect(await screen.findByText("Ổ gà lớn trên đường Nguyễn Huệ.")).toBeTruthy();
    expect(screen.getByText(/TK · aaaaaaaa/)).toBeTruthy();
    expect(screen.getAllByText("Hư hỏng mặt đường").length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText("Đường Nguyễn Huệ")).toBeTruthy();
    expect(screen.getAllByText("Đang xem xét").length).toBeGreaterThanOrEqual(2);
    expect(screen.getAllByText("Thất bại").length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText("Chưa kiểm duyệt")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Chi tiết →" }).getAttribute("href"))
      .toBe("/admin/reports/11111111-1111-4111-8111-111111111111");
  });

  it("sends search and filters to server and retains them when moving to the next page", async () => {
    const user = userEvent.setup();
    mockedApi.listReports.mockImplementation(async (filters, page, pageSize) => ({
      data: rows,
      meta: { page, page_size: pageSize, total: 42 }
    }) as never);

    renderPage();
    await screen.findByText("Ổ gà lớn trên đường Nguyễn Huệ.");

    await user.type(screen.getByRole("searchbox", { name: "Mã hoặc nội dung phản ánh" }), "RPT-42");
    await user.selectOptions(screen.getByRole("combobox", { name: "Trạng thái xử lý" }), "UNDER_REVIEW");
    await user.selectOptions(screen.getByRole("combobox", { name: "Danh mục cuối cùng" }), "ROAD_DAMAGE");
    await user.selectOptions(screen.getByRole("combobox", { name: "Trạng thái AI" }), "INFERENCE_FAILED");
    await user.click(screen.getByRole("button", { name: "Áp dụng bộ lọc" }));

    await waitFor(() => {
      expect(mockedApi.listReports).toHaveBeenLastCalledWith(
        {
          q: "RPT-42",
          status: "UNDER_REVIEW",
          category_code: "ROAD_DAMAGE",
          created_from: "",
          created_to: "",
          prediction_status: "INFERENCE_FAILED"
        },
        1,
        20,
        expect.any(AbortSignal)
      );
    });

    await user.click(await screen.findByRole("button", { name: "Trang sau" }));
    await waitFor(() => {
      expect(mockedApi.listReports).toHaveBeenLastCalledWith(
        {
          q: "RPT-42",
          status: "UNDER_REVIEW",
          category_code: "ROAD_DAMAGE",
          created_from: "",
          created_to: "",
          prediction_status: "INFERENCE_FAILED"
        },
        2,
        20,
        expect.any(AbortSignal)
      );
    });
  });

  it("changes page size while preserving active server filters", async () => {
    const user = userEvent.setup();
    mockedApi.listReports.mockImplementation(async (filters, page, pageSize) => ({
      data: rows,
      meta: { page, page_size: pageSize, total: 42 }
    }) as never);
    renderPage();
    await screen.findByText("Ổ gà lớn trên đường Nguyễn Huệ.");

    await user.type(screen.getByRole("searchbox", { name: "Mã hoặc nội dung phản ánh" }), "abc");
    await user.click(screen.getByRole("button", { name: "Áp dụng bộ lọc" }));
    await user.selectOptions(screen.getByRole("combobox", { name: "Số dòng mỗi trang" }), "50");

    await waitFor(() => {
      expect(mockedApi.listReports).toHaveBeenLastCalledWith(
        expect.objectContaining({ q: "abc" }),
        1,
        50,
        expect.any(AbortSignal)
      );
    });
  });



  it("sends UTC calendar date range to the server-side list API", async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByText("Ổ gà lớn trên đường Nguyễn Huệ.");

    fireEvent.change(screen.getByLabelText("Tạo từ ngày"), {
      target: { value: "2026-11-01" }
    });
    fireEvent.change(screen.getByLabelText("Đến ngày"), {
      target: { value: "2026-11-20" }
    });
    await user.click(screen.getByRole("button", { name: "Áp dụng bộ lọc" }));

    await waitFor(() => {
      expect(mockedApi.listReports).toHaveBeenLastCalledWith(
        expect.objectContaining({
          created_from: "2026-11-01",
          created_to: "2026-11-20"
        }),
        1,
        20,
        expect.any(AbortSignal)
      );
    });
  });


  it("shows an honest empty state and does not fabricate records", async () => {
    mockedApi.listReports.mockResolvedValue({
      data: [],
      meta: { page: 1, page_size: 20, total: 0 }
    } as never);

    renderPage();

    expect(await screen.findByText("Không tìm thấy phản ánh")).toBeTruthy();
    expect(screen.queryByRole("table")).toBeNull();
  });

  it("shows errors and retries the same list query", async () => {
    const user = userEvent.setup();
    mockedApi.listReports
      .mockRejectedValueOnce(new Error("Backend unavailable"))
      .mockResolvedValueOnce({
        data: rows,
        meta: { page: 1, page_size: 20, total: 1 }
      } as never);

    renderPage();

    expect(await screen.findByText("Không thể tải danh sách phản ánh")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Thử lại" }));
    expect(await screen.findByText("Ổ gà lớn trên đường Nguyễn Huệ.")).toBeTruthy();
  });
});
