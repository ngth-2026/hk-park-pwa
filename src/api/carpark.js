const INFO_URL = 'https://api.data.gov.hk/v1/carpark-info-vacancy?data=info&lang=zh_TW';
const INFO_EN_URL = 'https://api.data.gov.hk/v1/carpark-info-vacancy?data=info&lang=en_US';
const VACANCY_URL = 'https://api.data.gov.hk/v1/carpark-info-vacancy?data=vacancy';
const MERGED_CARPARKS_URL = './data/carparks_merged.json';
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
      openingStatus: String(info.opening_status ?? '').trim(),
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

/**
 * Load unified merged carpark snapshot (gov_api + osm_private) from ./data/carparks_merged.json.
 */
export async function loadMergedCarparks() {
  const res = await fetch(`${MERGED_CARPARKS_URL}?_=${Date.now()}`, { cache: 'no-store' });
  if (!res.ok) {
    throw new Error(`合併停車場資料檔讀取失敗 (${res.status})`);
  }
  const payload = await res.json();
  const rawList = Array.isArray(payload?.carparks) ? payload.carparks : [];

  const carparks = [];
  for (const c of rawList) {
    if (!c || c.park_id == null) continue;
    const lat = Number(c.lat);
    const lng = Number(c.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat === 0 || lng === 0) continue;

    const parkId = String(c.park_id);
    const source = c.source === 'osm_private' ? 'osm_private' : 'gov_api';
    const capacityVal = Number(c.capacity);
    const capacity = Number.isFinite(capacityVal) && capacityVal > 0 ? capacityVal : null;
    const pc = c.private_car && typeof c.private_car === 'object' ? c.private_car : {};

    carparks.push({
      source,
      parkId,
      park_id: parkId,
      itemKey: `carpark:${parkId}`,
      name: String(c.name || '未命名停車場').trim(),
      nameEn: String(c.name_en || '').trim(),
      displayAddress: String(c.address || '').trim(),
      district: String(c.district || '').trim(),
      nature: String(c.nature || '').trim(),
      operator: String(c.operator || '').trim(),
      parkingType: String(c.parking_type || '').trim(),
      fee: String(c.fee || '').trim(),
      osmCharge: String(c.charge || '').trim(),
      osmOpeningHours: String(c.opening_hours || '').trim(),
      lat,
      lng,
      openingStatus: String(c.opening_status ?? '').trim(),
      heightLimits: Array.isArray(c.height_limits) ? c.height_limits : [],
      facilities: Array.isArray(c.facilities) ? c.facilities : [],
      paymentMethods: Array.isArray(c.payment_methods) ? c.payment_methods : [],
      capacity,
      privateCar: {
        hourlyCharges: Array.isArray(pc.hourlyCharges) ? pc.hourlyCharges : [],
        dayNightParks: Array.isArray(pc.dayNightParks) ? pc.dayNightParks : [],
        privileges: Array.isArray(pc.privileges) ? pc.privileges : [],
        space: Number.isFinite(Number(pc.space)) ? Number(pc.space) : capacity,
      },
      vacancy: null,
    });
  }

  return {
    carparks,
    updatedAt: String(payload?.updated_at || ''),
    totalCount: Number(payload?.total_count ?? carparks.length),
    govCount: Number(payload?.gov_count ?? carparks.filter((x) => x.source === 'gov_api').length),
    osmAddedCount: Number(
      payload?.osm_added_count ?? carparks.filter((x) => x.source === 'osm_private').length
    ),
  };
}

/**
 * Join real-time HK government vacancy records onto merged carparks by park_id.
 * Non-government private carparks (osm_private / custom) always keep vacancy: null.
 */
export function attachLiveVacancy(carparks, vacancyResults) {
  const vacMap = new Map();
  for (const row of vacancyResults || []) {
    if (!row || row.park_Id == null) continue;
    const pcArr = Array.isArray(row.privateCar) ? row.privateCar : [];
    vacMap.set(String(row.park_Id), pcArr[0] || null);
  }

  return (carparks || []).map((park) => {
    if (park.source !== 'gov_api') {
      return park.vacancy === null ? park : { ...park, vacancy: null };
    }
    const id = String(park.parkId ?? park.park_id ?? '');
    return {
      ...park,
      vacancy: vacMap.get(id) || null,
    };
  });
}
