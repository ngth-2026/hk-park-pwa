const EARTH_RADIUS_M = 6371000;
const HK_WALK_DETOUR_FACTOR = 1.3;
const HK_WALK_SPEED_M_PER_MIN = 75;

function toRad(deg) {
  return (deg * Math.PI) / 180;
}

/**
 * Convert Hong Kong 1980 Grid coordinates (Easting, Northing) to WGS84 (lat, lng).
 * Uses the Lands Department International 1924 ellipsoid parameters and datum shift.
 */
export function hk80ToWgs84(easting, northing) {
  const E = Number(easting);
  const N = Number(northing);
  if (!Number.isFinite(E) || !Number.isFinite(N)) {
    return null;
  }

  const a = 6378388.0;
  const f = 1.0 / 297.0;
  const e2 = 2 * f - f * f;
  const N0 = 819069.8;
  const E0 = 836694.05;
  const phi0 = toRad(22 + 18 / 60 + 43.68 / 3600);
  const lam0 = toRad(114 + 10 / 60 + 42.8 / 3600);
  const m0 = 1.0;

  const A0 = 1 - e2 / 4 - (3 * e2 * e2) / 64;
  const A2 = (3 / 8) * (e2 + (e2 * e2) / 4);
  const A4 = (15 / 256) * (e2 * e2);

  const M0 = a * (A0 * phi0 - A2 * Math.sin(2 * phi0) + A4 * Math.sin(4 * phi0));
  const dN = N - N0;
  const dE = E - E0;
  const M = M0 + dN / m0;

  let phiP = phi0 + dN / (m0 * a);
  for (let i = 0; i < 6; i += 1) {
    const Mp = a * (A0 * phiP - A2 * Math.sin(2 * phiP) + A4 * Math.sin(4 * phiP));
    const dMp = a * (A0 - 2 * A2 * Math.cos(2 * phiP) + 4 * A4 * Math.cos(4 * phiP));
    phiP -= (Mp - M) / dMp;
  }

  const sinP = Math.sin(phiP);
  const cosP = Math.cos(phiP);
  const tanP = Math.tan(phiP);
  const denom = 1 - e2 * sinP * sinP;
  const nuP = a / Math.sqrt(denom);
  const rhoP = (a * (1 - e2)) / Math.pow(denom, 1.5);
  const psiP = nuP / rhoP;

  const scaledE = dE / m0;
  const phiHk80 = phiP - (tanP / (2 * rhoP * nuP)) * (scaledE * scaledE);
  const lamHk80 =
    lam0 +
    scaledE / (nuP * cosP) -
    (Math.pow(scaledE / nuP, 3) * (psiP + 2 * tanP * tanP)) / (6 * cosP);

  const lat = (phiHk80 * 180) / Math.PI - 5.5 / 3600;
  const lng = (lamHk80 * 180) / Math.PI + 8.8 / 3600;

  return { lat, lng };
}

export function isValidHkCoord(lat, lng) {
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= 22.13 &&
    lat <= 22.58 &&
    lng >= 113.82 &&
    lng <= 114.45
  );
}

/**
 * Great-circle (Haversine) straight-line distance in rounded meters.
 */
export function haversineMeters(lat1, lng1, lat2, lng2) {
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const rLat1 = toRad(lat1);
  const rLat2 = toRad(lat2);

  const sinLat = Math.sin(dLat / 2);
  const sinLng = Math.sin(dLng / 2);
  const a = sinLat * sinLat + Math.cos(rLat1) * Math.cos(rLat2) * sinLng * sinLng;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));

  return Math.round(EARTH_RADIUS_M * c);
}

/**
 * Estimate walking distance and time for Hong Kong urban streets.
 */
export function estimateWalk(straightMeters) {
  const safe = Math.max(0, Number(straightMeters) || 0);
  const walkMeters = Math.round(safe * HK_WALK_DETOUR_FACTOR);
  const walkMinutes = Math.max(1, Math.round(walkMeters / HK_WALK_SPEED_M_PER_MIN));
  return { walkMeters, walkMinutes };
}

export function formatDistance(meters) {
  const m = Math.round(Number(meters) || 0);
  if (m < 1000) return `${m}m`;
  return `${(m / 1000).toFixed(2)}km`;
}
