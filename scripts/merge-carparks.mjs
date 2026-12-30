import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const GOV_INFO_URL = 'https://api.data.gov.hk/v1/carpark-info-vacancy?data=info&lang=zh_TW';
const GOV_INFO_EN_URL = 'https://api.data.gov.hk/v1/carpark-info-vacancy?data=info&lang=en_US';
const GOV_VACANCY_URL = 'https://api.data.gov.hk/v1/carpark-info-vacancy?data=vacancy';

const OVERPASS_MIRRORS = [
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
];

const OVERPASS_QUERY = `[out:json][timeout:30];
(
  nwr["amenity"="parking"]["name"](22.15,113.83,22.57,114.44);
  nwr["amenity"="parking"]["name:zh"](22.15,113.83,22.57,114.44);
);
out center tags;`;

const DEFAULT_OUTPUT_PATH = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../public/data/carparks_merged.json'
);

const USER_AGENT = 'HKParkPWA/1.0 (+https://github.com/ngth-2026/hk-park-pwa)';

// 8-point piecewise linear northern ceiling along Shenzhen River & Mirs Bay
const HK_NORTH_BORDER = [
  [113.82, 22.46],
  [113.99, 22.495],
  [114.07, 22.523],
  [114.12, 22.536],
  [114.16, 22.556],
  [114.23, 22.553],
  [114.32, 22.545],
  [114.45, 22.545],
];

const EXCLUDED_ACCESS = new Set([
  'private',
  'no',
  'residents',
  'delivery',
  'permit',
  'staff',
  'employees',
  'disabled',
  'military',
]);

const EXCLUDED_PARKING_TYPES = new Set([
  'lane',
  'street_side',
  'garage_boxes',
  'delivery',
]);

const KEPT_PARKING_TYPES = new Set([
  'multi-storey',
  'underground',
  'surface',
  'rooftop',
]);

const NOISE_RE = /(深圳|福田|羅湖|罗湖|南山|寶安|宝安|鹽田|盐田|龍崗|龙岗|蛇口|城巴|九巴|新巴|港鐵車廠|車廠|depot|bus\s*park|coach\s*park|單車|bicycle|電單車|motorcycle|貨櫃|container|警署|警察|消防|救護|醫院員工)/i;
const ENGLISH_ONLY_RE = /^[A-Za-z0-9\s\-&().,'/]+$/;
const FEE_PRICE_RE = /(\d|hk\$|hkd|\$|\/|hour|hr)/i;
const EARTH_RADIUS_M = 6371000;

export function isWithinHongKongBorder(lat, lng) {
  const la = Number(lat);
  const lo = Number(lng);
  if (!Number.isFinite(la) || !Number.isFinite(lo)) return false;
  if (la < 22.14 || la > 22.57 || lo < 113.82 || lo > 114.45) return false;

  for (let i = 0; i < HK_NORTH_BORDER.length - 1; i += 1) {
    const [x1, y1] = HK_NORTH_BORDER[i];
    const [x2, y2] = HK_NORTH_BORDER[i + 1];
    if (lo >= x1 && lo <= x2) {
      const ratio = (lo - x1) / (x2 - x1);
      const maxLat = y1 + (y2 - y1) * ratio;
      return la <= maxLat;
    }
  }
  return false;
}

function haversineMeters(lat1, lng1, lat2, lng2) {
  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const rLat1 = toRad(lat1);
  const rLat2 = toRad(lat2);
  const sLat = Math.sin(dLat / 2);
  const sLng = Math.sin(dLng / 2);
  const a = sLat * sLat + Math.cos(rLat1) * Math.cos(rLat2) * sLng * sLng;
  return 2 * EARTH_RADIUS_M * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function round5(num) {
  return Math.round(num * 100000) / 100000;
}

function formatHktIsoString(date = new Date()) {
  const hktMs = date.getTime() + 8 * 60 * 60 * 1000;
  const hkt = new Date(hktMs);
  const pad = (n) => String(n).padStart(2, '0');
  return (
    `${hkt.getUTCFullYear()}-${pad(hkt.getUTCMonth() + 1)}-${pad(hkt.getUTCDate())}` +
    `T${pad(hkt.getUTCHours())}:${pad(hkt.getUTCMinutes())}:${pad(hkt.getUTCSeconds())}+08:00`
  );
}

export function parseMaxHeight(raw) {
  if (!raw) return null;
  const match = String(raw).trim().match(/^(\d+(?:\.\d+)?)\s*(?:m|米)?$/i);
  if (!match) return null;
  const val = Number(match[1]);
  if (!Number.isFinite(val) || val < 1.2 || val > 10) return null;
  return Math.round(val * 100) / 100;
}

function parseCapacity(raw) {
  if (!raw) return null;
  const val = Number(String(raw).trim());
  if (!Number.isFinite(val) || !Number.isInteger(val) || val <= 0 || val > 20000) return null;
  return val;
}

function compactHeightLimits(rawLimits) {
  if (!Array.isArray(rawLimits) || rawLimits.length === 0) return [];
  const compact = [];
  for (const item of rawLimits) {
    if (!item || typeof item !== 'object') continue;
    const h = Number(item.height);
    if (!Number.isFinite(h) || h <= 0) continue;
    const rawRemark = item.remark
      ? String(item.remark).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()
      : '';
    const keepRemark =
      rawRemark &&
      rawRemark.length <= 12 &&
      !/高度限制|height\s*limit|充電|charger|tesla/i.test(rawRemark);
    compact.push(keepRemark ? { height: h, remark: rawRemark } : { height: h });
  }
  return compact;
}

export function parseOsmFee(rawFee, rawCharge = '') {
  const feeStr = String(rawFee || '').trim();
  const chargeStr = String(rawCharge || '').trim();
  if (!feeStr) {
    return { fee: '', charge: chargeStr };
  }
  const lower = feeStr.toLowerCase();
  if (lower === 'yes' || lower === 'interval') {
    return { fee: lower, charge: chargeStr };
  }
  if (lower === 'no' || lower.startsWith('no ')) {
    return { fee: 'no', charge: chargeStr };
  }
  if (FEE_PRICE_RE.test(feeStr)) {
    return { fee: 'yes', charge: chargeStr || feeStr };
  }
  return { fee: lower, charge: chargeStr };
}

function parseOsmParkingType(tags) {
  const parkingRaw = String(tags.parking || '').trim().toLowerCase();
  if (KEPT_PARKING_TYPES.has(parkingRaw)) return parkingRaw;
  if (
    String(tags.covered || '').trim().toLowerCase() === 'yes' ||
    String(tags.indoor || '').trim().toLowerCase() === 'yes' ||
    String(tags.building || '').trim().toLowerCase() === 'yes'
  ) {
    return 'indoor';
  }
  return '';
}

function normalizeNameForMatch(name) {
  return String(name || '')
    .toLowerCase()
    .replace(/(停車場|泊車處|car\s*park|carpark|parking\s*garage|parking\s*lot|parking|廣場|中心|plaza|centre|center)/gi, '')
    .replace(/[\s\-_()（）·,.，。'"]/g, '')
    .trim();
}

function bigramDice(a, b) {
  if (a.length < 2 || b.length < 2) return 0;
  const setA = new Map();
  for (let i = 0; i < a.length - 1; i += 1) {
    const bg = a.slice(i, i + 2);
    setA.set(bg, (setA.get(bg) || 0) + 1);
  }
  let overlap = 0;
  for (let i = 0; i < b.length - 1; i += 1) {
    const bg = b.slice(i, i + 2);
    const count = setA.get(bg) || 0;
    if (count > 0) {
      overlap += 1;
      setA.set(bg, count - 1);
    }
  }
  return (2 * overlap) / (a.length - 1 + (b.length - 1));
}

function singleNameSimilar(nameA, nameB) {
  const na = normalizeNameForMatch(nameA);
  const nb = normalizeNameForMatch(nameB);
  if (na.length < 2 || nb.length < 2) return false;
  if (na.includes(nb) || nb.includes(na)) return true;
  return bigramDice(na, nb) >= 0.72;
}

export function isHighlySimilarName(a, b) {
  const aNames = typeof a === 'string' ? [a] : [a?.name, a?.name_en, a?.nameEn];
  const bNames = typeof b === 'string' ? [b] : [b?.name, b?.name_en, b?.nameEn];
  for (const x of aNames) {
    if (!x) continue;
    for (const y of bNames) {
      if (!y) continue;
      if (singleNameSimilar(x, y)) return true;
    }
  }
  return false;
}

function buildAddress(tags) {
  const full = (tags['addr:full'] || '').trim();
  if (full) return full;
  const district = (tags['addr:district'] || tags['addr:suburb'] || '').trim();
  const street = (tags['addr:street'] || '').trim();
  const num = (tags['addr:housenumber'] || '').trim();
  const streetPart = street ? `${street}${num ? ` ${num}號` : ''}` : '';
  return [district, streetPart].filter(Boolean).join(' · ');
}

function metadataScore(item) {
  let score = 0;
  if (item.name_en) score += 1;
  if (item.operator) score += 2;
  if (item.address) score += 1;
  if (item.parking_type) score += 1;
  if (item.fee) score += 1;
  if (item.height_limits?.length > 0) score += 2;
  if (item.capacity !== null) score += 1;
  if (item.charge) score += 2;
  if (item.opening_hours) score += 1;
  return score;
}

function backfillGovCarpark(govItem, osmItem) {
  let enriched = false;
  if (!govItem.operator && osmItem.operator) {
    govItem.operator = osmItem.operator;
    enriched = true;
  }
  if (!govItem.parking_type && osmItem.parking_type) {
    govItem.parking_type = osmItem.parking_type;
    enriched = true;
  }
  if (!govItem.fee && osmItem.fee) {
    govItem.fee = osmItem.fee;
    enriched = true;
  }
  if (!govItem.charge && osmItem.charge) {
    govItem.charge = osmItem.charge;
    enriched = true;
  }
  if (!govItem.opening_hours && osmItem.opening_hours) {
    govItem.opening_hours = osmItem.opening_hours;
    enriched = true;
  }
  if (govItem.capacity === null && osmItem.capacity !== null) {
    govItem.capacity = osmItem.capacity;
    enriched = true;
  }
  if ((!govItem.height_limits || govItem.height_limits.length === 0) && osmItem.height_limits?.length > 0) {
    govItem.height_limits = osmItem.height_limits;
    enriched = true;
  }
  return enriched;
}

/**
 * Normalize government API opening_status so stale info defaults ("CLOSED" with no openingHours)
 * do not mislabel carparks streaming live vacancy >= 0, while leaving unknown statuses empty.
 */
export function normalizeGovOpeningStatus(rawStatus, openingHours, liveVacancyObj = null) {
  const vType = liveVacancyObj?.vacancy_type;
  const rawVac = Number(liveVacancyObj?.vacancy);

  if (vType === 'C') return 'CLOSED';
  if ((vType === 'A' || vType === 'B') && Number.isFinite(rawVac) && rawVac >= 0) {
    return 'OPEN';
  }

  const upper = String(rawStatus || '').trim().toUpperCase();
  if (upper === 'OPEN') return 'OPEN';
  if (upper === 'CLOSED') {
    return Array.isArray(openingHours) && openingHours.length > 0 ? 'CLOSED' : '';
  }
  return '';
}

/**
 * Pure merge, standardization, and two-stage deduplication transformer combining
 * Hong Kong government API (Source A) and OpenStreetMap (Source B).
 */
export function buildMergedCarparksPayload(
  govInfoResults,
  osmElements,
  { enNameMap = {}, vacancyResults = [], now = new Date() } = {}
) {
  const vacMap = new Map();
  for (const row of vacancyResults || []) {
    if (!row || row.park_Id == null) continue;
    const pcArr = Array.isArray(row.privateCar) ? row.privateCar : [];
    vacMap.set(String(row.park_Id), pcArr[0] || null);
  }

  const govList = [];
  for (const info of govInfoResults || []) {
    if (!info || info.park_Id == null) continue;
    const lat = Number(info.latitude);
    const lng = Number(info.longitude);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat === 0 || lng === 0) continue;

    const parkId = String(info.park_Id);
    const privateCar = info.privateCar && typeof info.privateCar === 'object' ? info.privateCar : {};
    const spaceVal = Number(privateCar.space);
    const capacity = Number.isFinite(spaceVal) && spaceVal > 0 ? spaceVal : null;
    const liveVac = vacMap.get(parkId) || null;

    govList.push({
      park_id: parkId,
      source: 'gov_api',
      name: String(info.name || '未命名停車場').trim(),
      name_en: String(enNameMap?.[parkId] || '').trim(),
      address: String(info.displayAddress || '').trim(),
      district: String(info.district || info.address?.dcDistrict || '').trim(),
      lat: round5(lat),
      lng: round5(lng),
      nature: String(info.nature || '').trim(),
      operator: '',
      parking_type: String(info.carpark_Type || '').trim(),
      fee: '',
      charge: '',
      opening_hours: '',
      opening_status: normalizeGovOpeningStatus(info.opening_status, info.openingHours, liveVac),
      height_limits: compactHeightLimits(info.heightLimits),
      facilities: Array.isArray(info.facilities) ? info.facilities : [],
      payment_methods: Array.isArray(info.paymentMethods) ? info.paymentMethods : [],
      capacity,
      private_car: {
        hourlyCharges: Array.isArray(privateCar.hourlyCharges) ? privateCar.hourlyCharges : [],
        dayNightParks: Array.isArray(privateCar.dayNightParks) ? privateCar.dayNightParks : [],
        monthlyCharges: Array.isArray(privateCar.monthlyCharges) ? privateCar.monthlyCharges : [],
        privileges: Array.isArray(privateCar.privileges) ? privateCar.privileges : [],
        space: Number.isFinite(spaceVal) ? spaceVal : null,
      },
    });
  }

  let osmFilteredCount = 0;
  let govOverlapSkippedCount = 0;
  let govEnrichedCount = 0;
  const enrichedGovIds = new Set();
  const osmUnmatched = [];

  for (const el of osmElements || []) {
    if (!el || !el.tags) continue;
    const t = el.tags;

    const access = String(t.access || '').trim().toLowerCase();
    if (access && EXCLUDED_ACCESS.has(access)) continue;

    const parkingRaw = String(t.parking || '').trim().toLowerCase();
    if (parkingRaw && EXCLUDED_PARKING_TYPES.has(parkingRaw)) continue;
    if (String(t.motorcar || '').trim().toLowerCase() === 'no') continue;
    if (String(t.bicycle || '').trim().toLowerCase() === 'designated') continue;

    const lat = Number(el.lat ?? el.center?.lat);
    const lng = Number(el.lon ?? el.center?.lon);
    if (!isWithinHongKongBorder(lat, lng)) continue;

    const nameZh = String(t['name:zh-Hant'] || t['name:zh'] || '').trim();
    const nameRaw = String(t.name || '').trim();
    const nameEnTag = String(t['name:en'] || '').trim();
    const operator = String(t['operator:zh-Hant'] || t['operator:zh'] || t.operator || '').trim();

    const name = nameZh || nameRaw || nameEnTag;
    if (!name) continue;
    const nameEn = nameEnTag || (ENGLISH_ONLY_RE.test(nameRaw) ? nameRaw : '');

    const combinedText = `${name} ${nameEn} ${operator} ${t['addr:city'] || ''}`;
    if (NOISE_RE.test(combinedText)) continue;

    osmFilteredCount += 1;

    const { fee, charge } = parseOsmFee(t.fee, t.charge);
    const maxHeight = parseMaxHeight(t.maxheight);
    const typePrefix = el.type ? String(el.type)[0] : 'n';

    const osmItem = {
      park_id: `osm_${typePrefix}${el.id}`,
      source: 'osm_private',
      name,
      name_en: nameEn,
      address: buildAddress(t),
      district: String(t['addr:district'] || '').trim(),
      lat: round5(lat),
      lng: round5(lng),
      nature: 'commercial',
      operator,
      parking_type: parseOsmParkingType(t),
      fee,
      charge,
      opening_hours: String(t.opening_hours || '').trim(),
      opening_status: '',
      height_limits: maxHeight !== null ? [{ height: maxHeight }] : [],
      facilities: [],
      payment_methods: [],
      capacity: parseCapacity(t.capacity),
      private_car: {
        hourlyCharges: [],
        dayNightParks: [],
        monthlyCharges: [],
        privileges: [],
        space: parseCapacity(t.capacity),
      },
    };

    // Smart deduplication against Source A (gov_api)
    let matchedGov = null;
    let bestDist = Infinity;
    for (const gov of govList) {
      const dist = haversineMeters(lat, lng, gov.lat, gov.lng);
      const isMatch = dist < 40 || (dist < 150 && isHighlySimilarName(osmItem, gov));
      if (isMatch && dist < bestDist) {
        bestDist = dist;
        matchedGov = gov;
      }
    }

    if (matchedGov) {
      govOverlapSkippedCount += 1;
      if (backfillGovCarpark(matchedGov, osmItem) && !enrichedGovIds.has(matchedGov.park_id)) {
        enrichedGovIds.add(matchedGov.park_id);
        govEnrichedCount += 1;
      }
      continue;
    }

    osmUnmatched.push(osmItem);
  }

  // Deduplicate internal OSM duplicates (e.g. node + way within 45m)
  const osmKept = [];
  let osmInternalDedupedCount = 0;
  for (const item of osmUnmatched) {
    let dupIdx = -1;
    for (let i = 0; i < osmKept.length; i += 1) {
      const existing = osmKept[i];
      const dist = haversineMeters(item.lat, item.lng, existing.lat, existing.lng);
      if (
        dist < 45 &&
        (isHighlySimilarName(item, existing) || (item.operator && item.operator === existing.operator))
      ) {
        dupIdx = i;
        break;
      }
    }

    if (dupIdx === -1) {
      osmKept.push(item);
    } else {
      osmInternalDedupedCount += 1;
      if (metadataScore(item) > metadataScore(osmKept[dupIdx])) {
        osmKept[dupIdx] = item;
      }
    }
  }

  const carparks = [...govList, ...osmKept].sort(
    (a, b) => a.name.localeCompare(b.name, 'zh-Hant') || a.lat - b.lat || a.lng - b.lng
  );

  return {
    payload: {
      updated_at: formatHktIsoString(now),
      total_count: carparks.length,
      gov_count: govList.length,
      osm_added_count: osmKept.length,
      gov_enriched_count: govEnrichedCount,
      carparks,
    },
    stats: {
      govCount: govList.length,
      osmRawCount: (osmElements || []).length,
      osmFilteredCount,
      govOverlapSkippedCount,
      govEnrichedCount,
      osmInternalDedupedCount,
      osmAddedCount: osmKept.length,
      totalCount: carparks.length,
    },
  };
}

async function fetchGovInfo() {
  const [zhRes, enMap] = await Promise.all([
    fetch(GOV_INFO_URL, { headers: { 'User-Agent': USER_AGENT } }),
    fetch(GOV_INFO_EN_URL, { headers: { 'User-Agent': USER_AGENT } })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        const map = {};
        for (const item of data?.results || []) {
          if (!item || item.park_Id == null) continue;
          const name = String(item.name || '').trim();
          if (name) map[String(item.park_Id)] = name;
        }
        return map;
      })
      .catch(() => ({})),
  ]);

  if (!zhRes.ok) {
    throw new Error(`政府停車場基本資料 API 錯誤 (HTTP ${zhRes.status})`);
  }
  const zhData = await zhRes.json();
  const results = Array.isArray(zhData?.results) ? zhData.results : [];
  return { results, enNameMap: enMap };
}

async function fetchGovVacancySafe() {
  try {
    const res = await fetch(`${GOV_VACANCY_URL}&_=${Date.now()}`, {
      headers: { 'User-Agent': USER_AGENT },
    });
    if (!res.ok) return [];
    const data = await res.json();
    return Array.isArray(data?.results) ? data.results : [];
  } catch (err) {
    console.warn('未能讀取政府實時空位 API（將只依 info 欄位判斷開放狀態）：', err?.message || err);
    return [];
  }
}

async function queryOverpassMirror(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 30000);
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
        'User-Agent': USER_AGENT,
      },
      body: `data=${encodeURIComponent(OVERPASS_QUERY)}`,
      signal: controller.signal,
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const json = await res.json();
    if (!Array.isArray(json?.elements)) {
      throw new Error('回傳格式不含 elements 陣列');
    }
    return json.elements;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchOsmElements() {
  for (let round = 1; round <= 2; round += 1) {
    for (const mirror of OVERPASS_MIRRORS) {
      try {
        console.log(`正在查詢 Overpass (${round}/2)：${mirror}`);
        const elements = await queryOverpassMirror(mirror);
        console.log(`成功取得 ${elements.length} 筆原始 OSM 停車場記錄。`);
        return elements;
      } catch (err) {
        console.warn(`  -> 略過 ${mirror}：${err?.message || err}`);
      }
    }
    if (round === 1) {
      await new Promise((r) => setTimeout(r, 4000));
    }
  }
  throw new Error('所有 Overpass API 節點均暫時未能連線或逾時。');
}

async function main() {
  const [govBundle, vacancyResults, osmElements] = await Promise.all([
    fetchGovInfo(),
    fetchGovVacancySafe(),
    fetchOsmElements(),
  ]);

  const { payload, stats } = buildMergedCarparksPayload(govBundle.results, osmElements, {
    enNameMap: govBundle.enNameMap,
    vacancyResults,
  });

  if (payload.gov_count < 100 || payload.osm_added_count < 20) {
    throw new Error(
      `合併結果數量異常（gov_count=${payload.gov_count}, osm_added_count=${payload.osm_added_count}），中止寫入以免覆蓋現有資料。`
    );
  }

  await mkdir(path.dirname(DEFAULT_OUTPUT_PATH), { recursive: true });
  const text = JSON.stringify(payload);
  await writeFile(DEFAULT_OUTPUT_PATH, text, 'utf8');

  const govItems = payload.carparks.filter((c) => c.source === 'gov_api');
  const govWithHourly = govItems.filter((c) => (c.private_car?.hourlyCharges?.length || 0) > 0).length;
  const govWithDayNight = govItems.filter((c) => (c.private_car?.dayNightParks?.length || 0) > 0).length;
  const govWithSpace = govItems.filter((c) => c.private_car?.space != null).length;
  const closedCount = payload.carparks.filter((c) => c.opening_status === 'CLOSED').length;
  const openCount = payload.carparks.filter((c) => c.opening_status === 'OPEN').length;
  const unknownCount = payload.carparks.filter((c) => !c.opening_status).length;
  const kb = (Buffer.byteLength(text, 'utf8') / 1024).toFixed(1);
  console.log('=== 全港停車場多來源合併報告 ===');
  console.log(`來源 A（政府 API）：${stats.govCount} 個`);
  console.log(`成功提取政府官方收費：時租 ${govWithHourly} 個｜日夜泊 ${govWithDayNight} 個｜車位數 ${govWithSpace} 個（共 ${stats.govCount} 個政府 API 車場）`);
  console.log(`來源 B（OSM 原始）：${stats.osmRawCount} 筆 → 過濾後香港候選：${stats.osmFilteredCount} 個`);
  console.log(`與政府清單重疊略過：${stats.govOverlapSkippedCount} 個（其中補全政府欄位：${stats.govEnrichedCount} 個）`);
  console.log(`OSM 內部重複合併：${stats.osmInternalDedupedCount} 個`);
  console.log(`最終補入 OSM 私營停車場：${stats.osmAddedCount} 個`);
  console.log(`開放狀態分布：OPEN=${openCount} / CLOSED=${closedCount} / UNKNOWN=${unknownCount}`);
  console.log(`合併後總數：${stats.totalCount} 個（${stats.govCount} gov_api + ${stats.osmAddedCount} osm_private）`);
  console.log(`已輸出：${DEFAULT_OUTPUT_PATH}（${kb} KB，更新時間：${payload.updated_at}）`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((err) => {
    console.error('合併停車場資料失敗：', err);
    process.exitCode = 1;
  });
}
