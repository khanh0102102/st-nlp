import { beforeEach, describe, expect, it, vi } from "vitest";
import { apiClient } from "../../../shared/api/apiClient";
import { API_PATHS } from "../../../shared/api/apiPaths";
import { citizenProfileApi } from "./profileApi";

vi.mock("../../../shared/api/apiClient", () => ({
  apiClient: {
    get: vi.fn(),
    patch: vi.fn()
  }
}));

const mockedApiClient = vi.mocked(apiClient);

describe("citizenProfileApi", () => {
  beforeEach(() => {
    mockedApiClient.get.mockReset();
    mockedApiClient.patch.mockReset();
  });

  it("loads the signed-in citizen profile from the existing API", async () => {
    const response = {
      data: {
        id: "citizen-1",
        email: "citizen@example.test",
        display_name: "Citizen",
        avatar_url: null
      },
      meta: {}
    };
    mockedApiClient.get.mockResolvedValue(response);

    await expect(citizenProfileApi.getProfile()).resolves.toEqual(response);
    expect(mockedApiClient.get).toHaveBeenCalledWith(
      API_PATHS.citizen.profile,
      { signal: undefined }
    );
  });

  it("sends only the patch payload and the in-memory CSRF proof", async () => {
    const response = {
      data: {
        id: "citizen-1",
        email: "citizen@example.test",
        display_name: "Updated Citizen",
        avatar_url: null
      },
      meta: { audit_event_recorded: true }
    };
    mockedApiClient.patch.mockResolvedValue(response);

    await expect(
      citizenProfileApi.updateProfile({ display_name: "Updated Citizen" }, "csrf-memory")
    ).resolves.toEqual(response);
    expect(mockedApiClient.patch).toHaveBeenCalledWith(
      API_PATHS.citizen.profile,
      { display_name: "Updated Citizen" },
      { csrfToken: "csrf-memory", signal: undefined }
    );
  });
});
