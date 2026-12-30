import test from 'node:test';
import assert from 'node:assert/strict';
import {
  THEME_STORAGE_KEY,
  normalizeTheme,
  readStoredTheme,
  storeTheme,
} from '../../web/ui/ui-app.js';

function memoryStorage(initial = {}) {
  const data = new Map(Object.entries(initial));
  return {
    getItem(key) { return data.has(key) ? data.get(key) : null; },
    setItem(key, value) { data.set(key, String(value)); },
    keys() { return [...data.keys()]; },
  };
}

test('theme helpers accept only light, dark and system and use only the ddw-theme key', () => {
  assert.equal(normalizeTheme('light'), 'light');
  assert.equal(normalizeTheme('dark'), 'dark');
  assert.equal(normalizeTheme('system'), 'system');
  assert.equal(normalizeTheme('auto'), 'system');
  assert.equal(normalizeTheme('anything'), 'system');
  assert.equal(THEME_STORAGE_KEY, 'ddw-theme');

  const storage = memoryStorage();
  assert.equal(readStoredTheme(storage), 'system');
  storeTheme('dark', storage);
  assert.deepEqual(storage.keys(), ['ddw-theme']);
  assert.equal(storage.getItem('ddw-theme'), 'dark');
  assert.equal(readStoredTheme(storage), 'dark');
  storeTheme('light', storage);
  assert.deepEqual(storage.keys(), ['ddw-theme']);
  assert.equal(readStoredTheme(storage), 'light');
});

test('theme storage handles invalid values and unavailable storage gracefully', () => {
  assert.equal(readStoredTheme(memoryStorage({ 'ddw-theme': 'weird' })), 'system');
  assert.equal(readStoredTheme(memoryStorage({ 'ddw-theme': 'dark' })), 'dark');
  const broken = {
    getItem() { throw new Error('blocked'); },
    setItem() { throw new Error('blocked'); },
  };
  assert.equal(readStoredTheme(broken), 'system');
  assert.doesNotThrow(() => storeTheme('light', broken));
  assert.equal(readStoredTheme(null), 'system');
});
