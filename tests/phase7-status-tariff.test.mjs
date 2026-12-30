import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  formatOpeningStatus,
  formatVacancy,
  formatHourlyChargeDetails,
  formatDayNightParks,
} from '../src/utils/format.js';
import { normalizeGovOpeningStatus } from '../scripts/merge-carparks.mjs';
import { buildCarparkCardHtml } from '../src/ui/parkingCard.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('formatOpeningStatus and normalizeGovOpeningStatus avoid false CLOSED labels', () => {
  assert.equal(formatOpeningStatus('CLOSED', { vacancy_type: 'A', vacancy: 99 }).label, '🟢 開放中');
  assert.equal(formatOpeningStatus('CLOSED', { vacancy_type: 'B', vacancy: 1 }).label, '🟢 開放中');
  assert.equal(formatOpeningStatus('CLOSED', { vacancy_type: 'A', vacancy: 0 }).label, '🟢 開放中');
  assert.equal(formatOpeningStatus('OPEN', { vacancy_type: 'C', vacancy: 0 }).label, '🔴 暫停開放／關閉');
  assert.equal(formatOpeningStatus('CLOSED', null).label, '🔴 暫停開放／關閉');
  assert.equal(formatOpeningStatus('OPEN', null).label, '🟢 開放中');
  assert.equal(formatOpeningStatus('', null).label, '⚪ 狀態未知（請以現場為準）');
  assert.equal(formatOpeningStatus(null, null).label, '⚪ 狀態未知（請以現場為準）');
  assert.equal(formatOpeningStatus(undefined, null).label, '⚪ 狀態未知（請以現場為準）');
  assert.equal(
    formatOpeningStatus('OPEN', null, { isPrivate: true }).label,
    '⚪ 狀態未知（請以現場為準）'
  );

  // Merge normalization
  assert.equal(
    normalizeGovOpeningStatus('CLOSED', undefined, { vacancy_type: 'A', vacancy: 33 }),
    'OPEN'
  );
  assert.equal(
    normalizeGovOpeningStatus('OPEN', undefined, { vacancy_type: 'C', vacancy: 0 }),
    'CLOSED'
  );
  assert.equal(
    normalizeGovOpeningStatus('CLOSED', undefined, { vacancy_type: 'A', vacancy: -1 }),
    ''
  );
  assert.equal(
    normalizeGovOpeningStatus('CLOSED', [{ periodStart: '00:00', periodEnd: '24:00' }], null),
    'CLOSED'
  );
});

test('formatVacancy distinguishes live count, full (0), unknown (-1/null), and suspended (Type C)', () => {
  const pos = formatVacancy({ vacancy_type: 'A', vacancy: 12 }, 'CLOSED');
  assert.equal(pos.text, '12');
  assert.equal(pos.tier, 'high');

  const zero = formatVacancy({ vacancy_type: 'A', vacancy: 0 }, 'CLOSED');
  assert.equal(zero.text, '0');
  assert.equal(zero.subLabel, '已滿');
  assert.notEqual(zero.subLabel, '已關閉');

  const neg = formatVacancy({ vacancy_type: 'A', vacancy: -1 }, 'CLOSED');
  assert.equal(neg.text, '—');
  assert.equal(neg.subLabel, '無實時空位數據');

  const missing = formatVacancy(null, 'CLOSED');
  assert.equal(missing.text, '—');
  assert.equal(missing.subLabel, '無實時空位數據');

  const typeBUnk = formatVacancy({ vacancy_type: 'B', vacancy: -1 }, 'OPEN');
  assert.equal(typeBUnk.subLabel, '無實時空位數據');

  const typeC = formatVacancy({ vacancy_type: 'C', vacancy: 0 }, 'OPEN');
  assert.equal(typeC.text, '暫停');
  assert.equal(typeC.subLabel, '暫停開放');
});

test('formatHourlyChargeDetails and formatDayNightParks parse real HK gov API tariff structures', () => {
  // Manhattan Place: usageMinimum: 0.5 + short remark
  const mp = formatHourlyChargeDetails([
    {
      weekdays: ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN', 'PH'],
      periodStart: '00:00',
      periodEnd: '24:00',
      usageMinimum: 0.5,
      price: 20,
      remark: '最低消費 HK$ 20 ，首一小時 HK$ 20 (不足一小時當一小時計) 、之後以每半小時計，每半小時HK$ 10',
    },
  ]);
  assert.match(mp.lines[0], /每日 \$20\/小時（每半小時計）/);
  assert.equal(mp.shortRemarks.length, 1);

  // Hong Ning Road Park: usageThresholds differing from base price
  const hnr = formatHourlyChargeDetails([
    {
      weekdays: ['MON', 'TUE', 'WED', 'THU', 'FRI'],
      periodStart: '00:00',
      periodEnd: '00:00',
      price: 18,
      usageThresholds: [{ hours: 2, price: 12 }],
      remark: '星期一至五 首2小時 07:00 – 23:00 每半小時$6 , 首2小時以後 每半小時$9',
    },
  ]);
  assert.match(hnr.lines[0], /一至五 首2小時 \$12\/小時，其後 \$18\/小時/);

  // Yau Tong Yan Yue Wai: 4-bracket split MUST preserve all 4 brackets
  const yt = formatHourlyChargeDetails([
    { weekdays: ['MON', 'TUE', 'WED', 'THU', 'FRI'], excludePublicHoliday: true, periodStart: '17:00', periodEnd: '23:00', price: 22 },
    { weekdays: ['MON', 'TUE', 'WED', 'THU', 'FRI'], excludePublicHoliday: true, periodStart: '23:00', periodEnd: '17:00', price: 15 },
    { weekdays: ['SAT', 'SUN', 'PH'], periodStart: '17:00', periodEnd: '23:00', price: 25 },
    { weekdays: ['SAT', 'SUN', 'PH'], periodStart: '23:00', periodEnd: '17:00', price: 20 },
  ]);
  assert.equal(yt.lines.length, 4);

  // One Sky Parc: 24-hours-park
  const dn = formatDayNightParks([
    { weekdays: ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'], excludePublicHoliday: true, type: '24-hours-park', periodStart: '00:00', periodEnd: '24:00', price: 140 },
    { weekdays: ['SUN', 'PH'], type: '24-hours-park', periodStart: '00:00', periodEnd: '24:00', price: 80 },
  ]);
  assert.match(dn.fullDay, /一至六\(假除外\) \$140/);
  assert.match(dn.fullDay, /日假 \$80/);
  assert.doesNotMatch(dn.fullDay, /00:00–24:00/);

  // Manulife Plaza: verbose legal remark goes to detailRemarks (collapsed)
  const mpLegal = formatHourlyChargeDetails([
    {
      weekdays: ['MON', 'TUE', 'WED', 'THU', 'FRI'],
      excludePublicHoliday: true,
      periodStart: '00:00',
      periodEnd: '24:00',
      price: 27,
      remark: '條款及細則: 1) 由早上八時至晚上八時正 (星期一至五, 公眾假期除外)，私家車日泊收費為HK$200。2) 按當時累計時租或日泊 (如：HK$200) 收費，兩者以較低者為準。',
    },
  ]);
  assert.equal(mpLegal.shortRemarks.length, 0);
  assert.equal(mpLegal.detailRemarks.length, 1);
});

test('regenerated carparks_merged.json eliminates false CLOSED on major malls and preserves tariffs', async () => {
  const data = JSON.parse(await readFile(path.join(ROOT, 'public/data/carparks_merged.json'), 'utf8'));

  const osmEntries = data.carparks.filter((c) => c.source === 'osm_private');
  assert.ok(osmEntries.length >= 50);
  assert.equal(osmEntries.filter((c) => c.opening_status === 'CLOSED').length, 0);
  assert.equal(osmEntries.filter((c) => c.opening_status === 'OPEN').length, 0);

  const govClosed = data.carparks.filter((c) => c.source === 'gov_api' && c.opening_status === 'CLOSED');
  assert.ok(govClosed.length <= 20, `expected <=20 genuinely closed gov carparks, got ${govClosed.length}`);

  // Major TKO / Kwun Tong malls must NOT be CLOSED
  for (const name of ['apm 停車場', '東港城商場', '將軍澳中心(商場)停車場', '創紀之城1期', '創紀之城 2 & 3期', '創紀之城6期']) {
    const found = data.carparks.find((c) => c.name === name);
    assert.ok(found, `missing ${name}`);
    assert.notEqual(found.opening_status, 'CLOSED', `${name} must not be marked CLOSED`);
  }

  // Official tariffs present & rendered cleanly
  const byName = (n) => data.carparks.find((c) => c.name === n);
  const landmark = byName('Landmark East 停車場');
  assert.ok(landmark);
  const lmHtml = buildCarparkCardHtml({
    ...landmark,
    parkId: landmark.park_id,
    displayAddress: landmark.address,
    openingStatus: landmark.opening_status,
    privateCar: landmark.private_car,
    heightLimits: landmark.height_limits,
    distanceMeters: 312,
    walkMinutes: 4,
    vacancy: null,
  });
  assert.match(lmHtml, /🟢 開放中/);
  assert.match(lmHtml, /\$14\/小時/);
  assert.match(lmHtml, /無實時空位數據/);

  const osp = byName('One Sky Parc (威信停車場)');
  assert.ok(osp);
  const ospHtml = buildCarparkCardHtml({
    ...osp,
    parkId: osp.park_id,
    displayAddress: osp.address,
    openingStatus: osp.opening_status,
    privateCar: osp.private_car,
    heightLimits: osp.height_limits,
    distanceMeters: 322,
    walkMinutes: 5,
    vacancy: null,
  });
  assert.match(ospHtml, /\$24\/小時/);
  assert.match(ospHtml, /24小時泊/);
  assert.match(ospHtml, /\$140/);
  assert.match(ospHtml, /\$80/);

  // No official tariff fallback + dual quick links preserved
  const priv = osmEntries[0];
  const privHtml = buildCarparkCardHtml({
    ...priv,
    parkId: priv.park_id,
    displayAddress: priv.address,
    openingStatus: priv.opening_status,
    privateCar: priv.private_car,
    heightLimits: priv.height_limits,
    distanceMeters: 100,
    walkMinutes: 2,
    vacancy: null,
  });
  assert.match(privHtml, /⚪ 狀態未知（請以現場為準）/);
  assert.match(privHtml, /官方未提供收費（私營場）/);
  assert.match(privHtml, /🔍 Google 查優惠/);
  assert.match(privHtml, /🅿️ 查 Parking L \/ 泊邊好/);
});
