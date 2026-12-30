import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  isWithinHongKongBorder,
  parseMaxHeight,
  buildPrivateCarparksPayload,
} from '../scripts/fetch-private-carparks.mjs';
import {
  ALL_SHEET_HEADERS,
  parseCustomSheetCsv,
  applyCustomRecords,
  extractStandaloneCustomCarparks,
} from '../src/api/customSheet.js';
import { dedupePrivateAgainstGov } from '../src/api/privateCarpark.js';
import { buildCarparkCardHtml } from '../src/ui/parkingCard.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('isWithinHongKongBorder accepts Hong Kong landmarks and rejects Shenzhen coordinates', () => {
  // HK landmarks: Central, Mong Kok, Fanling, Tuen Mun, Sai Kung
  assert.equal(isWithinHongKongBorder(22.2819, 114.1581), true);
  assert.equal(isWithinHongKongBorder(22.3186, 114.1694), true);
  assert.equal(isWithinHongKongBorder(22.4926, 114.1388), true);
  assert.equal(isWithinHongKongBorder(22.3908, 113.9725), true);
  assert.equal(isWithinHongKongBorder(22.3814, 114.2705), true);

  // Shenzhen: Futian, Luohu, Nanshan
  assert.equal(isWithinHongKongBorder(22.5431, 114.0579), false);
  assert.equal(isWithinHongKongBorder(22.5479, 114.1185), false);
  assert.equal(isWithinHongKongBorder(22.5333, 113.9304), false);
});

test('parseMaxHeight handles standard metric strings and rejects invalid values', () => {
  assert.equal(parseMaxHeight('2.1'), 2.1);
  assert.equal(parseMaxHeight('2.1 m'), 2.1);
  assert.equal(parseMaxHeight('2.15m'), 2.15);
  assert.equal(parseMaxHeight('1.9米'), 1.9);
  assert.equal(parseMaxHeight('0.5'), null);
  assert.equal(parseMaxHeight('none'), null);
  assert.equal(parseMaxHeight(''), null);
});

test('buildPrivateCarparksPayload filters noise, deduplicates vs gov and internal OSM entries', () => {
  const govCarparks = [
    { name: '希慎廣場停車場', latitude: 22.2798, longitude: 114.1837 },
    { name: '尖沙咀中心停車場', latitude: 22.2980, longitude: 114.1780 },
  ];

  const osmElements = [
    // Private access -> exclude
    { type: 'node', id: 1, lat: 22.28, lon: 114.18, tags: { name: '住客專用車場', access: 'private' } },
    // Bus depot -> exclude
    { type: 'way', id: 2, center: { lat: 22.32, lon: 114.17 }, tags: { name: '九巴車廠' } },
    // Shenzhen coords -> exclude
    { type: 'node', id: 3, lat: 22.545, lon: 114.06, tags: { name: '福田停車場' } },
    // Within 50m of gov -> exclude
    { type: 'node', id: 4, lat: 22.2799, lon: 114.1838, tags: { name: 'Hysan Lot' } },
    // Within 120m with overlapping name -> exclude
    { type: 'node', id: 5, lat: 22.2987, lon: 114.1780, tags: { name: '尖沙咀中心' } },
    // Valid private carpark (node + richer way within 45m) -> keep richer way only
    { type: 'node', id: 6, lat: 22.3189, lon: 114.1727, tags: { name: '朗豪坊對面停車場', operator: '威信停車場' } },
    {
      type: 'way',
      id: 7,
      center: { lat: 22.3190, lon: 114.1728 },
      tags: {
        name: '朗豪坊對面停車場',
        'name:en': 'Langham Opposite Car Park',
        operator: '威信停車場',
        parking: 'multi-storey',
        maxheight: '2.1 m',
        capacity: '180',
        charge: 'HKD 32/hour',
      },
    },
  ];

  const payload = buildPrivateCarparksPayload(osmElements, govCarparks, {
    now: new Date('2026-12-30T01:00:00Z'),
  });

  assert.equal(payload.source, 'OpenStreetMap');
  assert.equal(payload.updated_at, '2026-12-30T09:00:00+08:00');
  assert.equal(payload.count, 1);
  assert.equal(payload.carparks[0].id, 'osm_w7');
  assert.equal(payload.carparks[0].max_height, 2.1);
  assert.equal(payload.carparks[0].capacity, 180);
  assert.equal(payload.carparks[0].parking_type, 'multi-storey');
});

test('generated public/data/private-carparks.json is valid, compact, and inside Hong Kong', async () => {
  const raw = await readFile(path.join(ROOT, 'public/data/private-carparks.json'), 'utf8');
  const data = JSON.parse(raw);

  assert.equal(data.source, 'OpenStreetMap');
  assert.equal(data.count, data.carparks.length);
  assert.ok(data.count >= 50, `expected >=50 carparks, got ${data.count}`);
  assert.ok(Buffer.byteLength(raw, 'utf8') < 500 * 1024, 'private-carparks.json should stay compact (<500KB)');

  const seenIds = new Set();
  for (const c of data.carparks) {
    assert.ok(c.id && !seenIds.has(c.id), `duplicate or missing id: ${c.id}`);
    seenIds.add(c.id);
    assert.ok(c.name && c.name.trim().length > 0, `empty name on ${c.id}`);
    assert.equal(isWithinHongKongBorder(c.lat, c.lng), true, `out of HK border: ${c.name} (${c.lat},${c.lng})`);
  }
});

test('customSheet supports legacy 8-col CSV, new 13-col CSV, OSM override, and standalone private lots', () => {
  assert.equal(ALL_SHEET_HEADERS.length, 13);

  // Legacy 8-column backward compatibility
  const legacyCsv = [
    'park_id,match_name,hourly_weekday,hourly_weekend,day_night_park,mall_promo,notes,updated_at',
    'osm_w7,,$30/小時,$34/小時,,消費滿$300免1小時,測試覆蓋OSM,2026-12-30',
  ].join('\n');
  const legacyRows = parseCustomSheetCsv(legacyCsv);
  assert.equal(legacyRows.length, 1);
  assert.equal(legacyRows[0].lat, '');
  assert.equal(legacyRows[0].operator, '');

  const osmList = [
    {
      sourceType: 'osm',
      parkId: 'osm_w7',
      park_id: 'osm_w7',
      name: '信和廣場停車場',
      nameEn: 'Sino Plaza Car Park',
      lat: 22.28158,
      lng: 114.18263,
      heightLimits: [],
      privateCar: { hourlyCharges: [], dayNightParks: [], privileges: [] },
      vacancy: null,
    },
  ];
  const mergedOsm = applyCustomRecords(osmList, legacyRows);
  assert.equal(mergedOsm[0].customRecord?.hourly_weekday, '$30/小時');

  // New 13-column CSV with standalone private lot + invalid-coord row skipped
  const extendedCsv = [
    ALL_SHEET_HEADERS.join(','),
    'osm_w7,,$32/小時,,,,,,,',
    'my_lot_01,旺角私人露天場,"平日$24, 假日$28",$28,"夜泊$80",滿$200免1小時,只收八達通,2026-12-30,22.31898,114.17273,旺角登打士街,2.2,威信停車場',
    'bad_lot,無效座標場,,,,,,,99.9,200.0,外太空,2.0,未知',
  ].join('\r\n');

  const extRows = parseCustomSheetCsv(extendedCsv);
  assert.equal(extRows.length, 3);
  const standalone = extractStandaloneCustomCarparks(extRows, osmList);
  assert.equal(standalone.length, 1);
  assert.equal(standalone[0].sourceType, 'custom');
  assert.equal(standalone[0].parkId, 'my_lot_01');
  assert.equal(standalone[0].operator, '威信停車場');
  assert.deepEqual(standalone[0].heightLimits, [{ height: 2.2 }]);
});

test('dedupePrivateAgainstGov drops OSM entries within radius of gov carparks', () => {
  const gov = [{ lat: 22.28, lng: 114.18 }];
  const priv = [
    { id: 'near', lat: 22.2801, lng: 114.1801 },
    { id: 'far', lat: 22.2820, lng: 114.1820 },
  ];
  const filtered = dedupePrivateAgainstGov(gov, priv, 45);
  assert.deepEqual(filtered.map((x) => x.id), ['far']);
});

test('buildCarparkCardHtml renders OSM private carparks and standalone custom lots cleanly', () => {
  const osmHtml = buildCarparkCardHtml({
    sourceType: 'osm',
    parkId: 'osm_w7',
    name: '華懋世紀廣場停車場',
    nameEn: 'Chinachem Century Tower Car Park',
    displayAddress: '',
    operator: '威信停車場',
    parkingType: 'multi-storey',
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
  assert.match(osmHtml, /私營/);
  assert.match(osmHtml, /無即時空位/);
  assert.match(osmHtml, /威信停車場/);
  assert.match(osmHtml, /多層室內/);
  assert.match(osmHtml, /約 120 位/);
  assert.match(osmHtml, /HKD 30\/hour/);

  const customHtml = buildCarparkCardHtml({
    sourceType: 'custom',
    parkId: 'my_lot_01',
    name: '旺角私人露天場',
    displayAddress: '旺角登打士街',
    operator: '威信停車場',
    lat: 22.31898,
    lng: 114.17273,
    distanceMeters: 95,
    walkMinutes: 2,
    heightLimits: [{ height: 2.2 }],
    privateCar: { hourlyCharges: [], dayNightParks: [], privileges: [] },
    vacancy: null,
    customRecord: {
      hourly_weekday: '平日$24/小時',
      hourly_weekend: '假日$28/小時',
      day_night_park: '夜泊$80',
      mall_promo: '滿$200免1小時',
      notes: '只收八達通',
      updated_at: '2026-12-30',
    },
  });

  assert.match(customHtml, /🏢 私營車場/);
  assert.match(customHtml, /⭐ 個人最新記錄/);
  assert.match(customHtml, /🎁 商場泊車優惠/);
  assert.match(customHtml, /📝 備註：只收八達通/);
});
