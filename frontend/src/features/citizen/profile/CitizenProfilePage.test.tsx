import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../../../shared/api/apiError";
import { useAuth, type AuthContextValue } from "../../auth/AuthContext";
import { CitizenProfilePage, validateProfileInput } from "./CitizenProfilePage";
import { citizenProfileApi } from "./profileApi";
import type { CitizenProfileResponse } from "./profileTypes";

vi.mock("../../auth/AuthContext", () => ({
  useAuth: vi.fn()
}));

vi.mock("./profileApi", () => ({
  citizenProfileApi: {
    getProfile: vi.fn(),
    updateProfile: vi.fn()
  }
}));

const mockedUseAuth = vi.mocked(useAuth);
const mockedProfileApi = vi.mocked(citizenProfileApi);

const initialResponse: CitizenProfileResponse = {
  data: {
    id: "citizen-1",
    email: "citizen@example.test",
    display_name: "Citizen Example",
    avatar_url: "https://cdn.example.test/avatar.png"
  },
  meta: {}
};

const updateDisplayName = vi.fn();

const authValue: AuthContextValue = {
  status: "authenticated",
  user: {
    id: "citizen-1",
    email: "citizen@example.test",
    display_name: "Citizen Example",
    role_codes: ["CITIZEN"]
  },
  csrfToken: "csrf-memory-token",
  error: null,
  refreshSession: vi.fn().mockResolvedValue(undefined),
  logout: vi.fn().mockResolvedValue(undefined),
  beginGoogleLogin: vi.fn(),
  updateDisplayName
};

function renderPage() {
  return render(
    <MemoryRouter>
      <CitizenProfilePage />
    </MemoryRouter>
  );
}

describe("CitizenProfilePage", () => {
  it("rejects control characters in the display name", () => {
    expect(validateProfileInput("Citizen" + String.fromCharCode(1) + "Name", "")).toBe(
      "Tên hiển thị chứa ký tự không được hỗ trợ."
    );
  });

  beforeEach(() => {
    mockedUseAuth.mockReturnValue(authValue);
    mockedProfileApi.getProfile.mockReset();
    mockedProfileApi.updateProfile.mockReset();
    updateDisplayName.mockReset();
    mockedProfileApi.getProfile.mockResolvedValue(initialResponse);
  });

  it("loads the real profile shape and keeps email read-only", async () => {
    renderPage();

    expect(await screen.findByDisplayValue("Citizen Example")).toBeTruthy();
    const email = screen.getByLabelText("Email tài khoản") as HTMLInputElement;

    expect(email.value).toBe("citizen@example.test");
    expect(email.readOnly).toBe(true);
    expect(mockedProfileApi.getProfile).toHaveBeenCalledTimes(1);
  });

  it("patches only changed fields and reports the backend success", async () => {
    const user = userEvent.setup();
    mockedProfileApi.updateProfile.mockResolvedValue({
      data: {
        ...initialResponse.data,
        display_name: "Tên mới"
      },
      meta: { audit_event_recorded: true }
    });

    renderPage();
    const nameInput = await screen.findByLabelText("Tên hiển thị");
    await user.clear(nameInput);
    await user.type(nameInput, "Tên mới");
    await user.click(screen.getByRole("button", { name: "Lưu thay đổi" }));

    await waitFor(() => {
      expect(mockedProfileApi.updateProfile).toHaveBeenCalledWith(
        { display_name: "Tên mới" },
        "csrf-memory-token"
      );
    });
    expect(await screen.findByText("Thông tin hồ sơ đã được cập nhật.")).toBeTruthy();
    expect(updateDisplayName).toHaveBeenCalledWith("Tên mới");
  });

  it("validates avatar URLs before making a request", async () => {
    const user = userEvent.setup();
    renderPage();

    const avatarInput = await screen.findByLabelText("URL ảnh đại diện");
    await user.clear(avatarInput);
    await user.type(avatarInput, "http://example.test/avatar.png");
    await user.click(screen.getByRole("button", { name: "Lưu thay đổi" }));

    expect(await screen.findByText(/URL ảnh đại diện phải là HTTPS/)).toBeTruthy();
    expect(mockedProfileApi.updateProfile).not.toHaveBeenCalled();
  });

  it("shows validation details returned by the backend", async () => {
    const user = userEvent.setup();
    mockedProfileApi.updateProfile.mockRejectedValue(
      new ApiError("Dữ liệu gửi lên không hợp lệ.", {
        status: 422,
        details: [
          {
            loc: ["body", "avatar_url"],
            msg: "Value error, Avatar URL must be a valid HTTPS URL."
          }
        ]
      })
    );

    renderPage();
    const avatarInput = await screen.findByLabelText("URL ảnh đại diện");
    await user.clear(avatarInput);
    await user.type(avatarInput, "https://example.test/avatar.png");
    await user.click(screen.getByRole("button", { name: "Lưu thay đổi" }));

    expect(
      await screen.findByText("Avatar URL must be a valid HTTPS URL.")
    ).toBeTruthy();
  });

  it("shows a backend permission error instead of pretending profile access succeeded", async () => {
    mockedProfileApi.getProfile.mockRejectedValue(
      new ApiError("Insufficient permissions.", { status: 403 })
    );

    renderPage();

    expect(
      await screen.findByText("Backend từ chối quyền truy cập hồ sơ người dân.")
    ).toBeTruthy();
  });
});
