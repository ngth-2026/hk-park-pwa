import { escapeHtml } from '../utils/format.js';
import { CUSTOM_CSV_TEMPLATE } from '../api/customSheet.js';
import { searchDestinations } from '../api/geocode.js';
import { CUSTOM_SHEET_CSV_URL, DEFAULT_SHEET_PLACEHOLDER } from '../config.js';

function getStatusText(status, count) {
  switch (status) {
    case 'loaded':
      return { text: `已套用 ${count} 筆個人記錄`, cls: 'is-high' };
    case 'loaded_empty':
      return { text: '已讀取 CSV，但暫無有效資料列', cls: 'is-low' };
    case 'error':
      return { text: '暫未能讀取連結，已靜默顯示現有資料', cls: 'is-full' };
    default:
      return { text: '未設定（顯示政府及 OSM 公開資料）', cls: 'is-unknown' };
  }
}

export function renderSettingsModal(container, {
  isOpen,
  storedUrl,
  sheetStatus,
  sheetRowCount,
  onSave,
  onClear,
  onClose,
  onNotify,
}) {
  if (!isOpen) {
    container.innerHTML = '';
    return;
  }

  const badge = getStatusText(sheetStatus, sheetRowCount);
  const configDefault =
    CUSTOM_SHEET_CSV_URL && CUSTOM_SHEET_CSV_URL !== DEFAULT_SHEET_PLACEHOLDER
      ? CUSTOM_SHEET_CSV_URL
      : '';

  container.innerHTML = `
    <div class="modal-backdrop" id="settings-backdrop" role="dialog" aria-modal="true" aria-labelledby="settings-modal-title">
      <div class="settings-modal">
        <div class="settings-header">
          <h2 id="settings-modal-title" class="settings-title">個人 Google Sheet 設定</h2>
          <button id="settings-close-btn" class="nav-close-btn" type="button" aria-label="關閉設定">×</button>
        </div>

        <div class="settings-body">
          <div class="settings-status-row">
            <span class="settings-label">目前狀態</span>
            <span class="nav-drawer-badge ${badge.cls}">${escapeHtml(badge.text)}</span>
          </div>

          <label for="sheet-url-input" class="settings-field-label">Google Sheet CSV 連結</label>
          <input
            id="sheet-url-input"
            class="settings-input"
            type="url"
            inputmode="url"
            placeholder="https://docs.google.com/spreadsheets/d/e/.../pub?output=csv"
            value="${escapeHtml(storedUrl || configDefault)}"
          >
          <p class="settings-hint">
            於 Google Sheet 點選「檔案 → 共用 → 發布至網絡 → 逗號分隔值 (.csv)」，將連結貼上即可覆蓋收費或<strong>新增任何私營車場</strong>。連結僅儲存在此手機本機，或寫入 <code>src/config.js</code>。
          </p>

          <div class="settings-actions">
            <button id="settings-save-btn" class="action-btn" type="button">儲存並重新讀取</button>
            <button id="settings-clear-btn" class="action-btn is-secondary" type="button">清除連結</button>
          </div>

          <details class="coord-helper-details" id="coord-helper-details">
            <summary class="coord-helper-summary">📍 新增私營車場：快速查座標小工具</summary>
            <div class="coord-helper-body">
              <p class="settings-hint">輸入地址或商廈名稱查出經緯度，一鍵複製貼到 Google Sheet 的 <code>lat</code>、<code>lng</code> 欄位：</p>
              <form id="coord-search-form" class="coord-search-form">
                <input
                  id="coord-query-input"
                  class="settings-input coord-input"
                  type="text"
                  placeholder="例：大河道威信停車場"
                  aria-label="輸入地址查詢經緯度"
                >
                <button id="coord-search-btn" class="action-btn coord-search-btn" type="submit">查座標</button>
              </form>
              <div id="coord-results" class="coord-results"></div>
            </div>
          </details>

          <div class="settings-template-section">
            <div class="settings-template-title">基本 8 欄（支援舊表）＋ 選填 5 欄（新增私營車場）</div>
            <code class="settings-code">park_id,match_name,hourly_weekday,hourly_weekend,day_night_park,mall_promo,notes,updated_at,lat,lng,address,height_limit,operator</code>
            <button id="settings-download-tpl-btn" class="tpl-download-btn" type="button">下載 CSV 範本檔案（含新增私營車場範例）</button>
          </div>
        </div>
      </div>
    </div>
  `;

  const backdrop = container.querySelector('#settings-backdrop');
  const input = container.querySelector('#sheet-url-input');
  const coordForm = container.querySelector('#coord-search-form');
  const coordInput = container.querySelector('#coord-query-input');
  const coordResults = container.querySelector('#coord-results');

  container.querySelector('#settings-close-btn')?.addEventListener('click', onClose);
  backdrop?.addEventListener('click', (e) => {
    if (e.target === backdrop) onClose();
  });

  container.querySelector('#settings-save-btn')?.addEventListener('click', () => {
    onSave(input?.value || '');
  });

  container.querySelector('#settings-clear-btn')?.addEventListener('click', () => {
    onClear();
  });

  container.querySelector('#settings-download-tpl-btn')?.addEventListener('click', () => {
    const blob = new Blob([`\uFEFF${CUSTOM_CSV_TEMPLATE}`], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'hk-park-custom-template.csv';
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  });

  coordForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const q = (coordInput?.value || '').trim();
    if (!q) return;
    coordResults.innerHTML = '<div class="coord-status">正在查詢香港座標…</div>';
    try {
      const hits = (await searchDestinations(q)).slice(0, 4);
      if (hits.length === 0) {
        coordResults.innerHTML = '<div class="coord-status">找不到相關地點，請試輸入街道或大廈名稱。</div>';
        return;
      }
      coordResults.innerHTML = hits
        .map((h) => {
          const latStr = Number(h.lat).toFixed(5);
          const lngStr = Number(h.lng).toFixed(5);
          return `
            <div class="coord-result-item">
              <div class="coord-result-info">
                <div class="coord-result-name">${escapeHtml(h.name)}</div>
                <div class="coord-result-sub tabular-nums">${latStr}, ${lngStr}${h.address ? ` · ${escapeHtml(h.address)}` : ''}</div>
              </div>
              <button type="button" class="coord-copy-btn" data-coord="${latStr},${lngStr}">複製座標</button>
            </div>
          `;
        })
        .join('');
    } catch {
      coordResults.innerHTML = '<div class="coord-status">查詢服務暫時未能連線。</div>';
    }
  });

  coordResults?.addEventListener('click', async (e) => {
    const btn = e.target.closest('.coord-copy-btn');
    if (!btn) return;
    const coord = btn.dataset.coord || '';
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(coord);
      }
      btn.textContent = '已複製 ✓';
      if (onNotify) onNotify(`已複製座標：${coord}`);
      window.setTimeout(() => {
        if (btn.isConnected) btn.textContent = '複製座標';
      }, 1800);
    } catch {
      if (onNotify) onNotify(`請手動複製：${coord}`);
    }
  });
}
