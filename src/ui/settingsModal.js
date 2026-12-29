import { escapeHtml } from '../utils/format.js';
import { CUSTOM_CSV_TEMPLATE } from '../api/customSheet.js';
import { CUSTOM_SHEET_CSV_URL, DEFAULT_SHEET_PLACEHOLDER } from '../config.js';

function getStatusText(status, count) {
  switch (status) {
    case 'loaded':
      return { text: `已套用 ${count} 筆個人記錄`, cls: 'is-high' };
    case 'loaded_empty':
      return { text: '已讀取 CSV，但暫無有效資料列', cls: 'is-low' };
    case 'error':
      return { text: '暫未能讀取連結，已靜默顯示政府資料', cls: 'is-full' };
    default:
      return { text: '未設定（僅顯示政府開放數據）', cls: 'is-unknown' };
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
            於 Google Sheet 點選「檔案 → 共用 → 發布至網絡 → 逗號分隔值 (.csv)」，將連結貼上即可。連結僅儲存在此手機本機，或可直接寫入 <code>src/config.js</code>。
          </p>

          <div class="settings-actions">
            <button id="settings-save-btn" class="action-btn" type="button">儲存並重新讀取</button>
            <button id="settings-clear-btn" class="action-btn is-secondary" type="button">清除連結</button>
          </div>

          <div class="settings-template-section">
            <div class="settings-template-title">固定 8 個 CSV 欄位標題</div>
            <code class="settings-code">park_id,match_name,hourly_weekday,hourly_weekend,day_night_park,mall_promo,notes,updated_at</code>
            <button id="settings-download-tpl-btn" class="tpl-download-btn" type="button">下載 CSV 範本檔案</button>
          </div>
        </div>
      </div>
    </div>
  `;

  const backdrop = container.querySelector('#settings-backdrop');
  const input = container.querySelector('#sheet-url-input');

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
}
