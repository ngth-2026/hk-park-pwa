import {
  escapeHtml,
  formatOpeningStatus,
  formatVacancy,
  formatHeightLimits,
  formatHourlyChargeDetails,
  formatDayNightParks,
  formatPrivileges,
  formatPaymentMethod,
  formatFacility,
  formatUpdateTime,
} from '../utils/format.js';
import { formatDistance } from '../utils/geo.js';
import { buildPromoSearchUrl, buildParkingLSearchUrl } from '../utils/navLinks.js';
import { formatOperatorRuleBadge } from '../api/operatorRules.js';

const PARKING_TYPE_LABELS = {
  'multi-storey': '多層室內',
  underground: '地庫室內',
  indoor: '室內',
  surface: '露天',
  rooftop: '天台',
};

export function isPrivateCarpark(park) {
  return (
    park?.source === 'osm_private' ||
    park?.source === 'custom' ||
    park?.sourceType === 'osm' ||
    park?.sourceType === 'custom'
  );
}

export function buildCarparkCardHtml(park, { isSelected = false } = {}) {
  const isPrivate = isPrivateCarpark(park);
  const openStatus = formatOpeningStatus(park.openingStatus, park.vacancy, { isPrivate });
  const vac = isPrivate
    ? {
        text: '私營場',
        subLabel: '無實時空位數據',
        tier: 'unknown',
        isNumeric: false,
        evCount: null,
        lastUpdate: '',
      }
    : formatVacancy(park.vacancy, park.openingStatus);

  const isCompactVacLabel = isPrivate || vac.subLabel === '無實時空位數據';
  const hasKnownHeight = Array.isArray(park.heightLimits) && park.heightLimits.length > 0;
  const heightText = formatHeightLimits(park.heightLimits);

  const hourlyDetails = formatHourlyChargeDetails(park.privateCar?.hourlyCharges);
  const govHourly = hourlyDetails.lines.join('\n');
  const dayNightDetails = formatDayNightParks(park.privateCar?.dayNightParks);
  const { day: govDay, night: govNight, fullDay: govFullDay } = dayNightDetails;
  const govPrivileges = formatPrivileges(park.privateCar?.privileges);

  const inlineRemarks = [
    ...new Set([...hourlyDetails.shortRemarks, ...dayNightDetails.shortRemarks]),
  ].slice(0, 2);
  const collapsedRemarks = [
    ...new Set([...hourlyDetails.detailRemarks, ...dayNightDetails.detailRemarks]),
  ];

  const updatedTime = formatUpdateTime(vac.lastUpdate);
  const promoUrl = buildPromoSearchUrl(park.name);
  const parkingLUrl = buildParkingLSearchUrl(park.name);
  const itemKey = park.itemKey || `carpark:${park.parkId}`;

  const custom = park.customRecord || null;
  const opRule = !custom && park.operatorRule ? park.operatorRule : null;
  const opBadgeLabel = opRule
    ? formatOperatorRuleBadge(opRule.operator_name || opRule.operator_id)
    : '';
  const opSummaryPreview = opRule
    ? opRule.promo_and_ev_rules || opRule.general_rates || opRule.tips || ''
    : '';
  const hasAnyOpRuleBody = Boolean(
    opRule && (opRule.general_rates || opRule.promo_and_ev_rules || opRule.tips || opRule.updated_at)
  );

  const hasCustomHourly = Boolean(custom?.hourly_weekday || custom?.hourly_weekend);
  const hasCustomDayNight = Boolean(custom?.day_night_park);
  const hasCustomPromo = Boolean(custom?.mall_promo);
  const hasCustomNotes = Boolean(custom?.notes);
  const hasCustomUpdated = Boolean(custom?.updated_at);

  const govRefParts = [];
  if (!isPrivate) {
    if (hasCustomHourly && govHourly) govRefParts.push(`時租：${govHourly.replace(/\n/g, '；')}`);
    if (hasCustomDayNight && govDay) govRefParts.push(`日泊：${govDay.replace(/\n/g, '；')}`);
    if (hasCustomDayNight && govNight) govRefParts.push(`夜泊：${govNight.replace(/\n/g, '；')}`);
    if (hasCustomDayNight && govFullDay) govRefParts.push(`24小時泊：${govFullDay.replace(/\n/g, '；')}`);
    if (hasCustomPromo && govPrivileges) govRefParts.push(`優惠：${govPrivileges}`);
  }

  const hasAnyGovShownInline =
    (!hasCustomHourly && Boolean(govHourly)) ||
    (!hasCustomDayNight && Boolean(govDay || govNight || govFullDay)) ||
    (!hasCustomPromo && Boolean(govPrivileges)) ||
    (!hasCustomHourly && !hasCustomDayNight && (inlineRemarks.length > 0 || collapsedRemarks.length > 0));

  const hasOsmMetaInfo =
    !hasCustomHourly && Boolean(park.osmCharge || park.osmOpeningHours);

  const hasAnyCustomShown =
    hasCustomHourly || hasCustomDayNight || hasCustomPromo || hasCustomNotes || hasCustomUpdated;

  const hasAnyOfficialOrCustomTariff =
    hasAnyCustomShown || hasAnyGovShownInline || govRefParts.length > 0 || hasOsmMetaInfo;

  const hasTariffBlock = hasAnyOfficialOrCustomTariff || hasAnyOpRuleBody;

  const facilityTags = (park.facilities || [])
    .slice(0, 2)
    .map((code) => {
      const isEv = code === 'evCharger';
      const label =
        isEv && vac.evCount !== null ? `EV充電 (${vac.evCount}空位)` : formatFacility(code);
      return `<span class="meta-tag ${isEv ? 'is-ev' : ''}">${escapeHtml(label)}</span>`;
    })
    .join('');

  const paymentTags = (park.paymentMethods || [])
    .slice(0, 3)
    .map((code) => `<span class="meta-tag">${escapeHtml(formatPaymentMethod(code))}</span>`)
    .join('');

  const extraMetaTags = [];
  if (park.operator) extraMetaTags.push(`<span class="meta-tag">${escapeHtml(park.operator)}</span>`);
  if (park.parkingType && PARKING_TYPE_LABELS[park.parkingType]) {
    extraMetaTags.push(`<span class="meta-tag">${escapeHtml(PARKING_TYPE_LABELS[park.parkingType])}</span>`);
  }
  if (park.fee === 'yes') {
    extraMetaTags.push('<span class="meta-tag">收費</span>');
  } else if (park.fee === 'no') {
    extraMetaTags.push('<span class="meta-tag">免費</span>');
  }
  if (park.capacity && (isPrivate || !hasAnyGovShownInline)) {
    extraMetaTags.push(`<span class="meta-tag tabular-nums">約 ${park.capacity} 位</span>`);
  }

  const showHeightTag = hasKnownHeight || !isPrivate || extraMetaTags.length === 0;

  const tariffRows = [];
  if (custom?.hourly_weekday) {
    tariffRows.push(
      `<div class="tariff-line"><span class="tariff-key is-wide">平日</span><span class="tariff-val is-custom-val tabular-nums">${escapeHtml(custom.hourly_weekday)}</span></div>`
    );
  }
  if (custom?.hourly_weekend) {
    tariffRows.push(
      `<div class="tariff-line"><span class="tariff-key is-wide">假日</span><span class="tariff-val is-custom-val tabular-nums">${escapeHtml(custom.hourly_weekend)}</span></div>`
    );
  }
  if (custom?.day_night_park) {
    tariffRows.push(
      `<div class="tariff-line"><span class="tariff-key is-accent">日/夜泊</span><span class="tariff-val is-custom-val tabular-nums">${escapeHtml(custom.day_night_park)}</span></div>`
    );
  }
  if (!hasCustomHourly && govHourly) {
    tariffRows.push(
      `<div class="tariff-line"><span class="tariff-key">時租</span><span class="tariff-val is-multiline tabular-nums">${escapeHtml(govHourly)}</span></div>`
    );
  }
  if (!hasCustomDayNight && govDay) {
    tariffRows.push(
      `<div class="tariff-line"><span class="tariff-key">日泊</span><span class="tariff-val is-multiline tabular-nums">${escapeHtml(govDay)}</span></div>`
    );
  }
  if (!hasCustomDayNight && govNight) {
    tariffRows.push(
      `<div class="tariff-line"><span class="tariff-key">夜泊</span><span class="tariff-val is-multiline tabular-nums">${escapeHtml(govNight)}</span></div>`
    );
  }
  if (!hasCustomDayNight && govFullDay) {
    tariffRows.push(
      `<div class="tariff-line"><span class="tariff-key is-accent">24小時泊</span><span class="tariff-val is-multiline tabular-nums">${escapeHtml(govFullDay)}</span></div>`
    );
  }
  if (!hasCustomPromo && govPrivileges) {
    tariffRows.push(
      `<div class="tariff-line"><span class="tariff-key">優惠</span><span class="tariff-promo">${escapeHtml(govPrivileges)}</span></div>`
    );
  }
  if (!hasCustomHourly && !govHourly && park.osmCharge) {
    tariffRows.push(
      `<div class="tariff-line"><span class="tariff-key is-wide">收費</span><span class="tariff-val tabular-nums">${escapeHtml(park.osmCharge)}</span></div>`
    );
  }
  if (park.osmOpeningHours) {
    tariffRows.push(
      `<div class="tariff-line"><span class="tariff-key is-wide">時間</span><span class="tariff-val tabular-nums">${escapeHtml(park.osmOpeningHours)}</span></div>`
    );
  }
  if (!hasCustomHourly && !hasCustomDayNight && inlineRemarks.length > 0) {
    for (const rem of inlineRemarks) {
      tariffRows.push(`<div class="tariff-remark">${escapeHtml(rem)}</div>`);
    }
  }

  const collapsedRemarkHtml =
    !hasCustomHourly && !hasCustomDayNight && collapsedRemarks.length > 0
      ? `
        <details class="gov-ref-details" data-stop-card-toggle="true">
          <summary class="gov-ref-summary" data-stop-card-toggle="true">收費備註</summary>
          <div class="gov-ref-body tabular-nums">${collapsedRemarks.map((line) => `<div>${escapeHtml(line)}</div>`).join('')}</div>
        </details>
      `
      : '';

  const operatorRuleBoxHtml = hasAnyOpRuleBody
    ? `
      <div class="operator-rule-box" data-stop-card-toggle="true">
        <details class="operator-rule-details" data-stop-card-toggle="true">
          <summary class="operator-rule-summary" data-stop-card-toggle="true">
            <span class="operator-rule-summary-row">
              <span class="operator-rule-summary-label">展開查看營運商通用收費與優惠</span>
              <span class="operator-rule-caret" aria-hidden="true">▾</span>
            </span>
            ${opSummaryPreview ? `<span class="operator-rule-preview">${escapeHtml(opSummaryPreview)}</span>` : ''}
          </summary>
          <div class="operator-rule-body">
            ${opRule.general_rates ? `<div class="operator-rule-item"><div class="operator-rule-key">💰 通用收費參考</div><div class="operator-rule-val tabular-nums">${escapeHtml(opRule.general_rates)}</div></div>` : ''}
            ${opRule.promo_and_ev_rules ? `<div class="operator-rule-item"><div class="operator-rule-key">🎁 優惠與充電</div><div class="operator-rule-val">${escapeHtml(opRule.promo_and_ev_rules)}</div></div>` : ''}
            ${opRule.tips ? `<div class="operator-rule-item"><div class="operator-rule-key">⚠️ 注意事項</div><div class="operator-rule-val">${escapeHtml(opRule.tips)}</div></div>` : ''}
            ${opRule.updated_at ? `<div class="operator-rule-updated tabular-nums">通則更新於：${escapeHtml(opRule.updated_at)}</div>` : ''}
          </div>
        </details>
      </div>
    `
    : '';

  const addressLine =
    park.displayAddress ||
    (park.nameEn && park.nameEn !== park.name ? park.nameEn : '') ||
    park.district ||
    (isPrivate ? '私營／公眾停車場' : '香港');

  return `
    <article
      class="park-card ${isSelected ? 'is-selected' : ''} ${custom ? 'has-custom-record' : ''} ${isPrivate ? 'is-private-card' : ''}"
      data-item-key="${escapeHtml(itemKey)}"
      data-park-id="${escapeHtml(park.parkId)}"
      data-source="${escapeHtml(park.source || (isPrivate ? 'osm_private' : 'gov_api'))}"
      role="button"
      tabindex="0"
      aria-pressed="${isSelected}"
      aria-label="${isPrivate ? '私營車場' : '停車場'} ${escapeHtml(park.name)}${custom ? '，個人最新記錄' : opBadgeLabel ? `，${escapeHtml(opBadgeLabel)}` : ''}，${escapeHtml(openStatus.label)}，${escapeHtml(vac.text)} ${escapeHtml(vac.subLabel)}"
    >
      <div class="park-card-top">
        <div class="park-heading">
          <div class="card-type-row">
            <span class="type-badge ${isPrivate ? 'is-private' : 'is-carpark'}">${isPrivate ? '🏢 私營車場' : '🏢 停車場'}</span>
            ${custom ? '<span class="type-badge is-custom">⭐ 個人最新記錄</span>' : opRule ? `<span class="type-badge is-operator">🏢 ${escapeHtml(opBadgeLabel)}</span>` : ''}
            ${park.district ? `<span class="type-district">${escapeHtml(park.district)}</span>` : ''}
          </div>
          <h2 class="park-name">${escapeHtml(park.name)}</h2>
          <p class="park-address">${escapeHtml(addressLine)}</p>
          <div class="park-distance-row">
            <span class="distance-pill tabular-nums">
              直線 ${escapeHtml(formatDistance(park.distanceMeters))} · 步行約 ${park.walkMinutes} 分鐘
            </span>
          </div>
        </div>
        <div class="vacancy-box is-${vac.tier} ${isCompactVacLabel ? 'is-compact-label' : ''}">
          <span class="vacancy-num ${vac.isNumeric ? 'tabular-nums' : 'is-text'}">${escapeHtml(vac.text)}</span>
          <span class="vacancy-label">${escapeHtml(vac.subLabel)}</span>
        </div>
      </div>

      <div class="park-meta-tags">
        <span class="meta-tag ${openStatus.cls}">${escapeHtml(openStatus.label)}</span>
        ${showHeightTag ? `<span class="meta-tag">${escapeHtml(heightText)}</span>` : ''}
        ${extraMetaTags.join('')}
        ${facilityTags}
        ${paymentTags}
        ${updatedTime ? `<span class="meta-tag is-time tabular-nums">更新 ${escapeHtml(updatedTime)}</span>` : ''}
      </div>

      <div class="park-tariff">
        ${
          hasTariffBlock
            ? `
          ${tariffRows.join('')}
          ${collapsedRemarkHtml}
          ${
            hasCustomPromo
              ? `
            <div class="custom-promo-box">
              <div class="custom-promo-title">🎁 商場泊車優惠</div>
              <div class="custom-promo-text">${escapeHtml(custom.mall_promo)}</div>
            </div>
          `
              : ''
          }
          ${
            govRefParts.length > 0
              ? `
            <details class="gov-ref-details" data-stop-card-toggle="true">
              <summary class="gov-ref-summary" data-stop-card-toggle="true">政府參考資料</summary>
              <div class="gov-ref-body tabular-nums">${govRefParts.map((line) => `<div>${escapeHtml(line)}</div>`).join('')}</div>
            </details>
          `
              : ''
          }
          ${hasCustomNotes ? `<div class="custom-notes">📝 備註：${escapeHtml(custom.notes)}</div>` : ''}
          ${hasCustomUpdated ? `<div class="custom-updated-at tabular-nums">自訂資料更新於：${escapeHtml(custom.updated_at)}</div>` : ''}
          ${operatorRuleBoxHtml}
        `
            : `<span class="tariff-empty">${isPrivate || park.nature !== 'government' ? '官方未提供收費（私營場）' : '官方未提供收費（政府場）'}</span>`
        }
      </div>

      <div class="park-card-footer">
        <div class="card-quick-links">
          <a
            class="promo-link-btn"
            href="${escapeHtml(promoUrl)}"
            target="_blank"
            rel="noopener noreferrer"
            data-stop-card-toggle="true"
          >🔍 Google 查優惠</a>
          <a
            class="promo-link-btn is-parkingl"
            href="${escapeHtml(parkingLUrl)}"
            target="_blank"
            rel="noopener noreferrer"
            data-stop-card-toggle="true"
          >🅿️ 查 Parking L / 泊邊好</a>
        </div>
        <span class="select-nav-indicator">${isSelected ? '已選擇 ✓' : '選擇導航 ›'}</span>
      </div>
    </article>
  `;
}
