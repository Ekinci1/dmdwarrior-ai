#!/usr/bin/env node
/**
 * Phase 9 Mini Warrior AI 3.0 expressive character audit.
 *
 * Browser-dependent (Chrome/Edge DevTools Protocol, no extra dependency).
 * Verifies the three face sprite layers, homepage hero expressions, direct
 * character pause/resume accessibility (no visible pause toggle), calm
 * continuously animated history avatars with independent phases, state
 * faces, offscreen/tab-hidden pausing, reduced motion, fallback, 10 locales,
 * Arabic RTL, responsive sizes, themes, CLS/overflow and captures local
 * visual deliverables.
 */
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { access, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { gzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { buildRuntime } from '../../src/server/runtime.js';
import { SUPPORTED_LOCALES, LOCALE_ROUTES } from '../../web/ui/ui-core.js';
import {
  AVATAR_ASSET_PATH,
  AVATAR_EYES_SPRITE_PATH,
  AVATAR_EYEBROWS_SPRITE_PATH,
  AVATAR_MOUTH_SPRITE_PATH,
  AVATAR_FALLBACK_PATH,
  AVATAR_STATES,
} from '../../web/ui/avatar-core.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const ARTIFACTS = path.join(ROOT, 'docs', 'phases', 'artifacts');
const WIDTHS = [320, 375, 768, 1280, 1920];
const LAYER_CLASSES = [
  'eyes', 'eyes-gaze-left', 'eyes-gaze-right', 'eyes-squint',
  'brows', 'brows-both', 'brows-one',
  'mouth', 'mouth-wide', 'mouth-thinking',
];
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
    try { await access(candidate); return candidate; } catch { /* try next */ }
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
    try { const value = await evaluate(cdp, expression); if (value) return value; } catch (err) { lastError = err; }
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
  await cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width <= 480, screenWidth: width, screenHeight: height });
  await sleep(110);
}
async function setScheme(cdp, scheme) {
  await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }] });
  await sleep(60);
}
async function setReducedMotion(cdp, enabled) {
  const features = [{ name: 'prefers-color-scheme', value: 'light' }];
  if (enabled) features.push({ name: 'prefers-reduced-motion', value: 'reduce' });
  await cdp.send('Emulation.setEmulatedMedia', { features });
  await sleep(80);
}
async function setStoredTheme(cdp, baseUrl, theme) {
  await setScheme(cdp, theme);
  await navigate(cdp, `${baseUrl}/`);
  await evaluate(cdp, `localStorage.setItem('ddw-theme', ${JSON.stringify(theme)})`);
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
async function waitForReply(cdp, beforeCount, timeoutMs = 25_000) {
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
    params.clip = { x: 0, y: 0, width: Math.max(1, Math.ceil(metrics.cssContentSize.width)), height: Math.max(1, Math.min(5000, Math.ceil(metrics.cssContentSize.height))), scale: 1 };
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
      new PerformanceObserver((list) => { for (const entry of list.getEntries()) { if (!entry.hadRecentInput) window.__ddwMiniVitals.cls += entry.value; } }).observe({ type: 'layout-shift', buffered: true });
      new PerformanceObserver((list) => { const entries = list.getEntries(); if (entries.length) window.__ddwMiniVitals.lcp = entries[entries.length - 1].startTime; }).observe({ type: 'largest-contentful-paint', buffered: true });
    } catch { /* observers unavailable */ }
  })();`;
}
function installAvatarTraceScript() {
  return `(() => {
    window.__ddwAvatarTrace = { seq: 0, events: [] };
    const log = document.querySelector('.ddw-conversation__log');
    if (!log) return;
    const traceId = (el) => { if (!el?.dataset) return null; if (!el.dataset.traceId) el.dataset.traceId = 'av' + (++window.__ddwAvatarTrace.seq); return el.dataset.traceId; };
    const record = (el, reason) => {
      if (!el?.matches || !el.matches('.ddw-mini-avatar')) return;
      window.__ddwAvatarTrace.events.push({ id: traceId(el), state: el.getAttribute('data-state'), active: el.classList.contains('ddw-mini-avatar--active'), calm: el.classList.contains('ddw-mini-avatar--calm'), static: el.classList.contains('ddw-mini-avatar--static'), reason });
    };
    const scan = (node, reason) => { if (!node || node.nodeType !== 1) return; if (node.matches('.ddw-mini-avatar')) record(node, reason); node.querySelectorAll?.('.ddw-mini-avatar').forEach((el) => record(el, reason)); };
    const mo = new MutationObserver((mutations) => {
      for (const m of mutations) {
        if (m.type === 'attributes' && (m.attributeName === 'data-state' || m.attributeName === 'class')) record(m.target, 'attribute');
        if (m.type === 'childList') { m.addedNodes.forEach((n) => scan(n, 'added')); m.removedNodes.forEach((n) => scan(n, 'removed')); }
      }
    });
    mo.observe(log, { subtree: true, childList: true, attributes: true, attributeFilter: ['data-state', 'class'] });
    window.__ddwAvatarObserver = mo;
  })();`;
}

const browserReadAvatar = `(el) => {
  const q = (s, root = document) => root.querySelector(s);
  const rect = (node) => { if (!node) return null; const r = node.getBoundingClientRect(); return { left: r.left + window.scrollX, right: r.right + window.scrollX, top: r.top + window.scrollY, bottom: r.bottom + window.scrollY, width: r.width, height: r.height, centerX: r.left + window.scrollX + r.width / 2, centerY: r.top + window.scrollY + r.height / 2 }; };
  const image = q('.ddw-mini-avatar__image', el);
  const glow = q('.ddw-mini-avatar__glow', el);
  const orbit = q('.ddw-mini-avatar__orbit', el);
  const body = q('.ddw-mini-avatar__body', el);
  const cs = getComputedStyle(el);
  const is = image ? getComputedStyle(image) : null;
  const gs = glow ? getComputedStyle(glow) : null;
  const os = orbit ? getComputedStyle(orbit) : null;
  const bs = body ? getComputedStyle(body) : null;
  const layers = {};
  for (const name of ${JSON.stringify(LAYER_CLASSES)}) {
    const node = q('.ddw-mini-avatar__' + name, el);
    const ls = node ? getComputedStyle(node) : null;
    layers[name] = node ? { exists: true, opacity: ls.opacity, animationName: ls.animationName, animationDuration: ls.animationDuration, animationDelay: ls.animationDelay, animationPlayState: ls.animationPlayState, backgroundImage: ls.backgroundImage, backgroundPositionX: ls.backgroundPositionX, backgroundSize: ls.backgroundSize, display: ls.display } : null;
  }
  return {
    tagName: el.tagName, type: el.getAttribute('type'),
    state: el.getAttribute('data-state'), className: el.className,
    active: el.classList.contains('ddw-mini-avatar--active'),
    calm: el.classList.contains('ddw-mini-avatar--calm'),
    static: el.classList.contains('ddw-mini-avatar--static'),
    fallback: el.classList.contains('ddw-mini-avatar--fallback'),
    unavailable: el.classList.contains('ddw-mini-avatar--unavailable'),
    dataPhase: el.getAttribute('data-avatar-phase'),
    ariaHidden: el.getAttribute('aria-hidden'), role: el.getAttribute('role'), tabindex: el.getAttribute('tabindex'),
    ariaLabel: el.getAttribute('aria-label'), ariaPressed: el.getAttribute('aria-pressed'),
    rect: rect(el), bubbleRect: rect(el.closest('.ddw-msg')?.querySelector('.ddw-msg__bubble')),
    width: cs.width, height: cs.height, display: cs.display,
    borderRadius: cs.borderRadius, backgroundColor: cs.backgroundColor, boxShadow: cs.boxShadow, borderTopWidth: cs.borderTopWidth,
    animationName: cs.animationName, animationDuration: cs.animationDuration, animationPlayState: cs.animationPlayState,
    offscreen: el.getAttribute('data-motion-offscreen') === 'true',
    body: body ? { animationName: bs.animationName, animationDuration: bs.animationDuration, animationDelay: bs.animationDelay, animationPlayState: bs.animationPlayState } : null,
    image: image ? { srcAttr: image.getAttribute('src'), src: image.src, alt: image.alt, width: image.width, height: image.height, naturalWidth: image.naturalWidth, naturalHeight: image.naturalHeight, complete: image.complete, objectFit: is.objectFit, borderRadius: is.borderRadius, animationName: is.animationName, animationPlayState: is.animationPlayState } : null,
    glow: glow ? { exists: true, opacity: gs.opacity, animationName: gs.animationName, animationPlayState: gs.animationPlayState } : null,
    orbit: orbit ? { exists: true, opacity: os.opacity, animationName: os.animationName, animationPlayState: os.animationPlayState, display: os.display, borderColor: os.borderColor } : null,
    layers,
  };
}`;

async function avatarMetrics(cdp) {
  return evaluate(cdp, `(() => {
    const read = ${browserReadAvatar};
    const q = (s, root = document) => root.querySelector(s);
    const all = (s, root = document) => [...root.querySelectorAll(s)];
    const root = q('.ddw-root');
    const avatars = all('.ddw-mini-avatar');
    const hero = q('.ddw-hero-avatar');
    return {
      viewport: { width: window.innerWidth, height: window.innerHeight, scrollWidth: document.documentElement.scrollWidth, bodyScrollWidth: document.body.scrollWidth },
      root: root ? { theme: root.getAttribute('data-theme'), dir: root.getAttribute('dir'), lang: root.getAttribute('lang'), busy: root.getAttribute('aria-busy'), motionPaused: root.classList.contains('ddw-motion-paused'), documentHiddenClass: root.classList.contains('ddw-motion-document-hidden') } : null,
      htmlDir: document.documentElement.dir,
      avatarCount: avatars.length,
      activeCount: avatars.filter((el) => el.classList.contains('ddw-mini-avatar--active')).length,
      calmCount: avatars.filter((el) => el.classList.contains('ddw-mini-avatar--calm')).length,
      staticCount: avatars.filter((el) => el.classList.contains('ddw-mini-avatar--static')).length,
      avatars: avatars.map(read),
      latestAvatar: avatars.length ? read(avatars[avatars.length - 1]) : null,
      heroPresent: Boolean(hero),
      heroOffscreen: hero ? hero.getAttribute('data-motion-offscreen') === 'true' : null,
      heroPlayState: hero ? getComputedStyle(hero).animationPlayState : null,
      userAvatars: all('.ddw-msg--user .ddw-mini-avatar').length,
      faviconHref: q('link[rel="icon"]')?.getAttribute('href') || null,
      logoHref: q('.ddw-logo--light')?.getAttribute('src') || null,
      roleLabels: all('.ddw-msg--assistant .ddw-msg__role').map((el) => el.textContent.trim()),
      visibleText: root?.innerText || '',
      motionToggleCount: all('.ddw-motion-toggle').length,
      vitals: window.__ddwMiniVitals || null,
    };
  })()`);
}

async function heroMetrics(cdp) {
  return evaluate(cdp, `(() => {
    const read = ${browserReadAvatar};
    const q = (s, root = document) => root.querySelector(s);
    const rect = (node) => { if (!node) return null; const r = node.getBoundingClientRect(); return { left: r.left + window.scrollX, right: r.right + window.scrollX, top: r.top + window.scrollY, bottom: r.bottom + window.scrollY, width: r.width, height: r.height, centerX: r.left + window.scrollX + r.width / 2, centerY: r.top + window.scrollY + r.height / 2 }; };
    const root = q('.ddw-root');
    const hero = q('.ddw-hero-avatar');
    const welcome = q('.ddw-welcome');
    const title = q('.ddw-welcome__title');
    const welcomeHero = q('.ddw-welcome__hero');
    if (!hero) return {
      exists: false, welcomeHidden: welcome?.hidden ?? null, titleRect: rect(title), titleText: title?.textContent?.trim() || '',
      welcomeRect: rect(welcome), heroRowRect: rect(welcomeHero), motionToggleCount: document.querySelectorAll('.ddw-motion-toggle').length,
      root: root ? { lang: root.getAttribute('lang'), dir: root.getAttribute('dir'), theme: root.getAttribute('data-theme'), motionPaused: root.classList.contains('ddw-motion-paused') } : null,
      viewport: { width: window.innerWidth, height: window.innerHeight, scrollWidth: document.documentElement.scrollWidth },
    };
    const details = read(hero);
    return {
      ...details,
      exists: true,
      welcomeHidden: welcome?.hidden ?? null,
      titleRect: rect(title),
      titleText: title?.textContent?.trim() || '',
      welcomeRect: rect(welcome),
      heroRowRect: rect(welcomeHero),
      motionToggleCount: document.querySelectorAll('.ddw-motion-toggle').length,
      root: root ? { lang: root.getAttribute('lang'), dir: root.getAttribute('dir'), theme: root.getAttribute('data-theme'), motionPaused: root.classList.contains('ddw-motion-paused') } : null,
      viewport: { width: window.innerWidth, height: window.innerHeight, scrollWidth: document.documentElement.scrollWidth },
    };
  })()`);
}

async function sampleBlinkFrames(cdp, selector) {
  return evaluate(cdp, `(() => {
    const eyes = document.querySelector(${JSON.stringify(selector)});
    if (!eyes) return { found: false };
    const anim = eyes.getAnimations().find((a) => a.animationName === 'ddw-avatar-blink' || a.animationName === 'ddw-avatar-blink-calm');
    if (!anim) return { found: false, animations: eyes.getAnimations().map((a) => a.animationName) };
    const previousTime = anim.currentTime; const wasRunning = anim.playState === 'running';
    anim.pause();
    const sample = (ms) => { anim.currentTime = ms; return getComputedStyle(eyes).backgroundPositionX; };
    const frames = { open1: sample(1000), half1: sample(2270), closed1: sample(2350), half2: sample(2410), open2: sample(2500), half2nd: sample(6960), closed2nd: sample(7040), half3rd: sample(11280), closed3rd: sample(11340), open3rd: sample(11460) };
    anim.currentTime = previousTime ?? 0; if (wasRunning) anim.play();
    return { found: true, animationName: anim.animationName, duration: anim.effect.getTiming().duration, frames };
  })()`);
}

async function sampleHeroExpression(cdp) {
  return evaluate(cdp, `(() => {
    const hero = document.querySelector('.ddw-hero-avatar');
    if (!hero) return { found: false };
    const names = { wide: 'ddw-mini-avatar__mouth-wide', brows: 'ddw-mini-avatar__brows-both', squint: 'ddw-mini-avatar__eyes-squint', eyes: 'ddw-mini-avatar__eyes' };
    const nodes = {}; const anims = {}; const previous = {};
    for (const [key, cls] of Object.entries(names)) {
      nodes[key] = hero.querySelector('.' + cls);
      if (!nodes[key]) return { found: false, missing: key };
      const animations = nodes[key].getAnimations();
      anims[key] = animations[0] || null;
      if (!anims[key]) return { found: false, noAnimation: key, animations: animations.map((a) => a.animationName) };
      previous[key] = { time: anims[key].currentTime, running: anims[key].playState === 'running' };
    }
    for (const key of Object.keys(anims)) anims[key].pause();
    const sample = (ms) => {
      for (const key of Object.keys(anims)) anims[key].currentTime = ms;
      return {
        wide: Number.parseFloat(getComputedStyle(nodes.wide).opacity),
        brows: Number.parseFloat(getComputedStyle(nodes.brows).opacity),
        squint: Number.parseFloat(getComputedStyle(nodes.squint).opacity),
        eyeFrame: getComputedStyle(nodes.eyes).backgroundPositionX,
      };
    };
    const frames = { normal: sample(500), smileBrowsSquint: sample(2100), coordinatedBlink: sample(2350), hold: sample(3200), backToNormal: sample(5000) };
    for (const key of Object.keys(anims)) { anims[key].currentTime = previous[key].time ?? 0; if (previous[key].running) anims[key].play(); }
    return { found: true, animationNames: Object.fromEntries(Object.entries(anims).map(([k, a]) => [k, a.animationName])), frames };
  })()`);
}

async function main() {
  const chromePath = await findChrome();
  if (!chromePath) throw new Error('Chrome/Edge not found. Set CHROME_PATH to run the Mini Warrior audit.');
  await mkdir(ARTIFACTS, { recursive: true });
  const localeData = {};
  for (const locale of SUPPORTED_LOCALES) localeData[locale] = JSON.parse(await readFile(path.join(ROOT, 'web', 'ui', 'locales', `${locale}.json`), 'utf8'));
  const runtime = await buildRuntime({
    env: { ...process.env, DATA_DIR: path.join(ROOT, 'local-data'), MODEL_DIR: path.join(ROOT, 'model-cache'), MODEL_ENABLED: 'false', SEARCH_MODE: 'lexical', RATE_LIMIT_MAX: '1000', ALLOWED_ORIGINS: 'https://dmdwarrior.com', KILL_SWITCH: 'false' },
    rootDir: ROOT,
  });
  const server = await new Promise((resolve) => { const s = http.createServer(runtime.app).listen(0, '127.0.0.1', () => resolve(s)); });
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  const chromePort = await freePort();
  const profileDir = await mkdtemp(path.join(os.tmpdir(), 'ddw-mini-warrior-v3-'));
  const chrome = spawn(chromePath, ['--headless=new', `--remote-debugging-port=${chromePort}`, '--remote-allow-origins=*', `--user-data-dir=${profileDir}`, '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--disable-background-networking', '--disable-sync', '--metrics-recording-only', '--hide-scrollbars', '--window-size=1280,900', 'about:blank'], { stdio: 'ignore' });
  const screenshots = [];
  const pageExceptions = [];
  const cssErrors = [];
  const networkRequests = [];
  let cdp = null;
  const report = { generatedAt: new Date().toISOString(), browser: path.basename(chromePath), baseUrl, states: [...AVATAR_STATES], asset: {}, checks, failures, screenshots, locales: {}, responsive: {}, heroResponsive: {}, themes: {}, summary: null };
  try {
    // ---- Static asset checks ----
    const files = {
      base: ['mini-warrior-ai-512.png', 512, 512],
      eyes: ['mini-warrior-ai-eyes-sprite.png', 3072, 512],
      brows: ['mini-warrior-ai-eyebrows-sprite.png', 1536, 512],
      mouth: ['mini-warrior-ai-mouth-sprite.png', 1536, 512],
    };
    const fileBufs = {};
    for (const [key, [name]] of Object.entries(files)) fileBufs[key] = await readFile(path.join(ROOT, 'web', 'ui', 'brand', name));
    const originalFile = await readFile(path.join(ROOT, 'docs', 'phases', 'artifacts', 'mini-warrior-ai-original.png'));
    const fallbackFile = await readFile(path.join(ROOT, 'web', 'ui', 'brand', 'assistant-64.png'));
    const assetPaths = { base: AVATAR_ASSET_PATH, eyes: AVATAR_EYES_SPRITE_PATH, brows: AVATAR_EYEBROWS_SPRITE_PATH, mouth: AVATAR_MOUTH_SPRITE_PATH };
    report.asset = { paths: assetPaths, fallbackPath: AVATAR_FALLBACK_PATH, originalBytes: originalFile.length, fallbackBytes: fallbackFile.length, files: {} };
    for (const [key, [name, width, height]] of Object.entries(files)) {
      const buf = fileBufs[key];
      const res = await fetch(`${baseUrl}${assetPaths[key]}`);
      const served = Buffer.from(await res.arrayBuffer());
      report.asset.files[key] = { name, width: buf.readUInt32BE(16), height: buf.readUInt32BE(20), colorType: buf[25], bytes: buf.length, gzipBytes: gzipSync(buf).length, sha256: (await import('node:crypto')).createHash('sha256').update(buf).digest('hex') };
      check(`asset:${key}-served`, res.status === 200 && res.headers.get('content-type')?.startsWith('image/png')
        && res.headers.get('cache-control') === 'public, max-age=3600' && /noindex/.test(res.headers.get('x-robots-tag') || '')
        && buf.readUInt32BE(16) === width && buf.readUInt32BE(20) === height && buf[25] === 6
        && served.equals(buf), { status: res.status, width, height, bytes: buf.length });
    }
    check('asset:base-preserved-and-original-small', fileBufs.base.length === 289969 && originalFile.length === 1587746 && fileBufs.base.length < originalFile.length && fallbackFile.length === 4980, { base: fileBufs.base.length, original: originalFile.length });
    const coreRes = await fetch(`${baseUrl}/ui/avatar-core.js`);
    const coreBuf = await coreRes.text();
    check('asset:avatar-core-served', coreRes.status === 200 && /javascript/.test(coreRes.headers.get('content-type') || '')
      && coreRes.headers.get('cache-control') === 'public, max-age=3600' && coreBuf.includes('AVATAR_EYE') && coreBuf.includes('AVATAR_MOUTH_SPRITE_PATH'), { status: coreRes.status });
    const appCss = await fetch(`${baseUrl}/ui/app.css`).then((r) => r.text());
    check('asset:css-v3-layer-architecture', appCss.includes('mini-warrior-ai-eyebrows-sprite.png') && appCss.includes('mini-warrior-ai-mouth-sprite.png')
      && appCss.includes('ddw-mini-avatar__mouth-thinking') && appCss.includes('ddw-mini-avatar--calm')
      && !appCss.includes('ddw-motion-toggle'), { bytes: appCss.length });

    // ---- Browser setup ----
    let wsUrl = null;
    for (let i = 0; i < 120 && !wsUrl; i++) {
      try { const res = await fetch(`http://127.0.0.1:${chromePort}/json/list`); const targets = await res.json(); const page = targets.find((t) => t.type === 'page'); if (page?.webSocketDebuggerUrl) wsUrl = page.webSocketDebuggerUrl; } catch { /* retry */ }
      if (!wsUrl) await sleep(150);
    }
    if (!wsUrl) throw new Error('Chrome DevTools endpoint did not start');
    cdp = new CDP(wsUrl); await cdp.open();
    await cdp.send('Page.enable'); await cdp.send('Runtime.enable'); await cdp.send('Network.enable'); await cdp.send('Log.enable');
    await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: installVitalsScript() });
    cdp.on('Runtime.exceptionThrown', (params) => { pageExceptions.push(params.exceptionDetails?.exception?.description || params.exceptionDetails?.text || 'exception'); });
    cdp.on('Log.entryAdded', (params) => { if (params.entry?.level === 'error' && /Content Security Policy|Refused to|violates/i.test(params.entry.text || '')) cssErrors.push(params.entry.text); });
    cdp.on('Network.requestWillBeSent', (params) => { networkRequests.push({ url: params.request.url, method: params.request.method, ts: Date.now() }); });

    await setStoredTheme(cdp, baseUrl, 'light');
    await setViewport(cdp, 1280, 900);
    await setScheme(cdp, 'light');
    await navigate(cdp, `${baseUrl}/`);
    await waitHydrated(cdp);
    const en = localeData.en;

    // ---- Homepage hero: layout, button accessibility, face animations, pause via character, expression sequence ----
    const heroInitial = await heroMetrics(cdp);
    const desktopLayoutOk = heroInitial.exists && heroInitial.tagName === 'BUTTON' && heroInitial.type === 'button'
      && heroInitial.dataPhase === null && heroInitial.ariaLabel === en.motionPause && heroInitial.ariaPressed === 'false'
      && heroInitial.ariaHidden === null && heroInitial.motionToggleCount === 0 && heroInitial.welcomeHidden === false
      && Number.parseFloat(heroInitial.width) === 96 && Number.parseFloat(heroInitial.height) === 96
      && heroInitial.image?.complete && heroInitial.image?.naturalWidth === 512 && heroInitial.image?.naturalHeight === 512
      && heroInitial.image?.objectFit === 'contain' && heroInitial.image?.alt === ''
      && heroInitial.borderRadius === '0px' && heroInitial.backgroundColor === 'rgba(0, 0, 0, 0)' && heroInitial.boxShadow === 'none'
      && heroInitial.rect && heroInitial.titleRect && heroInitial.rect.right <= heroInitial.titleRect.left + 1
      && Math.abs(heroInitial.rect.centerY - heroInitial.titleRect.centerY) <= 8.5
      && Math.abs(heroInitial.heroRowRect.centerX - heroInitial.welcomeRect.centerX) <= 2.5
      && heroInitial.viewport.scrollWidth <= heroInitial.viewport.width + 1
      && LAYER_CLASSES.every((name) => heroInitial.layers[name]?.exists);
    check('homepage:hero-desktop-layout-and-character-button', desktopLayoutOk, heroInitial);
    const heroAnimsOk = /ddw-hero-float/.test(heroInitial.animationName || '') && heroInitial.animationDuration === '4.6s'
      && /ddw-hero-sway/.test(heroInitial.body?.animationName || '') && /ddw-avatar-light-hero/.test(heroInitial.image?.animationName || '')
      && /ddw-avatar-blink/.test(heroInitial.layers.eyes?.animationName || '') && heroInitial.layers.eyes?.animationDuration === '15s'
      && /ddw-avatar-gaze-left/.test(heroInitial.layers['eyes-gaze-left']?.animationName || '')
      && /ddw-avatar-gaze-right/.test(heroInitial.layers['eyes-gaze-right']?.animationName || '')
      && /ddw-face-squint/.test(heroInitial.layers['eyes-squint']?.animationName || '')
      && /ddw-face-brows-both/.test(heroInitial.layers['brows-both']?.animationName || '')
      && /ddw-face-smile-wide/.test(heroInitial.layers['mouth-wide']?.animationName || '')
      && heroInitial.layers.brows?.opacity === '1' && heroInitial.layers.mouth?.opacity === '1'
      && /mini-warrior-ai-eyes-sprite\.png/.test(heroInitial.layers.eyes?.backgroundImage || '') && heroInitial.layers.eyes?.backgroundSize === '600% 100%'
      && /mini-warrior-ai-eyebrows-sprite\.png/.test(heroInitial.layers['brows-both']?.backgroundImage || '')
      && /mini-warrior-ai-mouth-sprite\.png/.test(heroInitial.layers['mouth-wide']?.backgroundImage || '')
      && /ddw-avatar-orbit/.test(heroInitial.orbit?.animationName || '') && /ddw-hero-glow/.test(heroInitial.glow?.animationName || '');
    check('homepage:hero-independent-face-animations', heroAnimsOk, { animation: heroInitial.animationName, body: heroInitial.body?.animationName, image: heroInitial.image?.animationName, layers: heroInitial.layers, orbit: heroInitial.orbit, glow: heroInitial.glow });
    const heroBlink = await sampleBlinkFrames(cdp, '.ddw-hero-avatar .ddw-mini-avatar__eyes');
    check('homepage:blink-frames-preserved', heroBlink.found === true && heroBlink.duration === 15000
      && heroBlink.frames?.open1 === '0%' && heroBlink.frames?.half1 === '20%' && heroBlink.frames?.closed1 === '40%'
      && heroBlink.frames?.half2 === '20%' && heroBlink.frames?.open2 === '0%' && heroBlink.frames?.closed2nd === '40%' && heroBlink.frames?.open3rd === '0%', heroBlink);
    const expr = await sampleHeroExpression(cdp);
    const exprOk = expr.found === true
      && expr.frames.normal.wide === 0 && expr.frames.normal.brows === 0 && expr.frames.normal.squint === 0 && expr.frames.normal.eyeFrame === '0%'
      && expr.frames.smileBrowsSquint.wide >= 0.9 && expr.frames.smileBrowsSquint.brows >= 0.9 && expr.frames.smileBrowsSquint.squint >= 0.85 && expr.frames.smileBrowsSquint.eyeFrame === '0%'
      && expr.frames.coordinatedBlink.wide >= 0.9 && expr.frames.coordinatedBlink.brows >= 0.9 && expr.frames.coordinatedBlink.squint >= 0.9 && expr.frames.coordinatedBlink.eyeFrame === '40%'
      && expr.frames.hold.wide >= 0.9 && expr.frames.hold.brows >= 0.9 && expr.frames.hold.squint >= 0.9 && expr.frames.hold.eyeFrame === '0%'
      && expr.frames.backToNormal.wide <= 0.05 && expr.frames.backToNormal.brows <= 0.05 && expr.frames.backToNormal.squint <= 0.05 && expr.frames.backToNormal.eyeFrame === '0%';
    check('homepage:coordinated-expression-sequence', exprOk, expr);
    screenshots.push(await writeArtifact('phase9-mini-warrior-v3-hero-desktop.png', await capturePng(cdp, { fullPage: false })));

    // Pause/resume directly on the character button (no separate pause control).
    await evaluate(cdp, "document.querySelector('.ddw-hero-avatar').click()");
    await sleep(90);
    const pausedHero = await heroMetrics(cdp);
    const pausedStates = await evaluate(cdp, `(() => {
      const sels = ['.ddw-hero-avatar', '.ddw-hero-avatar .ddw-mini-avatar__body', '.ddw-hero-avatar .ddw-mini-avatar__eyes', '.ddw-hero-avatar .ddw-mini-avatar__eyes-gaze-left', '.ddw-hero-avatar .ddw-mini-avatar__brows-both', '.ddw-hero-avatar .ddw-mini-avatar__mouth-wide', '.ddw-hero-avatar .ddw-mini-avatar__glow', '.ddw-hero-avatar .ddw-mini-avatar__orbit'];
      return sels.map((s) => ({ s, playState: getComputedStyle(document.querySelector(s)).animationPlayState }));
    })()`);
    check('homepage:character-pause-pauses', pausedHero.root?.motionPaused === true && pausedHero.ariaPressed === 'true'
      && pausedHero.ariaLabel === en.motionResume && pausedStates.every((p) => p.playState === 'paused')
      && pausedHero.motionToggleCount === 0, { button: { label: pausedHero.ariaLabel, pressed: pausedHero.ariaPressed }, states: pausedStates });
    await evaluate(cdp, "document.querySelector('.ddw-hero-avatar').click()");
    await sleep(90);
    const resumedHero = await heroMetrics(cdp);
    const resumedStates = await evaluate(cdp, `(() => {
      const sels = ['.ddw-hero-avatar', '.ddw-hero-avatar .ddw-mini-avatar__body', '.ddw-hero-avatar .ddw-mini-avatar__eyes', '.ddw-hero-avatar .ddw-mini-avatar__mouth-wide'];
      return sels.map((s) => ({ s, playState: getComputedStyle(document.querySelector(s)).animationPlayState }));
    })()`);
    check('homepage:character-pause-resumes', resumedHero.root?.motionPaused === false && resumedHero.ariaPressed === 'false'
      && resumedHero.ariaLabel === en.motionPause && resumedStates.every((p) => p.playState === 'running'), { button: { label: resumedHero.ariaLabel, pressed: resumedHero.ariaPressed }, states: resumedStates });
    // Keyboard Enter on hero button activates pause/resume (native button semantics).
    await evaluate(cdp, "document.querySelector('.ddw-hero-avatar').focus()");
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', text: '\r', unmodifiedText: '\r', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 });
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 });
    await sleep(90);
    const keyPaused = await heroMetrics(cdp);
    check('homepage:keyboard-pause-accessible', keyPaused.root?.motionPaused === true && keyPaused.ariaPressed === 'true' && keyPaused.ariaLabel === en.motionResume, { label: keyPaused.ariaLabel, pressed: keyPaused.ariaPressed });
    if (keyPaused.root?.motionPaused) {
      await evaluate(cdp, "document.querySelector('.ddw-hero-avatar').click()");
      await sleep(80);
    }
    const heroReadyUnpaused = await heroMetrics(cdp);
    check('homepage:resume-before-conversation', heroReadyUnpaused.root?.motionPaused === false && heroReadyUnpaused.ariaPressed === 'false', { paused: heroReadyUnpaused.root?.motionPaused, pressed: heroReadyUnpaused.ariaPressed });
    await evaluate(cdp, 'document.activeElement?.blur?.()');
    await sleep(60);

    // Homepage dark theme hero + responsive sizes.
    const heroDarkStart = networkRequests.length;
    await evaluate(cdp, "document.querySelector('.ddw-theme-switch').click()");
    await waitFor(cdp, 'document.querySelector(".ddw-root")?.getAttribute("data-theme") === "dark"', 4000);
    await sleep(120);
    const heroDark = await heroMetrics(cdp);
    const heroDarkExtra = networkRequests.slice(heroDarkStart).filter((r) => /mini-warrior|avatar-core|api\/search/.test(r.url));
    check('homepage:dark-theme-hero-no-refetch', heroDark.root?.theme === 'dark' && heroDark.image?.complete && heroDark.image?.naturalWidth === 512 && heroDarkExtra.length === 0, { theme: heroDark.root?.theme, extra: heroDarkExtra });
    screenshots.push(await writeArtifact('phase9-mini-warrior-v3-hero-dark.png', await capturePng(cdp, { fullPage: false })));
    await evaluate(cdp, "document.querySelector('.ddw-theme-switch').click()");
    await waitFor(cdp, 'document.querySelector(".ddw-root")?.getAttribute("data-theme") === "light"', 4000);
    for (const width of [320, 375, 768, 1024, 1280, 1920]) {
      await setViewport(cdp, width, width <= 480 ? 844 : 900);
      await sleep(140);
      const hm = await heroMetrics(cdp);
      const expected = width <= 680 ? 72 : width <= 1024 ? 84 : 96;
      const stacked = width <= 680;
      const sizeOk = Math.abs(Number.parseFloat(hm.width || 0) - expected) <= 0.6 && Math.abs(Number.parseFloat(hm.height || 0) - expected) <= 0.6;
      const layoutOk = hm.rect && hm.titleRect && hm.heroRowRect
        && (stacked ? hm.rect.bottom <= hm.titleRect.top + 1 : hm.rect.right <= hm.titleRect.left + 1 && Math.abs(hm.rect.centerY - hm.titleRect.centerY) <= 8.5)
        && Math.abs(hm.heroRowRect.centerX - hm.welcomeRect.centerX) <= 2.5 && hm.viewport.scrollWidth <= hm.viewport.width + 1
        && hm.rect.left >= -1 && hm.rect.right <= hm.viewport.width + 1 && hm.tagName === 'BUTTON' && hm.motionToggleCount === 0;
      report.heroResponsive[width] = { ok: sizeOk && layoutOk, expected, actual: { width: hm.width, height: hm.height }, stacked, scrollWidth: hm.viewport.scrollWidth, viewport: hm.viewport.width };
      check(`homepage-hero:${width}`, sizeOk && layoutOk, report.heroResponsive[width]);
      if (width === 375) {
        await evaluate(cdp, 'window.scrollTo(0, 0)');
        await sleep(90);
        screenshots.push(await writeArtifact('phase9-mini-warrior-v3-hero-mobile.png', await capturePng(cdp, { fullPage: false })));
      }
    }
    await setViewport(cdp, 1280, 900);
    await sleep(100);

    // Homepage reduced motion.
    await setReducedMotion(cdp, true);
    const reducedHero = await heroMetrics(cdp);
    const reducedHeroOk = reducedHero.animationName === 'none' && reducedHero.body?.animationName === 'none'
      && LAYER_CLASSES.every((name) => reducedHero.layers[name]?.animationName === 'none')
      && reducedHero.layers.eyes?.backgroundPositionX === '0%'
      && reducedHero.layers['eyes-gaze-left']?.opacity === '0' && reducedHero.layers['eyes-gaze-right']?.opacity === '0'
      && reducedHero.layers['eyes-squint']?.opacity === '0' && reducedHero.layers['brows-both']?.opacity === '0'
      && reducedHero.layers['brows-one']?.opacity === '0' && reducedHero.layers['mouth-wide']?.opacity === '0'
      && reducedHero.layers['mouth-thinking']?.opacity === '0' && reducedHero.layers.brows?.opacity === '1' && reducedHero.layers.mouth?.opacity === '1'
      && reducedHero.glow?.animationName === 'none' && reducedHero.image?.complete && reducedHero.image?.naturalWidth === 512
      && reducedHero.orbit?.display === 'none' && reducedHero.motionToggleCount === 0;
    check('homepage:reduced-motion-static-normal-face', reducedHeroOk, { wrapper: reducedHero.animationName, layers: reducedHero.layers, orbit: reducedHero.orbit, glow: reducedHero.glow });
    await setReducedMotion(cdp, false);
    await sleep(80);

    // If homepage locale loop later navigates, install trace per page; prepare response delay wrapper.
    await evaluate(cdp, `(() => {
      window.__ddwMiniVitals.cls = 0;
      window.__ddwMiniOrigFetch = window.fetch;
      window.__ddwMiniSearchCalls = 0;
      window.__ddwMiniDelayMs = 900;
      window.fetch = (...args) => {
        if (String(args[0]).includes('/api/search')) {
          window.__ddwMiniSearchCalls++;
          return new Promise((resolve, reject) => setTimeout(() => window.__ddwMiniOrigFetch(...args).then(resolve, reject), window.__ddwMiniDelayMs));
        }
        return window.__ddwMiniOrigFetch(...args);
      };
    })()`);

    // ---- First query: processing thinking face -> ready 1500ms face -> active idle continuous face ----
    await evaluate(cdp, installAvatarTraceScript());
    await fillAndSubmit(cdp, '.ddw-composer--welcome .ddw-composer__input', en.topics.understand.query);
    await waitFor(cdp, '!!document.querySelector(".ddw-msg--loading .ddw-mini-avatar")');
    await waitFor(cdp, '(() => { const img = document.querySelector(".ddw-msg--loading .ddw-mini-avatar__image"); return Boolean(img && img.complete && img.naturalWidth === 512); })()', 10_000);
    await sleep(520);
    const processingMetrics = await avatarMetrics(cdp);
    const pAv = processingMetrics.latestAvatar;
    const pOk = processingMetrics.avatarCount === 1 && processingMetrics.activeCount === 1 && processingMetrics.staticCount === 0
      && processingMetrics.calmCount === 0 && processingMetrics.motionToggleCount === 0
      && pAv?.state === 'processing' && pAv.active && !pAv.static && !pAv.calm && pAv.className.includes('ddw-mini-avatar--processing')
      && pAv.tagName === 'SPAN' && pAv.role === 'button' && pAv.tabindex === '0' && pAv.ariaHidden === null
      && pAv.ariaLabel === en.motionPause && pAv.ariaPressed === 'false' && pAv.dataPhase === '0'
      && Number.parseFloat(pAv.width) === 48 && Number.parseFloat(pAv.height) === 48 && pAv.image?.complete && pAv.image?.naturalWidth === 512
      && pAv.image?.objectFit === 'contain' && pAv.ariaHidden === null && pAv.image?.alt === ''
      && pAv.borderRadius === '0px' && pAv.backgroundColor === 'rgba(0, 0, 0, 0)' && pAv.boxShadow === 'none'
      && pAv.bubbleRect && pAv.rect.right <= pAv.bubbleRect.left + 1
      && /ddw-avatar-think/.test(pAv.body?.animationName || '') && /ddw-avatar-eye-pulse/.test(pAv.image?.animationName || '')
      && /ddw-avatar-pulse/.test(pAv.glow?.animationName || '') && /ddw-avatar-orbit/.test(pAv.orbit?.animationName || '')
      && pAv.layers['mouth-thinking']?.opacity === '1' && pAv.layers['brows-one']?.opacity === '1'
      && pAv.layers['mouth-wide']?.opacity === '0' && pAv.layers['brows-both']?.opacity === '0' && pAv.layers['eyes-squint']?.opacity === '0'
      && pAv.layers.eyes?.animationName === 'none'
      && /ddw-gaze-think-left/.test(pAv.layers['eyes-gaze-left']?.animationName || '') && /ddw-gaze-think-right/.test(pAv.layers['eyes-gaze-right']?.animationName || '');
    check('states:processing-thinking-face-and-lifecycle', pOk, pAv);
    screenshots.push(await writeArtifact('phase9-mini-warrior-v3-processing.png', await capturePng(cdp, { fullPage: false })));

    await waitFor(cdp, '!!document.querySelector(".ddw-mini-avatar[data-state=\\"ready\\"]")', 10_000);
    const readyMetrics = await avatarMetrics(cdp);
    const rAv = readyMetrics.latestAvatar;
    const readyOk = rAv?.state === 'ready' && rAv.active && !rAv.static && Number.parseFloat(rAv.width) === 48
      && rAv.animationName === 'ddw-avatar-ready' && rAv.animationDuration === '1.5s'
      && /ddw-avatar-ready-ring/.test(rAv.orbit?.animationName || '')
      && /ddw-face-ready-wide/.test(rAv.layers['mouth-wide']?.animationName || '')
      && rAv.layers['mouth-wide']?.animationDuration === '1.5s'
      && /ddw-face-ready-brows/.test(rAv.layers['brows-both']?.animationName || '')
      && /ddw-face-ready-squint/.test(rAv.layers['eyes-squint']?.animationName || '')
      && rAv.layers['mouth-thinking']?.animationName === 'none' && rAv.layers['brows-one']?.animationName === 'none';
    check('states:ready-1500ms-smile-brows-squint', readyOk, { wrapper: rAv?.animationName, duration: rAv?.animationDuration, orbit: rAv?.orbit, layers: rAv?.layers });
    await sleep(520);
    await evaluate(cdp, `document.querySelector('.ddw-msg--assistant:not(.ddw-msg--loading):not(.ddw-msg--error)')?.scrollIntoView({ block: 'center' })`);
    await sleep(80);
    screenshots.push(await writeArtifact('phase9-mini-warrior-v3-ready.png', await capturePng(cdp, { fullPage: false })));
    await waitFor(cdp, `(() => {
      const last = [...document.querySelectorAll('.ddw-mini-avatar')].at(-1);
      return last?.getAttribute('data-state') === 'idle' && last.classList.contains('ddw-mini-avatar--active')
        && !document.querySelector('.ddw-root').hasAttribute('aria-busy');
    })()`, 10_000);
    await sleep(150);
    const settled = await avatarMetrics(cdp);
    const sAv = settled.latestAvatar;
    const trace = await evaluate(cdp, 'window.__ddwAvatarTrace.events.map((e) => ({ id: e.id, state: e.state, active: e.active, calm: e.calm, static: e.static }))');
    const traceOk = trace.some((e) => e.state === 'processing') && trace.some((e) => e.state === 'ready' && e.active) && trace.some((e) => e.state === 'idle' && e.active);
    const idleOk = settled.avatarCount === 1 && settled.activeCount === 1 && settled.calmCount === 0 && settled.staticCount === 0 && settled.motionToggleCount === 0
      && sAv?.state === 'idle' && sAv.active && !sAv.calm && !sAv.static
      && /ddw-avatar-idle/.test(sAv.body?.animationName || '') && sAv.body?.animationDuration === '4.8s'
      && /ddw-avatar-blink/.test(sAv.layers.eyes?.animationName || '')
      && /ddw-avatar-gaze-left/.test(sAv.layers['eyes-gaze-left']?.animationName || '')
      && /ddw-avatar-gaze-right/.test(sAv.layers['eyes-gaze-right']?.animationName || '')
      && /ddw-face-squint/.test(sAv.layers['eyes-squint']?.animationName || '')
      && /ddw-face-brows-both/.test(sAv.layers['brows-both']?.animationName || '')
      && /ddw-face-smile-wide/.test(sAv.layers['mouth-wide']?.animationName || '')
      && /ddw-avatar-idle-glow/.test(sAv.glow?.animationName || '') && /ddw-avatar-light/.test(sAv.image?.animationName || '')
      && sAv.role === 'button' && sAv.tabindex === '0' && sAv.ariaLabel === en.motionPause && sAv.ariaPressed === 'false'
      && sAv.layers.brows?.opacity === '1' && sAv.layers.mouth?.opacity === '1' && traceOk
      && settled.viewport.scrollWidth <= settled.viewport.width + 1;
    check('states:idle-active-expressive-continuous', idleOk, { avatar: sAv, trace });
    // Verify active avatar expression sequence sample too (phase 0).
    const idleExpr = await evaluate(cdp, `(() => {
      const av = [...document.querySelectorAll('.ddw-mini-avatar')].at(-1);
      const get = (cls) => av.querySelector('.' + cls);
      const keys = { wide: 'ddw-mini-avatar__mouth-wide', brows: 'ddw-mini-avatar__brows-both', squint: 'ddw-mini-avatar__eyes-squint', eyes: 'ddw-mini-avatar__eyes' };
      const anims = {}; const nodes = {}; const prev = {};
      for (const [k, cls] of Object.entries(keys)) { nodes[k] = get(cls); anims[k] = nodes[k].getAnimations()[0]; prev[k] = { t: anims[k].currentTime, r: anims[k].playState === 'running' }; anims[k].pause(); }
      const sample = (ms) => {
        for (const k of Object.keys(anims)) { const timing = anims[k].effect.getTiming(); anims[k].currentTime = (timing.duration || 15000) + ms + (timing.delay || 0); }
        return { wide: Number.parseFloat(getComputedStyle(nodes.wide).opacity), brows: Number.parseFloat(getComputedStyle(nodes.brows).opacity), squint: Number.parseFloat(getComputedStyle(nodes.squint).opacity), eye: getComputedStyle(nodes.eyes).backgroundPositionX };
      };
      const frames = { normal: sample(500), coordinated: sample(2350), back: sample(5000), phaseDelay: anims.wide.effect.getTiming().delay };
      for (const k of Object.keys(anims)) { anims[k].currentTime = prev[k].t ?? 0; if (prev[k].r) anims[k].play(); }
      return frames;
    })()`);
    check('states:idle-active-expression-sequence', idleExpr.normal.wide === 0 && idleExpr.normal.brows === 0 && idleExpr.normal.squint === 0
      && idleExpr.coordinated.wide >= 0.9 && idleExpr.coordinated.brows >= 0.9 && idleExpr.coordinated.squint >= 0.9 && idleExpr.coordinated.eye === '40%'
      && idleExpr.back.wide <= 0.05 && idleExpr.back.brows <= 0.05 && idleExpr.back.squint <= 0.05, idleExpr);
    await evaluate(cdp, `document.querySelector('.ddw-msg--assistant:not(.ddw-msg--loading):not(.ddw-msg--error)')?.scrollIntoView({ block: 'center' })`);
    await sleep(80);
    screenshots.push(await writeArtifact('phase9-mini-warrior-v3-desktop.png', await capturePng(cdp, { fullPage: true })));

    // Active avatar character pause/resume (click + keyboard) and no separate pause control.
    const toolbarless = await evaluate(cdp, "document.querySelectorAll('.ddw-motion-toggle').length === 0 && !document.querySelector('.ddw-conversation__toolbar .ddw-motion-toggle')");
    check('lifecycle:no-visible-pause-toggle-anywhere', toolbarless && settled.motionToggleCount === 0, { motionToggleCount: settled.motionToggleCount });
    const heroWhileChat = await heroMetrics(cdp);
    check('lifecycle:hero-paused-while-chat-active', heroWhileChat.welcomeHidden === true && heroWhileChat.offscreen === true
      && heroWhileChat.animationPlayState === 'paused' && heroWhileChat.body?.animationPlayState === 'paused' && heroWhileChat.layers.eyes?.animationPlayState === 'paused', {
      welcomeHidden: heroWhileChat.welcomeHidden, offscreen: heroWhileChat.offscreen, wrapper: heroWhileChat.animationPlayState, body: heroWhileChat.body?.animationPlayState, eyes: heroWhileChat.layers.eyes?.animationPlayState,
    });
    await evaluate(cdp, `[...document.querySelectorAll('.ddw-mini-avatar')].at(-1).click()`);
    await sleep(90);
    const pausedChat = await avatarMetrics(cdp);
    const pausedActive = pausedChat.latestAvatar;
    check('lifecycle:active-character-click-pauses', pausedChat.root?.motionPaused === true && pausedChat.motionToggleCount === 0
      && pausedActive?.ariaPressed === 'true' && pausedActive?.ariaLabel === en.motionResume
      && pausedActive?.body?.animationPlayState === 'paused' && pausedActive?.layers.eyes?.animationPlayState === 'paused'
      && pausedActive?.layers['mouth-wide']?.animationPlayState === 'paused', { root: pausedChat.root, avatar: { label: pausedActive?.ariaLabel, pressed: pausedActive?.ariaPressed, body: pausedActive?.body, eyes: pausedActive?.layers.eyes, wide: pausedActive?.layers['mouth-wide'] } });
    await evaluate(cdp, `[...document.querySelectorAll('.ddw-mini-avatar')].at(-1).click()`);
    await sleep(90);
    const resumedChat = await avatarMetrics(cdp);
    check('lifecycle:active-character-click-resumes', resumedChat.root?.motionPaused === false
      && resumedChat.latestAvatar?.ariaPressed === 'false' && resumedChat.latestAvatar?.ariaLabel === en.motionPause
      && resumedChat.latestAvatar?.body?.animationPlayState === 'running' && resumedChat.latestAvatar?.layers.eyes?.animationPlayState === 'running', resumedChat.latestAvatar);
    // Keyboard Space on the active avatar (span role=button) toggles pause.
    await evaluate(cdp, "document.querySelector('.ddw-mini-avatar--active')?.focus()");
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: ' ', code: 'Space', windowsVirtualKeyCode: 32, nativeVirtualKeyCode: 32 });
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: ' ', code: 'Space', windowsVirtualKeyCode: 32, nativeVirtualKeyCode: 32 });
    await sleep(90);
    const keyChat = await avatarMetrics(cdp);
    check('lifecycle:active-character-keyboard-pause', keyChat.root?.motionPaused === true && keyChat.latestAvatar?.ariaPressed === 'true' && keyChat.latestAvatar?.ariaLabel === en.motionResume, { root: keyChat.root, label: keyChat.latestAvatar?.ariaLabel, pressed: keyChat.latestAvatar?.ariaPressed });
    if (keyChat.root?.motionPaused) {
      await evaluate(cdp, `[...document.querySelectorAll('.ddw-mini-avatar')].at(-1).click()`);
      await sleep(80);
    }
    const chatReadyUnpaused = await avatarMetrics(cdp);
    check('lifecycle:active-character-unpaused-before-continue', chatReadyUnpaused.root?.motionPaused === false && chatReadyUnpaused.latestAvatar?.ariaPressed === 'false', { paused: chatReadyUnpaused.root?.motionPaused, pressed: chatReadyUnpaused.latestAvatar?.ariaPressed });
    await evaluate(cdp, 'document.activeElement?.blur?.()');
    await sleep(60);

    // Offscreen active avatar pauses via IntersectionObserver when scrolled out.
    await evaluate(cdp, 'window.__ddwMiniDelayMs = 500;');
    await setViewport(cdp, 1280, 420);
    await evaluate(cdp, `[...document.querySelectorAll('.ddw-mini-avatar')].at(-1).scrollIntoView({ block: 'center' })`);
    await sleep(160);
    const visibleBeforeScroll = await avatarMetrics(cdp);
    await evaluate(cdp, 'window.scrollTo(0, 0)');
    await sleep(280);
    const offscreenMetrics = await avatarMetrics(cdp);
    check('lifecycle:offscreen-avatar-paused', visibleBeforeScroll.latestAvatar?.offscreen === false
      && offscreenMetrics.latestAvatar?.offscreen === true && offscreenMetrics.latestAvatar?.body?.animationPlayState === 'paused'
      && offscreenMetrics.latestAvatar?.layers.eyes?.animationPlayState === 'paused', { before: visibleBeforeScroll.latestAvatar?.offscreen, after: offscreenMetrics.latestAvatar?.offscreen, body: offscreenMetrics.latestAvatar?.body?.animationPlayState, eyes: offscreenMetrics.latestAvatar?.layers.eyes?.animationPlayState, rect: offscreenMetrics.latestAvatar?.rect, viewport: offscreenMetrics.viewport });
    await evaluate(cdp, `[...document.querySelectorAll('.ddw-mini-avatar')].at(-1).scrollIntoView({ block: 'center' })`);
    await sleep(280);
    const backVisible = await avatarMetrics(cdp);
    check('lifecycle:visible-avatar-resumes-after-scroll', backVisible.latestAvatar?.offscreen === false
      && backVisible.latestAvatar?.body?.animationPlayState === 'running' && backVisible.latestAvatar?.layers.eyes?.animationPlayState === 'running', { offscreen: backVisible.latestAvatar?.offscreen, body: backVisible.latestAvatar?.body?.animationPlayState, eyes: backVisible.latestAvatar?.layers.eyes?.animationPlayState });
    await setViewport(cdp, 1280, 900);
    await sleep(120);

    // Performance/resource checks.
    const reqStart = networkRequests.length;
    const callsStart = await evaluate(cdp, 'window.__ddwMiniSearchCalls');
    await sleep(650);
    const idleExtra = networkRequests.slice(reqStart).filter((r) => /\/api\/search|mini-warrior|assistant-64/.test(r.url));
    check('performance:no-avatar-requests-or-keepalive', idleExtra.length === 0 && (await evaluate(cdp, 'window.__ddwMiniSearchCalls')) === callsStart, { extra: idleExtra });
    const vitals = await evaluate(cdp, 'window.__ddwMiniVitals');
    const resourceCounts = await evaluate(cdp, `(() => {
      const names = performance.getEntriesByType('resource').map((r) => r.name);
      const count = (suffix) => names.filter((n) => n.endsWith(suffix)).length;
      return { core: count('/ui/avatar-core.js'), base: count('/ui/brand/mini-warrior-ai-512.png'), eyes: count('/ui/brand/mini-warrior-ai-eyes-sprite.png'), brows: count('/ui/brand/mini-warrior-ai-eyebrows-sprite.png'), mouth: count('/ui/brand/mini-warrior-ai-mouth-sprite.png') };
    })()`);
    check('performance:all-face-assets-loaded-once', resourceCounts.core === 1 && resourceCounts.base === 1 && resourceCounts.eyes === 1 && resourceCounts.brows === 1 && resourceCounts.mouth === 1, resourceCounts);
    check('performance:cls-with-avatar', typeof vitals?.cls === 'number' && vitals.cls <= 0.05, vitals);

    // ---- Second query: calm history avatar continues moving, phases differ, only one active/interactive ----
    await evaluate(cdp, 'window.__ddwMiniDelayMs = 500;');
    await fillAndSubmit(cdp, '.ddw-composer--followup .ddw-composer__input', 'NCT04906460');
    await waitFor(cdp, '!!document.querySelector(".ddw-msg--loading .ddw-mini-avatar")');
    const secondLoading = await avatarMetrics(cdp);
    const oldAv = secondLoading.avatars[0];
    const loadAv = secondLoading.latestAvatar;
    check('lifecycle:history-calm-while-new-processing', secondLoading.avatarCount === 2 && secondLoading.activeCount === 1 && secondLoading.calmCount === 1 && secondLoading.staticCount === 0
      && oldAv?.calm && !oldAv.static && !oldAv.active && oldAv.ariaHidden === 'true' && oldAv.role === null && oldAv.tabindex === null
      && /ddw-avatar-calm-float/.test(oldAv.body?.animationName || '') && /ddw-avatar-blink-calm/.test(oldAv.layers.eyes?.animationName || '')
      && loadAv?.state === 'processing' && loadAv.active && loadAv.role === 'button' && loadAv.dataPhase !== oldAv?.dataPhase, {
      old: { className: oldAv?.className, body: oldAv?.body?.animationName, eyes: oldAv?.layers.eyes?.animationName, ariaHidden: oldAv?.ariaHidden, role: oldAv?.role },
      loading: { state: loadAv?.state, phase: loadAv?.dataPhase },
    });
    await waitForReply(cdp, 1);
    await evaluate(cdp, `[...document.querySelectorAll('.ddw-mini-avatar')].at(-1)?.scrollIntoView({ block: 'center' })`);
    await waitFor(cdp, `(() => {
      const last = [...document.querySelectorAll('.ddw-mini-avatar')].at(-1);
      return last?.getAttribute('data-state') === 'idle' && last.classList.contains('ddw-mini-avatar--active');
    })()`, 10_000);
    const afterSecond = await avatarMetrics(cdp);
    const old1 = afterSecond.avatars[0];
    const cur2 = afterSecond.latestAvatar;
    const phasesDiffer = old1?.dataPhase !== cur2?.dataPhase && old1?.layers.eyes?.animationDelay !== cur2?.layers.eyes?.animationDelay;
    check('lifecycle:history-calm-and-unsynchronized', afterSecond.avatarCount === 2 && afterSecond.activeCount === 1 && afterSecond.calmCount === 1 && afterSecond.staticCount === 0
      && old1?.calm && !old1.static && !old1.active && old1.ariaHidden === 'true' && old1.role === null
      && /ddw-avatar-calm-float/.test(old1.body?.animationName || '') && /ddw-avatar-blink-calm/.test(old1.layers.eyes?.animationName || '')
      && /ddw-face-smile-wide-calm/.test(old1.layers['mouth-wide']?.animationName || '') && /ddw-face-brows-both-calm/.test(old1.layers['brows-both']?.animationName || '')
      && /ddw-avatar-idle/.test(cur2?.body?.animationName || '') && cur2?.role === 'button' && cur2?.tabindex === '0' && cur2?.ariaLabel === en.motionPause
      && phasesDiffer, {
      old: { phase: old1?.dataPhase, delay: old1?.layers.eyes?.animationDelay, body: old1?.body?.animationName, eyes: old1?.layers.eyes?.animationName, wide: old1?.layers['mouth-wide']?.animationName },
      current: { phase: cur2?.dataPhase, delay: cur2?.layers.eyes?.animationDelay, body: cur2?.body?.animationName, role: cur2?.role },
    });

    // ---- No results: gentle tilt one-shot + calm continuous idle (not static) ----
    await evaluate(cdp, 'window.__ddwMiniDelayMs = 250;');
    await fillAndSubmit(cdp, '.ddw-composer--followup .ddw-composer__input', 'weather tomorrow');
    await waitFor(cdp, '!!document.querySelector(".ddw-msg--loading .ddw-mini-avatar")');
    await waitForReply(cdp, 2);
    await waitFor(cdp, '!!document.querySelector(".ddw-mini-avatar[data-state=\\"no-results\\"]")', 12_000);
    const nrActive = await avatarMetrics(cdp);
    const nrAv = nrActive.latestAvatar;
    const nrOneShotOk = nrAv?.state === 'no-results' && nrAv.active && !nrAv.static && !nrAv.calm && nrAv.className.includes('ddw-mini-avatar--no-results')
      && nrAv.animationName === 'ddw-avatar-no-results' && nrAv.animationDuration === '0.9s' && nrActive.avatarCount === 3;
    check('states:no-results-gentle-tilt-oneshot', nrOneShotOk, { avatar: nrAv, count: nrActive.avatarCount });
    await evaluate(cdp, `[...document.querySelectorAll('.ddw-mini-avatar')].at(-1)?.scrollIntoView({ block: 'center' })`);
    await sleep(1200);
    const nrSettled = await avatarMetrics(cdp);
    const nrCur = nrSettled.latestAvatar;
    const nrLastText = await evaluate(cdp, `(() => {
      const assistant = [...document.querySelectorAll('.ddw-msg--assistant:not(.ddw-msg--loading):not(.ddw-msg--error)')].at(-1);
      return { text: assistant?.querySelector('.ddw-msg__intro')?.textContent?.trim() || '', cards: assistant?.querySelectorAll('.ddw-card').length || 0, suggestions: assistant?.querySelectorAll('.ddw-suggestion').length || 0 };
    })()`);
    check('states:no-results-continues-calm-motion', nrSettled.avatarCount === 3 && nrSettled.activeCount === 1 && nrSettled.calmCount === 2 && nrSettled.staticCount === 0
      && nrCur?.state === 'no-results' && nrCur.active && !nrCur.static && nrCur.role === 'button'
      && /ddw-avatar-calm-float/.test(nrCur.body?.animationName || '') && /ddw-avatar-blink-calm/.test(nrCur.layers.eyes?.animationName || '')
      && /ddw-face-smile-wide-calm/.test(nrCur.layers['mouth-wide']?.animationName || '')
      && nrLastText.text === en.assistantNoResults && nrLastText.cards === 0 && nrLastText.suggestions === 3, { avatar: nrCur, text: nrLastText, counts: { active: nrSettled.activeCount, calm: nrSettled.calmCount, static: nrSettled.staticCount } });
    screenshots.push(await writeArtifact('phase9-mini-warrior-v3-no-results.png', await capturePng(cdp, { fullPage: false })));

    // ---- Error + retry: error avatar static (no ongoing research), history calm, retry resumes active ----
    await evaluate(cdp, `(() => {
      window.__ddwMiniDelayMs = 0;
      window.__ddwFailOnce = true;
      window.fetch = (...args) => {
        if (window.__ddwFailOnce && String(args[0]).includes('/api/search')) { window.__ddwFailOnce = false; return Promise.reject(new TypeError('simulated network')); }
        return window.__ddwMiniOrigFetch(...args);
      };
    })()`);
    await fillAndSubmit(cdp, '.ddw-composer--followup .ddw-composer__input', 'exon 44 deletion');
    await waitFor(cdp, '!!document.querySelector(".ddw-msg--error .ddw-mini-avatar")');
    await sleep(120);
    const errorMetrics = await avatarMetrics(cdp);
    const errAv = errorMetrics.latestAvatar;
    const errUi = await evaluate(cdp, `(() => {
      const err = document.querySelector('.ddw-msg--error');
      return { role: err?.getAttribute('role') || '', title: err?.querySelector('.ddw-msg__title')?.textContent?.trim() || '', text: err?.querySelector('.ddw-msg__error-text')?.textContent?.trim() || '', retry: err?.querySelector('.ddw-retry')?.textContent?.trim() || '' };
    })()`);
    const errFaceStatic = LAYER_CLASSES.every((name) => errAv?.layers[name]?.animationName === 'none')
      && errAv?.layers.brows?.opacity === '1' && errAv?.layers.mouth?.opacity === '1'
      && ['eyes-gaze-left', 'eyes-gaze-right', 'eyes-squint', 'brows-both', 'brows-one', 'mouth-wide', 'mouth-thinking'].every((name) => errAv?.layers[name]?.opacity === '0');
    check('states:error-static-no-research-impression', errAv?.state === 'error' && errAv.static && !errAv.active && !errAv.calm
      && errAv.animationName === 'none' && errAv.body?.animationName === 'none' && errAv.layers.eyes?.animationName === 'none'
      && errAv.orbit?.display === 'none' && errFaceStatic && errAv.ariaHidden === 'true' && errAv.role === null
      && errorMetrics.activeCount === 0 && errorMetrics.calmCount === 3 && errorMetrics.staticCount === 1
      && errUi.role === 'alert' && errUi.title === en.errorTitle && errUi.text === en.errorNetwork && errUi.retry === en.retry, { avatar: errAv, ui: errUi, counts: { active: errorMetrics.activeCount, calm: errorMetrics.calmCount, static: errorMetrics.staticCount } });
    const beforeRetry = await assistantReplyCount(cdp);
    await evaluate(cdp, 'document.querySelector(".ddw-retry").click()');
    await waitFor(cdp, '!!document.querySelector(".ddw-msg--loading .ddw-mini-avatar[data-state=\\"processing\\"]")');
    const retryLoading = await avatarMetrics(cdp);
    check('lifecycle:retry-processing-and-history-calm', retryLoading.activeCount === 1 && retryLoading.latestAvatar?.state === 'processing'
      && retryLoading.latestAvatar?.active && retryLoading.avatars.slice(0, -1).every((a) => a.calm && !a.static && /ddw-avatar-calm-float/.test(a.body?.animationName || '')), retryLoading.latestAvatar);
    await waitForReply(cdp, beforeRetry);
    await evaluate(cdp, `[...document.querySelectorAll('.ddw-mini-avatar')].at(-1)?.scrollIntoView({ block: 'center' })`);
    await waitFor(cdp, `(() => { const last = [...document.querySelectorAll('.ddw-mini-avatar')].at(-1); return last?.getAttribute('data-state') === 'idle' && last.classList.contains('ddw-mini-avatar--active'); })()`, 10_000);

    // ---- Disabled (kill switch) static ----
    await evaluate(cdp, `(() => {
      window.__ddwRealFetch2 = window.fetch;
      window.fetch = (...args) => {
        if (String(args[0]).includes('/api/search')) return Promise.resolve(new Response(JSON.stringify({ status: 'error', error: 'service_disabled' }), { status: 503, headers: { 'Content-Type': 'application/json', 'Retry-After': '60' } }));
        return window.__ddwRealFetch2(...args);
      };
    })()`);
    await fillAndSubmit(cdp, '.ddw-composer--followup .ddw-composer__input', 'NCT04626674');
    await waitFor(cdp, '!!document.querySelector(".ddw-msg--error .ddw-mini-avatar[data-state=\\"disabled\\"]")');
    await sleep(120);
    const disabledMetrics = await avatarMetrics(cdp);
    const dAv = disabledMetrics.latestAvatar;
    const disabledText = await evaluate(cdp, 'document.querySelector(".ddw-msg--error .ddw-msg__error-text")?.textContent?.trim() || ""');
    check('states:disabled-static', dAv?.state === 'disabled' && dAv.static && !dAv.active && !dAv.calm
      && dAv.animationName === 'none' && dAv.body?.animationName === 'none' && dAv.layers.eyes?.animationName === 'none'
      && dAv.orbit?.display === 'none' && disabledMetrics.activeCount === 0 && disabledText === en.errorServer, { avatar: dAv, text: disabledText });
    await evaluate(cdp, 'window.fetch = window.__ddwRealFetch2;');
    const beforeDisabledRetry = await assistantReplyCount(cdp);
    await evaluate(cdp, 'document.querySelector(".ddw-retry").click()');
    await waitFor(cdp, '!!document.querySelector(".ddw-msg--loading .ddw-mini-avatar[data-state=\\"processing\\"]")');
    await waitForReply(cdp, beforeDisabledRetry);
    await evaluate(cdp, `[...document.querySelectorAll('.ddw-mini-avatar')].at(-1)?.scrollIntoView({ block: 'center' })`);
    await waitFor(cdp, `(() => { const last = [...document.querySelectorAll('.ddw-mini-avatar')].at(-1); return last?.getAttribute('data-state') === 'idle' && last.classList.contains('ddw-mini-avatar--active'); })()`, 10_000);

    // ---- Initializing / cold-start retry active state ----
    await evaluate(cdp, `(() => {
      window.__ddwRealFetch3 = window.fetch; window.__ddwInitCount = 0;
      window.fetch = (...args) => {
        if (String(args[0]).includes('/api/search')) {
          window.__ddwInitCount++;
          if (window.__ddwInitCount === 1) return new Promise((resolve) => setTimeout(() => resolve(new Response(JSON.stringify({ status: 'error', error: 'service_initializing' }), { status: 503, headers: { 'Content-Type': 'application/json', 'Retry-After': '1' } })), 80));
        }
        return window.__ddwRealFetch3(...args);
      };
    })()`);
    await fillAndSubmit(cdp, '.ddw-composer--followup .ddw-composer__input', 'What is exon skipping?');
    await waitFor(cdp, '!!document.querySelector(".ddw-mini-avatar[data-state=\\"initializing\\"]")', 10_000);
    const initMetrics = await avatarMetrics(cdp);
    const iAv = initMetrics.latestAvatar;
    const prepText = await evaluate(cdp, `(() => { const a = document.querySelector('.ddw-msg--loading.ddw-msg--preparing'); return { exists: Boolean(a), state: a?.getAttribute('data-state') || '', text: a?.querySelector('.ddw-msg__loading .ddw-msg__text')?.textContent?.trim() || '' }; })()`);
    check('states:initializing-calm-face-and-retry', iAv?.state === 'initializing' && iAv.active && iAv.role === 'button'
      && iAv.className.includes('ddw-mini-avatar--initializing') && initMetrics.activeCount === 1
      && /ddw-avatar-init-glow/.test(iAv.glow?.animationName || '') && /ddw-avatar-orbit/.test(iAv.orbit?.animationName || '')
      && /ddw-avatar-blink-calm/.test(iAv.layers.eyes?.animationName || '') && /ddw-face-smile-wide-calm/.test(iAv.layers['mouth-wide']?.animationName || '')
      && prepText.exists && prepText.state === 'preparing' && prepText.text === en.assistantPreparing, { avatar: iAv, preparing: prepText });
    const beforeInitReply = await assistantReplyCount(cdp);
    await waitFor(cdp, '!!document.querySelector(".ddw-msg--loading .ddw-mini-avatar[data-state=\\"processing\\"]")', 10_000);
    await waitForReply(cdp, beforeInitReply);
    await evaluate(cdp, `[...document.querySelectorAll('.ddw-mini-avatar')].at(-1)?.scrollIntoView({ block: 'center' })`);
    await waitFor(cdp, `(() => { const last = [...document.querySelectorAll('.ddw-mini-avatar')].at(-1); return last?.getAttribute('data-state') === 'idle' && last.classList.contains('ddw-mini-avatar--active'); })()`, 10_000);
    check('states:initializing-auto-retry-recovers', (await evaluate(cdp, 'window.__ddwInitCount')) === 2 && (await avatarMetrics(cdp)).latestAvatar?.active === true, await evaluate(cdp, '({ initCount: window.__ddwInitCount })'));
    await evaluate(cdp, 'window.fetch = window.__ddwMiniOrigFetch; window.__ddwMiniDelayMs = 0;');

    // ---- New Conversation cancels active query/animation and ignores stale response ----
    await evaluate(cdp, `(() => {
      window.__ddwMiniDelayMs = 900;
      window.fetch = (...args) => {
        if (String(args[0]).includes('/api/search')) return new Promise((resolve, reject) => setTimeout(() => window.__ddwMiniOrigFetch(...args).then(resolve, reject), window.__ddwMiniDelayMs));
        return window.__ddwMiniOrigFetch(...args);
      };
    })()`);
    await fillAndSubmit(cdp, '.ddw-composer--followup .ddw-composer__input', 'What is exon skipping?');
    await waitFor(cdp, '!!document.querySelector(".ddw-msg--loading .ddw-mini-avatar[data-state=\\"processing\\"]")');
    const cancelLoading = await avatarMetrics(cdp);
    check('lifecycle:cancel-processing-active', cancelLoading.activeCount === 1 && cancelLoading.latestAvatar?.state === 'processing' && cancelLoading.latestAvatar?.active, cancelLoading.latestAvatar);
    await evaluate(cdp, 'document.querySelector(".ddw-new-conversation").click()');
    await waitFor(cdp, 'document.querySelector(".ddw-welcome").hidden === false && document.querySelector(".ddw-conversation").hidden === true');
    await sleep(1150);
    const afterCancel = await evaluate(cdp, `({
      welcomeHidden: document.querySelector('.ddw-welcome').hidden,
      conversationHidden: document.querySelector('.ddw-conversation').hidden,
      logChildren: document.querySelector('.ddw-conversation__log').children.length,
      avatarCount: document.querySelectorAll('.ddw-mini-avatar').length,
      hero: document.querySelector('.ddw-hero-avatar')?.getAttribute('data-motion-offscreen'),
      heroPressed: document.querySelector('.ddw-hero-avatar')?.getAttribute('aria-pressed'),
      busy: document.querySelector('.ddw-root').hasAttribute('aria-busy'),
      url: location.pathname + location.search + location.hash,
      animationsOnAvatars: document.getAnimations().filter((a) => a.effect?.target?.closest?.('.ddw-mini-avatar')).length,
      motionToggles: document.querySelectorAll('.ddw-motion-toggle').length,
    })`);
    check('lifecycle:new-conversation-cancels-and-stale-ignored', afterCancel.welcomeHidden === false && afterCancel.conversationHidden === true
      && afterCancel.logChildren === 0 && afterCancel.avatarCount === 0 && afterCancel.busy === false && afterCancel.url === '/'
      && afterCancel.animationsOnAvatars === 0 && afterCancel.hero === null && afterCancel.motionToggles === 0, afterCancel);
    await evaluate(cdp, 'window.fetch = window.__ddwMiniOrigFetch; window.__ddwMiniDelayMs = 0;');

    // ---- Fallback: blocked 512 image uses assistant-64, hides all face layers + orbit ----
    await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });
    await cdp.send('Network.setBlockedURLs', { urls: ['*mini-warrior-ai-512.png'] });
    await navigate(cdp, `${baseUrl}/`);
    await waitHydrated(cdp);
    await fillAndSubmit(cdp, '.ddw-composer--welcome .ddw-composer__input', en.topics.understand.query);
    await waitForReply(cdp, 0);
    await waitFor(cdp, `(() => { const av = document.querySelector('.ddw-mini-avatar'); const img = av?.querySelector('.ddw-mini-avatar__image'); return av?.classList.contains('ddw-mini-avatar--fallback') && av?.getAttribute('data-state') === 'idle' && av?.classList.contains('ddw-mini-avatar--active') && img?.complete && img?.naturalWidth > 0; })()`, 10_000);
    await sleep(100);
    const fb = await avatarMetrics(cdp);
    const fbAv = fb.latestAvatar;
    check('fallback:image-error-uses-static-face-layers-hidden', fbAv?.fallback && fbAv.className.includes('ddw-mini-avatar--fallback')
      && fbAv.image?.src.endsWith(AVATAR_FALLBACK_PATH) && fbAv.image?.naturalWidth === 64
      && fbAv.state === 'idle' && fbAv.active && LAYER_CLASSES.every((name) => fbAv.layers[name]?.display === 'none')
      && fbAv.orbit?.display === 'none' && fb.avatarCount === 1, { src: fbAv?.image?.src, naturalWidth: fbAv?.image?.naturalWidth, layers: Object.fromEntries(LAYER_CLASSES.map((n) => [n, fbAv?.layers[n]?.display])), orbit: fbAv?.orbit?.display });
    await evaluate(cdp, `document.querySelector('.ddw-msg--assistant:not(.ddw-msg--loading):not(.ddw-msg--error)')?.scrollIntoView({ block: 'center' })`);
    await sleep(80);
    screenshots.push(await writeArtifact('phase9-mini-warrior-v3-fallback.png', await capturePng(cdp, { fullPage: false })));
    await cdp.send('Network.setBlockedURLs', { urls: [] });
    await cdp.send('Network.setCacheDisabled', { cacheDisabled: false });

    // ---- Reduced motion conversation ----
    await setReducedMotion(cdp, true);
    await navigate(cdp, `${baseUrl}/`);
    await waitHydrated(cdp);
    await fillAndSubmit(cdp, '.ddw-composer--welcome .ddw-composer__input', en.topics.understand.query);
    await waitForReply(cdp, 0);
    await evaluate(cdp, `[...document.querySelectorAll('.ddw-mini-avatar')].at(-1)?.scrollIntoView({ block: 'center' })`);
    await waitFor(cdp, `(() => { const last = [...document.querySelectorAll('.ddw-mini-avatar')].at(-1); return last?.getAttribute('data-state') === 'idle' && last.classList.contains('ddw-mini-avatar--active'); })()`, 10_000);
    const reducedChat = await avatarMetrics(cdp);
    const reducedAv = reducedChat.latestAvatar;
    const reducedFaceOk = LAYER_CLASSES.every((name) => reducedAv?.layers[name]?.animationName === 'none')
      && reducedAv?.layers.eyes?.backgroundPositionX === '0%'
      && reducedAv?.layers.brows?.opacity === '1' && reducedAv?.layers.mouth?.opacity === '1'
      && ['eyes-gaze-left', 'eyes-gaze-right', 'eyes-squint', 'brows-both', 'brows-one', 'mouth-wide', 'mouth-thinking'].every((name) => reducedAv?.layers[name]?.opacity === '0');
    const reducedText = await evaluate(cdp, `(() => { const a = document.querySelector('.ddw-msg--assistant:not(.ddw-msg--loading):not(.ddw-msg--error)'); return { text: a?.querySelector('.ddw-msg__intro')?.textContent?.trim() || '', cards: a?.querySelectorAll('.ddw-card').length || 0 }; })()`);
    check('reduced-motion:conversation-static-normal-face', reducedAv?.state === 'idle' && reducedAv.active && reducedAv.animationName === 'none'
      && reducedAv.body?.animationName === 'none' && reducedAv.image?.animationName === 'none' && reducedAv.glow?.animationName === 'none' && reducedAv.orbit?.display === 'none'
      && reducedFaceOk && reducedChat.motionToggleCount === 0 && reducedText.text.length > 0 && reducedText.cards >= 1, { avatar: reducedAv, text: reducedText });
    await setReducedMotion(cdp, false);

    // ---- Responsive conversation sizes / dark theme ----
    await navigate(cdp, `${baseUrl}/`);
    await waitHydrated(cdp);
    await evaluate(cdp, "localStorage.setItem('ddw-theme', 'light')");
    await navigate(cdp, `${baseUrl}/`);
    await waitHydrated(cdp);
    await fillAndSubmit(cdp, '.ddw-composer--welcome .ddw-composer__input', en.topics.understand.query);
    await waitForReply(cdp, 0);
    await evaluate(cdp, `[...document.querySelectorAll('.ddw-mini-avatar')].at(-1)?.scrollIntoView({ block: 'center' })`);
    await waitFor(cdp, `(() => { const last = [...document.querySelectorAll('.ddw-mini-avatar')].at(-1); return last?.getAttribute('data-state') === 'idle' && last.classList.contains('ddw-mini-avatar--active'); })()`, 10_000);
    for (const width of WIDTHS) {
      await setViewport(cdp, width, width <= 480 ? 844 : 900);
      await sleep(160);
      const m = await avatarMetrics(cdp);
      const av = m.latestAvatar;
      const expected = width <= 680 ? 40 : width <= 1024 ? 44 : 48;
      const sizeOk = Math.abs(Number.parseFloat(av?.width || 0) - expected) <= 0.6 && Math.abs(Number.parseFloat(av?.height || 0) - expected) <= 0.6;
      const layoutOk = m.viewport.scrollWidth <= m.viewport.width + 1 && av?.rect && av.rect.left >= -1 && av.rect.right <= m.viewport.width + 1
        && av.image?.complete && av.image?.naturalWidth === 512 && av.image?.objectFit === 'contain'
        && av.borderRadius === '0px' && av.backgroundColor === 'rgba(0, 0, 0, 0)' && av.boxShadow === 'none'
        && av.role === 'button' && av.body?.animationName.includes('ddw-avatar-idle');
      report.responsive[width] = { ok: sizeOk && layoutOk, expected, actual: { width: av?.width, height: av?.height }, scrollWidth: m.viewport.scrollWidth, viewport: m.viewport.width };
      check(`responsive:${width}`, sizeOk && layoutOk, report.responsive[width]);
      if (width === 375) {
        await evaluate(cdp, `[...document.querySelectorAll('.ddw-mini-avatar')].at(-1)?.scrollIntoView({ block: 'center' })`);
        await sleep(100);
        screenshots.push(await writeArtifact('phase9-mini-warrior-v3-mobile.png', await capturePng(cdp, { fullPage: false })));
      }
    }
    const darkReqStart = networkRequests.length;
    await evaluate(cdp, "document.querySelector('.ddw-theme-switch').click()");
    await waitFor(cdp, 'document.querySelector(".ddw-root")?.getAttribute("data-theme") === "dark"', 4000);
    await sleep(150);
    const darkMetrics = await avatarMetrics(cdp);
    const darkReq = networkRequests.slice(darkReqStart).filter((r) => /mini-warrior|avatar-core|api\/search/.test(r.url));
    const darkOk = darkMetrics.root?.theme === 'dark' && darkMetrics.latestAvatar?.image?.complete && darkMetrics.latestAvatar?.image?.naturalWidth === 512 && darkReq.length === 0;
    report.themes.dark = { ok: darkOk, theme: darkMetrics.root?.theme, extraRequests: darkReq };
    check('themes:dark-switch-no-refetch', darkOk, report.themes.dark);
    await setViewport(cdp, 1280, 900);
    await sleep(140);
    screenshots.push(await writeArtifact('phase9-mini-warrior-v3-dark.png', await capturePng(cdp, { fullPage: true })));
    await evaluate(cdp, "document.querySelector('.ddw-theme-switch').click()");
    await waitFor(cdp, 'document.querySelector(".ddw-root")?.getAttribute("data-theme") === "light"', 4000);
    await sleep(120);

    // ---- 10 locales: hero + active conversation interactive/expressive, RTL, localized labels ----
    for (const locale of SUPPORTED_LOCALES) {
      const messages = localeData[locale];
      await navigate(cdp, `${baseUrl}${LOCALE_ROUTES[locale]}`);
      await waitHydrated(cdp);
      await waitFor(cdp, '(() => { const img = document.querySelector(".ddw-hero-avatar .ddw-mini-avatar__image"); return Boolean(img && img.complete && img.naturalWidth === 512); })()', 10_000);
      const hm = await heroMetrics(cdp);
      const rtl = locale === 'ar';
      const heroOk = hm.exists && hm.tagName === 'BUTTON' && hm.root?.lang === messages.htmlLang && hm.root?.dir === messages.dir
        && hm.titleText === messages.welcomeTitle && Number.parseFloat(hm.width) === 96 && hm.height === '96px'
        && hm.ariaLabel === messages.motionPause && hm.ariaPressed === 'false' && hm.motionToggleCount === 0
        && hm.layers['mouth-wide']?.exists && hm.layers['brows-both']?.exists && hm.layers.eyes?.exists
        && hm.titleRect && hm.rect && (rtl ? hm.rect.left >= hm.titleRect.right - 1 : hm.rect.right <= hm.titleRect.left + 1)
        && Math.abs(hm.rect.centerY - hm.titleRect.centerY) <= 8.5 && Math.abs(hm.heroRowRect.centerX - hm.welcomeRect.centerX) <= 2.5
        && hm.viewport.scrollWidth <= hm.viewport.width + 1;
      check(`locale:${locale}:hero-button-expressive`, heroOk, { lang: hm.root?.lang, dir: hm.root?.dir, width: hm.width, title: hm.titleText, ariaLabel: hm.ariaLabel });
      await evaluate(cdp, installAvatarTraceScript());
      const before = await assistantReplyCount(cdp);
      await sleep(1050);
      await fillAndSubmit(cdp, '.ddw-composer--welcome .ddw-composer__input', messages.topics.understand.query);
      await waitForReply(cdp, before);
      await evaluate(cdp, `[...document.querySelectorAll('.ddw-mini-avatar')].at(-1)?.scrollIntoView({ block: 'center' })`);
      await waitFor(cdp, `(() => { const last = [...document.querySelectorAll('.ddw-mini-avatar')].at(-1); return last?.getAttribute('data-state') === 'idle' && last.classList.contains('ddw-mini-avatar--active'); })()`, 12_000);
      const metrics = await avatarMetrics(cdp);
      const av = metrics.latestAvatar;
      const placementOk = rtl ? av?.bubbleRect && av.rect.left > av.bubbleRect.left && av.rect.left >= av.bubbleRect.right - 1 : av?.bubbleRect && av.rect.right <= av.bubbleRect.left + 1;
      const ok = metrics.root?.lang === messages.htmlLang && metrics.root?.dir === messages.dir && metrics.htmlDir === (rtl ? 'rtl' : 'ltr')
        && metrics.avatarCount === 1 && metrics.activeCount === 1 && metrics.calmCount === 0 && metrics.staticCount === 0 && metrics.motionToggleCount === 0
        && av?.state === 'idle' && av.active && !av.static && av.role === 'button' && av.tabindex === '0'
        && av.ariaLabel === messages.motionPause && av.ariaPressed === 'false'
        && Number.parseFloat(av.width) === 48 && av.image?.complete && av.image?.naturalWidth === 512 && av.image?.objectFit === 'contain'
        && /ddw-avatar-idle/.test(av.body?.animationName || '')
        && /ddw-face-smile-wide/.test(av.layers['mouth-wide']?.animationName || '')
        && /ddw-face-brows-both/.test(av.layers['brows-both']?.animationName || '')
        && /ddw-face-squint/.test(av.layers['eyes-squint']?.animationName || '')
        && placementOk && metrics.viewport.scrollWidth <= metrics.viewport.width + 1
        && metrics.roleLabels.length === 1 && metrics.roleLabels[0] === messages.assistantMessageLabel
        && metrics.faviconHref === '/ui/brand/favicon-32.png' && metrics.logoHref === '/ui/brand/dmdwarrior-logo-light.png'
        && !/\b(assistantMessageLabel|assistantLoading|assistantNoResults|answerLead|motionPause|motionResume)\b/.test(metrics.visibleText);
      report.locales[locale] = { ok, dir: metrics.root?.dir, lang: metrics.root?.lang, state: av?.state, width: av?.width, placementOk };
      check(`locale:${locale}:conversation-expressive`, ok, report.locales[locale]);
      if (locale === 'tr') screenshots.push(await writeArtifact('phase9-mini-warrior-v3-light.png', await capturePng(cdp, { fullPage: true })));
      if (locale === 'ar') screenshots.push(await writeArtifact('phase9-mini-warrior-v3-ar-rtl.png', await capturePng(cdp, { fullPage: true })));
    }

    // ---- Chinese long follow-up at mobile width: history calm + active expressive, no overflow ----
    await setViewport(cdp, 320, 844);
    await setScheme(cdp, 'light');
    await navigate(cdp, `${baseUrl}/zh`);
    await waitHydrated(cdp);
    const zh = localeData.zh;
    await fillAndSubmit(cdp, '.ddw-composer--welcome .ddw-composer__input', zh.topics.understand.query);
    await waitForReply(cdp, 0);
    const zhBefore2 = await assistantReplyCount(cdp);
    await fillAndSubmit(cdp, '.ddw-composer--followup .ddw-composer__input', '那外显子44呢？');
    await waitForReply(cdp, zhBefore2);
    await evaluate(cdp, `[...document.querySelectorAll('.ddw-mini-avatar')].at(-1)?.scrollIntoView({ block: 'center' })`);
    await waitFor(cdp, `(() => { const last = [...document.querySelectorAll('.ddw-mini-avatar')].at(-1); return last?.getAttribute('data-state') === 'idle' && last.classList.contains('ddw-mini-avatar--active'); })()`, 12_000);
    const zhMetrics = await avatarMetrics(cdp);
    const zhOk = zhMetrics.avatarCount >= 2 && zhMetrics.activeCount === 1 && zhMetrics.calmCount === zhMetrics.avatarCount - 1 && zhMetrics.staticCount === 0
      && zhMetrics.motionToggleCount === 0 && zhMetrics.viewport.scrollWidth <= zhMetrics.viewport.width + 1
      && Number.parseFloat(zhMetrics.latestAvatar?.width) === 40 && zhMetrics.latestAvatar?.image?.complete && zhMetrics.latestAvatar?.image?.naturalWidth === 512
      && zhMetrics.avatars.slice(0, -1).every((a) => a.calm && /ddw-avatar-calm-float/.test(a.body?.animationName || '') && /ddw-avatar-blink-calm/.test(a.layers.eyes?.animationName || ''))
      && zhMetrics.latestAvatar?.dataPhase !== zhMetrics.avatars[0]?.dataPhase;
    check('locale:zh:mobile-calm-history-active-current', zhOk, { count: zhMetrics.avatarCount, active: zhMetrics.activeCount, calm: zhMetrics.calmCount, static: zhMetrics.staticCount, scrollWidth: zhMetrics.viewport.scrollWidth, viewport: zhMetrics.viewport.width, width: zhMetrics.latestAvatar?.width });
    screenshots.push(await writeArtifact('phase9-mini-warrior-v3-zh-mobile.png', await capturePng(cdp, { fullPage: true })));

    check('runtime:no-page-exceptions', pageExceptions.length === 0, pageExceptions.slice(0, 5));
    check('runtime:no-csp-errors', cssErrors.length === 0, cssErrors.slice(0, 5));
    check('runtime:no-raw-locale-keys', !/\b(assistantMessageLabel|assistantLoading|assistantPreparing|assistantNoResults|errorNetwork|errorServer)\b/.test((await avatarMetrics(cdp)).visibleText), null);
    report.performance = { vitalsAfterFirst: vitals, resources: resourceCounts, networkRequests: networkRequests.length };
  } finally {
    if (cdp) { try { cdp.close(); } catch { /* ignore */ } }
    try { chrome.kill(); } catch { /* ignore */ }
    await new Promise((resolve) => server.close(resolve));
    await sleep(250);
    await rm(profileDir, { recursive: true, force: true }).catch(() => {});
  }
  const checksByGroup = {};
  for (const c of checks) { const g = (checksByGroup[c.name.split(':')[0]] ??= { total: 0, passed: 0, failed: 0 }); g.total++; if (c.ok) g.passed++; else g.failed++; }
  report.generatedAt = new Date().toISOString();
  report.checksByGroup = checksByGroup;
  report.summary = { checks: checks.length, passed: checks.filter((c) => c.ok).length, failed: failures.length, allPass: failures.length === 0 };
  report.failures = failures;
  await writeFile(path.join(ARTIFACTS, 'phase9-mini-warrior.json'), JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify({ summary: report.summary, checksByGroup: report.checksByGroup, asset: report.asset, failed: failures.slice(0, 20), screenshots: screenshots.map((s) => s.path), performance: report.performance }, null, 2));
  if (failures.length > 0) process.exitCode = 1;
}
main().catch((err) => { console.error(err); process.exitCode = 1; });
