const DAY_LABELS = {
  MON: '一',
  TUE: '二',
  WED: '三',
  THU: '四',
  FRI: '五',
  SAT: '六',
  SUN: '日',
  PH: '假',
};

const PAYMENT_LABELS = {
  octopus: '八達通',
  visa: 'Visa',
  master: 'Master',
  cash: '現金',
  alipay: '支付寶',
  unionpay: '銀聯',
  applepay: 'Apple Pay',
  wechat: '微信支付',
  fps: '轉數快',
};

const FACILITY_LABELS = {
  evCharger: 'EV充電',
  disabilities: '暢通易達',
  unloading: '上落貨區',
};

export function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Format carpark real-time vacancy entry into display text, tier, EV count, and timestamp.
 */
export function formatVacancy(vacancyObj, openingStatus) {
  if (openingStatus === 'CLOSED') {
    return {
      text: '已關閉',
      subLabel: '目前不開放',
      tier: 'full',
      isNumeric: false,
      sortValue: -2,
      evCount: null,
      disCount: null,
      lastUpdate: vacancyObj?.lastupdate || '',
    };
  }

  if (!vacancyObj) {
    return {
      text: '—',
      subLabel: '暫無資料',
      tier: 'unknown',
      isNumeric: false,
      sortValue: -1,
      evCount: null,
      disCount: null,
      lastUpdate: '',
    };
  }

  const vType = vacancyObj.vacancy_type;
  const rawVal = Number(vacancyObj.vacancy);
  const evRaw = vacancyObj.vacancyEV;
  const evCount = Number.isFinite(Number(evRaw)) && Number(evRaw) >= 0 ? Number(evRaw) : null;
  const disRaw = vacancyObj.vacancyDIS;
  const disCount = Number.isFinite(Number(disRaw)) && Number(disRaw) >= 0 ? Number(disRaw) : null;
  const lastUpdate = vacancyObj.lastupdate || '';

  if (vType === 'C') {
    return {
      text: '暫停',
      subLabel: '暫停開放',
      tier: 'full',
      isNumeric: false,
      sortValue: -2,
      evCount: null,
      disCount: null,
      lastUpdate,
    };
  }

  if (vType === 'B') {
    if (rawVal === 1) {
      return {
        text: '有位',
        subLabel: '未提供數目',
        tier: 'high',
        isNumeric: false,
        sortValue: 1,
        evCount,
        disCount,
        lastUpdate,
      };
    }
    if (rawVal === 0) {
      return {
        text: '已滿',
        subLabel: '私家車位',
        tier: 'full',
        isNumeric: false,
        sortValue: 0,
        evCount,
        disCount,
        lastUpdate,
      };
    }
    return {
      text: '—',
      subLabel: '暫無資料',
      tier: 'unknown',
      isNumeric: false,
      sortValue: -1,
      evCount,
      disCount,
      lastUpdate,
    };
  }

  // Type A (exact count) or fallback numeric
  if (!Number.isFinite(rawVal) || rawVal < 0) {
    return {
      text: '—',
      subLabel: '暫無資料',
      tier: 'unknown',
      isNumeric: false,
      sortValue: -1,
      evCount,
      disCount,
      lastUpdate,
    };
  }

  if (rawVal === 0) {
    return {
      text: '0',
      subLabel: '已滿',
      tier: 'full',
      isNumeric: true,
      sortValue: 0,
      evCount,
      disCount,
      lastUpdate,
    };
  }

  return {
    text: String(rawVal),
    subLabel: rawVal >= 10 ? '空位' : '空位緊張',
    tier: rawVal >= 10 ? 'high' : 'low',
    isNumeric: true,
    sortValue: rawVal,
    evCount,
    disCount,
    lastUpdate,
  };
}

export function formatHeightLimits(heightLimits) {
  if (!Array.isArray(heightLimits) || heightLimits.length === 0) {
    return '限高未提供';
  }
  const parts = heightLimits
    .filter((item) => item && Number.isFinite(Number(item.height)) && Number(item.height) > 0)
    .map((item) => {
      const h = Number(item.height).toFixed(2).replace(/\.00$/, '.0').replace(/(\.\d)0$/, '$1');
      const rawRemark = item.remark ? String(item.remark).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim() : '';
      const isShortUsefulRemark =
        rawRemark &&
        rawRemark.length <= 12 &&
        !/高度限制|height\s*limit|充電|charger|tesla/i.test(rawRemark);
      return isShortUsefulRemark ? `${h}m (${rawRemark})` : `${h}m`;
    });

  if (parts.length === 0) return '限高未提供';
  return `限高 ${parts.slice(0, 2).join(' / ')}`;
}

function summarizeWeekdays(weekdays, excludePublicHoliday) {
  if (!Array.isArray(weekdays) || weekdays.length === 0) return '';
  const hasAll =
    ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'].every((d) => weekdays.includes(d));
  let label = '';
  if (hasAll) {
    label = weekdays.includes('PH') ? '每日' : '一至日';
  } else if (
    ['MON', 'TUE', 'WED', 'THU', 'FRI'].every((d) => weekdays.includes(d)) &&
    weekdays.length === 5
  ) {
    label = '一至五';
  } else if (
    ['SAT', 'SUN'].every((d) => weekdays.includes(d)) &&
    !weekdays.includes('MON')
  ) {
    label = weekdays.includes('PH') ? '六日及假' : '六日';
  } else {
    label = weekdays.map((d) => DAY_LABELS[d] || d).join('');
  }
  if (excludePublicHoliday && !label.includes('假')) {
    label += '(假除外)';
  }
  return label;
}

function formatPriceRange(prices) {
  const valid = prices.filter((p) => Number.isFinite(p) && p >= 0);
  if (valid.length === 0) return '';
  const min = Math.min(...valid);
  const max = Math.max(...valid);
  return min === max ? `$${min}` : `$${min}–$${max}`;
}

export function formatHourlyCharges(hourlyCharges) {
  if (!Array.isArray(hourlyCharges) || hourlyCharges.length === 0) {
    return '';
  }

  const lines = [];
  const seen = new Set();

  for (const item of hourlyCharges) {
    if (!item || typeof item !== 'object') continue;
    const price = Number(item.price);
    const thresholdPrice = Array.isArray(item.usageThresholds)
      ? item.usageThresholds.map((t) => Number(t.price)).filter((n) => Number.isFinite(n))
      : [];
    const priceText = Number.isFinite(price)
      ? `$${price}/小時`
      : thresholdPrice.length > 0
        ? `${formatPriceRange(thresholdPrice)}/小時`
        : '';
    if (!priceText) continue;

    const days = summarizeWeekdays(item.weekdays, item.excludePublicHoliday);
    const period =
      item.periodStart && item.periodEnd && !(item.periodStart === '00:00' && (item.periodEnd === '24:00' || item.periodEnd === '00:00'))
        ? ` ${item.periodStart}–${item.periodEnd}`
        : '';
    const key = `${days}|${period}|${priceText}`;
    if (seen.has(key)) continue;
    seen.add(key);

    lines.push(`${days ? `${days} ` : ''}${priceText}${period}`);
  }

  if (lines.length === 0) return '';
  if (lines.length <= 2) return lines.join('；');

  // If many brackets, summarize overall price range cleanly
  const allPrices = [];
  for (const item of hourlyCharges) {
    const p = Number(item?.price);
    if (Number.isFinite(p)) allPrices.push(p);
  }
  const range = formatPriceRange(allPrices);
  return range ? `${range}/小時（分時段）` : lines.slice(0, 2).join('；');
}

export function formatDayNightParks(dayNightParks) {
  if (!Array.isArray(dayNightParks) || dayNightParks.length === 0) {
    return { day: '', night: '' };
  }

  const dayItems = [];
  const nightItems = [];

  for (const item of dayNightParks) {
    if (!item || typeof item !== 'object') continue;
    const price = Number(item.price);
    if (!Number.isFinite(price)) continue;

    const days = summarizeWeekdays(item.weekdays, item.excludePublicHoliday);
    const period =
      item.periodStart && item.periodEnd ? `(${item.periodStart}–${item.periodEnd})` : '';
    const entry = `${days ? `${days} ` : ''}$${price}${period}`;

    if (item.type === 'day-park') {
      if (!dayItems.includes(entry)) dayItems.push(entry);
    } else if (item.type === 'night-park') {
      if (!nightItems.includes(entry)) nightItems.push(entry);
    }
  }

  return {
    day: dayItems.slice(0, 2).join('；'),
    night: nightItems.slice(0, 2).join('；'),
  };
}

export function formatPrivileges(privileges) {
  if (!Array.isArray(privileges) || privileges.length === 0) return '';
  const texts = privileges
    .map((p) => (p?.description ? String(p.description).trim() : ''))
    .filter(Boolean);
  if (texts.length === 0) return '';
  const combined = texts[0];
  return combined.length > 140 ? `${combined.slice(0, 140)}…` : combined;
}

export function formatPaymentMethod(code) {
  return PAYMENT_LABELS[code] || code;
}

export function formatFacility(code) {
  return FACILITY_LABELS[code] || code;
}

export function formatUpdateTime(tsString) {
  if (!tsString) return '';
  const match = String(tsString).match(/(\d{2}:\d{2})(?::\d{2})?/);
  if (!match) return '';
  return match[1];
}

const METER_OPERATING_PERIODS = {
  A: '一至六 08:00–24:00（日及假免費）',
  B: '一至六 08:00–20:00（日及假免費）',
  D: '一至六 08:00–24:00；日及假 10:00–22:00',
  E: '每日 07:00–20:00',
  F: '每日 08:00–21:00',
  G: '每日 07:00–19:00',
  H: '每日 08:00–20:00',
  J: '每日 08:00–24:00',
  N: '每日 19:00–24:00',
  P: '一至六 08:00–20:00（週日不准泊車）',
  Q: '一至六 08:00–20:00；日及假 10:00–22:00',
  S: '一至五 17:00–24:00（08–17不准泊）；六 08–24；日假 10–22',
  T: '一至五 17:30–24:00；六 08–24；日假 10–22',
};

/**
 * Translate official TD OperatingPeriod code (including 3A/4J/7J/5T variants) to Traditional Chinese.
 */
export function formatMeterOperatingPeriod(code) {
  const raw = String(code || '').trim().toUpperCase();
  if (!raw) return '以現場咪錶指示為準';
  if (METER_OPERATING_PERIODS[raw]) return METER_OPERATING_PERIODS[raw];
  const baseLetter = raw.replace(/^\d+/, '');
  if (METER_OPERATING_PERIODS[baseLetter]) return METER_OPERATING_PERIODS[baseLetter];
  return `時段 ${raw}（以現場指示為準）`;
}

/**
 * Format meter rate such as "$4 / 15分鐘（$16/小時）".
 */
export function formatMeterRate(timeUnit, paymentUnit) {
  const mins = Number(timeUnit);
  const price = Number(paymentUnit);
  if (!Number.isFinite(mins) || mins <= 0 || !Number.isFinite(price) || price <= 0) {
    return '收費未提供';
  }
  const priceStr = Number.isInteger(price) ? String(price) : price.toFixed(2).replace(/\.?0+$/, '');
  const perHour = (price * 60) / mins;
  const perHourStr = Number.isInteger(perHour) ? String(perHour) : perHour.toFixed(1).replace(/\.0$/, '');
  return `$${priceStr} / ${mins}分鐘（$${perHourStr}/小時）`;
}

/**
 * Format longest parking period (minutes) into readable Traditional Chinese.
 */
export function formatMeterLpp(lppMinutes) {
  const mins = Number(lppMinutes);
  if (!Number.isFinite(mins) || mins <= 0) return '未提供';
  if (mins < 60) return `${mins} 分鐘`;
  if (mins % 60 === 0) return `${mins / 60} 小時`;
  const hrs = Math.floor(mins / 60);
  const rem = mins % 60;
  return `${hrs} 小時 ${rem} 分鐘`;
}

/**
 * Format grouped road-side meter vacancy badge and sorting score.
 */
export function formatMeterVacancy(meter) {
  const total = Number(meter?.total_count ?? meter?.totalCount) || 0;
  const active = Number(meter?.active_count ?? meter?.activeCount);
  const vacant = Number(meter?.vacant_count ?? meter?.vacantCount) || 0;
  const hasActiveInfo = Number.isFinite(active);

  if (hasActiveInfo && active === 0) {
    return {
      text: '—',
      subLabel: '暫停使用',
      tier: 'unknown',
      sortValue: -1,
    };
  }

  const denom = total || (hasActiveInfo ? active : 0);
  if (vacant <= 0) {
    return {
      text: `0 / ${denom}`,
      subLabel: '已滿',
      tier: 'full',
      sortValue: 0,
    };
  }

  return {
    text: `${vacant} / ${denom}`,
    subLabel: vacant >= 3 ? '空位' : '少量空位',
    tier: vacant >= 3 ? 'high' : 'low',
    sortValue: vacant,
  };
}

/**
 * Format ISO snapshot string (e.g. 2026-12-30T01:05:12+08:00) into compact "HH:mm" or "MM/DD HH:mm".
 */
export function formatSnapshotTimestamp(isoString, { includeDate = false } = {}) {
  const raw = String(isoString || '').trim();
  const match = raw.match(/^\d{4}-(\d{2})-(\d{2})[T\s](\d{2}:\d{2})/);
  if (!match) return '';
  return includeDate ? `${match[1]}/${match[2]} ${match[3]}` : match[3];
}
