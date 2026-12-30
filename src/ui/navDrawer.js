import { escapeHtml, formatVacancy, formatMeterVacancy } from '../utils/format.js';
import { formatDistance } from '../utils/geo.js';
import { buildDriveNavUrl, buildWalkNavUrl } from '../utils/navLinks.js';

export function renderNavDrawer(drawerEl, { selectedItem, destination, onClose }) {
  if (!selectedItem || !destination) {
    drawerEl.classList.remove('is-open');
    drawerEl.setAttribute('aria-hidden', 'true');
    document.body.classList.remove('has-nav-drawer');
    return;
  }

  const isMeter = selectedItem.kind === 'meter';
  const isPrivateCarpark =
    !isMeter &&
    (selectedItem.source === 'osm_private' ||
      selectedItem.source === 'custom' ||
      selectedItem.sourceType === 'osm' ||
      selectedItem.sourceType === 'custom');
  let vacTier = 'unknown';
  let vacBadgeText = '';

  if (isMeter) {
    const mv = formatMeterVacancy(selectedItem);
    vacTier = mv.tier;
    vacBadgeText = mv.text === '—' ? '🅿️ 暫停使用' : `🅿️ 咪錶空位 ${mv.text}`;
  } else if (isPrivateCarpark) {
    vacTier = 'unknown';
    vacBadgeText = '🏢 私營場（無實時空位數據）';
  } else {
    const cv = formatVacancy(selectedItem.vacancy, selectedItem.openingStatus);
    vacTier = cv.tier;
    if (cv.text === '暫停') {
      vacBadgeText = '🔴 暫停開放／關閉';
    } else if (cv.text === '0') {
      vacBadgeText = '已滿';
    } else if (cv.text === '—') {
      vacBadgeText = '無實時空位數據';
    } else if (cv.isNumeric) {
      vacBadgeText = `空位：${cv.text}`;
    } else {
      vacBadgeText = cv.text;
    }
  }

  const driveUrl = buildDriveNavUrl(selectedItem.lat, selectedItem.lng);
  const walkUrl = buildWalkNavUrl(
    selectedItem.lat,
    selectedItem.lng,
    destination.lat,
    destination.lng
  );
  const driveLabel = isMeter ? '🚗 1. 駕車去咪錶位置' : '🚗 1. 駕車去停車場';
  const walkSub = isMeter
    ? `從咪錶步行往「${destination.name}」`
    : `從停車場步行往「${destination.name}」`;

  drawerEl.innerHTML = `
    <div class="nav-drawer-inner">
      <div class="nav-drawer-header">
        <div class="nav-drawer-info">
          <h2 class="nav-drawer-title">${escapeHtml(selectedItem.name)}</h2>
          <p class="nav-drawer-meta tabular-nums">
            <span class="nav-drawer-badge is-${vacTier}">${escapeHtml(vacBadgeText)}</span>
            <span>距目的地直線 ${escapeHtml(formatDistance(selectedItem.distanceMeters))} · 步行約 ${selectedItem.walkMinutes} 分鐘</span>
          </p>
        </div>
        <button id="nav-drawer-close" class="nav-close-btn" type="button" aria-label="關閉導航列">×</button>
      </div>
      <div class="nav-buttons">
        <a
          id="nav-drive-btn"
          class="nav-btn nav-btn-drive"
          href="${escapeHtml(driveUrl)}"
          target="_blank"
          rel="noopener noreferrer"
        >
          <span class="nav-btn-title">${escapeHtml(driveLabel)}</span>
          <span class="nav-btn-sub">開啟 Google Maps 駕車路線</span>
        </a>
        <a
          id="nav-walk-btn"
          class="nav-btn nav-btn-walk"
          href="${escapeHtml(walkUrl)}"
          target="_blank"
          rel="noopener noreferrer"
        >
          <span class="nav-btn-title">🚶 2. 泊好車步行去目的地</span>
          <span class="nav-btn-sub">${escapeHtml(walkSub)}</span>
        </a>
      </div>
    </div>
  `;

  drawerEl.querySelector('#nav-drawer-close')?.addEventListener('click', onClose);
  drawerEl.classList.add('is-open');
  drawerEl.setAttribute('aria-hidden', 'false');
  document.body.classList.add('has-nav-drawer');
}
