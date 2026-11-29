import { render, screen } from "@testing-library/react";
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
  data: [
    {
      id: "category-1",
      category_code: "ROAD_DAMAGE",
      category_name: "Hư hỏng mặt đường",
      sort_order: 1,
      report_count: 6
    },
    {
      id: "category-2",
      category_code: "OTHER",
      category_name: "Khác",
      sort_order: 11,
      report_count: 0
    }
  ]
};

describe("AdminDashboardPage", () => {
  beforeEach(() => {
    mockedAdminApi.getDashboardSummary.mockReset();
    mockedAdminApi.getDashboardCategories.mockReset();
  });

  it("renders actual dashboard API data", async () => {
    mockedAdminApi.getDashboardSummary.mockResolvedValue(summary);
    mockedAdminApi.getDashboardCategories.mockResolvedValue(categories);

    render(<AdminDashboardPage />);

    expect(await screen.findByText("17")).toBeTruthy();
    expect(screen.getByText("Chờ kiểm duyệt").parentElement?.querySelector("strong")?.textContent).toBe("4");
    expect(screen.getByText("Đang xem xét")).toBeTruthy();
    expect(screen.getByText("Hư hỏng mặt đường")).toBeTruthy();
    expect(screen.getByText("ROAD_DAMAGE")).toBeTruthy();
    expect(screen.getByText("Khác")).toBeTruthy();
    expect(mockedAdminApi.getDashboardSummary).toHaveBeenCalledTimes(1);
    expect(mockedAdminApi.getDashboardCategories).toHaveBeenCalledTimes(1);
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

  it("shows an empty message rather than inventing category rows", async () => {
    mockedAdminApi.getDashboardSummary.mockResolvedValue(summary);
    mockedAdminApi.getDashboardCategories.mockResolvedValue({ data: [] });

    render(<AdminDashboardPage />);

    expect(await screen.findByText("Backend chưa trả về danh mục nào.")).toBeTruthy();
  });

  it("re-fetches dashboard data when the refresh action is selected", async () => {
    const user = userEvent.setup();
    mockedAdminApi.getDashboardSummary.mockResolvedValue(summary);
    mockedAdminApi.getDashboardCategories.mockResolvedValue(categories);

    render(<AdminDashboardPage />);
    await screen.findByText("17");
    await user.click(screen.getByRole("button", { name: "Làm mới" }));

    await vi.waitFor(() => {
      expect(mockedAdminApi.getDashboardSummary).toHaveBeenCalledTimes(2);
    });
  });
});
