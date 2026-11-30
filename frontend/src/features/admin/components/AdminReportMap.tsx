import { useEffect, useRef, useState } from "react";
import L, {
  type Map as LeafletMap,
  type Marker as LeafletMarker,
  type TileLayer as LeafletTileLayer
} from "leaflet";
import "leaflet/dist/leaflet.css";
import { ROUTE_PATHS } from "../../../app/routePaths";
import { LOCATION_MAP_CONFIG } from "../../../shared/maps/locationMapConfig";
import { isValidWgs84Coordinates } from "../../../shared/maps/coordinates";
import type { AdminMapReportItem } from "../adminTypes";

export interface AdminReportMapProps {
  reports: AdminMapReportItem[];
  onSelect: (report: AdminMapReportItem) => void;
}

const STATUS_LABELS: Record<string, string> = {
  SUBMITTED: "Đã tiếp nhận",
  UNDER_REVIEW: "Đang xem xét",
  IN_PROGRESS: "Đang xử lý",
  RESOLVED: "Đã giải quyết",
  REJECTED: "Đã từ chối",
  CLOSED: "Đã đóng"
};

function statusClass(status: string): string {
  switch (status) {
    case "UNDER_REVIEW": return "under_review";
    case "IN_PROGRESS": return "in_progress";
    case "RESOLVED": return "resolved";
    case "REJECTED": return "rejected";
    case "CLOSED": return "closed";
    default: return "submitted";
  }
}

function formatDate(value: string): string {
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return value;
  return new Intl.DateTimeFormat("vi-VN", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Asia/Ho_Chi_Minh"
  }).format(parsed);
}

function createPopup(report: AdminMapReportItem): HTMLElement {
  const container = document.createElement("div");
  container.className = "admin-map-popup";

  const identifier = document.createElement("strong");
  identifier.textContent = "Mã phản ánh: " + report.id;
  container.append(identifier);

  const summary = document.createElement("p");
  summary.textContent = report.summary;
  container.append(summary);

  const category = document.createElement("p");
  category.textContent = "Danh mục: " +
    (report.category?.category_name ?? "Chưa xác nhận");
  container.append(category);

  const status = document.createElement("p");
  status.textContent = "Trạng thái: " +
    (STATUS_LABELS[report.status] ?? report.status);
  container.append(status);

  const submitted = document.createElement("time");
  submitted.dateTime = report.submitted_at;
  submitted.textContent = "Gửi lúc: " + formatDate(report.submitted_at);
  container.append(submitted);

  const detail = document.createElement("a");
  detail.href = ROUTE_PATHS.adminReportDetail(report.id);
  detail.textContent = "Mở chi tiết phản ánh";
  container.append(detail);

  return container;
}

export function AdminReportMap({ reports, onSelect }: AdminReportMapProps) {
  const mapElementRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<LeafletMap | null>(null);
  const markersRef = useRef<LeafletMarker[]>([]);
  const onSelectRef = useRef(onSelect);
  const [providerError, setProviderError] = useState<string | null>(
    LOCATION_MAP_CONFIG.configurationError
  );

  useEffect(() => {
    onSelectRef.current = onSelect;
  }, [onSelect]);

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

    let tileLayer: LeafletTileLayer | null = null;
    const failedTiles = new Set<HTMLElement>();
    if (LOCATION_MAP_CONFIG.configurationError) {
      setProviderError(LOCATION_MAP_CONFIG.configurationError);
    } else {
      tileLayer = L.tileLayer(LOCATION_MAP_CONFIG.tileUrl, {
        maxZoom: LOCATION_MAP_CONFIG.maxZoom,
        attribution: LOCATION_MAP_CONFIG.attribution
      }).addTo(map);
      tileLayer.on("tileerror", (event: L.TileEvent) => {
        failedTiles.add(event.tile);
        setProviderError("Không tải được bản đồ nền. Vị trí phản ánh vẫn được giữ; hãy thử tải lại trang hoặc kiểm tra cấu hình nhà cung cấp bản đồ.");
      });
      tileLayer.on("tileload", (event: L.TileEvent) => {
        failedTiles.delete(event.tile);
        if (failedTiles.size === 0) setProviderError(null);
      });
      tileLayer.on("tileunload", (event: L.TileEvent) => {
        failedTiles.delete(event.tile);
      });
    }

    map.whenReady(() => map.invalidateSize());
    return () => {
      tileLayer?.off();
      map.remove();
      mapRef.current = null;
      markersRef.current = [];
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    markersRef.current.forEach((marker) => map.removeLayer(marker));
    markersRef.current = [];

    const validReports = reports.filter((report) =>
      isValidWgs84Coordinates(report.latitude, report.longitude)
    );
    const positions: [number, number][] = [];

    validReports.forEach((report) => {
      const position: [number, number] = [report.latitude, report.longitude];
      positions.push(position);
      const icon = L.divIcon({
        className: "admin-map-marker-icon",
        html: '<span class="admin-map-marker-pin admin-map-marker-pin--' +
          statusClass(report.status) + '" aria-hidden="true"></span>',
        iconSize: [30, 38],
        iconAnchor: [15, 38]
      });
      const marker = L.marker(position, {
        icon,
        title: "Phản ánh " + report.id,
        keyboard: true
      }).addTo(map);
      marker.bindPopup(createPopup(report));
      marker.on("click", () => onSelectRef.current(report));
      markersRef.current.push(marker);
    });

    if (positions.length === 1) {
      map.setView(positions[0], Math.max(map.getZoom(), 12), { animate: false });
    } else if (positions.length > 1) {
      map.fitBounds(L.latLngBounds(positions), {
        padding: [24, 24],
        maxZoom: 14
      });
    }

    return () => {
      markersRef.current.forEach((marker) => map.removeLayer(marker));
      markersRef.current = [];
    };
  }, [reports]);

  return (
    <div className="admin-report-map" aria-label="Bản đồ vị trí phản ánh">
      <div
        ref={mapElementRef}
        className="admin-report-map-canvas"
        role="application"
        aria-label="Bản đồ tương tác. Dùng phím mũi tên để di chuyển và nút cộng trừ để phóng to."
      />
      {providerError ? (
        <p className="admin-report-map-provider-error" role="alert">
          {providerError}
        </p>
      ) : null}
    </div>
  );
}
