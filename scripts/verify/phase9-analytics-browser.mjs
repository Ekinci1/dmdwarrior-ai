#!/usr/bin/env node
/**
 * Phase 9 GA4 final browser audit (local only; REAL Google gtag.js code).
 *
 * - Fetches the real https://www.googletagmanager.com/gtag/js?id=G-K8M49QXNXQ
 *   script once via Node, records its SHA-256 and serves those exact bytes
 *   through CDP Fetch interception (no stub/mocked gtag.js).
 * - Serves the local runtime as https://ai.dmdwarrior.com through CDP Fetch.
 * - Captures every Google Analytics request at the Fetch interception layer
 *   and fulfills it locally with 204 so the real gtag.js constructs the exact
 *   network payloads while NO synthetic hit is actually delivered to Google.
 * - Verifies consent persistence in localStorage key ddw-analytics-consent,
 *   later preference changes, host-only basic _ga cookies, single page_view,
 *   no Analytics request before consent, and that synthetic sensitive query/
 *   chat/result-link/form/site-search data never appears in GA payloads.
 *
 * Writes docs/phases/artifacts/phase9-analytics-browser-report.json.
 */
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { access, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { buildRuntime } from '../../src/server/runtime.js';
import { SUPPORTED_LOCALES } from '../../src/search/text.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const ARTIFACTS = path.join(ROOT, 'docs', 'phases', 'artifacts');
const SITE = 'https://ai.dmdwarrior.com';
const MEASUREMENT_ID = 'G-K8M49QXNXQ';
const REAL_GTAG_URL = `https://www.googletagmanager.com/gtag/js?id=${MEASUREMENT_ID}`;
const ROUTES = { en: '/', tr: '/tr', zh: '/zh', hi: '/hi', es: '/es', fr: '/fr', de: '/de', pt: '/pt', ru: '/ru', ar: '/ar' };
const SENSITIVE_MARKERS = [
  'confidential-family-probe', 'my son has exon 44 deletion', 'exon 44 deletion',
  'NCT04906460', 'patient-name', 'secret-health-note', 'search_term', 'form_submit', 'form_start',
];
const FORBIDDEN_EVENTS = new Set(['view_search_results', 'form_start', 'form_submit', 'click', 'file_download', 'video_start', 'video_progress', 'video_complete']);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const checks = [];
const failures = [];

function check(name, ok, detail = null) {
  const entry = { name, ok: Boolean(ok), ...(detail !== null && detail !== undefined ? { detail } : {}) };
  checks.push(entry);
  if (!ok) failures.push(entry);
}
function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.once('error', reject);
    s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); });
  });
}
async function findChrome() {
  const candidates = [
    process.env.CHROME_PATH,
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser',
  ].filter(Boolean);
  for (const candidate of candidates) {
    try { await access(candidate); return candidate; } catch { /* next */ }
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
      for (const handler of this.handlers.get(msg.method) || []) {
        try { handler(msg.params); } catch { /* ignore listener errors */ }
      }
    };
  }
  async open() { await this.ready; }
  on(method, handler) {
    if (!this.handlers.has(method)) this.handlers.set(method, []);
    this.handlers.get(method).push(handler);
  }
  send(method, params = {}) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  close() { try { this.ws.close(); } catch { /* ignore */ } }
}

async function evaluate(cdp, expression) {
  const result = await cdp.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true });
  if (result.exceptionDetails) throw new Error(`Evaluate failed: ${result.exceptionDetails.text || ''} ${result.exceptionDetails.exception?.description || ''}`);
  return result.result?.value;
}
async function waitFor(cdp, expression, timeoutMs = 25_000) {
  const started = Date.now();
  let lastError = null;
  while (Date.now() - started < timeoutMs) {
    try {
      const value = await evaluate(cdp, expression);
      if (value) return value;
    } catch (err) { lastError = err; }
    await sleep(70);
  }
  throw new Error(`Timed out waiting for: ${expression}${lastError ? ` (${lastError.message})` : ''}`);
}
async function navigate(cdp, url, { referrer = null } = {}) {
  const params = { url };
  if (referrer) params.referrer = referrer;
  await cdp.send('Page.navigate', params);
  await waitFor(cdp, 'document.readyState === "complete"', 30_000);
}
async function waitHydrated(cdp) {
  await waitFor(cdp, '!!document.querySelector(".ddw-root[data-ddw-mounted=\\"1\\"]")', 30_000);
}
async function setViewport(cdp, width, height = 900) {
  await cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width <= 480, screenWidth: width, screenHeight: height });
  await sleep(100);
}
function responseHeaders(headers) {
  const out = [];
  for (const [name, value] of headers.entries()) {
    if (['content-encoding', 'transfer-encoding', 'connection', 'content-length'].includes(name.toLowerCase())) continue;
    out.push({ name, value });
  }
  return out;
}
function decodePostData(request) {
  const direct = request.postData || '';
  if (direct) return direct;
  if (Array.isArray(request.postDataEntries)) {
    return request.postDataEntries
      .map((entry) => Buffer.from(entry.bytes || '', 'base64').toString('utf8'))
      .join('');
  }
  return '';
}
function parseGaPayload(entry) {
  const params = new URLSearchParams();
  try {
    const u = new URL(entry.url);
    for (const [k, v] of u.searchParams) params.append(k, v);
  } catch { /* ignore */ }
  if (entry.postData) {
    try {
      for (const [k, v] of new URLSearchParams(entry.postData)) params.append(k, v);
    } catch { /* ignore */ }
  }
  const map = {};
  for (const [k, v] of params) {
    map[k] = map[k] === undefined ? v : `${map[k]},${v}`;
  }
  return {
    host: (() => { try { return new URL(entry.url).hostname; } catch { return ''; } })(),
    path: (() => { try { return new URL(entry.url).pathname; } catch { return ''; } })(),
    method: entry.method,
    event: map.en || (map.t === 'pageview' ? 'page_view' : null),
    params: map,
    paramNames: [...new Set([...params.keys()])].sort(),
    postData: entry.postData || null,
    url: entry.url,
  };
}
function payloadContains(parsed, needle) {
  return parsed.url.includes(needle) || (parsed.postData || '').includes(needle)
    || Object.values(parsed.params).some((v) => String(v).includes(needle));
}
function urlsInPayload(parsed) {
  const out = [];
  for (const [k, v] of Object.entries(parsed.params)) {
    const s = String(v);
    if (/^https?:\/\//.test(s)) out.push({ key: k, value: s });
  }
  return out;
}
function sensitiveUrlViolations(parsed) {
  const violations = [];
  const urls = urlsInPayload(parsed);
  // Google's /td tag-diagnostics payload carries a scheme-less dl=ai.dmdwarrior.com/tr.
  for (const [key, value] of Object.entries(parsed.params)) {
    const s = String(value);
    if (/^(?:ai\.)?dmdwarrior\.com(?:\/|$)/.test(s)) urls.push({ key: `scheme-less:${key}`, value: `https://${s}` });
  }
  for (const { key, value } of urls) {
    let u;
    try { u = new URL(value); } catch { violations.push(`${key}:invalid-url`); continue; }
    if (u.search || u.hash) violations.push(`${key}:query-or-hash`);
    if (u.hostname === 'ai.dmdwarrior.com') {
      if (!Object.values(ROUTES).includes(u.pathname)) violations.push(`${key}:non-canonical-ai-path`);
    } else if (u.hostname === 'dmdwarrior.com' || u.hostname === 'www.dmdwarrior.com') {
      if (u.pathname !== '/') violations.push(`${key}:referrer-path`);
    } else if (u.hostname !== 'www.google-analytics.com' && u.hostname !== 'analytics.google.com') {
      violations.push(`${key}:unexpected-host:${u.hostname}`);
    }
  }
  for (const marker of SENSITIVE_MARKERS) {
    if (payloadContains(parsed, marker)) violations.push(`marker:${marker}`);
  }
  return violations;
}

async function main() {
  const chromePath = await findChrome();
  if (!chromePath) throw new Error('Chrome/Edge not found. Set CHROME_PATH to run the GA4 browser audit.');
  await mkdir(ARTIFACTS, { recursive: true });

  // Fetch the REAL Google Analytics gtag.js code once (actual production script).
  const realGtagResponse = await fetch(REAL_GTAG_URL, {
    headers: { 'User-Agent': `Mozilla/5.0 (compatible; DMDWarriorAI-ga4-audit/1.0; +${SITE})` },
  });
  if (!realGtagResponse.ok) throw new Error(`Real gtag.js fetch failed: ${realGtagResponse.status}`);
  const realGtagText = await realGtagResponse.text();
  const realGtagBytes = Buffer.from(realGtagText, 'utf8');
  const realGtagInfo = {
    url: REAL_GTAG_URL,
    http: realGtagResponse.status,
    contentType: realGtagResponse.headers.get('content-type'),
    bytes: realGtagBytes.length,
    sha256: createHash('sha256').update(realGtagBytes).digest('hex'),
    fetchedAt: new Date().toISOString(),
    delivery: 'exact fetched Google bytes fulfilled through CDP Fetch; no gtag.js stub',
  };

  const messagesByLocale = {};
  for (const locale of SUPPORTED_LOCALES) {
    messagesByLocale[locale] = JSON.parse(await readFile(path.join(ROOT, 'web', 'ui', 'locales', `${locale}.json`), 'utf8'));
  }
  const runtime = await buildRuntime({
    env: {
      ...process.env,
      DATA_DIR: path.join(ROOT, 'local-data'),
      MODEL_DIR: path.join(ROOT, 'model-cache'),
      MODEL_ENABLED: 'false',
      SEARCH_MODE: 'lexical',
      RATE_LIMIT_MAX: '1000',
      ALLOWED_ORIGINS: 'https://dmdwarrior.com',
      KILL_SWITCH: 'false',
    },
    rootDir: ROOT,
  });
  const server = await new Promise((resolve) => {
    const s = http.createServer(runtime.app).listen(0, '127.0.0.1', () => resolve(s));
  });
  const localBase = `http://127.0.0.1:${server.address().port}`;
  const chromePort = await freePort();
  const profileDir = await mkdtemp(path.join(os.tmpdir(), 'ddw-ga4-real-browser-'));
  const chrome = spawn(chromePath, [
    '--headless=new', `--remote-debugging-port=${chromePort}`, '--remote-allow-origins=*',
    `--user-data-dir=${profileDir}`, '--no-first-run', '--no-default-browser-check',
    '--disable-extensions', '--disable-background-networking', '--disable-sync',
    '--metrics-recording-only', '--hide-scrollbars', '--window-size=1280,900', 'about:blank',
  ], { stdio: 'ignore' });
  let cdp = null;
  const pageExceptions = [];
  const googleRequests = [];
  const gtagScriptRequests = [];
  const gaNetworkRequests = [];
  const otherThirdPartyRequests = [];
  const consentRequests = [];
  const report = {
    generatedAt: new Date().toISOString(),
    browser: path.basename(chromePath),
    measurementId: MEASUREMENT_ID,
    localRuntime: 'lexical fixture snapshot (model disabled)',
    interceptMode: 'CDP Fetch fulfilled local runtime + real fetched gtag.js; GA collect requests captured and fulfilled locally with 204 (no synthetic hit reaches Google)',
    realGtag: realGtagInfo,
    locales: {},
    consent: {},
    conversation: {},
    embed: {},
    privacy: {},
    summary: null,
  };

  try {
    let wsUrl = null;
    for (let i = 0; i < 120 && !wsUrl; i++) {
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
    await cdp.send('Page.addScriptToEvaluateOnNewDocument', {
      source: `(() => {
        window.__ddwGaVitals = { csp: [], errors: [] };
        document.addEventListener('securitypolicyviolation', (e) => {
          window.__ddwGaVitals.csp.push({ directive: e.violatedDirective, blocked: String(e.blockedURI || '') });
        });
        window.addEventListener('error', (e) => window.__ddwGaVitals.errors.push(String(e.message || '')));
        window.addEventListener('unhandledrejection', (e) => window.__ddwGaVitals.errors.push(String(e.reason || '')));
        // Registered before page scripts so synthetic result-link clicks can be
        // neutralized after the analytics capture listener suppresses them.
        window.addEventListener('click', (event) => {
          const target = event.target;
          const link = target && target.closest ? target.closest('a[href]') : null;
          if (link && window.__ddwBlockTestLinkClick) event.preventDefault();
        }, true);
      })();`,
    });
    cdp.on('Runtime.exceptionThrown', (params) => {
      pageExceptions.push(params.exceptionDetails?.exception?.description || params.exceptionDetails?.text || 'exception');
    });
    cdp.on('Fetch.requestPaused', async (params) => {
      const request = params.request || {};
      const url = request.url || '';
      try {
        if (url.startsWith(`${SITE}/`)) {
          const parsed = new URL(url);
          const localPath = parsed.pathname + parsed.search;
          if (parsed.pathname === '/api/analytics-consent') consentRequests.push({ path: parsed.pathname, search: parsed.search, ts: Date.now() });
          const headers = {};
          for (const [name, value] of Object.entries(request.headers || {})) {
            if (['host', 'origin', 'referer', 'content-length', 'connection', 'accept-encoding'].includes(name.toLowerCase())) continue;
            headers[name] = value;
          }
          const init = { method: request.method || 'GET', headers, redirect: 'manual' };
          if (request.postData) init.body = request.postData;
          const local = await fetch(`${localBase}${localPath}`, init);
          const body = Buffer.from(await local.arrayBuffer());
          await cdp.send('Fetch.fulfillRequest', {
            requestId: params.requestId,
            responseCode: local.status,
            responseHeaders: responseHeaders(local.headers),
            body: body.toString('base64'),
          });
          return;
        }
        if (url === REAL_GTAG_URL) {
          const entry = { url, method: request.method || 'GET', ts: Date.now() };
          gtagScriptRequests.push(entry);
          googleRequests.push({ ...entry, kind: 'gtag-script' });
          await cdp.send('Fetch.fulfillRequest', {
            requestId: params.requestId,
            responseCode: 200,
            responseHeaders: [
              { name: 'Content-Type', value: 'application/javascript; charset=UTF-8' },
              { name: 'Cache-Control', value: 'no-store' },
            ],
            body: realGtagBytes.toString('base64'),
          });
          return;
        }
        if (/^https?:\/\/(?:www\.|region1\.)?google-analytics\.com\//.test(url)
          || /^https?:\/\/(?:www\.)?analytics\.google\.com\//.test(url)
          || url.startsWith('https://www.googletagmanager.com/')) {
          const entry = { url, method: request.method || 'GET', postData: decodePostData(request), ts: Date.now() };
          // Real tag diagnostics (gtag/js?...is_td=1 and /td) are captured as
          // payloads too, but only the exact production gtag.js URL serves
          // the real script bytes; diagnostic endpoints return empty 204 as Google does.
          gaNetworkRequests.push(entry);
          googleRequests.push({ ...entry, kind: 'analytics-or-diagnostic-request' });
          await cdp.send('Fetch.fulfillRequest', {
            requestId: params.requestId,
            responseCode: 204,
            responseHeaders: [{ name: 'Access-Control-Allow-Origin', value: SITE }, { name: 'Cache-Control', value: 'no-store' }],
            body: '',
          });
          return;
        }
        if (url.startsWith('https://dmdwarrior.com/')) {
          otherThirdPartyRequests.push({ url, kind: 'external-navigation' });
          await cdp.send('Fetch.fulfillRequest', {
            requestId: params.requestId,
            responseCode: 200,
            responseHeaders: [{ name: 'Content-Type', value: 'text/html' }],
            body: Buffer.from('<html><body>external</body></html>').toString('base64'),
          });
          return;
        }
        if (/^https?:\/\//.test(url) && !url.startsWith(SITE)) otherThirdPartyRequests.push({ url, kind: 'unexpected' });
        await cdp.send('Fetch.fulfillRequest', { requestId: params.requestId, responseCode: 404, responseHeaders: [], body: '' });
      } catch {
        try { await cdp.send('Fetch.failRequest', { requestId: params.requestId, errorReason: 'Failed' }); } catch { /* ignore */ }
      }
    });
    await cdp.send('Fetch.enable', { patterns: [{ urlPattern: '*', requestStage: 'Request' }] });

    const clearLocalState = async () => {
      await evaluate(cdp, "localStorage.clear(); document.cookie.split(';').forEach((c) => { const n = c.split('=')[0].trim(); if (n) document.cookie = n + '=; Max-Age=0; path=/'; });");
    };
    const getCookieSummary = async () => {
      const { cookies } = await cdp.send('Network.getAllCookies');
      return cookies
        .filter((c) => /dmdwarrior\.com$/.test(c.domain))
        .map((c) => ({
          name: c.name,
          domain: c.domain,
          hostOnly: c.hostOnly === true || !String(c.domain || '').startsWith('.'),
          path: c.path,
          secure: c.secure,
          httpOnly: c.httpOnly,
          sameSite: c.sameSite,
          session: c.session,
        }))
        .sort((a, b) => a.name.localeCompare(b.name));
    };
    const parsedGaRequests = () => gaNetworkRequests.map(parseGaPayload);
    const pageViewsIn = (list) => list.filter((p) => p.event === 'page_view');

    // ---- 1) All 10 locales: localized consent before any GA request; no storage/cookies yet ----
    await setViewport(cdp, 1280, 900);
    await navigate(cdp, `${SITE}/`);
    await waitHydrated(cdp);
    await clearLocalState();
    let totalConsentBeforeLocale = consentRequests.length;
    for (const locale of SUPPORTED_LOCALES) {
      const messages = messagesByLocale[locale];
      const route = ROUTES[locale];
      await navigate(cdp, `${SITE}${route}`);
      await waitHydrated(cdp);
      await waitFor(cdp, '!!document.querySelector(".ddw-consent")', 10_000);
      const state = await evaluate(cdp, `(() => {
        const q = (s) => document.querySelector(s);
        const banner = q('.ddw-consent');
        const allow = q('.ddw-consent__button--allow');
        const decline = q('.ddw-consent__button--decline');
        const settings = q('.ddw-analytics-settings');
        const root = q('.ddw-root');
        return {
          status: document.documentElement.dataset.ddwAnalytics || '',
          title: q('.ddw-consent__title')?.textContent?.trim() || '',
          description: q('.ddw-consent__description')?.textContent?.trim() || '',
          allow: allow?.textContent?.trim() || '',
          decline: decline?.textContent?.trim() || '',
          actionCount: banner?.querySelectorAll('.ddw-consent__button').length || 0,
          role: banner?.getAttribute('role') || '',
          ariaLabel: banner?.getAttribute('aria-label') || '',
          settingsText: settings?.textContent?.trim() || '',
          settingsHidden: settings ? settings.hidden : null,
          dir: root?.getAttribute('dir') || '',
          htmlDir: document.documentElement.dir,
          htmlLang: document.documentElement.lang,
          gtagScripts: document.querySelectorAll('script[data-ddw-ga4="1"]').length,
          dataLayer: typeof window.dataLayer,
          gtag: typeof window.gtag,
          cookies: document.cookie,
          localStorageKeys: Object.keys(localStorage),
          sessionStorageKeys: Object.keys(sessionStorage),
          overflow: document.documentElement.scrollWidth > window.innerWidth + 1,
          csp: window.__ddwGaVitals.csp,
          errors: window.__ddwGaVitals.errors,
        };
      })()`);
      const exactText = state.title === messages.analyticsConsentTitle
        && state.description === messages.analyticsConsentDescription
        && state.allow === messages.analyticsConsentAllow
        && state.decline === messages.analyticsConsentDecline
        && state.settingsText === messages.analyticsSettings;
      const dirOk = state.dir === (locale === 'ar' ? 'rtl' : 'ltr') && state.htmlDir === (locale === 'ar' ? 'rtl' : 'ltr');
      const noGa = gtagScriptRequests.length === 0 && gaNetworkRequests.length === 0
        && state.gtagScripts === 0 && state.dataLayer === 'undefined' && state.gtag === 'undefined';
      const noStorage = state.cookies === '' && state.localStorageKeys.length === 0 && state.sessionStorageKeys.length === 0;
      check(`locale:${locale}:consent-banner-localized-before-ga`, state.status === 'consent-pending' && exactText && dirOk
        && state.actionCount === 2 && state.role === 'region' && state.ariaLabel === messages.analyticsConsentTitle
        && state.settingsHidden === false && noGa && noStorage && state.csp.length === 0 && state.errors.length === 0, {
        status: state.status, exactText, dirOk, settingsHidden: state.settingsHidden, noGa, noStorage, csp: state.csp, errors: state.errors,
      });
      check(`locale:${locale}:eligibility-check-only`, consentRequests.length === totalConsentBeforeLocale + 1, { delta: consentRequests.length - totalConsentBeforeLocale });
      totalConsentBeforeLocale = consentRequests.length;
      await setViewport(cdp, 375, 844);
      await sleep(120);
      const mobile = await evaluate(cdp, `(() => ({ overflow: document.documentElement.scrollWidth > window.innerWidth + 1, bannerWidth: document.querySelector('.ddw-consent')?.getBoundingClientRect().width || 0, innerWidth: window.innerWidth }))()`);
      check(`locale:${locale}:consent-banner-mobile-no-overflow`, mobile.overflow === false && mobile.bannerWidth > 200 && mobile.bannerWidth <= mobile.innerWidth, mobile);
      report.locales[locale] = { status: state.status, exactText, dirOk, settingsText: state.settingsText, mobile };
      await setViewport(cdp, 1280, 900);
    }

    // ---- 2) English: decline remembered, settings reopen/close/allow, real gtag payloads ----
    await navigate(cdp, `${SITE}/`);
    await waitHydrated(cdp);
    await clearLocalState();
    // clearLocalState on the live page removes consent; re-fetch eligibility by reloading
    await navigate(cdp, `${SITE}/`);
    await waitHydrated(cdp);
    await waitFor(cdp, '!!document.querySelector(".ddw-consent")', 10_000);
    const gaBeforeDecline = gaNetworkRequests.length;
    const gtagBeforeDecline = gtagScriptRequests.length;
    await evaluate(cdp, 'document.querySelector(".ddw-consent__button--decline").click()');
    await waitFor(cdp, 'document.documentElement.dataset.ddwAnalytics === "declined"', 4000);
    await sleep(250);
    const declinedState = await evaluate(cdp, `({
      status: document.documentElement.dataset.ddwAnalytics || '',
      bannerGone: !document.querySelector('.ddw-consent'),
      stored: localStorage.getItem('ddw-analytics-consent'),
      keys: Object.keys(localStorage),
      settingsVisible: !!document.querySelector('.ddw-analytics-settings') && !document.querySelector('.ddw-analytics-settings').hidden,
      gtagScripts: document.querySelectorAll('script[data-ddw-ga4="1"]').length,
      dataLayer: typeof window.dataLayer,
      cookies: document.cookie,
      csp: window.__ddwGaVitals.csp,
      errors: window.__ddwGaVitals.errors,
    })`);
    check('consent:decline-remembered-no-ga', declinedState.status === 'declined' && declinedState.bannerGone
      && declinedState.stored === 'denied' && declinedState.keys.length === 1 && declinedState.keys[0] === 'ddw-analytics-consent'
      && declinedState.settingsVisible && declinedState.gtagScripts === 0 && declinedState.dataLayer === 'undefined'
      && declinedState.cookies === '' && gaNetworkRequests.length === gaBeforeDecline && gtagScriptRequests.length === gtagBeforeDecline
      && declinedState.csp.length === 0 && declinedState.errors.length === 0, { declinedState, gaDelta: gaNetworkRequests.length - gaBeforeDecline });
    report.consent.decline = declinedState;

    // Reload with stored denied: no banner, no GA, preference control remains.
    const consentBeforeDeniedReload = consentRequests.length;
    await navigate(cdp, `${SITE}/`);
    await waitHydrated(cdp);
    await sleep(450);
    const deniedReload = await evaluate(cdp, `({
      status: document.documentElement.dataset.ddwAnalytics || '',
      banner: !!document.querySelector('.ddw-consent'),
      stored: localStorage.getItem('ddw-analytics-consent'),
      keys: Object.keys(localStorage),
      settingsVisible: !!document.querySelector('.ddw-analytics-settings') && !document.querySelector('.ddw-analytics-settings').hidden,
      gtagScripts: document.querySelectorAll('script[data-ddw-ga4="1"]').length,
      dataLayer: typeof window.dataLayer,
      cookies: document.cookie,
      csp: window.__ddwGaVitals.csp,
      errors: window.__ddwGaVitals.errors,
    })`);
    check('consent:denied-reload-remembered-no-ga', deniedReload.status === 'declined' && !deniedReload.banner
      && deniedReload.stored === 'denied' && deniedReload.keys.join(',') === 'ddw-analytics-consent'
      && deniedReload.settingsVisible && deniedReload.gtagScripts === 0 && deniedReload.dataLayer === 'undefined'
      && deniedReload.cookies === '' && gaNetworkRequests.length === gaBeforeDecline && gtagScriptRequests.length === gtagBeforeDecline
      && consentRequests.length === consentBeforeDeniedReload + 1 && deniedReload.csp.length === 0 && deniedReload.errors.length === 0, {
      deniedReload, consentDelta: consentRequests.length - consentBeforeDeniedReload,
    });

    // Settings: reopen with Close, close without changing, reopen and Allow with REAL gtag.js.
    await evaluate(cdp, 'document.querySelector(".ddw-analytics-settings").click()');
    await waitFor(cdp, '!!document.querySelector(".ddw-consent")', 4000);
    const settingsBanner = await evaluate(cdp, `({
      buttons: [...document.querySelectorAll('.ddw-consent .ddw-consent__button')].map((b) => b.textContent.trim()),
      closeText: document.querySelector('.ddw-consent__button--close')?.textContent?.trim() || '',
      stored: localStorage.getItem('ddw-analytics-consent'),
    })`);
    check('consent:settings-banner-localized-with-close', settingsBanner.buttons.length === 3
      && settingsBanner.closeText === messagesByLocale.en.analyticsConsentClose && settingsBanner.stored === 'denied', settingsBanner);
    await evaluate(cdp, 'document.querySelector(".ddw-consent__button--close").click()');
    await sleep(100);
    const afterClose = await evaluate(cdp, "({ banner: !!document.querySelector('.ddw-consent'), stored: localStorage.getItem('ddw-analytics-consent'), status: document.documentElement.dataset.ddwAnalytics || '' })");
    check('consent:settings-close-keeps-denied', !afterClose.banner && afterClose.stored === 'denied' && afterClose.status === 'declined', afterClose);

    const gaStartAllow = gaNetworkRequests.length;
    const gtagStartAllow = gtagScriptRequests.length;
    await evaluate(cdp, 'document.querySelector(".ddw-analytics-settings").click()');
    await waitFor(cdp, '!!document.querySelector(".ddw-consent")', 4000);
    await evaluate(cdp, 'document.querySelector(".ddw-consent__button--allow").click()');
    await waitFor(cdp, 'document.documentElement.dataset.ddwAnalytics === "loaded"', 5000);
    await waitFor(cdp, 'typeof window.gtag === "function" && Array.isArray(window.dataLayer) && window.dataLayer.length > 0', 5000);
    // Wait for real gtag.js to load and emit the page_view collect request.
    let allowRequests = [];
    let allowParsed = [];
    for (let i = 0; i < 100; i++) {
      allowRequests = gaNetworkRequests.slice(gaStartAllow);
      allowParsed = allowRequests.map(parseGaPayload);
      if (pageViewsIn(allowParsed).length >= 1) break;
      await sleep(150);
    }
    await sleep(700);
    allowRequests = gaNetworkRequests.slice(gaStartAllow);
    allowParsed = allowRequests.map(parseGaPayload);
    const allowPageViews = pageViewsIn(allowParsed);
    const allowGtagRequests = gtagScriptRequests.slice(gtagStartAllow);
    const cookieSummary = await getCookieSummary();
    const afterAllow = await evaluate(cdp, `({
      status: document.documentElement.dataset.ddwAnalytics || '',
      bannerGone: !document.querySelector('.ddw-consent'),
      stored: localStorage.getItem('ddw-analytics-consent'),
      keys: Object.keys(localStorage),
      sessionKeys: Object.keys(sessionStorage),
      gtagScriptCount: document.querySelectorAll('script[data-ddw-ga4="1"]').length,
      gtagScriptSrc: document.querySelector('script[data-ddw-ga4="1"]')?.getAttribute('src') || '',
      documentCookie: document.cookie,
      settingsVisible: !!document.querySelector('.ddw-analytics-settings') && !document.querySelector('.ddw-analytics-settings').hidden,
      formsInPage: document.querySelectorAll('.ddw-mode-page form').length,
      csp: window.__ddwGaVitals.csp,
      errors: window.__ddwGaVitals.errors,
    })`);
    const allowPayloadText = allowRequests.map((r) => `${r.url}\n${r.postData || ''}`).join('\n');
    const allowViolations = allowParsed.flatMap((p) => sensitiveUrlViolations(p));
    const allowEvents = [...new Set(allowParsed.map((p) => p.event || '(none)'))];
    const allowPageView = allowPageViews[0] || null;
    const pvParams = allowPageView?.params || {};
    const decoded = (v) => { try { return decodeURIComponent(v); } catch { return v; } };
    const locationValue = decoded(pvParams.dl || pvParams['ep.page_location'] || pvParams.page_location || '');
    const referrerValue = decoded(pvParams.dr || pvParams['ep.page_referrer'] || pvParams.page_referrer || '');
    const titleValue = decoded(pvParams.dt || pvParams['ep.page_title'] || pvParams.page_title || '');
    const languageValue = pvParams['ep.ui_language'] || pvParams.ui_language || '';
    const groupValue = pvParams['ep.content_group'] || pvParams.content_group || '';
    const cookieNames = cookieSummary.map((c) => c.name);
    const gaCookiesOnly = cookieSummary.length > 0
      && cookieSummary.every((c) => /^_ga(?:_[A-Za-z0-9]+)?$/.test(c.name))
      && cookieSummary.every((c) => c.domain === 'ai.dmdwarrior.com' && c.hostOnly === true && c.path === '/' && c.secure === true && c.sameSite === 'Lax');
    check('allow:real-gtag-script-exactly-once', allowGtagRequests.length === 1
      && allowGtagRequests[0].url === REAL_GTAG_URL && afterAllow.gtagScriptCount === 1
      && afterAllow.gtagScriptSrc === REAL_GTAG_URL && realGtagInfo.bytes > 100000, {
      allowGtagRequests, gtagScriptCount: afterAllow.gtagScriptCount, realGtag: realGtagInfo,
    });
    check('allow:single-sanitized-pageview-real-payload', afterAllow.status === 'loaded' && afterAllow.bannerGone
      && afterAllow.stored === 'granted' && afterAllow.keys.join(',') === 'ddw-analytics-consent' && afterAllow.sessionKeys.length === 0
      && allowPageViews.length === 1 && allowRequests.length >= 1
      && !allowEvents.some((e) => FORBIDDEN_EVENTS.has(e))
      && locationValue === `${SITE}/` && (referrerValue === '' || referrerValue === 'https://dmdwarrior.com/')
      && titleValue === 'Duchenne Muscular Dystrophy AI Assistant | DMDWarrior'
      && languageValue === 'en' && groupValue === 'en'
      && allowViolations.length === 0 && afterAllow.csp.length === 0 && afterAllow.errors.length === 0
      && afterAllow.formsInPage === 0 && afterAllow.settingsVisible, {
      allowEvents, requestCount: allowRequests.length, locationValue, referrerValue, titleValue, languageValue, groupValue,
      allowViolations, pageViewParams: pvParams, paramNames: allowPageView?.paramNames || [], csp: afterAllow.csp, errors: afterAllow.errors,
      payloadHasSensitive: SENSITIVE_MARKERS.some((m) => allowPayloadText.includes(m)),
    });
    check('allow:only-basic-hostonly-ga-cookies', gaCookiesOnly && cookieNames.length >= 1
      && cookieNames.every((n) => n === '_ga' || n.startsWith('_ga_'))
      && !cookieSummary.some((c) => c.name.startsWith('_gcl') || c.name.startsWith('_gid')), { cookieSummary });
    check('allow:csp-and-runtime-clean', afterAllow.csp.length === 0 && afterAllow.errors.length === 0, { csp: afterAllow.csp, errors: afterAllow.errors });
    report.consent.allow = {
      gtagScriptRequests: allowGtagRequests,
      gaRequests: allowParsed.map(({ url, method, postData, event, paramNames, params }) => ({ url, method, postData, event, paramNames, params })),
      cookies: cookieSummary,
      localStorage: afterAllow.keys,
      events: allowEvents,
      pageView: { locationValue, referrerValue, titleValue, languageValue, groupValue, params: pvParams },
      violations: allowViolations,
    };

    // ---- 3) Search/chat/result-link/form/site-search cannot leak with REAL gtag on page ----
    const gaBeforeConversation = gaNetworkRequests.length;
    const pageViewsBeforeConversation = pageViewsIn(parsedGaRequests()).length;
    const sensitiveQuery = 'my son has exon 44 deletion confidential-family-probe';
    await evaluate(cdp, `(() => {
      window.__ddwBlockTestLinkClick = true;
      const input = document.querySelector('.ddw-composer--welcome .ddw-composer__input');
      input.focus();
      input.value = ${JSON.stringify(sensitiveQuery)};
      input.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    await evaluate(cdp, 'document.querySelector(".ddw-mode-page .ddw-composer--welcome .ddw-send")?.click()');
    await waitFor(cdp, `document.querySelectorAll('.ddw-msg--assistant:not(.ddw-msg--loading):not(.ddw-msg--error)').length >= 1`, 20_000);
    await sleep(900);
    const afterSearch = await evaluate(cdp, `(() => {
      const cards = [...document.querySelectorAll('.ddw-card__link')];
      return {
        status: document.documentElement.dataset.ddwAnalytics || '',
        cards: cards.length,
        firstHref: cards[0]?.getAttribute('href') || '',
        queryInUrl: location.search !== '',
        gtagScriptCount: document.querySelectorAll('script[data-ddw-ga4="1"]').length,
        formsInPage: document.querySelectorAll('.ddw-mode-page form').length,
        csp: window.__ddwGaVitals.csp,
        errors: window.__ddwGaVitals.errors,
      };
    })()`);
    let conversationRequests = gaNetworkRequests.slice(gaBeforeConversation);
    let conversationParsed = conversationRequests.map(parseGaPayload);
    const conversationViolations = conversationParsed.flatMap((p) => sensitiveUrlViolations(p));
    const conversationForbidden = conversationParsed.filter((p) => FORBIDDEN_EVENTS.has(p.event));
    const pageViewsAfterSearch = pageViewsIn(parsedGaRequests()).length;
    check('search:no-sensitive-ga-payloads-or-forbidden-events', afterSearch.cards >= 1 && !afterSearch.queryInUrl
      && afterSearch.gtagScriptCount === 1 && afterSearch.formsInPage === 0
      && pageViewsAfterSearch === pageViewsBeforeConversation
      && conversationViolations.length === 0 && conversationForbidden.length === 0
      && afterSearch.csp.length === 0 && afterSearch.errors.length === 0, {
      cards: afterSearch.cards, pageViewsBeforeConversation, pageViewsAfterSearch,
      conversationViolations, forbiddenEvents: conversationForbidden.map((p) => ({ event: p.event, paramNames: p.paramNames })),
      conversationEvents: conversationParsed.map((p) => p.event),
    });

    let clickResult = null;
    let afterClick = null;
    let clickParsed = [];
    if (afterSearch.cards > 0) {
      const gaBeforeClick = gaNetworkRequests.length;
      clickResult = await evaluate(cdp, `(() => {
        const link = document.querySelector('.ddw-card__link');
        const event = new MouseEvent('click', { bubbles: true, cancelable: true, view: window });
        const dispatchResult = link.dispatchEvent(event);
        return { dispatchResult, defaultPrevented: event.defaultPrevented, href: link.getAttribute('href') || '' };
      })()`);
      await sleep(500);
      clickParsed = gaNetworkRequests.slice(gaBeforeClick).map(parseGaPayload);
      afterClick = await evaluate(cdp, `({
        path: location.pathname,
        csp: window.__ddwGaVitals.csp,
        errors: window.__ddwGaVitals.errors,
      })`);
      check('result-link-click:no-ga-outbound-click-or-navigation', clickResult.defaultPrevented
        && clickResult.href.startsWith('https://dmdwarrior.com/') && afterClick.path === '/' && afterClick.csp.length === 0 && afterClick.errors.length === 0
        && clickParsed.every((p) => p.event !== 'click' && !FORBIDDEN_EVENTS.has(p.event) && sensitiveUrlViolations(p).length === 0), {
        clickResult, clickEvents: clickParsed.map((p) => ({ event: p.event, paramNames: p.paramNames })), afterClick,
      });
    } else {
      check('result-link-click:no-ga-outbound-click-or-navigation', false, { reason: 'no result cards' });
    }
    report.conversation = {
      cards: afterSearch.cards,
      clickResult,
      afterClick,
      gaRequestsDuringSearch: conversationParsed.map(({ host, path: p, method, event, paramNames }) => ({ host, path: p, method, event, paramNames })),
      gaRequestsDuringClick: clickParsed.map(({ host, path: p, method, event, paramNames }) => ({ host, path: p, method, event, paramNames })),
    };

    // ---- 4) Withdraw consent: disable GA, remove only host-only _ga cookies, no more requests ----
    const gaBeforeRevoke = gaNetworkRequests.length;
    await evaluate(cdp, 'document.querySelector(".ddw-analytics-settings").click()');
    await waitFor(cdp, '!!document.querySelector(".ddw-consent")', 4000);
    await evaluate(cdp, 'document.querySelector(".ddw-consent__button--decline").click()');
    await waitFor(cdp, 'document.documentElement.dataset.ddwAnalytics === "declined"', 4000);
    await sleep(500);
    const afterRevoke = await evaluate(cdp, `({
      status: document.documentElement.dataset.ddwAnalytics || '',
      stored: localStorage.getItem('ddw-analytics-consent'),
      keys: Object.keys(localStorage),
      bannerGone: !document.querySelector('.ddw-consent'),
      disableFlag: window['ga-disable-${MEASUREMENT_ID}'] === true,
      cookies: document.cookie,
      consentUpdateDenied: (() => {
        try {
          return [...(window.dataLayer || [])].some((entry) => entry && entry[0] === 'consent' && entry[1] === 'update' && entry[2] && entry[2].analytics_storage === 'denied');
        } catch { return false; }
      })(),
      csp: window.__ddwGaVitals.csp,
      errors: window.__ddwGaVitals.errors,
    })`);
    const revokedCookies = await getCookieSummary();
    // Trigger extra interactions after revocation; real gtag must stay disabled.
    await evaluate(cdp, `(() => {
      window.scrollTo(0, document.body.scrollHeight);
      const input = document.querySelector('.ddw-composer--welcome .ddw-composer__input');
      if (input) { input.value = 'exon 44 deletion'; input.dispatchEvent(new Event('input', { bubbles: true })); }
    })()`);
    await sleep(800);
    check('consent:revoke-disables-ga-and-clears-cookies', afterRevoke.status === 'declined' && afterRevoke.stored === 'denied'
      && afterRevoke.keys.join(',') === 'ddw-analytics-consent' && afterRevoke.bannerGone && afterRevoke.disableFlag
      && afterRevoke.consentUpdateDenied && !/_ga/.test(afterRevoke.cookies) && revokedCookies.length === 0
      && gaNetworkRequests.length === gaBeforeRevoke && afterRevoke.csp.length === 0 && afterRevoke.errors.length === 0, {
      afterRevoke, revokedCookies, gaDeltaAfterRevoke: gaNetworkRequests.length - gaBeforeRevoke,
    });
    report.consent.revoke = { afterRevoke, revokedCookies };

    // ---- 5) Re-allow on same page: no duplicate script/page_view ----
    const gtagBeforeReAllow = gtagScriptRequests.length;
    const gaBeforeReAllow = gaNetworkRequests.length;
    await evaluate(cdp, 'document.querySelector(".ddw-analytics-settings").click()');
    await waitFor(cdp, '!!document.querySelector(".ddw-consent")', 4000);
    await evaluate(cdp, 'document.querySelector(".ddw-consent__button--allow").click()');
    await waitFor(cdp, 'document.documentElement.dataset.ddwAnalytics === "loaded"', 5000);
    await sleep(800);
    const afterReAllow = await evaluate(cdp, `({
      status: document.documentElement.dataset.ddwAnalytics || '',
      stored: localStorage.getItem('ddw-analytics-consent'),
      keys: Object.keys(localStorage),
      disableFlag: window['ga-disable-${MEASUREMENT_ID}'] === true,
      gtagScriptCount: document.querySelectorAll('script[data-ddw-ga4="1"]').length,
      csp: window.__ddwGaVitals.csp,
      errors: window.__ddwGaVitals.errors,
    })`);
    const reAllowNewGa = gaNetworkRequests.slice(gaBeforeReAllow).map(parseGaPayload);
    const reAllowNewGtag = gtagScriptRequests.slice(gtagBeforeReAllow);
    check('consent:reallow-no-duplicate-script-or-pageview', afterReAllow.status === 'loaded' && afterReAllow.stored === 'granted'
      && afterReAllow.keys.join(',') === 'ddw-analytics-consent' && afterReAllow.disableFlag === false
      && afterReAllow.gtagScriptCount === 1 && reAllowNewGtag.length === 0
      && pageViewsIn(parsedGaRequests()).length === 1
      && reAllowNewGa.filter((p) => p.event === 'page_view').length === 0
      && afterReAllow.csp.length === 0 && afterReAllow.errors.length === 0, {
      afterReAllow, newGtagRequests: reAllowNewGtag.length, eventsAfterReAllow: reAllowNewGa.map((p) => p.event),
      totalPageViews: pageViewsIn(parsedGaRequests()).length,
    });
    report.consent.reAllow = { afterReAllow, eventsAfterReAllow: reAllowNewGa.map((p) => p.event) };

    // ---- 6) Reload with stored granted: auto-loads once, no banner, localized /tr payload ----
    const gotoGrantedStart = gtagScriptRequests.length;
    const gaBeforeGranted = gaNetworkRequests.length;
    const syntheticReferrer = 'https://dmdwarrior.com/exon-51-sensitive-article/?q=secret-patient#frag';
    await navigate(cdp, `${SITE}/tr`, { referrer: syntheticReferrer });
    await waitHydrated(cdp);
    await waitFor(cdp, 'document.documentElement.dataset.ddwAnalytics === "loaded"', 8000);
    let grantedParsed = [];
    for (let i = 0; i < 100; i++) {
      grantedParsed = gaNetworkRequests.slice(gaBeforeGranted).map(parseGaPayload);
      if (pageViewsIn(grantedParsed).length >= 1) break;
      await sleep(150);
    }
    await sleep(600);
    grantedParsed = gaNetworkRequests.slice(gaBeforeGranted).map(parseGaPayload);
    const grantedPageViews = pageViewsIn(grantedParsed);
    const grantedGtag = gtagScriptRequests.slice(gotoGrantedStart);
    const grantedState = await evaluate(cdp, `({
      status: document.documentElement.dataset.ddwAnalytics || '',
      stored: localStorage.getItem('ddw-analytics-consent'),
      keys: Object.keys(localStorage),
      banner: !!document.querySelector('.ddw-consent'),
      settingsVisible: !!document.querySelector('.ddw-analytics-settings') && !document.querySelector('.ddw-analytics-settings').hidden,
      gtagScriptCount: document.querySelectorAll('script[data-ddw-ga4="1"]').length,
      csp: window.__ddwGaVitals.csp,
      errors: window.__ddwGaVitals.errors,
      documentReferrer: document.referrer,
    })`);
    const gv = grantedPageViews[0]?.params || {};
    const grantedLocation = (() => { try { return decodeURIComponent(gv.dl || gv['ep.page_location'] || ''); } catch { return ''; } })();
    const grantedReferrer = (() => { try { return decodeURIComponent(gv.dr || gv['ep.page_referrer'] || ''); } catch { return ''; } })();
    const grantedLanguage = gv['ep.ui_language'] || gv.ui_language || '';
    const grantedGroup = gv['ep.content_group'] || gv.content_group || '';
    const grantedViolations = grantedParsed.flatMap((p) => sensitiveUrlViolations(p));
    check('consent:granted-reload-autoloads-single-localized-pageview', grantedState.status === 'loaded' && grantedState.stored === 'granted'
      && grantedState.keys.join(',') === 'ddw-analytics-consent' && !grantedState.banner && grantedState.settingsVisible
      && grantedState.gtagScriptCount === 1 && grantedGtag.length === 1 && grantedPageViews.length === 1
      && grantedLocation === `${SITE}/tr` && grantedReferrer === 'https://dmdwarrior.com/' && grantedLanguage === 'tr' && grantedGroup === 'tr'
      && grantedViolations.length === 0 && grantedState.csp.length === 0 && grantedState.errors.length === 0, {
      grantedState, grantedGtag, pageViewCount: grantedPageViews.length, grantedLocation, grantedReferrer, grantedLanguage, grantedGroup,
      grantedViolations, syntheticReferrer,
    });
    report.consent.grantedReload = { grantedState, pageViewCount: grantedPageViews.length, grantedLocation, grantedReferrer, grantedLanguage, grantedGroup };

    // ---- 7) English light/dark banner, mobile/Dark check before consent (clear storage/cookies) ----
    await evaluate(cdp, 'localStorage.clear()');
    await cdp.send('Network.clearBrowserCookies');
    await navigate(cdp, `${SITE}/`);
    await waitHydrated(cdp);
    await waitFor(cdp, '!!document.querySelector(".ddw-consent")', 10_000);
    await evaluate(cdp, 'document.querySelector(".ddw-theme-switch").click()');
    await waitFor(cdp, 'document.querySelector(".ddw-root")?.getAttribute("data-theme") === "dark"', 4000);
    const darkState = await evaluate(cdp, `(() => {
      const banner = document.querySelector('.ddw-consent');
      const style = banner ? getComputedStyle(banner) : null;
      return { theme: document.querySelector('.ddw-root')?.getAttribute('data-theme') || '', bg: style?.backgroundColor || '', color: style?.color || '', keys: Object.keys(localStorage), cookies: document.cookie };
    })()`);
    check('consent:light-dark-theme-preserved-before-consent', darkState.theme === 'dark' && darkState.bg !== 'rgba(0, 0, 0, 0)'
      && darkState.color !== 'rgba(0, 0, 0, 0)' && darkState.keys.join(',') === 'ddw-theme' && darkState.cookies === '', darkState);

    // ---- 8) Preview/embed never loads analytics, consent control or verification cookies ----
    await evaluate(cdp, 'localStorage.clear()');
    const gaBeforePreview = gaNetworkRequests.length;
    const gtagBeforePreview = gtagScriptRequests.length;
    const consentBeforePreview = consentRequests.length;
    await navigate(cdp, `${SITE}/preview/wordpress`);
    await waitFor(cdp, '!!document.querySelector("[data-dmdwarrior-ai] .ddw-launcher__btn")', 15_000);
    await evaluate(cdp, 'document.querySelector(".ddw-launcher__btn").click()');
    await waitFor(cdp, 'document.querySelector("[data-dmdwarrior-ai]")?.getAttribute("data-ddw-state") === "ready"', 20_000);
    await sleep(400);
    const embed = await evaluate(cdp, `({
      hasWidget: !!document.querySelector('.ddw-mode-widget[data-ddw-mounted="1"]'),
      consentBanner: !!document.querySelector('.ddw-consent'),
      settingsControl: !!document.querySelector('.ddw-analytics-settings'),
      gtagScripts: document.querySelectorAll('script[data-ddw-ga4="1"]').length,
      analyticsStatus: document.documentElement.dataset.ddwAnalytics || '',
      dataLayer: typeof window.dataLayer,
      cookies: document.cookie,
      csp: window.__ddwGaVitals.csp,
      errors: window.__ddwGaVitals.errors,
    })`);
    check('embed:no-analytics-no-consent-no-settings', embed.hasWidget && !embed.consentBanner && !embed.settingsControl
      && embed.gtagScripts === 0 && embed.analyticsStatus === '' && embed.dataLayer === 'undefined' && embed.cookies === ''
      && gaNetworkRequests.length === gaBeforePreview && gtagScriptRequests.length === gtagBeforePreview
      && consentRequests.length === consentBeforePreview && embed.csp.length === 0 && embed.errors.length === 0, {
      embed, gaDelta: gaNetworkRequests.length - gaBeforePreview, gtagDelta: gtagScriptRequests.length - gtagBeforePreview,
    });
    report.embed = embed;

    // ---- 9) Query-string landing URL redirects canonical and sends nothing before consent ----
    const gaBeforeQuery = gaNetworkRequests.length;
    const gtagBeforeQuery = gtagScriptRequests.length;
    await navigate(cdp, `${SITE}/?q=exon+44+secret`);
    await waitHydrated(cdp);
    await sleep(400);
    const queryPage = await evaluate(cdp, `({
      path: location.pathname,
      search: location.search,
      banner: !!document.querySelector('.ddw-consent'),
      gtagScripts: document.querySelectorAll('script[data-ddw-ga4="1"]').length,
      status: document.documentElement.dataset.ddwAnalytics || '',
      cookies: document.cookie,
      csp: window.__ddwGaVitals.csp,
      errors: window.__ddwGaVitals.errors,
    })`);
    check('query-url:redirects-canonical-no-ga-before-consent', queryPage.path === '/' && queryPage.search === ''
      && queryPage.banner && queryPage.gtagScripts === 0 && queryPage.status === 'consent-pending' && queryPage.cookies === ''
      && gaNetworkRequests.length === gaBeforeQuery && gtagScriptRequests.length === gtagBeforeQuery
      && queryPage.csp.length === 0 && queryPage.errors.length === 0, { queryPage });

    // ---- 10) Global Privacy Control blocks eligibility fetch and all analytics ----
    const gaBeforeGpc = gaNetworkRequests.length;
    const gtagBeforeGpc = gtagScriptRequests.length;
    const consentBeforeGpc = consentRequests.length;
    await cdp.send('Page.addScriptToEvaluateOnNewDocument', {
      source: `(() => { try { Object.defineProperty(Navigator.prototype, 'globalPrivacyControl', { configurable: true, get: () => true }); } catch (e) {} })();`,
    });
    await navigate(cdp, `${SITE}/`);
    await waitHydrated(cdp);
    await sleep(400);
    const gpcState = await evaluate(cdp, `({
      gpc: navigator.globalPrivacyControl === true,
      status: document.documentElement.dataset.ddwAnalytics || '',
      banner: !!document.querySelector('.ddw-consent'),
      settingsControl: !!document.querySelector('.ddw-analytics-settings'),
      settingsHidden: !document.querySelector('.ddw-analytics-settings') || document.querySelector('.ddw-analytics-settings').hidden,
      gtagScripts: document.querySelectorAll('script[data-ddw-ga4="1"]').length,
      dataLayer: typeof window.dataLayer,
      cookies: document.cookie,
      csp: window.__ddwGaVitals.csp,
      errors: window.__ddwGaVitals.errors,
    })`);
    check('gpc:no-consent-fetch-or-analytics', gpcState.gpc && gpcState.status === 'privacy-signal' && !gpcState.banner
      && gpcState.settingsControl && gpcState.settingsHidden && gpcState.gtagScripts === 0 && gpcState.dataLayer === 'undefined'
      && gpcState.cookies === '' && gaNetworkRequests.length === gaBeforeGpc && gtagScriptRequests.length === gtagBeforeGpc
      && consentRequests.length === consentBeforeGpc && gpcState.csp.length === 0 && gpcState.errors.length === 0, {
      gpcState, consentDelta: consentRequests.length - consentBeforeGpc,
    });

    check('global:no-unexpected-third-party-requests', otherThirdPartyRequests.filter((r) => r.kind === 'unexpected').length === 0, otherThirdPartyRequests.slice(0, 10));
    check('global:no-runtime-exceptions', pageExceptions.length === 0, pageExceptions.slice(0, 5));
    const allParsed = parsedGaRequests();
    const allViolations = [...new Set(allParsed.flatMap((p) => sensitiveUrlViolations(p)))];
    const allForbidden = allParsed.filter((p) => FORBIDDEN_EVENTS.has(p.event)).map((p) => p.event);
    const eventCounts = {};
    for (const p of allParsed) eventCounts[p.event || '(diagnostic)'] = (eventCounts[p.event || '(diagnostic)'] || 0) + 1;
    check('global:all-google-network-payloads-inspected-safe', allParsed.length >= 2 && allViolations.length === 0 && allForbidden.length === 0
      && pageViewsIn(allParsed).length === 2 && eventCounts.page_view === 2, {
      requestCount: allParsed.length, eventCounts, allViolations, allForbidden,
      hosts: [...new Set(allParsed.map((p) => p.host))],
    });
    report.privacy = {
      realGtagRequests: gtagScriptRequests,
      googleAnalyticsRequests: parsedGaRequests().map(({ host, path: p, method, event, paramNames, params, postData }) => ({ host, path: p, method, event, paramNames, params, postData })),
      otherThirdPartyRequests,
      consentRequests: consentRequests.length,
      finalCsp: gpcState.csp,
      pageExceptions,
    };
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
  report.checks = checks;
  report.failures = failures;
  await writeFile(path.join(ARTIFACTS, 'phase9-analytics-browser-report.json'), JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify({
    summary: report.summary,
    failed: failures.map((f) => ({ name: f.name, detail: f.detail })),
    realGtag: report.realGtag,
    gtagRequests: report.privacy.realGtagRequests,
    gaEventSummary: report.privacy.googleAnalyticsRequests.map((r) => ({ event: r.event, paramNames: r.paramNames })),
  }, null, 2));
  if (failures.length > 0) process.exitCode = 1;
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
