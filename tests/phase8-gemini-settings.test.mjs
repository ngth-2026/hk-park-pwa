import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

import {
  maskApiKey,
  loadGeminiApiKey,
  saveGeminiApiKey,
} from '../src/utils/storage.js';
import { renderSettingsModal } from '../src/ui/settingsModal.js';

function createMockLocalStorage() {
  const store = new Map();
  return {
    getItem(k) {
      return store.has(k) ? store.get(k) : null;
    },
    setItem(k, v) {
      store.set(k, String(v));
    },
    removeItem(k) {
      store.delete(k);
    },
  };
}

test('maskApiKey masks empty, short, and standard Gemini API keys cleanly', () => {
  assert.equal(maskApiKey(''), '');
  assert.equal(maskApiKey('   '), '');
  assert.equal(maskApiKey('123456'), '••••');
  assert.equal(maskApiKey('AIzaSyDummyTestKey123456'), 'AIza…3456');
});

test('loadGeminiApiKey and saveGeminiApiKey persist, trim, and clear in localStorage', () => {
  const origWindow = globalThis.window;
  try {
    globalThis.window = { localStorage: createMockLocalStorage() };
    assert.equal(loadGeminiApiKey(), '');

    saveGeminiApiKey('  AIzaSyTestKey987654  ');
    assert.equal(loadGeminiApiKey(), 'AIzaSyTestKey987654');

    saveGeminiApiKey('   ');
    assert.equal(loadGeminiApiKey(), '');
  } finally {
    globalThis.window = origWindow;
  }
});

test('renderSettingsModal includes Gemini API Key password input, toggle, save/clear buttons, and masked badge', () => {
  const container = {
    innerHTML: '',
    querySelector() {
      return null;
    },
  };

  renderSettingsModal(container, {
    isOpen: true,
    storedUrl: '',
    sheetStatus: 'unconfigured',
    sheetRowCount: 0,
    sheetError: '',
    operatorRulesUrl: '',
    operatorRulesStatus: 'unconfigured',
    operatorRulesCount: 0,
    operatorRulesError: '',
    geminiApiKey: 'AIzaSyDummyTestKey123456',
    onSave() {},
    onClear() {},
    onSaveGeminiKey() {},
    onClearGeminiKey() {},
    onClose() {},
    onNotify() {},
  });

  assert.match(container.innerHTML, /id="gemini-api-key-input"/);
  assert.match(container.innerHTML, /type="password"/);
  assert.match(container.innerHTML, /id="gemini-key-toggle-btn"/);
  assert.match(container.innerHTML, /id="gemini-key-save-btn"/);
  assert.match(container.innerHTML, /id="gemini-key-clear-btn"/);
  assert.match(container.innerHTML, /已設定（AIza…3456）/);
  assert.match(container.innerHTML, /個人資料與 API 設定/);
});

test('Service Worker bypasses HTTP cache, auto-reloads on updates, and settings button reflects new title', async () => {
  const sw = await readFile(path.join(ROOT, 'public/sw.js'), 'utf8');
  const mainJs = await readFile(path.join(ROOT, 'src/main.js'), 'utf8');
  const html = await readFile(path.join(ROOT, 'index.html'), 'utf8');

  assert.match(sw, /cache:\s*['"]no-cache['"]/);
  assert.match(mainJs, /updateViaCache:\s*['"]none['"]/);
  assert.match(mainJs, /controllerchange/);
  assert.match(html, /id="settings-btn"[^>]*aria-label="個人資料與 API 設定"[^>]*title="個人資料與 API 設定"/);
});
