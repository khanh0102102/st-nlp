export interface Wgs84Coordinates {
  latitude: number;
  longitude: number;
}

export const WGS84_MAX_DECIMAL_PLACES = 6;

export function isValidWgs84Coordinates(
  latitude: number,
  longitude: number
): boolean {
  return (
    Number.isFinite(latitude) &&
    Number.isFinite(longitude) &&
    latitude >= -90 &&
    latitude <= 90 &&
    longitude >= -180 &&
    longitude <= 180
  );
}

/**
 * The reports table stores coordinates as NUMERIC(9, 6).
 * Normalize map/geolocation values to that persisted precision before
 * presenting them as the value that will be submitted to the API.
 */
export function normalizeWgs84Coordinates(
  latitude: number,
  longitude: number
): Wgs84Coordinates | null {
  if (!isValidWgs84Coordinates(latitude, longitude)) return null;

  const normalizedLatitude = Number(latitude.toFixed(WGS84_MAX_DECIMAL_PLACES));
  const normalizedLongitude = Number(longitude.toFixed(WGS84_MAX_DECIMAL_PLACES));

  if (!isValidWgs84Coordinates(normalizedLatitude, normalizedLongitude)) return null;

  return {
    latitude: normalizedLatitude,
    longitude: normalizedLongitude
  };
}

export function hasSupportedCoordinatePrecision(value: number): boolean {
  return (
    Number.isFinite(value) &&
    Number(value.toFixed(WGS84_MAX_DECIMAL_PLACES)) === value
  );
}
