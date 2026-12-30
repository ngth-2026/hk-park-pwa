import test from 'node:test';
import assert from 'node:assert/strict';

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
