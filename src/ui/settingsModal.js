import { escapeHtml } from '../utils/format.js';
import { maskApiKey } from '../utils/storage.js';
import { CUSTOM_CSV_TEMPLATE } from '../api/customSheet.js';
import { OPERATOR_RULES_CSV_TEMPLATE } from '../api/operatorRules.js';
import { searchDestinations } from '../api/geocode.js';
import {
  CUSTOM_SHEET_CSV_URL,
  DEFAULT_SHEET_PLACEHOLDER,
  OPERATOR_RULES_CSV_URL,
  DEFAULT_OPERATOR_RULES_PLACEHOLDER,
} from '../config.js';

function getStatusText(status, count, unit = '筆個人記錄') {
  switch (status) {
    case 'loaded':
      return { text: `已套用 ${count} ${unit}`, cls: 'is-high' };
    case 'loaded_empty':
      return { text: '已讀取 CSV，但暫無有效資料列', cls: 'is-low' };
    case 'invalid_url':
      return { text: '連結格式錯誤（疑為 /edit）', cls: 'is-full' };
    case 'error':
      return { text: '讀取失敗', cls: 'is-full' };
    default:
      return { text: '未設定', cls: 'is-unknown' };
  }
}

function downloadCsvFile(filename, content) {
  const blob = new Blob([`\uFEFF${content}`], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export function renderSettingsModal(container, {
  isOpen,
  storedUrl,
  sheetStatus,
  sheetRowCount,
  sheetError,
  operatorRulesUrl,
  operatorRulesStatus,
  operatorRulesCount,
  operatorRulesError,
  geminiApiKey,
  onSave,
  onClear,
  onSaveGeminiKey,
  onClearGeminiKey,
  onClose,
  onNotify,
}) {
  if (!isOpen) {
    container.innerHTML = '';
    return;
  }

  const badge = getStatusText(sheetStatus, sheetRowCount, '筆個人記錄');
  const opBadge = getStatusText(operatorRulesStatus, operatorRulesCount, '條通則');
  const trimmedKey = String(geminiApiKey || '').trim();
  const hasGeminiKey = Boolean(trimmedKey);
  const geminiBadgeText = hasGeminiKey
    ? `已設定（${maskApiKey(trimmedKey)}）`
    : '未設定';
  const configDefault =
    CUSTOM_SHEET_CSV_URL && CUSTOM_SHEET_CSV_URL !== DEFAULT_SHEET_PLACEHOLDER
      ? CUSTOM_SHEET_CSV_URL
      : '';
  const opConfigDefault =
    OPERATOR_RULES_CSV_URL && OPERATOR_RULES_CSV_URL !== DEFAULT_OPERATOR_RULES_PLACEHOLDER
      ? OPERATOR_RULES_CSV_URL
      : '';

  container.innerHTML = `
    <div class="modal-backdrop" id="settings-backdrop" role="dialog" aria-modal="true" aria-labelledby="settings-modal-title">
      <div class="settings-modal">
        <div class="settings-header">
          <h2 id="settings-modal-title" class="settings-title">個人資料與 API 設定</h2>
          <button id="settings-close-btn" class="nav-close-btn" type="button" aria-label="關閉設定">×</button>
        </div>

        <div class="settings-body">
          <div class="settings-status-row">
            <span class="settings-label">商場精準記錄（data）</span>
            <span class="nav-drawer-badge ${badge.cls}">${escapeHtml(badge.text)}</span>
          </div>

          <label for="sheet-url-input" class="settings-field-label">Google Sheet CSV 連結（data 分頁）</label>
          <input
            id="sheet-url-input"
            class="settings-input"
            type="url"
            inputmode="url"
            placeholder="https://docs.google.com/spreadsheets/d/e/.../pub?output=csv"
            value="${escapeHtml(storedUrl || configDefault)}"
          >
          ${sheetError ? `<p class="settings-error-note" role="alert">⚠️ ${escapeHtml(sheetError)}</p>` : ''}

          <div class="settings-status-row">
            <span class="settings-label">營運商通用規則（operator_rules）</span>
            <span class="nav-drawer-badge ${opBadge.cls}">${escapeHtml(opBadge.text)}</span>
          </div>

          <label for="operator-rules-url-input" class="settings-field-label">6 大營運商通用規則 CSV 連結</label>
          <input
            id="operator-rules-url-input"
            class="settings-input"
            type="url"
            inputmode="url"
            placeholder="https://docs.google.com/spreadsheets/d/e/.../pub?gid=...&single=true&output=csv"
            value="${escapeHtml(operatorRulesUrl || opConfigDefault)}"
          >
          ${operatorRulesError ? `<p class="settings-error-note" role="alert">⚠️ ${escapeHtml(operatorRulesError)}</p>` : ''}

          <p class="settings-hint">
            於 Google Sheet 點選「檔案 → 共用 → 發布至網絡 → 選擇分頁 → 逗號分隔值 (.csv)」。精準商場記錄優先於營運商通則；連結僅儲存在此手機本機，或寫入 <code>src/config.js</code>。
          </p>

          <div class="settings-actions">
            <button id="settings-save-btn" class="action-btn" type="button">儲存並重新讀取</button>
            <button id="settings-clear-btn" class="action-btn is-secondary" type="button">清除覆蓋</button>
          </div>

          <section class="settings-gemini-section" aria-label="Gemini API Key 設定">
            <div class="settings-status-row">
              <span class="settings-label">✨ Gemini API Key</span>
              <span id="gemini-key-status-badge" class="nav-drawer-badge ${hasGeminiKey ? 'is-high' : 'is-unknown'}">${escapeHtml(geminiBadgeText)}</span>
            </div>

            <label for="gemini-api-key-input" class="settings-field-label">Gemini API Key</label>
            <div class="secret-input-row">
              <input
                id="gemini-api-key-input"
                class="settings-input gemini-key-input"
                type="password"
                autocomplete="off"
                autocorrect="off"
                autocapitalize="off"
                spellcheck="false"
                placeholder="貼上 AIza... 開頭的 Gemini API Key"
                value="${escapeHtml(trimmedKey)}"
              >
              <button
                id="gemini-key-toggle-btn"
                class="secret-toggle-btn"
                type="button"
                aria-pressed="false"
                aria-label="顯示或隱藏 API Key"
              >顯示</button>
            </div>
            <p class="settings-hint">
              API Key 僅儲存在你的手機瀏覽器本機（<code>localStorage</code>），不會上傳至 GitHub 或任何第三方伺服器。
            </p>
            <div class="settings-actions">
              <button id="gemini-key-save-btn" class="action-btn" type="button">儲存 API Key</button>
              <button id="gemini-key-clear-btn" class="action-btn is-secondary" type="button">清除 Key</button>
            </div>
          </section>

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
            <div class="settings-template-title">data 分頁：基本 8 欄 ＋ 選填 5 欄（新增私營車場）</div>
            <code class="settings-code">park_id,match_name,hourly_weekday,hourly_weekend,day_night_park,mall_promo,notes,updated_at,lat,lng,address,height_limit,operator</code>
            <button id="settings-download-tpl-btn" class="tpl-download-btn" type="button">下載 data CSV 範本檔案</button>

            <div class="settings-template-title" style="margin-top: 6px;">operator_rules 分頁：固定 7 欄</div>
            <code class="settings-code">operator_id,operator_name,match_keywords,general_rates,promo_and_ev_rules,tips,updated_at</code>
            <button id="settings-download-op-tpl-btn" class="tpl-download-btn" type="button">下載 operator_rules 7 欄 CSV 範本</button>
          </div>
        </div>
      </div>
    </div>
  `;

  const backdrop = container.querySelector('#settings-backdrop');
  const input = container.querySelector('#sheet-url-input');
  const opInput = container.querySelector('#operator-rules-url-input');
  const geminiInput = container.querySelector('#gemini-api-key-input');
  const geminiToggleBtn = container.querySelector('#gemini-key-toggle-btn');
  const coordForm = container.querySelector('#coord-search-form');
  const coordInput = container.querySelector('#coord-query-input');
  const coordResults = container.querySelector('#coord-results');

  container.querySelector('#settings-close-btn')?.addEventListener('click', onClose);
  backdrop?.addEventListener('click', (e) => {
    if (e.target === backdrop) onClose();
  });

  container.querySelector('#settings-save-btn')?.addEventListener('click', () => {
    onSave({
      customUrl: input?.value || '',
      operatorRulesUrl: opInput?.value || '',
    });
  });

  container.querySelector('#settings-clear-btn')?.addEventListener('click', () => {
    onClear();
  });

  geminiToggleBtn?.addEventListener('click', () => {
    if (!geminiInput) return;
    const nextVisible = geminiInput.type === 'password';
    geminiInput.type = nextVisible ? 'text' : 'password';
    geminiToggleBtn.textContent = nextVisible ? '隱藏' : '顯示';
    geminiToggleBtn.setAttribute('aria-pressed', String(nextVisible));
  });

  container.querySelector('#gemini-key-save-btn')?.addEventListener('click', () => {
    onSaveGeminiKey?.(geminiInput?.value || '');
  });

  container.querySelector('#gemini-key-clear-btn')?.addEventListener('click', () => {
    onClearGeminiKey?.();
  });

  container.querySelector('#settings-download-tpl-btn')?.addEventListener('click', () => {
    downloadCsvFile('hk-park-custom-template.csv', CUSTOM_CSV_TEMPLATE);
  });

  container.querySelector('#settings-download-op-tpl-btn')?.addEventListener('click', () => {
    downloadCsvFile('hk-park-operator-rules-template.csv', OPERATOR_RULES_CSV_TEMPLATE);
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
