import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtemp, rm, writeFile, mkdir } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../../src/server/app.js';
import {
  DEFAULT_GA_MEASUREMENT_ID,
  buildAnalyticsConsentPayload,
  cleanMeasurementId,
  isAnalyticsExcludedByCookie,
  loadAnalyticsConfig,
  parseExcludedAnalyticsIps,
} from '../../src/server/analytics.js';
import {
  ANALYTICS_CONSENT_DENIED,
  ANALYTICS_CONSENT_ENDPOINT,
  ANALYTICS_CONSENT_GRANTED,
  ANALYTICS_CONSENT_STORAGE_KEY,
  ANALYTICS_EXCLUDE_COOKIE,
  ANALYTICS_HOSTNAME,
  ANALYTICS_ORIGIN,
  ANALYTICS_PATH_LOCALES,
  ANALYTICS_PAGE_VIEW_FIELDS,
  GA_GTAG_SCRIPT_PREFIX,
  buildAnalyticsPageView,
  cleanAnalyticsMeasurementId,
  consumeAnalyticsConsentResponse,
  createAnalyticsController,
  hasAnalyticsExclusionCookie,
  readStoredAnalyticsConsent,
  removeAnalyticsCookies,
  renderAnalyticsConsentBanner,
  safeAnalyticsPageLocation,
  sanitizeAnalyticsReferrer,
  sanitizeAnalyticsTitle,
  storeAnalyticsConsent,
  suppressAnalyticsLinkClicks,
} from '../../web/ui/analytics.js';
import { getLocaleMessages } from '../../src/server/seo.js';
import { SUPPORTED_LOCALES } from '../../src/search/text.js';

const ID = DEFAULT_GA_MEASUREMENT_ID;
const okEngine = {
  async search(query, opts) {
    return { status: 'no_results', locale: opts.locale, mode: 'hybrid', results: [] };
  },
};

function listen(app) {
  return new Promise((resolve) => {
    const server = http.createServer(app);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({
        base: `http://127.0.0.1:${port}`,
        close: () => new Promise((done) => server.close(done)),
      });
    });
  });
}

function makeApp(analytics) {
  return createApp({
    engine: okEngine,
    healthInfo: () => ({ ready: true, index_version: 'v', documents: 1, chunks: 1, modelReady: true }),
    config: {
      allowedOrigins: ['https://dmdwarrior.com'],
      rateLimit: { max: 0 },
      ...(analytics ? { analytics } : {}),
    },
  });
}

function memoryStorage(initial = {}) {
  const data = new Map(Object.entries(initial));
  return {
    getItem(key) { return data.has(key) ? data.get(key) : null; },
    setItem(key, value) { data.set(key, String(value)); },
    removeItem(key) { data.delete(key); },
    keys() { return [...data.keys()]; },
    entries() { return Object.fromEntries(data); },
  };
}

function fakeElement(doc, tag) {
  const el = {
    tagName: String(tag).toUpperCase(),
    ownerDocument: doc,
    className: '',
    textContent: '',
    dataset: {},
    hidden: false,
    attributes: new Map(),
    children: [],
    parentNode: null,
    listeners: new Map(),
    setAttribute(name, value) { this.attributes.set(String(name), String(value)); },
    removeAttribute(name) { this.attributes.delete(String(name)); },
    getAttribute(name) { return this.attributes.has(name) ? this.attributes.get(name) : null; },
    hasAttribute(name) { return this.attributes.has(name); },
    appendChild(child) {
      if (child.parentNode && typeof child.parentNode.removeChild === 'function') child.parentNode.removeChild(child);
      child.parentNode = this;
      this.children.push(child);
      return child;
    },
    append(...nodes) { for (const node of nodes) this.appendChild(node); },
    removeChild(child) {
      const i = this.children.indexOf(child);
      if (i >= 0) this.children.splice(i, 1);
      child.parentNode = null;
      return child;
    },
    remove() { if (this.parentNode) this.parentNode.removeChild(this); },
    addEventListener(type, fn) {
      if (!this.listeners.has(type)) this.listeners.set(type, []);
      this.listeners.get(type).push(fn);
    },
    removeEventListener(type, fn) {
      const list = this.listeners.get(type) || [];
      const i = list.indexOf(fn);
      if (i >= 0) list.splice(i, 1);
    },
    click() {
      for (const fn of [...(this.listeners.get('click') || [])]) fn({ target: this });
    },
    querySelectorAll(selector) {
      const out = [];
      const walk = (node) => {
        for (const child of node.children || []) {
          if (selector.includes('script') && child.tagName === 'SCRIPT') out.push(child);
          walk(child);
        }
      };
      walk(this);
      return out;
    },
    querySelector(selector) {
      if (selector === 'link[rel="canonical"]') return this.canonicalLink || null;
      if (selector === '.ddw-analytics-settings') return this.settingsButton || null;
      return null;
    },
  };
  return el;
}

function makeDom({
  hostname = ANALYTICS_HOSTNAME,
  pathname = '/',
  search = '',
  hash = '',
  protocol = 'https:',
  referrer = 'https://dmdwarrior.com/exon-51-article/?secret=1#frag',
  title = 'Duchenne Muscular Dystrophy AI Assistant | DMDWarrior',
  gpc = false,
  cookie = '',
} = {}) {
  const events = [];
  const winListeners = new Map();
  const createdTags = [];
  const doc = {
    cookie,
    referrer,
    title,
    documentElement: fakeElement(null, 'html'),
    body: fakeElement(null, 'body'),
    head: fakeElement(null, 'head'),
    createElement(tag) {
      createdTags.push(String(tag));
      return fakeElement(doc, tag);
    },
    querySelector(selector) { return doc.body.querySelector(selector); },
    querySelectorAll(selector) { return doc.body.querySelectorAll(selector); },
  };
  doc.documentElement.ownerDocument = doc;
  doc.body.ownerDocument = doc;
  doc.head.ownerDocument = doc;
  const root = fakeElement(doc, 'div');
  root.className = 'ddw-root';
  doc.body.appendChild(root);
  const settingsButton = fakeElement(doc, 'button');
  settingsButton.className = 'ddw-footer__link ddw-analytics-settings';
  settingsButton.hidden = true;
  root.appendChild(settingsButton);
  root.settingsButton = settingsButton;
  const canonicalPath = pathname in ANALYTICS_PATH_LOCALES ? pathname : '/';
  const canonical = fakeElement(doc, 'link');
  canonical.href = `${ANALYTICS_ORIGIN}${canonicalPath}`;
  doc.body.canonicalLink = canonical;
  doc.canonicalLink = canonical;
  const loc = {
    hostname,
    pathname,
    search,
    hash,
    protocol,
    origin: `${protocol}//${hostname}`,
    href: `${protocol}//${hostname}${pathname}${search}${hash}`,
  };
  const win = {
    location: loc,
    navigator: { globalPrivacyControl: gpc },
    dataLayer: undefined,
    gtag: undefined,
    listeners: winListeners,
    addEventListener(type, fn, capture) {
      events.push(`addEventListener:${type}:${capture}`);
      if (!winListeners.has(type)) winListeners.set(type, []);
      winListeners.get(type).push(fn);
    },
    removeEventListener(type, fn) {
      const list = winListeners.get(type) || [];
      const i = list.indexOf(fn);
      if (i >= 0) list.splice(i, 1);
    },
  };
  const scriptsCreated = () => createdTags.filter((tag) => tag.toLowerCase() === 'script').length;
  return { win, doc, root, settingsButton, events, createdTags, scriptsCreated };
}

function jsonResponse(body, { ok = true } = {}) {
  return { ok, async json() { return body; } };
}

test('server GA config is explicit and fails closed on missing/invalid data or env overrides', async () => {
  const tmp = await mkdtemp(path.join(os.tmpdir(), 'ddw-ga-'));
  try {
    // Missing config file -> disabled, no fallback.
    const missing = loadAnalyticsConfig({ rootDir: tmp, env: {} });
    assert.equal(missing.enabled, false);
    assert.equal(missing.measurementId, null);

    await mkdir(path.join(tmp, 'data'), { recursive: true });
    await writeFile(path.join(tmp, 'data', 'google-analytics.json'), JSON.stringify({ enabled: true, measurementId: ID }));
    const loaded = loadAnalyticsConfig({ rootDir: tmp, env: {} });
    assert.equal(loaded.enabled, true);
    assert.equal(loaded.measurementId, ID);

    assert.equal(loadAnalyticsConfig({ rootDir: tmp, env: { GA_ENABLED: 'false' } }).enabled, false);
    const envOverride = loadAnalyticsConfig({ rootDir: tmp, env: { GA_MEASUREMENT_ID: 'G-ABCDEFGH12' } });
    assert.equal(envOverride.measurementId, 'G-ABCDEFGH12');
    const badEnv = loadAnalyticsConfig({ rootDir: tmp, env: { GA_MEASUREMENT_ID: 'not-valid' } });
    assert.equal(badEnv.enabled, false);
    assert.equal(badEnv.measurementId, null);

    await writeFile(path.join(tmp, 'data', 'google-analytics.json'), JSON.stringify({ enabled: true, measurementId: 'UA-123' }));
    assert.equal(loadAnalyticsConfig({ rootDir: tmp, env: {} }).enabled, false);

    await writeFile(path.join(tmp, 'data', 'google-analytics.json'), JSON.stringify({ measurementId: ID }));
    assert.equal(loadAnalyticsConfig({ rootDir: tmp, env: {} }).enabled, false, 'enabled must be explicitly true');

    await writeFile(path.join(tmp, 'data', 'google-analytics.json'), JSON.stringify({ enabled: true, measurementId: ID }));
    const excluded = loadAnalyticsConfig({ rootDir: tmp, env: { GA_EXCLUDED_IPS: '203.0.113.7, ::ffff:198.51.100.4, 203.0.113.7 ' } });
    assert.deepEqual(excluded.excludedIps, ['203.0.113.7', '198.51.100.4']);
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
  assert.equal(DEFAULT_GA_MEASUREMENT_ID, 'G-K8M49QXNXQ');
  assert.equal(cleanMeasurementId('g-invalid'), null);
  assert.equal(cleanMeasurementId('G-ABC123'), null);
  assert.equal(isAnalyticsExcludedByCookie(`a=1; ${ANALYTICS_EXCLUDE_COOKIE}=1`), true);
  assert.equal(isAnalyticsExcludedByCookie(`${ANALYTICS_EXCLUDE_COOKIE}=0`), false);
  assert.deepEqual(parseExcludedAnalyticsIps(''), []);
});

test('server GA eligibility payload fails closed for disabled config, GPC, exclusion cookie and excluded IP', () => {
  const config = { enabled: true, measurementId: ID, excludedIps: ['203.0.113.7'] };
  const noHeaders = () => null;
  assert.deepEqual(buildAnalyticsConsentPayload(null, noHeaders), { load: false });
  assert.deepEqual(buildAnalyticsConsentPayload({ enabled: false, measurementId: ID }, noHeaders), { load: false });
  assert.deepEqual(buildAnalyticsConsentPayload({ enabled: true, measurementId: 'bad' }, noHeaders), { load: false });
  assert.deepEqual(buildAnalyticsConsentPayload(config, noHeaders), { load: true, measurementId: ID });
  assert.deepEqual(buildAnalyticsConsentPayload(config, (name) => (name === 'sec-gpc' ? '1' : null)), { load: false });
  assert.deepEqual(buildAnalyticsConsentPayload(config, (name) => (name === 'cookie' ? `${ANALYTICS_EXCLUDE_COOKIE}=1` : null)), { load: false });
  assert.deepEqual(buildAnalyticsConsentPayload(config, (name) => (name === 'cf-connecting-ip' ? '203.0.113.7' : null)), { load: false });
  assert.deepEqual(buildAnalyticsConsentPayload(config, (name) => (name === 'x-forwarded-for' ? '203.0.113.7, 10.0.0.1' : null)), { load: false });
  assert.deepEqual(buildAnalyticsConsentPayload(config, (name) => (name === 'x-forwarded-for' ? '198.51.100.9' : null)), { load: true, measurementId: ID });
});

test('GET /api/analytics-consent is same-origin eligibility only: no cookies, no-store, fail-closed, GET only', async () => {
  const enabled = await listen(makeApp({ enabled: true, measurementId: ID, excludedIps: ['203.0.113.7'] }));
  try {
    const res = await fetch(`${enabled.base}${ANALYTICS_CONSENT_ENDPOINT}`);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('cache-control'), 'no-store');
    assert.equal(res.headers.get('set-cookie'), null);
    assert.match(res.headers.get('vary') || '', /Cookie/);
    assert.match(res.headers.get('vary') || '', /Sec-GPC/);
    assert.deepEqual(await res.json(), { load: true, measurementId: ID });

    const gpc = await fetch(`${enabled.base}${ANALYTICS_CONSENT_ENDPOINT}`, { headers: { 'Sec-GPC': '1' } });
    assert.deepEqual(await gpc.json(), { load: false });
    const cookie = await fetch(`${enabled.base}${ANALYTICS_CONSENT_ENDPOINT}`, { headers: { Cookie: `${ANALYTICS_EXCLUDE_COOKIE}=1` } });
    assert.deepEqual(await cookie.json(), { load: false });
    const excludedIp = await fetch(`${enabled.base}${ANALYTICS_CONSENT_ENDPOINT}`, { headers: { 'CF-Connecting-IP': '203.0.113.7' } });
    assert.deepEqual(await excludedIp.json(), { load: false });

    const post = await fetch(`${enabled.base}${ANALYTICS_CONSENT_ENDPOINT}`, { method: 'POST' });
    assert.equal(post.status, 405);
    assert.equal(post.headers.get('allow'), 'GET');
    assert.equal(post.headers.get('set-cookie'), null);
  } finally {
    await enabled.close();
  }
  const disabled = await listen(makeApp(null));
  try {
    const res = await fetch(`${disabled.base}${ANALYTICS_CONSENT_ENDPOINT}`);
    assert.deepEqual(await res.json(), { load: false });
  } finally {
    await disabled.close();
  }
});

test('GA CSP origins appear only on enabled landing pages, never on preview/API/static, and never weaken directives', async () => {
  const enabled = await listen(makeApp({ enabled: true, measurementId: ID }));
  const disabled = await listen(makeApp(null));
  try {
    const landing = await fetch(`${enabled.base}/tr`);
    const csp = landing.headers.get('content-security-policy') || '';
    assert.match(csp, /^default-src 'none'; script-src 'self' 'sha256-[A-Za-z0-9+/=]+' https:\/\/www\.googletagmanager\.com; style-src 'self'; img-src 'self' data: https:\/\/www\.google-analytics\.com https:\/\/www\.googletagmanager\.com; font-src 'self'; connect-src 'self' https:\/\/www\.google-analytics\.com https:\/\/analytics\.google\.com https:\/\/region1\.google-analytics\.com https:\/\/www\.googletagmanager\.com; base-uri 'none'; form-action 'self'; frame-ancestors 'none'$/);
    assert.doesNotMatch(csp, /unsafe-inline|unsafe-eval|\*/);

    const disabledLanding = await fetch(`${disabled.base}/`);
    const disabledCsp = disabledLanding.headers.get('content-security-policy') || '';
    assert.doesNotMatch(disabledCsp, /google-analytics|googletagmanager/);

    for (const route of ['/preview/wordpress', '/health', '/api/search', '/ui/analytics.js', '/ui/page.js', '/embed/loader.js', '/api/missing']) {
      const res = await fetch(`${enabled.base}${route}`);
      const header = res.headers.get('content-security-policy') || '';
      assert.doesNotMatch(header, /google-analytics|googletagmanager/, route);
      assert.doesNotMatch(header, /unsafe-inline|unsafe-eval|\*/, route);
    }
  } finally {
    await enabled.close();
    await disabled.close();
  }
});

test('client helpers: canonical locations, origin-only referrer, whitelisted page_view fields', () => {
  for (const [pathname, locale] of Object.entries(ANALYTICS_PATH_LOCALES)) {
    assert.equal(safeAnalyticsPageLocation(`${ANALYTICS_ORIGIN}${pathname}`, locale), `${ANALYTICS_ORIGIN}${pathname}`);
    assert.equal(safeAnalyticsPageLocation(`${ANALYTICS_ORIGIN}${pathname}/`, locale), '');
  }
  assert.equal(safeAnalyticsPageLocation('http://ai.dmdwarrior.com/', 'en'), '');
  assert.equal(safeAnalyticsPageLocation('https://evil.example/', 'en'), '');
  assert.equal(safeAnalyticsPageLocation('https://ai.dmdwarrior.com/?q=exon+44', 'en'), '');
  assert.equal(safeAnalyticsPageLocation('https://ai.dmdwarrior.com/#x', 'en'), '');
  assert.equal(safeAnalyticsPageLocation('https://ai.dmdwarrior.com/tr', 'en'), '');
  assert.equal(safeAnalyticsPageLocation('https://ai.dmdwarrior.com:444/', 'en'), '');
  assert.equal(safeAnalyticsPageLocation('https://user:pass@ai.dmdwarrior.com/', 'en'), '');
  assert.equal(safeAnalyticsPageLocation('https://ai.dmdwarrior.com/preview/wordpress', 'en'), '');

  assert.equal(sanitizeAnalyticsReferrer('https://dmdwarrior.com/exon-51-article/?q=my+son#frag'), 'https://dmdwarrior.com/');
  assert.equal(sanitizeAnalyticsReferrer('http://dmdwarrior.com/tr/'), 'http://dmdwarrior.com/');
  assert.equal(sanitizeAnalyticsReferrer('javascript:alert(1)'), '');
  assert.equal(sanitizeAnalyticsReferrer('https://user:pass@dmdwarrior.com/'), '');
  assert.equal(sanitizeAnalyticsReferrer('not a url'), '');
  assert.equal(sanitizeAnalyticsReferrer(''), '');
  assert.equal(sanitizeAnalyticsTitle('  Hello\u0000   world  '), 'Hello world');
  assert.equal(sanitizeAnalyticsTitle('   '), 'DMDWarrior AI');

  const pv = buildAnalyticsPageView({
    locale: 'ar',
    pageLocation: `${ANALYTICS_ORIGIN}/ar`,
    pageTitle: 'DMDWarrior AI',
    referrer: 'https://dmdwarrior.com/some-article/?x=1',
  });
  assert.deepEqual(Object.keys(pv).sort(), [...ANALYTICS_PAGE_VIEW_FIELDS].sort());
  assert.deepEqual(pv, {
    page_location: `${ANALYTICS_ORIGIN}/ar`,
    page_referrer: 'https://dmdwarrior.com/',
    page_title: 'DMDWarrior AI',
    ui_language: 'ar',
    content_group: 'ar',
  });
  assert.equal(buildAnalyticsPageView({ locale: 'jp', pageLocation: `${ANALYTICS_ORIGIN}/`, pageTitle: 'x', referrer: '' }), null);
  assert.equal(buildAnalyticsPageView({ locale: 'en', pageLocation: 'https://evil.example/', pageTitle: 'x', referrer: '' }), null);
  assert.equal(cleanAnalyticsMeasurementId(ID), ID);
  assert.equal(consumeAnalyticsConsentResponse({ load: true, measurementId: ID }), ID);
  assert.equal(consumeAnalyticsConsentResponse({ load: false, measurementId: ID }), null);
  assert.equal(consumeAnalyticsConsentResponse({ load: true, measurementId: 'bad' }), null);
  assert.equal(hasAnalyticsExclusionCookie(`${ANALYTICS_EXCLUDE_COOKIE}=1`), true);
  assert.equal(hasAnalyticsExclusionCookie('a=1'), false);

  // Consent storage uses exactly the ddw-analytics-consent key and only granted/denied.
  const storage = memoryStorage();
  assert.equal(ANALYTICS_CONSENT_STORAGE_KEY, 'ddw-analytics-consent');
  assert.equal(readStoredAnalyticsConsent(storage), null);
  assert.equal(storeAnalyticsConsent('accepted', storage), false);
  assert.equal(storeAnalyticsConsent(ANALYTICS_CONSENT_GRANTED, storage), true);
  assert.deepEqual(storage.entries(), { 'ddw-analytics-consent': 'granted' });
  assert.equal(readStoredAnalyticsConsent(storage), 'granted');
  assert.equal(storeAnalyticsConsent(ANALYTICS_CONSENT_DENIED, storage), true);
  assert.deepEqual(storage.entries(), { 'ddw-analytics-consent': 'denied' });
  assert.equal(readStoredAnalyticsConsent(storage), 'denied');
  const broken = { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); } };
  assert.equal(readStoredAnalyticsConsent(broken), null);
  assert.equal(storeAnalyticsConsent('granted', broken), false);

  // Cookie cleanup targets only host-only _ga/_ga_* cookies (never domain cookies).
  const cookieDoc = { cookie: '_ga=1; _ga_K8M49QXNXQ=2; _gid=3; other=4' };
  assert.deepEqual(removeAnalyticsCookies(cookieDoc), ['_ga', '_ga_K8M49QXNXQ', '_gid']);
  assert.equal(removeAnalyticsCookies({ cookie: '' }).length, 0);
});

test('consent banner uses localized DOM-only text and non-form buttons', async () => {
  const dom = makeDom();
  const messages = await getLocaleMessages('tr');
  let allowed = 0;
  let declined = 0;
  const banner = renderAnalyticsConsentBanner({
    doc: dom.doc,
    root: dom.root,
    messages,
    onAllow: () => { allowed++; },
    onDecline: () => { declined++; },
  });
  assert.ok(banner);
  assert.equal(banner.getAttribute('role'), 'region');
  assert.equal(banner.getAttribute('aria-label'), messages.analyticsConsentTitle);
  assert.equal(dom.createdTags.includes('form'), false);
  assert.equal(banner.children[0].textContent, messages.analyticsConsentTitle);
  assert.equal(banner.children[1].textContent, messages.analyticsConsentDescription);
  const actions = banner.children[2];
  const declineBtn = actions.children[0];
  const allowBtn = actions.children[1];
  assert.equal(declineBtn.textContent, messages.analyticsConsentDecline);
  assert.equal(allowBtn.textContent, messages.analyticsConsentAllow);
  assert.equal(allowBtn.type, 'button');
  declineBtn.click();
  allowBtn.click();
  assert.equal(declined, 1);
  assert.equal(allowed, 1);
  assert.equal(dom.root.children.includes(banner), true);

  // Settings banner adds an optional Close action and localized strings.
  let closed = 0;
  const settingsBanner = renderAnalyticsConsentBanner({
    doc: dom.doc,
    root: dom.root,
    messages,
    onAllow: () => {},
    onDecline: () => {},
    onClose: () => { closed++; },
    showClose: true,
  });
  assert.equal(settingsBanner.children[2].children.length, 3);
  const closeBtn = settingsBanner.children[2].children[2];
  assert.equal(closeBtn.textContent, messages.analyticsConsentClose);
  closeBtn.click();
  assert.equal(closed, 1);
  assert.equal(dom.createdTags.includes('form'), false);
});

test('analytics controller loads nothing before consent; allow persists consent and loads gtag once with sanitized single page_view', async () => {
  const dom = makeDom({ pathname: '/tr', referrer: 'https://dmdwarrior.com/exon-51-article/?q=secret#f' });
  const storage = memoryStorage();
  const fetchCalls = [];
  const fetchImpl = async (url, opts) => {
    fetchCalls.push({ url, opts });
    return jsonResponse({ load: true, measurementId: ID });
  };
  const controller = createAnalyticsController({
    win: dom.win,
    doc: dom.doc,
    fetchImpl,
    locale: 'tr',
    root: dom.root,
    storage,
    messages: { analyticsConsentTitle: 'T', analyticsConsentDescription: 'D', analyticsConsentAllow: 'A', analyticsConsentDecline: 'X', analyticsConsentClose: 'C' },
  });
  const started = await controller.start();
  assert.equal(started.status, 'consent-pending');
  assert.equal(controller.getStatus(), 'consent-pending');
  assert.equal(controller.getConsent(), null);
  assert.equal(dom.doc.documentElement.dataset.ddwAnalytics, 'consent-pending');
  assert.equal(dom.settingsButton.hidden, false, 'eligible page exposes analytics preference control');
  assert.deepEqual(storage.entries(), {}, 'no consent stored before user choice');
  assert.equal(fetchCalls.length, 1);
  assert.equal(fetchCalls[0].url, ANALYTICS_CONSENT_ENDPOINT);
  assert.equal(fetchCalls[0].opts.credentials, 'same-origin');
  assert.equal(fetchCalls[0].opts.cache, 'no-store');
  assert.equal(fetchCalls[0].opts.redirect, 'error');
  assert.equal(fetchCalls[0].opts.referrerPolicy, 'no-referrer');
  // No GA script, gtag queue, or dataLayer before consent.
  assert.equal(dom.scriptsCreated(), 0);
  assert.equal(dom.win.dataLayer, undefined);
  assert.equal(dom.win.gtag, undefined);
  assert.ok(controller.getBanner());
  assert.equal(dom.root.children.includes(controller.getBanner()), true);
  assert.equal(controller.getBanner().children[2].children.length, 2, 'first-visit prompt has Allow/Decline only');

  // Idempotent start does not refetch or duplicate the banner.
  await controller.start();
  assert.equal(fetchCalls.length, 1);
  assert.equal(dom.root.children.filter((c) => c.className === 'ddw-consent').length, 1);

  const loaded = await controller.allow();
  assert.equal(loaded.status, 'loaded');
  assert.equal(controller.getStatus(), 'loaded');
  assert.equal(controller.getConsent(), 'granted');
  assert.deepEqual(storage.entries(), { 'ddw-analytics-consent': 'granted' });
  assert.equal(dom.doc.documentElement.dataset.ddwAnalytics, 'loaded');
  assert.equal(dom.scriptsCreated(), 1);
  const script = dom.doc.head.children.find((c) => c.tagName === 'SCRIPT');
  assert.equal(script.src, `${GA_GTAG_SCRIPT_PREFIX}${encodeURIComponent(ID)}`);
  assert.equal(script.async, true);
  assert.equal(script.getAttribute('data-ddw-ga4'), '1');
  assert.equal(controller.getBanner(), null);
  assert.equal(dom.root.children.some((c) => c.className === 'ddw-consent'), false);

  const calls = (dom.win.dataLayer || []).map((args) => [...args]);
  const consentCall = calls.find((c) => c[0] === 'consent' && c[1] === 'default');
  assert.deepEqual(consentCall[2], {
    ad_storage: 'denied',
    ad_user_data: 'denied',
    ad_personalization: 'denied',
    analytics_storage: 'granted',
    functionality_storage: 'denied',
    personalization_storage: 'denied',
    security_storage: 'granted',
  });
  const configCalls = calls.filter((c) => c[0] === 'config');
  assert.equal(configCalls.length, 1);
  assert.equal(configCalls[0][1], ID);
  assert.equal(configCalls[0][2].send_page_view, false);
  assert.equal(configCalls[0][2].allow_google_signals, false);
  assert.equal(configCalls[0][2].allow_ad_personalization_signals, false);
  assert.equal(configCalls[0][2].cookie_domain, 'none');
  assert.equal(configCalls[0][2].cookie_flags, 'SameSite=Lax;Secure');
  assert.equal('storage' in configCalls[0][2], false, 'basic GA cookies allowed after consent');
  const pageViews = calls.filter((c) => c[0] === 'event' && c[1] === 'page_view');
  assert.equal(pageViews.length, 1);
  assert.deepEqual(Object.keys(pageViews[0][2]).sort(), [...ANALYTICS_PAGE_VIEW_FIELDS].sort());
  assert.equal(pageViews[0][2].page_location, `${ANALYTICS_ORIGIN}/tr`);
  assert.equal(pageViews[0][2].page_referrer, 'https://dmdwarrior.com/');
  assert.equal(pageViews[0][2].page_title, 'Duchenne Muscular Dystrophy AI Assistant | DMDWarrior');
  assert.equal(pageViews[0][2].ui_language, 'tr');
  assert.equal(pageViews[0][2].content_group, 'tr');
  assert.equal(JSON.stringify(calls).includes('exon-51'), false);
  assert.equal(JSON.stringify(calls).includes('secret'), false);
  assert.equal(JSON.stringify(calls).includes('query'), false, 'only whitelisted params leave');
  // External link click suppression registered in capture phase before gtag.
  assert.ok(dom.win.listeners.get('click')?.length >= 1);
  assert.ok(dom.win.listeners.get('auxclick')?.length >= 1);
  assert.ok(dom.events.some((e) => e === 'addEventListener:click:true'));

  // Repeated allow/start never creates a second script or page_view.
  await controller.allow();
  await controller.start();
  assert.equal(dom.scriptsCreated(), 1);
  assert.equal((dom.win.dataLayer || []).filter((c) => c[0] === 'event' && c[1] === 'page_view').length, 1);
  assert.equal(fetchCalls.length, 1);

  // Withdrawing via Decline persists "denied", disables GA and removes host-only _ga cookies.
  dom.doc.cookie = '_ga=1; _ga_K8M49QXNXQ=2; other=4';
  const declined = await controller.decline();
  assert.equal(declined.status, 'declined');
  assert.equal(declined.revoked, true);
  assert.equal(controller.getConsent(), 'denied');
  assert.deepEqual(storage.entries(), { 'ddw-analytics-consent': 'denied' });
  assert.equal(dom.win[`ga-disable-${ID}`], true);
  const afterRevoke = (dom.win.dataLayer || []).map((args) => [...args]);
  const updateDenied = afterRevoke.find((c) => c[0] === 'consent' && c[1] === 'update');
  assert.equal(updateDenied[2].analytics_storage, 'denied');
  assert.equal(afterRevoke.filter((c) => c[0] === 'config').length, 1);
  assert.equal(afterRevoke.filter((c) => c[0] === 'event' && c[1] === 'page_view').length, 1);

  // Preference can be changed back to granted on the same page without duplicate page_view.
  const reAllowed = await controller.allow();
  assert.equal(reAllowed.status, 'loaded');
  assert.equal(reAllowed.resumed, true);
  assert.deepEqual(storage.entries(), { 'ddw-analytics-consent': 'granted' });
  assert.equal(dom.win[`ga-disable-${ID}`], undefined);
  const afterReAllow = (dom.win.dataLayer || []).map((args) => [...args]);
  const lastUpdate = afterReAllow.filter((c) => c[0] === 'consent' && c[1] === 'update').at(-1);
  assert.equal(lastUpdate[2].analytics_storage, 'granted');
  assert.equal(dom.scriptsCreated(), 1);
  assert.equal(afterReAllow.filter((c) => c[0] === 'event' && c[1] === 'page_view').length, 1);
  assert.equal(fetchCalls.length, 1);
});

test('analytics consent choice is remembered in ddw-analytics-consent and reusable settings control changes it', async () => {
  const storage = memoryStorage();
  const fetchImpl = async () => jsonResponse({ load: true, measurementId: ID });
  const messages = {
    analyticsConsentTitle: 'T', analyticsConsentDescription: 'D', analyticsConsentAllow: 'A',
    analyticsConsentDecline: 'X', analyticsConsentClose: 'C',
  };

  // 1) Denied choice remembered: next visit loads no GA/banner/script, but settings control is available.
  const dom1 = makeDom();
  const c1 = createAnalyticsController({ win: dom1.win, doc: dom1.doc, fetchImpl, locale: 'en', root: dom1.root, storage, messages });
  await c1.start();
  const declined = await c1.decline();
  assert.equal(declined.status, 'declined');
  assert.deepEqual(storage.entries(), { 'ddw-analytics-consent': 'denied' });
  assert.equal(dom1.scriptsCreated(), 0);
  assert.equal(dom1.win.dataLayer, undefined);
  assert.equal(dom1.settingsButton.hidden, false);

  const dom2 = makeDom();
  const c2 = createAnalyticsController({ win: dom2.win, doc: dom2.doc, fetchImpl, locale: 'en', root: dom2.root, storage, messages });
  const started2 = await c2.start();
  assert.equal(started2.status, 'declined');
  assert.equal(c2.getBanner(), null);
  assert.equal(dom2.scriptsCreated(), 0);
  assert.equal(dom2.win.dataLayer, undefined);
  assert.equal(dom2.settingsButton.hidden, false, 'stored denied can be changed later');
  dom2.settingsButton.click();
  assert.ok(c2.getBanner(), 'settings button reopens banner');
  assert.equal(c2.getBanner().children[2].children.length, 3, 'settings banner includes Close');
  c2.getBanner().children[2].children[2].click();
  assert.equal(c2.getBanner(), null);
  assert.deepEqual(storage.entries(), { 'ddw-analytics-consent': 'denied' }, 'Close leaves preference unchanged');
  dom2.settingsButton.click();
  await c2.allow();
  assert.deepEqual(storage.entries(), { 'ddw-analytics-consent': 'granted' });
  assert.equal(dom2.scriptsCreated(), 1);
  assert.equal(dom2.win.dataLayer.filter((c) => c[0] === 'event' && c[1] === 'page_view').length, 1);

  // 2) Granted choice remembered: next visit loads one sanitized page_view without prompting.
  const dom3 = makeDom({ pathname: '/ar', locale: 'ar' });
  const c3 = createAnalyticsController({ win: dom3.win, doc: dom3.doc, fetchImpl, locale: 'ar', root: dom3.root, storage, messages });
  const started3 = await c3.start();
  assert.equal(started3.status, 'loaded');
  assert.equal(c3.getBanner(), null);
  assert.equal(dom3.scriptsCreated(), 1);
  const calls3 = (dom3.win.dataLayer || []).map((args) => [...args]);
  assert.equal(calls3.filter((c) => c[0] === 'event' && c[1] === 'page_view').length, 1);
  assert.equal(calls3.find((c) => c[0] === 'event' && c[1] === 'page_view')[2].page_location, `${ANALYTICS_ORIGIN}/ar`);
  // Open settings, close without change -> stays loaded, no duplicate.
  dom3.settingsButton.click();
  assert.ok(c3.getBanner());
  c3.getBanner().children[2].children[2].click();
  await c3.allow();
  assert.equal(dom3.scriptsCreated(), 1);
  assert.equal((dom3.win.dataLayer || []).filter((c) => c[0] === 'event' && c[1] === 'page_view').length, 1);

  // 3) Stored "granted" cannot override GPC: no script, no banner, no settings control.
  const domGpc = makeDom({ gpc: true });
  const cGpc = createAnalyticsController({ win: domGpc.win, doc: domGpc.doc, fetchImpl, locale: 'en', root: domGpc.root, storage, messages });
  const gpcStart = await cGpc.start();
  assert.equal(gpcStart.status, 'privacy-signal');
  assert.equal(domGpc.scriptsCreated(), 0);
  assert.equal(domGpc.win.dataLayer, undefined);
  assert.equal(domGpc.settingsButton.hidden, true);
});

test('analytics controller decline, GPC, exclusion cookie, disabled, fetch failure and page change all fail closed', async () => {
  // Decline: banner shown after eligibility, no GA ever loads; storage remembers denied.
  {
    const dom = makeDom();
    const storage = memoryStorage();
    let fetches = 0;
    const controller = createAnalyticsController({
      win: dom.win,
      doc: dom.doc,
      fetchImpl: async () => { fetches++; return jsonResponse({ load: true, measurementId: ID }); },
      locale: 'en',
      root: dom.root,
      storage,
      messages: {},
    });
    await controller.start();
    const result = await controller.decline();
    assert.equal(result.status, 'declined');
    assert.equal(controller.getBanner(), null);
    assert.deepEqual(storage.entries(), { 'ddw-analytics-consent': 'denied' });
    assert.equal(dom.scriptsCreated(), 0);
    assert.equal(dom.win.dataLayer, undefined);
    assert.equal(fetches, 1);
  }
  // GPC and exclusion cookie: no eligibility fetch, no banner, no GA, no settings control.
  for (const options of [{ gpc: true }, { cookie: 'x=1; dmd_exclude_ga=1' }]) {
    const dom = makeDom(options);
    let fetches = 0;
    const controller = createAnalyticsController({
      win: dom.win,
      doc: dom.doc,
      fetchImpl: async () => { fetches++; return jsonResponse({ load: true, measurementId: ID }); },
      locale: 'en',
      root: dom.root,
      storage: memoryStorage(),
    });
    const started = await controller.start();
    assert.ok(['privacy-signal', 'excluded'].includes(started.status));
    assert.equal(fetches, 0);
    assert.equal(dom.scriptsCreated(), 0);
    assert.equal(dom.win.dataLayer, undefined);
    assert.equal(dom.root.children.some((c) => c.className === 'ddw-consent'), false);
    assert.equal(dom.settingsButton.hidden, true);
  }
  // Non-landing routes, preview, embed, localhost, query/hash never ask/show/load.
  for (const options of [
    { hostname: '127.0.0.1' },
    { hostname: 'ai.dmdwarrior.com', protocol: 'http:' },
    { hostname: 'ai.dmdwarrior.com', pathname: '/preview/wordpress' },
    { hostname: 'ai.dmdwarrior.com', pathname: '/api/search' },
    { hostname: 'ai.dmdwarrior.com', pathname: '/embed/loader.js' },
    { hostname: 'ai.dmdwarrior.com', pathname: '/', search: '?q=exon+44' },
    { hostname: 'ai.dmdwarrior.com', pathname: '/', hash: '#frag' },
    { hostname: 'evil.example', pathname: '/' },
  ]) {
    const dom = makeDom(options);
    let fetches = 0;
    const controller = createAnalyticsController({
      win: dom.win,
      doc: dom.doc,
      fetchImpl: async () => { fetches++; return jsonResponse({ load: true, measurementId: ID }); },
      locale: 'en',
      root: dom.root,
      storage: memoryStorage(),
    });
    const started = await controller.start();
    assert.equal(started.status, 'skipped', JSON.stringify(options));
    assert.equal(fetches, 0);
    assert.equal(dom.scriptsCreated(), 0);
    assert.equal(dom.root.children.some((c) => c.className === 'ddw-consent'), false);
    assert.equal(dom.settingsButton.hidden, true);
  }
  // Disabled endpoint / failure / invalid JSON -> no banner, no GA, no settings control.
  for (const [fetchImpl, expected] of [
    [async () => jsonResponse({ load: false }), 'disabled'],
    [async () => jsonResponse({ load: true, measurementId: 'bad' }), 'disabled'],
    [async () => { throw new Error('offline'); }, 'consent-unavailable'],
    [async () => jsonResponse(null, { ok: false }), 'consent-unavailable'],
    [async () => ({ ok: true, async json() { throw new Error('bad json'); } }), 'consent-invalid'],
  ]) {
    const dom = makeDom();
    const controller = createAnalyticsController({
      win: dom.win,
      doc: dom.doc,
      fetchImpl,
      locale: 'en',
      root: dom.root,
      storage: memoryStorage(),
    });
    const started = await controller.start();
    assert.equal(started.status, expected);
    assert.equal(dom.scriptsCreated(), 0);
    assert.equal(dom.win.dataLayer, undefined);
    assert.equal(dom.root.children.some((c) => c.className === 'ddw-consent'), false);
    assert.equal(dom.settingsButton.hidden, true);
  }
  // Page/location change between eligibility and consent fails closed and does not persist granted.
  {
    const dom = makeDom({ pathname: '/' });
    const storage = memoryStorage();
    const controller = createAnalyticsController({
      win: dom.win,
      doc: dom.doc,
      fetchImpl: async () => jsonResponse({ load: true, measurementId: ID }),
      locale: 'en',
      root: dom.root,
      storage,
    });
    await controller.start();
    dom.win.location.pathname = '/preview/wordpress';
    const result = await controller.allow();
    assert.equal(result.status, 'skipped');
    assert.deepEqual(storage.entries(), {});
    assert.equal(dom.scriptsCreated(), 0);
    assert.equal(dom.win.dataLayer, undefined);
  }
});

test('external link clicks are suppressed before gtag can observe them; same-origin links remain', () => {
  const dom = makeDom();
  suppressAnalyticsLinkClicks(dom.win, dom.doc);
  const handler = dom.win.listeners.get('click')[0];
  const makeEvent = (href) => {
    const event = {
      stopped: false,
      stopImmediatePropagation() { this.stopped = true; },
      stopPropagation() { this.stopped = true; },
      target: { closest(sel) { return sel === 'a[href]' ? { href, getAttribute: () => href } : null; } },
    };
    return event;
  };
  const external = makeEvent('https://dmdwarrior.com/exon-44/');
  handler(external);
  assert.equal(external.stopped, true);
  const sameOrigin = makeEvent('https://ai.dmdwarrior.com/tr');
  handler(sameOrigin);
  assert.equal(sameOrigin.stopped, false);
  const hashOnly = makeEvent('#ddw-main');
  handler(hashOnly);
  assert.equal(hashOnly.stopped, false);
  assert.equal(dom.win.listeners.get('auxclick').length, 1);
});

test('all 10 locales include non-empty localized analytics consent strings', async () => {
  const seen = new Set();
  for (const locale of SUPPORTED_LOCALES) {
    const messages = await getLocaleMessages(locale);
    for (const key of ['analyticsConsentTitle', 'analyticsConsentDescription', 'analyticsConsentAllow', 'analyticsConsentDecline', 'analyticsConsentClose', 'analyticsSettings']) {
      assert.equal(typeof messages[key], 'string', `${locale}.${key}`);
      assert.ok(messages[key].trim().length > 0, `${locale}.${key} non-empty`);
      assert.equal(/\{[a-zA-Z]+\}/.test(messages[key]), false, `${locale}.${key} placeholder-free`);
    }
    if (locale !== 'en') {
      assert.notEqual(messages.analyticsConsentTitle, 'Optional analytics', `${locale} title localized`);
      assert.notEqual(messages.analyticsConsentAllow, 'Allow analytics', `${locale} allow localized`);
      assert.notEqual(messages.analyticsSettings, 'Analytics settings', `${locale} settings localized`);
      assert.notEqual(messages.analyticsConsentClose, 'Close', `${locale} close localized`);
    }
    seen.add(messages.analyticsConsentTitle);
  }
  assert.equal(seen.size, SUPPORTED_LOCALES.length);
});
