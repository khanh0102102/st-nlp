import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../../../shared/api/apiError";
import { adminApi } from "../adminApi";
import { AdminDashboardPage } from "./AdminDashboardPage";

vi.mock("../adminApi", () => ({
  adminApi: {
    getDashboardSummary: vi.fn(),
    getDashboardCategories: vi.fn()
  }
}));

const mockedAdminApi = vi.mocked(adminApi);

const summary = {
  data: {
    total_reports: 17,
    pending_reviews: 4,
    status_counts: {
      SUBMITTED: 8,
      UNDER_REVIEW: 4,
      IN_PROGRESS: 3,
      RESOLVED: 1,
      REJECTED: 1,
      CLOSED: 0
    }
  }
};

const categories = {
  data: Array.from({ length: 11 }, (_, index) => ({
    id: `category-${index + 1}`,
    category_code: `CATEGORY_${index + 1}`,
    category_name: `Danh mục ${index + 1}`,
    sort_order: index + 1,
    report_count: index === 0 ? 6 : 0
  }))
};

describe("AdminDashboardPage", () => {
  beforeEach(() => {
    mockedAdminApi.getDashboardSummary.mockReset();
    mockedAdminApi.getDashboardCategories.mockReset();
  });

  it("renders dashboard KPIs, all categories and both report charts from API data", async () => {
    mockedAdminApi.getDashboardSummary.mockResolvedValue(summary);
    mockedAdminApi.getDashboardCategories.mockResolvedValue(categories);

    render(<AdminDashboardPage />);

    expect(await screen.findByText("17")).toBeTruthy();
    expect(
      screen.getByText("Chờ kiểm duyệt").parentElement?.querySelector("strong")?.textContent
    ).toBe("4");
    expect(screen.getByText("Danh mục đang hoạt động").parentElement?.querySelector("strong")?.textContent)
      .toBe("11");
    expect(screen.getAllByText("Đang xem xét").length).toBeGreaterThan(0);
    expect(screen.getByText("Phân bố phản ánh theo danh mục")).toBeTruthy();
    expect(screen.getByText("Phân bố theo trạng thái workflow")).toBeTruthy();
    expect(screen.getAllByText("Danh mục 1").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Danh mục 11").length).toBeGreaterThan(0);
    expect(mockedAdminApi.getDashboardSummary).toHaveBeenCalledWith(
      { status: "", category_code: "", created_from: "", created_to: "" },
      expect.any(AbortSignal)
    );
    expect(mockedAdminApi.getDashboardCategories).toHaveBeenCalledTimes(1);
  });

  it("applies combined date, status and category filters to both dashboard endpoints", async () => {
    const user = userEvent.setup();
    mockedAdminApi.getDashboardSummary.mockResolvedValue(summary);
    mockedAdminApi.getDashboardCategories.mockResolvedValue(categories);
    render(<AdminDashboardPage />);
    await screen.findByText("17");

    fireEvent.change(screen.getByLabelText("Ngày bắt đầu (UTC)"), { target: { value: "2026-11-01" } });
    fireEvent.change(screen.getByLabelText("Ngày kết thúc (UTC)"), { target: { value: "2026-11-20" } });
    await user.selectOptions(screen.getByLabelText("Trạng thái workflow"), "IN_PROGRESS");
    await user.selectOptions(screen.getByLabelText("Danh mục cuối cùng"), "CATEGORY_3");
    await user.click(screen.getByRole("button", { name: "Áp dụng bộ lọc" }));

    await waitFor(() => {
      expect(mockedAdminApi.getDashboardSummary).toHaveBeenLastCalledWith(
        {
          status: "IN_PROGRESS",
          category_code: "CATEGORY_3",
          created_from: "2026-11-01",
          created_to: "2026-11-20"
        },
        expect.any(AbortSignal)
      );
      expect(mockedAdminApi.getDashboardCategories).toHaveBeenLastCalledWith(
        {
          status: "IN_PROGRESS",
          category_code: "CATEGORY_3",
          created_from: "2026-11-01",
          created_to: "2026-11-20"
        },
        expect.any(AbortSignal)
      );
    });
    expect(await screen.findByText("Đang áp dụng:")).toBeTruthy();
  });

  it("resets every dashboard filter and reloads unfiltered data", async () => {
    const user = userEvent.setup();
    mockedAdminApi.getDashboardSummary.mockResolvedValue(summary);
    mockedAdminApi.getDashboardCategories.mockResolvedValue(categories);
    render(<AdminDashboardPage />);
    await screen.findByText("17");

    fireEvent.change(screen.getByLabelText("Ngày bắt đầu (UTC)"), { target: { value: "2026-11-01" } });
    fireEvent.change(screen.getByLabelText("Ngày kết thúc (UTC)"), { target: { value: "2026-11-20" } });
    await user.selectOptions(screen.getByLabelText("Trạng thái workflow"), "RESOLVED");
    await user.selectOptions(screen.getByLabelText("Danh mục cuối cùng"), "CATEGORY_5");
    await user.click(screen.getByRole("button", { name: "Áp dụng bộ lọc" }));
    await waitFor(() => {
      expect(mockedAdminApi.getDashboardSummary).toHaveBeenCalledTimes(2);
    });

    await user.click(screen.getByRole("button", { name: "Đặt lại" }));
    await waitFor(() => {
      expect(mockedAdminApi.getDashboardSummary).toHaveBeenLastCalledWith(
        { status: "", category_code: "", created_from: "", created_to: "" },
        expect.any(AbortSignal)
      );
    });
    expect((screen.getByLabelText("Ngày bắt đầu (UTC)") as HTMLInputElement).value).toBe("");
    expect((screen.getByLabelText("Ngày kết thúc (UTC)") as HTMLInputElement).value).toBe("");
    expect((screen.getByLabelText("Trạng thái workflow") as HTMLSelectElement).value).toBe("");
    expect((screen.getByLabelText("Danh mục cuối cùng") as HTMLSelectElement).value).toBe("");
  });

  it("blocks a reversed date range before sending requests", async () => {
    const user = userEvent.setup();
    mockedAdminApi.getDashboardSummary.mockResolvedValue(summary);
    mockedAdminApi.getDashboardCategories.mockResolvedValue(categories);
    render(<AdminDashboardPage />);
    await screen.findByText("17");
    const callsBefore = mockedAdminApi.getDashboardSummary.mock.calls.length;

    fireEvent.change(screen.getByLabelText("Ngày bắt đầu (UTC)"), { target: { value: "2026-11-20" } });
    fireEvent.change(screen.getByLabelText("Ngày kết thúc (UTC)"), { target: { value: "2026-11-01" } });
    await user.click(screen.getByRole("button", { name: "Áp dụng bộ lọc" }));

    expect((await screen.findByRole("alert")).textContent).toContain(
      "Ngày bắt đầu phải nhỏ hơn hoặc bằng ngày kết thúc."
    );
    expect(mockedAdminApi.getDashboardSummary).toHaveBeenCalledTimes(callsBefore);
  });

  it("renders an explicit access-denied message for backend 403 responses", async () => {
    mockedAdminApi.getDashboardSummary.mockRejectedValue(
      new ApiError("Insufficient permissions.", { status: 403 })
    );
    mockedAdminApi.getDashboardCategories.mockRejectedValue(
      new ApiError("Insufficient permissions.", { status: 403 })
    );

    render(<AdminDashboardPage />);

    expect(await screen.findByText("Backend từ chối quyền truy cập")).toBeTruthy();
  });

  it("explains an expired session on HTTP 401", async () => {
    mockedAdminApi.getDashboardSummary.mockRejectedValue(
      new ApiError("Unauthenticated.", { status: 401 })
    );
    mockedAdminApi.getDashboardCategories.mockRejectedValue(
      new ApiError("Unauthenticated.", { status: 401 })
    );

    render(<AdminDashboardPage />);

    expect(await screen.findByText("Phiên đăng nhập đã hết hạn")).toBeTruthy();
  });

  it("shows an empty response without inventing category rows", async () => {
    mockedAdminApi.getDashboardSummary.mockResolvedValue({
      data: {
        total_reports: 0,
        pending_reviews: 0,
        status_counts: {
          SUBMITTED: 0,
          UNDER_REVIEW: 0,
          IN_PROGRESS: 0,
          RESOLVED: 0,
          REJECTED: 0,
          CLOSED: 0
        }
      }
    });
    mockedAdminApi.getDashboardCategories.mockResolvedValue({ data: [] });

    render(<AdminDashboardPage />);

    expect((await screen.findAllByText("Backend chưa trả về danh mục nào.")).length).toBeGreaterThan(0);
    expect(screen.getAllByText("Chưa có phản ánh phù hợp với bộ lọc hiện tại.").length).toBeGreaterThan(0);
  });

  it("keeps the loading state while a filter request is pending", async () => {
    const user = userEvent.setup();
    mockedAdminApi.getDashboardSummary.mockResolvedValue(summary);
    mockedAdminApi.getDashboardCategories.mockResolvedValue(categories);
    render(<AdminDashboardPage />);
    await screen.findByText("17");

    let resolveSummary!: (value: typeof summary) => void;
    let resolveCategories!: (value: typeof categories) => void;
    mockedAdminApi.getDashboardSummary.mockImplementationOnce(
      () => new Promise((resolve) => { resolveSummary = resolve; })
    );
    mockedAdminApi.getDashboardCategories.mockImplementationOnce(
      () => new Promise((resolve) => { resolveCategories = resolve; })
    );

    await user.selectOptions(screen.getByLabelText("Trạng thái workflow"), "IN_PROGRESS");
    await user.click(screen.getByRole("button", { name: "Áp dụng bộ lọc" }));
    expect(await screen.findByText("Đang tải số liệu dashboard theo bộ lọc...")).toBeTruthy();

    resolveSummary(summary);
    resolveCategories(categories);
    expect(await screen.findByText("17")).toBeTruthy();
  });

  it("re-fetches dashboard data when the refresh action is selected", async () => {
    const user = userEvent.setup();
    mockedAdminApi.getDashboardSummary.mockResolvedValue(summary);
    mockedAdminApi.getDashboardCategories.mockResolvedValue(categories);

    render(<AdminDashboardPage />);
    await screen.findByText("17");
    await user.click(screen.getByRole("button", { name: "Làm mới" }));

    await waitFor(() => {
      expect(mockedAdminApi.getDashboardSummary).toHaveBeenCalledTimes(2);
    });
  });

  it("retries after an API error", async () => {
    const user = userEvent.setup();
    mockedAdminApi.getDashboardSummary
      .mockRejectedValueOnce(new ApiError("Server error.", { status: 500 }))
      .mockResolvedValue(summary);
    mockedAdminApi.getDashboardCategories.mockResolvedValue(categories);

    render(<AdminDashboardPage />);
    expect(await screen.findByText("Không thể tải dashboard")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Thử lại" }));
    expect(await screen.findByText("17")).toBeTruthy();
  });
});
