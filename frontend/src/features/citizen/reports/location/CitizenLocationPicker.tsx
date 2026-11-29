import { useEffect, useRef, useState } from "react";
import L, { type Map as LeafletMap, type LeafletMouseEvent, type Marker as LeafletMarker } from "leaflet";
import "leaflet/dist/leaflet.css";
import { LOCATION_MAP_CONFIG } from "./locationMapConfig";
import {
  isValidWgs84Coordinates,
  normalizeWgs84Coordinates,
  type Wgs84Coordinates
} from "./coordinates";

export interface CitizenLocationPickerProps {
  value: Wgs84Coordinates | null;
  onChange: (coordinates: Wgs84Coordinates) => void;
  disabled?: boolean;
  readOnly?: boolean;
}

type GeolocationErrorCode = 1 | 2 | 3;

const markerIcon = L.divIcon({
  className: "citizen-location-div-icon",
  html: '<span class="citizen-location-marker__pin" aria-hidden="true"></span>',
  iconSize: [34, 42],
  iconAnchor: [17, 42]
});

function geolocationErrorMessage(code: GeolocationErrorCode): string {
  switch (code) {
    case 1:
      return "Bạn đã từ chối quyền định vị. Hãy cho phép quyền vị trí trong trình duyệt hoặc chọn trực tiếp trên bản đồ.";
    case 2:
      return "Trình duyệt không xác định được vị trí hiện tại. Bạn có thể chọn vị trí trên bản đồ hoặc nhập tọa độ.";
    case 3:
      return "Định vị hết thời gian chờ. Hãy thử lại hoặc chọn vị trí trên bản đồ.";
    default:
      return "Không thể lấy vị trí thiết bị. Bạn có thể chọn trực tiếp trên bản đồ.";
  }
}

export function CitizenLocationPicker({
  value,
  onChange,
  disabled = false,
  readOnly = false
}: CitizenLocationPickerProps) {
  const mapElementRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<LeafletMap | null>(null);
  const markerRef = useRef<LeafletMarker | null>(null);
  const onChangeRef = useRef(onChange);
  const canSelectRef = useRef(!disabled && !readOnly);
  const [isLocating, setIsLocating] = useState(false);
  const [geolocationMessage, setGeolocationMessage] = useState<string | null>(null);
  const [tileError, setTileError] = useState(false);

  useEffect(() => {
    onChangeRef.current = onChange;
    canSelectRef.current = !disabled && !readOnly;
  }, [onChange, disabled, readOnly]);

  useEffect(() => {
    const element = mapElementRef.current;
    if (!element) return;

    const map = L.map(element, {
      center: LOCATION_MAP_CONFIG.defaultCenter,
      zoom: LOCATION_MAP_CONFIG.defaultZoom,
      zoomControl: true,
      scrollWheelZoom: true,
      doubleClickZoom: true,
      keyboard: true
    });
    mapRef.current = map;

    const failedTiles = new Set<HTMLImageElement>();
    let tileLayer: L.TileLayer | null = null;

    if (LOCATION_MAP_CONFIG.configurationError) {
      setTileError(true);
    } else {
      tileLayer = L.tileLayer(LOCATION_MAP_CONFIG.tileUrl, {
        maxZoom: LOCATION_MAP_CONFIG.maxZoom,
        attribution: LOCATION_MAP_CONFIG.attribution
      }).addTo(map);

      tileLayer.on("tileerror", (event: L.TileEvent) => {
        failedTiles.add(event.tile);
        setTileError(true);
      });
      tileLayer.on("tileload", (event: L.TileEvent) => {
        failedTiles.delete(event.tile);
        setTileError(failedTiles.size > 0);
      });
      tileLayer.on("tileunload", (event: L.TileEvent) => {
        failedTiles.delete(event.tile);
        setTileError(failedTiles.size > 0);
      });
    }

    const handleMapClick = (event: LeafletMouseEvent) => {
      if (!canSelectRef.current) return;
      const coordinates = normalizeWgs84Coordinates(event.latlng.lat, event.latlng.lng);
      if (coordinates) onChangeRef.current(coordinates);
    };

    map.on("click", handleMapClick);
    map.whenReady(() => map.invalidateSize());

    return () => {
      map.off("click", handleMapClick);
      tileLayer?.off();
      map.remove();
      mapRef.current = null;
      markerRef.current = null;
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (
      !value ||
      !isValidWgs84Coordinates(value.latitude, value.longitude)
    ) {
      if (markerRef.current) {
        map.removeLayer(markerRef.current);
        markerRef.current = null;
      }
      return;
    }

    const position = L.latLng(value.latitude, value.longitude);
    let marker = markerRef.current;

    if (!marker) {
      marker = L.marker(position, {
        icon: markerIcon,
        draggable: !readOnly && !disabled,
        keyboard: !readOnly && !disabled,
        title: "Vị trí phản ánh đã chọn"
      }).addTo(map);

      marker.on("dragend", () => {
        if (!canSelectRef.current) return;
        const current = marker?.getLatLng();
        if (!current) return;
        const coordinates = normalizeWgs84Coordinates(current.lat, current.lng);
        if (coordinates) onChangeRef.current(coordinates);
      });
      markerRef.current = marker;
    } else {
      marker.setLatLng(position);
      if (marker.dragging) {
        if (!readOnly && !disabled) marker.dragging.enable();
        else marker.dragging.disable();
      }
    }

    map.setView(position, Math.max(map.getZoom(), LOCATION_MAP_CONFIG.selectedZoom), {
      animate: false
    });
  }, [value?.latitude, value?.longitude, disabled, readOnly]);

  function useCurrentLocation(): void {
    if (disabled || readOnly || isLocating) return;

    const geolocation =
      typeof navigator === "undefined" ? undefined : navigator.geolocation;

    if (!geolocation) {
      setGeolocationMessage(
        "Trình duyệt hoặc môi trường hiện tại không hỗ trợ định vị. Bạn có thể chọn trên bản đồ hoặc nhập tọa độ."
      );
      return;
    }

    setGeolocationMessage(null);
    setIsLocating(true);

    geolocation.getCurrentPosition(
      (position) => {
        const coordinates = normalizeWgs84Coordinates(
          position.coords.latitude,
          position.coords.longitude
        );
        setIsLocating(false);

        if (!coordinates) {
          setGeolocationMessage("Thiết bị trả về tọa độ ngoài miền WGS84 hợp lệ.");
          return;
        }

        onChangeRef.current(coordinates);
        setGeolocationMessage("Đã lấy vị trí thiết bị. Bạn có thể kéo marker để điều chỉnh.");
      },
      (error) => {
        setIsLocating(false);
        setGeolocationMessage(geolocationErrorMessage(error.code as GeolocationErrorCode));
      },
      {
        enableHighAccuracy: true,
        timeout: 10_000,
        maximumAge: 0
      }
    );
  }

  const locationDescription = value
    ? `Vị trí đang chọn: vĩ độ ${value.latitude}, kinh độ ${value.longitude}.`
    : "Nhấn vào bản đồ để chọn vị trí. Bạn cũng có thể dùng vị trí thiết bị hoặc nhập tọa độ bên dưới.";

  return (
    <section className="citizen-location-picker" aria-label="Chọn vị trí phản ánh">
      {!readOnly ? (
        <div className="citizen-location-toolbar">
          <button
            className="button button-secondary"
            type="button"
            onClick={useCurrentLocation}
            disabled={disabled || isLocating}
          >
            {isLocating ? "Đang xác định vị trí..." : "Sử dụng vị trí hiện tại"}
          </button>
          <p className="report-help">Trình duyệt chỉ hỏi quyền định vị sau khi bạn nhấn nút.</p>
        </div>
      ) : null}

      <div
        className="citizen-location-map"
        ref={mapElementRef}
        role="application"
        aria-label="Bản đồ Leaflet, hệ tọa độ WGS84"
        aria-disabled={disabled || readOnly}
      />

      {LOCATION_MAP_CONFIG.configurationError ? (
        <p className="citizen-location-map-error" role="alert">
          {LOCATION_MAP_CONFIG.configurationError} Bạn vẫn có thể nhập tọa độ thủ công.
        </p>
      ) : tileError ? (
        <p className="citizen-location-map-error" role="alert">
          Không tải được một số ô bản đồ. Bạn vẫn có thể chọn tọa độ, dùng định vị thiết bị hoặc nhập thủ công.
        </p>
      ) : null}

      {geolocationMessage ? (
        <p className="citizen-location-status" role="status">{geolocationMessage}</p>
      ) : null}

      <p className="report-help citizen-location-description">{locationDescription}</p>
      {disabled && !readOnly ? (
        <p className="report-help">Bản đồ tạm khóa trong khi phản ánh đang được gửi.</p>
      ) : null}
    </section>
  );
}

export { geolocationErrorMessage };
