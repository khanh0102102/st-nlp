import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../../../shared/api/apiError";
import { useAuth, type AuthContextValue } from "../../auth/AuthContext";
import { CitizenReportCreatePage, validateReportInput, validateSelectedFile } from "./CitizenReportCreatePage";
import { citizenReportApi } from "./reportApi";
import type { CreateCitizenReportResponse } from "./reportTypes";

vi.mock("../../auth/AuthContext", () => ({ useAuth: vi.fn() }));
vi.mock("./reportApi", () => ({
  citizenReportApi: {
    createReport: vi.fn(),
    uploadAttachment: vi.fn(),
    getReport: vi.fn()
  }
}));

vi.mock("./location/CitizenLocationPicker", () => ({
  CitizenLocationPicker: ({
    value,
    onChange,
    readOnly
  }: {
    value: { latitude: number; longitude: number } | null;
    onChange: (coordinates: { latitude: number; longitude: number }) => void;
    readOnly?: boolean;
  }) => (
    <div data-testid={readOnly ? "saved-location-map" : "location-picker"}>
      {value ? (
        <output data-testid={readOnly ? "saved-location-coordinates" : "selected-location-coordinates"}>
          {value.latitude},{value.longitude}
        </output>
      ) : null}
      {!readOnly ? (
        <button
          type="button"
          onClick={() => onChange({ latitude: 15.123456, longitude: 108.234567 })}
        >
          Mock chọn vị trí trên bản đồ
        </button>
      ) : null}
    </div>
  )
}));

const mockedUseAuth = vi.mocked(useAuth);
const mockedApi = vi.mocked(citizenReportApi);

const prediction = {
  id: "prediction-1",
  predicted_category_id: null,
  predicted_category: null,
  model_version_id: null,
  model_version: null,
  preprocessing_run_id: "preprocessing-1",
  preprocessing_version: null,
  confidence_value: null,
  confidence_type: null,
  inference_status: "INFERENCE_FAILED",
  needs_review: true,
  error_code: "ML_SERVICE_UNAVAILABLE",
  processing_time_ms: null,
  created_at: "2026-11-29T00:00:00Z"
};

const createdResponse: CreateCitizenReportResponse = {
  data: {
    id: "report-1",
    raw_content: "Đèn tín hiệu không hoạt động.",
    address: null,
    latitude: null,
    longitude: null,
    status: "SUBMITTED",
    final_category: null,
    submitted_at: "2026-11-29T00:00:00Z",
    created_at: "2026-11-29T00:00:00Z",
    updated_at: "2026-11-29T00:00:00Z"
  },
  meta: { prediction, audit_event_recorded: true }
};

const authValue: AuthContextValue = {
  status: "authenticated",
  user: { id: "citizen-1", email: "citizen@example.test", display_name: "Citizen", role_codes: ["CITIZEN"] },
  csrfToken: "csrf-test-token",
  error: null,
  refreshSession: vi.fn().mockResolvedValue(undefined),
  logout: vi.fn().mockResolvedValue(undefined),
  beginGoogleLogin: vi.fn(),
  updateDisplayName: vi.fn()
};

function renderPage() {
  return render(<MemoryRouter><CitizenReportCreatePage /></MemoryRouter>);
}

function pngFile(name = "evidence.png", size = 12): File {
  return new File([new Uint8Array(size)], name, { type: "image/png" });
}

describe("validateReportInput", () => {
  it("requires non-whitespace content and enforces the 20,000 code-point backend limit", () => {
    expect(validateReportInput("  \n ", "", "", "").rawContent).toContain("Vui lòng nhập");
    expect(validateReportInput("x".repeat(20_001), "", "", "").rawContent).toContain("20.000");
    expect(validateReportInput("😀".repeat(20_000), "", "", "").rawContent).toBeUndefined();
    expect(validateReportInput("Đèn hỏng", "x".repeat(2_001), "", "").address).toContain("2.000");
  });

  it("validates paired coordinates and backend ranges", () => {
    expect(validateReportInput("Hỏng đèn", "", "10", "").coordinates).toContain("cả vĩ độ");
    expect(validateReportInput("Hỏng đèn", "", "91", "106").coordinates).toContain("không hợp lệ");
    expect(validateReportInput("Hỏng đèn", "", "10.2", "106.4").coordinates).toBeUndefined();
  });
});

describe("validateSelectedFile", () => {
  it("accepts JPEG, PNG and WebP only when the extension and browser MIME agree", () => {
    expect(validateSelectedFile(new File(["x"], "road.png", { type: "image/png" }))).toBeNull();
    expect(validateSelectedFile(new File(["x"], "road.jpg", { type: "image/jpeg" }))).toBeNull();
    expect(validateSelectedFile(new File(["x"], "road.webp", { type: "image/webp" }))).toBeNull();
    expect(validateSelectedFile(new File([new Uint8Array(10 * 1024 * 1024)], "maximum.png", { type: "image/png" }))).toBeNull();
    expect(validateSelectedFile(new File(["x"], "road.gif", { type: "image/gif" }))).toContain("JPEG");
    expect(validateSelectedFile(new File(["x"], "road.png", { type: "image/jpeg" }))).toContain("JPEG");
    expect(validateSelectedFile(new File([], "empty.png", { type: "image/png" }))).toContain("không được để trống");
    expect(validateSelectedFile(new File([new Uint8Array(10 * 1024 * 1024 + 1)], "large.png", { type: "image/png" }))).toContain("10 MiB");
  });
});

describe("CitizenReportCreatePage", () => {
  beforeEach(() => {
    mockedUseAuth.mockReturnValue(authValue);
    mockedApi.createReport.mockReset();
    mockedApi.uploadAttachment.mockReset();
    mockedApi.getReport.mockReset();
    mockedApi.createReport.mockResolvedValue(createdResponse);
    mockedApi.uploadAttachment.mockImplementation(async (_id, file) => ({
      data: { id: `attachment-${file.name}`, filename: file.name, mime_type: file.type, size_bytes: file.size },
      meta: { audit_event_recorded: true }
    }));
    mockedApi.getReport.mockResolvedValue({ data: createdResponse.data, attachments: [] });
    let generatedId = 0;
    const testCrypto = Object.create(crypto) as Crypto;
    Object.defineProperty(testCrypto, "randomUUID", {
      value: vi.fn(() => `local-file-${++generatedId}`)
    });
    vi.stubGlobal("crypto", testCrypto);

    const originalURL = URL;
    const TestURL = class extends originalURL {};
    Object.defineProperty(TestURL, "createObjectURL", {
      value: vi.fn(() => "blob:test-preview")
    });
    Object.defineProperty(TestURL, "revokeObjectURL", {
      value: vi.fn()
    });
    vi.stubGlobal("URL", TestURL);
  });

  it("does not send a blank report", async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(screen.getByRole("button", { name: "Gửi phản ánh" }));
    expect(await screen.findByText("Vui lòng nhập nội dung phản ánh.")).toBeTruthy();
    expect(mockedApi.createReport).not.toHaveBeenCalled();
  });

  it("rejects overlong text before calling the API", async () => {
    renderPage();
    fireEvent.change(screen.getByLabelText(/Nội dung phản ánh/), { target: { value: "x".repeat(20_001) } });
    fireEvent.click(screen.getByRole("button", { name: "Gửi phản ánh" }));
    expect(await screen.findByText("Nội dung không được vượt quá 20.000 ký tự.")).toBeTruthy();
    expect(mockedApi.createReport).not.toHaveBeenCalled();
  });

  it("creates a report with the backend field names and no owner/category fields", async () => {
    const user = userEvent.setup();
    renderPage();
    await user.type(screen.getByLabelText(/Nội dung phản ánh/), "Nội dung do người dân gửi.");
    await user.type(screen.getByLabelText("Địa chỉ hoặc thông tin địa điểm"), "  Đường Lê Lợi  ");
    await user.type(screen.getByLabelText("Vĩ độ (latitude)"), "10.2");
    await user.type(screen.getByLabelText("Kinh độ (longitude)"), "106.4");
    await user.click(screen.getByRole("button", { name: "Gửi phản ánh" }));

    await waitFor(() => expect(mockedApi.createReport).toHaveBeenCalledWith({
      raw_content: "Nội dung do người dân gửi.",
      address: "Đường Lê Lợi",
      latitude: 10.2,
      longitude: 106.4
    }, "csrf-test-token"));
    expect(await screen.findByText("Phản ánh đã được tiếp nhận")).toBeTruthy();
    expect(screen.getByText(/AI chưa thể hoàn tất phân loại/)).toBeTruthy();
    expect(screen.queryByText(/Đèn tín hiệu không hoạt động/)).toBeNull();
  });

  it("allows submission without any attachment", async () => {
    const user = userEvent.setup();
    renderPage();
    await user.type(screen.getByLabelText(/Nội dung phản ánh/), "Mặt đường có ổ gà.");
    await user.click(screen.getByRole("button", { name: "Gửi phản ánh" }));
    expect(await screen.findByText("Phản ánh đã được tiếp nhận")).toBeTruthy();
    expect(mockedApi.uploadAttachment).not.toHaveBeenCalled();
  });

  it("uploads one selected image with a separate attachment request", async () => {
    const user = userEvent.setup();
    renderPage();
    await user.type(screen.getByLabelText(/Nội dung phản ánh/), "Nắp hố ga bị vỡ.");
    await user.upload(screen.getByLabelText("Hình ảnh minh chứng"), pngFile());
    await user.click(screen.getByRole("button", { name: "Gửi phản ánh" }));

    await waitFor(() => expect(mockedApi.uploadAttachment).toHaveBeenCalledTimes(1));
    expect(mockedApi.uploadAttachment).toHaveBeenCalledWith("report-1", expect.any(File), "csrf-test-token");
    expect(await screen.findByText(/1\/1 ảnh đã được xác nhận tải lên/)).toBeTruthy();
  });

  it("accepts five images and rejects a sixth", async () => {
    const user = userEvent.setup();
    renderPage();
    const picker = screen.getByLabelText("Hình ảnh minh chứng");
    await user.upload(picker, Array.from({ length: 5 }, (_, index) => pngFile(`evidence-${index}.png`)));
    expect(screen.getByText("5/5 ảnh")).toBeTruthy();
    await user.upload(picker, pngFile("sixth.png"));
    expect(await screen.findByText("Mỗi phản ánh chỉ được đính kèm tối đa 5 ảnh.")).toBeTruthy();
    expect(screen.getAllByAltText(/Xem trước evidence-/)).toHaveLength(5);
    await user.type(screen.getByLabelText(/Nội dung phản ánh/), "Năm ảnh minh chứng.");
    await user.click(screen.getByRole("button", { name: "Gửi phản ánh" }));
    await waitFor(() => expect(mockedApi.uploadAttachment).toHaveBeenCalledTimes(5));
    expect(await screen.findByText(/5\/5 ảnh đã được xác nhận tải lên/)).toBeTruthy();
  });

  it("shows the per-file upload failure and does not post the report again", async () => {
    const user = userEvent.setup();
    mockedApi.uploadAttachment.mockRejectedValue(new ApiError("Upload refused", { status: 415 }));
    renderPage();
    await user.type(screen.getByLabelText(/Nội dung phản ánh/), "Vết nứt trên mặt đường.");
    await user.upload(screen.getByLabelText("Hình ảnh minh chứng"), pngFile());
    await user.click(screen.getByRole("button", { name: "Gửi phản ánh" }));
    expect(await screen.findByText("Tải lên thất bại")).toBeTruthy();
    expect(mockedApi.createReport).toHaveBeenCalledTimes(1);
    expect(mockedApi.uploadAttachment).toHaveBeenCalledTimes(1);
  });

  it("marks a network-ambiguous upload as unknown instead of retrying it", async () => {
    const user = userEvent.setup();
    mockedApi.uploadAttachment.mockRejectedValue(new ApiError("Mất kết nối", { code: "NETWORK_ERROR" }));
    mockedApi.getReport.mockResolvedValue({ data: createdResponse.data, attachments: [] });
    renderPage();
    await user.type(screen.getByLabelText(/Nội dung phản ánh/), "Cây xanh ngã đổ.");
    await user.upload(screen.getByLabelText("Hình ảnh minh chứng"), pngFile());
    await user.click(screen.getByRole("button", { name: "Gửi phản ánh" }));
    expect(await screen.findByText("Chưa xác minh")).toBeTruthy();
    expect(mockedApi.uploadAttachment).toHaveBeenCalledTimes(1);
  });

  it("reconciles an ambiguous upload with a newly persisted attachment", async () => {
    const user = userEvent.setup();
    mockedApi.uploadAttachment.mockRejectedValue(new ApiError("Server timeout", { status: 503 }));
    mockedApi.getReport
      .mockResolvedValueOnce({ data: createdResponse.data, attachments: [] })
      .mockResolvedValueOnce({
        data: createdResponse.data,
        attachments: [{
          id: "attachment-reconciled",
          filename: "evidence.png",
          mime_type: "image/png",
          size_bytes: 12,
          created_at: "2026-11-29T00:00:00Z"
        }]
      });
    renderPage();
    await user.type(screen.getByLabelText(/Nội dung phản ánh/), "Biển báo bị cong.");
    await user.upload(screen.getByLabelText("Hình ảnh minh chứng"), pngFile());
    await user.click(screen.getByRole("button", { name: "Gửi phản ánh" }));
    expect(await screen.findByText(/Đã xác minh ảnh được lưu/)).toBeTruthy();
    expect(mockedApi.uploadAttachment).toHaveBeenCalledTimes(1);
  });

  it("locks the form when report POST has an ambiguous result and never resubmits", async () => {
    const user = userEvent.setup();
    mockedApi.createReport.mockRejectedValue(new ApiError("Không thể kết nối", { code: "NETWORK_ERROR" }));
    renderPage();
    await user.type(screen.getByLabelText(/Nội dung phản ánh/), "Đường bị ngập.");
    await user.click(screen.getByRole("button", { name: "Gửi phản ánh" }));
    expect(await screen.findByText(/Không xác định được máy chủ đã lưu phản ánh/)).toBeTruthy();
    expect((screen.getByLabelText(/Nội dung phản ánh/) as HTMLTextAreaElement).disabled).toBe(true);
    expect(screen.getByRole("button", { name: "Gửi phản ánh" }).hasAttribute("disabled")).toBe(true);
    expect(mockedApi.createReport).toHaveBeenCalledTimes(1);
  });

  it("prevents repeated submit while the first POST is pending", async () => {
    const user = userEvent.setup();
    let resolveCreate: ((value: CreateCitizenReportResponse) => void) | undefined;
    mockedApi.createReport.mockImplementation(() => new Promise((resolve) => { resolveCreate = resolve; }));
    renderPage();
    await user.type(screen.getByLabelText(/Nội dung phản ánh/), "Đèn đường không sáng.");
    const submit = screen.getByRole("button", { name: "Gửi phản ánh" });
    await user.click(submit);
    await user.click(submit);
    expect(mockedApi.createReport).toHaveBeenCalledTimes(1);
    resolveCreate?.(createdResponse);
    expect(await screen.findByText("Phản ánh đã được tiếp nhận")).toBeTruthy();
  });


  it("selects coordinates from the map and submits latitude/longitude in WGS84 order", async () => {
    const user = userEvent.setup();
    renderPage();

    await user.type(screen.getByLabelText(/Nội dung phản ánh/), "Nắp cống bị hỏng.");
    await user.click(screen.getByRole("button", { name: "Mock chọn vị trí trên bản đồ" }));

    expect((screen.getByLabelText("Vĩ độ (latitude)") as HTMLInputElement).value).toBe("15.123456");
    expect((screen.getByLabelText("Kinh độ (longitude)") as HTMLInputElement).value).toBe("108.234567");

    await user.click(screen.getByRole("button", { name: "Gửi phản ánh" }));
    await waitFor(() => expect(mockedApi.createReport).toHaveBeenCalledWith({
      raw_content: "Nắp cống bị hỏng.",
      address: null,
      latitude: 15.123456,
      longitude: 108.234567
    }, "csrf-test-token"));
  });

  it("rejects manually entered coordinates more precise than the backend can persist", async () => {
    const user = userEvent.setup();
    renderPage();
    await user.type(screen.getByLabelText(/Nội dung phản ánh/), "Đường có ổ gà.");
    fireEvent.change(screen.getByLabelText("Vĩ độ (latitude)"), {
      target: { value: "15.1234567" }
    });
    fireEvent.change(screen.getByLabelText("Kinh độ (longitude)"), {
      target: { value: "108.234567" }
    });
    await user.click(screen.getByRole("button", { name: "Gửi phản ánh" }));

    expect(await screen.findByText(/Backend lưu tọa độ tối đa 6 chữ số thập phân/)).toBeTruthy();
    expect(mockedApi.createReport).not.toHaveBeenCalled();
  });

  it("reads back and displays the exact persisted report location from the detail API", async () => {
    const user = userEvent.setup();
    const reportWithLocation = {
      ...createdResponse.data,
      latitude: 15.123456,
      longitude: 108.234567
    };
    mockedApi.createReport.mockResolvedValue({
      ...createdResponse,
      data: reportWithLocation
    });
    mockedApi.getReport.mockResolvedValue({
      data: reportWithLocation,
      attachments: []
    });

    renderPage();
    await user.type(screen.getByLabelText(/Nội dung phản ánh/), "Đèn tín hiệu bị hỏng.");
    await user.click(screen.getByRole("button", { name: "Mock chọn vị trí trên bản đồ" }));
    await user.click(screen.getByRole("button", { name: "Gửi phản ánh" }));

    expect(await screen.findByText("Vị trí đã được xác minh bằng API chi tiết phản ánh.")).toBeTruthy();
    expect(mockedApi.getReport).toHaveBeenCalledWith("report-1");
    expect(screen.getByTestId("saved-location-coordinates").textContent).toBe("15.123456,108.234567");
    expect(mockedApi.createReport).toHaveBeenCalledWith(
      expect.objectContaining({ latitude: 15.123456, longitude: 108.234567 }),
      "csrf-test-token"
    );
  });

  it("warns when the persisted location differs from the submitted WGS84 coordinates", async () => {
    const user = userEvent.setup();
    const submittedReport = {
      ...createdResponse.data,
      latitude: 15.123456,
      longitude: 108.234567
    };
    mockedApi.createReport.mockResolvedValue({
      ...createdResponse,
      data: submittedReport
    });
    mockedApi.getReport.mockResolvedValue({
      data: { ...submittedReport, longitude: 108.234568 },
      attachments: []
    });

    renderPage();
    await user.type(screen.getByLabelText(/Nội dung phản ánh/), "Đường ngập nước.");
    await user.click(screen.getByRole("button", { name: "Mock chọn vị trí trên bản đồ" }));
    await user.click(screen.getByRole("button", { name: "Gửi phản ánh" }));

    expect(await screen.findByText(/tọa độ API chi tiết trả về khác/)).toBeTruthy();
    expect(screen.getByTestId("saved-location-coordinates").textContent).toBe("15.123456,108.234568");
  });

  it("keeps a successfully created report when location read-back is unavailable", async () => {
    const user = userEvent.setup();
    const reportWithLocation = {
      ...createdResponse.data,
      latitude: 15.123456,
      longitude: 108.234567
    };
    mockedApi.createReport.mockResolvedValue({
      ...createdResponse,
      data: reportWithLocation
    });
    mockedApi.getReport.mockRejectedValue(new ApiError("Read-back unavailable", { status: 503 }));

    renderPage();
    await user.type(screen.getByLabelText(/Nội dung phản ánh/), "Biển báo bị nghiêng.");
    await user.click(screen.getByRole("button", { name: "Mock chọn vị trí trên bản đồ" }));
    await user.click(screen.getByRole("button", { name: "Gửi phản ánh" }));

    expect(await screen.findByText(/Chưa xác minh lại được tọa độ/)).toBeTruthy();
    expect(await screen.findByText("Phản ánh đã được tiếp nhận")).toBeTruthy();
    expect(screen.getByTestId("saved-location-coordinates").textContent).toBe("15.123456,108.234567");
    expect(mockedApi.createReport).toHaveBeenCalledTimes(1);
  });

  it("revokes object URLs when an image is removed", async () => {
    const user = userEvent.setup();
    renderPage();
    await user.upload(screen.getByLabelText("Hình ảnh minh chứng"), pngFile());
    await user.click(screen.getByRole("button", { name: "Xóa ảnh evidence.png" }));
    expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:test-preview");
  });
});
