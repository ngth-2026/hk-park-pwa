import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  OPERATOR_RULES_CSV_URL,
  DEFAULT_OPERATOR_RULES_PLACEHOLDER,
} from '../src/config.js';
import {
  OPERATOR_RULE_HEADERS,
  OPERATOR_RULES_CSV_TEMPLATE,
  parseOperatorRulesCsv,
  resolveEffectiveOperatorRulesUrl,
  loadOperatorRules,
  matchOperatorRule,
  applyOperatorRules,
  formatOperatorRuleBadge,
} from '../src/api/operatorRules.js';
import { parseCustomSheetCsv, applyCustomRecords } from '../src/api/customSheet.js';
import { buildCarparkCardHtml } from '../src/ui/parkingCard.js';
import { haversineMeters } from '../src/utils/geo.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const MOCK_OP_CSV = [
  `\uFEFF${OPERATOR_RULE_HEADERS.join(',')}`,
  '',
  'link,領展,"領展|Link|TKO Spot|尚德|彩明|唐明|TKO Gateway","時租約 $18–$28/hr","Link Up App 優惠, ""EV"" 充電站","同區商場優惠未必互通",2026-12-30',
  'ha,房委會,"房委會|HA|屋邨|明德邨|景林邨|雍明苑|Estate","時租約 $15–$22/hr",,"屋邨夜間較易滿位",2026-12-30',
  'gov_lcsd,康文署／政府場,"康文署|LCSD|體育館|運動場|游泳池|單車館|寵物公園|政府合署","時租約 $10–$22/hr","無消費免費泊車，部份設充電位","假日活動較緊張",2026-12-30',
  'empty_kw,無效營運商,,"$20/hr",,,"應被略過",2026-12-30',
].join('\r\n');

const TKO_DATA_CSV = [
  'park_id,match_name,hourly_weekday,hourly_weekend,day_night_park,mall_promo,notes,updated_at',
  ',PopCorn,$20/hr,$20/hr,夜泊 $100,滿$200免2小時,B2層適用,2026-12-30',
  ',將軍澳中心,$20/hr,$22/hr,日泊$110,The Point 滿$300免2小時,,2026-12-30',
  ',東港城,$20/hr,$22/hr,轉乘$10/hr,The Point 滿$300免2小時,,2026-12-30',
  ',天晉滙,$22/hr,$24/hr,,消費滿$300免1小時,,2026-12-30',
].join('\n');

test('OPERATOR_RULES_CSV_URL defaults to expected placeholder and resolves safely', () => {
  assert.equal(OPERATOR_RULES_CSV_URL, 'YOUR_OPERATOR_RULES_CSV_URL');
  assert.equal(DEFAULT_OPERATOR_RULES_PLACEHOLDER, 'YOUR_OPERATOR_RULES_CSV_URL');
  assert.equal(resolveEffectiveOperatorRulesUrl(''), '');
  assert.equal(resolveEffectiveOperatorRulesUrl('YOUR_OPERATOR_RULES_CSV_URL'), '');
  assert.equal(resolveEffectiveOperatorRulesUrl('javascript:alert(1)'), '');
  assert.equal(
    resolveEffectiveOperatorRulesUrl('https://docs.google.com/spreadsheets/d/e/abc/pub?gid=1&single=true&output=csv'),
    'https://docs.google.com/spreadsheets/d/e/abc/pub?gid=1&single=true&output=csv'
  );
});

test('parseOperatorRulesCsv handles quoted commas, escaped quotes, CRLF, BOM, blank rows, and HTML rejection', () => {
  const rules = parseOperatorRulesCsv(MOCK_OP_CSV);
  assert.equal(rules.length, 3); // empty match_keywords row dropped
  assert.equal(rules[0].operator_id, 'link');
  assert.equal(rules[0].operator_name, '領展');
  assert.deepEqual(rules[0].keywords, ['領展', 'Link', 'TKO Spot', '尚德', '彩明', '唐明', 'TKO Gateway']);
  assert.equal(rules[0].promo_and_ev_rules, 'Link Up App 優惠, "EV" 充電站');
  assert.equal(rules[1].promo_and_ev_rules, '');

  const tplRules = parseOperatorRulesCsv(OPERATOR_RULES_CSV_TEMPLATE);
  assert.equal(tplRules.length, 6);

  assert.deepEqual(parseOperatorRulesCsv('<!DOCTYPE html><html><body>Login</body></html>'), []);
  assert.deepEqual(parseOperatorRulesCsv(''), []);
});

test('loadOperatorRules appends cache-buster and surfaces explicit errors on /edit, 404, network error, or HTML', async () => {
  const unconf = await loadOperatorRules('');
  assert.equal(unconf.status, 'unconfigured');
  assert.equal(unconf.error, '');
  assert.deepEqual(unconf.rules, []);

  const editUrl = await loadOperatorRules(
    'https://docs.google.com/spreadsheets/d/1ABC123/edit?gid=2#gid=2'
  );
  assert.equal(editUrl.status, 'invalid_url');
  assert.match(editUrl.error, /\/edit/);

  const origFetch = globalThis.fetch;
  try {
    let seenUrl = '';
    globalThis.fetch = async (url) => {
      seenUrl = url;
      return { ok: true, text: async () => MOCK_OP_CSV };
    };
    const ok = await loadOperatorRules('https://example.com/op.csv?gid=2&output=csv');
    assert.equal(ok.status, 'loaded');
    assert.equal(ok.rules.length, 3);
    assert.match(seenUrl, /&t=\d+$/);

    globalThis.fetch = async () => ({ ok: false, status: 404 });
    const res404 = await loadOperatorRules('https://example.com/missing.csv');
    assert.equal(res404.status, 'error');
    assert.equal(res404.error, 'HTTP 404');
    assert.deepEqual(res404.rules, []);

    globalThis.fetch = async () => {
      throw new TypeError('offline');
    };
    const resErr = await loadOperatorRules('https://example.com/down.csv');
    assert.equal(resErr.status, 'error');
    assert.match(resErr.error, /CORS|連線失敗/);
    assert.deepEqual(resErr.rules, []);

    globalThis.fetch = async () => ({
      ok: true,
      text: async () => '<html><body>Sign in</body></html>',
    });
    const resHtml = await loadOperatorRules('https://example.com/login.csv');
    assert.equal(resHtml.status, 'error');
    assert.match(resHtml.error, /網頁而非 CSV/);
    assert.deepEqual(resHtml.rules, []);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('matchOperatorRule enforces short ASCII word boundaries, whitespace stripping, and customRecord priority', () => {
  const rules = parseOperatorRulesCsv(MOCK_OP_CSV);

  // "HA" must NOT falsely match "Sha Tin" or "Harbour"
  assert.equal(
    matchOperatorRule({ name: '沙田廣場', nameEn: 'Sha Tin Plaza', operator: '', displayAddress: '' }, rules),
    null
  );
  assert.equal(
    matchOperatorRule({ name: '海港中心', nameEn: 'Harbour Centre', operator: '', displayAddress: '' }, rules),
    null
  );
  // Whitespace-stripped matching ("TKOSpot" matches "TKO Spot")
  assert.equal(
    matchOperatorRule({ name: 'TKOSpot車場', nameEn: '', operator: '', displayAddress: '' }, rules)?.operator_id,
    'link'
  );
  // Standalone "HA" matches cleanly
  assert.equal(
    matchOperatorRule({ name: '某公共屋場', nameEn: 'HA Car Park', operator: '', displayAddress: '' }, rules)?.operator_id,
    'ha'
  );
  // customRecord always wins over operatorRule
  assert.equal(
    matchOperatorRule(
      { name: '彩明商場', nameEn: 'Choi Ming', operator: '領展', displayAddress: '', customRecord: { mall_promo: 'exact' } },
      rules
    ),
    null
  );
  assert.equal(formatOperatorRuleBadge('領展'), '領展通用規則');
  assert.equal(formatOperatorRuleBadge('房委會通用規則'), '房委會通用規則');
  assert.equal(formatOperatorRuleBadge(''), '營運商通用規則');
});

test('Tseung Kwan O (將軍澳) real dataset integration: exact records win, Link/HA fallback applies cleanly', async () => {
  const raw = await readFile(path.join(ROOT, 'public/data/carparks_merged.json'), 'utf8');
  const merged = JSON.parse(raw);

  const tkoNearby = merged.carparks
    .filter((c) => haversineMeters(22.3075, 114.2595, c.lat, c.lng) <= 1500)
    .map((c) => ({
      source: c.source,
      parkId: c.park_id,
      park_id: c.park_id,
      name: c.name,
      nameEn: c.name_en,
      operator: c.operator,
      displayAddress: c.address,
      district: c.district,
      lat: c.lat,
      lng: c.lng,
      distanceMeters: Math.round(haversineMeters(22.3075, 114.2595, c.lat, c.lng)),
      walkMinutes: 5,
      heightLimits: c.height_limits || [],
      facilities: c.facilities || [],
      paymentMethods: c.payment_methods || [],
      privateCar: c.private_car || { hourlyCharges: [], dayNightParks: [], privileges: [] },
      vacancy: null,
    }));

  const customRows = parseCustomSheetCsv(TKO_DATA_CSV);
  const opRules = parseOperatorRulesCsv(MOCK_OP_CSV);
  const enriched = applyOperatorRules(applyCustomRecords(tkoNearby, customRows), opRules);

  const byName = (name) => enriched.find((c) => c.name === name);

  // Exact single-mall data rows -> ⭐ 個人最新記錄, NO operatorRule
  for (const exactName of ['Popcorn 一期停車場', '將軍澳中心(商場)停車場', '東港城商場', '海天晉滙停車場']) {
    const item = byName(exactName);
    assert.ok(item, `missing ${exactName}`);
    assert.ok(item.customRecord, `${exactName} should have customRecord`);
    assert.equal(item.operatorRule, null, `${exactName} must NOT apply operatorRule`);
    const html = buildCarparkCardHtml(item);
    assert.match(html, /⭐ 個人最新記錄/);
    assert.doesNotMatch(html, /operator-rule-box/);
  }

  // Link REIT carparks -> 領展通用規則
  for (const linkName of ['TKO Spot A停車場', 'TKO Spot B停車場', '彩明1號停車場', '彩明2號停車場', '唐明停車場', 'TKO Gateway 南翼停車場']) {
    const item = byName(linkName);
    assert.ok(item, `missing ${linkName}`);
    assert.equal(item.customRecord, null);
    assert.equal(item.operatorRule?.operator_id, 'link', `${linkName} should match link`);
    const html = buildCarparkCardHtml(item);
    assert.match(html, /🏢 領展通用規則/);
    assert.match(html, /operator-rule-box/);
    assert.match(html, /data-stop-card-toggle="true"/);
    assert.match(html, /💰 通用收費參考/);
    assert.match(html, /🎁 優惠與充電/);
    assert.match(html, /⚠️ 注意事項/);
  }

  // HA estate carparks -> 房委會通用規則 (and hides blank promo_and_ev_rules cleanly)
  for (const haName of ['雍明苑停車場', '明德邨多層停車場', '景林邨多層停車場']) {
    const item = byName(haName);
    assert.ok(item, `missing ${haName}`);
    assert.equal(item.customRecord, null);
    assert.equal(item.operatorRule?.operator_id, 'ha', `${haName} should match ha`);
    const html = buildCarparkCardHtml(item);
    assert.match(html, /🏢 房委會通用規則/);
    assert.doesNotMatch(html, /🎁 優惠與充電/);
    assert.match(html, /💰 通用收費參考/);
    assert.match(html, /⚠️ 注意事項/);
  }
});
