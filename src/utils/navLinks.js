/**
 * Build Google Maps Universal Link to drive to the selected carpark.
 */
export function buildDriveNavUrl(parkLat, parkLng) {
  return `https://www.google.com/maps/dir/?api=1&destination=${parkLat},${parkLng}&travelmode=driving`;
}

/**
 * Build Google Maps Universal Link to walk from the carpark to the destination.
 */
export function buildWalkNavUrl(parkLat, parkLng, destLat, destLng) {
  return `https://www.google.com/maps/dir/?api=1&origin=${parkLat},${parkLng}&destination=${destLat},${destLng}&travelmode=walking`;
}

/**
 * Build Google search URL for the latest carpark promotions and hourly rates.
 */
export function buildPromoSearchUrl(parkName) {
  return `https://www.google.com/search?q=${encodeURIComponent(`${parkName} 泊車優惠 時租`)}`;
}

/**
 * Build Google search URL targeting Parking L and Parkbin (泊邊好) for the carpark.
 */
export function buildParkingLSearchUrl(parkName) {
  return `https://www.google.com/search?q=${encodeURIComponent(`site:parkingl.com OR site:parkbin.hk ${parkName}`)}`;
}
