import { escapeHtml } from '../utils/format.js';
import { searchDestinations, getCurrentLocation } from '../api/geocode.js';

export function mountSearchBar(container, { onSelectDestination, onClearDestination, onNotify }) {
  let debounceTimer = null;
  let activeController = null;
  let latestSuggestions = [];
  let activeDestination = null;

  container.innerHTML = `
    <div class="search-wrapper">
      <form id="search-form" class="search-form" role="search" autocomplete="off">
        <div class="search-input-box">
          <span class="search-icon" aria-hidden="true">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round">
              <circle cx="11" cy="11" r="8"/>
              <line x1="21" y1="21" x2="16.65" y2="16.65"/>
            </svg>
          </span>
          <input
            id="dest-input"
            class="search-input"
            type="search"
            inputmode="search"
            enterkeyhint="search"
            placeholder="輸入商場、屋苑或地標（如：時代廣場）"
            aria-label="搜尋目的地"
            aria-autocomplete="list"
            aria-controls="suggestions-dropdown"
          >
          <button id="search-clear-btn" class="search-clear-btn" type="button" aria-label="清除搜尋文字" hidden>×</button>
        </div>
        <button id="gps-btn" class="gps-btn" type="button" aria-label="使用目前 GPS 位置" title="目前位置">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <circle cx="12" cy="12" r="3"/>
            <path d="M12 2v3M12 19v3M2 12h3M19 12h3"/>
            <circle cx="12" cy="12" r="7"/>
          </svg>
        </button>
      </form>
      <div id="suggestions-dropdown" class="suggestions-dropdown" role="listbox" hidden></div>
    </div>
    <div id="active-dest-bar" class="active-dest-bar" hidden>
      <span class="active-dest-text">
        <span class="active-dest-label">目的地：</span><span id="active-dest-name"></span>
      </span>
      <button id="active-dest-clear" class="active-dest-clear" type="button">更改</button>
    </div>
  `;

  const form = container.querySelector('#search-form');
  const input = container.querySelector('#dest-input');
  const clearBtn = container.querySelector('#search-clear-btn');
  const gpsBtn = container.querySelector('#gps-btn');
  const dropdown = container.querySelector('#suggestions-dropdown');
  const activeBar = container.querySelector('#active-dest-bar');
  const activeName = container.querySelector('#active-dest-name');
  const activeClear = container.querySelector('#active-dest-clear');

  function closeDropdown() {
    dropdown.hidden = true;
    dropdown.innerHTML = '';
  }

  function renderStatus(text) {
    dropdown.innerHTML = `<div class="suggestion-status">${escapeHtml(text)}</div>`;
    dropdown.hidden = false;
  }

  function renderSuggestions(items) {
    latestSuggestions = items;
    if (!items.length) {
      renderStatus('找不到相關香港地點，請嘗試更完整名稱或英文。');
      return;
    }

    dropdown.innerHTML = items
      .map(
        (item, idx) => `
        <button type="button" class="suggestion-item" role="option" data-idx="${idx}">
          <div class="suggestion-main">
            <div class="suggestion-title">${escapeHtml(item.name)}</div>
            <div class="suggestion-sub">${escapeHtml(item.address)}</div>
          </div>
          <span class="suggestion-source">${escapeHtml(item.source)}</span>
        </button>
      `
      )
      .join('');
    dropdown.hidden = false;
  }

  async function runLookup(query, { autoSelectFirst = false } = {}) {
    const trimmed = query.trim();
    if (!trimmed) {
      closeDropdown();
      return;
    }

    if (activeController) activeController.abort();
    activeController = new AbortController();
    renderStatus('正在搜尋香港地址…');

    try {
      const results = await searchDestinations(trimmed, activeController.signal);
      if (autoSelectFirst && results.length > 0) {
        selectDestination(results[0]);
        return;
      }
      renderSuggestions(results);
    } catch (err) {
      if (err?.name === 'AbortError') return;
      renderStatus('搜尋服務暫時未能連線，請稍後再試。');
    }
  }

  function selectDestination(dest) {
    activeDestination = dest;
    input.value = dest.isGps ? '' : dest.name;
    clearBtn.hidden = !input.value;
    activeName.textContent = dest.name;
    activeBar.hidden = false;
    closeDropdown();
    input.blur();
    onSelectDestination(dest);
  }

  input.addEventListener('input', () => {
    const val = input.value;
    clearBtn.hidden = !val;
    window.clearTimeout(debounceTimer);
    if (!val.trim()) {
      if (activeController) activeController.abort();
      closeDropdown();
      return;
    }
    debounceTimer = window.setTimeout(() => runLookup(val), 350);
  });

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    window.clearTimeout(debounceTimer);
    const val = input.value.trim();
    if (!val) return;
    runLookup(val, { autoSelectFirst: true });
  });

  clearBtn.addEventListener('click', () => {
    input.value = '';
    clearBtn.hidden = true;
    closeDropdown();
    input.focus();
  });

  activeClear.addEventListener('click', () => {
    activeDestination = null;
    activeBar.hidden = true;
    input.value = '';
    clearBtn.hidden = true;
    closeDropdown();
    onClearDestination();
    input.focus();
  });

  dropdown.addEventListener('click', (e) => {
    const btn = e.target.closest('.suggestion-item');
    if (!btn) return;
    const item = latestSuggestions[Number(btn.dataset.idx)];
    if (item) selectDestination(item);
  });

  gpsBtn.addEventListener('click', async () => {
    gpsBtn.classList.add('is-loading');
    onNotify('正在取得目前位置…');
    try {
      const dest = await getCurrentLocation();
      selectDestination(dest);
    } catch (err) {
      onNotify(err?.message || '定位失敗，請手動輸入目的地。');
    } finally {
      gpsBtn.classList.remove('is-loading');
    }
  });

  document.addEventListener('click', (e) => {
    if (!container.contains(e.target)) {
      closeDropdown();
    }
  });

  return {
    setDestination(dest) {
      activeDestination = dest;
      if (dest) {
        input.value = dest.isGps ? '' : dest.name;
        clearBtn.hidden = !input.value;
        activeName.textContent = dest.name;
        activeBar.hidden = false;
      } else {
        activeBar.hidden = true;
        input.value = '';
        clearBtn.hidden = true;
      }
      closeDropdown();
    },
    getDestination() {
      return activeDestination;
    },
  };
}
