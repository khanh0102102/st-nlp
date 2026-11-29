import type { ComponentProps } from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CitizenLocationPicker } from "./CitizenLocationPicker";

const leafletState = vi.hoisted(() => ({
  mapHandlers: {} as Record<string, (event: unknown) => void>,
  markerHandlers: {} as Record<string, (event?: unknown) => void>,
  tileHandlers: {} as Record<string, (event: unknown) => void>,
  markerPosition: { lat: 10, lng: 106 },
  mapOptions: {} as Record<string, unknown>,
  tileOptions: {} as Record<string, unknown>,
  markerOptions: {} as Record<string, unknown>,
  mapSetView: vi.fn(),
  markerDraggingEnable: vi.fn(),
  markerDraggingDisable: vi.fn()
}));

vi.mock("leaflet", () => {
  const mapObject = {
    on: vi.fn((name: string, handler: (event: unknown) => void) => {
      leafletState.mapHandlers[name] = handler;
      return mapObject;
    }),
    off: vi.fn(),
    remove: vi.fn(),
    invalidateSize: vi.fn(),
    whenReady: vi.fn((callback: () => void) => {
      callback();
      return mapObject;
    }),
    setView: vi.fn((...args: unknown[]) => {
      leafletState.mapSetView(...args);
      return mapObject;
    }),
    getZoom: vi.fn(() => 5),
    removeLayer: vi.fn()
  };

  const tileObject = {
    addTo: vi.fn(() => tileObject),
    on: vi.fn((name: string, handler: (event: unknown) => void) => {
      leafletState.tileHandlers[name] = handler;
      return tileObject;
    }),
    off: vi.fn()
  };

  const markerObject = {
    addTo: vi.fn(() => markerObject),
    on: vi.fn((name: string, handler: (event?: unknown) => void) => {
      leafletState.markerHandlers[name] = handler;
      return markerObject;
    }),
    getLatLng: vi.fn(() => leafletState.markerPosition),
    setLatLng: vi.fn((position: { lat: number; lng: number }) => {
      leafletState.markerPosition = position;
      return markerObject;
    }),
    dragging: {
      enable: leafletState.markerDraggingEnable,
      disable: leafletState.markerDraggingDisable
    }
  };

  const leaflet = {
    map: vi.fn((_element: HTMLElement, options: Record<string, unknown>) => {
      leafletState.mapOptions = options;
      return mapObject;
    }),
    tileLayer: vi.fn((_url: string, options: Record<string, unknown>) => {
      leafletState.tileOptions = options;
      return tileObject;
    }),
    marker: vi.fn((_position: unknown, options: Record<string, unknown>) => {
      leafletState.markerOptions = options;
      return markerObject;
    }),
    latLng: vi.fn((lat: number, lng: number) => ({ lat, lng })),
    divIcon: vi.fn((options: unknown) => options)
  };

  return { default: leaflet, ...leaflet };
});

const originalGeolocationDescriptor = Object.getOwnPropertyDescriptor(
  navigator,
  "geolocation"
);

function setGeolocation(value: Geolocation | undefined): void {
  Object.defineProperty(navigator, "geolocation", {
    configurable: true,
    value
  });
}

function renderPicker(props?: Partial<ComponentProps<typeof CitizenLocationPicker>>) {
  const onChange = props?.onChange ?? vi.fn();
  const rendered = render(
    <CitizenLocationPicker
      value={props?.value ?? null}
      onChange={onChange}
      disabled={props?.disabled}
      readOnly={props?.readOnly}
    />
  );
  return { ...rendered, onChange };
}

describe("CitizenLocationPicker", () => {
  beforeEach(() => {
    leafletState.mapHandlers = {};
    leafletState.markerHandlers = {};
    leafletState.tileHandlers = {};
    leafletState.markerPosition = { lat: 10, lng: 106 };
    leafletState.mapSetView.mockClear();
    leafletState.markerDraggingEnable.mockClear();
    leafletState.markerDraggingDisable.mockClear();
  });

  afterEach(() => {
    if (originalGeolocationDescriptor) {
      Object.defineProperty(navigator, "geolocation", originalGeolocationDescriptor);
    } else {
      Reflect.deleteProperty(navigator, "geolocation");
    }
  });

  it("asks for geolocation only after the citizen clicks the location button", () => {
    const getCurrentPosition = vi.fn();
    setGeolocation({ getCurrentPosition } as unknown as Geolocation);
    renderPicker();

    expect(getCurrentPosition).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Sử dụng vị trí hiện tại" }));
    expect(getCurrentPosition).toHaveBeenCalledTimes(1);
  });

  it("selects map clicks in latitude-longitude order and normalizes to stored precision", () => {
    const { onChange } = renderPicker();

    act(() => {
      leafletState.mapHandlers.click({
        latlng: { lat: 15.123456789, lng: 108.234567891 }
      });
    });

    expect(onChange).toHaveBeenCalledWith({
      latitude: 15.123457,
      longitude: 108.234568
    });
  });

  it("allows a marker drag to adjust the selected WGS84 coordinates", () => {
    const { onChange } = renderPicker({
      value: { latitude: 10, longitude: 106 }
    });

    expect(leafletState.markerOptions.draggable).toBe(true);
    leafletState.markerPosition = { lat: 15.87654321, lng: 108.12345678 };

    act(() => {
      leafletState.markerHandlers.dragend({});
    });

    expect(onChange).toHaveBeenCalledWith({
      latitude: 15.876543,
      longitude: 108.123457
    });
  });

  it("centers the map and adds a non-draggable marker in read-only mode", () => {
    renderPicker({
      value: { latitude: 15.88, longitude: 108.34 },
      readOnly: true
    });

    expect(leafletState.markerOptions.draggable).toBe(false);
    expect(leafletState.mapSetView).toHaveBeenCalledWith(
      { lat: 15.88, lng: 108.34 },
      14,
      { animate: false }
    );
  });

  it("uses the current device position when geolocation succeeds", () => {
    const onChange = vi.fn();
    const getCurrentPosition = vi.fn((success: PositionCallback) => {
      success({
        coords: {
          latitude: 15.123456789,
          longitude: 108.234567891
        }
      } as GeolocationPosition);
    });
    setGeolocation({ getCurrentPosition } as unknown as Geolocation);
    renderPicker({ onChange });

    fireEvent.click(screen.getByRole("button", { name: "Sử dụng vị trí hiện tại" }));

    expect(getCurrentPosition).toHaveBeenCalledWith(
      expect.any(Function),
      expect.any(Function),
      { enableHighAccuracy: true, timeout: 10_000, maximumAge: 0 }
    );
    expect(onChange).toHaveBeenCalledWith({
      latitude: 15.123457,
      longitude: 108.234568
    });
    expect(screen.getByRole("status").textContent).toContain("Đã lấy vị trí thiết bị");
  });

  it("explains when the citizen denies geolocation permission", () => {
    const getCurrentPosition = vi.fn(
      (_success: PositionCallback, error: PositionErrorCallback) => {
        error({ code: 1, message: "denied" } as GeolocationPositionError);
      }
    );
    setGeolocation({ getCurrentPosition } as unknown as Geolocation);
    renderPicker();

    fireEvent.click(screen.getByRole("button", { name: "Sử dụng vị trí hiện tại" }));
    expect(screen.getByRole("status").textContent).toContain("đã từ chối quyền định vị");
  });

  it("explains geolocation timeout without starting a continuous watch", () => {
    const getCurrentPosition = vi.fn(
      (_success: PositionCallback, error: PositionErrorCallback) => {
        error({ code: 3, message: "timeout" } as GeolocationPositionError);
      }
    );
    setGeolocation({ getCurrentPosition } as unknown as Geolocation);
    renderPicker();

    fireEvent.click(screen.getByRole("button", { name: "Sử dụng vị trí hiện tại" }));
    expect(screen.getByRole("status").textContent).toContain("hết thời gian chờ");
    expect(getCurrentPosition).toHaveBeenCalledTimes(1);
  });

  it("handles browsers without geolocation support", () => {
    setGeolocation(undefined);
    renderPicker();

    fireEvent.click(screen.getByRole("button", { name: "Sử dụng vị trí hiện tại" }));
    expect(screen.getByRole("status").textContent).toContain("không hỗ trợ định vị");
  });

  it("keeps coordinate selection available when the tile provider fails", () => {
    const onChange = vi.fn();
    renderPicker({ onChange });

    act(() => {
      leafletState.tileHandlers.tileerror({ tile: {} as HTMLImageElement });
    });

    expect(screen.getByRole("alert").textContent).toContain("Không tải được");
    act(() => {
      leafletState.mapHandlers.click({
        latlng: { lat: 15, lng: 108 }
      });
    });
    expect(onChange).toHaveBeenCalledWith({ latitude: 15, longitude: 108 });
  });

  it("does not change coordinates when the picker is disabled", () => {
    const onChange = vi.fn();
    renderPicker({ disabled: true, onChange });

    act(() => {
      leafletState.mapHandlers.click({
        latlng: { lat: 15, lng: 108 }
      });
    });

    expect(onChange).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Sử dụng vị trí hiện tại" }).hasAttribute("disabled")).toBe(true);
  });
});
