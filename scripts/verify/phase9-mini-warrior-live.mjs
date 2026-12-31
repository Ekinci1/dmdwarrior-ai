#!/usr/bin/env node
/**
 * Phase 9 Mini Warrior AI live smoke (read-only, low volume — NOT a load test).
 *
 * Run ONLY after an explicitly approved deployment. Verifies the live avatar
 * asset/code, 10 localized conversations, light/dark, mobile sizes, CSS
 * animations, no-results, fallback and low-volume cold-start behavior against
 * https://ai.dmdwarrior.com (or AI_BASE_URL). Writes artifacts under
 * docs/phases/artifacts/.
 *
 * Cold-start mode: `node scripts/verify/phase9-mini-warrior-live.mjs --cold-start`
 * waits COLD_START_WAIT_MS (default 360000 ms) with no requests, then checks the
 * first cold request/UI initializing/auto-retry behavior.
 */
import { createHash } from 'node:crypto';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { access, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { SUPPORTED_LOCALES, LOCALE_ROUTES } from '../../web/ui/ui-core.js';
import { canonicalUrl } from '../../src/server/seo.js';
import { AVATAR_ASSET_PATH, AVATAR_FALLBACK_PATH } from '../../web/ui/avatar-core.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const ARTIFACTS = path.join(ROOT, 'docs', 'phases', 'artifacts');
const BASE = (process.env.AI_BASE_URL || 'https://ai.dmdwarrior.com').replace(/\/+$/, '');
const EXPECTED_INDEX_VERSION = process.env.EXPECTED_INDEX_VERSION
  || (BASE === 'https://ai.dmdwarrior.com' ? 'live-20261231T063806Z' : null);
const COLD_START = process.argv.includes('--cold-start') || process.argv.includes('--watch-deploy');
const WATCH_DEPLOY = process.argv.includes('--watch-deploy');
const COLD_START_WAIT_MS = Number(process.env.COLD_START_WAIT_MS || 360000);
const DEPLOY_WATCH_TIMEOUT_MS = Number(process.env.DEPLOY_WATCH_TIMEOUT_MS || 180000);
const USER_AGENT = 'DMDWarriorAI-mini-warrior-live-smoke/1.0 (+https://ai.dmdwarrior.com)';
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');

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
      for (const handler of list) {
        try { handler(msg.params); } catch { /* ignore */ }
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

async function waitFor(cdp, expression, timeoutMs = 30_000) {
  const started = Date.now();
  let lastError = null;
  while (Date.now() - started < timeoutMs) {
    try {
      const value = await evaluate(cdp, expression);
      if (value) return value;
    } catch (err) {
      lastError = err;
    }
    await sleep(35);
  }
  throw new Error(`Timed out waiting for: ${expression}${lastError ? ` (${lastError.message})` : ''}`);
}

async function navigate(cdp, url) {
  await cdp.send('Page.navigate', { url });
  await waitFor(cdp, 'document.readyState === "complete"', 30_000);
}

async function waitHydrated(cdp) {
  await waitFor(cdp, '!!document.querySelector(".ddw-root[data-ddw-mounted=\\"1\\"]")', 30_000);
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
  await sleep(120);
}

async function setScheme(cdp, scheme) {
  await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }] });
  await sleep(60);
}

async function fillAndSubmit(cdp, selector, value) {
  await evaluate(cdp, `(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    if (!el) throw new Error('composer not found');
    el.value = ${JSON.stringify(value)};
    el.dispatchEvent(new Event('input', { bubbles: true }));
    const form = el.closest('form');
    if (form) form.requestSubmit();
  })()`);
}

async function assistantReplyCount(cdp) {
  return evaluate(cdp, `document.querySelectorAll('.ddw-msg--assistant:not(.ddw-msg--loading):not(.ddw-msg--error)').length`);
}

async function waitForReply(cdp, beforeCount, timeoutMs = 30_000) {
  await waitFor(cdp, `(() => {
    const count = document.querySelectorAll('.ddw-msg--assistant:not(.ddw-msg--loading):not(.ddw-msg--error)').length;
    return count > ${Number(beforeCount)} && !document.querySelector('.ddw-root')?.hasAttribute('aria-busy');
  })()`, timeoutMs);
}

async function capturePng(cdp, { fullPage = false } = {}) {
  const params = { format: 'png' };
  if (fullPage) {
    const metrics = await cdp.send('Page.getLayoutMetrics');
    params.captureBeyondViewport = true;
    params.clip = {
      x: 0,
      y: 0,
      width: Math.max(1, Math.ceil(metrics.cssContentSize.width)),
      height: Math.max(1, Math.min(5000, Math.ceil(metrics.cssContentSize.height))),
      scale: 1,
    };
  }
  const shot = await cdp.send('Page.captureScreenshot', params);
  return Buffer.from(shot.data, 'base64');
}

async function writeArtifact(name, buffer) {
  const outPath = path.join(ARTIFACTS, name);
  await writeFile(outPath, buffer);
  return { path: path.relative(ROOT, outPath).replaceAll('\\', '/'), bytes: buffer.length };
}

function installVitalsScript() {
  return `(() => {
    window.__ddwMiniVitals = { cls: 0, lcp: 0 };
    try {
      new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) {
          if (!entry.hadRecentInput) window.__ddwMiniVitals.cls += entry.value;
        }
      }).observe({ type: 'layout-shift', buffered: true });
      new PerformanceObserver((list) => {
        const entries = list.getEntries();
        if (entries.length) window.__ddwMiniVitals.lcp = entries[entries.length - 1].startTime;
      }).observe({ type: 'largest-contentful-paint', buffered: true });
    } catch { /* observers unavailable */ }
  })();`;
}

function installAvatarTraceScript() {
  return `(() => {
    window.__ddwAvatarTrace = { seq: 0, events: [] };
    const log = document.querySelector('.ddw-conversation__log');
    if (!log) return;
    const traceId = (el) => {
      if (!el || !el.dataset) return null;
      if (!el.dataset.traceId) el.dataset.traceId = 'av' + (++window.__ddwAvatarTrace.seq);
      return el.dataset.traceId;
    };
    const record = (el, reason) => {
      if (!el || !el.matches || !el.matches('.ddw-mini-avatar')) return;
      window.__ddwAvatarTrace.events.push({
        id: traceId(el),
        state: el.getAttribute('data-state'),
        active: el.classList.contains('ddw-mini-avatar--active'),
        static: el.classList.contains('ddw-mini-avatar--static'),
        fallback: el.classList.contains('ddw-mini-avatar--fallback'),
        reason,
      });
    };
    const scan = (node, reason) => {
      if (!node || node.nodeType !== 1) return;
      if (node.matches('.ddw-mini-avatar')) record(node, reason);
      node.querySelectorAll?.('.ddw-mini-avatar').forEach((el) => record(el, reason));
    };
    const mo = new MutationObserver((mutations) => {
      for (const m of mutations) {
        if (m.type === 'attributes' && (m.attributeName === 'data-state' || m.attributeName === 'class')) record(m.target, 'attribute');
        if (m.type === 'childList') {
          m.addedNodes.forEach((n) => scan(n, 'added'));
          m.removedNodes.forEach((n) => scan(n, 'removed'));
        }
      }
    });
    mo.observe(log, { subtree: true, childList: true, attributes: true, attributeFilter: ['data-state', 'class'] });
    window.__ddwAvatarObserver = mo;
  })();`;
}

async function avatarMetrics(cdp) {
  return evaluate(cdp, `(() => {
    const q = (s, root = document) => root.querySelector(s);
    const all = (s, root = document) => [...root.querySelectorAll(s)];
    const rect = (el) => {
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { left: r.left + window.scrollX, right: r.right + window.scrollX, top: r.top + window.scrollY, bottom: r.bottom + window.scrollY, width: r.width, height: r.height };
    };
    const root = q('.ddw-root');
    const avatars = all('.ddw-mini-avatar');
    const read = (el) => {
      const image = q('.ddw-mini-avatar__image', el);
      const glow = q('.ddw-mini-avatar__glow', el);
      const orbit = q('.ddw-mini-avatar__orbit', el);
      const bubble = el.closest('.ddw-msg')?.querySelector('.ddw-msg__bubble');
      const cs = getComputedStyle(el);
      const is = image ? getComputedStyle(image) : null;
      const gs = glow ? getComputedStyle(glow) : null;
      const os = orbit ? getComputedStyle(orbit) : null;
      return {
        state: el.getAttribute('data-state'),
        className: el.className,
        active: el.classList.contains('ddw-mini-avatar--active'),
        static: el.classList.contains('ddw-mini-avatar--static'),
        fallback: el.classList.contains('ddw-mini-avatar--fallback'),
        ariaHidden: el.getAttribute('aria-hidden'),
        rect: rect(el),
        bubbleRect: rect(bubble),
        width: cs.width, height: cs.height,
        borderRadius: cs.borderRadius, backgroundColor: cs.backgroundColor, boxShadow: cs.boxShadow,
        animationName: cs.animationName,
        image: image ? {
          srcAttr: image.getAttribute('src'), src: image.src,
          alt: image.alt, width: image.width, height: image.height,
          naturalWidth: image.naturalWidth, naturalHeight: image.naturalHeight,
          complete: image.complete, objectFit: is.objectFit, borderRadius: is.borderRadius,
          animationName: is.animationName,
        } : null,
        glow: glow ? { exists: true, opacity: gs.opacity, animationName: gs.animationName } : null,
        orbit: orbit ? { exists: true, opacity: os.opacity, animationName: os.animationName, display: os.display } : null,
      };
    };
    return {
      viewport: { width: window.innerWidth, height: window.innerHeight, scrollWidth: document.documentElement.scrollWidth, bodyScrollWidth: document.body.scrollWidth },
      root: root ? { theme: root.getAttribute('data-theme'), dir: root.getAttribute('dir'), lang: root.getAttribute('lang'), busy: root.getAttribute('aria-busy') } : null,
      htmlDir: document.documentElement.dir,
      avatarCount: avatars.length,
      activeCount: avatars.filter((el) => el.classList.contains('ddw-mini-avatar--active')).length,
      staticCount: avatars.filter((el) => el.classList.contains('ddw-mini-avatar--static')).length,
      avatars: avatars.map(read),
      latestAvatar: avatars.length ? read(avatars[avatars.length - 1]) : null,
      userAvatars: all('.ddw-msg--user .ddw-mini-avatar').length,
      faviconHref: q('link[rel="icon"]')?.getAttribute('href') || null,
      logoHref: q('.ddw-logo--light')?.getAttribute('src') || null,
      roleLabels: all('.ddw-msg--assistant .ddw-msg__role').map((el) => el.textContent.trim()),
      visibleText: root?.innerText || '',
      vitals: window.__ddwMiniVitals || null,
    };
  })()`);
}

async function req(pathname, init = {}) {
  const headers = { 'User-Agent': USER_AGENT, ...(init.headers || {}) };
  const t0 = performance.now();
  const res = await fetch(BASE + pathname, { ...init, headers });
  const buf = Buffer.from(await res.arrayBuffer());
  const text = buf.toString('utf8');
  let json = null;
  try { json = JSON.parse(text); } catch { /* non-json */ }
  return { http: res.status, headers: res.headers, buf, text, json, ms: Number((performance.now() - t0).toFixed(1)) };
}

async function waitForHealth(timeoutMs = 90_000) {
  const started = Date.now();
  let last = null;
  while (Date.now() - started < timeoutMs) {
    last = await req('/health');
    if (last.http === 200 && last.json?.status === 'ok') return last;
    const retrySec = Number(last.headers.get('retry-after') || 2);
    await sleep(Math.min(5000, Math.max(1000, retrySec * 1000)));
  }
  return last;
}

function makeTracker() {
  const checks = [];
  const failures = [];
  const check = (name, ok, detail = null) => {
    const entry = { name, ok: Boolean(ok), ...(detail !== null && detail !== undefined ? { detail } : {}) };
    checks.push(entry);
    if (!ok) failures.push(entry);
  };
  const groups = () => {
    const result = {};
    for (const c of checks) {
      const group = c.name.split(':')[0];
      const g = (result[group] ??= { total: 0, passed: 0, failed: 0 });
      g.total++;
      if (c.ok) g.passed++;
      else g.failed++;
    }
    return result;
  };
  return { checks, failures, check, groups };
}

async function launchBrowser() {
  const chromePath = await findChrome();
  if (!chromePath) throw new Error('Chrome/Edge not found. Set CHROME_PATH to run the Mini Warrior live audit.');
  const chromePort = await freePort();
  const profileDir = await mkdtemp(path.join(os.tmpdir(), 'ddw-mini-warrior-live-'));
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
  const cdp = new CDP(wsUrl);
  await cdp.open();
  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  await cdp.send('Network.enable');
  await cdp.send('Log.enable');
  const close = async () => {
    try { cdp.close(); } catch { /* ignore */ }
    try { chrome.kill(); } catch { /* ignore */ }
    await sleep(250);
    await rm(profileDir, { recursive: true, force: true }).catch(() => {});
  };
  return { cdp, close };
}

function isRtlLocale(locale) {
  return locale === 'ar';
}

function validPlacement(metrics, rtl) {
  const av = metrics.latestAvatar;
  if (!av?.bubbleRect || !av.rect) return false;
  return rtl
    ? av.rect.left > av.bubbleRect.left && av.rect.left >= av.bubbleRect.right - 1
    : av.rect.right <= av.bubbleRect.left + 1;
}

async function runStaticChecks(tracker) {
  const { check } = tracker;
  const localAvatar = await readFile(path.join(ROOT, 'web', 'ui', 'brand', 'mini-warrior-ai-512.png'));
  const localFavicon = await readFile(path.join(ROOT, 'web', 'ui', 'brand', 'favicon-32.png'));
  const localLogo = await readFile(path.join(ROOT, 'web', 'ui', 'brand', 'dmdwarrior-logo-light.png'));
  const health = await waitForHealth();
  check('health:ok-snapshot-unchanged', health?.http === 200 && health.json?.status === 'ok'
    && health.json?.service === 'dmdwarrior-ai'
    && (!EXPECTED_INDEX_VERSION || health.json?.index_version === EXPECTED_INDEX_VERSION)
    && health.json?.documents === 9030 && health.json?.chunks === 40736
    && health.json?.mode === 'hybrid' && health.json?.modelReady === true, health?.json);

  const origin = 'https://dmdwarrior.com';
  const asset = await req(AVATAR_ASSET_PATH, { headers: { Origin: origin } });
  check('asset:live-mini-warrior-512', asset.http === 200 && /image\/png/.test(asset.headers.get('content-type') || '')
    && asset.buf.length === localAvatar.length && asset.buf.equals(localAvatar)
    && asset.headers.get('access-control-allow-origin') === origin
    && /noindex/.test(asset.headers.get('x-robots-tag') || '')
    && /max-age=3600/.test(asset.headers.get('cache-control') || ''), {
    http: asset.http, bytes: asset.buf.length, sha256: sha256(asset.buf),
    cache: asset.headers.get('cache-control'), robots: asset.headers.get('x-robots-tag'),
  });

  const core = await req('/ui/avatar-core.js', { headers: { Origin: origin } });
  check('code:live-avatar-core', core.http === 200 && /javascript/.test(core.headers.get('content-type') || '')
    && core.text.includes(AVATAR_ASSET_PATH) && core.text.includes('AVATAR_STATES')
    && core.headers.get('access-control-allow-origin') === origin
    && /noindex/.test(core.headers.get('x-robots-tag') || ''), { http: core.http, bytes: core.text.length });

  const css = await req('/ui/app.css', { headers: { Origin: origin } });
  check('code:live-css-mini-avatar', css.http === 200 && /text\/css/.test(css.headers.get('content-type') || '')
    && css.text.includes('.ddw-mini-avatar') && css.text.includes('ddw-avatar-ready')
    && css.text.includes('prefers-reduced-motion') && /noindex/.test(css.headers.get('x-robots-tag') || ''), { bytes: css.text.length });

  const app = await req('/ui/ui-app.js', { headers: { Origin: origin } });
  check('code:live-ui-app-mini-avatar', app.http === 200 && /javascript/.test(app.headers.get('content-type') || '')
    && app.text.includes('ddw-mini-avatar') && app.text.includes('data-avatar') && app.text.includes('avatar-core.js')
    && /noindex/.test(app.headers.get('x-robots-tag') || ''), { bytes: app.text.length });

  const favicon = await req('/ui/brand/favicon-32.png', { headers: { Origin: origin } });
  const logo = await req('/ui/brand/dmdwarrior-logo-light.png', { headers: { Origin: origin } });
  check('asset:favicon-header-logo-unchanged', favicon.http === 200 && logo.http === 200
    && buffersEqual(favicon.buf, localFavicon) && buffersEqual(logo.buf, localLogo), {
    faviconSha: sha256(favicon.buf), logoSha: sha256(logo.buf),
  });

  const landing = await req('/');
  const externalAssets = [...landing.text.matchAll(/<(?:script|img)\b[^>]*\bsrc=["']([^"']+)["']|<link\b[^>]*\brel=["']stylesheet["'][^>]*\bhref=["']([^"']+)["']/gi)]
    .map((m) => m[1] || m[2])
    .filter((u) => /^(https?:)?\/\//i.test(u) && !u.startsWith(BASE));
  check('assets:no-external-runtime', landing.http === 200 && externalAssets.length === 0, externalAssets);

  const robots = await req('/robots.txt');
  check('seo:robots-unchanged', robots.http === 200 && robots.text === 'User-agent: *\nAllow: /\nSitemap: https://ai.dmdwarrior.com/sitemap.xml\n', robots.text);
  const sitemap = await req('/sitemap.xml');
  const locs = [...sitemap.text.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
  check('seo:sitemap-10-canonical', sitemap.http === 200 && locs.length === 10
    && SUPPORTED_LOCALES.every((l) => locs.includes(canonicalUrl(l))), {
    count: locs.length, locs,
  });
}

function buffersEqual(a, b) {
  return a.length === b.length && a.equals(b);
}

async function runFull() {
  const tracker = makeTracker();
  const { check } = tracker;
  await mkdir(ARTIFACTS, { recursive: true });
  const localeData = {};
  for (const locale of SUPPORTED_LOCALES) {
    localeData[locale] = JSON.parse(await readFile(path.join(ROOT, 'web', 'ui', 'locales', `${locale}.json`), 'utf8'));
  }
  const reports = {
    generatedAt: new Date().toISOString(),
    baseUrl: BASE,
    mode: 'full',
    expectedIndexVersion: EXPECTED_INDEX_VERSION,
    checks: tracker.checks,
    failures: tracker.failures,
    screenshots: [],
  };
  const screenshots = reports.screenshots;

  await runStaticChecks(tracker);

  const browser = await launchBrowser();
  const { cdp } = browser;
  const pageExceptions = [];
  const cspErrors = [];
  const networkRequests = [];
  cdp.on('Runtime.exceptionThrown', (params) => {
    pageExceptions.push(params.exceptionDetails?.exception?.description || params.exceptionDetails?.text || 'exception');
  });
  cdp.on('Log.entryAdded', (params) => {
    if (params.entry?.level === 'error' && /Content Security Policy|Refused to|violates/i.test(params.entry.text || '')) {
      cspErrors.push(params.entry.text);
    }
  });
  cdp.on('Network.requestWillBeSent', (params) => {
    networkRequests.push({ url: params.request.url, method: params.request.method, ts: Date.now() });
  });
  const resourceUrl = `${BASE}${AVATAR_ASSET_PATH}`;

  try {
    await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: installVitalsScript() });
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false, screenWidth: 1280, screenHeight: 900 });
    await setScheme(cdp, 'light');
    await navigate(cdp, `${BASE}/`);
    await waitHydrated(cdp);
    await evaluate(cdp, "localStorage.setItem('ddw-theme', 'light')");
    await navigate(cdp, `${BASE}/`);
    await waitHydrated(cdp);

    reports.locales = {};
    reports.responsive = {};
    const en = localeData.en;
    let firstEnMetrics = null;
    let traceEvents = [];

    for (const locale of SUPPORTED_LOCALES) {
      const messages = localeData[locale];
      await navigate(cdp, `${BASE}${LOCALE_ROUTES[locale]}`);
      await waitHydrated(cdp);
      await evaluate(cdp, installAvatarTraceScript());
      const before = await assistantReplyCount(cdp);
      await sleep(1100);
      await fillAndSubmit(cdp, '.ddw-composer--welcome .ddw-composer__input', messages.topics.understand.query);
      let processingSample = null;
      if (locale === 'en') {
        try {
          await waitFor(cdp, '!!document.querySelector(".ddw-msg--loading .ddw-mini-avatar[data-state=\\"processing\\"]")', 1200);
          const pm = await avatarMetrics(cdp);
          processingSample = {
            state: pm.latestAvatar?.state,
            animationName: pm.latestAvatar?.animationName,
            glowAnimation: pm.latestAvatar?.glow?.animationName,
            orbitAnimation: pm.latestAvatar?.orbit?.animationName,
            width: pm.latestAvatar?.width,
            imageComplete: pm.latestAvatar?.image?.complete,
          };
        } catch { processingSample = null; }
      }
      await waitForReply(cdp, before, 30_000);
      await waitFor(cdp, `(() => {
        const last = [...document.querySelectorAll('.ddw-mini-avatar')].at(-1);
        return last?.getAttribute('data-state') === 'idle' && last.classList.contains('ddw-mini-avatar--active')
          && !document.querySelector('.ddw-root').hasAttribute('aria-busy');
      })()`, 12_000);
      await sleep(120);

      const metrics = await avatarMetrics(cdp);
      const trace = await evaluate(cdp, 'window.__ddwAvatarTrace?.events?.map((e) => ({ state: e.state, active: e.active, static: e.static, fallback: e.fallback })) || []');
      const rtl = isRtlLocale(locale);
      const av = metrics.latestAvatar;
      const traceOk = trace.some((e) => e.state === 'processing')
        && trace.some((e) => e.state === 'ready' && e.active)
        && trace.some((e) => e.state === 'idle' && e.active);
      const idleAnimated = /ddw-avatar-idle/.test(av?.image?.animationName || '')
        && /ddw-avatar-idle-glow/.test(av?.glow?.animationName || '');
      const ok = metrics.root?.lang === messages.htmlLang && metrics.root?.dir === messages.dir
        && metrics.htmlDir === (rtl ? 'rtl' : 'ltr')
        && metrics.avatarCount === 1 && metrics.activeCount === 1 && metrics.staticCount === 0 && metrics.userAvatars === 0
        && av?.state === 'idle' && av.active && !av.static && !av.fallback
        && av.ariaHidden === 'true' && av.image?.alt === ''
        && av.image?.complete && av.image?.naturalWidth === 512 && av.image?.naturalHeight === 512
        && av.image?.src === resourceUrl && av.image?.objectFit === 'contain'
        && av.image && av.image.srcAttr === AVATAR_ASSET_PATH
        && Number.parseFloat(av.width) === 44 && Number.parseFloat(av.height) === 44
        && av.borderRadius === '0px' && av.backgroundColor === 'rgba(0, 0, 0, 0)' && av.boxShadow === 'none'
        && idleAnimated && traceOk && validPlacement(metrics, rtl)
        && metrics.viewport.scrollWidth <= metrics.viewport.width + 1
        && metrics.roleLabels.length === 1 && metrics.roleLabels[0] === messages.assistantMessageLabel
        && metrics.faviconHref === '/ui/brand/favicon-32.png'
        && metrics.logoHref === '/ui/brand/dmdwarrior-logo-light.png'
        && !/\b(assistantMessageLabel|assistantLoading|assistantPreparing|assistantNoResults|answerLead)\b/.test(metrics.visibleText);
      reports.locales[locale] = {
        ok, dir: metrics.root?.dir, lang: metrics.root?.lang, state: av?.state,
        width: av?.width, imageComplete: av?.image?.complete, naturalWidth: av?.image?.naturalWidth,
        idleAnimated, traceOk, placementOk: validPlacement(metrics, rtl),
      };
      check(`locale:${locale}:live-conversation-avatar`, ok, reports.locales[locale]);

      if (locale === 'en') {
        firstEnMetrics = metrics;
        traceEvents = trace;
        reports.processingSample = processingSample;
        if (processingSample) {
          check('animation:processing-live', processingSample.state === 'processing'
            && /ddw-avatar-think/.test(processingSample.animationName || '')
            && /ddw-avatar-pulse/.test(processingSample.glowAnimation || '')
            && /ddw-avatar-orbit/.test(processingSample.orbitAnimation || ''), processingSample);
        } else {
          check('animation:processing-live', traceOk, { note: 'processing state observed via mutation trace (response completed quickly)', trace });
        }
        const vitals = metrics.vitals;
        reports.performance = { vitals, resources: [] };
        check('performance:live-cls', typeof vitals?.cls === 'number' && vitals.cls <= 0.05, vitals);
        const resources = await evaluate(cdp, `[...new Set(performance.getEntriesByType('resource').map((r) => r.name).filter((n) => n.includes('mini-warrior-ai-512') || n.endsWith('/ui/avatar-core.js')))]`);
        reports.performance.resources = resources;
        const coreCount = resources.filter((u) => u.endsWith('/ui/avatar-core.js')).length;
        const pngCount = resources.filter((u) => u.endsWith('/ui/brand/mini-warrior-ai-512.png')).length;
        check('performance:live-avatar-loaded-once', coreCount === 1 && pngCount === 1, resources);

        await evaluate(cdp, `document.querySelector('.ddw-msg--assistant:not(.ddw-msg--loading):not(.ddw-msg--error)')?.scrollIntoView({ block: 'center' })`);
        await sleep(100);
        screenshots.push(await writeArtifact('phase9-mini-warrior-live-desktop.png', await capturePng(cdp, { fullPage: true })));

        // Light -> Dark theme switch (no avatar asset re-fetch, no layout shift).
        const darkNetStart = networkRequests.length;
        const rectBeforeDark = metrics.latestAvatar?.rect;
        await evaluate(cdp, "document.querySelector('.ddw-theme-switch').click()");
        await waitFor(cdp, 'document.querySelector(".ddw-root")?.getAttribute("data-theme") === "dark"', 4000);
        await sleep(150);
        const darkMetrics = await avatarMetrics(cdp);
        const darkReq = networkRequests.slice(darkNetStart).filter((r) => /mini-warrior|avatar-core|api\/search/.test(r.url));
        const darkSameRect = darkMetrics.latestAvatar?.rect?.width === rectBeforeDark?.width
          && darkMetrics.latestAvatar?.rect?.height === rectBeforeDark?.height;
        const darkOk = darkMetrics.root?.theme === 'dark' && darkMetrics.latestAvatar?.state === 'idle'
          && darkMetrics.latestAvatar?.image?.complete && darkMetrics.latestAvatar?.image?.naturalWidth === 512
          && darkSameRect && darkReq.length === 0;
        reports.themes = { dark: { ok: darkOk, theme: darkMetrics.root?.theme, extraRequests: darkReq } };
        check('theme:live-dark-switch-no-refetch', darkOk, reports.themes.dark);
        screenshots.push(await writeArtifact('phase9-mini-warrior-live-dark.png', await capturePng(cdp, { fullPage: true })));

        // Responsive sizes on live page.
        for (const width of [320, 375, 768, 1280, 1920]) {
          await setViewport(cdp, width, width <= 480 ? 844 : 900);
          await sleep(120);
          const m = await avatarMetrics(cdp);
          const expected = width <= 680 ? 36 : width <= 1024 ? 40 : 44;
          const a = m.latestAvatar;
          const sizeOk = Math.abs(Number.parseFloat(a?.width || 0) - expected) <= 0.6
            && Math.abs(Number.parseFloat(a?.height || 0) - expected) <= 0.6;
          const layoutOk = m.viewport.scrollWidth <= m.viewport.width + 1
            && a?.rect && a.rect.left >= -1 && a.rect.right <= m.viewport.width + 1
            && a.image?.objectFit === 'contain' && a.image?.complete && a.image?.naturalWidth === 512
            && a.borderRadius === '0px' && a.backgroundColor === 'rgba(0, 0, 0, 0)' && a.boxShadow === 'none';
          const ok = sizeOk && layoutOk && m.activeCount === 1 && m.staticCount === 0;
          reports.responsive[width] = { ok, expected, actual: { width: a?.width, height: a?.height }, scrollWidth: m.viewport.scrollWidth, viewport: m.viewport.width };
          check(`responsive:${width}:live`, ok, reports.responsive[width]);
          if (width === 375) {
            await evaluate(cdp, `document.querySelector('.ddw-msg--assistant:not(.ddw-msg--loading):not(.ddw-msg--error)')?.scrollIntoView({ block: 'center' })`);
            await sleep(100);
            screenshots.push(await writeArtifact('phase9-mini-warrior-live-mobile.png', await capturePng(cdp, { fullPage: false })));
          }
        }
        await setViewport(cdp, 1280, 900);
        await evaluate(cdp, "document.querySelector('.ddw-theme-switch').click()");
        await waitFor(cdp, 'document.querySelector(".ddw-root")?.getAttribute("data-theme") === "light"', 4000);

        // No-results live: one-shot no-results animation then static.
        await sleep(1050);
        const beforeNoResults = await assistantReplyCount(cdp);
        await fillAndSubmit(cdp, '.ddw-composer--followup .ddw-composer__input', 'weather tomorrow');
        await waitForReply(cdp, beforeNoResults, 30_000);
        await waitFor(cdp, '!!document.querySelector(".ddw-mini-avatar--no-results.ddw-mini-avatar--static")', 12_000);
        await sleep(100);
        const nr = await avatarMetrics(cdp);
        const nrAssistant = await evaluate(cdp, `(() => {
          const assistant = [...document.querySelectorAll('.ddw-msg--assistant:not(.ddw-msg--loading):not(.ddw-msg--error)')].at(-1);
          return {
            text: assistant?.querySelector('.ddw-msg__intro')?.textContent?.trim() || '',
            cards: assistant?.querySelectorAll('.ddw-card').length || 0,
            suggestions: assistant?.querySelectorAll('.ddw-suggestion').length || 0,
          };
        })()`);
        const nrOk = nr.avatarCount === 2 && nr.activeCount === 0 && nr.staticCount === 2
          && nr.latestAvatar?.state === 'no-results' && nr.latestAvatar?.static
          && /none/.test(nr.latestAvatar?.animationName || '')
          && nrAssistant.text === en.assistantNoResults && nrAssistant.cards === 0 && nrAssistant.suggestions === 3;
        reports.noResults = { ok: nrOk, avatarCount: nr.avatarCount, staticCount: nr.staticCount, latestState: nr.latestAvatar?.state, assistant: nrAssistant };
        check('state:live-no-results-static', nrOk, reports.noResults);
        await evaluate(cdp, `document.querySelector('.ddw-msg--assistant:not(.ddw-msg--loading):not(.ddw-msg--error)')?.scrollIntoView({ block: 'center' })`);
        await sleep(100);
        screenshots.push(await writeArtifact('phase9-mini-warrior-live-no-results.png', await capturePng(cdp, { fullPage: false })));
      }
      if (locale === 'tr') {
        screenshots.push(await writeArtifact('phase9-mini-warrior-live-tr-light.png', await capturePng(cdp, { fullPage: true })));
      }
      if (locale === 'ar') {
        screenshots.push(await writeArtifact('phase9-mini-warrior-live-ar-rtl.png', await capturePng(cdp, { fullPage: true })));
      }
    }

    // Fallback live: block the 512 asset and verify static assistant-64 fallback.
    await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });
    await cdp.send('Network.setBlockedURLs', { urls: ['*mini-warrior-ai-512.png'] });
    await setViewport(cdp, 1280, 900);
    await setScheme(cdp, 'light');
    await navigate(cdp, `${BASE}/`);
    await waitHydrated(cdp);
    await evaluate(cdp, installAvatarTraceScript());
    await sleep(1050);
    await fillAndSubmit(cdp, '.ddw-composer--welcome .ddw-composer__input', en.topics.understand.query);
    await waitForReply(cdp, 0, 30_000);
    await waitFor(cdp, `(() => {
      const av = document.querySelector('.ddw-mini-avatar');
      const img = av?.querySelector('.ddw-mini-avatar__image');
      return av?.classList.contains('ddw-mini-avatar--fallback') && av?.getAttribute('data-state') === 'idle'
        && av?.classList.contains('ddw-mini-avatar--active') && img?.complete && img?.naturalWidth > 0;
    })()`, 12_000);
    await sleep(100);
    const fb = await avatarMetrics(cdp);
    const fbAv = fb.latestAvatar;
    const fbOk = fbAv?.fallback && fbAv.className.includes('ddw-mini-avatar--fallback')
      && fbAv.image?.src.endsWith(AVATAR_FALLBACK_PATH) && fbAv.image?.naturalWidth > 0
      && fbAv.state === 'idle' && fbAv.active && fb.avatarCount === 1;
    reports.fallback = { ok: fbOk, src: fbAv?.image?.src, naturalWidth: fbAv?.image?.naturalWidth, state: fbAv?.state, fallback: fbAv?.fallback };
    check('fallback:live-image-error-assistant-64', fbOk, reports.fallback);
    await evaluate(cdp, `document.querySelector('.ddw-msg--assistant:not(.ddw-msg--loading):not(.ddw-msg--error)')?.scrollIntoView({ block: 'center' })`);
    await sleep(100);
    screenshots.push(await writeArtifact('phase9-mini-warrior-live-fallback.png', await capturePng(cdp, { fullPage: false })));
    await cdp.send('Network.setBlockedURLs', { urls: [] });
    await cdp.send('Network.setCacheDisabled', { cacheDisabled: false });

    check('runtime:live-no-page-exceptions', pageExceptions.length === 0, pageExceptions.slice(0, 5));
    check('runtime:live-no-csp-errors', cspErrors.length === 0, cspErrors.slice(0, 5));
    reports.performance.networkRequests = networkRequests.length;
    reports.performance.firstTraceStates = [...new Set(traceEvents.map((e) => e.state))];
    reports.firstEn = firstEnMetrics ? {
      state: firstEnMetrics.latestAvatar?.state,
      width: firstEnMetrics.latestAvatar?.width,
      imgComplete: firstEnMetrics.latestAvatar?.image?.complete,
      idleAnimation: firstEnMetrics.latestAvatar?.image?.animationName,
    } : null;
  } finally {
    await browser.close();
  }

  reports.generatedAt = new Date().toISOString();
  reports.checksByGroup = tracker.groups();
  reports.summary = {
    checks: tracker.checks.length,
    passed: tracker.checks.filter((c) => c.ok).length,
    failed: tracker.failures.length,
    allPass: tracker.failures.length === 0,
  };
  reports.failures = tracker.failures;
  await writeFile(path.join(ARTIFACTS, 'phase9-mini-warrior-live.json'), JSON.stringify(reports, null, 2) + '\n');
  console.log(JSON.stringify({
    summary: reports.summary,
    checksByGroup: reports.checksByGroup,
    failed: tracker.failures.slice(0, 10),
    screenshots: screenshots.map((s) => s.path),
    performance: reports.performance,
  }, null, 2));
  if (tracker.failures.length > 0) process.exitCode = 1;
}

async function runColdStart() {
  const tracker = makeTracker();
  const { check } = tracker;
  await mkdir(ARTIFACTS, { recursive: true });
  const report = {
    generatedAt: new Date().toISOString(),
    baseUrl: BASE,
    mode: 'cold-start',
    trigger: WATCH_DEPLOY ? 'deploy-restart' : 'idle-wait',
    waitMs: WATCH_DEPLOY ? 0 : COLD_START_WAIT_MS,
    checks: tracker.checks,
    failures: tracker.failures,
  };
  const browser = await launchBrowser();
  const { cdp } = browser;
  const pageExceptions = [];
  const cspErrors = [];
  cdp.on('Runtime.exceptionThrown', (params) => {
    pageExceptions.push(params.exceptionDetails?.exception?.description || params.exceptionDetails?.text || 'exception');
  });
  cdp.on('Log.entryAdded', (params) => {
    if (params.entry?.level === 'error' && /Content Security Policy|Refused to|violates/i.test(params.entry.text || '')) {
      cspErrors.push(params.entry.text);
    }
  });
  try {
    await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: installVitalsScript() });
    await setViewport(cdp, 1280, 900);
    await setScheme(cdp, 'light');
    let landing = null;
    if (WATCH_DEPLOY) {
      // Pre-hydrate before the deploy restart so the query is sent from the
      // already-open page while the new process is initializing.
      await navigate(cdp, `${BASE}/`);
      landing = await evaluate(cdp, `({
        root: !!document.querySelector('#ddw-root, .ddw-root'),
        rawJson: document.body?.innerText?.trim().startsWith('{') || false,
        title: document.title,
      })`);
      await waitHydrated(cdp);
      await evaluate(cdp, installAvatarTraceScript());
      console.log(JSON.stringify({ phase: 'watching-for-deploy-restart', timeoutMs: DEPLOY_WATCH_TIMEOUT_MS }));
      const started = Date.now();
      let detected = null;
      while (Date.now() - started < DEPLOY_WATCH_TIMEOUT_MS) {
        const h = await req('/health');
        if (h.http === 503) {
          const probe = await req('/api/search', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Origin: 'https://dmdwarrior.com' },
            body: JSON.stringify({ query: 'NCT04906460', locale: 'en', limit: 1 }),
          });
          detected = {
            http: h.http,
            json: h.json,
            retryAfter: h.headers.get('retry-after'),
            search: { http: probe.http, json: probe.json, retryAfter: probe.headers.get('retry-after') },
            elapsedMs: Date.now() - started,
          };
          break;
        }
        await sleep(1000);
      }
      report.deployWatch = { detected: Boolean(detected), elapsedMs: Date.now() - started, ...(detected ? { health: detected } : {}) };
    } else {
      console.log(JSON.stringify({ phase: 'waiting-for-idle', waitMs: COLD_START_WAIT_MS }));
      await sleep(COLD_START_WAIT_MS);
      await navigate(cdp, `${BASE}/`);
      landing = await evaluate(cdp, `({
        root: !!document.querySelector('#ddw-root, .ddw-root'),
        rawJson: document.body?.innerText?.trim().startsWith('{') || false,
        title: document.title,
      })`);
      await waitHydrated(cdp);
      await evaluate(cdp, installAvatarTraceScript());
    }
    const before = await assistantReplyCount(cdp);
    const en = JSON.parse(await readFile(path.join(ROOT, 'web', 'ui', 'locales', 'en.json'), 'utf8'));
    await fillAndSubmit(cdp, '.ddw-composer--welcome .ddw-composer__input', en.topics.understand.query);

    const healthCold = await req('/health');
    const searchCold = await req('/api/search', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'https://dmdwarrior.com' },
      body: JSON.stringify({ query: 'NCT04906460', locale: 'en', limit: 1 }),
    });
    const landingDuring = await req('/');
    const landingDuringInfo = {
      http: landingDuring.http,
      hasRoot: landingDuring.text.includes('ddw-root'),
      rawJson: landingDuring.text.trim().startsWith('{'),
    };
    if (WATCH_DEPLOY && report.deployWatch?.health) report.deployWatch.health.landing = landingDuringInfo;
    check('cold:landing-html-200', landing?.root && !landing?.rawJson && Boolean(landing?.title)
      && (!WATCH_DEPLOY || (landingDuringInfo.http === 200 && landingDuringInfo.hasRoot && !landingDuringInfo.rawJson)), {
      preloaded: landing, duringInit: landingDuringInfo,
    });
    let uiInitializing = null;
    try {
      await waitFor(cdp, '!!document.querySelector(".ddw-mini-avatar[data-state=\\"initializing\\"]")', 2500);
      const initMetrics = await avatarMetrics(cdp);
      const preparing = await evaluate(cdp, `(() => {
        const article = document.querySelector('.ddw-msg--loading.ddw-msg--preparing');
        return {
          exists: Boolean(article),
          dataState: article?.getAttribute('data-state') || '',
          text: article?.querySelector('.ddw-msg__loading .ddw-msg__text')?.textContent?.trim() || '',
        };
      })()`);
      uiInitializing = {
        state: initMetrics.latestAvatar?.state,
        active: initMetrics.latestAvatar?.active,
        className: initMetrics.latestAvatar?.className,
        glowAnimation: initMetrics.latestAvatar?.glow?.animationName,
        preparing,
      };
      report.screenshot = await writeArtifact('phase9-mini-warrior-live-cold-start.png', await capturePng(cdp, { fullPage: false }));
    } catch { uiInitializing = null; }

    await waitForReply(cdp, before, 45_000);
    await waitFor(cdp, `(() => {
      const last = [...document.querySelectorAll('.ddw-mini-avatar')].at(-1);
      return last?.getAttribute('data-state') === 'idle' && last.classList.contains('ddw-mini-avatar--active')
        && !document.querySelector('.ddw-root').hasAttribute('aria-busy');
    })()`, 15_000);
    const trace = await evaluate(cdp, 'window.__ddwAvatarTrace?.events?.map((e) => ({ state: e.state, active: e.active, static: e.static })) || []');
    const after = await avatarMetrics(cdp);
    const healthAfter = await waitForHealth(60_000);
    const searchAfter = await req('/api/search', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'https://dmdwarrior.com' },
      body: JSON.stringify({ query: 'NCT04906460', locale: 'en', limit: 1 }),
    });

    report.observed = {
      healthCold: { http: healthCold.http, json: healthCold.json, retryAfter: healthCold.headers.get('retry-after') },
      searchCold: { http: searchCold.http, json: searchCold.json, retryAfter: searchCold.headers.get('retry-after') },
      landingDuring: landingDuringInfo,
      uiInitializing,
      traceStates: [...new Set(trace.map((e) => e.state))],
      healthAfter: { http: healthAfter?.http, json: healthAfter?.json },
      searchAfter: { http: searchAfter.http, status: searchAfter.json?.status, results: searchAfter.json?.results?.length },
      afterAvatar: { state: after.latestAvatar?.state, active: after.latestAvatar?.active, width: after.latestAvatar?.width },
      exceptions: pageExceptions.slice(0, 5),
      cspErrors: cspErrors.slice(0, 5),
    };

    const initHealth = report.deployWatch?.health || {
      http: healthCold.http, json: healthCold.json, retryAfter: healthCold.headers.get('retry-after'),
    };
    const initSearch = report.deployWatch?.health?.search || {
      http: searchCold.http, json: searchCold.json, retryAfter: searchCold.headers.get('retry-after'),
    };
    const coldObserved = initHealth.http === 503 || initSearch.http === 503 || Boolean(uiInitializing);
    if (WATCH_DEPLOY) check('cold:deploy-restart-detected', report.deployWatch?.detected === true, report.deployWatch);
    check('cold:observed-service-initializing', coldObserved, report.observed);
    check('cold:health-503-during-init', initHealth.http === 503 && initHealth.json?.status === 'initializing'
      && /loading_model|loading_index/.test(initHealth.json?.phase || '')
      && Boolean(initHealth.retryAfter), initHealth);
    check('cold:api-503-service-initializing', initSearch.http === 503 && initSearch.json?.error === 'service_initializing'
      && Boolean(initSearch.retryAfter), initSearch);
    check('cold:ui-initializing-state', Boolean(uiInitializing) && uiInitializing.state === 'initializing'
      && uiInitializing.active && uiInitializing.preparing?.exists
      && uiInitializing.preparing?.dataState === 'preparing'
      && uiInitializing.preparing?.text === en.assistantPreparing
      && /ddw-avatar-init-glow/.test(uiInitializing.glowAnimation || ''), uiInitializing);
    check('cold:auto-retry-recovers-idle', searchAfter.http === 200 && searchAfter.json?.status === 'ok'
      && after.avatarCount >= 1 && after.latestAvatar?.state === 'idle' && after.latestAvatar?.active
      && !after.root?.busy, report.observed.afterAvatar);
    check('cold:health-recovers-200-same-snapshot', healthAfter?.http === 200 && healthAfter.json?.status === 'ok'
      && (!EXPECTED_INDEX_VERSION || healthAfter.json?.index_version === EXPECTED_INDEX_VERSION), report.observed.healthAfter);
    check('cold:runtime-no-exceptions', pageExceptions.length === 0 && cspErrors.length === 0, { pageExceptions, cspErrors });
  } finally {
    await browser.close();
  }

  report.generatedAt = new Date().toISOString();
  report.checksByGroup = tracker.groups();
  report.summary = {
    checks: tracker.checks.length,
    passed: tracker.checks.filter((c) => c.ok).length,
    failed: tracker.failures.length,
    allPass: tracker.failures.length === 0,
  };
  report.failures = tracker.failures;
  await writeFile(path.join(ARTIFACTS, 'phase9-mini-warrior-live-cold-start.json'), JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify({
    summary: report.summary,
    checksByGroup: report.checksByGroup,
    observed: report.observed,
    failed: tracker.failures.slice(0, 10),
  }, null, 2));
  if (tracker.failures.length > 0) process.exitCode = 1;
}

(COLD_START ? runColdStart() : runFull()).catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
