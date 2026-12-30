import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const OVERPASS_MIRRORS = [
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
];

const GOV_INFO_URL = 'https://api.data.gov.hk/v1/carpark-info-vacancy?data=info&lang=zh_TW';

const DEFAULT_OUTPUT_PATH = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../public/data/private-carparks.json'
);

const OVERPASS_QUERY = `[out:json][timeout:30];
(
  node["amenity"="parking"]["name"](22.14,113.82,22.56,114.44);
  way["amenity"="parking"]["name"](22.14,113.82,22.56,114.44);
  relation["amenity"="parking"]["name"](22.14,113.82,22.56,114.44);
);
out center tags;`;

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
const EARTH_RADIUS_M = 6371000;

export function isWithinHongKongBorder(lat, lng) {
  const la = Number(lat);
  const lo = Number(lng);
  if (!Number.isFinite(la) || !Number.isFinite(lo)) return false;
  if (la < 22.14 || la > 22.565 || lo < 113.82 || lo > 114.44) return false;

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

function normalizeNameForMatch(name) {
  return String(name || '')
    .toLowerCase()
    .replace(/(停車場|泊車處|car\s*park|carpark|parking\s*garage|parking\s*lot|parking|廣場|中心|plaza|centre|center)/gi, '')
    .replace(/[\s\-_()（）·,.，。]/g, '')
    .trim();
}

function namesOverlap(a, b) {
  const na = normalizeNameForMatch(a);
  const nb = normalizeNameForMatch(b);
  if (na.length < 2 || nb.length < 2) return false;
  return na.includes(nb) || nb.includes(na);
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
  if (item.max_height !== null) score += 2;
  if (item.capacity !== null) score += 1;
  if (item.charge) score += 2;
  if (item.opening_hours) score += 1;
  return score;
}

/**
 * Pure filter, normalize, and two-stage deduplication transformer for OSM HK carparks.
 */
export function buildPrivateCarparksPayload(osmElements, govCarparks = [], { now = new Date() } = {}) {
  const govCoords = (govCarparks || [])
    .map((g) => ({
      lat: Number(g?.latitude ?? g?.lat),
      lng: Number(g?.longitude ?? g?.lng),
      name: String(g?.name || '').trim(),
    }))
    .filter((g) => Number.isFinite(g.lat) && Number.isFinite(g.lng) && g.lat !== 0 && g.lng !== 0);

  const candidates = [];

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

    // Deduplicate against government API carparks
    let dupWithGov = false;
    for (const g of govCoords) {
      const dist = haversineMeters(lat, lng, g.lat, g.lng);
      if (dist < 50) {
        dupWithGov = true;
        break;
      }
      if (dist < 120 && (namesOverlap(name, g.name) || namesOverlap(nameEn, g.name))) {
        dupWithGov = true;
        break;
      }
    }
    if (dupWithGov) continue;

    const typePrefix = el.type ? String(el.type)[0] : 'n';
    candidates.push({
      id: `osm_${typePrefix}${el.id}`,
      name,
      name_en: nameEn,
      operator,
      address: buildAddress(t),
      parking_type: KEPT_PARKING_TYPES.has(parkingRaw) ? parkingRaw : '',
      max_height: parseMaxHeight(t.maxheight),
      capacity: parseCapacity(t.capacity),
      charge: String(t.charge || '').trim(),
      opening_hours: String(t.opening_hours || '').trim(),
      lat: round5(lat),
      lng: round5(lng),
    });
  }

  // Deduplicate internal OSM duplicates (e.g. node + way for the same carpark within 45m)
  const kept = [];
  for (const item of candidates) {
    let dupIdx = -1;
    for (let i = 0; i < kept.length; i += 1) {
      const existing = kept[i];
      const dist = haversineMeters(item.lat, item.lng, existing.lat, existing.lng);
      if (dist < 45 && (namesOverlap(item.name, existing.name) || (item.operator && item.operator === existing.operator))) {
        dupIdx = i;
        break;
      }
    }

    if (dupIdx === -1) {
      kept.push(item);
    } else if (metadataScore(item) > metadataScore(kept[dupIdx])) {
      kept[dupIdx] = item;
    }
  }

  kept.sort((a, b) =>
    a.name.localeCompare(b.name, 'zh-Hant') || a.lat - b.lat || a.lng - b.lng
  );

  return {
    updated_at: formatHktIsoString(now),
    source: 'OpenStreetMap',
    count: kept.length,
    carparks: kept,
  };
}

async function queryOverpassMirror(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 30000);
  try {
    const body = `data=${encodeURIComponent(OVERPASS_QUERY)}`;
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
        'User-Agent': 'HKParkPWA/1.0 (+https://github.com/ngth-2026/hk-park-pwa)',
      },
      body,
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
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

async function fetchGovCarparksSafe() {
  try {
    const res = await fetch(GOV_INFO_URL, {
      headers: { 'User-Agent': 'HKParkPWA/1.0 (+https://github.com/ngth-2026/hk-park-pwa)' },
    });
    if (!res.ok) return [];
    const json = await res.json();
    return Array.isArray(json?.results) ? json.results : [];
  } catch (err) {
    console.warn('未能讀取政府停車場清單（將跳過與政府資料去重）：', err?.message || err);
    return [];
  }
}

async function main() {
  const [elements, govCarparks] = await Promise.all([
    fetchOsmElements(),
    fetchGovCarparksSafe(),
  ]);

  const payload = buildPrivateCarparksPayload(elements, govCarparks);
  if (payload.count < 20) {
    throw new Error(`篩選後私營車場數量異常偏少（${payload.count} 筆），中止覆蓋寫入。`);
  }

  await mkdir(path.dirname(DEFAULT_OUTPUT_PATH), { recursive: true });
  const text = JSON.stringify(payload);
  await writeFile(DEFAULT_OUTPUT_PATH, text, 'utf8');

  const kb = (Buffer.byteLength(text, 'utf8') / 1024).toFixed(1);
  console.log(
    `完成！已輸出 ${DEFAULT_OUTPUT_PATH}（${kb} KB）— 共 ${payload.count} 個不重複私營／公共停車場（更新時間：${payload.updated_at}）`
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((err) => {
    console.error('更新私營停車場失敗：', err);
    process.exitCode = 1;
  });
}
