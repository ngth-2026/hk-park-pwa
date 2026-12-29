const INFO_URL = 'https://api.data.gov.hk/v1/carpark-info-vacancy?data=info&lang=zh_TW';
const INFO_EN_URL = 'https://api.data.gov.hk/v1/carpark-info-vacancy?data=info&lang=en_US';
const VACANCY_URL = 'https://api.data.gov.hk/v1/carpark-info-vacancy?data=vacancy';
const INFO_CACHE_KEY = 'hk_park_info_cache_v2';
const INFO_CACHE_TTL_MS = 30 * 60 * 1000;

let memoryInfoCache = null;

function readSessionInfoCache() {
  try {
    const raw = window.sessionStorage.getItem(INFO_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || !Array.isArray(parsed.results) || !Number.isFinite(parsed.savedAt)) return null;
    if (Date.now() - parsed.savedAt > INFO_CACHE_TTL_MS) return null;
    return {
      results: parsed.results,
      enNameMap: parsed.enNameMap && typeof parsed.enNameMap === 'object' ? parsed.enNameMap : {},
    };
  } catch {
    return null;
  }
}

function writeSessionInfoCache(results, enNameMap) {
  try {
    window.sessionStorage.setItem(
      INFO_CACHE_KEY,
      JSON.stringify({ savedAt: Date.now(), results, enNameMap })
    );
  } catch {
    // Ignore sessionStorage quota issues
  }
}

async function fetchEnglishNames() {
  try {
    const res = await fetch(INFO_EN_URL);
    if (!res.ok) return {};
    const data = await res.json();
    const list = Array.isArray(data?.results) ? data.results : [];
    const map = {};
    for (const item of list) {
      if (!item || item.park_Id == null) continue;
      const name = String(item.name || '').trim();
      if (name) map[String(item.park_Id)] = name;
    }
    return map;
  } catch {
    // Graceful degradation: Chinese info stays functional even if en_US fails.
    return {};
  }
}

export async function fetchCarparkInfo({ forceRefresh = false } = {}) {
  if (!forceRefresh) {
    if (memoryInfoCache) return memoryInfoCache;
    const cached = readSessionInfoCache();
    if (cached) {
      memoryInfoCache = cached;
      return cached;
    }
  }

  const [zhRes, enNameMap] = await Promise.all([
    fetch(INFO_URL),
    fetchEnglishNames(),
  ]);

  if (!zhRes.ok) throw new Error(`停車場基本資料 API 錯誤 (${zhRes.status})`);
  const data = await zhRes.json();
  const results = Array.isArray(data?.results) ? data.results : [];

  memoryInfoCache = { results, enNameMap };
  writeSessionInfoCache(results, enNameMap);
  return memoryInfoCache;
}

export async function fetchCarparkVacancy() {
  const res = await fetch(`${VACANCY_URL}&_=${Date.now()}`, { cache: 'no-store' });
  if (!res.ok) throw new Error(`實時空位 API 錯誤 (${res.status})`);
  const data = await res.json();
  return Array.isArray(data?.results) ? data.results : [];
}

/**
 * Join static bilingual carpark metadata with live privateCar vacancy records by park_Id.
 */
export function normalizeCarparks(infoResults, vacancyResults, enNameMap = {}) {
  const vacMap = new Map();
  for (const row of vacancyResults || []) {
    if (!row || row.park_Id == null) continue;
    const pcArr = Array.isArray(row.privateCar) ? row.privateCar : [];
    vacMap.set(String(row.park_Id), pcArr[0] || null);
  }

  const normalized = [];
  for (const info of infoResults || []) {
    if (!info || info.park_Id == null) continue;
    const lat = Number(info.latitude);
    const lng = Number(info.longitude);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat === 0 || lng === 0) continue;

    const parkId = String(info.park_Id);
    const privateCar = info.privateCar && typeof info.privateCar === 'object' ? info.privateCar : {};

    normalized.push({
      parkId,
      park_id: parkId,
      name: String(info.name || '未命名停車場').trim(),
      nameEn: String(enNameMap?.[parkId] || '').trim(),
      displayAddress: String(info.displayAddress || '').trim(),
      district: String(info.district || info.address?.dcDistrict || '').trim(),
      lat,
      lng,
      openingStatus: info.opening_status || 'OPEN',
      heightLimits: Array.isArray(info.heightLimits) ? info.heightLimits : [],
      facilities: Array.isArray(info.facilities) ? info.facilities : [],
      paymentMethods: Array.isArray(info.paymentMethods) ? info.paymentMethods : [],
      privateCar: {
        hourlyCharges: Array.isArray(privateCar.hourlyCharges) ? privateCar.hourlyCharges : [],
        dayNightParks: Array.isArray(privateCar.dayNightParks) ? privateCar.dayNightParks : [],
        privileges: Array.isArray(privateCar.privileges) ? privateCar.privileges : [],
        space: Number.isFinite(Number(privateCar.space)) ? Number(privateCar.space) : null,
      },
      vacancy: vacMap.get(parkId) || null,
    });
  }

  return normalized;
}

export async function loadAllCarparks({ forceRefreshInfo = false } = {}) {
  const [infoBundle, vacancyResults] = await Promise.all([
    fetchCarparkInfo({ forceRefresh: forceRefreshInfo }),
    fetchCarparkVacancy(),
  ]);
  return {
    carparks: normalizeCarparks(infoBundle.results, vacancyResults, infoBundle.enNameMap),
    fetchedAt: new Date(),
  };
}
