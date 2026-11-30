import { act, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AdminReportMap } from "./AdminReportMap";
import type { AdminMapReportItem } from "../adminTypes";

const leafletState = vi.hoisted(() => ({
  tileHandlers: {} as Record<string, (event: unknown) => void>,
  markerHandlers: [] as Array<Record<string, (event?: unknown) => void>>,
  markerOptions: [] as Array<{ position: unknown; popup: HTMLElement | null }>,
  mapSetView: vi.fn(),
  mapFitBounds: vi.fn()
}));

vi.mock("leaflet", () => {
  const mapObject = {
    off: vi.fn(),
    remove: vi.fn(),
    removeLayer: vi.fn(),
    invalidateSize: vi.fn(),
    whenReady: vi.fn((callback: () => void) => {
      callback();
      return mapObject;
    }),
    setView: vi.fn((...args: unknown[]) => {
      leafletState.mapSetView(...args);
      return mapObject;
    }),
    fitBounds: vi.fn((...args: unknown[]) => {
      leafletState.mapFitBounds(...args);
      return mapObject;
    }),
    getZoom: vi.fn(() => 5)
  };
  const tileObject = {
    addTo: vi.fn(() => tileObject),
    on: vi.fn((name: string, handler: (event: unknown) => void) => {
      leafletState.tileHandlers[name] = handler;
      return tileObject;
    }),
    off: vi.fn()
  };
  const leaflet = {
    map: vi.fn(() => mapObject),
    tileLayer: vi.fn(() => tileObject),
    marker: vi.fn((position: unknown) => {
      const markerRecord = { position, popup: null as HTMLElement | null };
      leafletState.markerOptions.push(markerRecord);
      const handlers: Record<string, (event?: unknown) => void> = {};
      leafletState.markerHandlers.push(handlers);
      const markerObject = {
        addTo: vi.fn(() => markerObject),
        bindPopup: vi.fn((popup: HTMLElement) => {
          markerRecord.popup = popup;
          return markerObject;
        }),
        on: vi.fn((name: string, handler: (event?: unknown) => void) => {
          handlers[name] = handler;
          return markerObject;
        })
      };
      return markerObject;
    }),
    divIcon: vi.fn((options: unknown) => options),
    latLngBounds: vi.fn((positions: unknown) => positions)
  };
  return { default: leaflet };
});

const report: AdminMapReportItem = {
  id: "11111111-1111-4111-8111-111111111111",
  summary: "<img src=x onerror=alert(1)> ổ gà",
  category: {
    id: "category-1",
    category_code: "ROAD_DAMAGE",
    category_name: "Hư hỏng mặt đường",
    sort_order: 1
  },
  status: "UNDER_REVIEW",
  submitted_at: "2026-11-15T02:00:00Z",
  latitude: 15.123456,
  longitude: 108.654321
};

describe("AdminReportMap", () => {
  beforeEach(() => {
    leafletState.tileHandlers = {};
    leafletState.markerHandlers = [];
    leafletState.markerOptions = [];
    leafletState.mapSetView.mockClear();
    leafletState.mapFitBounds.mockClear();
  });

  it("renders a WGS84 marker in latitude-longitude order with a safe detail popup", () => {
    const onSelect = vi.fn();
    render(<AdminReportMap reports={[report]} onSelect={onSelect} />);

    expect(leafletState.markerOptions).toHaveLength(1);
    expect(leafletState.markerOptions[0].position).toEqual([15.123456, 108.654321]);
    const popup = leafletState.markerOptions[0].popup;
    expect(popup?.textContent).toContain(report.id);
    expect(popup?.textContent).toContain(report.summary);
    expect(popup?.querySelector("a")?.getAttribute("href")).toBe(
      "/admin/reports/" + report.id
    );
    expect(popup?.querySelector("img")).toBeNull();

    act(() => leafletState.markerHandlers[0].click?.());
    expect(onSelect).toHaveBeenCalledWith(report);
  });

  it("ignores invalid WGS84 points and reports a tile-provider error", () => {
    const invalid = { ...report, id: "invalid", latitude: 91 } as AdminMapReportItem;
    render(<AdminReportMap reports={[invalid]} onSelect={vi.fn()} />);

    expect(leafletState.markerOptions).toHaveLength(0);
    act(() => leafletState.tileHandlers.tileerror?.({
      tile: document.createElement("img")
    }));
    expect(screen.getByRole("alert").textContent).toContain("Không tải được bản đồ nền");
  });
});
