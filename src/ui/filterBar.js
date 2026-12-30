const RADIUS_OPTIONS = [
  { value: 300, label: '300m' },
  { value: 500, label: '500m' },
  { value: 800, label: '800m' },
  { value: 1200, label: '1.2km' },
];

export function renderFilterBar(container, state, handlers) {
  const radiusButtons = RADIUS_OPTIONS.map(
    (opt) => `
      <button
        type="button"
        class="pill-btn ${state.radius === opt.value ? 'is-active' : ''}"
        data-radius="${opt.value}"
        aria-pressed="${state.radius === opt.value}"
      >${opt.label}</button>
    `
  ).join('');

  const showEvFilter = state.mode === 'all' || state.mode === 'carpark';

  container.innerHTML = `
    <div class="mode-tabs" role="tablist" aria-label="泊車類型">
      <button
        type="button"
        role="tab"
        id="tab-all"
        class="mode-tab ${state.mode === 'all' ? 'is-active' : ''}"
        data-mode="all"
        aria-selected="${state.mode === 'all'}"
      >全部</button>
      <button
        type="button"
        role="tab"
        id="tab-carpark"
        class="mode-tab ${state.mode === 'carpark' ? 'is-active' : ''}"
        data-mode="carpark"
        aria-selected="${state.mode === 'carpark'}"
      >🏢 停車場</button>
      <button
        type="button"
        role="tab"
        id="tab-meter"
        class="mode-tab ${state.mode === 'meter' ? 'is-active' : ''}"
        data-mode="meter"
        aria-selected="${state.mode === 'meter'}"
      >🅿️ 路邊咪錶</button>
    </div>

    <div class="filter-row" aria-label="搜尋範圍">
      ${radiusButtons}
    </div>

    <div class="filter-row is-toggles" aria-label="篩選與排序條件">
      <button
        id="toggle-live-vacancy"
        type="button"
        class="pill-btn ${state.onlyAvailable ? 'is-active' : ''}"
        data-toggle="available"
        aria-pressed="${state.onlyAvailable}"
      >只顯示有實時空位</button>
      ${
        showEvFilter
          ? `
        <button
          type="button"
          class="pill-btn pill-ev ${state.onlyEv ? 'is-active' : ''}"
          data-toggle="ev"
          aria-pressed="${state.onlyEv}"
        >EV 充電</button>
      `
          : ''
      }
      <button
        type="button"
        class="pill-btn"
        data-toggle="sort"
        aria-label="切換排序方式"
      >${state.sortBy === 'distance' ? '排序：最近 ↓' : '排序：最多位 ↓'}</button>
    </div>
  `;

  container.onclick = (e) => {
    const modeBtn = e.target.closest('[data-mode]');
    if (modeBtn) {
      handlers.onModeChange(modeBtn.dataset.mode);
      return;
    }
    const radiusBtn = e.target.closest('[data-radius]');
    if (radiusBtn) {
      handlers.onRadiusChange(Number(radiusBtn.dataset.radius));
      return;
    }
    const toggleBtn = e.target.closest('[data-toggle]');
    if (toggleBtn) {
      const kind = toggleBtn.dataset.toggle;
      if (kind === 'available') handlers.onToggleAvailable();
      else if (kind === 'ev') handlers.onToggleEv();
      else if (kind === 'sort') handlers.onToggleSort();
    }
  };
}
