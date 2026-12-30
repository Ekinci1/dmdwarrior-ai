import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const LOADER_SOURCE = await readFile(path.join(ROOT, 'web', 'embed', 'loader.js'), 'utf8');

class FakeElement {
  constructor(tagName, doc) {
    this.tagName = String(tagName).toUpperCase();
    this.ownerDocument = doc;
    this.attributes = new Map();
    this.children = [];
    this.listeners = new Map();
    this.textContent = '';
    this.className = '';
    this.parentNode = null;
  }
  setAttribute(name, value) { this.attributes.set(name, String(value)); }
  getAttribute(name) { return this.attributes.has(name) ? this.attributes.get(name) : null; }
  appendChild(child) { child.parentNode = this; this.children.push(child); return child; }
  replaceChildren(...nodes) {
    this.children = [];
    for (const node of nodes) { node.parentNode = this; this.children.push(node); }
  }
  addEventListener(type, fn) {
    if (!this.listeners.has(type)) this.listeners.set(type, []);
    this.listeners.get(type).push(fn);
  }
  dispatch(type, event = {}) {
    for (const fn of this.listeners.get(type) || []) fn(event);
  }
  click() { this.dispatch('click', { preventDefault() {} }); }
  queryAll(predicate) {
    const out = [];
    const walk = (el) => {
      if (predicate(el)) out.push(el);
      for (const child of el.children) walk(child);
    };
    walk(this);
    return out;
  }
}

class FakeDocument {
  constructor({ lang = 'en', scriptSrc = 'https://ai.dmdwarrior.com/embed/loader.js' } = {}) {
    this.readyState = 'complete';
    this.documentElement = { lang, children: [] };
    this.head = new FakeElement('head', this);
    this.currentScript = { src: scriptSrc };
    this.placeholders = [];
    this.domListeners = new Map();
  }
  createElement(tag) { return new FakeElement(tag, this); }
  querySelectorAll(selector) {
    if (selector === '[data-dmdwarrior-ai]') return this.placeholders;
    if (selector === 'script[src*="/embed/loader.js"]') return [this.currentScript];
    return [];
  }
  querySelector(selector) {
    const attrMatch = selector.match(/^([a-z]+)\[([^\]=]+)="([^"]+)"\]$/i);
    if (!attrMatch) return null;
    const [, tag, attr, value] = attrMatch;
    const found = this.head.queryAll((el) => el.tagName === tag.toUpperCase() && el.getAttribute(attr) === value);
    return found[0] || null;
  }
  addEventListener(type, fn) {
    if (!this.domListeners.has(type)) this.domListeners.set(type, []);
    this.domListeners.get(type).push(fn);
  }
}

function makePlaceholder(doc, attrs = {}) {
  const el = new FakeElement('div', doc);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  doc.placeholders.push(el);
  return el;
}

function runLoader({ doc, windowExtras = {}, IntersectionObserverImpl = undefined } = {}) {
  const context = {
    window: null,
    document: doc,
    navigator: { language: 'en-US', languages: ['en-US'] },
    URL,
    console,
    Promise,
    Array,
    Object,
    String,
    setTimeout,
    clearTimeout,
  };
  if (IntersectionObserverImpl) context.IntersectionObserver = IntersectionObserverImpl;
  context.window = context;
  context.self = context;
  Object.assign(context, windowExtras);
  vm.createContext(context);
  vm.runInNewContext(LOADER_SOURCE, context, { filename: 'loader.js' });
  return context;
}

function textOf(el) {
  return el.queryAll((node) => node.tagName === 'SPAN' || node.tagName === 'BUTTON').map((n) => n.textContent).join(' ');
}

function findButton(container) {
  return container.queryAll((el) => el.tagName === 'BUTTON')[0] || null;
}

test('loader renders localized launcher buttons without loading widget assets', async () => {
  const doc = new FakeDocument({ lang: 'en' });
  const en = makePlaceholder(doc, { 'data-dmdwarrior-ai': '', 'data-locale': 'en' });
  const tr = makePlaceholder(doc, { 'data-dmdwarrior-ai': '', 'data-locale': 'tr-TR' });
  const ar = makePlaceholder(doc, { 'data-dmdwarrior-ai': '', 'data-locale': 'ar' });
  const fallback = makePlaceholder(doc, { 'data-dmdwarrior-ai': '' });
  const custom = makePlaceholder(doc, { 'data-dmdwarrior-ai': '', 'data-locale': 'de', 'data-label': 'Custom label', 'data-theme': 'dark' });
  runLoader({ doc });

  for (const container of [en, tr, ar, fallback, custom]) {
    assert.equal(container.getAttribute('data-ddw-initialized'), '1');
    assert.equal(container.getAttribute('data-ddw-state'), 'lazy');
    assert.ok(findButton(container), 'launcher button created');
  }
  assert.equal(textOf(findButton(en)).includes('Search DMDWarrior with AI'), true);
  assert.equal(textOf(findButton(tr)).includes('DMDWarrior AI ile ara'), true);
  assert.equal(textOf(findButton(ar)).includes('ابحث في DMDWarrior بالذكاء الاصطناعي'), true);
  assert.equal(textOf(findButton(fallback)).includes('Search DMDWarrior with AI'), true);
  assert.equal(textOf(findButton(custom)).includes('Custom label'), true);

  const arLauncher = ar.children[0];
  assert.equal(arLauncher.getAttribute('lang'), 'ar');
  assert.equal(arLauncher.getAttribute('dir'), 'rtl');
  assert.equal(en.children[0].getAttribute('dir'), 'ltr');
  assert.equal(custom.children[0].getAttribute('data-theme'), 'dark');

  // Only the tiny external launcher CSS is injected (no inline style under strict CSP);
  // full widget CSS, widget JS and locale files stay lazy.
  const launcherCss = doc.querySelector('link[data-ddw-launcher-css="1"]');
  assert.ok(launcherCss);
  assert.equal(launcherCss.href, 'https://ai.dmdwarrior.com/embed/launcher.css');
  assert.equal(doc.head.queryAll((el) => el.tagName === 'STYLE').length, 0);
  assert.equal(doc.querySelector('link[data-ddw-css="1"]'), null);
  assert.equal(doc.querySelector('script[data-ddw-js="1"]'), null);
});

test('interaction lazy mode loads widget assets only once on click and queues each widget', async () => {
  const doc = new FakeDocument();
  const first = makePlaceholder(doc, { 'data-dmdwarrior-ai': '', 'data-locale': 'en' });
  const second = makePlaceholder(doc, { 'data-dmdwarrior-ai': '', 'data-locale': 'tr' });
  const ctx = runLoader({ doc });
  assert.equal(ctx.__ddwQueue, undefined);

  findButton(first).click();
  assert.equal(first.getAttribute('data-ddw-state'), 'loading');
  assert.equal(ctx.__ddwQueue.length, 1);
  assert.equal(ctx.__ddwQueue[0].config.locale, 'en');
  assert.equal(ctx.__ddwQueue[0].config.baseUrl, 'https://ai.dmdwarrior.com');
  assert.equal(ctx.__ddwQueue[0].config.apiBase, 'https://ai.dmdwarrior.com');
  assert.equal(ctx.__ddwQueue[0].config.theme, 'auto');
  assert.ok(doc.querySelector('link[data-ddw-css="1"]'));
  assert.ok(doc.querySelector('script[data-ddw-js="1"]'));
  const link = doc.querySelector('link[data-ddw-css="1"]');
  const script = doc.querySelector('script[data-ddw-js="1"]');
  assert.equal(link.href, 'https://ai.dmdwarrior.com/ui/app.css');
  assert.equal(script.src, 'https://ai.dmdwarrior.com/embed/widget.js');
  assert.equal(script.type, 'module');

  findButton(second).click();
  assert.equal(ctx.__ddwQueue.length, 2);
  assert.equal(ctx.__ddwQueue[1].config.locale, 'tr');
  const links = doc.head.queryAll((el) => el.tagName === 'LINK' && el.getAttribute('data-ddw-css') === '1');
  const scripts = doc.head.queryAll((el) => el.tagName === 'SCRIPT' && el.getAttribute('data-ddw-js') === '1');
  assert.equal(links.length, 1, 'widget CSS injected once');
  assert.equal(scripts.length, 1, 'widget JS injected once');

  // Clicking the same container again must not queue a second mount.
  findButton(first).click();
  assert.equal(ctx.__ddwQueue.length, 2);
});

test('loader calls an already-loaded widget module directly and handles promise success', async () => {
  const doc = new FakeDocument();
  const container = makePlaceholder(doc, { 'data-dmdwarrior-ai': '', 'data-locale': 'fr' });
  const calls = [];
  const ctx = runLoader({
    doc,
    windowExtras: {
      __ddwMount: async (el, config) => { calls.push({ el, config }); return { ok: true }; },
    },
  });
  findButton(container).click();
  assert.equal(calls.length, 1);
  assert.equal(calls[0].el, container);
  assert.equal(calls[0].config.locale, 'fr');
  assert.equal(container.getAttribute('data-ddw-state'), 'loading');
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(container.getAttribute('data-ddw-state'), 'ready');
  assert.equal(ctx.__ddwQueue, undefined);
});

test('visible lazy mode uses IntersectionObserver and loads assets only when intersecting', async () => {
  const doc = new FakeDocument();
  const container = makePlaceholder(doc, { 'data-dmdwarrior-ai': '', 'data-lazy': 'visible', 'data-locale': 'es' });
  let observerCallback = null;
  let observed = null;
  let disconnected = false;
  class FakeIntersectionObserver {
    constructor(callback) { observerCallback = callback; }
    observe(el) { observed = el; }
    disconnect() { disconnected = true; }
  }
  const ctx = runLoader({ doc, IntersectionObserverImpl: FakeIntersectionObserver });
  assert.ok(observed);
  assert.equal(ctx.__ddwQueue, undefined);
  assert.equal(doc.querySelector('link[data-ddw-css="1"]'), null);

  observerCallback([{ isIntersecting: false }]);
  assert.equal(ctx.__ddwQueue, undefined);
  observerCallback([{ isIntersecting: true }]);
  assert.equal(disconnected, true);
  assert.equal(container.getAttribute('data-ddw-state'), 'loading');
  assert.equal(ctx.__ddwQueue.length, 1);
  assert.equal(ctx.__ddwQueue[0].config.locale, 'es');
  assert.ok(doc.querySelector('link[data-ddw-css="1"]'));
});

test('loader preserves existing head tags (canonical/hreflang) and resolves script base URL', async () => {
  const doc = new FakeDocument({ scriptSrc: 'http://127.0.0.1:3000/embed/loader.js' });
  const canonical = doc.createElement('link');
  canonical.setAttribute('rel', 'canonical');
  canonical.href = '/preview/wordpress';
  const hreflang = doc.createElement('link');
  hreflang.setAttribute('rel', 'alternate');
  hreflang.setAttribute('hreflang', 'tr');
  doc.head.appendChild(canonical);
  doc.head.appendChild(hreflang);
  const container = makePlaceholder(doc, { 'data-dmdwarrior-ai': '', 'data-locale': 'tr' });
  const ctx = runLoader({ doc });
  findButton(container).click();
  assert.equal(ctx.__ddwQueue[0].config.baseUrl, 'http://127.0.0.1:3000');
  assert.equal(doc.head.children.includes(canonical), true);
  assert.equal(doc.head.children.includes(hreflang), true);
  assert.equal(canonical.href, '/preview/wordpress');
  assert.equal(hreflang.getAttribute('hreflang'), 'tr');
  assert.equal(doc.querySelector('link[data-ddw-css="1"]').href, 'http://127.0.0.1:3000/ui/app.css');
});

test('loader is idempotent and uses document language fallback', async () => {
  const doc = new FakeDocument({ lang: 'de' });
  const container = makePlaceholder(doc, { 'data-dmdwarrior-ai': '' });
  const ctx = runLoader({ doc });
  const label = textOf(findButton(container));
  assert.equal(label.includes('DMDWarrior mit KI durchsuchen'), true);
  assert.equal(container.getAttribute('data-ddw-initialized'), '1');
  // Re-running the same script in the same window is a no-op.
  vm.runInNewContext(LOADER_SOURCE, ctx, { filename: 'loader.js' });
  assert.equal(container.children.length, 1);
  assert.equal(doc.head.queryAll((el) => el.getAttribute('data-ddw-launcher-css') === '1').length, 1);
});
