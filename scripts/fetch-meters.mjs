import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const SPACE_INFO_URL = 'https://resource.data.one.gov.hk/td/psiparkingspaces/spaceinfo/parkingspaces.csv';
const OCCUPANCY_URL = 'https://resource.data.one.gov.hk/td/psiparkingspaces/occupancystatus/occupancystatus.csv';
const DEFAULT_OUTPUT_PATH = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../public/data/meters.json'
);

const MAX_CLUSTER_RADIUS_M = 150;
const EARTH_RADIUS_M = 6371000;

export function parseCsvLine(line) {
  const fields = [];
  let cur = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"') {
        if (i + 1 < line.length && line[i + 1] === '"') {
          cur += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        cur += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      fields.push(cur);
      cur = '';
    } else {
      cur += ch;
    }
  }

  fields.push(cur);
  return fields;
}

function stripBom(text) {
  return String(text || '').replace(/^\uFEFF/, '');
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

function isValidHkCoord(lat, lng) {
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= 22.13 &&
    lat <= 22.58 &&
    lng >= 113.82 &&
    lng <= 114.45
  );
}

function round5(num) {
  return Math.round(num * 100000) / 100000;
}

/**
 * Normalize TD timestamp `MM/DD/YYYY hh:mm:ss AM/PM` (HKT) into `YYYY-MM-DD HH:mm`.
 */
export function normalizeTdTimestamp(raw) {
  const s = String(raw || '').trim();
  const match = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})\s+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(AM|PM)$/i);
  if (!match) return '';

  const month = match[1].padStart(2, '0');
  const day = match[2].padStart(2, '0');
  const year = match[3];
  let hour = Number(match[4]);
  const minute = match[5];
  const ampm = match[7].toUpperCase();

  if (ampm === 'PM' && hour < 12) hour += 12;
  if (ampm === 'AM' && hour === 12) hour = 0;

  return `${year}-${month}-${day} ${String(hour).padStart(2, '0')}:${minute}`;
}

export function formatHktIsoString(date = new Date()) {
  // HKT is fixed UTC+8 (no DST).
  const hktMs = date.getTime() + 8 * 60 * 60 * 1000;
  const hkt = new Date(hktMs);
  const pad = (n) => String(n).padStart(2, '0');
  return (
    `${hkt.getUTCFullYear()}-${pad(hkt.getUTCMonth() + 1)}-${pad(hkt.getUTCDate())}` +
    `T${pad(hkt.getUTCHours())}:${pad(hkt.getUTCMinutes())}:${pad(hkt.getUTCSeconds())}+08:00`
  );
}

function makeShortHash(input) {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
}

function parseCsvRows(text, requiredHeaders) {
  const lines = stripBom(text).split(/\r?\n/);
  const maxScan = Math.min(lines.length, 15);
  let headerIdx = -1;
  let headers = [];

  for (let i = 0; i < maxScan; i += 1) {
    const parsed = parseCsvLine(lines[i]).map((h) => h.trim());
    if (requiredHeaders.every((req) => parsed.includes(req))) {
      headerIdx = i;
      headers = parsed;
      break;
    }
  }

  if (headerIdx === -1) {
    throw new Error(`找不到預期的 CSV 欄位標題: ${requiredHeaders.join(', ')}`);
  }

  const colIndex = Object.fromEntries(headers.map((name, idx) => [name, idx]));
  const rows = [];
  for (let i = headerIdx + 1; i < lines.length; i += 1) {
    const rawLine = lines[i];
    if (!rawLine || !rawLine.trim()) continue;
    const cols = parseCsvLine(rawLine);
    rows.push(cols);
  }

  return { lines, headerIdx, colIndex, rows };
}

function getField(cols, colIndex, name) {
  const idx = colIndex[name];
  if (idx === undefined || idx >= cols.length) return '';
  return String(cols[idx] ?? '').trim();
}

function greedySpatialClusters(items, maxRadiusMeters = MAX_CLUSTER_RADIUS_M) {
  const sorted = [...items].sort((a, b) => a.lat - b.lat || a.lng - b.lng);
  const clusters = [];

  for (const item of sorted) {
    let bestCluster = null;
    let bestDist = Infinity;

    for (const cluster of clusters) {
      const dist = haversineMeters(cluster.lat, cluster.lng, item.lat, item.lng);
      if (dist <= maxRadiusMeters && dist < bestDist) {
        bestDist = dist;
        bestCluster = cluster;
      }
    }

    if (bestCluster) {
      const n = bestCluster.items.length;
      bestCluster.lat = (bestCluster.lat * n + item.lat) / (n + 1);
      bestCluster.lng = (bestCluster.lng * n + item.lng) / (n + 1);
      bestCluster.items.push(item);
    } else {
      clusters.push({ lat: item.lat, lng: item.lng, items: [item] });
    }
  }

  return clusters;
}

/**
 * Pure merge & spatial grouping transformer for TD metered parking CSV strings.
 */
export function buildMetersPayload(spaceCsvText, occCsvText, { now = new Date() } = {}) {
  const spaceParsed = parseCsvRows(spaceCsvText, ['PoleId', 'ParkingSpaceId', 'Latitude', 'Longitude']);
  const occParsed = parseCsvRows(occCsvText, ['ParkingSpaceId', 'OccupancyStatus']);

  // First non-empty line before header usually contains YYYY-MM-DD generation date
  let sourceDate = '';
  for (let i = 0; i < spaceParsed.headerIdx; i += 1) {
    const candidate = stripBom(spaceParsed.lines[i]).replace(/,/g, '').trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(candidate)) {
      sourceDate = candidate;
      break;
    }
  }

  const occMap = new Map();
  for (const cols of occParsed.rows) {
    const spaceId = getField(cols, occParsed.colIndex, 'ParkingSpaceId');
    if (!spaceId) continue;
    occMap.set(spaceId, {
      meterStatus: getField(cols, occParsed.colIndex, 'ParkingMeterStatus').toUpperCase(),
      occStatus: getField(cols, occParsed.colIndex, 'OccupancyStatus').toUpperCase(),
      changedAt: normalizeTdTimestamp(getField(cols, occParsed.colIndex, 'OccupancyDateChanged')),
    });
  }

  const buckets = new Map();
  let totalSpaces = 0;
  let totalActive = 0;
  let totalVacant = 0;

  for (const cols of spaceParsed.rows) {
    const poleStr = getField(cols, spaceParsed.colIndex, 'PoleId');
    const spaceId = getField(cols, spaceParsed.colIndex, 'ParkingSpaceId');
    if (!poleStr || !spaceId) continue;

    const poleNum = Number(poleStr);
    if (Number.isFinite(poleNum) && poleNum > 90000) continue; // Internal test meters

    const vehicleType = getField(cols, spaceParsed.colIndex, 'VehicleType').toUpperCase();
    if (vehicleType !== 'A') continue; // Private cars / general vehicles

    const lat = Number(getField(cols, spaceParsed.colIndex, 'Latitude'));
    const lng = Number(getField(cols, spaceParsed.colIndex, 'Longitude'));
    if (!isValidHkCoord(lat, lng)) continue;

    const district =
      getField(cols, spaceParsed.colIndex, 'District_tc') ||
      getField(cols, spaceParsed.colIndex, 'District');
    const subDistrict =
      getField(cols, spaceParsed.colIndex, 'SubDistrict_tc') ||
      getField(cols, spaceParsed.colIndex, 'SubDistrict');
    const rawStreet =
      getField(cols, spaceParsed.colIndex, 'Street_tc') ||
      getField(cols, spaceParsed.colIndex, 'Street');
    const rawSection =
      getField(cols, spaceParsed.colIndex, 'SectionOfStreet_tc') ||
      getField(cols, spaceParsed.colIndex, 'SectionOfStreet');

    const street = rawStreet || subDistrict || district || `咪錶柱 #${poleStr}`;
    const section = rawStreet ? rawSection : rawSection || `咪錶柱 #${poleStr}`;

    const lpp = Number(getField(cols, spaceParsed.colIndex, 'LPP')) || 0;
    const opPeriod = getField(cols, spaceParsed.colIndex, 'OperatingPeriod').toUpperCase();
    const timeUnit = Number(getField(cols, spaceParsed.colIndex, 'TimeUnit')) || 0;
    const paymentUnit = Number(getField(cols, spaceParsed.colIndex, 'PaymentUnit')) || 0;

    const occ = occMap.get(spaceId) || null;
    const isActive = occ ? occ.meterStatus === 'N' : false;
    const isVacant = isActive && occ.occStatus === 'V';
    const isOccupied = isActive && occ.occStatus === 'O';
    const isNu = occ ? occ.meterStatus === 'NU' : false;

    totalSpaces += 1;
    if (isActive) totalActive += 1;
    if (isVacant) totalVacant += 1;

    const bucketKey = [district, street, section, lpp, opPeriod, timeUnit, paymentUnit].join('|');
    if (!buckets.has(bucketKey)) {
      buckets.set(bucketKey, {
        district,
        subDistrict,
        street,
        section,
        lpp,
        opPeriod,
        timeUnit,
        paymentUnit,
        items: [],
      });
    }

    buckets.get(bucketKey).items.push({
      poleStr,
      spaceId,
      lat,
      lng,
      isActive,
      isVacant,
      isOccupied,
      isNu,
      changedAt: occ?.changedAt || '',
    });
  }

  const groups = [];
  for (const [bucketKey, meta] of buckets.entries()) {
    const clusters = greedySpatialClusters(meta.items, MAX_CLUSTER_RADIUS_M);
    const splitCount = clusters.length;

    clusters.forEach((cluster, idx) => {
      let vacantCount = 0;
      let occupiedCount = 0;
      let activeCount = 0;
      let nuCount = 0;
      let lastChanged = '';

      for (const item of cluster.items) {
        if (item.isActive) activeCount += 1;
        if (item.isVacant) vacantCount += 1;
        if (item.isOccupied) occupiedCount += 1;
        if (item.isNu) nuCount += 1;
        if (item.changedAt && item.changedAt > lastChanged) {
          lastChanged = item.changedAt;
        }
      }

      const sectionLabel =
        splitCount > 1
          ? `${meta.section ? `${meta.section} ` : ''}（分段 ${idx + 1}）`
          : meta.section;

      const lat = round5(cluster.lat);
      const lng = round5(cluster.lng);
      const id = `m_${makeShortHash(`${bucketKey}|${idx}|${lat}|${lng}`)}`;

      groups.push({
        id,
        district: meta.district,
        sub_district: meta.subDistrict,
        street: meta.street,
        section: sectionLabel,
        lat,
        lng,
        vacant_count: vacantCount,
        occupied_count: occupiedCount,
        active_count: activeCount,
        nu_count: nuCount,
        total_count: cluster.items.length,
        lpp: meta.lpp,
        op_period: meta.opPeriod,
        time_unit: meta.timeUnit,
        payment_unit: meta.paymentUnit,
        last_changed: lastChanged,
      });
    });
  }

  groups.sort((a, b) =>
    a.district.localeCompare(b.district, 'zh-Hant') ||
    a.street.localeCompare(b.street, 'zh-Hant') ||
    a.section.localeCompare(b.section, 'zh-Hant') ||
    a.lat - b.lat ||
    a.lng - b.lng
  );

  return {
    updated_at: formatHktIsoString(now),
    source_date: sourceDate,
    total_spaces: totalSpaces,
    total_active: totalActive,
    total_vacant: totalVacant,
    group_count: groups.length,
    groups,
  };
}

async function fetchText(url) {
  const res = await fetch(url, {
    headers: { 'User-Agent': 'HKParkPWA/1.0 (+https://github.com/)' },
  });
  if (!res.ok) {
    throw new Error(`下載失敗 (${res.status}): ${url}`);
  }
  return res.text();
}

async function main() {
  console.log('正在下載香港運輸署咪錶 CSV 數據…');
  const [spaceCsvText, occCsvText] = await Promise.all([
    fetchText(SPACE_INFO_URL),
    fetchText(OCCUPANCY_URL),
  ]);

  const payload = buildMetersPayload(spaceCsvText, occCsvText);
  await mkdir(path.dirname(DEFAULT_OUTPUT_PATH), { recursive: true });
  const jsonText = JSON.stringify(payload);
  await writeFile(DEFAULT_OUTPUT_PATH, jsonText, 'utf8');

  const kb = (Buffer.byteLength(jsonText, 'utf8') / 1024).toFixed(1);
  console.log(
    `完成！已輸出 ${DEFAULT_OUTPUT_PATH}（${kb} KB）— 共 ${payload.group_count} 組、${payload.total_spaces} 個私家車咪錶位、實時空位 ${payload.total_vacant} 個（更新時間：${payload.updated_at}）`
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((err) => {
    console.error('更新咪錶數據失敗：', err);
    process.exitCode = 1;
  });
}
