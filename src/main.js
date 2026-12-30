import './styles/tokens.css';
import './styles/main.css';

import {
  loadMergedCarparks,
  fetchCarparkVacancy,
  attachLiveVacancy,
} from './api/carpark.js';
import { loadMeters } from './api/meters.js';
import {
  loadCustomSheet,
  applyCustomRecords,
  extractStandaloneCustomCarparks,
} from './api/customSheet.js';
import { loadOperatorRules, applyOperatorRules } from './api/operatorRules.js';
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
  loadOperatorRulesUrl,
  saveOperatorRulesUrl,
  loadGeminiApiKey,
  saveGeminiApiKey,
} from './utils/storage.js';
import { mountSearchBar } from './ui/searchBar.js';
import { renderFilterBar } from './ui/filterBar.js';
import { buildCarparkCardHtml, isPrivateCarpark } from './ui/parkingCard.js';
import { buildMeterCardHtml } from './ui/meterCard.js';
import { renderNavDrawer } from './ui/navDrawer.js';
import { renderSettingsModal } from './ui/settingsModal.js';

const state = {
  mergedCarparks: [],
  vacancyResults: [],
  mergedUpdatedAt: '',
  carparks: [],
  meters: [],
  metersUpdatedAt: '',
  customRows: [],
  customSheetStatus: 'unconfigured', // 'unconfigured' | 'loaded' | 'loaded_empty' | 'invalid_url' | 'error'
  customSheetError: '',
  customSheetUrl: loadCustomSheetUrl(),
  operatorRules: [],
  operatorRulesStatus: 'unconfigured',
  operatorRulesError: '',
  operatorRulesUrl: loadOperatorRulesUrl(),
  geminiApiKey: loadGeminiApiKey(),
  settingsOpen: false,
  loadingData: true,
  mergedError: '',
  vacancyError: '',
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
const statusFooterEl = document.querySelector('#status-footer');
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

function rebuildCarparks() {
  const withVacancy = attachLiveVacancy(state.mergedCarparks, state.vacancyResults);
  const enriched = applyCustomRecords(withVacancy, state.customRows);
  const standalone = extractStandaloneCustomCarparks(state.customRows, withVacancy);
  state.carparks = applyOperatorRules([...enriched, ...standalone], state.operatorRules);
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

function renderStatusFooter() {
  if (!statusFooterEl) return;
  const lines = [
    `<div class="status-footer-line tabular-nums">已載入：停車場 ${state.carparks.length} 個｜自訂商場 ${state.customRows.length} 個｜營運商通則 ${state.operatorRules.length} 條</div>`,
  ];
  if (state.customSheetError) {
    lines.push(
      `<div class="status-footer-error" role="status">⚠️ 自訂商場 CSV 異常：${escapeHtml(state.customSheetError)}</div>`
    );
  }
  if (state.operatorRulesError) {
    lines.push(
      `<div class="status-footer-error" role="status">⚠️ 營運商通則 CSV 異常：${escapeHtml(state.operatorRulesError)}</div>`
    );
  } else if (state.operatorRulesStatus === 'unconfigured' && !state.customSheetError) {
    lines.push(
      '<div class="status-footer-hint">營運商通則未設定，可於右上角 ⚙️ 設定或 src/config.js 貼上 output=csv 連結</div>'
    );
  }
  statusFooterEl.innerHTML = lines.join('');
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

      const isPrivate = isPrivateCarpark(park);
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
  if (state.mergedError && (state.mode === 'all' || state.mode === 'carpark')) {
    banners.push(
      `<div class="error-banner"><span>合併停車場名單未能載入（${escapeHtml(state.mergedError)}）</span><button class="retry-load-btn" type="button">重試</button></div>`
    );
  } else if (state.vacancyError && (state.mode === 'all' || state.mode === 'carpark')) {
    banners.push(
      '<div class="error-banner"><span>政府實時空位 API 暫未能連線（仍顯示已合併停車場名單）</span><button class="retry-load-btn" type="button">重試</button></div>'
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
    sheetError: state.customSheetError,
    operatorRulesUrl: state.operatorRulesUrl,
    operatorRulesStatus: state.operatorRulesStatus,
    operatorRulesCount: state.operatorRules.length,
    operatorRulesError: state.operatorRulesError,
    geminiApiKey: state.geminiApiKey,
    onSaveGeminiKey(rawKey) {
      const cleaned = String(rawKey || '').trim();
      state.geminiApiKey = cleaned;
      saveGeminiApiKey(cleaned);
      renderSettings();
      if (!cleaned) {
        showToast('已清除 Gemini API Key');
      } else if (/^AIza/.test(cleaned)) {
        showToast('已在本機儲存 Gemini API Key');
      } else {
        showToast('已儲存 Gemini API Key（提醒：一般以 AIza 開頭）');
      }
    },
    onClearGeminiKey() {
      state.geminiApiKey = '';
      saveGeminiApiKey('');
      renderSettings();
      showToast('已清除 Gemini API Key');
    },
    async onSave({ customUrl, operatorRulesUrl }) {
      const cleanedCustom = String(customUrl || '').trim();
      const cleanedOp = String(operatorRulesUrl || '').trim();
      state.customSheetUrl = cleanedCustom;
      state.operatorRulesUrl = cleanedOp;
      saveCustomSheetUrl(cleanedCustom);
      saveOperatorRulesUrl(cleanedOp);

      const [sheetRes, opRes] = await Promise.all([
        loadCustomSheet(cleanedCustom),
        loadOperatorRules(cleanedOp),
      ]);
      state.customRows = sheetRes.rows;
      state.customSheetStatus = sheetRes.status;
      state.customSheetError = sheetRes.error || '';
      state.operatorRules = opRes.rules;
      state.operatorRulesStatus = opRes.status;
      state.operatorRulesError = opRes.error || '';
      rebuildCarparks();
      renderAll();

      const parts = [];
      if (sheetRes.status === 'loaded') parts.push(`${sheetRes.rows.length} 筆精準記錄`);
      else if (sheetRes.error) parts.push('data 連結有誤或讀取失敗');
      if (opRes.status === 'loaded') parts.push(`${opRes.rules.length} 條營運商通則`);
      else if (opRes.error) parts.push('operator_rules 連結有誤或讀取失敗');

      showToast(parts.length > 0 ? `已更新：${parts.join('、')}` : '已儲存設定');
    },
    async onClear() {
      state.customSheetUrl = '';
      state.operatorRulesUrl = '';
      saveCustomSheetUrl('');
      saveOperatorRulesUrl('');
      const [sheetRes, opRes] = await Promise.all([
        loadCustomSheet(''),
        loadOperatorRules(''),
      ]);
      state.customRows = sheetRes.rows;
      state.customSheetStatus = sheetRes.status;
      state.customSheetError = sheetRes.error || '';
      state.operatorRules = opRes.rules;
      state.operatorRulesStatus = opRes.status;
      state.operatorRulesError = opRes.error || '';
      rebuildCarparks();
      renderAll();
      showToast('已清除本機覆蓋連結（重設為 config.js 預設值）');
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
  renderStatusFooter();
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
    (state.mode === 'carpark' && state.carparks.length === 0 && (state.mergedError || state.vacancyError)) ||
    (state.mode === 'meter' && state.meterError && state.meters.length === 0) ||
    (state.mode === 'all' && noDataLoaded && (state.mergedError || state.meterError || state.vacancyError));

  if (relevantError) {
    const msg =
      state.mode === 'meter'
        ? state.meterError
        : state.mergedError || state.vacancyError || state.meterError;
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
          ${state.onlyAvailable || state.onlyEv ? '可嘗試放寬篩選條件（私營場無實時空位數據），或擴大搜尋範圍。' : '建議擴大搜尋範圍，或切換上方類型標籤再試。'}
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

  const govCount = nearby.filter((i) => i.kind === 'carpark' && i.source === 'gov_api').length;
  const privCount = nearby.filter((i) => i.kind === 'carpark' && isPrivateCarpark(i)).length;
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
    refreshData({ notifySuccess: true });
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

async function refreshData({ notifySuccess = false } = {}) {
  state.loadingData = true;
  state.mergedError = '';
  state.vacancyError = '';
  state.meterError = '';
  refreshBtn.classList.add('is-spinning');
  updateSubtitle();

  const [mergedSettled, vacSettled, meterSettled, sheetSettled, opRulesSettled] =
    await Promise.allSettled([
      loadMergedCarparks(),
      fetchCarparkVacancy(),
      loadMeters(),
      loadCustomSheet(state.customSheetUrl),
      loadOperatorRules(state.operatorRulesUrl),
    ]);

  if (sheetSettled.status === 'fulfilled') {
    state.customRows = sheetSettled.value.rows;
    state.customSheetStatus = sheetSettled.value.status;
    state.customSheetError = sheetSettled.value.error || '';
  } else {
    state.customSheetStatus = 'error';
    state.customSheetError = sheetSettled.reason?.message || '讀取失敗';
  }

  if (opRulesSettled.status === 'fulfilled') {
    state.operatorRules = opRulesSettled.value.rules;
    state.operatorRulesStatus = opRulesSettled.value.status;
    state.operatorRulesError = opRulesSettled.value.error || '';
  } else {
    state.operatorRulesStatus = 'error';
    state.operatorRulesError = opRulesSettled.reason?.message || '讀取失敗';
  }

  if (mergedSettled.status === 'fulfilled') {
    state.mergedCarparks = mergedSettled.value.carparks;
    state.mergedUpdatedAt = mergedSettled.value.updatedAt;
  } else {
    state.mergedError = mergedSettled.reason?.message || '未能載入合併停車場資料檔';
  }

  if (vacSettled.status === 'fulfilled') {
    state.vacancyResults = vacSettled.value;
    state.fetchedAt = new Date();
  } else {
    state.vacancyError = vacSettled.reason?.message || '未能連線至政府實時空位 API';
  }

  rebuildCarparks();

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
  refreshData({ notifySuccess: true });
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
refreshData();

// Register lightweight service worker (production / compatible browsers)
if ('serviceWorker' in navigator && import.meta.env.PROD) {
  const hadController = Boolean(navigator.serviceWorker.controller);
  let reloadedForSwUpdate = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController || reloadedForSwUpdate) return;
    reloadedForSwUpdate = true;
    window.location.reload();
  });

  window.addEventListener('load', () => {
    navigator.serviceWorker
      .register('./sw.js', { updateViaCache: 'none' })
      .then((reg) => {
        reg.update().catch(() => {});
        document.addEventListener('visibilitychange', () => {
          if (document.visibilityState === 'visible') {
            reg.update().catch(() => {});
          }
        });
      })
      .catch(() => {});
  });
}
