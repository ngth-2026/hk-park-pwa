const KEYS = {
  recentDestinations: 'hk_park_recent_v1',
  theme: 'hk_park_theme_v1',
  radius: 'hk_park_radius_v1',
  customSheetUrl: 'hk_park_custom_sheet_url_v1',
  operatorRulesUrl: 'hk_park_operator_rules_url_v1',
  geminiApiKey: 'hk_park_gemini_api_key_v1',
};

const MAX_RECENT = 6;

function readJson(key, fallback) {
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function writeJson(key, value) {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore storage quota / private mode failures
  }
}

export function loadRecentDestinations() {
  const list = readJson(KEYS.recentDestinations, []);
  return Array.isArray(list) ? list.filter((x) => x && Number.isFinite(x.lat) && Number.isFinite(x.lng)) : [];
}

export function saveRecentDestination(dest) {
  if (!dest || dest.isGps || !dest.name) return loadRecentDestinations();
  const current = loadRecentDestinations().filter(
    (item) => !(item.name === dest.name && Math.abs(item.lat - dest.lat) < 0.0005 && Math.abs(item.lng - dest.lng) < 0.0005)
  );
  const next = [
    {
      name: dest.name,
      address: dest.address || '',
      lat: dest.lat,
      lng: dest.lng,
      source: dest.source || '常用',
    },
    ...current,
  ].slice(0, MAX_RECENT);
  writeJson(KEYS.recentDestinations, next);
  return next;
}

export function clearRecentDestinations() {
  writeJson(KEYS.recentDestinations, []);
}

export function loadTheme() {
  try {
    const val = window.localStorage.getItem(KEYS.theme);
    return val === 'light' || val === 'dark' || val === 'auto' ? val : 'auto';
  } catch {
    return 'auto';
  }
}

export function saveTheme(theme) {
  try {
    window.localStorage.setItem(KEYS.theme, theme);
  } catch {
    // ignore
  }
}

export function loadRadius() {
  try {
    const val = Number(window.localStorage.getItem(KEYS.radius));
    return [300, 500, 800, 1200].includes(val) ? val : 500;
  } catch {
    return 500;
  }
}

export function saveRadius(radius) {
  try {
    window.localStorage.setItem(KEYS.radius, String(radius));
  } catch {
    // ignore
  }
}

export function loadCustomSheetUrl() {
  try {
    const val = window.localStorage.getItem(KEYS.customSheetUrl);
    return val ? val.trim() : '';
  } catch {
    return '';
  }
}

export function saveCustomSheetUrl(url) {
  try {
    const trimmed = String(url || '').trim();
    if (!trimmed) {
      window.localStorage.removeItem(KEYS.customSheetUrl);
    } else {
      window.localStorage.setItem(KEYS.customSheetUrl, trimmed);
    }
  } catch {
    // ignore
  }
}

export function loadOperatorRulesUrl() {
  try {
    const val = window.localStorage.getItem(KEYS.operatorRulesUrl);
    return val ? val.trim() : '';
  } catch {
    return '';
  }
}

export function saveOperatorRulesUrl(url) {
  try {
    const trimmed = String(url || '').trim();
    if (!trimmed) {
      window.localStorage.removeItem(KEYS.operatorRulesUrl);
    } else {
      window.localStorage.setItem(KEYS.operatorRulesUrl, trimmed);
    }
  } catch {
    // ignore
  }
}

export function loadGeminiApiKey() {
  try {
    const val = window.localStorage.getItem(KEYS.geminiApiKey);
    return val ? val.trim() : '';
  } catch {
    return '';
  }
}

export function saveGeminiApiKey(apiKey) {
  try {
    const trimmed = String(apiKey || '').trim();
    if (!trimmed) {
      window.localStorage.removeItem(KEYS.geminiApiKey);
    } else {
      window.localStorage.setItem(KEYS.geminiApiKey, trimmed);
    }
  } catch {
    // ignore
  }
}

export function maskApiKey(apiKey) {
  const s = String(apiKey || '').trim();
  if (!s) return '';
  if (s.length >= 10) return `${s.slice(0, 4)}…${s.slice(-4)}`;
  return '••••';
}
