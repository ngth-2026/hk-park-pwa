import {
  escapeHtml,
  formatMeterVacancy,
  formatMeterRate,
  formatMeterLpp,
  formatMeterOperatingPeriod,
  formatSnapshotTimestamp,
} from '../utils/format.js';
import { formatDistance } from '../utils/geo.js';

export function buildMeterCardHtml(meter, { isSelected = false, snapshotUpdatedAt = '' } = {}) {
  const vac = formatMeterVacancy(meter);
  const rateText = formatMeterRate(meter.timeUnit, meter.paymentUnit);
  const lppText = formatMeterLpp(meter.lpp);
  const periodText = formatMeterOperatingPeriod(meter.opPeriod);
  const snapshotTime = formatSnapshotTimestamp(snapshotUpdatedAt, { includeDate: true });
  const lastChangedTime = formatSnapshotTimestamp(meter.lastChanged);
  const locationMeta = [meter.district, meter.subDistrict].filter(Boolean).join(' · ') || '香港路邊咪錶';

  return `
    <article
      class="meter-card ${isSelected ? 'is-selected' : ''}"
      data-item-key="${escapeHtml(meter.itemKey)}"
      role="button"
      tabindex="0"
      aria-pressed="${isSelected}"
      aria-label="路邊咪錶 ${escapeHtml(meter.name)}，空位：${escapeHtml(vac.text)}"
    >
      <div class="park-card-top">
        <div class="park-heading">
          <div class="card-type-row">
            <span class="type-badge is-meter">🅿️ 路邊咪錶</span>
            <span class="type-district">${escapeHtml(locationMeta)}</span>
          </div>
          <h2 class="park-name">${escapeHtml(meter.street)}</h2>
          ${meter.section ? `<p class="park-address">路段：${escapeHtml(meter.section)}</p>` : ''}
          <div class="park-distance-row">
            <span class="distance-pill tabular-nums">
              直線 ${escapeHtml(formatDistance(meter.distanceMeters))} · 步行約 ${meter.walkMinutes} 分鐘
            </span>
          </div>
        </div>
        <div class="vacancy-box is-meter-vac is-${vac.tier}">
          <span class="vacancy-num is-meter-num tabular-nums">${escapeHtml(vac.text)}</span>
          <span class="vacancy-label">${escapeHtml(vac.subLabel)}</span>
        </div>
      </div>

      <div class="meter-details">
        <div class="tariff-line">
          <span class="tariff-key">收費</span>
          <span class="tariff-val tabular-nums">${escapeHtml(rateText)}</span>
        </div>
        <div class="tariff-line">
          <span class="tariff-key">最長</span>
          <span class="tariff-val tabular-nums">${escapeHtml(lppText)}</span>
        </div>
        <div class="tariff-line">
          <span class="tariff-key">時段</span>
          <span class="tariff-val">${escapeHtml(periodText)}</span>
        </div>
      </div>

      <div class="meter-card-footer">
        <span class="meter-update-note tabular-nums">
          ${snapshotTime ? `快照更新 ${escapeHtml(snapshotTime)}` : '定期更新資料'}${
            meter.nuCount > 0 ? ` · ${meter.nuCount} 位暫停使用` : ''
          }${lastChangedTime ? ` · 最近變動 ${escapeHtml(lastChangedTime)}` : ''}
        </span>
        <span class="select-nav-indicator">${isSelected ? '已選擇 ✓' : '選擇導航 ›'}</span>
      </div>
    </article>
  `;
}
