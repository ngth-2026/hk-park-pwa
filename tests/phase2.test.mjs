import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  parseCsvLine,
  normalizeTdTimestamp,
  buildMetersPayload,
} from '../scripts/fetch-meters.mjs';
import {
  formatMeterOperatingPeriod,
  formatMeterRate,
  formatMeterLpp,
  formatMeterVacancy,
  formatSnapshotTimestamp,
} from '../src/utils/format.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('parseCsvLine handles quoted commas, escaped quotes, and trimming', () => {
  const cols = parseCsvLine('101,"旺角, ""西區""",A,15,4.00');
  assert.deepEqual(cols, ['101', '旺角, "西區"', 'A', '15', '4.00']);
});

test('normalizeTdTimestamp parses 12-hour HKT timestamps cleanly', () => {
  assert.equal(normalizeTdTimestamp('12/29/2026 09:52:43 PM'), '2026-12-29 21:52');
  assert.equal(normalizeTdTimestamp('12/30/2026 12:05:00 AM'), '2026-12-30 00:05');
  assert.equal(normalizeTdTimestamp('12/30/2026 12:30:00 PM'), '2026-12-30 12:30');
  assert.equal(normalizeTdTimestamp('invalid'), '');
});

test('buildMetersPayload filters test poles, lowercase a, NU meters, and splits >150m clusters', () => {
  const spaceCsv = [
    '\uFEFF2026-12-29',
    ',,,,,,,,,,,,,,,,,,,,,,,',
    'PoleId,ParkingSpaceId,Region,Region_tc,Region_sc,District,District_tc,District_sc,SubDistrict,SubDistrict_tc,SubDistrict_sc,Street,Street_tc,Street_sc,SectionOfStreet,SectionOfStreet_tc,SectionOfStreet_sc,Latitude,Longitude,VehicleType,LPP,OperatingPeriod,TimeUnit,PaymentUnit',
    // Valid A spaces close together -> same cluster
    '100,100A,KLN,九龍,九龙,YTM,油尖旺,油尖旺,MK,旺角,旺角,CANTON RD,廣東道,广东道,SOY ST,豉油街,豉油街,22.31700,114.16800,A,120,D,15,4.00',
    '100,100B,KLN,九龍,九龙,YTM,油尖旺,油尖旺,MK,旺角,旺角,CANTON RD,廣東道,广东道,SOY ST,豉油街,豉油街,22.31705,114.16805,a,120,D,15,4.00',
    // Same street/section > 300m away -> must split into second cluster
    '101,101A,KLN,九龍,九龙,YTM,油尖旺,油尖旺,MK,旺角,旺角,CANTON RD,廣東道,广东道,SOY ST,豉油街,豉油街,22.32050,114.16800,A,120,D,15,4.00',
    // NU meter (should NOT count as vacant even if status V)
    '102,102A,KLN,九龍,九龙,YTM,油尖旺,油尖旺,MK,旺角,旺角,CANTON RD,廣東道,广东道,SOY ST,豉油街,豉油街,22.31708,114.16802,A,120,D,15,4.00',
    // Test pole > 90000 -> excluded
    '90001,90001A,KLN,九龍,九龙,YTM,油尖旺,油尖旺,MK,旺角,旺角,TEST RD,測試道,测试道,TEST,測試,测试,22.31700,114.16800,A,120,D,15,4.00',
    // Coach (C) -> excluded
    '103,103A,KLN,九龍,九龙,YTM,油尖旺,油尖旺,MK,旺角,旺角,CANTON RD,廣東道,广东道,SOY ST,豉油街,豉油街,22.31700,114.16800,C,120,D,15,4.00',
    // Blank street fallback
    '200,200A,NT,新界,新界,SK,西貢,西贡,SKT,西貢市,西贡市,,,,,,,22.38100,114.27300,A,60,Q,15,4.00',
  ].join('\n');

  const occCsv = [
    'ParkingSpaceId,ParkingMeterStatus,OccupancyStatus,OccupancyDateChanged',
    '100A,N,V,12/29/2026 09:00:00 PM',
    '100B,N,O,12/29/2026 09:10:00 PM',
    '101A,N,V,12/29/2026 09:15:00 PM',
    '102A,NU,V,12/29/2026 08:00:00 PM',
    '200A,N,O,12/29/2026 09:20:00 PM',
  ].join('\n');

  const payload = buildMetersPayload(spaceCsv, occCsv, { now: new Date('2026-12-29T17:00:00Z') });
  assert.equal(payload.source_date, '2026-12-29');
  assert.equal(payload.updated_at, '2026-12-30T01:00:00+08:00');
  assert.equal(payload.total_spaces, 5);
  assert.equal(payload.total_active, 4);
  assert.equal(payload.total_vacant, 2);
  assert.equal(payload.group_count, 3);

  const cantonClusters = payload.groups.filter((g) => g.street === '廣東道');
  assert.equal(cantonClusters.length, 2);
  const bigCluster = cantonClusters.find((g) => g.total_count === 3);
  assert.equal(bigCluster.vacant_count, 1);
  assert.equal(bigCluster.nu_count, 1);
  assert.equal(bigCluster.active_count, 2);

  const fallbackGroup = payload.groups.find((g) => g.district === '西貢');
  assert.ok(fallbackGroup.street.length > 0);
  assert.match(fallbackGroup.section, /200/);
});

test('meter formatters output accurate Traditional Chinese strings', () => {
  assert.equal(formatMeterOperatingPeriod('D'), '一至六 08:00–24:00；日及假 10:00–22:00');
  assert.equal(formatMeterOperatingPeriod('3D'), '一至六 08:00–24:00；日及假 10:00–22:00');
  assert.equal(formatMeterOperatingPeriod('7J'), '每日 08:00–24:00');
  assert.equal(formatMeterRate(15, 4), '$4 / 15分鐘（$16/小時）');
  assert.equal(formatMeterRate(30, 4), '$4 / 30分鐘（$8/小時）');
  assert.equal(formatMeterLpp(30), '30 分鐘');
  assert.equal(formatMeterLpp(120), '2 小時');
  assert.equal(formatSnapshotTimestamp('2026-12-30T01:05:07+08:00'), '01:05');
  assert.equal(formatSnapshotTimestamp('2026-12-30T01:05:07+08:00', { includeDate: true }), '12/30 01:05');

  assert.equal(formatMeterVacancy({ vacant_count: 3, total_count: 8, active_count: 8 }).tier, 'high');
  assert.equal(formatMeterVacancy({ vacant_count: 1, total_count: 4, active_count: 4 }).tier, 'low');
  assert.equal(formatMeterVacancy({ vacant_count: 0, total_count: 4, active_count: 4 }).tier, 'full');
  assert.equal(formatMeterVacancy({ vacant_count: 0, total_count: 2, active_count: 0 }).subLabel, '暫停使用');
});

test('generated public/data/meters.json is valid and compact', async () => {
  const raw = await readFile(path.join(ROOT, 'public/data/meters.json'), 'utf8');
  assert.ok(Buffer.byteLength(raw, 'utf8') < 1.5 * 1024 * 1024, 'meters.json exceeds 1.5 MB');
  const data = JSON.parse(raw);
  assert.ok(data.updated_at, 'missing updated_at');
  assert.ok(data.groups.length > 500, `unexpectedly few groups: ${data.groups.length}`);
  assert.equal(data.group_count, data.groups.length);
  for (const g of data.groups) {
    assert.ok(g.lat >= 22.13 && g.lat <= 22.58, `invalid lat: ${g.lat}`);
    assert.ok(g.lng >= 113.82 && g.lng <= 114.45, `invalid lng: ${g.lng}`);
    assert.ok(g.vacant_count <= g.total_count, `vacant > total for ${g.id}`);
    assert.ok(g.street && g.street.length > 0, `empty street for ${g.id}`);
  }
});
