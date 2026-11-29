import { beforeEach, describe, expect, it, vi } from "vitest";
import { apiClient } from "../../../shared/api/apiClient";
import { API_PATHS } from "../../../shared/api/apiPaths";
import { citizenReportApi } from "./reportApi";

vi.mock("../../../shared/api/apiClient", () => ({
  apiClient: {
    post: vi.fn(),
    postForm: vi.fn(),
    get: vi.fn(),
    requestBlob: vi.fn()
  }
}));

const mockedClient = vi.mocked(apiClient);

describe("citizenReportApi", () => {
  beforeEach(() => vi.clearAllMocks());

  it("posts the backend report JSON contract", async () => {
    mockedClient.post.mockResolvedValue({ data: { id: "report-1" }, meta: {} });
    const payload = {
      raw_content: "Nội dung",
      address: "Đường A",
      latitude: 10,
      longitude: 106
    };
    await citizenReportApi.createReport(payload, "csrf");
    expect(mockedClient.post).toHaveBeenCalledWith(
      API_PATHS.citizen.reports,
      payload,
      { csrfToken: "csrf" }
    );
  });

  it("uploads a multipart field named file without exposing storage details", async () => {
    mockedClient.postForm.mockResolvedValue({ data: { id: "attachment-1" }, meta: {} });
    const file = new File(["image"], "proof.png", { type: "image/png" });
    await citizenReportApi.uploadAttachment("report / 1", file, "csrf");
    const [path, form, options] = mockedClient.postForm.mock.calls[0];
    expect(path).toBe("/api/v1/citizen/reports/report%20%2F%201/attachments");
    expect(form).toBeInstanceOf(FormData);
    expect(form.get("file")).toBe(file);
    expect(options).toEqual({ csrfToken: "csrf" });
  });

  it("loads paginated citizen report history with the existing page contract", async () => {
    const controller = new AbortController();
    mockedClient.get.mockResolvedValue({ data: [], meta: { page: 2, page_size: 10, total: 11 } });
    await citizenReportApi.listReports(2, 10, controller.signal);
    expect(mockedClient.get).toHaveBeenCalledWith(
      "/api/v1/citizen/reports?page=2&page_size=10",
      { signal: controller.signal }
    );
  });

  it("loads the latest AI prediction and public report timeline", async () => {
    mockedClient.get.mockResolvedValue({ data: {} });
    await citizenReportApi.getPrediction("report / 1");
    expect(mockedClient.get).toHaveBeenLastCalledWith(
      "/api/v1/citizen/reports/report%20%2F%201/prediction",
      { signal: undefined }
    );

    await citizenReportApi.getHistory("report / 1");
    expect(mockedClient.get).toHaveBeenLastCalledWith(
      "/api/v1/citizen/reports/report%20%2F%201/history",
      { signal: undefined }
    );
  });

  it("downloads attachment bytes only through the owner-scoped API path", async () => {
    const blob = new Blob(["private image"]);
    mockedClient.requestBlob.mockResolvedValue(blob);
    await expect(citizenReportApi.downloadAttachment("report / 1", "attachment 2")).resolves.toBe(blob);
    expect(mockedClient.requestBlob).toHaveBeenCalledWith(
      "/api/v1/citizen/reports/report%20%2F%201/attachments/attachment%202",
      { signal: undefined }
    );
  });

  it("reads report metadata for upload reconciliation", async () => {
    mockedClient.get.mockResolvedValue({ data: {}, attachments: [] });
    await citizenReportApi.getReport("report-1");
    expect(mockedClient.get).toHaveBeenCalledWith(
      "/api/v1/citizen/reports/report-1",
      { signal: undefined }
    );
  });
});
