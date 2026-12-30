import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  isWithinHongKongBorder,
  parseMaxHeight,
  parseOsmFee,
  isHighlySimilarName,
  buildMergedCarparksPayload,
} from '../scripts/merge-carparks.mjs';
import { attachLiveVacancy } from '../src/api/carpark.js';
import {
  ALL_SHEET_HEADERS,
  parseCustomSheetCsv,
  applyCustomRecords,
  extractStandaloneCustomCarparks,
} from '../src/api/customSheet.js';
import { buildCarparkCardHtml } from '../src/ui/parkingCard.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('isWithinHongKongBorder, parseMaxHeight, and parseOsmFee normalize inputs accurately', () => {
  // HK landmarks
  assert.equal(isWithinHongKongBorder(22.2819, 114.1581), true);
  assert.equal(isWithinHongKongBorder(22.3186, 114.1694), true);
  assert.equal(isWithinHongKongBorder(22.4926, 114.1388), true);
  // Shenzhen coordinates
  assert.equal(isWithinHongKongBorder(22.5431, 114.0579), false);
  assert.equal(isWithinHongKongBorder(22.5479, 114.1185), false);

  assert.equal(parseMaxHeight('2.1'), 2.1);
  assert.equal(parseMaxHeight('2.15 m'), 2.15);
  assert.equal(parseMaxHeight('1.9米'), 1.9);
  assert.equal(parseMaxHeight('0.5'), null);
  assert.equal(parseMaxHeight('none'), null);

  assert.deepEqual(parseOsmFee('yes'), { fee: 'yes', charge: '' });
  assert.deepEqual(parseOsmFee('no'), { fee: 'no', charge: '' });
  assert.deepEqual(parseOsmFee('no @ (delivery)'), { fee: 'no', charge: '' });
  assert.deepEqual(parseOsmFee('HKD12/hr'), { fee: 'yes', charge: 'HKD12/hr' });
  assert.deepEqual(parseOsmFee('20 / hour'), { fee: 'yes', charge: '20 / hour' });
  assert.deepEqual(parseOsmFee('yes', 'HKD 30/hour'), { fee: 'yes', charge: 'HKD 30/hour' });

  assert.equal(isHighlySimilarName('尖沙咀中心停車場', '尖沙咀中心'), true);
  assert.equal(isHighlySimilarName('China Online Centre Car Park', '中國網絡中心停車場'), false);
});

test('buildMergedCarparksPayload merges gov_api and osm_private with smart dedupe and field backfill', () => {
  const govResults = [
    {
      park_Id: 'G1',
      name: '希慎廣場停車場',
      displayAddress: '軒尼詩道 500 號',
      district: '灣仔區',
      latitude: 22.2798,
      longitude: 114.1837,
      opening_status: 'OPEN',
      heightLimits: [{ height: 2.4, remark: '高度限制2.4米<br>40個Tesla充電器' }],
      privateCar: { hourlyCharges: [], dayNightParks: [], privileges: [], space: 200 },
    },
    {
      park_Id: 'G2',
      name: '尖沙咀中心停車場',
      displayAddress: '麼地道 66 號',
      district: '油尖旺區',
      latitude: 22.2980,
      longitude: 114.1780,
      opening_status: 'OPEN',
      heightLimits: [],
      privateCar: { hourlyCharges: [], dayNightParks: [], privileges: [] },
    },
  ];

  const osmElements = [
    // Excluded: private access
    { type: 'node', id: 1, lat: 22.28, lon: 114.18, tags: { name: '住客專用車場', access: 'private' } },
    // Excluded: bus depot
    { type: 'way', id: 2, center: { lat: 22.32, lon: 114.17 }, tags: { name: '九巴車廠' } },
    // Excluded: Shenzhen
    { type: 'node', id: 3, lat: 22.545, lon: 114.06, tags: { name: '福田停車場' } },
    // Duplicate within <40m of G1 -> skip card AND backfill missing operator/parking_type/fee/charge onto G1
    {
      type: 'node',
      id: 4,
      lat: 22.2799,
      lon: 114.1838,
      tags: { name: 'Hysan Lot', operator: '希慎物業', parking: 'underground', fee: 'HKD38/hr' },
    },
    // Duplicate within <150m with similar name of G2 -> skip card AND backfill
    {
      type: 'node',
      id: 5,
      lat: 22.2988,
      lon: 114.1780,
      tags: { name: '尖沙咀中心', covered: 'yes' },
    },
    // Distinct lot >500m away with same brand name -> MUST KEEP
    {
      type: 'node',
      id: 6,
      lat: 22.3360,
      lon: 114.1750,
      tags: { name: '威信停車場', operator: '威信停車場', parking: 'surface', fee: 'yes' },
    },
    // Internal OSM duplicate pair within 45m -> keep richer way (id: 8)
    { type: 'node', id: 7, lat: 22.3189, lon: 114.1727, tags: { name: '威信停車場', operator: '威信停車場' } },
    {
      type: 'way',
      id: 8,
      center: { lat: 22.3190, lon: 114.1728 },
      tags: {
        name: '威信停車場',
        'name:en': 'Wilson Parking',
        operator: '威信停車場',
        parking: 'multi-storey',
        maxheight: '2.1 m',
        capacity: '180',
        fee: 'yes',
        charge: 'HKD 32/hour',
      },
    },
  ];

  const { payload, stats } = buildMergedCarparksPayload(govResults, osmElements, {
    enNameMap: { G1: 'Hysan Place Car Park', G2: 'Tsim Sha Tsui Centre Car Park' },
    now: new Date('2026-12-30T01:00:00Z'),
  });

  assert.equal(payload.updated_at, '2026-12-30T09:00:00+08:00');
  assert.equal(payload.gov_count, 2);
  assert.equal(payload.osm_added_count, 2);
  assert.equal(payload.total_count, 4);
  assert.equal(payload.total_count, payload.gov_count + payload.osm_added_count);
  assert.equal(stats.govOverlapSkippedCount, 2);
  assert.equal(stats.govEnrichedCount, 2);
  assert.equal(stats.osmInternalDedupedCount, 1);

  const g1 = payload.carparks.find((c) => c.park_id === 'G1');
  assert.equal(g1.source, 'gov_api');
  assert.equal(g1.operator, '希慎物業');
  assert.equal(g1.parking_type, 'underground');
  assert.equal(g1.fee, 'yes');
  assert.equal(g1.charge, 'HKD38/hr');
  assert.deepEqual(g1.height_limits, [{ height: 2.4 }]);

  const g2 = payload.carparks.find((c) => c.park_id === 'G2');
  assert.equal(g2.parking_type, 'indoor');

  const osmKeptIds = payload.carparks.filter((c) => c.source === 'osm_private').map((c) => c.park_id).sort();
  assert.deepEqual(osmKeptIds, ['osm_n6', 'osm_w8']);
});

test('generated public/data/carparks_merged.json is valid, compact, deduplicated, and within Hong Kong', async () => {
  const raw = await readFile(path.join(ROOT, 'public/data/carparks_merged.json'), 'utf8');
  const data = JSON.parse(raw);

  assert.ok(data.updated_at, 'missing updated_at');
  assert.equal(data.total_count, data.carparks.length);
  assert.equal(data.total_count, data.gov_count + data.osm_added_count);
  assert.ok(data.gov_count >= 500, `expected >=500 gov carparks, got ${data.gov_count}`);
  assert.ok(data.osm_added_count >= 50, `expected >=50 osm carparks, got ${data.osm_added_count}`);
  assert.ok(Buffer.byteLength(raw, 'utf8') < 600 * 1024, 'carparks_merged.json should stay compact (<600KB)');

  const seenIds = new Set();
  for (const c of data.carparks) {
    assert.ok(c.park_id && !seenIds.has(c.park_id), `duplicate or missing park_id: ${c.park_id}`);
    seenIds.add(c.park_id);
    assert.ok(c.source === 'gov_api' || c.source === 'osm_private', `invalid source: ${c.source}`);
    assert.ok(c.name && c.name.trim().length > 0, `empty name on ${c.park_id}`);
    assert.equal(isWithinHongKongBorder(c.lat, c.lng), true, `out of HK border: ${c.name} (${c.lat},${c.lng})`);
  }
});

test('attachLiveVacancy pairs real-time vacancy onto gov_api only and keeps osm_private null', () => {
  const carparks = [
    { parkId: 'G1', source: 'gov_api', vacancy: null },
    { parkId: 'osm_w8', source: 'osm_private', vacancy: null },
  ];
  const vacancyResults = [
    { park_Id: 'G1', privateCar: [{ vacancy_type: 'A', vacancy: 18 }] },
    { park_Id: 'osm_w8', privateCar: [{ vacancy_type: 'A', vacancy: 99 }] },
  ];

  const joined = attachLiveVacancy(carparks, vacancyResults);
  assert.equal(joined[0].vacancy?.vacancy, 18);
  assert.equal(joined[1].vacancy, null);
});

test('buildCarparkCardHtml renders private label, dual quick search links, and Google Sheet overrides', () => {
  const osmHtml = buildCarparkCardHtml({
    source: 'osm_private',
    parkId: 'osm_w8',
    name: '華懋世紀廣場停車場',
    nameEn: 'Chinachem Century Tower Car Park',
    displayAddress: '',
    operator: '威信停車場',
    parkingType: 'multi-storey',
    fee: 'yes',
    capacity: 120,
    osmCharge: 'HKD 30/hour',
    osmOpeningHours: '24/7',
    lat: 22.27996,
    lng: 114.17861,
    distanceMeters: 180,
    walkMinutes: 3,
    heightLimits: [{ height: 2.1 }],
    privateCar: { hourlyCharges: [], dayNightParks: [], privileges: [] },
    vacancy: null,
  });

  assert.match(osmHtml, /🏢 私營車場/);
  assert.match(osmHtml, /私營場/);
  assert.match(osmHtml, /無實時空位數據/);
  assert.match(osmHtml, /收費/);
  assert.match(osmHtml, /威信停車場/);
  assert.match(osmHtml, /多層室內/);
  assert.match(osmHtml, /🔍 Google 查優惠/);
  assert.match(osmHtml, /🅿️ 查 Parking L \/ 泊邊好/);
  assert.match(
    osmHtml,
    new RegExp(encodeURIComponent('華懋世紀廣場停車場 泊車優惠 時租').replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
  );
  assert.match(
    osmHtml,
    new RegExp(encodeURIComponent('site:parkingl.com OR site:parkbin.hk 華懋世紀廣場停車場').replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
  );

  // Verify 13-col Google Sheet override + standalone custom carpark
  const csv = [
    ALL_SHEET_HEADERS.join(','),
    'osm_w8,,$32/小時,$36/小時,,滿$300免1小時,更新價,2026-12-30,,,,,',
    'my_lot_01,旺角秘點露天場,$24/小時,$28/小時,夜泊$80,,只收八達通,2026-12-30,22.31898,114.17273,旺角登打士街,2.2,威信停車場',
  ].join('\r\n');
  const rows = parseCustomSheetCsv(csv);
  const baseList = [{ source: 'osm_private', parkId: 'osm_w8', park_id: 'osm_w8', name: '華懋世紀廣場停車場', lat: 22.28, lng: 114.18 }];
  const overridden = applyCustomRecords(baseList, rows);
  assert.equal(overridden[0].customRecord?.hourly_weekday, '$32/小時');

  const standalone = extractStandaloneCustomCarparks(rows, baseList);
  assert.equal(standalone.length, 1);
  assert.equal(standalone[0].source, 'custom');
  const customHtml = buildCarparkCardHtml({ ...standalone[0], distanceMeters: 90, walkMinutes: 2 });
  assert.match(customHtml, /⭐ 個人最新記錄/);
  assert.match(customHtml, /私營場/);
  assert.match(customHtml, /無實時空位數據/);
  assert.match(customHtml, /📝 備註：只收八達通/);
});
