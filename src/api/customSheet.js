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
  'tdc1p4,希慎廣場|Hysan Place,"平日$38, 18:00後$30","假日$42, 以入車時間計",日泊$280 (08:00–18:00),"憑""即日""電子消費滿$300, 免費泊車1小時；滿$600享2小時免費",入口在希慎道，週末下午常需排隊,2026-12-29,,,,,',
  ',將軍澳中心|Park Central,"平日$20/hr","假日$22/hr",12小時室內$110,"The Point 會員平日滿$300免2小時, 六日及假滿$400免2小時",支援免觸式泊車,2026-12-30,,,,,',
  'my_wilson_01,範例私營露天場,"平日$24/小時","假日$28/小時","夜泊$80 (22:00–07:00)",,"只收八達通，爛地場無遮蓋",2026-12-29,22.31898,114.17273,旺角登打士街,2.2,威信停車場',
].join('\r\n');

function escapeRegExp(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function isHtmlBody(text) {
  const trimmed = String(text || '').replace(/^\uFEFF/, '').trim();
  return /^<!doctype\s+html/i.test(trimmed) || /^<html[\s>]/i.test(trimmed);
}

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
  if (!trimmed || isHtmlBody(trimmed)) return [];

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

/**
 * Validate a Google Sheet CSV URL and warn clearly when a user pastes an /edit link
 * or a Google Sheets URL missing output=csv / format=csv.
 */
export function inspectSheetCsvUrl(
  urlOverride,
  defaultUrl = CUSTOM_SHEET_CSV_URL,
  placeholder = DEFAULT_SHEET_PLACEHOLDER
) {
  const candidate = String(urlOverride ?? '').trim() || String(defaultUrl || '').trim();
  if (!candidate || candidate === placeholder) {
    return { ok: false, status: 'unconfigured', url: '', error: '' };
  }

  if (/^https?:\/\/docs\.google\.com\/spreadsheets/i.test(candidate)) {
    const hasEdit = /\/edit(?:[/?#]|$)/i.test(candidate);
    const hasCsvParam =
      /[?&]output=csv(?:&|$)/i.test(candidate) || /[?&]format=csv(?:&|$)/i.test(candidate);
    if (hasEdit || !hasCsvParam) {
      return {
        ok: false,
        status: 'invalid_url',
        url: candidate,
        error:
          '連結包含 /edit 或非 CSV 格式，請改用「檔案 → 共用 → 發布至網絡 → 逗號分隔值 (.csv)」產生的 output=csv 連結',
      };
    }
  }

  if (!/^https?:\/\//i.test(candidate) && !candidate.startsWith('./')) {
    return {
      ok: false,
      status: 'invalid_url',
      url: candidate,
      error: '連結格式無效（須為 https:// 開頭的 CSV 網址）',
    };
  }

  return { ok: true, status: 'valid', url: candidate, error: '' };
}

export function resolveEffectiveSheetUrl(urlOverride, defaultUrl = CUSTOM_SHEET_CSV_URL) {
  const check = inspectSheetCsvUrl(urlOverride, defaultUrl, DEFAULT_SHEET_PLACEHOLDER);
  return check.ok ? check.url : '';
}

/**
 * Fetch and parse the configured Google Sheet CSV safely, returning explicit error reasons
 * for the diagnostic footer without throwing or interrupting carpark rendering.
 */
export async function loadCustomSheet(urlOverride, { defaultUrl = CUSTOM_SHEET_CSV_URL } = {}) {
  const check = inspectSheetCsvUrl(urlOverride, defaultUrl, DEFAULT_SHEET_PLACEHOLDER);
  if (!check.ok) {
    return { rows: [], status: check.status, url: check.url, error: check.error };
  }

  const effectiveUrl = check.url;
  try {
    const fetchUrl = buildCacheBustedUrl(effectiveUrl);
    const res = await fetch(fetchUrl, { cache: 'no-store' });
    if (!res.ok) {
      return { rows: [], status: 'error', url: effectiveUrl, error: `HTTP ${res.status}` };
    }
    const text = await res.text();
    if (isHtmlBody(text)) {
      return {
        rows: [],
        status: 'error',
        url: effectiveUrl,
        error: '回傳為網頁而非 CSV（請確認試算表已公開發布為 CSV）',
      };
    }
    const rows = parseCustomSheetCsv(text);
    return {
      rows,
      status: rows.length > 0 ? 'loaded' : 'loaded_empty',
      url: effectiveUrl,
      error: '',
    };
  } catch {
    return {
      rows: [],
      status: 'error',
      url: effectiveUrl,
      error: '連線失敗或 CORS 限制',
    };
  }
}

/**
 * Match a keyword against individual carpark text fields (lowercased & whitespace-stripped).
 * Short 1–3 char ASCII codes (e.g. K11, HA, MTR, apm, IFC) use alphanumeric boundaries on
 * spaced text so "K11" does not falsely match "Park 11" or "HA" inside "Sha Tin".
 */
export function keywordMatchesFields(fields, rawKeyword) {
  const kwSpaced = String(rawKeyword || '').trim().toLowerCase();
  const kwCompact = kwSpaced.replace(/\s+/g, '');
  if (!kwCompact) return false;

  const isShortAscii = /^[a-z0-9]{1,3}$/.test(kwCompact);
  const boundaryRe = isShortAscii
    ? new RegExp(`(?<![a-z0-9])${escapeRegExp(kwCompact)}(?![a-z0-9])`, 'i')
    : null;

  for (const rawField of fields || []) {
    if (!rawField) continue;
    const spaced = String(rawField).toLowerCase();
    if (isShortAscii) {
      if (boundaryRe.test(spaced)) return true;
    } else if (spaced.replace(/\s+/g, '').includes(kwCompact)) {
      return true;
    }
  }

  return false;
}

/**
 * Match a carpark (government or OSM private) against custom CSV rows:
 * 1) Exact case-insensitive `park_id` match (highest priority)
 * 2) Alias match on `match_name` (supports `|`-separated aliases), comparing against
 *    Chinese name, English name, and address (lowercased & whitespace-stripped).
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

  const fields = [carpark.name, carpark.nameEn, carpark.displayAddress];

  for (const row of customRows) {
    if (row.park_id || !row.match_name) continue;
    const aliases = row.match_name
      .split('|')
      .map((s) => s.trim())
      .filter(Boolean);
    if (aliases.some((alias) => keywordMatchesFields(fields, alias))) {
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

    const name = String(row.match_name || row.park_id || '').split('|')[0].trim();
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
      openingStatus: '',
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
