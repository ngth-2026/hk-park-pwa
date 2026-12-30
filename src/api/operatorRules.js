import { OPERATOR_RULES_CSV_URL, DEFAULT_OPERATOR_RULES_PLACEHOLDER } from '../config.js';
import { parseCsv, buildCacheBustedUrl } from './customSheet.js';

export const OPERATOR_RULE_HEADERS = [
  'operator_id',
  'operator_name',
  'match_keywords',
  'general_rates',
  'promo_and_ev_rules',
  'tips',
  'updated_at',
];

export const OPERATOR_RULES_CSV_TEMPLATE = [
  OPERATOR_RULE_HEADERS.join(','),
  'link,領展,領展|Link|TKO Spot|尚德|彩明|唐明|TKO Gateway,"時租約 $18–$28/hr（視乎場地及平日／假日）","使用 Link Up App 可查閱最新電子泊車券及消費換領優惠, 部份車場設中速／快速 EV 充電站","同區商場（如尚德、彩明）優惠未必互通，留意免費時數換領截止時間",2026-12-30',
  'ha,房委會,房委會|HA|屋邨|明德邨|景林邨|雍明苑|Estate,"時租約 $15–$22/hr；部份屋邨設日泊／夜泊優惠","指定領展或房委會商戶消費或享免費泊車, 實際門檻以場內告示為準","屋邨車場夜間及假日較易滿位，入口多與住戶通道共用",2026-12-30',
  'mtr,港鐵商場,港鐵|MTR|德福|青衣城|杏花新城,"時租約 $20–$32/hr，部分設有港鐵轉乘泊車優惠","MTR Mobile 會員可用消費或積分換領免費泊車時數","轉乘優惠通常須使用同一張八達通拍卡入閘及搭港鐵",2026-12-30',
  'wilson,威信停車場,威信|Wilson Parking|Wilson,"時租約 $22–$40/hr（按地區浮動，旺區較高）","留意部分場地設日泊／夜泊或信用卡折扣優惠, 詳情以威信網站為準","少部分場地只接受八達通或 Visa/Master 無感支付",2026-12-30',
  'shkp,新鴻基,新鴻基|SHKP|The Point|V City|MOKO|YOHO,"時租約 $20–$38/hr（平日與假日不同）","The Point 會員可享免觸式泊車及電子消費／積分換領免費泊車","單據通常須於消費當日登記，留意商場指定入車時段要求",2026-12-30',
  'gov_lcsd,康文署／政府場,康文署|LCSD|體育館|運動場|游泳池|單車館|寵物公園|政府合署,"時租一般較相宜（約 $10–$22/hr），多數支援八達通","政府／康文署車場一般不設商場消費免費泊車，部分設 EV 充電位","假日賽事或活動期間較為緊張，請預早規劃",2026-12-30',
].join('\r\n');

function escapeRegExp(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Parse 7-column operator_rules CSV text into normalized rule objects with keyword arrays.
 * Returns [] cleanly for empty text, HTML login/error pages, or missing required headers.
 */
export function parseOperatorRulesCsv(csvText) {
  const trimmed = String(csvText || '').replace(/^\uFEFF/, '').trim();
  if (!trimmed) return [];
  if (/^<!doctype\s+html/i.test(trimmed) || /^<html[\s>]/i.test(trimmed)) {
    return [];
  }

  const rows = parseCsv(trimmed);
  if (rows.length < 2) return [];

  const headerRow = rows[0].map((h) => h.trim().toLowerCase());
  const idxMap = Object.fromEntries(headerRow.map((name, idx) => [name, idx]));

  if (
    idxMap.match_keywords === undefined ||
    (idxMap.operator_name === undefined && idxMap.operator_id === undefined)
  ) {
    return [];
  }

  const rules = [];
  for (let i = 1; i < rows.length; i += 1) {
    const cols = rows[i];
    const obj = {};
    for (const key of OPERATOR_RULE_HEADERS) {
      const idx = idxMap[key];
      obj[key] = idx !== undefined && idx < cols.length ? cols[idx].trim() : '';
    }
    const keywords = obj.match_keywords
      .split('|')
      .map((kw) => kw.trim())
      .filter(Boolean);
    if (keywords.length === 0 || (!obj.operator_name && !obj.operator_id)) {
      continue;
    }
    rules.push({
      ...obj,
      keywords,
    });
  }

  return rules;
}

export function resolveEffectiveOperatorRulesUrl(
  urlOverride,
  defaultUrl = OPERATOR_RULES_CSV_URL
) {
  const candidate = String(urlOverride ?? '').trim() || String(defaultUrl || '').trim();
  if (!candidate || candidate === DEFAULT_OPERATOR_RULES_PLACEHOLDER) {
    return '';
  }
  if (/^https?:\/\//i.test(candidate) || candidate.startsWith('./')) {
    return candidate;
  }
  return '';
}

/**
 * Fetch and parse operator_rules CSV silently with cache-busting (&t=timestamp).
 * Never throws or breaks the main carpark list when unconfigured or unreachable.
 */
export async function loadOperatorRules(
  urlOverride,
  { defaultUrl = OPERATOR_RULES_CSV_URL } = {}
) {
  const effectiveUrl = resolveEffectiveOperatorRulesUrl(urlOverride, defaultUrl);
  if (!effectiveUrl) {
    return { rules: [], status: 'unconfigured', url: '' };
  }

  try {
    const fetchUrl = buildCacheBustedUrl(effectiveUrl);
    const res = await fetch(fetchUrl, { cache: 'no-store' });
    if (!res.ok) {
      return { rules: [], status: 'error', url: effectiveUrl };
    }
    const text = await res.text();
    const rules = parseOperatorRulesCsv(text);
    return { rules, status: rules.length > 0 ? 'loaded' : 'loaded_empty', url: effectiveUrl };
  } catch {
    return { rules: [], status: 'error', url: effectiveUrl };
  }
}

function keywordMatches(haystack, rawKeyword) {
  const kwLower = String(rawKeyword || '').trim().toLowerCase();
  if (!kwLower) return false;

  // Guard short 1–3 char ASCII keywords (e.g. HA, MTR, TD) with alphanumeric boundaries
  // so abbreviations do not falsely match inside unrelated English words like "Sha Tin" or "Harbour".
  if (/^[a-z0-9]{1,3}$/.test(kwLower)) {
    const re = new RegExp(`(?<![a-z0-9])${escapeRegExp(kwLower)}(?![a-z0-9])`, 'i');
    return re.test(haystack);
  }

  return haystack.includes(kwLower);
}

/**
 * Match a carpark against operator_rules ONLY when it does not already carry a single-mall customRecord.
 */
export function matchOperatorRule(carpark, operatorRules) {
  if (
    !carpark ||
    carpark.customRecord ||
    !Array.isArray(operatorRules) ||
    operatorRules.length === 0
  ) {
    return null;
  }

  const haystack = [
    carpark.name,
    carpark.nameEn,
    carpark.operator,
    carpark.displayAddress,
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();

  if (!haystack) return null;

  for (const rule of operatorRules) {
    const keywords = Array.isArray(rule?.keywords)
      ? rule.keywords
      : String(rule?.match_keywords || '')
          .split('|')
          .map((kw) => kw.trim())
          .filter(Boolean);
    if (keywords.some((kw) => keywordMatches(haystack, kw))) {
      return rule;
    }
  }

  return null;
}

export function applyOperatorRules(carparks, operatorRules) {
  if (!Array.isArray(carparks)) return [];
  if (!Array.isArray(operatorRules) || operatorRules.length === 0) {
    return carparks.map((park) => (park.operatorRule ? { ...park, operatorRule: null } : park));
  }
  return carparks.map((park) => ({
    ...park,
    operatorRule: park.customRecord ? null : matchOperatorRule(park, operatorRules),
  }));
}

export function formatOperatorRuleBadge(operatorName) {
  const trimmed = String(operatorName || '').trim();
  if (!trimmed) return '營運商通用規則';
  if (trimmed.endsWith('通用規則') || trimmed.endsWith('規則')) return trimmed;
  return `${trimmed}通用規則`;
}
