import { CUSTOM_SHEET_CSV_URL, DEFAULT_SHEET_PLACEHOLDER } from '../config.js';
import { isValidHkCoord } from '../utils/geo.js';

export const CUSTOM_SHEET_HEADERS = [
  'park_id',
  'match_name',
  'hourly_weekday',
  'hourly_weekend',
  'day_night_park',
  'mall_promo',
  'notes',
  'updated_at',
];

export const OPTIONAL_SHEET_HEADERS = [
  'lat',
  'lng',
  'address',
  'height_limit',
  'operator',
];

export const ALL_SHEET_HEADERS = [
  ...CUSTOM_SHEET_HEADERS,
  ...OPTIONAL_SHEET_HEADERS,
];

export const CUSTOM_CSV_TEMPLATE = [
  ALL_SHEET_HEADERS.join(','),
  'tdc1p4,希慎廣場,"平日$38, 18:00後$30","假日$42, 以入車時間計",日泊$280 (08:00–18:00),"憑""即日""電子消費滿$300, 免費泊車1小時；滿$600享2小時免費",入口在希慎道，週末下午常需排隊,2026-12-29,,,,,',
  ',Lee Garden,"平日$36","假日$40",,"消費滿$500可享2小時免費泊車, 需於禮賓部登記",只限利園一至三期指定商戶,2026-12-29,,,,,',
  'my_wilson_01,範例私營露天場,"平日$24/小時","假日$28/小時","夜泊$80 (22:00–07:00)",,"只收八達通，爛地場無遮蓋",2026-12-29,22.31898,114.17273,旺角登打士街,2.2,威信停車場',
].join('\r\n');

/**
 * RFC-4180-compliant CSV parser (character-by-character state machine).
 * Handles quoted commas, escaped double quotes (""), embedded newlines, CRLF/LF/CR,
 * UTF-8 BOM, automatic .trim(), and blank-row skipping.
 */
export function parseCsv(rawText) {
  const text = String(rawText || '').replace(/^\uFEFF/, '');
  if (!text.trim()) return [];

  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];

    if (inQuotes) {
      if (ch === '"') {
        if (i + 1 < text.length && text[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field.trim());
      field = '';
    } else if (ch === '\r') {
      if (i + 1 < text.length && text[i + 1] === '\n') {
        i += 1;
      }
      row.push(field.trim());
      field = '';
      if (row.some((cell) => cell !== '')) {
        rows.push(row);
      }
      row = [];
    } else if (ch === '\n') {
      row.push(field.trim());
      field = '';
      if (row.some((cell) => cell !== '')) {
        rows.push(row);
      }
      row = [];
    } else {
      field += ch;
    }
  }

  row.push(field.trim());
  if (row.some((cell) => cell !== '')) {
    rows.push(row);
  }

  return rows;
}

/**
 * Parse Google Sheet CSV text into normalized custom carpark record objects.
 * Supports the original 8 columns plus 5 optional columns (lat, lng, address, height_limit, operator).
 * Returns [] for HTML login/error pages or missing headers.
 */
export function parseCustomSheetCsv(csvText) {
  const trimmed = String(csvText || '').replace(/^\uFEFF/, '').trim();
  if (!trimmed) return [];
  if (/^<!doctype\s+html/i.test(trimmed) || /^<html[\s>]/i.test(trimmed)) {
    return [];
  }

  const rows = parseCsv(trimmed);
  if (rows.length < 2) return [];

  const headerRow = rows[0].map((h) => h.trim().toLowerCase());
  const idxMap = Object.fromEntries(headerRow.map((name, idx) => [name, idx]));

  const hasIdOrName = idxMap.park_id !== undefined || idxMap.match_name !== undefined;
  if (!hasIdOrName) return [];

  const records = [];
  for (let i = 1; i < rows.length; i += 1) {
    const cols = rows[i];
    const obj = {};
    for (const key of ALL_SHEET_HEADERS) {
      const idx = idxMap[key];
      obj[key] = idx !== undefined && idx < cols.length ? cols[idx].trim() : '';
    }
    if (!obj.park_id && !obj.match_name) continue;
    records.push(obj);
  }

  return records;
}

export function buildCacheBustedUrl(rawUrl, timestamp = Date.now()) {
  const url = String(rawUrl || '').trim();
  const sep = url.includes('?') ? '&' : '?';
  return `${url}${sep}t=${timestamp}`;
}

export function resolveEffectiveSheetUrl(urlOverride, defaultUrl = CUSTOM_SHEET_CSV_URL) {
  const candidate = String(urlOverride ?? '').trim() || String(defaultUrl || '').trim();
  if (!candidate || candidate === DEFAULT_SHEET_PLACEHOLDER) {
    return '';
  }
  if (/^https?:\/\//i.test(candidate) || candidate.startsWith('./')) {
    return candidate;
  }
  return '';
}

/**
 * Fetch and parse the configured Google Sheet CSV silently.
 * Never throws or breaks government/OSM carpark rendering when unconfigured or unreachable.
 */
export async function loadCustomSheet(urlOverride, { defaultUrl = CUSTOM_SHEET_CSV_URL } = {}) {
  const effectiveUrl = resolveEffectiveSheetUrl(urlOverride, defaultUrl);
  if (!effectiveUrl) {
    return { rows: [], status: 'unconfigured', url: '' };
  }

  try {
    const fetchUrl = buildCacheBustedUrl(effectiveUrl);
    const res = await fetch(fetchUrl, { cache: 'no-store' });
    if (!res.ok) {
      return { rows: [], status: 'error', url: effectiveUrl };
    }
    const text = await res.text();
    const rows = parseCustomSheetCsv(text);
    return { rows, status: rows.length > 0 ? 'loaded' : 'loaded_empty', url: effectiveUrl };
  } catch {
    return { rows: [], status: 'error', url: effectiveUrl };
  }
}

/**
 * Match a carpark (government or OSM private) against custom CSV rows:
 * 1) Exact case-insensitive `park_id` match (highest priority)
 * 2) Case-insensitive substring `match_name` match against Chinese or English name
 *    (only for CSV rows whose `park_id` is blank)
 */
export function matchCustomRecord(carpark, customRows) {
  if (!carpark || !Array.isArray(customRows) || customRows.length === 0) {
    return null;
  }

  const apiId = String(carpark.parkId ?? carpark.park_id ?? '').trim().toLowerCase();
  if (apiId) {
    for (const row of customRows) {
      if (row.park_id && row.park_id.toLowerCase() === apiId) {
        return row;
      }
    }
  }

  const zhName = String(carpark.name || '').toLowerCase();
  const enName = String(carpark.nameEn || '').toLowerCase();

  for (const row of customRows) {
    if (row.park_id || !row.match_name) continue;
    const kw = row.match_name.toLowerCase();
    if ((zhName && zhName.includes(kw)) || (enName && enName.includes(kw))) {
      return row;
    }
  }

  return null;
}

export function applyCustomRecords(carparks, customRows) {
  if (!Array.isArray(carparks)) return [];
  if (!Array.isArray(customRows) || customRows.length === 0) {
    return carparks.map((park) => (park.customRecord ? { ...park, customRecord: null } : park));
  }
  return carparks.map((park) => ({
    ...park,
    customRecord: matchCustomRecord(park, customRows),
  }));
}

function parseHeightValue(raw) {
  if (!raw) return null;
  const match = String(raw).trim().match(/(\d+(?:\.\d+)?)/);
  if (!match) return null;
  const h = Number(match[1]);
  return Number.isFinite(h) && h > 0 && h < 15 ? h : null;
}

/**
 * Turn unmatched Google Sheet rows that carry valid Hong Kong lat/lng coordinates
 * into standalone private carpark items.
 */
export function extractStandaloneCustomCarparks(customRows, existingCarparks = []) {
  if (!Array.isArray(customRows) || customRows.length === 0) return [];

  const matchedRows = new Set();
  for (const park of existingCarparks || []) {
    const matched = matchCustomRecord(park, customRows);
    if (matched) matchedRows.add(matched);
  }

  const standalone = [];
  customRows.forEach((row, idx) => {
    if (matchedRows.has(row)) return;
    if (!row.lat || !row.lng) return;

    const lat = Number(row.lat);
    const lng = Number(row.lng);
    if (!isValidHkCoord(lat, lng)) return;

    const name = String(row.match_name || row.park_id || '').trim();
    if (!name) return;

    const parkId = String(row.park_id || `custom_${idx + 1}`).trim();
    const height = parseHeightValue(row.height_limit);

    standalone.push({
      source: 'custom',
      sourceType: 'custom',
      parkId,
      park_id: parkId,
      itemKey: `carpark:custom:${parkId}`,
      name,
      nameEn: '',
      displayAddress: String(row.address || '個人自訂私營停車場').trim(),
      district: '',
      operator: String(row.operator || '').trim(),
      parkingType: '',
      capacity: null,
      osmCharge: '',
      osmOpeningHours: '',
      lat,
      lng,
      openingStatus: 'OPEN',
      heightLimits: height ? [{ height }] : [],
      facilities: [],
      paymentMethods: [],
      privateCar: {
        hourlyCharges: [],
        dayNightParks: [],
        privileges: [],
        space: null,
      },
      vacancy: null,
      customRecord: row,
    });
  });

  return standalone;
}
