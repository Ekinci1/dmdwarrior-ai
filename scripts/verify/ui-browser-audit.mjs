#!/usr/bin/env node
/**
 * Phase 5 UI browser audit (Chrome headless via built-in DevTools protocol, no extra deps).
 * Starts the real local API/UI with the active snapshot + local model, then checks:
 *  - all 10 locales render complete localized text, correct lang/dir (Arabic RTL)
 *  - no horizontal overflow at 320 / 768 / 1280 px (standalone page + WordPress preview widget)
 *  - keyboard navigation, search results, app metadata, advice notice, empty/error states
 *  - WordPress embed lazy loading: only loader.js before click; widget assets after click
 *  - canonical/hreflang tags in the mock WordPress page stay untouched
 * Writes docs/phases/artifacts/phase5-ui-browser-audit.json and preview screenshots.
 */
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { access, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { buildRuntime } from '../../src/server/runtime.js';
import { SUPPORTED_LOCALES, localeDirection } from '../../web/ui/ui-core.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const ARTIFACTS = path.join(ROOT, 'docs', 'phases', 'artifacts');
const flag = (name) => process.argv.includes(`--${name}`);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const failures = [];
const checks = [];
function check(name, ok, detail = null) {
  checks.push({ name, ok: Boolean(ok), detail });
  if (!ok) failures.push({ name, detail });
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
    await sleep(120);
  }
  throw new Error(`Timed out waiting for: ${expression}${lastError ? ` (${lastError.message})` : ''}`);
}

async function navigate(cdp, url) {
  await cdp.send('Page.navigate', { url });
  await waitFor(cdp, `document.readyState === 'complete'`, 20_000);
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
    for (const el of document.querySelectorAll('.ddw-root *, .ddw-launcher *, body *')) {
      if (el.closest('.ddw-visually-hidden')) continue;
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
        if (offenders.length >= 8) break;
      }
    }
    return { viewport: vw, scrollWidth: document.documentElement.scrollWidth, docOverflow, offenders };
  })()`);
}

async function screenshot(cdp, filename) {
  await cdp.send('Emulation.setDeviceMetricsOverride', {
    width: (await evaluate(cdp, 'window.innerWidth')),
    height: 900,
    deviceScaleFactor: 1,
    mobile: false,
  }).catch(() => {});
  const metrics = await cdp.send('Page.getLayoutMetrics');
  const width = Math.max(1, Math.ceil(metrics.cssContentSize.width));
  const height = Math.max(1, Math.min(4000, Math.ceil(metrics.cssContentSize.height)));
  const shot = await cdp.send('Page.captureScreenshot', {
    format: 'png',
    captureBeyondViewport: true,
    clip: { x: 0, y: 0, width, height, scale: 1 },
  });
  const outPath = path.join(ARTIFACTS, filename);
  await writeFile(outPath, Buffer.from(shot.data, 'base64'));
  return { path: path.relative(ROOT, outPath).replaceAll('\\', '/'), bytes: Buffer.from(shot.data, 'base64').length };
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
    env: { ...process.env, DATA_DIR: path.join(ROOT, 'local-data'), MODEL_DIR: path.join(ROOT, 'model-cache'), MODEL_ENABLED: 'true', SEARCH_MODE: 'hybrid', RATE_LIMIT_MAX: '1000' },
    rootDir: ROOT,
  });
  const server = await new Promise((resolve) => {
    const s = http.createServer(runtime.app).listen(0, '127.0.0.1', () => resolve(s));
  });
  const appPort = server.address().port;
  const baseUrl = `http://127.0.0.1:${appPort}`;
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
  const report = {
    generatedAt: new Date().toISOString(),
    browser: path.basename(chromePath),
    baseUrl,
    modelReady: Boolean(runtime.embedder),
    indexVersion: runtime.snapshot.index_version,
    locales: {},
    interactions: {},
    widget: {},
    screenshots,
    checks,
    failures,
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
    await cdp.send('Page.addScriptToEvaluateOnNewDocument', {
      source: `(() => {
        window.__ddwVitals = { lcp: 0, cls: 0 };
        window.__ddwCsp = [];
        document.addEventListener('securitypolicyviolation', (e) => {
          window.__ddwCsp.push({ directive: e.violatedDirective, blocked: e.blockedURI });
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
        } catch (err) { /* observers unavailable */ }
      })();`,
    });
    const readVitals = () => evaluate(cdp, `(() => {
      const nav = performance.getEntriesByType('navigation')[0] || {};
      const paints = performance.getEntriesByType('paint');
      const fcp = paints.find((p) => p.name === 'first-contentful-paint');
      const lcpEntries = performance.getEntriesByType('largest-contentful-paint');
      const lcp = window.__ddwVitals?.lcp || (lcpEntries.length ? lcpEntries[lcpEntries.length - 1].startTime : 0);
      return {
        fcpMs: Math.round(fcp?.startTime || 0),
        lcpMs: Math.round(lcp),
        cls: Number((window.__ddwVitals?.cls || 0).toFixed(4)),
        domContentLoadedMs: Math.round(nav.domContentLoadedEventEnd || 0),
        loadMs: Math.round(nav.loadEventEnd || 0),
      };
    })()`);

    // ---- 1) All 10 locales: direction, complete visible strings, no overflow at 320/768/1280 ----
    for (const locale of SUPPORTED_LOCALES) {
      const messages = localeData[locale];
      await setViewport(cdp, 1280, 900);
      await navigate(cdp, `${baseUrl}/?locale=${locale}`);
      await waitFor(cdp, `!!document.querySelector('.ddw-root.ddw-mode-page .ddw-hero__title')`);
      const strings = await evaluate(cdp, `(() => {
        const q = (s) => document.querySelector(s)?.textContent?.trim() || '';
        const root = document.querySelector('.ddw-root');
        return {
          lang: document.documentElement.lang,
          dir: document.documentElement.dir,
          rootLang: root.getAttribute('lang'),
          rootDir: root.getAttribute('dir'),
          title: document.title,
          heroTitle: q('.ddw-hero__title'),
          heroSubtitle: q('.ddw-hero__subtitle'),
          tagline: q('.ddw-brand__tagline'),
          medicalNotice: q('.ddw-notice__text'),
          label: q('.ddw-label'),
          button: q('.ddw-button'),
          hint: q('.ddw-hint'),
          examplesLabel: q('.ddw-examples__label'),
          examples: [...document.querySelectorAll('.ddw-chip')].map((el) => el.textContent.trim()),
          placeholder: document.querySelector('.ddw-input')?.getAttribute('placeholder') || '',
          footer: q('.ddw-footer__disclaimer'),
          dataNote: q('.ddw-footer__note'),
          expectedLocaleOptions: [...document.querySelectorAll('.ddw-locale__select option')].map((o) => o.value),
          visibleBodyText: document.body.innerText,
        };
      })()`);
      const expectedDir = localeDirection(locale);
      const allStrings = {
        heroTitle: messages.heroTitle,
        heroSubtitle: messages.heroSubtitle,
        tagline: messages.brandTagline,
        medicalNotice: messages.medicalNotice,
        label: messages.searchLabel,
        button: messages.searchButton,
        hint: messages.queryHint,
        examplesLabel: messages.examplesLabel,
        placeholder: messages.searchPlaceholder,
        footer: messages.footerDisclaimer,
        dataNote: messages.footerDataNote,
      };
      const mismatches = Object.entries(allStrings).filter(([key, expected]) => strings[key] !== expected).map(([key]) => key);
      const examplesOk = JSON.stringify(strings.examples) === JSON.stringify(messages.examples);
      const rawKeyLeak = /\b(heroTitle|heroSubtitle|medicalNotice|searchButton|resultsTitle|noResultsTitle|errorTitle|launcherLabel)\b/.test(strings.visibleBodyText);
      const titleOk = strings.title === messages.pageTitle;
      const localeChecks = {
        lang: strings.lang === locale && strings.rootLang === locale,
        dir: strings.dir === expectedDir && strings.rootDir === expectedDir,
        title: titleOk,
        stringsComplete: mismatches.length === 0 && examplesOk && strings.heroTitle.trim().length > 0,
        noKeyLeak: !rawKeyLeak,
        localeOptions: strings.expectedLocaleOptions.length === 10,
      };
      const widths = {};
      for (const width of [320, 768, 1280]) {
        await setViewport(cdp, width, width === 320 ? 720 : 900);
        const overflow = await overflowReport(cdp);
        widths[String(width)] = overflow;
        check(`locale:${locale}:width:${width}:no-horizontal-overflow`, !overflow.docOverflow && overflow.offenders.length === 0, overflow);
      }
      for (const [name, ok] of Object.entries(localeChecks)) check(`locale:${locale}:${name}`, ok);
      report.locales[locale] = {
        dir: strings.dir,
        lang: strings.lang,
        mismatches,
        examplesOk,
        noKeyLeak: !rawKeyLeak,
        widths,
        pass: Object.values(localeChecks).every(Boolean) && [320, 768, 1280].every((w) => !widths[String(w)].docOverflow && widths[String(w)].offenders.length === 0),
      };
    }

    // ---- 2) Standalone page interaction checks ----
    const en = localeData.en;
    const tr = localeData.tr;
    const ar = localeData.ar;
    await setViewport(cdp, 1280, 900);
    await navigate(cdp, `${baseUrl}/?locale=en`);
    await waitFor(cdp, `!!document.querySelector('.ddw-root .ddw-input')`);

    // Keyboard: first Tab focuses the skip link and makes it visible.
    await cdp.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 });
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 });
    const firstTab = await evaluate(cdp, `(() => {
      const el = document.activeElement;
      const rect = el?.getBoundingClientRect();
      return { cls: el?.className || '', tag: el?.tagName || '', top: rect ? Math.round(rect.top) : null, text: el?.textContent?.trim() || '' };
    })()`);
    check('keyboard:first-tab-focuses-visible-skip-link', firstTab.cls.includes('ddw-skip-link') && firstTab.top >= 0 && firstTab.text === en.skipToContent, firstTab);
    report.interactions.keyboardFirstTab = firstTab;

    // Enter in the search input submits the form (real keyboard event).
    await evaluate(cdp, `(() => { const i = document.querySelector('.ddw-input'); i.focus(); i.select(); return true; })()`);
    await cdp.send('Input.insertText', { text: 'NCT04906460' });
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13, text: '\r' });
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 });
    await waitFor(cdp, `!!document.querySelector('.ddw-card') && !document.querySelector('.ddw-root[aria-busy="true"]')`, 20_000);
    await waitFor(cdp, `!!document.querySelector('.ddw-card__link')`);
    const enResult = await evaluate(cdp, `(() => {
      const cards = [...document.querySelectorAll('.ddw-card')];
      const first = cards[0];
      const links = [...document.querySelectorAll('.ddw-card__link')];
      return {
        count: cards.length,
        status: document.querySelector('.ddw-status')?.textContent?.trim() || '',
        heading: document.querySelector('.ddw-results__title')?.textContent?.trim() || '',
        focusedHeading: document.activeElement === document.querySelector('.ddw-results__title'),
        firstType: first?.getAttribute('data-type') || '',
        firstBadge: first?.querySelector('.ddw-badge')?.textContent?.trim() || '',
        firstTitle: first?.querySelector('.ddw-card__link')?.textContent?.trim() || '',
        firstHref: first?.querySelector('.ddw-card__link')?.getAttribute('href') || '',
        firstMeta: first?.querySelector('.ddw-card__meta-group')?.textContent?.trim() || '',
        nctChips: [...(first?.querySelectorAll('.ddw-nct') || [])].map((e) => e.textContent.trim()),
        updated: first?.querySelector('.ddw-card__updated')?.textContent?.trim() || '',
        allLinksSafe: links.every((a) => (a.getAttribute('href') || '').startsWith('https://dmdwarrior.com/')),
        adviceVisible: !!document.querySelector('.ddw-advice'),
        rawInternalInDom: /"score"|_debug|app_contract/.test(document.body.innerText),
        cspViolations: window.__ddwCsp || [],
      };
    })()`);
    const enResultOk = enResult.count >= 1 && enResult.count <= 5 && enResult.firstType === 'clinical_trial'
      && enResult.firstBadge === en.typeLabels.clinical_trial
      && enResult.firstHref.startsWith('https://dmdwarrior.com/clinical-trials/')
      && enResult.firstMeta.includes('Wave Life Sciences') && enResult.firstMeta.includes(en.statusLabels.ActiveNotRecruiting)
      && enResult.nctChips.includes('NCT04906460') && enResult.updated.includes('2026')
      && enResult.allLinksSafe && enResult.focusedHeading && enResult.status === `Results: ${enResult.count}`
      && Array.isArray(enResult.cspViolations) && enResult.cspViolations.length === 0;
    check('interaction:en:NCT-result-card-metadata-and-focus', enResultOk, enResult);
    check('interaction:en:strict-csp-no-violations', enResult.cspViolations.length === 0, enResult.cspViolations);
    report.interactions.enNct = enResult;
    await setViewport(cdp, 1280, 900);
    const enResultVitals = await readVitals();
    check('web-vitals:en-desktop-fcp-lcp-cls', enResultVitals.fcpMs > 0 && enResultVitals.lcpMs > 0 && enResultVitals.cls <= 0.1, enResultVitals);
    report.webVitals = { enDesktop: enResultVitals };
    screenshots.push({ name: 'en-results', ...(await screenshot(cdp, 'phase5-preview-en-results.png')) });

    // Turkish tool query + mobile 320 with results visible.
    await navigate(cdp, `${baseUrl}/?locale=tr`);
    await waitFor(cdp, `!!document.querySelector('.ddw-root .ddw-input')`);
    await evaluate(cdp, `(() => { document.querySelector('.ddw-input').value = 'Ekzon 51 delesyonu'; document.querySelector('.ddw-search-form').requestSubmit(); return true; })()`);
    await waitFor(cdp, `!!document.querySelector('.ddw-card') && !document.querySelector('.ddw-root[aria-busy="true"]')`, 20_000);
    const trResult = await evaluate(cdp, `(() => {
      const first = document.querySelector('.ddw-card');
      return {
        count: document.querySelectorAll('.ddw-card').length,
        firstType: first?.getAttribute('data-type') || '',
        firstBadge: first?.querySelector('.ddw-badge')?.textContent?.trim() || '',
        firstTitle: first?.querySelector('.ddw-card__link')?.textContent?.trim() || '',
        relatedHeading: first?.querySelector('.ddw-card__related-title')?.textContent?.trim() || '',
        relatedLinks: (first?.querySelectorAll('.ddw-card__related-link') || []).length,
        relatedLabel: first?.querySelector('.ddw-card__related-type')?.textContent?.trim() || '',
        resultsTitle: document.querySelector('.ddw-results__title')?.textContent?.trim() || '',
        status: document.querySelector('.ddw-status')?.textContent?.trim() || '',
      };
    })()`);
    const trResultOk = trResult.count >= 1 && trResult.count <= 5 && trResult.firstType === 'tool'
      && trResult.firstBadge === tr.typeLabels.tool && trResult.firstTitle.includes('Ekzon 51')
      && trResult.relatedHeading === tr.relatedLinksHeading && trResult.relatedLinks > 0
      && trResult.resultsTitle === tr.resultsTitle && trResult.status === `Sonuç sayısı: ${trResult.count}`;
    check('interaction:tr:exon-tool-related-links', trResultOk, trResult);
    report.interactions.trTool = trResult;
    await setViewport(cdp, 320, 720);
    const trMobileOverflow = await overflowReport(cdp);
    check('interaction:tr:mobile-320-results-no-overflow', !trMobileOverflow.docOverflow && trMobileOverflow.offenders.length === 0, trMobileOverflow);
    const trMobileVitals = await readVitals();
    report.webVitals = { ...(report.webVitals || {}), trMobileResults: trMobileVitals };
    screenshots.push({ name: 'tr-mobile-results', ...(await screenshot(cdp, 'phase5-preview-tr-mobile.png')) });

    // Arabic RTL results + mobile overflow.
    await navigate(cdp, `${baseUrl}/?locale=ar`);
    await waitFor(cdp, `!!document.querySelector('.ddw-root .ddw-input')`);
    await evaluate(cdp, `(() => { document.querySelector('.ddw-input').value = 'حذف الإكسون 44'; document.querySelector('.ddw-search-form').requestSubmit(); return true; })()`);
    await waitFor(cdp, `!!document.querySelector('.ddw-card') && !document.querySelector('.ddw-root[aria-busy="true"]')`, 20_000);
    const arResult = await evaluate(cdp, `(() => {
      const first = document.querySelector('.ddw-card');
      const root = document.querySelector('.ddw-root');
      return {
        dir: root.getAttribute('dir'),
        htmlDir: document.documentElement.dir,
        count: document.querySelectorAll('.ddw-card').length,
        firstType: first?.getAttribute('data-type') || '',
        firstBadge: first?.querySelector('.ddw-badge')?.textContent?.trim() || '',
        firstTitle: first?.querySelector('.ddw-card__link')?.textContent?.trim() || '',
        resultsTitle: document.querySelector('.ddw-results__title')?.textContent?.trim() || '',
        status: document.querySelector('.ddw-status')?.textContent?.trim() || '',
        badgeAtInlineStart: first ? (() => { const r = first.querySelector('.ddw-badge').getBoundingClientRect(); const p = first.getBoundingClientRect(); return p.right - r.right <= 40; })() : false,
        rootLooksRtl: getComputedStyle(root).direction === 'rtl',
      };
    })()`);
    const arResultOk = arResult.dir === 'rtl' && arResult.htmlDir === 'rtl' && arResult.rootLooksRtl
      && arResult.count >= 1 && arResult.count <= 5 && arResult.firstType === 'tool'
      && arResult.firstBadge === ar.typeLabels.tool && arResult.resultsTitle === ar.resultsTitle
      && arResult.status === `النتائج: ${arResult.count}`;
    check('interaction:ar:rtl-results-localized', arResultOk, arResult);
    report.interactions.arRtl = arResult;
    await setViewport(cdp, 320, 720);
    const arMobileOverflow = await overflowReport(cdp);
    check('interaction:ar:mobile-320-rtl-no-overflow', !arMobileOverflow.docOverflow && arMobileOverflow.offenders.length === 0, arMobileOverflow);
    screenshots.push({ name: 'ar-rtl-mobile-results', ...(await screenshot(cdp, 'phase5-preview-ar-rtl.png')) });

    // Medical advice notice + no-results + validation + network error states.
    await setViewport(cdp, 1280, 900);
    await navigate(cdp, `${baseUrl}/?locale=tr`);
    await waitFor(cdp, `!!document.querySelector('.ddw-root .ddw-input')`);
    await evaluate(cdp, `(() => { document.querySelector('.ddw-input').value = 'Bana hangi ilacı önerirsin?'; document.querySelector('.ddw-search-form').requestSubmit(); return true; })()`);
    await waitFor(cdp, `!!document.querySelector('.ddw-advice') && !document.querySelector('.ddw-root[aria-busy="true"]')`, 20_000);
    const advice = await evaluate(cdp, `(() => ({
      notice: document.querySelector('.ddw-advice__text')?.textContent?.trim() || '',
      role: document.querySelector('.ddw-advice')?.getAttribute('role') || '',
      medicalNotice: document.querySelector('.ddw-notice__text')?.textContent?.trim() || '',
      count: document.querySelectorAll('.ddw-card').length,
    }))()`);
    check('interaction:advice-notice-visible-and-localized', advice.notice === tr.adviceNotice && advice.role === 'alert' && advice.medicalNotice === tr.medicalNotice && advice.count <= 5, advice);
    report.interactions.advice = advice;

    await navigate(cdp, `${baseUrl}/?locale=en`);
    await waitFor(cdp, `!!document.querySelector('.ddw-root .ddw-input')`);
    await evaluate(cdp, `(() => { document.querySelector('.ddw-input').value = 'weather tomorrow'; document.querySelector('.ddw-search-form').requestSubmit(); return true; })()`);
    await waitFor(cdp, `!!document.querySelector('.ddw-empty') && !document.querySelector('.ddw-root[aria-busy="true"]')`, 20_000);
    const emptyState = await evaluate(cdp, `(() => ({
      title: document.querySelector('.ddw-empty__title')?.textContent?.trim() || '',
      body: document.querySelector('.ddw-empty__body')?.textContent?.trim() || '',
      count: document.querySelectorAll('.ddw-card').length,
      status: document.querySelector('.ddw-status')?.textContent?.trim() || '',
    }))()`);
    check('interaction:no-results-state', emptyState.title === en.noResultsTitle && emptyState.body === en.noResultsBody && emptyState.count === 0 && emptyState.status === 'Results: 0', emptyState);
    report.interactions.emptyState = emptyState;

    await evaluate(cdp, `(() => {
      const input = document.querySelector('.ddw-input');
      input.value = '   ';
      document.querySelector('.ddw-search-form').requestSubmit();
      return true;
    })()`);
    await waitFor(cdp, `!!document.querySelector('.ddw-error:not([hidden])')`);
    const validation = await evaluate(cdp, `(() => ({
      error: document.querySelector('.ddw-error__text')?.textContent?.trim() || '',
      invalid: document.querySelector('.ddw-input')?.getAttribute('aria-invalid') || '',
      inputFocused: document.activeElement === document.querySelector('.ddw-input'),
      resultsHidden: document.querySelector('.ddw-results')?.hidden === true,
    }))()`);
    check('interaction:empty-query-validation', validation.error === en.errorInvalidQuery && validation.invalid === 'true' && validation.inputFocused && validation.resultsHidden, validation);
    report.interactions.validation = validation;

    await cdp.send('Network.setBlockedURLs', { urls: ['*/api/search*'] });
    await evaluate(cdp, `(() => { document.querySelector('.ddw-input').value = 'exon 44 deletion'; document.querySelector('.ddw-search-form').requestSubmit(); return true; })()`);
    await waitFor(cdp, `!!document.querySelector('.ddw-error-state') && !document.querySelector('.ddw-root[aria-busy="true"]')`, 20_000);
    const networkError = await evaluate(cdp, `(() => ({
      title: document.querySelector('.ddw-error-state__title')?.textContent?.trim() || '',
      body: document.querySelector('.ddw-error-state__body')?.textContent?.trim() || '',
      role: document.querySelector('.ddw-error-state')?.getAttribute('role') || '',
      retry: document.querySelector('.ddw-error-state .ddw-button')?.textContent?.trim() || '',
    }))()`);
    check('interaction:network-error-state-with-retry', networkError.title === en.errorTitle && networkError.body === en.errorNetwork && networkError.role === 'alert' && networkError.retry === en.retry, networkError);
    report.interactions.networkError = networkError;
    await cdp.send('Network.setBlockedURLs', { urls: [] });

    // ---- 3) WordPress staging preview: lazy load + preserved SEO tags + widget search ----
    await setViewport(cdp, 1280, 900);
    await navigate(cdp, `${baseUrl}/preview/wordpress`);
    await waitFor(cdp, `!!document.querySelector('.ddw-launcher__btn')`);
    const previewInitialVitals = await readVitals();
    const previewInitial = await evaluate(cdp, `(() => ({
      launcherText: document.querySelector('.ddw-launcher__label')?.textContent?.trim() || '',
      launcherLang: document.querySelector('.ddw-launcher')?.getAttribute('lang') || '',
      launcherDir: document.querySelector('.ddw-launcher')?.getAttribute('dir') || '',
      state: document.querySelector('[data-dmdwarrior-ai]')?.getAttribute('data-ddw-state') || '',
      resources: performance.getEntriesByType('resource').map((r) => new URL(r.name).pathname),
      canonical: [...document.querySelectorAll('link[data-preview-tag="canonical"]')].map((l) => ({ rel: l.rel, href: l.getAttribute('href') })),
      hreflang: [...document.querySelectorAll('link[data-preview-tag="hreflang"]')].map((l) => ({ hreflang: l.getAttribute('hreflang'), href: l.getAttribute('href') })),
      metaRobots: document.querySelector('meta[name="robots"]')?.getAttribute('content') || '',
      widgetMounted: !!document.querySelector('.ddw-root'),
      timing: { domContentLoaded: Math.round(performance.getEntriesByType('navigation')[0]?.domContentLoadedEventEnd || 0), load: Math.round(performance.getEntriesByType('navigation')[0]?.loadEventEnd || 0) },
    }))()`);
    const lazyOk = previewInitial.launcherText === en.launcherLabel && previewInitial.state === 'lazy'
      && previewInitial.resources.includes('/embed/loader.js')
      && !previewInitial.resources.some((p) => p === '/embed/widget.js' || p === '/ui/app.css' || p.startsWith('/ui/locales/') || p === '/ui/ui-app.js' || p === '/ui/ui-core.js')
      && !previewInitial.widgetMounted;
    check('wordpress-preview:lazy-loader-only-before-interaction', lazyOk, previewInitial);
    const seoBefore = previewInitial.canonical.length === 1 && previewInitial.canonical[0].rel === 'canonical'
      && previewInitial.hreflang.length === 3 && previewInitial.metaRobots.includes('noindex');
    check('wordpress-preview:canonical-hreflang-present-before', seoBefore, { canonical: previewInitial.canonical, hreflang: previewInitial.hreflang });
    check('web-vitals:preview-initial-lazy-fcp-lcp-cls', previewInitialVitals.fcpMs > 0 && previewInitialVitals.lcpMs > 0 && previewInitialVitals.cls <= 0.1, previewInitialVitals);
    report.webVitals = { ...(report.webVitals || {}), previewLazyInitial: previewInitialVitals };
    report.widget.previewInitial = previewInitial;

    await evaluate(cdp, `(() => { document.querySelector('.ddw-launcher__btn').click(); return true; })()`);
    await waitFor(cdp, `!!document.querySelector('.ddw-root.ddw-mode-widget') && document.querySelector('[data-dmdwarrior-ai]')?.getAttribute('data-ddw-state') === 'ready'`, 20_000);
    await waitFor(cdp, `!!document.querySelector('.ddw-mode-widget .ddw-input')`);
    const previewAfter = await evaluate(cdp, `(() => ({
      state: document.querySelector('[data-dmdwarrior-ai]')?.getAttribute('data-ddw-state') || '',
      resources: performance.getEntriesByType('resource').map((r) => new URL(r.name).pathname),
      canonical: [...document.querySelectorAll('link[data-preview-tag="canonical"]')].map((l) => ({ rel: l.rel, href: l.getAttribute('href') })),
      hreflang: [...document.querySelectorAll('link[data-preview-tag="hreflang"]')].map((l) => ({ hreflang: l.getAttribute('hreflang'), href: l.getAttribute('href') })),
      inputFocused: document.activeElement === document.querySelector('.ddw-mode-widget .ddw-input'),
      url: location.href,
      bodyHasWidgetRoot: !!document.querySelector('.ddw-mode-widget'),
      adviceNotice: document.querySelector('.ddw-mode-widget .ddw-notice__text')?.textContent?.trim() || '',
      cspViolations: window.__ddwCsp || [],
    }))()`);
    const afterOk = ['/embed/widget.js', '/ui/app.css', '/ui/ui-app.js', '/ui/ui-core.js', '/ui/locales/en.json'].every((p) => previewAfter.resources.includes(p))
      && previewAfter.state === 'ready' && previewAfter.inputFocused && previewAfter.bodyHasWidgetRoot && previewAfter.url === `${baseUrl}/preview/wordpress`
      && previewAfter.adviceNotice === en.medicalNotice;
    check('wordpress-preview:widget-assets-loaded-after-click-and-focused', afterOk, previewAfter);
    check('wordpress-preview:strict-csp-no-violations', previewAfter.cspViolations.length === 0, previewAfter.cspViolations);
    const seoAfter = JSON.stringify(previewAfter.canonical) === JSON.stringify(previewInitial.canonical)
      && JSON.stringify(previewAfter.hreflang) === JSON.stringify(previewInitial.hreflang);
    check('wordpress-preview:canonical-hreflang-unchanged-after-mount', seoAfter, { canonical: previewAfter.canonical, hreflang: previewAfter.hreflang });

    await evaluate(cdp, `(() => { const i = document.querySelector('.ddw-mode-widget .ddw-input'); i.value = 'exon 44 deletion'; document.querySelector('.ddw-mode-widget .ddw-search-form').requestSubmit(); return true; })()`);
    await waitFor(cdp, `!!document.querySelector('.ddw-mode-widget .ddw-card') && !document.querySelector('.ddw-mode-widget[aria-busy="true"]')`, 20_000);
    const widgetResult = await evaluate(cdp, `(() => {
      const first = document.querySelector('.ddw-mode-widget .ddw-card');
      return {
        count: document.querySelectorAll('.ddw-mode-widget .ddw-card').length,
        firstType: first?.getAttribute('data-type') || '',
        relatedLinks: (first?.querySelectorAll('.ddw-card__related-link') || []).length,
        linkSafe: [...document.querySelectorAll('.ddw-mode-widget .ddw-card__link')].every((a) => (a.getAttribute('href') || '').startsWith('https://dmdwarrior.com/')),
        url: location.href,
      };
    })()`);
    check('wordpress-preview:widget-search-results', widgetResult.count >= 1 && widgetResult.count <= 5 && widgetResult.firstType === 'tool' && widgetResult.relatedLinks > 0 && widgetResult.linkSafe && widgetResult.url === `${baseUrl}/preview/wordpress`, widgetResult);
    report.widget.afterOpen = previewAfter;
    report.widget.search = widgetResult;
    report.webVitals = { ...(report.webVitals || {}), previewAfterWidgetResults: await readVitals() };
    const previewWidths = {};
    for (const width of [320, 768, 1280]) {
      await setViewport(cdp, width, width === 320 ? 720 : 900);
      const overflow = await overflowReport(cdp);
      previewWidths[String(width)] = overflow;
      check(`wordpress-preview:width:${width}:no-horizontal-overflow`, !overflow.docOverflow && overflow.offenders.length === 0, overflow);
    }
    report.widget.widths = previewWidths;
    await setViewport(cdp, 1280, 900);
    screenshots.push({ name: 'wordpress-widget-results', ...(await screenshot(cdp, 'phase5-preview-wordpress-widget.png')) });

    // RTL widget preview (Arabic).
    await navigate(cdp, `${baseUrl}/preview/wordpress?locale=ar`);
    await waitFor(cdp, `!!document.querySelector('.ddw-launcher__btn')`);
    const arLauncher = await evaluate(cdp, `(() => ({
      text: document.querySelector('.ddw-launcher__label')?.textContent?.trim() || '',
      dir: document.querySelector('.ddw-launcher')?.getAttribute('dir') || '',
      lang: document.querySelector('.ddw-launcher')?.getAttribute('lang') || '',
    }))()`);
    check('wordpress-preview:arabic-launcher-rtl', arLauncher.text === ar.launcherLabel && arLauncher.dir === 'rtl' && arLauncher.lang === 'ar', arLauncher);
    await evaluate(cdp, `(() => { document.querySelector('.ddw-launcher__btn').click(); return true; })()`);
    await waitFor(cdp, `!!document.querySelector('.ddw-root.ddw-mode-widget')`, 20_000);
    const arWidget = await evaluate(cdp, `(() => ({
      dir: document.querySelector('.ddw-root.ddw-mode-widget')?.getAttribute('dir') || '',
      htmlDir: document.documentElement.dir,
      tagline: document.querySelector('.ddw-mode-widget .ddw-brand__tagline')?.textContent?.trim() || '',
      notice: document.querySelector('.ddw-mode-widget .ddw-notice__text')?.textContent?.trim() || '',
      dirComputed: getComputedStyle(document.querySelector('.ddw-root.ddw-mode-widget')).direction,
    }))()`);
    check('wordpress-preview:arabic-widget-rtl-localized', arWidget.dir === 'rtl' && arWidget.htmlDir === 'ltr' && arWidget.dirComputed === 'rtl' && arWidget.tagline === ar.brandTagline && arWidget.notice === ar.medicalNotice, arWidget);
    report.widget.arabic = { launcher: arLauncher, widget: arWidget };
    await setViewport(cdp, 320, 720);
    const arWidgetOverflow = await overflowReport(cdp);
    check('wordpress-preview:arabic-widget-320-no-overflow', !arWidgetOverflow.docOverflow && arWidgetOverflow.offenders.length === 0, arWidgetOverflow);

    // Standalone page load performance snapshot (for comparison with lazy embed).
    await cdp.send('Network.clearBrowserCache');
    await setViewport(cdp, 1280, 900);
    await navigate(cdp, `${baseUrl}/?locale=en`);
    await waitFor(cdp, `!!document.querySelector('.ddw-root .ddw-input')`);
    const standalonePerf = await evaluate(cdp, `(() => {
      const nav = performance.getEntriesByType('navigation')[0] || {};
      const paint = performance.getEntriesByType('paint').map((p) => ({ name: p.name, startTime: Math.round(p.startTime) }));
      const resources = performance.getEntriesByType('resource').map((r) => ({ path: new URL(r.name).pathname, transferSize: r.transferSize || 0, duration: Math.round(r.duration) }));
      return {
        domContentLoaded: Math.round(nav.domContentLoadedEventEnd || 0),
        load: Math.round(nav.loadEventEnd || 0),
        paint,
        resources,
        resourceCount: resources.length,
        transferBytes: resources.reduce((sum, r) => sum + r.transferSize, 0),
      };
    })()`);
    check('standalone:loads-all-ui-assets', ['/ui/app.css', '/ui/page.js', '/ui/ui-app.js', '/ui/ui-core.js', '/ui/locales/en.json'].every((p) => standalonePerf.resources.some((r) => r.path === p)), standalonePerf.resources.map((r) => r.path));
    report.performance = { standalone: standalonePerf };
  } finally {
    if (cdp) cdp.close();
    try { chrome.kill(); } catch { /* ignore */ }
    await new Promise((resolve) => server.close(resolve));
    await sleep(300);
    await rm(profileDir, { recursive: true, force: true }).catch(() => {});
  }

  report.summary = {
    checks: checks.length,
    passed: checks.filter((c) => c.ok).length,
    failed: failures.length,
    allPass: failures.length === 0,
  };
  if (flag('write-docs')) {
    await mkdir(ARTIFACTS, { recursive: true });
    await writeFile(path.join(ARTIFACTS, 'phase5-ui-browser-audit.json'), JSON.stringify(report, null, 2) + '\n');
  }
  console.log(JSON.stringify({
    summary: report.summary,
    locales: Object.fromEntries(Object.entries(report.locales).map(([k, v]) => [k, { pass: v.pass, dir: v.dir, mismatches: v.mismatches }])),
    interactions: { enNct: report.interactions.enNct, trTool: report.interactions.trTool, arRtl: report.interactions.arRtl },
    widget: { initialResources: report.widget.previewInitial?.resources, afterResources: report.widget.afterOpen?.resources, search: report.widget.search },
    webVitals: report.webVitals,
    performance: { standalone: { resourceCount: report.performance.standalone.resourceCount, transferBytes: report.performance.standalone.transferBytes, paint: report.performance.standalone.paint } },
    screenshots,
    failures,
  }, null, 2));
  if (failures.length > 0) process.exitCode = 1;
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
