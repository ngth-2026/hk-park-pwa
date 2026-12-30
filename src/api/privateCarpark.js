import { haversineMeters } from '../utils/geo.js';

const PRIVATE_CARPARKS_URL = './data/private-carparks.json';

/**
 * Load weekly OpenStreetMap Hong Kong private/public carpark snapshot.
 */
export async function loadPrivateCarparks() {
  const res = await fetch(`${PRIVATE_CARPARKS_URL}?_=${Date.now()}`, { cache: 'no-store' });
  if (!res.ok) {
    throw new Error(`私營停車場資料檔讀取失敗 (${res.status})`);
  }
  const payload = await res.json();
  const rawList = Array.isArray(payload?.carparks) ? payload.carparks : [];

  const carparks = [];
  for (const c of rawList) {
    if (!c || !c.id) continue;
    const lat = Number(c.lat);
    const lng = Number(c.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;

    const parkId = String(c.id);
    const maxHeight = Number(c.max_height);
    const capacity = Number(c.capacity);

    carparks.push({
      sourceType: 'osm',
      parkId,
      park_id: parkId,
      itemKey: `carpark:${parkId}`,
      name: String(c.name || '未命名私營停車場').trim(),
      nameEn: String(c.name_en || '').trim(),
      displayAddress: String(c.address || '').trim(),
      district: '',
      operator: String(c.operator || '').trim(),
      parkingType: String(c.parking_type || '').trim(),
      capacity: Number.isFinite(capacity) && capacity > 0 ? capacity : null,
      osmCharge: String(c.charge || '').trim(),
      osmOpeningHours: String(c.opening_hours || '').trim(),
      lat,
      lng,
      openingStatus: 'OPEN',
      heightLimits: Number.isFinite(maxHeight) && maxHeight > 0 ? [{ height: maxHeight }] : [],
      facilities: [],
      paymentMethods: [],
      privateCar: {
        hourlyCharges: [],
        dayNightParks: [],
        privileges: [],
        space: Number.isFinite(capacity) && capacity > 0 ? capacity : null,
      },
      vacancy: null,
    });
  }

  return {
    carparks,
    updatedAt: String(payload?.updated_at || ''),
    count: carparks.length,
  };
}

/**
 * Lightweight runtime deduplication guard in case government API adds a new carpark mid-week.
 */
export function dedupePrivateAgainstGov(govCarparks, privateCarparks, radiusMeters = 45) {
  if (!Array.isArray(privateCarparks) || privateCarparks.length === 0) return [];
  if (!Array.isArray(govCarparks) || govCarparks.length === 0) return privateCarparks;

  return privateCarparks.filter((priv) =>
    !govCarparks.some((gov) => haversineMeters(priv.lat, priv.lng, gov.lat, gov.lng) < radiusMeters)
  );
}
