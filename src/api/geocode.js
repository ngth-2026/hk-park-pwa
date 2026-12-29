import { hk80ToWgs84, haversineMeters, isValidHkCoord } from '../utils/geo.js';

const ALS_URL = 'https://www.als.gov.hk/lookup';
const GEODATA_URL = 'https://www.map.gov.hk/gs/api/v1.0.0/locationSearch';
const NOMINATIM_URL = 'https://nominatim.openstreetmap.org/search';

const NOISE_POI_RE = /(自動心臟除顫器|\bAED\b|垃圾|回收|飲水機|郵箱|公共廁所|公廁|燈柱|路牌|自動櫃員機|\bATM\b|信箱|水務設施)/i;

export const HOT_LANDMARKS = [
  { name: '中環 IFC 商場', district: '中西區', address: '港景街 1 號', lat: 22.28475, lng: 114.15810 },
  { name: '銅鑼灣時代廣場', district: '灣仔區', address: '勿地臣街 1 號', lat: 22.27829, lng: 114.18236 },
  { name: '尖沙咀海港城', district: '油尖旺區', address: '廣東道 3–27 號', lat: 22.29504, lng: 114.16879 },
  { name: '旺角朗豪坊', district: '油尖旺區', address: '亞皆老街 8 號', lat: 22.31819, lng: 114.16862 },
  { name: '觀塘 APM', district: '觀塘區', address: '觀塘道 418 號', lat: 22.31214, lng: 114.22526 },
  { name: '沙田新城市廣場', district: '沙田區', address: '沙田正街 18 號', lat: 22.38181, lng: 114.18868 },
];

function formatChiAlsAddress(chi) {
  if (!chi || typeof chi !== 'object') return { name: '', address: '' };
  const building = chi.BuildingName || '';
  const estate = chi.ChiEstate?.EstateName || '';
  const phase = chi.ChiEstate?.ChiPhase?.PhaseName || '';
  const streetName = chi.ChiStreet?.StreetName || '';
  const streetNo = chi.ChiStreet?.BuildingNoFrom || '';
  const street = streetName ? `${streetName}${streetNo ? ` ${streetNo}號` : ''}` : '';
  const district = chi.ChiDistrict?.DcDistrict || '';

  const name = building || (estate ? `${estate}${phase ? ` ${phase}` : ''}` : street);
  const addrParts = [district, street];
  if (estate && estate !== name) addrParts.push(estate);
  return { name: name.trim(), address: addrParts.filter(Boolean).join(' · ') };
}

function formatEngAlsAddress(eng) {
  if (!eng || typeof eng !== 'object') return { name: '', address: '' };
  const building = eng.BuildingName || '';
  const estate = eng.EngEstate?.EstateName || '';
  const streetName = eng.EngStreet?.StreetName || '';
  const streetNo = eng.EngStreet?.BuildingNoFrom || '';
  const street = streetName ? `${streetNo ? `${streetNo} ` : ''}${streetName}` : '';
  const district = eng.EngDistrict?.DcDistrict || '';

  const name = building || estate || street;
  const addrParts = [street, district].filter(Boolean);
  return { name: name.trim(), address: addrParts.join(', ') };
}

async function queryAls(query, signal) {
  const url = `${ALS_URL}?q=${encodeURIComponent(query)}&n=8`;
  const res = await fetch(url, {
    signal,
    headers: {
      Accept: 'application/json',
      'Accept-Language': 'zh-Hant,en',
    },
  });
  if (!res.ok) throw new Error(`ALS HTTP ${res.status}`);
  const data = await res.json();
  const list = Array.isArray(data?.SuggestedAddress) ? data.SuggestedAddress : [];
  const results = [];

  for (const item of list) {
    const prem = item?.Address?.PremisesAddress;
    if (!prem) continue;

    // GeospatialInformation can be an object or an array
    const geoRaw = prem.GeospatialInformation;
    const geo = Array.isArray(geoRaw) ? geoRaw[0] : geoRaw;
    const lat = Number(geo?.Latitude);
    const lng = Number(geo?.Longitude);
    if (!isValidHkCoord(lat, lng)) continue;

    const chi = formatChiAlsAddress(prem.ChiPremisesAddress);
    const eng = formatEngAlsAddress(prem.EngPremisesAddress);
    const name = chi.name || eng.name;
    if (!name) continue;

    results.push({
      name,
      address: chi.address || eng.address || '香港',
      lat,
      lng,
      source: 'ALS',
    });
  }

  return results;
}

async function queryGeoInfo(query, signal) {
  const url = `${GEODATA_URL}?q=${encodeURIComponent(query)}`;
  const res = await fetch(url, { signal });
  if (!res.ok) throw new Error(`GeoInfo HTTP ${res.status}`);
  const data = await res.json();
  if (!Array.isArray(data)) return [];

  const results = [];
  for (const item of data) {
    const nameZH = (item?.nameZH || '').trim();
    const nameEN = (item?.nameEN || '').trim();
    const name = nameZH || nameEN;
    if (!name || NOISE_POI_RE.test(name) || NOISE_POI_RE.test(nameEN)) continue;

    const coord = hk80ToWgs84(item?.x, item?.y);
    if (!coord || !isValidHkCoord(coord.lat, coord.lng)) continue;

    const district = (item?.districtZH || item?.districtEN || '').trim();
    const rawAddr = (item?.addressZH || item?.addressEN || '').replace(/\s+/g, ' ').trim();
    const address = [district, rawAddr && rawAddr !== name ? rawAddr : ''].filter(Boolean).join(' · ');

    results.push({
      name,
      address: address || '香港',
      lat: coord.lat,
      lng: coord.lng,
      source: '地政總署',
    });

    if (results.length >= 6) break;
  }

  return results;
}

async function queryNominatim(query, signal) {
  const url =
    `${NOMINATIM_URL}?q=${encodeURIComponent(query)}` +
    '&format=json&limit=6&countrycodes=hk&accept-language=zh-HK';
  const res = await fetch(url, { signal });
  if (!res.ok) throw new Error(`Nominatim HTTP ${res.status}`);
  const data = await res.json();
  if (!Array.isArray(data)) return [];

  const results = [];
  for (const item of data) {
    const lat = Number(item?.lat);
    const lng = Number(item?.lon);
    if (!isValidHkCoord(lat, lng)) continue;

    const display = String(item?.display_name || '');
    const parts = display.split(',').map((s) => s.trim()).filter(Boolean);
    const name = (item?.name || parts[0] || query).trim();
    const address = parts.slice(1, 4).join(' · ') || '香港';

    results.push({
      name,
      address,
      lat,
      lng,
      source: 'OSM',
    });
  }

  return results;
}

function dedupeResults(items) {
  const out = [];
  for (const item of items) {
    const dup = out.some(
      (existing) =>
        existing.name.toLowerCase() === item.name.toLowerCase() &&
        haversineMeters(existing.lat, existing.lng, item.lat, item.lng) < 40
    );
    if (!dup) out.push(item);
  }
  return out.slice(0, 8);
}

/**
 * Three-tier Hong Kong geocoding search:
 * 1) Official DPO ALS (www.als.gov.hk)
 * 2) LandsD GeoInfo (www.map.gov.hk) for MTR stations/landmarks or when ALS has few results
 * 3) OpenStreetMap Nominatim fallback
 */
export async function searchDestinations(rawQuery, signal) {
  const query = String(rawQuery || '').trim();
  if (!query) return [];

  let alsResults = [];
  let geoResults = [];
  let anySucceeded = false;
  let lastError = null;
  const wantsLandmarkBoost = /(站|商場|廣場|中心|公園|醫院|大學|碼頭|機場|MTR|Mall|Plaza|Station)/i.test(query);

  if (wantsLandmarkBoost) {
    const [alsSettled, geoSettled] = await Promise.allSettled([
      queryAls(query, signal),
      queryGeoInfo(query, signal),
    ]);
    if (alsSettled.status === 'fulfilled') {
      alsResults = alsSettled.value;
      anySucceeded = true;
    } else if (alsSettled.reason?.name !== 'AbortError') {
      lastError = alsSettled.reason;
    }
    if (geoSettled.status === 'fulfilled') {
      geoResults = geoSettled.value;
      anySucceeded = true;
    } else if (geoSettled.reason?.name !== 'AbortError') {
      lastError = geoSettled.reason;
    }
  } else {
    try {
      alsResults = await queryAls(query, signal);
      anySucceeded = true;
    } catch (err) {
      if (err?.name === 'AbortError') throw err;
      lastError = err;
    }

    if (alsResults.length < 3) {
      try {
        geoResults = await queryGeoInfo(query, signal);
        anySucceeded = true;
      } catch (err) {
        if (err?.name === 'AbortError') throw err;
        lastError = err;
      }
    }
  }

  if (signal?.aborted) {
    throw new DOMException('Aborted', 'AbortError');
  }

  let merged = dedupeResults(
    wantsLandmarkBoost ? [...geoResults.slice(0, 3), ...alsResults, ...geoResults.slice(3)] : [...alsResults, ...geoResults]
  );

  if (merged.length === 0) {
    try {
      const nomResults = await queryNominatim(query, signal);
      anySucceeded = true;
      merged = dedupeResults(nomResults);
    } catch (err) {
      if (err?.name === 'AbortError') throw err;
      lastError = err;
    }
  }

  if (merged.length === 0 && !anySucceeded && lastError) {
    throw lastError;
  }

  return merged;
}

/**
 * Retrieve device GPS coordinates with Traditional Chinese error descriptions.
 */
export function getCurrentLocation() {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) {
      reject(new Error('此裝置不支援 GPS 定位功能。'));
      return;
    }

    navigator.geolocation.getCurrentPosition(
      (pos) => {
        resolve({
          name: '目前位置',
          address: 'GPS 定位座標',
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
          source: 'GPS',
          isGps: true,
        });
      },
      (err) => {
        switch (err?.code) {
          case 1:
            reject(new Error('未能取得定位權限，請在 iPhone 設定中允許 Safari 使用位置。'));
            break;
          case 2:
            reject(new Error('暫時無法偵測目前位置，請確認 GPS 訊號或手動搜尋。'));
            break;
          case 3:
            reject(new Error('定位逾時，請再試一次或手動輸入目的地。'));
            break;
          default:
            reject(new Error('定位失敗，請手動輸入目的地。'));
        }
      },
      {
        enableHighAccuracy: true,
        timeout: 10000,
        maximumAge: 30000,
      }
    );
  });
}
