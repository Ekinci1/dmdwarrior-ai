#!/usr/bin/env node
/**
 * Phase 8 UI browser audit (Chrome/Edge headless via built-in DevTools protocol, no extra deps).
 *
 * Covers:
 *  - 10 canonical locale URLs: localized SSR hydration, lang/dir, RTL, 320/768/1280 overflow
 *  - theme selector + only-ddw-theme localStorage persistence
 *  - grounded conversation, source cards, loading, clarification, follow-up context,
 *    exact NCT/exon tokens, medical advice, no_results, error+retry, New Conversation,
 *    reload clearing, all four topic cards
 *  - language switching via real crawlable links and context reset
 *  - WordPress preview lazy-loading, untouched canonical/hreflang, widget conversation
 *  - LCP/CLS/INP, resources, screenshots
 *
 * Writes docs/phases/artifacts/phase8-ui-browser-audit.json and phase8-preview-*.png.
 */
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { access, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { gzipSync } from 'node:zlib';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { buildRuntime } from '../../src/server/runtime.js';
import { SUPPORTED_LOCALES, LOCALE_ROUTES, HREFLANG_BY_LOCALE, localeDirection, headerNavItems, languageLinkLabel } from '../../web/ui/ui-core.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const ARTIFACTS = path.join(ROOT, 'docs', 'phases', 'artifacts');
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const failures = [];
const checks = [];
function check(name, ok, detail = null) {
  const entry = { name, ok: Boolean(ok), ...(detail !== null && detail !== undefined ? { detail } : {}) };
  checks.push(entry);
  if (!ok) failures.push(entry);
}

function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.once('error', reject);
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
  });
}

async function findChrome() {
  const candidates = [
    process.env.CHROME_PATH,
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
  ].filter(Boolean);
  for (const candidate of candidates) {
    try {
      await access(candidate);
      return candidate;
    } catch { /* try next */ }
  }
  return null;
}

class CDP {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.nextId = 1;
    this.pending = new Map();
    this.handlers = new Map();
    this.ready = new Promise((resolve, reject) => {
      this.ws.onopen = () => resolve();
      this.ws.onerror = (ev) => reject(new Error(`CDP websocket error: ${ev?.message || 'unknown'}`));
    });
    this.ws.onmessage = (event) => {
      const msg = JSON.parse(event.data);
      if (msg.id) {
        const pending = this.pending.get(msg.id);
        if (!pending) return;
        this.pending.delete(msg.id);
        if (msg.error) pending.reject(new Error(`${msg.error.message || 'CDP error'} (${msg.error.code || ''})`));
        else pending.resolve(msg.result);
        return;
      }
      const list = this.handlers.get(msg.method) || [];
      for (const fn of list) fn(msg.params);
    };
  }
  async open() { await this.ready; }
  send(method, params = {}) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  on(method, fn) {
    if (!this.handlers.has(method)) this.handlers.set(method, []);
    this.handlers.get(method).push(fn);
  }
  close() {
    try { this.ws.close(); } catch { /* ignore */ }
  }
}

async function evaluate(cdp, expression) {
  const result = await cdp.send('Runtime.evaluate', {
    expression,
    awaitPromise: true,
    returnByValue: true,
    userGesture: true,
  });
  if (result.exceptionDetails) {
    throw new Error(`Evaluate failed: ${result.exceptionDetails.text || ''} ${result.exceptionDetails.exception?.description || ''}`);
  }
  return result.result?.value;
}

async function waitFor(cdp, expression, timeoutMs = 15_000) {
  const started = Date.now();
  let lastError = null;
  while (Date.now() - started < timeoutMs) {
    try {
      const value = await evaluate(cdp, expression);
      if (value) return value;
    } catch (err) {
      lastError = err;
    }
    await sleep(100);
  }
  throw new Error(`Timed out waiting for: ${expression}${lastError ? ` (${lastError.message})` : ''}`);
}

async function navigate(cdp, url) {
  await cdp.send('Page.navigate', { url });
  await waitFor(cdp, `document.readyState === 'complete'`, 20_000);
}

async function waitHydrated(cdp, timeoutMs = 20_000) {
  await waitFor(cdp, `!!document.querySelector('.ddw-root[data-ddw-mounted="1"]')`, timeoutMs);
}

async function setViewport(cdp, width, height = 900) {
  await cdp.send('Emulation.setDeviceMetricsOverride', {
    width,
    height,
    deviceScaleFactor: 1,
    mobile: width <= 480,
    screenWidth: width,
    screenHeight: height,
  });
  await sleep(80);
}

async function overflowReport(cdp) {
  return evaluate(cdp, `(() => {
    const vw = window.innerWidth;
    const docOverflow = document.documentElement.scrollWidth > vw + 1 || document.body.scrollWidth > vw + 1;
    const offenders = [];
    for (const el of document.querySelectorAll('.ddw-root *, .ddw-launcher *')) {
      const style = getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden') continue;
      const rect = el.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) continue;
      if (rect.right > vw + 1 || rect.left < -1) {
        offenders.push({
          tag: el.tagName.toLowerCase(),
          cls: typeof el.className === 'string' ? el.className : '',
          left: Math.round(rect.left),
          right: Math.round(rect.right),
        });
        if (offenders.length >= 6) break;
      }
    }
    return { viewport: vw, scrollWidth: document.documentElement.scrollWidth, docOverflow, offenders };
  })()`);
}

async function centeredReport(cdp) {
  return evaluate(cdp, `(() => {
    const inner = document.querySelector('.ddw-header__inner');
    if (!inner) return { ok: false, items: [] };
    const innerRect = inner.getBoundingClientRect();
    const center = innerRect.left + innerRect.width / 2;
    const selectors = ['.ddw-brand', '.ddw-header__title', '.ddw-header__description', '.ddw-lang', '.ddw-nav'];
    const items = selectors.map((selector) => {
      const el = inner.querySelector(selector);
      if (!el) return { selector, found: false };
      const r = el.getBoundingClientRect();
      return { selector, found: true, centerDiff: Math.round(Math.abs((r.left + r.width / 2) - center) * 10) / 10, display: getComputedStyle(el).display };
    });
    const innerStyle = getComputedStyle(inner);
    return {
      ok: items.every((x) => x.found && x.centerDiff <= 2)
        && innerStyle.alignItems === 'center'
        && innerStyle.textAlign === 'center',
      items,
    };
  })()`);
}

async function captureScreenshot(cdp, filename, { fullPage = false } = {}) {
  const params = { format: 'png' };
  if (fullPage) {
    const metrics = await cdp.send('Page.getLayoutMetrics');
    const width = Math.max(1, Math.ceil(metrics.cssContentSize.width));
    const height = Math.max(1, Math.min(5000, Math.ceil(metrics.cssContentSize.height)));
    params.captureBeyondViewport = true;
    params.clip = { x: 0, y: 0, width, height, scale: 1 };
  }
  const shot = await cdp.send('Page.captureScreenshot', params);
  const buffer = Buffer.from(shot.data, 'base64');
  const outPath = path.join(ARTIFACTS, filename);
  await writeFile(outPath, buffer);
  return { path: path.relative(ROOT, outPath).replaceAll('\\', '/'), bytes: buffer.length };
}

async function pressEnter(cdp, { shift = false } = {}) {
  const modifiers = shift ? 8 : 0;
  const params = {
    type: 'keyDown',
    key: 'Enter',
    code: 'Enter',
    windowsVirtualKeyCode: 13,
    nativeVirtualKeyCode: 13,
    modifiers,
  };
  if (shift) {
    params.text = '\r';
    params.unmodifiedText = '\r';
  }
  await cdp.send('Input.dispatchKeyEvent', params);
  await cdp.send('Input.dispatchKeyEvent', {
    type: 'keyUp',
    key: 'Enter',
    code: 'Enter',
    windowsVirtualKeyCode: 13,
    nativeVirtualKeyCode: 13,
    modifiers,
  });
}

async function realClick(cdp, selector) {
  const rect = await evaluate(cdp, `(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    if (!el) throw new Error('click target not found');
    el.scrollIntoView({ block: 'center', inline: 'center' });
    const r = el.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  })()`);
  await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: rect.x, y: rect.y, button: 'left', clickCount: 1 });
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: rect.x, y: rect.y, button: 'left', clickCount: 1 });
}

async function fillAndSubmit(cdp, selector, text, { useEnter = true } = {}) {
  await evaluate(cdp, `(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    if (!el) throw new Error('input not found: ' + ${JSON.stringify(selector)});
    el.focus();
    el.value = ${JSON.stringify(text)};
    el.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  if (useEnter) {
    await pressEnter(cdp);
  } else {
    await evaluate(cdp, `(() => {
      const el = document.querySelector(${JSON.stringify(selector)});
      const form = el.closest('form');
      if (form) { form.requestSubmit(); return; }
      const send = el.closest('.ddw-composer')?.querySelector('.ddw-send');
      if (!send) throw new Error('composer send button not found');
      send.click();
    })()`);
  }
}

async function assistantReplyCount(cdp) {
  return evaluate(cdp, `document.querySelectorAll('.ddw-root[data-ddw-mounted="1"] .ddw-msg--assistant:not(.ddw-msg--loading):not(.ddw-msg--error)').length`);
}

async function waitForReply(cdp, previousCount, timeoutMs = 20_000) {
  await waitFor(cdp, `(() => {
    const root = document.querySelector('.ddw-root[data-ddw-mounted="1"]');
    const count = document.querySelectorAll('.ddw-root[data-ddw-mounted="1"] .ddw-msg--assistant:not(.ddw-msg--loading):not(.ddw-msg--error)').length;
    return count > ${previousCount} && root && !root.hasAttribute('aria-busy') && !document.querySelector('.ddw-msg--loading');
  })()`, timeoutMs);
}

async function storageSnapshot(cdp) {
  return evaluate(cdp, `(async () => {
    let dbs = [];
    try { dbs = indexedDB.databases ? (await indexedDB.databases()).map((d) => d.name) : []; } catch { dbs = []; }
    const local = {};
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      local[k] = localStorage.getItem(k);
    }
    const session = {};
    for (let i = 0; i < sessionStorage.length; i++) {
      const k = sessionStorage.key(i);
      session[k] = sessionStorage.getItem(k);
    }
    return { local, session, cookie: document.cookie, dbs };
  })()`);
}

function storageOnlyThemePolicy(store) {
  const localKeys = Object.keys(store.local);
  const sessionKeys = Object.keys(store.session);
  // Only these two allowed localStorage keys may ever exist: theme preference
  // and the explicit GA4 consent choice (granted/denied). Never chat/query/health data.
  const localOk = localKeys.every((k) => (
    (k === 'ddw-theme' && ['light', 'dark', 'system'].includes(store.local[k]))
    || (k === 'ddw-analytics-consent' && ['granted', 'denied'].includes(store.local[k]))
  ));
  return {
    noChatData: localOk && sessionKeys.length === 0 && store.cookie === '' && store.dbs.length === 0,
    localKeys,
    sessionKeys,
    cookie: store.cookie,
    dbs: store.dbs,
  };
}

async function main() {
  const chromePath = await findChrome();
  if (!chromePath) throw new Error('Chrome/Edge not found. Set CHROME_PATH to run the browser audit.');
  await mkdir(ARTIFACTS, { recursive: true });
  const localeData = {};
  for (const locale of SUPPORTED_LOCALES) {
    localeData[locale] = JSON.parse(await readFile(path.join(ROOT, 'web', 'ui', 'locales', `${locale}.json`), 'utf8'));
  }

  const runtime = await buildRuntime({
    env: {
      ...process.env,
      DATA_DIR: path.join(ROOT, 'local-data'),
      MODEL_DIR: path.join(ROOT, 'model-cache'),
      MODEL_ENABLED: 'true',
      SEARCH_MODE: 'hybrid',
      RATE_LIMIT_MAX: '1000',
      ALLOWED_ORIGINS: 'https://dmdwarrior.com',
      KILL_SWITCH: 'false',
    },
    rootDir: ROOT,
  });
  const server = await new Promise((resolve) => {
    const s = http.createServer(runtime.app).listen(0, '127.0.0.1', () => resolve(s));
  });
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  const chromePort = await freePort();
  const profileDir = await mkdtemp(path.join(os.tmpdir(), 'ddw-chrome-'));
  const chrome = spawn(chromePath, [
    '--headless=new',
    `--remote-debugging-port=${chromePort}`,
    '--remote-allow-origins=*',
    `--user-data-dir=${profileDir}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-extensions',
    '--disable-background-networking',
    '--disable-sync',
    '--metrics-recording-only',
    '--hide-scrollbars',
    '--window-size=1280,900',
    'about:blank',
  ], { stdio: 'ignore' });

  let cdp = null;
  const screenshots = [];
  const apiRequests = [];
  const thirdPartyRequests = [];
  const pageExceptions = [];
  const report = {
    generatedAt: new Date().toISOString(),
    browser: path.basename(chromePath),
    baseUrl,
    modelReady: Boolean(runtime.embedder),
    indexVersion: runtime.snapshot.index_version,
    checks,
    failures,
    screenshots,
    locales: {},
    conversation: {},
    topicCards: {},
    languageSwitch: {},
    privacy: {},
    widget: {},
    performance: {},
  };

  try {
    let wsUrl = null;
    for (let i = 0; i < 100 && !wsUrl; i++) {
      try {
        const res = await fetch(`http://127.0.0.1:${chromePort}/json/list`);
        const targets = await res.json();
        const page = targets.find((t) => t.type === 'page');
        if (page?.webSocketDebuggerUrl) wsUrl = page.webSocketDebuggerUrl;
      } catch { /* retry */ }
      if (!wsUrl) await sleep(150);
    }
    if (!wsUrl) throw new Error('Chrome DevTools endpoint did not start');
    cdp = new CDP(wsUrl);
    await cdp.open();
    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    await cdp.send('Network.enable');
    await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] });
    cdp.on('Network.requestWillBeSent', (params) => {
      const url = params.request?.url || '';
      if (/^https?:\/\//.test(url) && !url.startsWith(baseUrl) && !/kaspersky-labs\.com/i.test(url)) thirdPartyRequests.push(url);
      if (/\/api\/search(?:$|\?)/.test(url)) {
        apiRequests.push({
          url,
          method: params.request?.method || null,
          postData: params.request?.postData || null,
          pageUrl: params.documentURL || null,
          ts: Date.now(),
        });
      }
    });
    cdp.on('Runtime.exceptionThrown', (params) => {
      pageExceptions.push({
        text: params.exceptionDetails?.text || '',
        description: params.exceptionDetails?.exception?.description || '',
      });
    });
    await cdp.send('Page.addScriptToEvaluateOnNewDocument', {
      source: `(() => {
        window.__ddwVitals = { lcp: 0, cls: 0, events: [], csp: [], errors: [] };
        window.addEventListener('error', (e) => window.__ddwVitals.errors.push({ message: String(e.message || ''), source: String(e.filename || '') }));
        window.addEventListener('unhandledrejection', (e) => window.__ddwVitals.errors.push({ message: String(e.reason || '') }));
        document.addEventListener('securitypolicyviolation', (e) => {
          const blocked = String(e.blockedURI || '');
          // Ignore unrelated browser/AV extension injections; page violations
          // (inline scripts/styles, self-origin, data,) are always recorded.
          if (/kaspersky-labs\\.com|chrome-extension:/i.test(blocked)) return;
          window.__ddwVitals.csp.push({ directive: e.violatedDirective, blocked });
        });
        try {
          new PerformanceObserver((list) => {
            for (const entry of list.getEntries()) window.__ddwVitals.lcp = entry.startTime;
          }).observe({ type: 'largest-contentful-paint', buffered: true });
          new PerformanceObserver((list) => {
            for (const entry of list.getEntries()) {
              if (!entry.hadRecentInput) window.__ddwVitals.cls += entry.value;
            }
          }).observe({ type: 'layout-shift', buffered: true });
          new PerformanceObserver((list) => {
            for (const entry of list.getEntries()) window.__ddwVitals.events.push({ name: entry.name, duration: entry.duration, interactionId: entry.interactionId || 0 });
          }).observe({ type: 'event', buffered: true, durationThreshold: 16 });
        } catch (err) { /* observers unavailable */ }
      })();`,
    });

    const clearRequests = () => { apiRequests.length = 0; };
    const vitals = () => evaluate(cdp, `(() => {
      const nav = performance.getEntriesByType('navigation')[0] || {};
      const paints = performance.getEntriesByType('paint');
      const fcp = paints.find((p) => p.name === 'first-contentful-paint');
      const lcpEntries = performance.getEntriesByType('largest-contentful-paint');
      const lcp = window.__ddwVitals?.lcp || (lcpEntries.length ? lcpEntries[lcpEntries.length - 1].startTime : 0);
      const eventDurations = (window.__ddwVitals?.events || []).map((e) => e.duration).filter((n) => Number.isFinite(n));
      return {
        fcpMs: Math.round(fcp?.startTime || 0),
        lcpMs: Math.round(lcp),
        cls: Number((window.__ddwVitals?.cls || 0).toFixed(4)),
        inpMs: Math.round(eventDurations.length ? Math.max(...eventDurations) : 0),
        eventCount: eventDurations.length,
        domContentLoadedMs: Math.round(nav.domContentLoadedEventEnd || 0),
        loadMs: Math.round(nav.loadEventEnd || 0),
        csp: window.__ddwVitals?.csp || [],
        errors: window.__ddwVitals?.errors || [],
      };
    })()`);
    const resourceSummary = () => evaluate(cdp, `(() => performance.getEntriesByType('resource').map((r) => {
      const u = new URL(r.name);
      return {
        path: u.pathname,
        origin: u.origin,
        type: r.initiatorType,
        transferSize: r.transferSize || 0,
        encodedBodySize: r.encodedBodySize || 0,
        durationMs: Math.round(r.duration || 0),
      };
    }))()`);

    // ---- 1) 10 canonical locale pages: localized content, RTL, responsive overflow ----
    for (const locale of SUPPORTED_LOCALES) {
      const messages = localeData[locale];
      const route = LOCALE_ROUTES[locale];
      const expectedNav = headerNavItems(locale, messages);
      const expectedLanguageCodes = SUPPORTED_LOCALES.map((code) => languageLinkLabel(code));
      await setViewport(cdp, 1280, 900);
      await navigate(cdp, `${baseUrl}${route}`);
      await waitHydrated(cdp);
      const state = await evaluate(cdp, `(() => {
        const q = (s) => document.querySelector(s);
        const root = q('.ddw-root');
        return {
          path: location.pathname,
          search: location.search,
          hash: location.hash,
          htmlLang: document.documentElement.lang,
          htmlDir: document.documentElement.dir,
          rootLang: root?.getAttribute('lang'),
          rootDir: root?.getAttribute('dir'),
          h1Count: document.querySelectorAll('h1').length,
          h1: q('.ddw-header__title')?.textContent?.trim() || '',
          welcomeTitle: q('.ddw-welcome__title')?.textContent?.trim() || '',
          welcomeTag: q('.ddw-welcome__title')?.tagName || '',
          description: q('.ddw-header__description')?.textContent?.trim() || '',
          headerChildren: [...(q('.ddw-header__inner')?.children || [])].map((el) => el.className),
          placeholder: q('.ddw-composer--welcome .ddw-composer__input')?.getAttribute('placeholder') || '',
          sourceStatement: q('.ddw-source-statement')?.textContent?.trim() || '',
          notice: q('.ddw-notice__text')?.textContent?.trim() || '',
          topics: [...document.querySelectorAll('.ddw-topic')].map((el) => ({
            key: el.getAttribute('data-topic-key'),
            title: el.querySelector('.ddw-topic__title')?.textContent?.trim() || '',
            desc: el.querySelector('.ddw-topic__desc')?.textContent?.trim() || '',
            query: el.getAttribute('data-topic-query') || '',
          })),
          languageLinks: [...document.querySelectorAll('.ddw-lang a')].map((a) => ({
            href: a.getAttribute('href'),
            hreflang: a.getAttribute('hreflang'),
            lang: a.getAttribute('lang'),
            title: a.getAttribute('title'),
            ariaLabel: a.getAttribute('aria-label'),
            current: a.getAttribute('aria-current'),
            text: a.textContent.trim(),
          })),
          navLinks: [...document.querySelectorAll('.ddw-nav__link')].map((a) => ({
            href: a.getAttribute('href'),
            text: [...a.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join('').trim(),
            target: a.getAttribute('target'),
            rel: a.getAttribute('rel'),
          })),
          navAria: q('.ddw-nav')?.getAttribute('aria-label') || '',
          filters: [...document.querySelectorAll('.ddw-composer--welcome .ddw-filter')].map((b) => ({
            source: b.getAttribute('data-source'),
            text: b.textContent.trim(),
            pressed: b.getAttribute('aria-pressed'),
          })),
          filterLabel: q('.ddw-composer--welcome .ddw-filters')?.getAttribute('aria-label') || '',
          filtersRole: q('.ddw-composer--welcome .ddw-filters')?.getAttribute('role') || '',
          themeSwitch: {
            exists: Boolean(q('.ddw-theme-switch')),
            role: q('.ddw-theme-switch')?.getAttribute('role') || '',
            checked: q('.ddw-theme-switch')?.getAttribute('aria-checked') || '',
            label: q('.ddw-theme-switch')?.getAttribute('aria-label') || '',
            lastInNav: Boolean(q('.ddw-nav')?.lastElementChild?.classList.contains('ddw-theme-switch')),
          },
          theme: root?.getAttribute('data-theme') || '',
          prefersDark: Boolean(window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches),
          welcomeHidden: q('.ddw-welcome')?.hidden ?? null,
          conversationHidden: q('.ddw-conversation')?.hidden ?? null,
          direction: getComputedStyle(root).direction,
          visibleText: document.body.innerText,
          csp: window.__ddwVitals.csp,
          errors: window.__ddwVitals.errors,
          mounted: root?.getAttribute('data-ddw-mounted'),
        };
      })()`);

      const topicsOk = state.topics.length === 4 && ['clinicalTrials', 'treatments', 'understand', 'dailyCare'].every((key, index) => {
        const actual = state.topics[index];
        const expected = messages.topics[key];
        return actual.key === key && actual.title === expected.title && actual.desc === expected.description && actual.query === expected.query && actual.query.length > 0;
      });
      const langLinksExact = state.languageLinks.length === 10
        && state.languageLinks.map((link) => link.text).join(',') === expectedLanguageCodes.join(',')
        && state.languageLinks.every((link, index) => {
          const code = SUPPORTED_LOCALES[index];
          const target = localeData[code];
          return LOCALE_ROUTES[code] === link.href
            && link.hreflang === HREFLANG_BY_LOCALE[code]
            && link.lang === target.htmlLang
            && link.title === target.languageName
            && link.ariaLabel === `${messages.languageSelectorLabel}: ${target.languageName}`
            && (code === locale ? link.current === 'page' : link.current === null);
        });
      const navLinksExact = state.navLinks.length === expectedNav.length
        && state.navLinks.every((link, index) => {
          const expected = expectedNav[index];
          return link.text === expected.label
            && link.href === expected.href
            && (expected.external ? link.target === '_blank' && link.rel === 'noopener noreferrer' : link.target === null);
        });
      const themeOk = state.theme === 'system'
        && state.themeSwitch.exists
        && state.themeSwitch.role === 'switch'
        && state.themeSwitch.lastInNav
        && state.themeSwitch.checked === String(state.prefersDark)
        && state.themeSwitch.label === messages.themeDark;
      const headerOrderOk = state.headerChildren.join('|') === 'ddw-brand|ddw-header__title|ddw-header__description|ddw-lang|ddw-nav';
      const filterKeys = ['all', 'article', 'clinical_trial', 'dictionary', 'tool'];
      const filtersOk = state.filters.length === filterKeys.length
        && state.filters.every((f, i) => f.source === filterKeys[i] && f.text === messages.filters[filterKeys[i]] && f.pressed === String(filterKeys[i] === 'all'))
        && state.filterLabel === messages.filterLabel
        && state.filtersRole === 'group';
      const rawKeyLeak = /\b(welcomeTitle|welcomeDescription|composerPlaceholder|sourceStatement|medicalNotice|assistantIntro|assistantNoResults|topicsLabel|filterLabel|followUpsLabel)\b/.test(state.visibleText);
      const localizedOk = state.htmlLang === messages.htmlLang
        && state.htmlDir === (locale === 'ar' ? 'rtl' : 'ltr')
        && state.rootLang === messages.htmlLang
        && state.rootDir === (locale === 'ar' ? 'rtl' : 'ltr')
        && state.direction === localeDirection(locale)
        && state.h1Count === 1
        && state.h1 === messages.headerHeadline
        && state.welcomeTag === 'H2'
        && state.welcomeTitle === messages.welcomeTitle
        && state.description === messages.welcomeDescription
        && state.placeholder === messages.composerPlaceholder
        && state.sourceStatement === messages.sourceStatement
        && state.notice === messages.medicalNotice
        && state.path === route && state.search === '' && state.hash === ''
        && state.welcomeHidden === false && state.conversationHidden === true
        && state.mounted === '1';
      check(`locale:${locale}:localized-hydrated`, localizedOk && topicsOk && themeOk && langLinksExact && navLinksExact && headerOrderOk && filtersOk && state.navAria === messages.nav.ariaLabel && !rawKeyLeak, {
        h1: state.h1, htmlLang: state.htmlLang, dir: state.htmlDir, topicsOk, langLinksExact, navLinksExact, themeOk, headerOrderOk, filtersOk, navAria: state.navAria, rawKeyLeak,
      });
      check(`locale:${locale}:no-csp-or-js-errors`, state.csp.length === 0 && state.errors.length === 0, { csp: state.csp, errors: state.errors });

      const overflow = {};
      for (const width of [1280, 768, 320]) {
        await setViewport(cdp, width, 900);
        const o = await overflowReport(cdp);
        overflow[width] = o;
        check(`locale:${locale}:no-overflow-${width}`, o.docOverflow === false && o.offenders.length === 0, o);
        const centered = await centeredReport(cdp);
        check(`locale:${locale}:header-centered-${width}`, centered.ok, centered);
      }
      report.locales[locale] = {
        path: route,
        htmlLang: state.htmlLang,
        dir: state.htmlDir,
        h1: state.h1,
        welcomeTitle: state.welcomeTitle,
        navLabels: state.navLinks.map((link) => link.text),
        topics: state.topics.length,
        languageLinks: state.languageLinks.length,
        overflow,
        filters: state.filters,
      };
      if (locale === 'zh' || locale === 'ar') {
        await setViewport(cdp, 1280, 900);
      }
    }

    // ---- 2) Light/Dark theme switch, localStorage theme exception, logo switching ----
    await setViewport(cdp, 1280, 900);
    await navigate(cdp, `${baseUrl}/`);
    await waitHydrated(cdp);
    const initialStorage = await storageSnapshot(cdp);
    check('theme:initial-storage-clean', Object.keys(initialStorage.local).length === 0 && Object.keys(initialStorage.session).length === 0 && initialStorage.cookie === '' && initialStorage.dbs.length === 0, initialStorage);
    const themeChange = await evaluate(cdp, `(() => {
      const sw = document.querySelector('.ddw-theme-switch');
      const before = sw.getAttribute('aria-checked');
      sw.click();
      const root = document.querySelector('.ddw-root');
      const light = getComputedStyle(document.querySelector('.ddw-logo--light')).display;
      const dark = getComputedStyle(document.querySelector('.ddw-logo--dark')).display;
      return { before, theme: root.getAttribute('data-theme'), stored: localStorage.getItem('ddw-theme'), keys: Object.keys(localStorage), checked: sw.getAttribute('aria-checked'), light, dark };
    })()`);
    const themeDarkStore = await storageSnapshot(cdp);
    check('theme:dark-switches-logo-and-saves-only-theme', themeChange.before === 'false' && themeChange.theme === 'dark' && themeChange.stored === 'dark' && themeChange.checked === 'true' && themeChange.keys.length === 1 && themeChange.light === 'none' && themeChange.dark !== 'none' && storageOnlyThemePolicy(themeDarkStore).noChatData, { themeChange, themeDarkStore });
    await navigate(cdp, `${baseUrl}/`);
    await waitHydrated(cdp);
    const persisted = await evaluate(cdp, `({ theme: document.querySelector('.ddw-root').getAttribute('data-theme'), checked: document.querySelector('.ddw-theme-switch').getAttribute('aria-checked'), stored: localStorage.getItem('ddw-theme') })`);
    check('theme:persists-across-reload', persisted.theme === 'dark' && persisted.checked === 'true' && persisted.stored === 'dark', persisted);
    const themeLight = await evaluate(cdp, `(() => {
      const sw = document.querySelector('.ddw-theme-switch');
      sw.click();
      return {
        theme: document.querySelector('.ddw-root').getAttribute('data-theme'),
        stored: localStorage.getItem('ddw-theme'),
        checked: sw.getAttribute('aria-checked'),
        light: getComputedStyle(document.querySelector('.ddw-logo--light')).display,
        dark: getComputedStyle(document.querySelector('.ddw-logo--dark')).display,
        keys: Object.keys(localStorage),
      };
    })()`);
    check('theme:light-switches-logo', themeLight.theme === 'light' && themeLight.stored === 'light' && themeLight.checked === 'false' && themeLight.light !== 'none' && themeLight.dark === 'none' && themeLight.keys.length === 1, themeLight);
    await navigate(cdp, `${baseUrl}/`);
    await waitHydrated(cdp);
    const lightPersisted = await evaluate(cdp, `({ theme: document.querySelector('.ddw-root').getAttribute('data-theme'), checked: document.querySelector('.ddw-theme-switch').getAttribute('aria-checked'), stored: localStorage.getItem('ddw-theme') })`);
    check('theme:light-persists-across-reload', lightPersisted.theme === 'light' && lightPersisted.checked === 'false' && lightPersisted.stored === 'light', lightPersisted);

    // ---- 3) Conversation: keyboard Enter/Shift+Enter, loading, grounded reply, sources ----
    await navigate(cdp, `${baseUrl}/`);
    await waitHydrated(cdp);
    const en = localeData.en;
    await evaluate(cdp, `(() => {
      const el = document.querySelector('.ddw-composer--welcome .ddw-composer__input');
      el.focus();
      el.value = 'line one';
      el.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    clearRequests();
    await pressEnter(cdp, { shift: true });
    await sleep(200);
    const shiftEnter = await evaluate(cdp, `({ value: document.querySelector('.ddw-composer--welcome .ddw-composer__input').value, convHidden: document.querySelector('.ddw-conversation').hidden, count: document.querySelectorAll('.ddw-msg').length })`);
    check('conversation:shift-enter-newline-no-submit', shiftEnter.value.includes('\n') && shiftEnter.convHidden === true && shiftEnter.count === 0 && apiRequests.length === 0, shiftEnter);

    // Slow fetch once so the accessible loading state can be observed.
    await evaluate(cdp, `(() => {
      window.__ddwTempOriginalFetch = window.fetch;
      window.fetch = (...args) => new Promise((resolve, reject) => {
        setTimeout(() => window.__ddwTempOriginalFetch(...args).then(resolve, reject), 350);
      });
    })()`);
    await evaluate(cdp, `(() => {
      const el = document.querySelector('.ddw-composer--welcome .ddw-composer__input');
      el.value = ${JSON.stringify(en.topics.understand.query)};
      el.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    clearRequests();
    await pressEnter(cdp);
    await waitFor(cdp, `!!document.querySelector('.ddw-msg--loading')`);
    const loadingState = await evaluate(cdp, `(() => {
      const loading = document.querySelector('.ddw-msg--loading');
      const root = document.querySelector('.ddw-root');
      return {
        role: loading?.getAttribute('role') || '',
        text: loading?.textContent?.trim() || '',
        hasSpinner: !!loading?.querySelector('.ddw-spinner'),
        busy: root?.getAttribute('aria-busy'),
        welcomeHidden: document.querySelector('.ddw-welcome').hidden,
        conversationHidden: document.querySelector('.ddw-conversation').hidden,
      };
    })()`);
    check('conversation:loading-state-accessible', loadingState.role === 'status' && loadingState.text.includes(en.assistantLoading) && loadingState.hasSpinner && loadingState.busy === 'true' && loadingState.welcomeHidden === true && loadingState.conversationHidden === false, loadingState);
    await waitFor(cdp, `(() => {
      const count = document.querySelectorAll('.ddw-msg--assistant:not(.ddw-msg--loading):not(.ddw-msg--error)').length;
      return count >= 1 && !document.querySelector('.ddw-root').hasAttribute('aria-busy');
    })()`);
    await evaluate(cdp, `(() => { if (window.__ddwTempOriginalFetch) window.fetch = window.__ddwTempOriginalFetch; delete window.__ddwTempOriginalFetch; })()`);

    const firstReply = await evaluate(cdp, `(() => {
      const root = document.querySelector('.ddw-root');
      const msgs = [...document.querySelectorAll('.ddw-msg')];
      const user = msgs.find((m) => m.classList.contains('ddw-msg--user'));
      const assistant = [...document.querySelectorAll('.ddw-msg--assistant:not(.ddw-msg--loading):not(.ddw-msg--error)')].at(-1);
      const cards = [...(assistant?.querySelectorAll('.ddw-card') || [])];
      const snippet = assistant?.querySelector('.ddw-reply__snippet')?.textContent?.trim() || '';
      const firstDescription = cards[0]?.querySelector('.ddw-card__description')?.textContent?.trim() || '';
      return {
        url: location.pathname + location.search + location.hash,
        welcomeHidden: document.querySelector('.ddw-welcome').hidden,
        conversationHidden: document.querySelector('.ddw-conversation').hidden,
        newConversationVisible: !document.querySelector('.ddw-new-conversation').hidden,
        userText: user?.querySelector('.ddw-msg__text')?.textContent || '',
        intro: assistant?.querySelector('.ddw-msg__intro')?.textContent?.trim() || '',
        snippet,
        sourcesHeading: assistant?.querySelector('.ddw-sources__heading')?.textContent?.trim() || '',
        cardCount: cards.length,
        cardTitles: cards.map((c) => c.querySelector('.ddw-card__link')?.textContent?.trim() || ''),
        badges: cards.map((c) => c.querySelector('.ddw-badge')?.textContent?.trim() || ''),
        bestLabels: cards.map((c) => c.querySelector('.ddw-card__best')?.textContent?.trim() || ''),
        links: cards.map((c) => c.querySelector('.ddw-card__link')?.getAttribute('href') || ''),
        firstDescription,
        firstTitle: cards[0]?.querySelector('.ddw-card__link')?.textContent?.trim() || '',
        firstType: cards[0]?.getAttribute('data-type') || '',
        snippetMatchesSource: Boolean(snippet && firstDescription && firstDescription.startsWith(snippet.replace(/…$/u, ''))),
        roleCount: assistant?.querySelector('.ddw-msg__role')?.textContent?.trim() || '',
        theme: root.getAttribute('data-theme'),
      };
    })()`);
    const firstRequest = apiRequests.at(-1);
    const firstBody = firstRequest?.postData ? JSON.parse(firstRequest.postData) : null;
    check('conversation:grounded-reply-with-source-cards', firstReply.url === '/' && firstReply.welcomeHidden === true && firstReply.conversationHidden === false && firstReply.newConversationVisible === true && firstReply.userText === en.topics.understand.query && [en.answerLead, en.answerNoPassage].includes(firstReply.intro) && firstReply.sourcesHeading === en.sourcesHeading && firstReply.cardCount >= 1 && firstReply.cardCount <= 5 && firstReply.snippetMatchesSource && firstReply.roleCount === en.assistantMessageLabel && firstReply.links.every((u) => u.startsWith('https://dmdwarrior.com/')) && firstReply.badges[0] === en.typeLabels.dictionary && firstReply.bestLabels[0] === en.bestMatchingSource && firstReply.firstType === 'dictionary', firstReply);
    check('conversation:first-request-is-post-no-query-url', firstRequest && firstRequest.method === 'POST' && firstRequest.url.endsWith('/api/search') && !firstRequest.url.includes('?') && firstBody?.query === en.topics.understand.query && firstBody?.locale === 'en' && firstBody?.limit === 5, { url: firstRequest?.url, body: firstBody });

    // Clarification: ambiguous follow-up makes no API request.
    const beforeClarifyRequests = apiRequests.length;
    const beforeClarifyReplies = await assistantReplyCount(cdp);
    await fillAndSubmit(cdp, '.ddw-composer--followup .ddw-composer__input', 'What about it?');
    await waitForReply(cdp, beforeClarifyReplies);
    const clarify = await evaluate(cdp, `(() => {
      const assistant = [...document.querySelectorAll('.ddw-msg--assistant:not(.ddw-msg--loading):not(.ddw-msg--error)')].at(-1);
      const user = [...document.querySelectorAll('.ddw-msg--user')].at(-1);
      return {
        userText: user?.querySelector('.ddw-msg__text')?.textContent || '',
        text: assistant?.querySelector('.ddw-msg__intro')?.textContent?.trim() || '',
        suggestions: assistant?.querySelectorAll('.ddw-suggestion').length || 0,
      };
    })()`);
    check('conversation:clarification-no-api-call', clarify.userText === 'What about it?' && clarify.text === en.assistantClarify && apiRequests.length === beforeClarifyRequests && clarify.suggestions === 3, clarify);

    // Follow-up context: exact exon token preserved and previous topic carried.
    const beforeFollowupRequests = apiRequests.length;
    const beforeFollowupReplies = await assistantReplyCount(cdp);
    await fillAndSubmit(cdp, '.ddw-composer--followup .ddw-composer__input', 'What about exon 44?');
    await waitForReply(cdp, beforeFollowupReplies);
    const followupReq = apiRequests.length > beforeFollowupRequests ? apiRequests.at(-1) : null;
    const followupBody = followupReq?.postData ? JSON.parse(followupReq.postData) : null;
    const followupState = await evaluate(cdp, `(() => {
      const user = [...document.querySelectorAll('.ddw-msg--user')].at(-1);
      const assistant = [...document.querySelectorAll('.ddw-msg--assistant:not(.ddw-msg--loading):not(.ddw-msg--error)')].at(-1);
      return {
        userText: user?.querySelector('.ddw-msg__text')?.textContent || '',
        cardCount: assistant?.querySelectorAll('.ddw-card').length || 0,
        intro: assistant?.querySelector('.ddw-msg__intro')?.textContent?.trim() || '',
      };
    })()`);
    const followupQuery = followupBody?.query || '';
    check('conversation:followup-context-exact-exon', followupReq && followupReq.method === 'POST' && followupBody?.query !== 'What about exon 44?' && followupQuery.includes('exon 44') && /exon skipping/i.test(followupQuery) && followupBody?.locale === 'en' && followupState.userText === 'What about exon 44?' && followupState.cardCount >= 1 && followupState.cardCount <= 5 && [en.answerLead, en.answerNoPassage].includes(followupState.intro), { query: followupQuery, state: followupState });

    // New topic with exact NCT resets context and preserves exact identifier.
    const beforeNctRequests = apiRequests.length;
    const beforeNctReplies = await assistantReplyCount(cdp);
    await fillAndSubmit(cdp, '.ddw-composer--followup .ddw-composer__input', 'NCT04906460');
    await waitForReply(cdp, beforeNctReplies);
    const nctReq = apiRequests.length > beforeNctRequests ? apiRequests.at(-1) : null;
    const nctBody = nctReq?.postData ? JSON.parse(nctReq.postData) : null;
    const nctState = await evaluate(cdp, `(() => {
      const assistant = [...document.querySelectorAll('.ddw-msg--assistant:not(.ddw-msg--loading):not(.ddw-msg--error)')].at(-1);
      const cards = [...(assistant?.querySelectorAll('.ddw-card') || [])];
      return {
        cardCount: cards.length,
        ncts: cards.flatMap((c) => [...c.querySelectorAll('.ddw-nct')].map((n) => n.textContent.trim())),
        firstType: cards[0]?.getAttribute('data-type') || '',
        firstBadge: cards[0]?.querySelector('.ddw-badge')?.textContent?.trim() || '',
        meta: cards[0]?.querySelector('.ddw-card__meta-group')?.textContent?.trim() || '',
        trialTitle: cards[0]?.querySelector('.ddw-card__link')?.textContent?.trim() || '',
      };
    })()`);
    check('conversation:exact-nct-new-topic', nctReq && nctBody?.query === 'NCT04906460' && nctState.cardCount >= 1 && nctState.cardCount <= 5 && nctState.ncts.includes('NCT04906460') && nctState.firstType === 'clinical_trial' && nctState.firstBadge === en.typeLabels.clinical_trial && nctState.meta.includes('Wave Life Sciences'), { body: nctBody, state: nctState });

    // Medical advice notice remains present.
    const beforeAdviceReplies = await assistantReplyCount(cdp);
    await fillAndSubmit(cdp, '.ddw-composer--followup .ddw-composer__input', 'Which medicine should I take?');
    await waitForReply(cdp, beforeAdviceReplies);
    const advice = await evaluate(cdp, `(() => {
      const assistant = [...document.querySelectorAll('.ddw-msg--assistant:not(.ddw-msg--loading):not(.ddw-msg--error)')].at(-1);
      const adviceEl = assistant?.querySelector('.ddw-advice');
      return {
        role: adviceEl?.getAttribute('role') || '',
        text: adviceEl?.querySelector('.ddw-advice__text')?.textContent?.trim() || '',
        cards: assistant?.querySelectorAll('.ddw-card').length || 0,
      };
    })()`);
    check('conversation:medical-advice-alert', advice.role === 'alert' && advice.text === en.adviceNotice, advice);

    // No results: natural localized assistant message + suggestions.
    const beforeNoResultsReplies = await assistantReplyCount(cdp);
    await fillAndSubmit(cdp, '.ddw-composer--followup .ddw-composer__input', 'weather tomorrow');
    await waitForReply(cdp, beforeNoResultsReplies);
    const noResults = await evaluate(cdp, `(() => {
      const assistant = [...document.querySelectorAll('.ddw-msg--assistant:not(.ddw-msg--loading):not(.ddw-msg--error)')].at(-1);
      return {
        text: assistant?.querySelector('.ddw-msg__intro')?.textContent?.trim() || '',
        cards: assistant?.querySelectorAll('.ddw-card').length || 0,
        suggestions: assistant?.querySelectorAll('.ddw-suggestion').length || 0,
      };
    })()`);
    check('conversation:no-results-state', noResults.text === en.assistantNoResults && noResults.cards === 0 && noResults.suggestions === 3, noResults);

    // Error + retry (simulated network failure, then real retry).
    await evaluate(cdp, `(() => {
      window.__ddwRealFetch = window.fetch;
      window.__ddwFailOnce = true;
      window.fetch = (...args) => {
        if (window.__ddwFailOnce) { window.__ddwFailOnce = false; return Promise.reject(new TypeError('simulated network')); }
        return window.__ddwRealFetch(...args);
      };
    })()`);
    await fillAndSubmit(cdp, '.ddw-composer--followup .ddw-composer__input', 'exon 44 deletion');
    await waitFor(cdp, `!!document.querySelector('.ddw-msg--error') && !document.querySelector('.ddw-root').hasAttribute('aria-busy')`);
    const errorState = await evaluate(cdp, `(() => {
      const err = document.querySelector('.ddw-msg--error');
      return {
        role: err?.getAttribute('role') || '',
        text: err?.querySelector('.ddw-msg__error-text')?.textContent?.trim() || '',
        retry: err?.querySelector('.ddw-retry')?.textContent?.trim() || '',
      };
    })()`);
    const beforeRetryReplies = await assistantReplyCount(cdp);
    await evaluate(cdp, `document.querySelector('.ddw-retry').click()`);
    await waitFor(cdp, `!document.querySelector('.ddw-msg--error') && !document.querySelector('.ddw-root').hasAttribute('aria-busy')`);
    await waitForReply(cdp, beforeRetryReplies);
    const retryState = await evaluate(cdp, `(() => {
      const assistant = [...document.querySelectorAll('.ddw-msg--assistant:not(.ddw-msg--loading):not(.ddw-msg--error)')].at(-1);
      return { errorGone: !document.querySelector('.ddw-msg--error'), cardCount: assistant?.querySelectorAll('.ddw-card').length || 0 };
    })()`);
    await evaluate(cdp, `(() => { if (window.__ddwRealFetch) window.fetch = window.__ddwRealFetch; delete window.__ddwRealFetch; })()`);
    check('conversation:error-and-retry', errorState.role === 'alert' && errorState.text === en.errorNetwork && errorState.retry === en.retry && retryState.errorGone && retryState.cardCount >= 1, { errorState, retryState });

    // Privacy/locale storage after conversation.
    const afterConversationStore = await storageSnapshot(cdp);
    const privacyConversation = storageOnlyThemePolicy(afterConversationStore);
    check('privacy:conversation-not-stored', privacyConversation.noChatData, privacyConversation);

    // Screenshots: desktop conversation, dark theme.
    await setViewport(cdp, 1280, 900);
    await sleep(450);
    screenshots.push(await captureScreenshot(cdp, 'phase8-preview-conversation-desktop.png', { fullPage: false }));
    await evaluate(cdp, `document.querySelector('.ddw-theme-switch').click()`);
    await sleep(220);
    screenshots.push(await captureScreenshot(cdp, 'phase8-preview-dark.png', { fullPage: false }));
    await evaluate(cdp, `document.querySelector('.ddw-theme-switch').click()`);

    // New Conversation clears messages/context and returns focus to welcome input.
    await evaluate(cdp, `document.querySelector('.ddw-new-conversation').click()`);
    await waitFor(cdp, `document.querySelector('.ddw-welcome').hidden === false && document.querySelector('.ddw-conversation').hidden === true`);
    const newConv = await evaluate(cdp, `({
      welcomeHidden: document.querySelector('.ddw-welcome').hidden,
      conversationHidden: document.querySelector('.ddw-conversation').hidden,
      logChildren: document.querySelector('.ddw-conversation__log').children.length,
      inputValue: document.querySelector('.ddw-composer--welcome .ddw-composer__input').value,
      focused: document.activeElement?.classList.contains('ddw-composer__input') && document.activeElement.closest('.ddw-composer--welcome') !== null,
      url: location.pathname + location.search + location.hash,
      newButtonHidden: document.querySelector('.ddw-new-conversation').hidden,
    })`);
    check('conversation:new-conversation-clears-state', newConv.welcomeHidden === false && newConv.conversationHidden === true && newConv.logChildren === 0 && newConv.inputValue === '' && newConv.focused === true && newConv.newButtonHidden === true && newConv.url === '/', newConv);
    clearRequests();
    await fillAndSubmit(cdp, '.ddw-composer--welcome .ddw-composer__input', 'What about exon 44?');
    await waitForReply(cdp, 0);
    const afterNewClarify = await evaluate(cdp, `(() => {
      const assistant = [...document.querySelectorAll('.ddw-msg--assistant:not(.ddw-msg--loading):not(.ddw-msg--error)')].at(-1);
      return { text: assistant?.querySelector('.ddw-msg__intro')?.textContent?.trim() || '', requests: 0 };
    })()`);
    check('conversation:new-conversation-clears-followup-context', afterNewClarify.text === en.assistantClarify && apiRequests.length === 0, { text: afterNewClarify.text, requests: apiRequests.length });

    // Reload clears in-memory conversation; a follow-up after reload is treated as missing context.
    await navigate(cdp, `${baseUrl}/`);
    await waitHydrated(cdp);
    clearRequests();
    const beforeReloadQueryReplies = await assistantReplyCount(cdp);
    await fillAndSubmit(cdp, '.ddw-composer--welcome .ddw-composer__input', en.topics.treatments.query);
    await waitForReply(cdp, beforeReloadQueryReplies);
    const beforeReloadCount = await assistantReplyCount(cdp);
    await cdp.send('Page.reload');
    await waitFor(cdp, `document.readyState === 'complete'`);
    await waitHydrated(cdp);
    const afterReload = await evaluate(cdp, `({
      welcomeHidden: document.querySelector('.ddw-welcome').hidden,
      conversationHidden: document.querySelector('.ddw-conversation').hidden,
      logChildren: document.querySelector('.ddw-conversation__log').children.length,
      msgCount: document.querySelectorAll('.ddw-msg').length,
      url: location.pathname + location.search + location.hash,
    })`);
    clearRequests();
    await fillAndSubmit(cdp, '.ddw-composer--welcome .ddw-composer__input', 'What about exon 45?');
    await waitForReply(cdp, 0);
    const reloadContext = await evaluate(cdp, `(() => {
      const assistant = [...document.querySelectorAll('.ddw-msg--assistant:not(.ddw-msg--loading):not(.ddw-msg--error)')].at(-1);
      return { text: assistant?.querySelector('.ddw-msg__intro')?.textContent?.trim() || '' };
    })()`);
    check('conversation:reload-clears-memory-context', afterReload.welcomeHidden === false && afterReload.conversationHidden === true && afterReload.logChildren === 0 && afterReload.msgCount === 0 && afterReload.url === '/' && reloadContext.text === en.assistantClarify && apiRequests.length === 0, { afterReload, reloadContext, requests: apiRequests.length });

    // All four topic cards launch a real query and render at least one source.
    await navigate(cdp, `${baseUrl}/`);
    await waitHydrated(cdp);
    for (const key of ['clinicalTrials', 'treatments', 'understand', 'dailyCare']) {
      clearRequests();
      const expected = en.topics[key].query;
      const beforeCount = await assistantReplyCount(cdp);
      await evaluate(cdp, `document.querySelector('.ddw-topic[data-topic-key="${key}"]').click()`);
      await waitForReply(cdp, beforeCount);
      const req = apiRequests.at(-1);
      const body = req?.postData ? JSON.parse(req.postData) : null;
      const cardState = await evaluate(cdp, `(() => {
        const assistant = [...document.querySelectorAll('.ddw-msg--assistant:not(.ddw-msg--loading):not(.ddw-msg--error)')].at(-1);
        const cards = [...(assistant?.querySelectorAll('.ddw-card') || [])];
        return {
          userText: [...document.querySelectorAll('.ddw-msg--user')].at(-1)?.querySelector('.ddw-msg__text')?.textContent || '',
          cardCount: cards.length,
          firstType: cards[0]?.getAttribute('data-type') || '',
          firstBadge: cards[0]?.querySelector('.ddw-badge')?.textContent?.trim() || '',
          cardTypes: cards.map((c) => c.getAttribute('data-type')),
        };
      })()`);
      report.topicCards[key] = { query: expected, body, cardState };
      check(`topic-card:${key}`, req && req.method === 'POST' && body?.query === expected && body?.locale === 'en' && cardState.userText === expected && cardState.cardCount >= 1 && cardState.cardCount <= 5 && cardState.cardTypes.every((t) => typeof en.typeLabels[t] === 'string') && cardState.firstBadge === en.typeLabels[cardState.firstType] && cardState.firstBadge.length > 0, { body, cardState });
      await evaluate(cdp, `document.querySelector('.ddw-new-conversation').click()`);
      await waitFor(cdp, `document.querySelector('.ddw-welcome').hidden === false`);
    }

    // Personal/genetic details from the previous turn must not leak into follow-up context.
    await navigate(cdp, `${baseUrl}/`);
    await waitHydrated(cdp);
    clearRequests();
    await fillAndSubmit(cdp, '.ddw-composer--welcome .ddw-composer__input', 'my son has exon 44 deletion');
    await waitForReply(cdp, 0);
    const personalFollowUps = await evaluate(cdp, `document.querySelectorAll('.ddw-msg--assistant:not(.ddw-msg--loading):not(.ddw-msg--error) .ddw-followups').length`);
    check('conversation:personal-query-no-followup-suggestions', personalFollowUps === 0, { personalFollowUps });
    clearRequests();
    const beforePersonalFollowup = await assistantReplyCount(cdp);
    await fillAndSubmit(cdp, '.ddw-composer--followup .ddw-composer__input', 'What about exon 45?');
    await waitForReply(cdp, beforePersonalFollowup);
    const personalFollowupReq = apiRequests.at(-1);
    const personalFollowupBody = personalFollowupReq?.postData ? JSON.parse(personalFollowupReq.postData) : null;
    check('conversation:personal-genetic-not-carried', personalFollowupBody?.query === 'exon 45' && !/\b(?:my|son|exon 44|deletion)\b/i.test(personalFollowupBody?.query || ''), { body: personalFollowupBody });
    report.privacy.personalFollowup = personalFollowupBody;

    // ---- Phase 9: source filters + contextual follow-up suggestions (memory only) ----
    await navigate(cdp, `${baseUrl}/`);
    await waitHydrated(cdp);
    clearRequests();
    await evaluate(cdp, `document.querySelector('.ddw-composer--welcome .ddw-filter[data-source="dictionary"]').click()`);
    await fillAndSubmit(cdp, '.ddw-composer--welcome .ddw-composer__input', 'What is exon skipping?');
    await waitForReply(cdp, 0);
    const dictReq = apiRequests.at(-1);
    const dictBody = dictReq?.postData ? JSON.parse(dictReq.postData) : null;
    const filterResult = await evaluate(cdp, `(() => {
      const assistant = [...document.querySelectorAll('.ddw-msg--assistant:not(.ddw-msg--loading):not(.ddw-msg--error)')].at(-1);
      const cards = [...(assistant?.querySelectorAll('.ddw-card') || [])];
      const followups = assistant?.querySelector('.ddw-followups');
      return {
        url: location.pathname + location.search + location.hash,
        cards: cards.map((c) => c.getAttribute('data-type')),
        followUps: [...(followups?.querySelectorAll('.ddw-suggestion') || [])].map((b) => b.textContent.trim()),
        followUpsLabel: followups?.querySelector('.ddw-followups__label')?.textContent?.trim() || '',
        pressed: [...document.querySelectorAll('.ddw-filter')].map((b) => ({ source: b.getAttribute('data-source'), pressed: b.getAttribute('aria-pressed') })),
      };
    })()`);
    check('filters:sourceType-sent-and-applied-dictionary', dictReq && dictReq.method === 'POST' && dictReq.url.endsWith('/api/search') && dictBody?.query === 'What is exon skipping?' && dictBody?.sourceType === 'dictionary' && filterResult.url === '/' && filterResult.cards.length >= 1 && filterResult.cards.every((t) => t === 'dictionary'), { body: dictBody, filterResult });
    check('followups:localized-max3-and-clickable', filterResult.followUps.length >= 1 && filterResult.followUps.length <= 3 && filterResult.followUps.every((s) => s.length > 0) && filterResult.followUpsLabel === en.followUpsLabel, { followUps: filterResult.followUps });
    const beforeFollowUpClickRequests = apiRequests.length;
    const beforeFollowUpClickReplies = await assistantReplyCount(cdp);
    await evaluate(cdp, `document.querySelector('.ddw-followups .ddw-suggestion').click()`);
    await waitForReply(cdp, beforeFollowUpClickReplies);
    const followUpClickReq = apiRequests.length > beforeFollowUpClickRequests ? apiRequests.at(-1) : null;
    const followUpClickBody = followUpClickReq?.postData ? JSON.parse(followUpClickReq.postData) : null;
    const followUpClickState = await evaluate(cdp, `(() => {
      const assistant = [...document.querySelectorAll('.ddw-msg--assistant:not(.ddw-msg--loading):not(.ddw-msg--error)')].at(-1);
      return {
        url: location.pathname + location.search + location.hash,
        suggestions: assistant?.querySelectorAll('.ddw-followups .ddw-suggestion').length || 0,
      };
    })()`);
    check('followups:click-runs-memory-search-no-url', followUpClickReq && followUpClickReq.method === 'POST' && followUpClickReq.url.endsWith('/api/search') && followUpClickBody?.query === filterResult.followUps[0] && followUpClickBody?.sourceType === 'dictionary' && followUpClickState.url === '/' && followUpClickState.suggestions >= 1 && followUpClickState.suggestions <= 3, { body: followUpClickBody, state: followUpClickState });

    await evaluate(cdp, `document.querySelector('.ddw-new-conversation').click()`);
    await waitFor(cdp, `document.querySelector('.ddw-welcome').hidden === false`);
    const filterReset = await evaluate(cdp, `({
      pressed: [...document.querySelectorAll('.ddw-filter')].map((b) => ({ source: b.getAttribute('data-source'), pressed: b.getAttribute('aria-pressed') })),
      url: location.pathname + location.search + location.hash,
    })`);
    check('filters:new-conversation-resets-all-sources', filterReset.pressed.length > 0 && filterReset.pressed.filter((b) => b.pressed === 'true').every((b) => b.source === 'all') && filterReset.pressed.filter((b) => b.source === 'all').every((b) => b.pressed === 'true') && filterReset.url === '/', filterReset);

    clearRequests();
    await evaluate(cdp, `document.querySelector('.ddw-composer--welcome .ddw-filter[data-source="clinical_trial"]').click()`);
    await fillAndSubmit(cdp, '.ddw-composer--welcome .ddw-composer__input', 'NCT04906460');
    await waitForReply(cdp, 0);
    const trialFilterReq = apiRequests.at(-1);
    const trialFilterBody = trialFilterReq?.postData ? JSON.parse(trialFilterReq.postData) : null;
    const trialFilterState = await evaluate(cdp, `(() => {
      const assistant = [...document.querySelectorAll('.ddw-msg--assistant:not(.ddw-msg--loading):not(.ddw-msg--error)')].at(-1);
      return { cards: [...(assistant?.querySelectorAll('.ddw-card') || [])].map((c) => c.getAttribute('data-type')), url: location.pathname + location.search };
    })()`);
    check('filters:clinical-trial-filter-exact-nct', trialFilterReq && trialFilterBody?.sourceType === 'clinical_trial' && trialFilterBody?.query === 'NCT04906460' && trialFilterState.cards.length >= 1 && trialFilterState.cards.every((t) => t === 'clinical_trial') && trialFilterState.url === '/', { body: trialFilterBody, state: trialFilterState });
    report.phase9 = { filterResult, followUpClickBody, followUpClickState, filterReset, trialFilterBody, trialFilterState };
    await evaluate(cdp, `document.querySelector('.ddw-new-conversation').click()`);
    await waitFor(cdp, `document.querySelector('.ddw-welcome').hidden === false`);
    const afterPhase9Store = await storageSnapshot(cdp);
    const phase9Privacy = storageOnlyThemePolicy(afterPhase9Store);
    check('privacy:filters-followups-not-stored', phase9Privacy.noChatData, phase9Privacy);

    // ---- 4) Language switch via real link clears context ----
    await setViewport(cdp, 1280, 900);
    await navigate(cdp, `${baseUrl}/`);
    await waitHydrated(cdp);
    await fillAndSubmit(cdp, '.ddw-composer--welcome .ddw-composer__input', 'What is exon skipping?');
    await waitForReply(cdp, 0);
    await evaluate(cdp, `document.querySelector('.ddw-lang a[href="/tr"]').click()`);
    await waitFor(cdp, `location.pathname === '/tr' && document.readyState === 'complete' && !!document.querySelector('.ddw-root[data-ddw-mounted="1"]')`, 20_000);
    const trSwitch = await evaluate(cdp, `(() => ({
      path: location.pathname,
      search: location.search,
      htmlLang: document.documentElement.lang,
      h1: document.querySelector('.ddw-header__title')?.textContent?.trim() || '',
      welcomeTitle: document.querySelector('.ddw-welcome__title')?.textContent?.trim() || '',
      welcomeHidden: document.querySelector('.ddw-welcome').hidden,
      msgCount: document.querySelectorAll('.ddw-msg').length,
      activeHref: document.querySelector('.ddw-lang a[aria-current="page"]')?.getAttribute('href') || '',
    }))()`);
    check('language-switch:tr-link-full-navigation-clears-context', trSwitch.path === '/tr' && trSwitch.search === '' && trSwitch.htmlLang === 'tr' && trSwitch.h1 === localeData.tr.headerHeadline && trSwitch.welcomeTitle === localeData.tr.welcomeTitle && trSwitch.welcomeHidden === false && trSwitch.msgCount === 0 && trSwitch.activeHref === '/tr', trSwitch);
    report.languageSwitch = { tr: trSwitch };

    // Arabic landing: RTL + mobile screenshot.
    await navigate(cdp, `${baseUrl}/ar`);
    await waitHydrated(cdp);
    await setViewport(cdp, 390, 844);
    await sleep(450);
    const arMobile = await overflowReport(cdp);
    check('rtl:arabic-mobile-no-overflow', arMobile.docOverflow === false && arMobile.offenders.length === 0 && await evaluate(cdp, `document.documentElement.dir === 'rtl' && getComputedStyle(document.querySelector('.ddw-root')).direction === 'rtl'`), arMobile);
    screenshots.push(await captureScreenshot(cdp, 'phase8-preview-ar-rtl.png', { fullPage: false }));
    const beforeArReplies = await assistantReplyCount(cdp);
    await fillAndSubmit(cdp, '.ddw-composer--welcome .ddw-composer__input', localeData.ar.topics.understand.query);
    await waitForReply(cdp, beforeArReplies);
    const arConversation = await evaluate(cdp, `(() => {
      const root = document.querySelector('.ddw-root');
      const assistant = [...document.querySelectorAll('.ddw-msg--assistant:not(.ddw-msg--loading):not(.ddw-msg--error)')].at(-1);
      return {
        dir: root.getAttribute('dir'),
        direction: getComputedStyle(root).direction,
        welcomeHidden: document.querySelector('.ddw-welcome').hidden,
        cardCount: assistant?.querySelectorAll('.ddw-card').length || 0,
        intro: assistant?.querySelector('.ddw-msg__intro')?.textContent?.trim() || '',
        userText: [...document.querySelectorAll('.ddw-msg--user')].at(-1)?.querySelector('.ddw-msg__text')?.textContent || '',
        csp: window.__ddwVitals.csp,
      };
    })()`);
    const arConversationOverflow = await overflowReport(cdp);
    check('rtl:arabic-conversation', arConversation.dir === 'rtl' && arConversation.direction === 'rtl' && arConversation.welcomeHidden === true && arConversation.cardCount >= 1 && arConversation.cardCount <= 5 && [localeData.ar.answerLead, localeData.ar.answerNoPassage].includes(arConversation.intro) && arConversation.userText === localeData.ar.topics.understand.query && arConversation.csp.length === 0 && arConversationOverflow.docOverflow === false && arConversationOverflow.offenders.length === 0, { arConversation, arConversationOverflow });
    await sleep(350);
    screenshots.push(await captureScreenshot(cdp, 'phase8-preview-ar-conversation.png', { fullPage: false }));

    // Turkish mobile landing screenshot.
    await navigate(cdp, `${baseUrl}/tr`);
    await waitHydrated(cdp);
    await setViewport(cdp, 390, 844);
    await sleep(450);
    const trMobile = await overflowReport(cdp);
    check('mobile:turkish-390-no-overflow', trMobile.docOverflow === false && trMobile.offenders.length === 0, trMobile);
    screenshots.push(await captureScreenshot(cdp, 'phase8-preview-tr-mobile.png', { fullPage: false }));

    // Desktop welcome screenshot (English light/system).
    await setViewport(cdp, 1280, 900);
    await navigate(cdp, `${baseUrl}/`);
    await waitHydrated(cdp);
    await sleep(450);
    const enDesktop = await overflowReport(cdp);
    check('desktop:english-1280-no-overflow', enDesktop.docOverflow === false && enDesktop.offenders.length === 0, enDesktop);
    screenshots.push(await captureScreenshot(cdp, 'phase8-preview-welcome-desktop.png', { fullPage: false }));

    // ---- 5) Performance vitals + resources + SSR HTML sizes ----
    await sleep(250);
    const perfWelcome = await vitals();
    const resourcesInitial = await resourceSummary();
    const ssrRes = await fetch(`${baseUrl}/`);
    const ssrHtml = await ssrRes.text();
    // Interaction performance: real trusted click on a topic card.
    await realClick(cdp, '.ddw-topic[data-topic-key="understand"]');
    await waitForReply(cdp, 0);
    await sleep(200);
    const perfAfterInteraction = await vitals();
    const resourcesAfter = await resourceSummary();
    const assetPaths = [
      ['SSR /', Buffer.from(ssrHtml), 'text/html'],
      ['/ui/app.css', await readFile(path.join(ROOT, 'web', 'ui', 'app.css')), 'text/css'],
      ['/ui/page.js', await readFile(path.join(ROOT, 'web', 'ui', 'page.js')), 'text/javascript'],
      ['/ui/ui-app.js', await readFile(path.join(ROOT, 'web', 'ui', 'ui-app.js')), 'text/javascript'],
      ['/ui/ui-core.js', await readFile(path.join(ROOT, 'web', 'ui', 'ui-core.js')), 'text/javascript'],
      ['/ui/conversation-core.js', await readFile(path.join(ROOT, 'web', 'ui', 'conversation-core.js')), 'text/javascript'],
      ['/ui/avatar-core.js', await readFile(path.join(ROOT, 'web', 'ui', 'avatar-core.js')), 'text/javascript'],
      ['/ui/locales/en.json', await readFile(path.join(ROOT, 'web', 'ui', 'locales', 'en.json')), 'application/json'],
      ['/ui/brand/dmdwarrior-logo-light.png', await readFile(path.join(ROOT, 'web', 'ui', 'brand', 'dmdwarrior-logo-light.png')), 'image/png'],
      ['/ui/brand/dmdwarrior-logo-dark.png', await readFile(path.join(ROOT, 'web', 'ui', 'brand', 'dmdwarrior-logo-dark.png')), 'image/png'],
      ['/ui/brand/favicon-32.png', await readFile(path.join(ROOT, 'web', 'ui', 'brand', 'favicon-32.png')), 'image/png'],
      ['/ui/brand/favicon-512.png', await readFile(path.join(ROOT, 'web', 'ui', 'brand', 'favicon-512.png')), 'image/png'],
      ['/ui/brand/assistant-64.png', await readFile(path.join(ROOT, 'web', 'ui', 'brand', 'assistant-64.png')), 'image/png'],
      ['/ui/brand/mini-warrior-ai-512.png', await readFile(path.join(ROOT, 'web', 'ui', 'brand', 'mini-warrior-ai-512.png')), 'image/png'],
  ['/ui/brand/mini-warrior-ai-face-atlas.png', await readFile(path.join(ROOT, 'web', 'ui', 'brand', 'mini-warrior-ai-face-atlas.png')), 'image/png'],
      ['/embed/loader.js', await readFile(path.join(ROOT, 'web', 'embed', 'loader.js')), 'text/javascript'],
      ['/embed/launcher.css', await readFile(path.join(ROOT, 'web', 'embed', 'launcher.css')), 'text/css'],
      ['/embed/widget.js', await readFile(path.join(ROOT, 'web', 'embed', 'widget.js')), 'text/javascript'],
    ];
    const assetSizes = assetPaths.map(([asset, buffer, type]) => ({
      asset, type, rawBytes: buffer.length, gzipBytes: gzipSync(buffer).length,
    }));
    const perfOk = perfWelcome.lcpMs > 0 && perfWelcome.lcpMs <= 2500
      && perfWelcome.cls >= 0 && perfWelcome.cls < 0.1
      && perfAfterInteraction.inpMs > 0 && perfAfterInteraction.inpMs < 200
      && perfWelcome.csp.length === 0 && perfAfterInteraction.csp.length === 0
      && perfWelcome.errors.length === 0 && perfAfterInteraction.errors.length === 0;
    check('performance:lcp-cls-inp-budget', perfOk, { welcome: perfWelcome, afterInteraction: perfAfterInteraction });
    check('performance:ssr-html-under-20kb', Buffer.byteLength(ssrHtml, 'utf8') < 20 * 1024, { rawBytes: Buffer.byteLength(ssrHtml, 'utf8') });
    report.performance = {
      welcome: perfWelcome,
      afterInteraction: perfAfterInteraction,
      resourcesInitial: resourcesInitial.map((r) => r.path),
      resourcesAfterInteraction: [...new Set(resourcesAfter.map((r) => r.path))],
      initialTransferBytes: resourcesInitial.reduce((sum, r) => sum + r.transferSize, 0),
      assetSizes,
      ssrHtmlRawBytes: Buffer.byteLength(ssrHtml, 'utf8'),
      ssrHtmlGzipBytes: gzipSync(Buffer.from(ssrHtml)).length,
    };

    // ---- 6) WordPress preview: lazy assets, canonical/hreflang untouched, widget conversation ----
    await setViewport(cdp, 1280, 900);
    await navigate(cdp, `${baseUrl}/preview/wordpress`);
    await waitFor(cdp, `!!document.querySelector('[data-dmdwarrior-ai] .ddw-launcher__btn')`);
    const previewInitial = await evaluate(cdp, `(() => {
      const slot = document.querySelector('[data-dmdwarrior-ai]');
      const canonical = [...document.querySelectorAll('link[data-preview-tag="canonical"]')].map((l) => l.getAttribute('href'));
      const hreflang = [...document.querySelectorAll('link[data-preview-tag="hreflang"]')].map((l) => ({ hreflang: l.getAttribute('hreflang'), href: l.getAttribute('href') }));
      return {
        state: slot?.getAttribute('data-ddw-state') || '',
        initialized: slot?.getAttribute('data-ddw-initialized') || '',
        launcherLabel: document.querySelector('.ddw-launcher__label')?.textContent?.trim() || '',
        launcherDir: document.querySelector('.ddw-launcher')?.getAttribute('dir') || '',
        launcherLang: document.querySelector('.ddw-launcher')?.getAttribute('lang') || '',
        metaRobots: document.querySelector('meta[name="robots"]')?.getAttribute('content') || '',
        canonical,
        hreflang,
        url: location.pathname + location.search,
      };
    })()`);
    await sleep(120);
    const resourcesPreviewInitial = (await resourceSummary()).map((r) => r.path);
    const lazyOk = previewInitial.state === 'lazy'
      && previewInitial.launcherLabel === en.launcherLabel
      && previewInitial.metaRobots.includes('noindex')
      && previewInitial.canonical.length === 1
      && previewInitial.hreflang.length === 3
      && previewInitial.url === '/preview/wordpress'
      && resourcesPreviewInitial.includes('/embed/loader.js')
      && resourcesPreviewInitial.includes('/embed/launcher.css')
      && resourcesPreviewInitial.includes('/embed/preview.js')
      && !resourcesPreviewInitial.some((p) => p === '/embed/widget.js' || p === '/ui/app.css' || p === '/ui/ui-app.js' || p === '/ui/ui-core.js' || p === '/ui/conversation-core.js' || p === '/ui/analytics.js' || p.startsWith('/ui/locales/'));
    check('wordpress:lazy-initial-only-loader', lazyOk, { previewInitial, resourcesPreviewInitial });

    await evaluate(cdp, `document.querySelector('.ddw-launcher__btn').click()`);
    await waitFor(cdp, `document.querySelector('[data-dmdwarrior-ai]')?.getAttribute('data-ddw-state') === 'ready' && !!document.querySelector('.ddw-mode-widget[data-ddw-mounted="1"]')`, 20_000);
    await sleep(150);
    const resourcesPreviewAfter = (await resourceSummary()).map((r) => r.path);
    const previewAfter = await evaluate(cdp, `(() => {
      const slot = document.querySelector('[data-dmdwarrior-ai]');
      const canonical = [...document.querySelectorAll('link[data-preview-tag="canonical"]')].map((l) => l.getAttribute('href'));
      const hreflang = [...document.querySelectorAll('link[data-preview-tag="hreflang"]')].map((l) => ({ hreflang: l.getAttribute('hreflang'), href: l.getAttribute('href') }));
      return {
        state: slot?.getAttribute('data-ddw-state') || '',
        hasWidgetRoot: !!slot?.querySelector('.ddw-mode-widget'),
        h1: slot?.querySelector('.ddw-header__title')?.textContent?.trim() || '',
        welcomeH2: slot?.querySelector('.ddw-welcome__title')?.textContent?.trim() || '',
        inputFocused: document.activeElement?.classList.contains('ddw-composer__input') && document.activeElement.closest('[data-dmdwarrior-ai]') !== null,
        url: location.pathname + location.search,
        canonical,
        hreflang,
        theme: slot?.querySelector('.ddw-root')?.getAttribute('data-theme') || '',
        csp: window.__ddwVitals.csp,
      };
    })()`);
    const widgetAssetsLoaded = ['/embed/widget.js', '/ui/app.css', '/ui/ui-app.js', '/ui/ui-core.js', '/ui/conversation-core.js', '/ui/locales/en.json'].every((p) => resourcesPreviewAfter.includes(p))
      && !resourcesPreviewAfter.includes('/ui/analytics.js');
    const tagsUntouched = JSON.stringify(previewInitial.canonical) === JSON.stringify(previewAfter.canonical)
      && JSON.stringify(previewInitial.hreflang) === JSON.stringify(previewAfter.hreflang);
    check('wordpress:click-loads-widget-assets-and-keeps-tags', previewAfter.state === 'ready' && previewAfter.hasWidgetRoot && widgetAssetsLoaded && previewAfter.h1 === en.headerHeadline && previewAfter.welcomeH2 === en.welcomeTitle && previewAfter.url === '/preview/wordpress' && tagsUntouched && previewAfter.csp.length === 0, { previewAfter, widgetAssetsLoaded, tagsUntouched, resourcesPreviewAfter });

    await fillAndSubmit(cdp, '[data-dmdwarrior-ai] .ddw-composer--welcome .ddw-composer__input', 'exon 44 deletion');
    await waitForReply(cdp, 0);
    const widgetResult = await evaluate(cdp, `(() => {
      const slot = document.querySelector('[data-dmdwarrior-ai]');
      const assistant = [...slot.querySelectorAll('.ddw-msg--assistant:not(.ddw-msg--loading):not(.ddw-msg--error)')].at(-1);
      const cards = [...(assistant?.querySelectorAll('.ddw-card') || [])];
      return {
        url: location.pathname + location.search,
        cardCount: cards.length,
        firstType: cards[0]?.getAttribute('data-type') || '',
        firstBadge: cards[0]?.querySelector('.ddw-badge')?.textContent?.trim() || '',
        firstTitle: cards[0]?.querySelector('.ddw-card__link')?.textContent?.trim() || '',
        relatedLinks: cards[0]?.querySelectorAll('.ddw-card__related-link').length || 0,
        linkSafe: cards.every((c) => (c.querySelector('.ddw-card__link')?.getAttribute('href') || '').startsWith('https://dmdwarrior.com/')),
        notice: slot?.querySelector('.ddw-mode-widget .ddw-notice__text')?.textContent?.trim() || '',
        canonical: [...document.querySelectorAll('link[data-preview-tag="canonical"]')].map((l) => l.getAttribute('href')),
        hreflang: [...document.querySelectorAll('link[data-preview-tag="hreflang"]')].map((l) => ({ hreflang: l.getAttribute('hreflang'), href: l.getAttribute('href') })),
      };
    })()`);
    check('wordpress:widget-grounded-conversation', widgetResult.url === '/preview/wordpress' && widgetResult.cardCount >= 1 && widgetResult.cardCount <= 5 && widgetResult.firstType === 'tool' && widgetResult.firstBadge === en.typeLabels.tool && widgetResult.relatedLinks > 0 && widgetResult.linkSafe && widgetResult.notice === en.medicalNotice && JSON.stringify(widgetResult.canonical) === JSON.stringify(previewInitial.canonical) && JSON.stringify(widgetResult.hreflang) === JSON.stringify(previewInitial.hreflang), widgetResult);
    screenshots.push(await captureScreenshot(cdp, 'phase8-preview-wordpress-widget.png', { fullPage: false }));
    await setViewport(cdp, 390, 844);
    const widgetMobileOverflow = await overflowReport(cdp);
    check('wordpress:widget-mobile-no-overflow', widgetMobileOverflow.docOverflow === false && widgetMobileOverflow.offenders.length === 0, widgetMobileOverflow);
    await setViewport(cdp, 1280, 900);

    // Arabic preview launcher + widget RTL.
    await navigate(cdp, `${baseUrl}/preview/wordpress?locale=ar`);
    await waitFor(cdp, `!!document.querySelector('[data-dmdwarrior-ai] .ddw-launcher__btn')`);
    const arPreview = await evaluate(cdp, `(() => ({
      label: document.querySelector('.ddw-launcher__label')?.textContent?.trim() || '',
      dir: document.querySelector('.ddw-launcher')?.getAttribute('dir') || '',
      lang: document.querySelector('.ddw-launcher')?.getAttribute('lang') || '',
    }))()`);
    check('wordpress:arabic-preview-launcher-rtl', arPreview.label === localeData.ar.launcherLabel && arPreview.dir === 'rtl' && arPreview.lang === 'ar', arPreview);
    await evaluate(cdp, `document.querySelector('.ddw-launcher__btn').click()`);
    await waitFor(cdp, `document.querySelector('[data-dmdwarrior-ai]')?.getAttribute('data-ddw-state') === 'ready'`, 20_000);
    const arWidget = await evaluate(cdp, `(() => {
      const slot = document.querySelector('[data-dmdwarrior-ai]');
      return {
        dir: slot?.querySelector('.ddw-root')?.getAttribute('dir') || '',
        lang: slot?.querySelector('.ddw-root')?.getAttribute('lang') || '',
        h1: slot?.querySelector('.ddw-header__title')?.textContent?.trim() || '',
        welcomeH2: slot?.querySelector('.ddw-welcome__title')?.textContent?.trim() || '',
        csp: window.__ddwVitals.csp,
      };
    })()`);
    check('wordpress:arabic-widget-rtl', arWidget.dir === 'rtl' && arWidget.lang === localeData.ar.htmlLang && arWidget.h1 === localeData.ar.headerHeadline && arWidget.welcomeH2 === localeData.ar.welcomeTitle && arWidget.csp.length === 0, arWidget);

    report.widget = {
      initial: previewInitial,
      afterClick: previewAfter,
      afterResult: widgetResult,
      resourcesInitial: resourcesPreviewInitial,
      resourcesAfter: [...new Set(resourcesPreviewAfter)],
      arabic: arPreview,
      arabicWidget: arWidget,
    };
    report.conversation = {
      loading: loadingState,
      reply: firstReply,
      clarify,
      followup: { request: followupBody, state: followupState },
      nct: { request: nctBody, state: nctState },
      advice,
      noResults,
      error: { errorState, retryState },
      newConversation: newConv,
      reload: { afterReload, reloadContext, beforeFollowupCount: beforeReloadCount },
    };
    // Phase 9 analytics: local/preview host must never show consent, load GA,
    // or make any third-party request (analytics is only for the production
    // ai.dmdwarrior.com landing routes after explicit visitor consent).
    await setViewport(cdp, 1280, 900);
    await navigate(cdp, `${baseUrl}/`);
    await waitHydrated(cdp);
    await sleep(250);
    const localAnalytics = await evaluate(cdp, `({
      banner: !!document.querySelector('.ddw-consent'),
      gtagScripts: document.querySelectorAll('script[data-ddw-ga4="1"]').length,
      status: document.documentElement.dataset.ddwAnalytics || '',
      dataLayer: typeof window.dataLayer,
      settingsHidden: !document.querySelector('.ddw-analytics-settings') || document.querySelector('.ddw-analytics-settings').hidden === true,
    })`);
    check('analytics:local-preview-no-consent-no-third-party', !localAnalytics.banner && localAnalytics.gtagScripts === 0
      && localAnalytics.status === 'skipped' && localAnalytics.dataLayer === 'undefined'
      && localAnalytics.settingsHidden && thirdPartyRequests.length === 0, { localAnalytics, thirdPartyRequests: thirdPartyRequests.slice(0, 5) });
    report.privacy = {
      afterConversation: privacyConversation,
      themeStorage: storageOnlyThemePolicy(themeDarkStore),
      localAnalytics,
      thirdPartyRequests,
    };
    report.pageExceptions = pageExceptions;
    check('global:no-runtime-exceptions', pageExceptions.length === 0, pageExceptions.slice(0, 5));
    void beforeReloadCount;
  } finally {
    if (cdp) cdp.close();
    try { chrome.kill(); } catch { /* ignore */ }
    await new Promise((resolve) => server.close(resolve));
    await sleep(250);
    await rm(profileDir, { recursive: true, force: true }).catch(() => {});
  }

  report.summary = {
    checks: checks.length,
    passed: checks.filter((c) => c.ok).length,
    failed: failures.length,
    allPass: failures.length === 0,
  };
  await writeFile(path.join(ARTIFACTS, 'phase8-ui-browser-audit.json'), JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify({
    summary: report.summary,
    failed: failures.map((f) => ({ name: f.name, detail: f.detail })),
    performance: report.performance.welcome,
    interaction: report.performance.afterInteraction,
    screenshots: screenshots.map((s) => s.path),
  }, null, 2));
  if (failures.length > 0) process.exitCode = 1;
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
