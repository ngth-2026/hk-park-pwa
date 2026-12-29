import { CUSTOM_SHEET_CSV_URL, DEFAULT_SHEET_PLACEHOLDER } from '../config.js';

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

export const CUSTOM_CSV_TEMPLATE = [
  CUSTOM_SHEET_HEADERS.join(','),
  'tdc1p4,希慎廣場,"平日$38, 18:00後$30","假日$42, 以入車時間計",日泊$280 (08:00–18:00),"憑""即日""電子消費滿$300, 免費泊車1小時；滿$600享2小時免費",入口在希慎道，週末下午常需排隊,2026-12-29',
  ',Lee Garden,"平日$36","假日$40",,"消費滿$500可享2小時免費泊車, 需於禮賓部登記",只限利園一至三期指定商戶,2026-12-29',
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

  // Push trailing row / field
  row.push(field.trim());
  if (row.some((cell) => cell !== '')) {
    rows.push(row);
  }

  return rows;
}

/**
 * Parse Google Sheet CSV text into normalized custom carpark record objects.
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
    for (const key of CUSTOM_SHEET_HEADERS) {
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

export function resolveEffectiveSheetUrl(urlOverride) {
  const candidate = String(urlOverride ?? '').trim() || String(CUSTOM_SHEET_CSV_URL || '').trim();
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
 * Never throws or breaks government API rendering when unconfigured or unreachable.
 */
export async function loadCustomSheet(urlOverride) {
  const effectiveUrl = resolveEffectiveSheetUrl(urlOverride);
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
 * Match a government API carpark against custom CSV rows:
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
