import './styles/tokens.css';
import './styles/main.css';

import { loadAllCarparks } from './api/carpark.js';
import { loadPrivateCarparks, dedupePrivateAgainstGov } from './api/privateCarpark.js';
import { loadMeters } from './api/meters.js';
import {
  loadCustomSheet,
  applyCustomRecords,
  extractStandaloneCustomCarparks,
} from './api/customSheet.js';
import { HOT_LANDMARKS } from './api/geocode.js';
import { haversineMeters, estimateWalk, formatDistance } from './utils/geo.js';
import {
  escapeHtml,
  formatVacancy,
  formatMeterVacancy,
  formatSnapshotTimestamp,
} from './utils/format.js';
import {
  loadRecentDestinations,
  saveRecentDestination,
  clearRecentDestinations,
  loadTheme,
  saveTheme,
  loadRadius,
  saveRadius,
  loadCustomSheetUrl,
  saveCustomSheetUrl,
} from './utils/storage.js';
import { mountSearchBar } from './ui/searchBar.js';
import { renderFilterBar } from './ui/filterBar.js';
import { buildCarparkCardHtml } from './ui/parkingCard.js';
import { buildMeterCardHtml } from './ui/meterCard.js';
import { renderNavDrawer } from './ui/navDrawer.js';
import { renderSettingsModal } from './ui/settingsModal.js';

const state = {
  govCarparks: [],
  privateCarparks: [],
  carparks: [],
  meters: [],
  metersUpdatedAt: '',
  privateUpdatedAt: '',
  customRows: [],
  customSheetStatus: 'unconfigured', // 'unconfigured' | 'loaded' | 'loaded_empty' | 'error'
  customSheetUrl: loadCustomSheetUrl(),
  settingsOpen: false,
  loadingData: true,
  carparkError: '',
  privateError: '',
  meterError: '',
  fetchedAt: null,
  destination: null,
  mode: 'all', // 'all' | 'carpark' | 'meter'
  radius: loadRadius(),
  onlyAvailable: false,
  onlyEv: false,
  sortBy: 'distance', // 'distance' | 'vacancy'
  selectedItemKey: null,
  recentDestinations: loadRecentDestinations(),
  theme: loadTheme(),
};

const statusSubtitleEl = document.querySelector('#status-subtitle');
const refreshBtn = document.querySelector('#refresh-btn');
const settingsBtn = document.querySelector('#settings-btn');
const themeToggleBtn = document.querySelector('#theme-toggle-btn');
const themeToggleIcon = document.querySelector('#theme-toggle-icon');
const searchSlot = document.querySelector('#search-bar-slot');
const filterSlot = document.querySelector('#filter-bar-slot');
const resultsEl = document.querySelector('#results-container');
const navDrawerEl = document.querySelector('#nav-drawer');
const settingsSlot = document.querySelector('#settings-modal-slot');
const toastEl = document.querySelector('#toast');

let toastTimer = null;

function showToast(message) {
  toastEl.textContent = message;
  toastEl.classList.add('is-visible');
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    toastEl.classList.remove('is-visible');
  }, 2600);
}

function rebuildMergedCarparks() {
  const dedupedPrivate = dedupePrivateAgainstGov(state.govCarparks, state.privateCarparks);
  const baseCarparks = [
    ...state.govCarparks.map((p) => ({ ...p, sourceType: p.sourceType || 'gov' })),
    ...dedupedPrivate,
  ];
  const enriched = applyCustomRecords(baseCarparks, state.customRows);
  const standalone = extractStandaloneCustomCarparks(state.customRows, baseCarparks);
  state.carparks = [...enriched, ...standalone];
}

function applyTheme(theme) {
  const root = document.documentElement;
  if (theme === 'auto') {
    root.removeAttribute('data-theme');
    themeToggleIcon.textContent = '◐';
    themeToggleBtn.title = '主題：跟隨系統（點按切換）';
  } else if (theme === 'dark') {
    root.setAttribute('data-theme', 'dark');
    themeToggleIcon.textContent = '☾';
    themeToggleBtn.title = '主題：深色模式（點按切換）';
  } else {
    root.setAttribute('data-theme', 'light');
    themeToggleIcon.textContent = '☀';
    themeToggleBtn.title = '主題：淺色模式（點按切換）';
  }
  const meta = document.querySelector('#theme-color-dynamic');
  if (meta) {
    meta.setAttribute('content', theme === 'dark' ? '#0D1520' : '#0B3B75');
  }
}

function updateSubtitle() {
  if (state.loadingData && state.carparks.length === 0 && state.meters.length === 0) {
    statusSubtitleEl.textContent = '正在載入停車場與路邊咪錶資料…';
    return;
  }
  const parts = [];
  if (state.carparks.length > 0) parts.push(`${state.carparks.length} 車場`);
  if (state.meters.length > 0) parts.push(`${state.meters.length} 咪錶`);

  if (parts.length === 0) {
    statusSubtitleEl.textContent = '暫未能載入泊車資料';
    return;
  }
  const customPart = state.customRows.length > 0 ? ` · ⭐${state.customRows.length}` : '';
  const snapTime = formatSnapshotTimestamp(state.metersUpdatedAt);
  const tail = snapTime ? ` · ${snapTime}` : '';
  statusSubtitleEl.textContent = `${parts.join(' · ')}${customPart}${tail}`;
}

function getNearbyItems() {
  if (!state.destination) return [];
  const { lat: dLat, lng: dLng } = state.destination;
  const includeCarparks = state.mode === 'all' || state.mode === 'carpark';
  const includeMeters = (state.mode === 'all' || state.mode === 'meter') && !state.onlyEv;

  const list = [];

  if (includeCarparks) {
    for (const park of state.carparks) {
      const distanceMeters = haversineMeters(dLat, dLng, park.lat, park.lng);
      if (distanceMeters > state.radius) continue;

      const isPrivate = park.sourceType === 'osm' || park.sourceType === 'custom';
      const vac = isPrivate
        ? { sortValue: -1 }
        : formatVacancy(park.vacancy, park.openingStatus);
      if (state.onlyAvailable && !(vac.sortValue > 0)) continue;
      if (state.onlyEv && !(park.facilities || []).includes('evCharger')) continue;

      const { walkMeters, walkMinutes } = estimateWalk(distanceMeters);
      list.push({
        ...park,
        kind: 'carpark',
        itemKey: park.itemKey || `carpark:${park.parkId}`,
        distanceMeters,
        walkMeters,
        walkMinutes,
        vacSortValue: vac.sortValue,
      });
    }
  }

  if (includeMeters) {
    for (const meter of state.meters) {
      const distanceMeters = haversineMeters(dLat, dLng, meter.lat, meter.lng);
      if (distanceMeters > state.radius) continue;

      const vac = formatMeterVacancy(meter);
      if (state.onlyAvailable && !(vac.sortValue > 0)) continue;

      const { walkMeters, walkMinutes } = estimateWalk(distanceMeters);
      list.push({
        ...meter,
        kind: 'meter',
        itemKey: meter.itemKey || `meter:${meter.id}`,
        distanceMeters,
        walkMeters,
        walkMinutes,
        vacSortValue: vac.sortValue,
      });
    }
  }

  list.sort((a, b) => {
    if (state.sortBy === 'vacancy') {
      if (b.vacSortValue !== a.vacSortValue) return b.vacSortValue - a.vacSortValue;
    }
    return a.distanceMeters - b.distanceMeters;
  });

  return list;
}

function buildErrorBanners() {
  const banners = [];
  if (state.carparkError && (state.mode === 'all' || state.mode === 'carpark')) {
    const suffix = state.privateCarparks.length > 0 ? '（已顯示私營車場）' : '';
    banners.push(
      `<div class="error-banner"><span>政府停車場即時資料未能連線${suffix}</span><button class="retry-load-btn" type="button">重試</button></div>`
    );
  }
  if (state.meterError && (state.mode === 'all' || state.mode === 'meter')) {
    banners.push(
      `<div class="error-banner"><span>咪錶資料未能載入（${escapeHtml(state.meterError)}）</span><button class="retry-load-btn" type="button">重試</button></div>`
    );
  }
  return banners.join('');
}

function renderWelcomeView() {
  const recentHtml = state.recentDestinations.length
    ? `
      <section>
        <div class="section-label">
          <span>最近搜尋</span>
          <button id="clear-recent-btn" class="clear-recent-btn" type="button">清除</button>
        </div>
        <div class="recent-list">
          ${state.recentDestinations
            .map(
              (item, idx) => `
              <button type="button" class="recent-item" data-recent-idx="${idx}">
                <span class="recent-item-name">${escapeHtml(item.name)}</span>
                <span class="recent-item-meta">${escapeHtml(item.address || item.source || '')}</span>
              </button>
            `
            )
            .join('')}
        </div>
      </section>
    `
    : '';

  const hotHtml = HOT_LANDMARKS.map(
    (item, idx) => `
      <button type="button" class="landmark-card" data-hot-idx="${idx}">
        <span class="landmark-name">${escapeHtml(item.name)}</span>
        <span class="landmark-district">${escapeHtml(item.district)} · ${escapeHtml(item.address)}</span>
      </button>
    `
  ).join('');

  resultsEl.innerHTML = `
    <div class="welcome-panel">
      ${buildErrorBanners()}
      <section>
        <div class="section-label"><span>熱門目的地快選</span></div>
        <div class="chip-grid">${hotHtml}</div>
      </section>
      ${recentHtml}
    </div>
  `;
}

function renderSkeletons() {
  resultsEl.innerHTML = `
    <div class="cards-stack">
      ${[1, 2, 3]
        .map(
          () => `
          <div class="skeleton-card" aria-hidden="true">
            <div class="skeleton-line is-title"></div>
            <div class="skeleton-line is-sub"></div>
            <div class="skeleton-line is-short"></div>
          </div>
        `
        )
        .join('')}
    </div>
  `;
}

function renderSettings() {
  renderSettingsModal(settingsSlot, {
    isOpen: state.settingsOpen,
    storedUrl: state.customSheetUrl,
    sheetStatus: state.customSheetStatus,
    sheetRowCount: state.customRows.length,
    async onSave(rawUrl) {
      const cleaned = rawUrl.trim();
      state.customSheetUrl = cleaned;
      saveCustomSheetUrl(cleaned);
      const sheetRes = await loadCustomSheet(cleaned);
      state.customRows = sheetRes.rows;
      state.customSheetStatus = sheetRes.status;
      rebuildMergedCarparks();
      renderAll();
      if (sheetRes.status === 'loaded') {
        showToast(`已載入 ${sheetRes.rows.length} 筆個人記錄`);
      } else if (sheetRes.status === 'unconfigured') {
        showToast('已重設為預設公開資料');
      } else if (sheetRes.status === 'loaded_empty') {
        showToast('已讀取 CSV，但暫無有效資料');
      } else {
        showToast('未能讀取該連結，已保持顯示現有資料');
      }
    },
    onClear() {
      state.customSheetUrl = '';
      saveCustomSheetUrl('');
      state.customRows = [];
      state.customSheetStatus = 'unconfigured';
      rebuildMergedCarparks();
      renderAll();
      showToast('已清除 Google Sheet 連結');
    },
    onClose() {
      state.settingsOpen = false;
      renderSettings();
    },
    onNotify: showToast,
  });
}

function renderResults() {
  updateSubtitle();
  renderFilterBar(filterSlot, state, {
    onModeChange(mode) {
      state.mode = mode;
      if (mode === 'meter') {
        state.onlyEv = false;
      }
      renderAll();
    },
    onRadiusChange(radius) {
      state.radius = radius;
      saveRadius(radius);
      renderAll();
    },
    onToggleAvailable() {
      state.onlyAvailable = !state.onlyAvailable;
      renderAll();
    },
    onToggleEv() {
      state.onlyEv = !state.onlyEv;
      renderAll();
    },
    onToggleSort() {
      state.sortBy = state.sortBy === 'distance' ? 'vacancy' : 'distance';
      renderAll();
    },
  });

  if (!state.destination) {
    renderWelcomeView();
    renderNavDrawer(navDrawerEl, { selectedItem: null, destination: null, onClose: clearSelection });
    return;
  }

  const noDataLoaded = state.carparks.length === 0 && state.meters.length === 0;
  if (state.loadingData && noDataLoaded) {
    renderSkeletons();
    renderNavDrawer(navDrawerEl, { selectedItem: null, destination: null, onClose: clearSelection });
    return;
  }

  const relevantError =
    (state.mode === 'carpark' && state.carparks.length === 0 && (state.carparkError || state.privateError)) ||
    (state.mode === 'meter' && state.meterError && state.meters.length === 0) ||
    (state.mode === 'all' && noDataLoaded && (state.carparkError || state.meterError || state.privateError));

  if (relevantError) {
    const msg =
      state.mode === 'meter'
        ? state.meterError
        : state.carparkError || state.privateError || state.meterError;
    resultsEl.innerHTML = `
      <section class="notice-card">
        <div class="notice-icon" aria-hidden="true">📡</div>
        <h2 class="notice-title">暫未能連線至泊車資料庫</h2>
        <p class="notice-desc">
          請確認網絡連線正常（${escapeHtml(msg)}），然後按下方按鈕重試。
        </p>
        <div class="notice-actions">
          <button class="action-btn retry-load-btn" type="button">重新載入</button>
        </div>
      </section>
    `;
    renderNavDrawer(navDrawerEl, { selectedItem: null, destination: null, onClose: clearSelection });
    return;
  }

  const nearby = getNearbyItems();
  const errorBanner = buildErrorBanners();

  if (nearby.length === 0) {
    const canExpand = state.radius < 1200;
    const targetLabel =
      state.mode === 'meter' ? '路邊咪錶' : state.mode === 'carpark' ? '停車場' : '停車場或咪錶';
    resultsEl.innerHTML = `
      ${errorBanner}
      <section class="notice-card">
        <div class="notice-icon" aria-hidden="true">📍</div>
        <h2 class="notice-title">方圓 ${formatDistance(state.radius)} 內找不到符合條件的${targetLabel}</h2>
        <p class="notice-desc">
          ${state.onlyAvailable || state.onlyEv ? '可嘗試放寬篩選條件（私營車場無即時空位數據），或擴大搜尋範圍。' : '建議擴大搜尋範圍，或切換上方類型標籤再試。'}
        </p>
        <div class="notice-actions">
          ${canExpand ? `<button id="expand-radius-btn" class="action-btn" type="button">擴大至 ${state.radius < 800 ? '800m' : '1.2km'}</button>` : ''}
          ${state.onlyAvailable || state.onlyEv ? '<button id="reset-filters-btn" class="action-btn is-secondary" type="button">清除篩選</button>' : ''}
        </div>
      </section>
    `;
    renderNavDrawer(navDrawerEl, { selectedItem: null, destination: null, onClose: clearSelection });
    return;
  }

  const selectedItem = nearby.find((item) => item.itemKey === state.selectedItemKey) || null;
  if (!selectedItem) {
    state.selectedItemKey = null;
  }

  const govCount = nearby.filter((i) => i.kind === 'carpark' && i.sourceType === 'gov').length;
  const privCount = nearby.filter(
    (i) => i.kind === 'carpark' && (i.sourceType === 'osm' || i.sourceType === 'custom')
  ).length;
  const meterCount = nearby.filter((i) => i.kind === 'meter').length;

  const countParts = [];
  if (govCount > 0) countParts.push(`${govCount} 政府`);
  if (privCount > 0) countParts.push(`${privCount} 私營`);
  if (meterCount > 0) countParts.push(`${meterCount} 組咪錶`);

  const snapLabel =
    meterCount > 0 && state.metersUpdatedAt
      ? `咪錶快照 ${formatSnapshotTimestamp(state.metersUpdatedAt)}`
      : '點選卡片即開兩段導航';

  resultsEl.innerHTML = `
    ${errorBanner}
    <div class="results-summary tabular-nums">
      <span class="results-count">${formatDistance(state.radius)} 內：${countParts.join(' · ')}</span>
      <span>${escapeHtml(snapLabel)}</span>
    </div>
    <div class="cards-stack">
      ${nearby
        .map((item) =>
          item.kind === 'meter'
            ? buildMeterCardHtml(item, {
                isSelected: item.itemKey === state.selectedItemKey,
                snapshotUpdatedAt: state.metersUpdatedAt,
              })
            : buildCarparkCardHtml(item, {
                isSelected: item.itemKey === state.selectedItemKey,
              })
        )
        .join('')}
    </div>
  `;

  renderNavDrawer(navDrawerEl, {
    selectedItem,
    destination: state.destination,
    onClose: clearSelection,
  });
}

function clearSelection() {
  state.selectedItemKey = null;
  renderResults();
}

function renderAll() {
  renderResults();
  renderSettings();
}

const searchBar = mountSearchBar(searchSlot, {
  onSelectDestination(dest) {
    state.destination = dest;
    state.selectedItemKey = null;
    state.recentDestinations = saveRecentDestination(dest);
    renderAll();
  },
  onClearDestination() {
    state.destination = null;
    state.selectedItemKey = null;
    renderAll();
  },
  onNotify: showToast,
});

function toggleCardSelection(cardEl) {
  const key = cardEl.dataset.itemKey;
  if (!key) return;
  state.selectedItemKey = state.selectedItemKey === key ? null : key;
  renderAll();
}

resultsEl.addEventListener('click', (e) => {
  if (e.target.closest('[data-stop-card-toggle]')) return;

  const hotBtn = e.target.closest('[data-hot-idx]');
  if (hotBtn) {
    const landmark = HOT_LANDMARKS[Number(hotBtn.dataset.hotIdx)];
    if (landmark) {
      const dest = { ...landmark, source: '熱門' };
      searchBar.setDestination(dest);
      state.destination = dest;
      state.selectedItemKey = null;
      state.recentDestinations = saveRecentDestination(dest);
      renderAll();
    }
    return;
  }

  const recentBtn = e.target.closest('[data-recent-idx]');
  if (recentBtn) {
    const item = state.recentDestinations[Number(recentBtn.dataset.recentIdx)];
    if (item) {
      searchBar.setDestination(item);
      state.destination = item;
      state.selectedItemKey = null;
      renderAll();
    }
    return;
  }

  if (e.target.closest('#clear-recent-btn')) {
    clearRecentDestinations();
    state.recentDestinations = [];
    renderAll();
    return;
  }

  if (e.target.closest('.retry-load-btn')) {
    refreshData({ forceRefreshInfo: true, notifySuccess: true });
    return;
  }

  if (e.target.closest('#expand-radius-btn')) {
    state.radius = state.radius < 800 ? 800 : 1200;
    saveRadius(state.radius);
    renderAll();
    return;
  }

  if (e.target.closest('#reset-filters-btn')) {
    state.onlyAvailable = false;
    state.onlyEv = false;
    renderAll();
    return;
  }

  const card = e.target.closest('.park-card, .meter-card');
  if (card) {
    toggleCardSelection(card);
  }
});

resultsEl.addEventListener('keydown', (e) => {
  if (e.key !== 'Enter' && e.key !== ' ') return;
  if (e.target.closest('[data-stop-card-toggle]')) return;
  const card = e.target.closest('.park-card, .meter-card');
  if (!card) return;
  e.preventDefault();
  toggleCardSelection(card);
});

async function refreshData({ forceRefreshInfo = false, notifySuccess = false } = {}) {
  state.loadingData = true;
  state.carparkError = '';
  state.privateError = '';
  state.meterError = '';
  refreshBtn.classList.add('is-spinning');
  updateSubtitle();

  const [cpSettled, privSettled, meterSettled, sheetSettled] = await Promise.allSettled([
    loadAllCarparks({ forceRefreshInfo }),
    loadPrivateCarparks(),
    loadMeters(),
    loadCustomSheet(state.customSheetUrl),
  ]);

  if (sheetSettled.status === 'fulfilled') {
    state.customRows = sheetSettled.value.rows;
    state.customSheetStatus = sheetSettled.value.status;
  }

  if (cpSettled.status === 'fulfilled') {
    state.govCarparks = cpSettled.value.carparks;
    state.fetchedAt = cpSettled.value.fetchedAt;
  } else {
    state.carparkError = cpSettled.reason?.message || '未能連線至政府停車場 API';
  }

  if (privSettled.status === 'fulfilled') {
    state.privateCarparks = privSettled.value.carparks;
    state.privateUpdatedAt = privSettled.value.updatedAt;
  } else {
    state.privateError = privSettled.reason?.message || '未能載入私營停車場資料檔';
  }

  rebuildMergedCarparks();

  if (meterSettled.status === 'fulfilled') {
    state.meters = meterSettled.value.meters;
    state.metersUpdatedAt = meterSettled.value.updatedAt;
  } else {
    state.meterError = meterSettled.reason?.message || '未能載入咪錶資料檔';
  }

  state.loadingData = false;
  refreshBtn.classList.remove('is-spinning');
  renderAll();

  if (notifySuccess) {
    const customSuffix = state.customRows.length > 0 ? `、${state.customRows.length} 筆自訂記錄` : '';
    if (state.carparks.length > 0 || state.meters.length > 0) {
      showToast(`已更新 ${state.carparks.length} 車場、${state.meters.length} 組咪錶${customSuffix}`);
    } else {
      showToast('更新失敗，請檢查網絡連線');
    }
  }
}

refreshBtn.addEventListener('click', () => {
  refreshData({ forceRefreshInfo: false, notifySuccess: true });
});

settingsBtn.addEventListener('click', () => {
  state.settingsOpen = true;
  renderSettings();
});

themeToggleBtn.addEventListener('click', () => {
  const order = ['auto', 'dark', 'light'];
  const next = order[(order.indexOf(state.theme) + 1) % order.length];
  state.theme = next;
  saveTheme(next);
  applyTheme(next);
  const label = next === 'auto' ? '跟隨系統' : next === 'dark' ? '深色模式' : '淺色模式';
  showToast(`已切換至${label}`);
});

// Boot app
applyTheme(state.theme);
renderAll();
refreshData({ forceRefreshInfo: false });

// Register lightweight service worker (production / compatible browsers)
if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  });
}
