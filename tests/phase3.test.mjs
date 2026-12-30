import test from 'node:test';
import assert from 'node:assert/strict';

import {
  parseCsv,
  parseCustomSheetCsv,
  buildCacheBustedUrl,
  resolveEffectiveSheetUrl,
  loadCustomSheet,
  matchCustomRecord,
  applyCustomRecords,
} from '../src/api/customSheet.js';
import { CUSTOM_SHEET_CSV_URL } from '../src/config.js';
import { buildCarparkCardHtml } from '../src/ui/parkingCard.js';

const EXPECTED_SHEET_URL =
  'https://docs.google.com/spreadsheets/d/e/2PACX-1vQ9oyW_oFeWLWDCt0teImg_kKerpgiIHxnIrZ_bJOhawNXWlAgE6d4IpgpnzIxX3NGgfuKuYr42ixq-/pub?gid=0&single=true&output=csv';

const MOCK_CSV = [
  '\uFEFFpark_id,match_name,hourly_weekday,hourly_weekend,day_night_park,mall_promo,notes,updated_at',
  '',
  '  TDC1P4 , 希慎誤字關鍵字 , "平日$24, 假日$28" , " $42 / 小時 " , "日泊$280 (08:00–18:00)" , "憑""即日""電子消費滿$300, 享1小時免費\n滿$600享2小時免費" , "入口在希慎道, 週末排隊" , 2026-12-29 ',
  '   ',
  ', Lee Garden , "平日$36" , , , "憑電子消費滿$500享2小時免費" , , 2026-12-28',
  ', 禮頓 , , "假日$45" , , , , ',
  ', , "無ID無名稱應被忽略" , , , , , ',
].join('\r\n');

test('parseCsv and parseCustomSheetCsv handle quoted commas, escaped quotes, CRLF, newlines, BOM, and blank rows', () => {
  const rawRows = parseCsv(MOCK_CSV);
  assert.equal(rawRows.length, 5); // Header + 4 non-blank rows

  const records = parseCustomSheetCsv(MOCK_CSV);
  assert.equal(records.length, 3); // Row without park_id & match_name dropped

  assert.equal(records[0].park_id, 'TDC1P4');
  assert.equal(records[0].hourly_weekday, '平日$24, 假日$28');
  assert.equal(records[0].hourly_weekend, '$42 / 小時');
  assert.equal(records[0].day_night_park, '日泊$280 (08:00–18:00)');
  assert.equal(records[0].mall_promo, '憑"即日"電子消費滿$300, 享1小時免費\n滿$600享2小時免費');
  assert.equal(records[0].notes, '入口在希慎道, 週末排隊');
  assert.equal(records[0].updated_at, '2026-12-29');

  assert.equal(records[1].park_id, '');
  assert.equal(records[1].match_name, 'Lee Garden');
  assert.equal(records[1].hourly_weekend, '');
  assert.equal(records[1].notes, '');
});

test('parseCustomSheetCsv rejects HTML pages cleanly', () => {
  assert.deepEqual(parseCustomSheetCsv('<!DOCTYPE html><html><body>Login</body></html>'), []);
  assert.deepEqual(parseCustomSheetCsv(''), []);
});

test('buildCacheBustedUrl and resolveEffectiveSheetUrl behave properly', () => {
  assert.equal(CUSTOM_SHEET_CSV_URL, EXPECTED_SHEET_URL);
  assert.equal(resolveEffectiveSheetUrl(''), CUSTOM_SHEET_CSV_URL);
  assert.equal(
    buildCacheBustedUrl(CUSTOM_SHEET_CSV_URL, 999),
    `${EXPECTED_SHEET_URL}&t=999`
  );
  assert.equal(
    buildCacheBustedUrl('https://docs.google.com/spreadsheets/d/e/123/pub?output=csv', 999),
    'https://docs.google.com/spreadsheets/d/e/123/pub?output=csv&t=999'
  );
  assert.equal(
    buildCacheBustedUrl('https://example.com/data.csv', 999),
    'https://example.com/data.csv?t=999'
  );
  assert.equal(resolveEffectiveSheetUrl('YOUR_GOOGLE_SHEET_CSV_URL', ''), '');
  assert.equal(resolveEffectiveSheetUrl('', ''), '');
  assert.equal(resolveEffectiveSheetUrl('javascript:alert(1)'), '');
  assert.equal(resolveEffectiveSheetUrl('https://example.com/a.csv'), 'https://example.com/a.csv');
});

test('loadCustomSheet surfaces explicit errors on invalid /edit, 404, network throws, or HTML', async () => {
  const unconf = await loadCustomSheet('YOUR_GOOGLE_SHEET_CSV_URL');
  assert.equal(unconf.status, 'unconfigured');
  assert.equal(unconf.error, '');
  assert.deepEqual(unconf.rows, []);

  const empty = await loadCustomSheet('', { defaultUrl: '' });
  assert.equal(empty.status, 'unconfigured');
  assert.equal(empty.error, '');
  assert.deepEqual(empty.rows, []);

  const editUrl = await loadCustomSheet(
    'https://docs.google.com/spreadsheets/d/1ABC123/edit#gid=0'
  );
  assert.equal(editUrl.status, 'invalid_url');
  assert.match(editUrl.error, /\/edit/);

  const missingCsvParam = await loadCustomSheet(
    'https://docs.google.com/spreadsheets/d/e/2PACX-123/pubhtml'
  );
  assert.equal(missingCsvParam.status, 'invalid_url');
  assert.match(missingCsvParam.error, /output=csv/);

  const origFetch = globalThis.fetch;
  try {
    globalThis.fetch = async () => ({ ok: false, status: 404 });
    const res404 = await loadCustomSheet('https://example.com/missing.csv');
    assert.equal(res404.status, 'error');
    assert.equal(res404.error, 'HTTP 404');
    assert.deepEqual(res404.rows, []);

    globalThis.fetch = async () => {
      throw new TypeError('Network down');
    };
    const resThrow = await loadCustomSheet('https://example.com/down.csv');
    assert.equal(resThrow.status, 'error');
    assert.match(resThrow.error, /CORS|連線失敗/);
    assert.deepEqual(resThrow.rows, []);

    globalThis.fetch = async () => ({
      ok: true,
      text: async () => '<html><body>Sign in</body></html>',
    });
    const resHtml = await loadCustomSheet('https://example.com/login.csv');
    assert.equal(resHtml.status, 'error');
    assert.match(resHtml.error, /網頁而非 CSV/);
    assert.deepEqual(resHtml.rows, []);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('matchCustomRecord prioritizes park_id, supports |-aliases, whitespace stripping, address matching, and short ASCII boundaries', () => {
  const rows = parseCustomSheetCsv([
    'park_id,match_name,hourly_weekday,hourly_weekend,day_night_park,mall_promo,notes,updated_at',
    ', 希慎 , "關鍵字命中" , , , , ,',
    'TDC1P4, 希慎廣場 , "ID精準命中" , , , , ,',
    ', Lee Garden , "英文命中" , , , , ,',
    ', 禮頓 , "中文命中" , , , , ,',
    ', 將軍澳中心|Park Central , "別名命中TKO" , , , , ,',
    ', 新都城|MCP|Metro City , "別名命中MCP" , , , , ,',
    ', V city , "去空白命中" , , , , ,',
    ', 樂富廣場 , "地址命中" , , , , ,',
    ', K11 , "短碼精準" , , , , ,',
  ].join('\n'));

  const hysan = { parkId: 'tdc1p4', name: '希慎廣場停車場', nameEn: 'Hysan Place Car Park' };
  assert.equal(matchCustomRecord(hysan, rows)?.hourly_weekday, 'ID精準命中');

  const leeGarden = { parkId: 'tdc1p1', name: '利園一期停車場', nameEn: 'LEE GARDEN ONE CAR PARK' };
  assert.equal(matchCustomRecord(leeGarden, rows)?.hourly_weekday, '英文命中');

  const leighton = { parkId: 'tdc1p3', name: '禮頓中心停車場', nameEn: 'Leighton Centre Car Park' };
  assert.equal(matchCustomRecord(leighton, rows)?.hourly_weekday, '中文命中');

  const parkCentralEn = { parkId: 'x1', name: '某商場', nameEn: 'Park Central Car Park' };
  assert.equal(matchCustomRecord(parkCentralEn, rows)?.hourly_weekday, '別名命中TKO');

  const mcp = { parkId: 'x2', name: 'MCP Central', nameEn: 'Metro City Plaza II' };
  assert.equal(matchCustomRecord(mcp, rows)?.hourly_weekday, '別名命中MCP');

  const vcity = { parkId: 'tdc331p1', name: 'Vcity 車站停車場', nameEn: 'Vcity Station Carpark' };
  assert.equal(matchCustomRecord(vcity, rows)?.hourly_weekday, '去空白命中');

  const lokfu = {
    parkId: 'tdc14p4332',
    name: '樂富生活創庫停車場',
    nameEn: 'Lok Fu UNY Car Park',
    displayAddress: '九龍橫頭磡聯合道198號樂富廣場',
  };
  assert.equal(matchCustomRecord(lokfu, rows)?.hourly_weekday, '地址命中');

  // Short ASCII guard: K11 must NOT falsely match "Park 11"
  const park11 = { parkId: 'osm_w212724398', name: '11號公園', nameEn: 'Park 11' };
  assert.equal(matchCustomRecord(park11, rows), null);

  const k11Musea = { parkId: 'k1', name: 'K11 MUSEA', nameEn: 'K11 MUSEA' };
  assert.equal(matchCustomRecord(k11Musea, rows)?.hourly_weekday, '短碼精準');

  const other = { parkId: '999', name: '海港城', nameEn: 'Harbour City' };
  assert.equal(matchCustomRecord(other, rows), null);

  const enriched = applyCustomRecords([hysan, other], rows);
  assert.equal(enriched[0].customRecord?.hourly_weekday, 'ID精準命中');
  assert.equal(enriched[1].customRecord, null);
});

test('buildCarparkCardHtml displays custom overrides, collapsed gov reference, promo box, and omits empty fields', () => {
  const records = parseCustomSheetCsv(MOCK_CSV);
  const fullCard = buildCarparkCardHtml({
    parkId: 'tdc1p4',
    name: '希慎廣場停車場',
    nameEn: 'Hysan Place Car Park',
    displayAddress: '軒尼詩道 500 號',
    district: '灣仔區',
    lat: 22.2798,
    lng: 114.1839,
    distanceMeters: 210,
    walkMinutes: 4,
    openingStatus: 'OPEN',
    heightLimits: [{ height: 3.5 }],
    facilities: ['evCharger'],
    paymentMethods: ['octopus'],
    privateCar: {
      hourlyCharges: [
        { weekdays: ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN', 'PH'], periodStart: '00:00', periodEnd: '24:00', price: 32 },
      ],
      dayNightParks: [],
      privileges: [],
    },
    vacancy: { vacancy_type: 'A', vacancy: 54, vacancyEV: 4, lastupdate: '2026-12-30 01:00:00' },
    customRecord: records[0],
  });

  assert.match(fullCard, /⭐ 個人最新記錄/);
  assert.match(fullCard, /平日\$24, 假日\$28/);
  assert.match(fullCard, /日泊\$280 \(08:00–18:00\)/);
  assert.match(fullCard, /custom-promo-box/);
  assert.match(fullCard, /憑&quot;即日&quot;電子消費滿\$300, 享1小時免費/);
  assert.match(fullCard, /gov-ref-details/);
  assert.match(fullCard, /政府參考資料/);
  assert.match(fullCard, /每日 \$32\/小時/);
  assert.match(fullCard, /📝 備註：入口在希慎道, 週末排隊/);
  assert.match(fullCard, /自訂資料更新於：2026-12-29/);

  // Partial custom record (records[2]: only hourly_weekend filled) must hide empty fields
  const partialCard = buildCarparkCardHtml({
    parkId: 'tdc1p3',
    name: '禮頓中心停車場',
    nameEn: 'Leighton Centre Car Park',
    displayAddress: '禮頓道 77 號',
    district: '灣仔區',
    lat: 22.2776,
    lng: 114.1825,
    distanceMeters: 96,
    walkMinutes: 2,
    openingStatus: 'OPEN',
    heightLimits: [{ height: 1.9 }],
    facilities: [],
    paymentMethods: [],
    privateCar: { hourlyCharges: [], dayNightParks: [], privileges: [] },
    vacancy: { vacancy_type: 'A', vacancy: 8 },
    customRecord: records[2],
  });

  assert.match(partialCard, /⭐ 個人最新記錄/);
  assert.match(partialCard, /假日\$45/);
  assert.doesNotMatch(partialCard, /日\/夜泊/);
  assert.doesNotMatch(partialCard, /custom-promo-box/);
  assert.doesNotMatch(partialCard, /📝 備註/);
  assert.doesNotMatch(partialCard, /自訂資料更新於/);
  assert.doesNotMatch(partialCard, /gov-ref-details/);
  assert.doesNotMatch(partialCard, />無</);
});
