import test from 'node:test';
import assert from 'node:assert/strict';

import { hk80ToWgs84, haversineMeters, estimateWalk, formatDistance } from '../src/utils/geo.js';
import {
  buildDriveNavUrl,
  buildWalkNavUrl,
  buildPromoSearchUrl,
  buildParkingLSearchUrl,
} from '../src/utils/navLinks.js';
import {
  formatVacancy,
  formatHeightLimits,
  formatHourlyCharges,
  formatDayNightParks,
  escapeHtml,
} from '../src/utils/format.js';

test('hk80ToWgs84 converts known HK Lands Dept coordinates within 0.0002 deg', () => {
  // Trend Plaza South Wing (ALS ground truth: 22.39227, 113.97583)
  const tp = hk80ToWgs84(815565, 828127);
  assert.ok(Math.abs(tp.lat - 22.39227) < 0.0002, `lat diff too large: ${tp.lat}`);
  assert.ok(Math.abs(tp.lng - 113.97583) < 0.0002, `lng diff too large: ${tp.lng}`);

  // IFC (ALS ground truth: 22.28475, 114.15801..114.15810)
  const ifc = hk80ToWgs84(834325, 816207);
  assert.ok(Math.abs(ifc.lat - 22.28475) < 0.0002, `lat diff too large: ${ifc.lat}`);
  assert.ok(Math.abs(ifc.lng - 114.15801) < 0.0002, `lng diff too large: ${ifc.lng}`);
});

test('haversineMeters and estimateWalk compute accurate HK distances and walk minutes', () => {
  // Same point
  assert.equal(haversineMeters(22.28475, 114.1581, 22.28475, 114.1581), 0);
  // Roughly ~200-350m in Central
  const d = haversineMeters(22.28475, 114.1581, 22.2825, 114.1581);
  assert.ok(d > 240 && d < 260, `unexpected distance: ${d}`);
  const walk = estimateWalk(250);
  assert.equal(walk.walkMeters, 325);
  assert.equal(walk.walkMinutes, 4);
  assert.equal(formatDistance(450), '450m');
  assert.equal(formatDistance(1234), '1.23km');
});

test('navLinks generate exact Google Maps Universal Links and cross-platform search URLs', () => {
  assert.equal(
    buildDriveNavUrl(22.27829, 114.18236),
    'https://www.google.com/maps/dir/?api=1&destination=22.27829,114.18236&travelmode=driving'
  );
  assert.equal(
    buildWalkNavUrl(22.279, 114.183, 22.27829, 114.18236),
    'https://www.google.com/maps/dir/?api=1&origin=22.279,114.183&destination=22.27829,114.18236&travelmode=walking'
  );
  assert.equal(
    buildPromoSearchUrl('時代廣場停車場'),
    `https://www.google.com/search?q=${encodeURIComponent('時代廣場停車場 泊車優惠 時租')}`
  );
  assert.equal(
    buildParkingLSearchUrl('時代廣場停車場'),
    `https://www.google.com/search?q=${encodeURIComponent('site:parkingl.com OR site:parkbin.hk 時代廣場停車場')}`
  );
});

test('formatVacancy handles Type A, B, C, CLOSED, and unknown states', () => {
  const highA = formatVacancy({ vacancy_type: 'A', vacancy: 42, vacancyEV: 3, lastupdate: '2026-12-29 22:30:00' }, 'OPEN');
  assert.equal(highA.text, '42');
  assert.equal(highA.tier, 'high');
  assert.equal(highA.evCount, 3);

  const lowA = formatVacancy({ vacancy_type: 'A', vacancy: 5 }, 'OPEN');
  assert.equal(lowA.text, '5');
  assert.equal(lowA.tier, 'low');

  const fullA = formatVacancy({ vacancy_type: 'A', vacancy: 0 }, 'OPEN');
  assert.equal(fullA.text, '0');
  assert.equal(fullA.tier, 'full');

  const unkA = formatVacancy({ vacancy_type: 'A', vacancy: -1 }, 'OPEN');
  assert.equal(unkA.text, '—');
  assert.equal(unkA.tier, 'unknown');

  assert.equal(formatVacancy({ vacancy_type: 'B', vacancy: 1 }, 'OPEN').text, '有位');
  assert.equal(formatVacancy({ vacancy_type: 'B', vacancy: 0 }, 'OPEN').text, '已滿');
  assert.equal(formatVacancy({ vacancy_type: 'B', vacancy: -1 }, 'OPEN').tier, 'unknown');

  assert.equal(formatVacancy({ vacancy_type: 'C', vacancy: 0 }, 'OPEN').text, '暫停');
  assert.equal(formatVacancy({ vacancy_type: 'A', vacancy: 10 }, 'CLOSED').text, '已關閉');
});

test('formatHeightLimits, formatHourlyCharges, formatDayNightParks, and escapeHtml', () => {
  assert.equal(formatHeightLimits([{ height: 2 }]), '限高 2.0m');
  assert.equal(formatHeightLimits([{ height: 1.75, remark: '私家車' }]), '限高 1.75m (私家車)');
  assert.equal(
    formatHeightLimits([
      {
        height: 2.4,
        remark: '高度限制: 高度限制2.4米\n40個Tesla 中速電動車充電站已投入服務。<br>詳情見場內告示。',
      },
    ]),
    '限高 2.4m'
  );
  assert.equal(formatHeightLimits([]), '限高未提供');

  const hc = formatHourlyCharges([
    {
      weekdays: ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN', 'PH'],
      periodStart: '00:00',
      periodEnd: '24:00',
      price: 22,
    },
  ]);
  assert.match(hc, /每日 \$22\/小時/);

  const dn = formatDayNightParks([
    {
      weekdays: ['MON', 'TUE', 'WED', 'THU', 'FRI'],
      type: 'day-park',
      price: 180,
      periodStart: '08:00',
      periodEnd: '18:00',
    },
    {
      weekdays: ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN', 'PH'],
      type: 'night-park',
      price: 60,
      periodStart: '23:00',
      periodEnd: '07:00',
    },
  ]);
  assert.match(dn.day, /一至五 \$180\(08:00–18:00\)/);
  assert.match(dn.night, /每日 \$60\(23:00–07:00\)/);

  assert.equal(escapeHtml('<script>"x"&\'y\''), '&lt;script&gt;&quot;x&quot;&amp;&#39;y&#39;');
});
