const DEFAULT_OSM_TILE_URL = "https://tile.openstreetmap.org/{z}/{x}/{y}.png";
const OSM_ATTRIBUTION =
  '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>';

const configuredTileUrl = import.meta.env.VITE_MAP_TILE_URL?.trim();
const tileUrl = configuredTileUrl || DEFAULT_OSM_TILE_URL;
const configuredAttribution = import.meta.env.VITE_MAP_TILE_ATTRIBUTION?.trim();
const isDefaultOsmProvider = tileUrl === DEFAULT_OSM_TILE_URL;
const attribution = configuredAttribution || (isDefaultOsmProvider ? OSM_ATTRIBUTION : "");

const parsedMaxZoom = Number(import.meta.env.VITE_MAP_MAX_ZOOM ?? "19");
const maxZoom =
  Number.isInteger(parsedMaxZoom) && parsedMaxZoom >= 1 && parsedMaxZoom <= 22
    ? parsedMaxZoom
    : 19;

let configurationError: string | null = null;
if (!tileUrl.startsWith("https://")) {
  configurationError = "Tile provider phải dùng HTTPS.";
} else if (!attribution) {
  configurationError =
    "Tile provider tùy chỉnh phải khai báo VITE_MAP_TILE_ATTRIBUTION để hiển thị attribution.";
}

export const LOCATION_MAP_CONFIG = Object.freeze({
  tileUrl,
  attribution,
  maxZoom,
  configurationError,
  defaultCenter: [16, 106] as [number, number],
  defaultZoom: 5,
  selectedZoom: 14
});
