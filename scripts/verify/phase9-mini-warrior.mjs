#!/usr/bin/env node
/**
 * Phase 9 Mini Warrior AI avatar audit.
 *
 * Browser-dependent (Chrome/Edge DevTools Protocol, no extra dependency).
 * Verifies the Mini Warrior AI conversation avatar asset, real application
 * states, lifecycle/cancellation, image fallback, reduced motion, 10 locales,
 * Arabic RTL, responsive sizing, themes, accessibility, CLS/overflow and
 * captures before/after visual deliverables.
 *
 * Writes docs/phases/artifacts/phase9-mini-warrior.json and screenshots.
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
  AVATAR_FALLBACK_PATH,
  AVATAR_STATES,
} from '../../web/ui/avatar-core.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const ARTIFACTS = path.join(ROOT, 'docs', 'phases', 'artifacts');
const WIDTHS = [320, 375, 768, 1280, 1920];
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

async function waitFor(cdp, expression, timeoutMs = 25_000) {
  const started = Date.now();
  let lastError = null;
  while (Date.now() - started < timeoutMs) {
    try {
      const value = await evaluate(cdp, expression);
      if (value) return value;
    } catch (err) {
      lastError = err;
    }
    await sleep(60);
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
  await sleep(90);
}

async function setScheme(cdp, scheme) {
  await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }] });
  await sleep(60);
}

async function setReducedMotion(cdp, enabled) {
  const features = [{ name: 'prefers-color-scheme', value: 'light' }];
  if (enabled) features.push({ name: 'prefers-reduced-motion', value: 'reduce' });
  await cdp.send('Emulation.setEmulatedMedia', { features });
  await sleep(60);
}

async function setStoredTheme(cdp, baseUrl, theme) {
  await setScheme(cdp, theme);
  await navigate(cdp, `${baseUrl}/`);
  await evaluate(cdp, `localStorage.setItem('ddw-theme', ${JSON.stringify(theme)})`);
}

async function fillAndSubmit(cdp, selector, value) {
  await evaluate(cdp, `(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    el.value = ${JSON.stringify(value)};
    el.dispatchEvent(new Event('input', { bubbles: true }));
    const form = el.closest('form');
    if (form) form.requestSubmit();
  })()`);
}

async function assistantReplyCount(cdp) {
  return evaluate(cdp, `document.querySelectorAll('.ddw-msg--assistant:not(.ddw-msg--loading):not(.ddw-msg--error)').length`);
}

async function waitForReply(cdp, beforeCount, timeoutMs = 20_000) {
  await waitFor(cdp, `(() => {
    const count = document.querySelectorAll('.ddw-msg--assistant:not(.ddw-msg--loading):not(.ddw-msg--error)').length;
    return count > ${Number(beforeCount)} && !document.querySelector('.ddw-root')?.hasAttribute('aria-busy');
  })()`, timeoutMs);
}

async function capturePng(cdp, { fullPage = false, selector = null } = {}) {
  const params = { format: 'png' };
  if (selector) {
    const rect = await evaluate(cdp, `(() => {
      const el = document.querySelector(${JSON.stringify(selector)});
      if (!el) return null;
      el.scrollIntoView({ block: 'center' });
      const r = el.getBoundingClientRect();
      return { x: r.left + window.scrollX, y: r.top + window.scrollY, width: r.width, height: r.height };
    })()`);
    if (!rect) throw new Error(`selector not found: ${selector}`);
    await sleep(100);
    params.captureBeyondViewport = true;
    params.clip = {
      x: Math.max(0, rect.x - 8),
      y: Math.max(0, rect.y - 8),
      width: Math.min(3000, rect.width + 16),
      height: Math.min(5000, rect.height + 16),
      scale: 1,
    };
  } else if (fullPage) {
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

async function avatarMetrics(cdp, selector = null) {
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
      const body = q('.ddw-mini-avatar__body', el);
      const eyes = q('.ddw-mini-avatar__eyes', el);
      const bubble = el.closest('.ddw-msg')?.querySelector('.ddw-msg__bubble');
      const cs = getComputedStyle(el);
      const is = image ? getComputedStyle(image) : null;
      const gs = glow ? getComputedStyle(glow) : null;
      const os = orbit ? getComputedStyle(orbit) : null;
      const bs = body ? getComputedStyle(body) : null;
      const es = eyes ? getComputedStyle(eyes) : null;
      let alpha = null;
      if (image && image.complete && image.naturalWidth > 0) {
        try {
          const canvas = document.createElement('canvas');
          canvas.width = 16; canvas.height = 16;
          const ctx = canvas.getContext('2d', { willReadFrequently: true });
          ctx.clearRect(0, 0, 16, 16);
          ctx.drawImage(image, 0, 0, 16, 16);
          const pixels = ctx.getImageData(0, 0, 16, 16).data;
          alpha = {
            corner: [pixels[3], pixels[(15) * 4 + 3], pixels[15 * 16 * 4 + 3], pixels[(15 * 16 + 15) * 4 + 3]],
            center: pixels[(8 * 16 + 8) * 4 + 3],
          };
        } catch { alpha = null; }
      }
      return {
        state: el.getAttribute('data-state'),
        className: el.className,
        active: el.classList.contains('ddw-mini-avatar--active'),
        static: el.classList.contains('ddw-mini-avatar--static'),
        fallback: el.classList.contains('ddw-mini-avatar--fallback'),
        ariaHidden: el.getAttribute('aria-hidden'),
        rect: rect(el),
        bubbleRect: rect(bubble),
        width: cs.width, height: cs.height, display: cs.display,
        borderRadius: cs.borderRadius, backgroundColor: cs.backgroundColor, boxShadow: cs.boxShadow, borderTopWidth: cs.borderTopWidth,
        animationName: cs.animationName, animationDuration: cs.animationDuration, animationPlayState: cs.animationPlayState,
        offscreen: el.getAttribute('data-motion-offscreen') === 'true',
        body: body ? {
          exists: true, animationName: bs.animationName, animationDuration: bs.animationDuration,
          animationPlayState: bs.animationPlayState, transform: bs.transform,
        } : null,
        eyes: eyes ? {
          exists: true, animationName: es.animationName, animationDuration: es.animationDuration,
          animationPlayState: es.animationPlayState, backgroundImage: es.backgroundImage,
          backgroundSize: es.backgroundSize, backgroundPositionX: es.backgroundPositionX, display: es.display,
        } : null,
        image: image ? {
          srcAttr: image.getAttribute('src'), src: image.src,
          alt: image.alt, width: image.width, height: image.height, naturalWidth: image.naturalWidth, naturalHeight: image.naturalHeight,
          complete: image.complete, objectFit: is.objectFit, borderRadius: is.borderRadius, animationName: is.animationName,
          alpha,
        } : null,
        glow: glow ? { exists: true, opacity: gs.opacity, animationName: gs.animationName, animationPlayState: gs.animationPlayState } : null,
        orbit: orbit ? { exists: true, opacity: os.opacity, animationName: os.animationName, display: os.display, animationPlayState: os.animationPlayState, borderColor: os.borderColor, boxShadow: os.boxShadow } : null,
      };
    };
    const card = q(${JSON.stringify(selector || '.ddw-root')});
    return {
      viewport: { width: window.innerWidth, height: window.innerHeight, scrollWidth: document.documentElement.scrollWidth, bodyScrollWidth: document.body.scrollWidth },
      root: root ? { theme: root.getAttribute('data-theme'), dir: root.getAttribute('dir'), lang: root.getAttribute('lang'), busy: root.getAttribute('aria-busy'), motionPaused: root.classList.contains('ddw-motion-paused') } : null,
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
      full: Boolean(card),
    };
  })()`);
}

async function heroMetrics(cdp) {
  return evaluate(cdp, `(() => {
    const q = (s, root = document) => root.querySelector(s);
    const rect = (el) => {
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { left: r.left + window.scrollX, right: r.right + window.scrollX, top: r.top + window.scrollY, bottom: r.bottom + window.scrollY, width: r.width, height: r.height, centerX: r.left + window.scrollX + r.width / 2, centerY: r.top + window.scrollY + r.height / 2 };
    };
    const root = q('.ddw-root');
    const hero = q('.ddw-hero-avatar');
    const welcome = q('.ddw-welcome');
    const title = q('.ddw-welcome__title');
    const welcomeHero = q('.ddw-welcome__hero');
    const heroRect = rect(hero);
    const titleRect = rect(title);
    const welcomeRect = rect(welcome);
    const heroRowRect = rect(welcomeHero);
    if (!hero) return {
      exists: false,
      welcomeHidden: welcome?.hidden ?? null,
      conversationAvatars: document.querySelectorAll('.ddw-mini-avatar').length,
      titleRect, welcomeRect, heroRowRect,
      viewport: { width: window.innerWidth, height: window.innerHeight, scrollWidth: document.documentElement.scrollWidth },
    };
    const body = q('.ddw-mini-avatar__body', hero);
    const image = q('.ddw-mini-avatar__image', hero);
    const glow = q('.ddw-mini-avatar__glow', hero);
    const orbit = q('.ddw-mini-avatar__orbit', hero);
    const eyes = q('.ddw-mini-avatar__eyes', hero);
    const cs = getComputedStyle(hero);
    const bs = body ? getComputedStyle(body) : null;
    const is = image ? getComputedStyle(image) : null;
    const gs = glow ? getComputedStyle(glow) : null;
    const os = orbit ? getComputedStyle(orbit) : null;
    const es = eyes ? getComputedStyle(eyes) : null;
    const ga = glow ? getComputedStyle(glow, '::after') : null;
    const btn = q('.ddw-motion-toggle--welcome');
    const toolbarBtn = q('.ddw-motion-toggle--toolbar');
    const readToggle = (b) => b ? {
      exists: true, text: b.textContent.trim(), ariaLabel: b.getAttribute('aria-label'), title: b.getAttribute('title'),
      pressed: b.getAttribute('aria-pressed'), display: getComputedStyle(b).display, rect: rect(b),
    } : null;
    return {
      exists: true,
      welcomeHidden: welcome?.hidden ?? null,
      conversationAvatars: document.querySelectorAll('.ddw-mini-avatar').length,
      rect: heroRect,
      titleRect,
      titleText: title?.textContent?.trim() || '',
      welcomeRect,
      heroRowRect,
      root: root ? { dir: root.getAttribute('dir'), lang: root.getAttribute('lang'), theme: root.getAttribute('data-theme'), motionPaused: root.classList.contains('ddw-motion-paused') } : null,
      viewport: { width: window.innerWidth, height: window.innerHeight, scrollWidth: document.documentElement.scrollWidth },
      className: hero.className,
      ariaHidden: hero.getAttribute('aria-hidden'),
      dataAvatar: hero.getAttribute('data-avatar'),
      width: cs.width, height: cs.height, display: cs.display,
      borderRadius: cs.borderRadius, backgroundColor: cs.backgroundColor, boxShadow: cs.boxShadow,
      animationName: cs.animationName, animationDuration: cs.animationDuration, animationPlayState: cs.animationPlayState,
      offscreen: hero.getAttribute('data-motion-offscreen') === 'true',
      fallback: hero.classList.contains('ddw-hero-avatar--fallback'),
      unavailable: hero.classList.contains('ddw-hero-avatar--unavailable'),
      body: body ? { animationName: bs.animationName, animationDuration: bs.animationDuration, animationPlayState: bs.animationPlayState, transform: bs.transform } : null,
      image: image ? {
        srcAttr: image.getAttribute('src'), src: image.src, alt: image.alt,
        width: image.width, height: image.height, naturalWidth: image.naturalWidth, naturalHeight: image.naturalHeight,
        complete: image.complete, objectFit: is.objectFit, animationName: is.animationName,
      } : null,
      glow: glow ? { exists: true, opacity: gs.opacity, animationName: gs.animationName, animationPlayState: gs.animationPlayState, afterAnimationName: ga?.animationName, afterOpacity: ga?.opacity } : null,
      orbit: orbit ? { exists: true, opacity: os.opacity, animationName: os.animationName, animationPlayState: os.animationPlayState, display: os.display } : null,
      eyes: eyes ? {
        exists: true, animationName: es.animationName, animationDuration: es.animationDuration,
        animationPlayState: es.animationPlayState, backgroundImage: es.backgroundImage,
        backgroundSize: es.backgroundSize, backgroundPositionX: es.backgroundPositionX, display: es.display,
      } : null,
      pauseButton: readToggle(btn),
      toolbarButton: readToggle(toolbarBtn),
    };
  })()`);
}

async function sampleBlinkFrames(cdp, selector) {
  return evaluate(cdp, `(() => {
    const eyes = document.querySelector(${JSON.stringify(selector)});
    if (!eyes) return { found: false, reason: 'no_eyes_layer' };
    const animations = eyes.getAnimations();
    const anim = animations.find((a) => a.animationName === 'ddw-avatar-blink');
    if (!anim) return { found: false, animations: animations.map((a) => a.animationName) };
    const previousTime = anim.currentTime;
    const wasRunning = anim.playState === 'running';
    anim.pause();
    const sample = (ms) => { anim.currentTime = ms; return getComputedStyle(eyes).backgroundPositionX; };
    const frames = {
      open1: sample(1000),
      half1: sample(2270),
      closed1: sample(2350),
      half2: sample(2410),
      open2: sample(2500),
      half2nd: sample(6960),
      closed2nd: sample(7040),
      half3rd: sample(11280),
      closed3rd: sample(11340),
      open3rd: sample(11460),
    };
    anim.currentTime = previousTime ?? 0;
    if (wasRunning) anim.play();
    const timing = anim.effect.getTiming();
    return {
      found: true, animationName: anim.animationName, duration: timing.duration,
      iterations: timing.iterations, frames,
    };
  })()`);
}

async function main() {
  const chromePath = await findChrome();
  if (!chromePath) throw new Error('Chrome/Edge not found. Set CHROME_PATH to run the Mini Warrior audit.');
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
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  const chromePort = await freePort();
  const profileDir = await mkdtemp(path.join(os.tmpdir(), 'ddw-mini-warrior-'));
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

  const screenshots = [];
  const checksByGroup = {};
  const pageExceptions = [];
  const cssErrors = [];
  const networkRequests = [];
  let cdp = null;
  const report = {
    generatedAt: new Date().toISOString(),
    browser: path.basename(chromePath),
    baseUrl,
    states: [...AVATAR_STATES],
    asset: {},
    checks,
    failures,
    screenshots,
    locales: {},
    responsive: {},
    themes: {},
    summary: null,
  };

  try {
    // ---- Static asset serving checks ----
    const assetFile = await readFile(path.join(ROOT, 'web', 'ui', 'brand', 'mini-warrior-ai-512.png'));
    const originalFile = await readFile(path.join(ROOT, 'docs', 'phases', 'artifacts', 'mini-warrior-ai-original.png'));
    const fallbackFile = await readFile(path.join(ROOT, 'web', 'ui', 'brand', 'assistant-64.png'));
    const eyesSpriteFile = await readFile(path.join(ROOT, 'web', 'ui', 'brand', 'mini-warrior-ai-eyes-sprite.png'));
    const assetRes = await fetch(`${baseUrl}${AVATAR_ASSET_PATH}`);
    const assetBuf = Buffer.from(await assetRes.arrayBuffer());
    const eyesSpriteRes = await fetch(`${baseUrl}${AVATAR_EYES_SPRITE_PATH}`);
    const eyesSpriteBuf = Buffer.from(await eyesSpriteRes.arrayBuffer());
    const fallbackRes = await fetch(`${baseUrl}${AVATAR_FALLBACK_PATH}`);
    const coreRes = await fetch(`${baseUrl}/ui/avatar-core.js`);
    const coreBuf = await coreRes.text();
    report.asset = {
      path: AVATAR_ASSET_PATH,
      eyesSpritePath: AVATAR_EYES_SPRITE_PATH,
      fallbackPath: AVATAR_FALLBACK_PATH,
      width: assetFile.readUInt32BE(16),
      height: assetFile.readUInt32BE(20),
      colorType: assetFile[25],
      bytes: assetFile.length,
      gzipBytes: gzipSync(assetFile).length,
      eyesSpriteWidth: eyesSpriteFile.readUInt32BE(16),
      eyesSpriteHeight: eyesSpriteFile.readUInt32BE(20),
      eyesSpriteColorType: eyesSpriteFile[25],
      eyesSpriteBytes: eyesSpriteFile.length,
      eyesSpriteSha256: (await import('node:crypto')).createHash('sha256').update(eyesSpriteFile).digest('hex'),
      originalWidth: originalFile.readUInt32BE(16),
      originalHeight: originalFile.readUInt32BE(20),
      originalBytes: originalFile.length,
      fallbackBytes: fallbackFile.length,
      sha256: (await import('node:crypto')).createHash('sha256').update(assetFile).digest('hex'),
    };
    check('asset:web-512-served', assetRes.status === 200 && assetRes.headers.get('content-type')?.startsWith('image/png')
      && assetRes.headers.get('cache-control') === 'public, max-age=3600' && /noindex/.test(assetRes.headers.get('x-robots-tag') || '')
      && assetFile.readUInt32BE(16) === 512 && assetFile.readUInt32BE(20) === 512 && assetFile[25] === 6
      && assetBuf.equals(assetFile) && assetFile.length < originalFile.length, { status: assetRes.status, bytes: assetFile.length });
    check('asset:original-preserved', originalFile.readUInt32BE(16) === 1254 && originalFile.readUInt32BE(20) === 1254
      && originalFile.length === 1587746, { bytes: originalFile.length });
    check('asset:eyes-sprite-served', eyesSpriteRes.status === 200 && eyesSpriteRes.headers.get('content-type')?.startsWith('image/png')
      && eyesSpriteRes.headers.get('cache-control') === 'public, max-age=3600' && /noindex/.test(eyesSpriteRes.headers.get('x-robots-tag') || '')
      && eyesSpriteFile.readUInt32BE(16) === 1536 && eyesSpriteFile.readUInt32BE(20) === 512 && eyesSpriteFile[25] === 6
      && eyesSpriteBuf.equals(eyesSpriteFile) && eyesSpriteFile.length < 60 * 1024, {
      status: eyesSpriteRes.status, bytes: eyesSpriteFile.length,
    });
    check('asset:fallback-preserved', fallbackRes.status === 200 && fallbackRes.headers.get('content-type')?.startsWith('image/png'), { status: fallbackRes.status });
    check('asset:avatar-core-served', coreRes.status === 200 && /javascript/.test(coreRes.headers.get('content-type') || '')
      && coreRes.headers.get('cache-control') === 'public, max-age=3600' && coreBuf.includes('AVATAR_ASSET_PATH') && coreBuf.includes('AVATAR_EYES_SPRITE_PATH'), { status: coreRes.status });

    // ---- Browser setup ----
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
    await cdp.send('Log.enable');
    await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: installVitalsScript() });
    cdp.on('Runtime.exceptionThrown', (params) => {
      pageExceptions.push(params.exceptionDetails?.exception?.description || params.exceptionDetails?.text || 'exception');
    });
    cdp.on('Log.entryAdded', (params) => {
      if (params.entry?.level === 'error' && /Content Security Policy|Refused to|violates/i.test(params.entry.text || '')) {
        cssErrors.push(params.entry.text);
      }
    });
    cdp.on('Network.requestWillBeSent', (params) => {
      networkRequests.push({ url: params.request.url, method: params.request.method, ts: Date.now() });
    });

    await setStoredTheme(cdp, baseUrl, 'light');
    await setViewport(cdp, 1280, 900);
    await setScheme(cdp, 'light');
    await navigate(cdp, `${baseUrl}/`);
    await waitHydrated(cdp);
    await evaluate(cdp, installAvatarTraceScript());

    const en = localeData.en;

    // ---- Homepage hero character: layout, continuous movement, blink, pause, responsive ----
    const heroInitial = await heroMetrics(cdp);
    const heroRowLayoutOk = heroInitial.exists && heroInitial.conversationAvatars === 0
      && heroInitial.ariaHidden === 'true' && heroInitial.dataAvatar === 'mini-warrior-ai'
      && Number.parseFloat(heroInitial.width) === 96 && Number.parseFloat(heroInitial.height) === 96
      && heroInitial.image?.complete && heroInitial.image?.naturalWidth === 512 && heroInitial.image?.naturalHeight === 512
      && heroInitial.image?.objectFit === 'contain' && heroInitial.image?.alt === ''
      && heroInitial.borderRadius === '0px' && heroInitial.backgroundColor === 'rgba(0, 0, 0, 0)' && heroInitial.boxShadow === 'none'
      && heroInitial.rect && heroInitial.titleRect
      && heroInitial.rect.right <= heroInitial.titleRect.left + 1
      && Math.abs(heroInitial.rect.centerY - heroInitial.titleRect.centerY) <= 8.5
      && Math.abs(heroInitial.heroRowRect.centerX - heroInitial.welcomeRect.centerX) <= 2
      && heroInitial.viewport.scrollWidth <= heroInitial.viewport.width + 1;
    check('homepage:hero-desktop-layout', heroRowLayoutOk, heroInitial);
    check('homepage:hero-continuous-animations', /ddw-hero-float/.test(heroInitial.animationName || '')
      && heroInitial.animationDuration === '4.6s'
      && /ddw-hero-sway/.test(heroInitial.body?.animationName || '')
      && /ddw-avatar-blink/.test(heroInitial.eyes?.animationName || '')
      && /ddw-avatar-orbit/.test(heroInitial.orbit?.animationName || '')
      && /ddw-hero-glow/.test(heroInitial.glow?.animationName || '')
      && /ddw-hero-eye-light/.test(heroInitial.glow?.afterAnimationName || '')
      && heroInitial.eyes?.animationDuration === '15s'
      && /mini-warrior-ai-eyes-sprite\.png/.test(heroInitial.eyes?.backgroundImage || '')
      && heroInitial.eyes?.backgroundSize === '300% 100%', {
        wrapper: heroInitial.animationName, body: heroInitial.body?.animationName, eyes: heroInitial.eyes,
        orbit: heroInitial.orbit, glow: heroInitial.glow,
      });
    const heroBlink = await sampleBlinkFrames(cdp, '.ddw-hero-avatar .ddw-mini-avatar__eyes');
    check('homepage:eye-blink-frames', heroBlink.found === true && heroBlink.duration === 15000
      && heroBlink.frames?.open1 === '0%' && heroBlink.frames?.half1 === '50%'
      && heroBlink.frames?.closed1 === '100%' && heroBlink.frames?.half2 === '50%'
      && heroBlink.frames?.open2 === '0%' && heroBlink.frames?.half2nd === '50%'
      && heroBlink.frames?.closed2nd === '100%' && heroBlink.frames?.half3rd === '50%'
      && heroBlink.frames?.closed3rd === '100%' && heroBlink.frames?.open3rd === '0%', heroBlink);
    screenshots.push(await writeArtifact('phase9-mini-warrior-v2-hero-desktop.png', await capturePng(cdp, { fullPage: false })));

    // Pause / resume control (welcome hero button) pauses every continuous avatar animation.
    await evaluate(cdp, "document.querySelector('.ddw-motion-toggle--welcome').click()");
    await sleep(90);
    const pausedHero = await heroMetrics(cdp);
    const pausedAll = await evaluate(cdp, `(() => {
      const selectors = ['.ddw-hero-avatar', '.ddw-hero-avatar .ddw-mini-avatar__body', '.ddw-hero-avatar .ddw-mini-avatar__eyes', '.ddw-hero-avatar .ddw-mini-avatar__glow', '.ddw-hero-avatar .ddw-mini-avatar__orbit'];
      return selectors.map((s) => ({ selector: s, playState: getComputedStyle(document.querySelector(s)).animationPlayState }));
    })()`);
    check('homepage:pause-toggle-pauses', pausedHero.root?.motionPaused === true
      && pausedHero.pauseButton?.pressed === 'true' && pausedHero.pauseButton?.text === en.motionResume
      && pausedHero.pauseButton?.ariaLabel === en.motionResume
      && pausedAll.every((item) => item.playState === 'paused'), { button: pausedHero.pauseButton, states: pausedAll });
    await evaluate(cdp, "document.querySelector('.ddw-motion-toggle--welcome').click()");
    await sleep(90);
    const resumedHero = await heroMetrics(cdp);
    const resumedAll = await evaluate(cdp, `(() => {
      const selectors = ['.ddw-hero-avatar', '.ddw-hero-avatar .ddw-mini-avatar__body', '.ddw-hero-avatar .ddw-mini-avatar__eyes'];
      return selectors.map((s) => ({ selector: s, playState: getComputedStyle(document.querySelector(s)).animationPlayState }));
    })()`);
    check('homepage:pause-toggle-resumes', resumedHero.root?.motionPaused === false
      && resumedHero.pauseButton?.pressed === 'false' && resumedHero.pauseButton?.text === en.motionPause
      && resumedAll.every((item) => item.playState === 'running'), { button: resumedHero.pauseButton, states: resumedAll });

    report.heroResponsive = {};
    for (const width of [320, 375, 768, 1024, 1280, 1920]) {
      await setViewport(cdp, width, width <= 480 ? 844 : 900);
      await sleep(150);
      const hm = await heroMetrics(cdp);
      const expected = width <= 680 ? 72 : width <= 1024 ? 84 : 96;
      const sizeOk = Math.abs(Number.parseFloat(hm.width || 0) - expected) <= 0.6
        && Math.abs(Number.parseFloat(hm.height || 0) - expected) <= 0.6;
      const stacked = width <= 680;
      const layoutOk = hm.rect && hm.titleRect && hm.heroRowRect
        && (stacked
          ? hm.rect.bottom <= hm.titleRect.top + 1
          : hm.rect.right <= hm.titleRect.left + 1 && Math.abs(hm.rect.centerY - hm.titleRect.centerY) <= 8.5)
        && Math.abs(hm.heroRowRect.centerX - hm.welcomeRect.centerX) <= 2.5
        && hm.viewport.scrollWidth <= hm.viewport.width + 1
        && hm.rect.left >= -1 && hm.rect.right <= hm.viewport.width + 1
        && hm.pauseButton && hm.pauseButton.display !== 'none'
        && hm.pauseButton.rect.left >= -1 && hm.pauseButton.rect.right <= hm.viewport.width + 1
        && hm.image?.complete && hm.image?.naturalWidth === 512 && hm.eyes?.exists;
      report.heroResponsive[width] = {
        ok: sizeOk && layoutOk, expected, actual: { width: hm.width, height: hm.height }, stacked,
        scrollWidth: hm.viewport.scrollWidth, viewport: hm.viewport.width,
        heroRect: hm.rect, titleRect: hm.titleRect, pauseButton: hm.pauseButton,
      };
      check(`homepage-hero:${width}`, sizeOk && layoutOk, report.heroResponsive[width]);
      if (width === 375) {
        await evaluate(cdp, 'window.scrollTo(0, 0)');
        await sleep(100);
        screenshots.push(await writeArtifact('phase9-mini-warrior-v2-hero-mobile.png', await capturePng(cdp, { fullPage: false })));
      }
    }
    await setViewport(cdp, 1280, 900);
    await sleep(120);

    // ---- First query: processing -> ready -> idle active; screenshots ----
    await evaluate(cdp, `(() => {
      window.__ddwMiniVitals.cls = 0;
      window.__ddwMiniOrigFetch = window.fetch;
      window.__ddwMiniSearchCalls = 0;
      window.__ddwMiniDelayMs = 900;
      window.fetch = (...args) => {
        if (String(args[0]).includes('/api/search')) {
          window.__ddwMiniSearchCalls++;
          return new Promise((resolve, reject) => {
            setTimeout(() => window.__ddwMiniOrigFetch(...args).then(resolve, reject), window.__ddwMiniDelayMs);
          });
        }
        return window.__ddwMiniOrigFetch(...args);
      };
    })()`);
    await fillAndSubmit(cdp, '.ddw-composer--welcome .ddw-composer__input', en.topics.understand.query);
    await waitFor(cdp, '!!document.querySelector(".ddw-msg--loading .ddw-mini-avatar")');
    await waitFor(cdp, `(() => {
      const img = document.querySelector('.ddw-msg--loading .ddw-mini-avatar__image');
      return Boolean(img && img.complete && img.naturalWidth === 512);
    })()`, 10_000);
    const processingMetrics = await avatarMetrics(cdp);
    const pAv = processingMetrics.latestAvatar;
    check('states:processing-loading', processingMetrics.avatarCount === 1 && processingMetrics.activeCount === 1 && processingMetrics.staticCount === 0
      && pAv?.state === 'processing' && pAv.active && !pAv.static && pAv.className.includes('ddw-mini-avatar--processing')
      && pAv.glow?.exists && pAv.orbit?.exists && processingMetrics.userAvatars === 0
      && pAv.ariaHidden === 'true' && pAv.image?.alt === '' && pAv.image.src.endsWith(AVATAR_ASSET_PATH)
      && pAv.image.complete && pAv.image.naturalWidth === 512 && pAv.image.naturalHeight === 512
      && Number.parseFloat(pAv.width) === 48 && Number.parseFloat(pAv.height) === 48 && pAv.image.objectFit === 'contain'
      && pAv.borderRadius === '0px' && pAv.backgroundColor === 'rgba(0, 0, 0, 0)' && pAv.boxShadow === 'none'
      && pAv.image.alpha && pAv.image.alpha.corner.every((a) => a === 0) && pAv.image.alpha.center > 100
      && processingMetrics.roleLabels.includes(en.assistantMessageLabel)
      && pAv.bubbleRect && pAv.rect.right <= pAv.bubbleRect.left + 1, {
        avatar: pAv,
        counts: {
          avatarCount: processingMetrics.avatarCount,
          activeCount: processingMetrics.activeCount,
          staticCount: processingMetrics.staticCount,
          userAvatars: processingMetrics.userAvatars,
          roleLabels: processingMetrics.roleLabels,
        },
        expectedRole: en.assistantMessageLabel,
      });
    check('states:processing-animation-css', /ddw-avatar-think/.test(pAv.body?.animationName || '')
      && /ddw-avatar-eye-pulse/.test(pAv.image?.animationName || '')
      && /ddw-avatar-pulse/.test(pAv.glow?.animationName || '')
      && /ddw-avatar-orbit/.test(pAv.orbit?.animationName || '')
      && pAv.orbit?.borderColor !== 'rgba(0, 0, 0, 0)'
      && pAv.orbit?.opacity === '1' && pAv.eyes?.animationName === 'none', {
        wrapper: pAv.animationName, body: pAv.body?.animationName, image: pAv.image?.animationName,
        glow: pAv.glow?.animationName, orbit: pAv.orbit?.animationName, orbitBorder: pAv.orbit?.borderColor, eyes: pAv.eyes?.animationName,
      });
    await evaluate(cdp, 'document.querySelector(".ddw-msg--loading")?.scrollIntoView({ block: "center" })');
    await sleep(80);
    screenshots.push(await writeArtifact('phase9-mini-warrior-processing.png', await capturePng(cdp, { fullPage: false })));

    await waitFor(cdp, '!!document.querySelector(".ddw-mini-avatar[data-state=\\"ready\\"]")', 10_000);
    await evaluate(cdp, `(() => {
      const avatarAnimations = () => document.getAnimations().filter((a) => a.effect?.target?.closest?.('.ddw-mini-avatar'));
      avatarAnimations().forEach((a) => { try { a.pause(); } catch {} });
      document.querySelector('.ddw-msg--assistant:not(.ddw-msg--loading):not(.ddw-msg--error)')?.scrollIntoView({ block: 'center' });
    })()`);
    await sleep(80);
    const readyMetrics = await avatarMetrics(cdp);
    const rAv = readyMetrics.latestAvatar;
    check('states:ready-one-shot', readyMetrics.avatarCount === 1 && readyMetrics.activeCount === 1
      && rAv?.state === 'ready' && rAv.active && !rAv.static && rAv.className.includes('ddw-mini-avatar--ready')
      && readyMetrics.staticCount === 0 && rAv.image?.naturalWidth === 512
      && rAv.animationName === 'ddw-avatar-ready' && rAv.animationDuration === '1.5s'
      && /ddw-avatar-ready-ring/.test(rAv.orbit?.animationName || ''), {
        avatar: rAv, readyAnimation: rAv.animationName, duration: rAv.animationDuration, orbit: rAv.orbit?.animationName,
      });
    screenshots.push(await writeArtifact('phase9-mini-warrior-ready.png', await capturePng(cdp, { fullPage: false })));
    await evaluate(cdp, `document.getAnimations().filter((a) => a.effect?.target?.closest?.('.ddw-mini-avatar')).forEach((a) => { try { a.play(); } catch {} })`);
    await waitFor(cdp, `(() => {
      const all = [...document.querySelectorAll('.ddw-mini-avatar')];
      const last = all.at(-1);
      return all.length === 1 && last?.getAttribute('data-state') === 'idle' && last.classList.contains('ddw-mini-avatar--active')
        && !document.querySelector('.ddw-root').hasAttribute('aria-busy');
    })()`, 10_000);
    await sleep(150);
    const settledMetrics = await avatarMetrics(cdp);
    const sAv = settledMetrics.latestAvatar;
    const traceStates = await evaluate(cdp, 'window.__ddwAvatarTrace.events.map((e) => ({ id: e.id, state: e.state, active: e.active, static: e.static, reason: e.reason }))');
    const processingSeen = traceStates.some((e) => e.state === 'processing' && e.active);
    const readySeen = traceStates.some((e) => e.state === 'ready' && e.active);
    const idleActiveSeen = traceStates.some((e) => e.state === 'idle' && e.active);
    const noResultsNotSeen = !traceStates.some((e) => e.state === 'no-results');
    check('states:trace-processing-ready-idle', processingSeen && readySeen && idleActiveSeen && noResultsNotSeen, traceStates.slice(0, 16));
    const convoBlink = await sampleBlinkFrames(cdp, '.ddw-mini-avatar--idle .ddw-mini-avatar__eyes');
    check('states:idle-settled-active', settledMetrics.avatarCount === 1 && settledMetrics.activeCount === 1 && settledMetrics.staticCount === 0
      && sAv?.state === 'idle' && sAv.active && !sAv.static && /ddw-avatar-idle/.test(sAv.body?.animationName || '')
      && sAv.body?.animationDuration === '4.8s'
      && /ddw-avatar-idle-glow/.test(sAv.glow?.animationName || '')
      && /ddw-avatar-blink/.test(sAv.eyes?.animationName || '')
      && sAv.eyes?.backgroundPositionX === '0%'
      && convoBlink.found === true && convoBlink.frames?.half1 === '50%' && convoBlink.frames?.closed1 === '100%'
      && settledMetrics.userAvatars === 0 && settledMetrics.faviconHref === '/ui/brand/favicon-32.png'
      && settledMetrics.logoHref === '/ui/brand/dmdwarrior-logo-light.png'
      && settledMetrics.viewport.scrollWidth <= settledMetrics.viewport.width + 1, { settled: sAv, blink: convoBlink, all: settledMetrics.avatars.map((a) => ({ state: a.state, static: a.static, active: a.active })) });

    const heroWhileChat = await heroMetrics(cdp);
    check('lifecycle:hero-paused-while-conversation-active', heroWhileChat.welcomeHidden === true
      && heroWhileChat.offscreen === true && heroWhileChat.animationPlayState === 'paused'
      && heroWhileChat.body?.animationPlayState === 'paused' && heroWhileChat.eyes?.animationPlayState === 'paused', {
        welcomeHidden: heroWhileChat.welcomeHidden, offscreen: heroWhileChat.offscreen,
        playState: heroWhileChat.animationPlayState, body: heroWhileChat.body?.animationPlayState, eyes: heroWhileChat.eyes?.animationPlayState,
      });

    // Conversation toolbar pause control pauses the current active avatar and resumes it.
    await evaluate(cdp, "document.querySelector('.ddw-motion-toggle--toolbar').click()");
    await sleep(90);
    const pausedAvatar = await avatarMetrics(cdp);
    const toolbarPaused = await evaluate(cdp, `(() => {
      const b = document.querySelector('.ddw-motion-toggle--toolbar');
      const av = [...document.querySelectorAll('.ddw-mini-avatar')].at(-1);
      const parts = [
        ['wrapper', av],
        ['body', av.querySelector('.ddw-mini-avatar__body')],
        ['eyes', av.querySelector('.ddw-mini-avatar__eyes')],
        ['glow', av.querySelector('.ddw-mini-avatar__glow')],
      ];
      return {
        pressed: b?.getAttribute('aria-pressed'), label: b?.getAttribute('aria-label'),
        states: parts.map(([name, el]) => ({ name, playState: el ? getComputedStyle(el).animationPlayState : null })),
      };
    })()`);
    check('homepage:toolbar-pause-pauses-active-avatar', pausedAvatar.root?.motionPaused === true
      && pausedAvatar.latestAvatar?.body?.animationPlayState === 'paused'
      && pausedAvatar.latestAvatar?.eyes?.animationPlayState === 'paused'
      && toolbarPaused.pressed === 'true' && toolbarPaused.label === en.motionResume
      && toolbarPaused.states.filter((x) => x.name !== 'wrapper').every((x) => x.playState === 'paused'), { toolbar: toolbarPaused, avatar: pausedAvatar.latestAvatar });
    await evaluate(cdp, "document.querySelector('.ddw-motion-toggle--toolbar').click()");
    await sleep(90);
    const resumedAvatar = await avatarMetrics(cdp);
    check('homepage:toolbar-pause-resumes-active-avatar', resumedAvatar.root?.motionPaused === false
      && resumedAvatar.latestAvatar?.body?.animationPlayState === 'running'
      && resumedAvatar.latestAvatar?.eyes?.animationPlayState === 'running'
      && (await evaluate(cdp, "document.querySelector('.ddw-motion-toggle--toolbar').getAttribute('aria-pressed')")) === 'false', resumedAvatar.latestAvatar);
    check('a11y:avatar-decorative-no-duplicate-role', sAv?.ariaHidden === 'true' && sAv?.image?.alt === '' && settledMetrics.roleLabels.length === 1 && settledMetrics.roleLabels[0] === en.assistantMessageLabel, { roleLabels: settledMetrics.roleLabels });
    screenshots.push(await writeArtifact('phase9-mini-warrior-desktop.png', await capturePng(cdp, { fullPage: true })));

    // No extra requests while idle animation runs.
    const reqCountIdleStart = networkRequests.length;
    const searchCallsIdleStart = await evaluate(cdp, 'window.__ddwMiniSearchCalls');
    await sleep(700);
    const idleExtraRequests = networkRequests.slice(reqCountIdleStart).filter((r) => /\/api\/search|mini-warrior|assistant-64/.test(r.url));
    check('performance:no-avatar-requests-or-keepalive', idleExtraRequests.length === 0
      && (await evaluate(cdp, 'window.__ddwMiniSearchCalls')) === searchCallsIdleStart, { extra: idleExtraRequests });
    const vitalsAfterFirst = await evaluate(cdp, 'window.__ddwMiniVitals');
    const resourceMini = await evaluate(cdp, `[...new Set(performance.getEntriesByType('resource').map((r) => r.name).filter((n) => n.includes('mini-warrior-ai-512') || n.includes('mini-warrior-ai-eyes-sprite') || n.includes('avatar-core')))]`);
    const resourceCounts = await evaluate(cdp, `(() => {
      const names = performance.getEntriesByType('resource').map((r) => r.name);
      return {
        core: names.filter((n) => n.endsWith('/ui/avatar-core.js')).length,
        avatar: names.filter((n) => n.endsWith('/ui/brand/mini-warrior-ai-512.png')).length,
        eyes: names.filter((n) => n.endsWith('/ui/brand/mini-warrior-ai-eyes-sprite.png')).length,
      };
    })()`);
    check('performance:avatar-assets-loaded-once', resourceMini.length === 3
      && resourceMini.some((u) => u.endsWith('/ui/brand/mini-warrior-ai-512.png'))
      && resourceMini.some((u) => u.endsWith('/ui/brand/mini-warrior-ai-eyes-sprite.png'))
      && resourceMini.some((u) => u.endsWith('/ui/avatar-core.js'))
      && resourceCounts.core === 1 && resourceCounts.avatar === 1 && resourceCounts.eyes === 1, { resourceMini, resourceCounts });
    check('performance:cls-with-avatar', typeof vitalsAfterFirst?.cls === 'number' && vitalsAfterFirst.cls <= 0.05, vitalsAfterFirst);

    // ---- Second query: previous avatar becomes static; only one active avatar ----
    await evaluate(cdp, 'window.__ddwMiniDelayMs = 500;');
    await fillAndSubmit(cdp, '.ddw-composer--followup .ddw-composer__input', 'NCT04906460');
    await waitFor(cdp, '!!document.querySelector(".ddw-msg--loading .ddw-mini-avatar")');
    const secondLoading = await avatarMetrics(cdp);
    const oldAvatarFirst = secondLoading.avatars[0];
    const secondLoadingAvatar = secondLoading.latestAvatar;
    check('lifecycle:old-avatar-static-while-processing', secondLoading.avatarCount === 2 && secondLoading.activeCount === 1
      && oldAvatarFirst?.static && oldAvatarFirst?.active === false && /none/.test(oldAvatarFirst?.animationName || '')
      && secondLoadingAvatar?.state === 'processing' && secondLoadingAvatar?.active === true
      && secondLoading.avatars[0]?.image?.complete === true, { old: oldAvatarFirst, loading: secondLoadingAvatar });
    await waitForReply(cdp, 1);
    await waitFor(cdp, `(() => {
      const all = [...document.querySelectorAll('.ddw-mini-avatar')];
      const last = all.at(-1);
      return all.length === 2 && last?.getAttribute('data-state') === 'idle' && last.classList.contains('ddw-mini-avatar--active');
    })()`, 10_000);
    const afterSecond = await avatarMetrics(cdp);
    check('lifecycle:one-active-avatar-after-followup', afterSecond.avatarCount === 2 && afterSecond.activeCount === 1 && afterSecond.staticCount === 1
      && afterSecond.avatars.slice(0, 1).every((a) => a.static && !a.active && /none/.test(a.animationName || ''))
      && afterSecond.latestAvatar?.active && afterSecond.latestAvatar?.state === 'idle', afterSecond.avatars.map((a) => ({ state: a.state, static: a.static, active: a.active, animation: a.animationName })));
    await evaluate(cdp, 'window.__ddwMiniDelayMs = 250;');

    // ---- No results state ----
    const beforeNoResults = await assistantReplyCount(cdp);
    await fillAndSubmit(cdp, '.ddw-composer--followup .ddw-composer__input', 'weather tomorrow');
    await waitFor(cdp, '!!document.querySelector(".ddw-msg--loading .ddw-mini-avatar")');
    await waitForReply(cdp, beforeNoResults);
    await waitFor(cdp, '!!document.querySelector(".ddw-mini-avatar[data-state=\\"no-results\\"]")');
    const noResultsActive = await avatarMetrics(cdp);
    const nrAv = noResultsActive.latestAvatar;
    check('states:no-results-one-shot', noResultsActive.activeCount === 1 && nrAv?.state === 'no-results' && !nrAv.static
      && nrAv.className.includes('ddw-mini-avatar--no-results') && noResultsActive.avatarCount === 3, { avatar: nrAv, avatarCount: noResultsActive.avatarCount });
    await evaluate(cdp, `(() => {
      document.getAnimations().filter((a) => a.effect?.target?.closest?.('.ddw-mini-avatar')).forEach((a) => { try { a.pause(); } catch {} });
      const messages = [...document.querySelectorAll('.ddw-msg--assistant:not(.ddw-msg--loading):not(.ddw-msg--error)')];
      messages.at(-1)?.scrollIntoView({ block: 'center' });
    })()`);
    await sleep(80);
    screenshots.push(await writeArtifact('phase9-mini-warrior-no-results.png', await capturePng(cdp, { fullPage: false })));
    await evaluate(cdp, `document.getAnimations().filter((a) => a.effect?.target?.closest?.('.ddw-mini-avatar')).forEach((a) => { try { a.play(); } catch {} })`);
    await waitFor(cdp, '!!document.querySelector(".ddw-mini-avatar--no-results.ddw-mini-avatar--static")');
    const noResultsSettled = await avatarMetrics(cdp);
    const nrSettled = noResultsSettled.latestAvatar;
    const lastAssistantText = await evaluate(cdp, `(() => {
      const assistant = [...document.querySelectorAll('.ddw-msg--assistant:not(.ddw-msg--loading):not(.ddw-msg--error)')].at(-1);
      return {
        text: assistant?.querySelector('.ddw-msg__intro')?.textContent?.trim() || '',
        cards: assistant?.querySelectorAll('.ddw-card').length || 0,
        suggestions: assistant?.querySelectorAll('.ddw-suggestion').length || 0,
      };
    })()`);
    check('states:no-results-settled-static', noResultsSettled.activeCount === 0 && noResultsSettled.staticCount === noResultsSettled.avatarCount
      && noResultsSettled.avatarCount === 3 && nrSettled?.state === 'no-results' && nrSettled.static && /none/.test(nrSettled.animationName || '')
      && lastAssistantText.text === en.assistantNoResults && lastAssistantText.cards === 0 && lastAssistantText.suggestions === 3, { settled: nrSettled, avatarCount: noResultsSettled.avatarCount, text: lastAssistantText });

    // ---- Error + retry ----
    await evaluate(cdp, `(() => {
      window.__ddwMiniDelayMs = 0;
      window.__ddwFailOnce = true;
      window.fetch = (...args) => {
        if (window.__ddwFailOnce && String(args[0]).includes('/api/search')) {
          window.__ddwFailOnce = false;
          return Promise.reject(new TypeError('simulated network'));
        }
        return window.__ddwMiniOrigFetch(...args);
      };
    })()`);
    await fillAndSubmit(cdp, '.ddw-composer--followup .ddw-composer__input', 'exon 44 deletion');
    await waitFor(cdp, '!!document.querySelector(".ddw-msg--error .ddw-mini-avatar")');
    const errorMetrics = await avatarMetrics(cdp);
    const eAv = errorMetrics.latestAvatar;
    const errorState = await evaluate(cdp, `(() => {
      const err = document.querySelector('.ddw-msg--error');
      return {
        role: err?.getAttribute('role') || '',
        title: err?.querySelector('.ddw-msg__title')?.textContent?.trim() || '',
        text: err?.querySelector('.ddw-msg__error-text')?.textContent?.trim() || '',
        retry: err?.querySelector('.ddw-retry')?.textContent?.trim() || '',
      };
    })()`);
    check('states:error-static-avatar-and-retry-preserved', eAv?.state === 'error' && eAv.static && !eAv.active
      && /none/.test(eAv.animationName || '') && errorMetrics.activeCount === 0 && errorMetrics.avatarCount >= 4
      && errorState.role === 'alert' && errorState.title === en.errorTitle && errorState.text === en.errorNetwork && errorState.retry === en.retry, { avatar: eAv, errorState });
    const beforeRetry = await assistantReplyCount(cdp);
    await evaluate(cdp, 'document.querySelector(".ddw-retry").click()');
    await waitFor(cdp, '!!document.querySelector(".ddw-msg--loading .ddw-mini-avatar[data-state=\\"processing\\"]")');
    const retryLoading = await avatarMetrics(cdp);
    check('lifecycle:retry-processing-and-previous-static', retryLoading.activeCount === 1 && retryLoading.latestAvatar?.state === 'processing'
      && retryLoading.avatars.slice(0, -1).every((a) => a.static && !a.active && /none/.test(a.animationName || '')), retryLoading.latestAvatar);
    await waitForReply(cdp, beforeRetry);
    await waitFor(cdp, `(() => {
      const last = [...document.querySelectorAll('.ddw-mini-avatar')].at(-1);
      return last?.getAttribute('data-state') === 'idle' && last.classList.contains('ddw-mini-avatar--active')
        && !document.querySelector('.ddw-msg--error') && !document.querySelector('.ddw-root').hasAttribute('aria-busy');
    })()`, 10_000);

    // ---- Disabled (kill switch) ----
    await evaluate(cdp, `(() => {
      window.__ddwMiniDelayMs = 0;
      window.__ddwRealFetch2 = window.fetch;
      window.fetch = (...args) => {
        if (String(args[0]).includes('/api/search')) {
          return Promise.resolve(new Response(JSON.stringify({ status: 'error', error: 'service_disabled' }), {
            status: 503, headers: { 'Content-Type': 'application/json', 'Retry-After': '60' },
          }));
        }
        return window.__ddwRealFetch2(...args);
      };
    })()`);
    await fillAndSubmit(cdp, '.ddw-composer--followup .ddw-composer__input', 'NCT04626674');
    await waitFor(cdp, '!!document.querySelector(".ddw-msg--error .ddw-mini-avatar")');
    const disabledMetrics = await avatarMetrics(cdp);
    const dAv = disabledMetrics.latestAvatar;
    const disabledErrorText = await evaluate(cdp, 'document.querySelector(".ddw-msg--error .ddw-msg__error-text")?.textContent?.trim() || ""');
    check('states:disabled-static-and-error-copy-preserved', dAv?.state === 'disabled' && dAv.static && !dAv.active
      && /none/.test(dAv.animationName || '') && disabledMetrics.activeCount === 0 && disabledErrorText === en.errorServer, { avatar: dAv, text: disabledErrorText });
    await evaluate(cdp, 'window.fetch = window.__ddwRealFetch2;');
    const beforeDisabledRetry = await assistantReplyCount(cdp);
    await evaluate(cdp, 'document.querySelector(".ddw-retry").click()');
    await waitFor(cdp, '!!document.querySelector(".ddw-msg--loading .ddw-mini-avatar[data-state=\\"processing\\"]")');
    await waitForReply(cdp, beforeDisabledRetry);

    // ---- Initializing / cold start retry ----
    await evaluate(cdp, `(() => {
      window.__ddwMiniDelayMs = 0;
      window.__ddwRealFetch3 = window.fetch;
      window.__ddwInitCount = 0;
      window.fetch = (...args) => {
        if (String(args[0]).includes('/api/search')) {
          window.__ddwInitCount++;
          if (window.__ddwInitCount === 1) {
            return new Promise((resolve) => setTimeout(() => resolve(new Response(JSON.stringify({ status: 'error', error: 'service_initializing' }), {
              status: 503, headers: { 'Content-Type': 'application/json', 'Retry-After': '1' },
            })), 80));
          }
        }
        return window.__ddwRealFetch3(...args);
      };
    })()`);
    await fillAndSubmit(cdp, '.ddw-composer--followup .ddw-composer__input', 'What is exon skipping?');
    await waitFor(cdp, '!!document.querySelector(".ddw-mini-avatar[data-state=\\"initializing\\"]")', 10_000);
    const initializingMetrics = await avatarMetrics(cdp);
    const iAv = initializingMetrics.latestAvatar;
    const preparingState = await evaluate(cdp, `(() => {
      const article = document.querySelector('.ddw-msg--loading.ddw-msg--preparing');
      return {
        exists: Boolean(article),
        dataState: article?.getAttribute('data-state') || '',
        text: article?.querySelector('.ddw-msg__loading .ddw-msg__text')?.textContent?.trim() || '',
      };
    })()`);
    check('states:initializing-preparing-preserved', iAv?.state === 'initializing' && iAv.active && !iAv.static
      && iAv.className.includes('ddw-mini-avatar--initializing') && initializingMetrics.activeCount === 1
      && /ddw-avatar-init-glow/.test(iAv.glow?.animationName || '') && preparingState.exists
      && preparingState.dataState === 'preparing' && preparingState.text === en.assistantPreparing, { avatar: iAv, preparingState });
    const beforeInitReply = await assistantReplyCount(cdp);
    await waitFor(cdp, '!!document.querySelector(".ddw-msg--loading .ddw-mini-avatar[data-state=\\"processing\\"]")', 10_000);
    check('states:initializing-resumes-processing-after-wait', (await evaluate(cdp, 'window.__ddwInitCount')) >= 2, await evaluate(cdp, '({ initCount: window.__ddwInitCount })'));
    await waitForReply(cdp, beforeInitReply);
    await evaluate(cdp, `[...document.querySelectorAll('.ddw-mini-avatar')].at(-1)?.scrollIntoView({ block: 'center' })`);
    await waitFor(cdp, `(() => {
      const last = [...document.querySelectorAll('.ddw-mini-avatar')].at(-1);
      return last?.getAttribute('data-state') === 'idle' && last.classList.contains('ddw-mini-avatar--active');
    })()`, 10_000);
    check('states:initializing-auto-retry-request-count', (await evaluate(cdp, 'window.__ddwInitCount')) === 2, await evaluate(cdp, '({ initCount: window.__ddwInitCount })'));
    await evaluate(cdp, 'window.fetch = window.__ddwRealFetch3;');

    // ---- New Conversation cancels active query/animation and ignores stale response ----
    await evaluate(cdp, `(() => {
      window.__ddwMiniDelayMs = 900;
      window.__ddwCancelRealFetch = window.__ddwMiniOrigFetch;
      window.fetch = (...args) => {
        if (String(args[0]).includes('/api/search')) {
          return new Promise((resolve, reject) => {
            setTimeout(() => window.__ddwCancelRealFetch(...args).then(resolve, reject), window.__ddwMiniDelayMs);
          });
        }
        return window.__ddwCancelRealFetch(...args);
      };
    })()`);
    await fillAndSubmit(cdp, '.ddw-composer--followup .ddw-composer__input', 'What is exon skipping?');
    await waitFor(cdp, '!!document.querySelector(".ddw-msg--loading .ddw-mini-avatar[data-state=\\"processing\\"]")');
    const cancelLoading = await avatarMetrics(cdp);
    check('lifecycle:cancel-processing-active', cancelLoading.activeCount === 1 && cancelLoading.latestAvatar?.state === 'processing', cancelLoading.latestAvatar);
    await evaluate(cdp, 'document.querySelector(".ddw-new-conversation").click()');
    await waitFor(cdp, 'document.querySelector(".ddw-welcome").hidden === false && document.querySelector(".ddw-conversation").hidden === true');
    await sleep(1150);
    const afterCancel = await evaluate(cdp, `({
      welcomeHidden: document.querySelector('.ddw-welcome').hidden,
      conversationHidden: document.querySelector('.ddw-conversation').hidden,
      logChildren: document.querySelector('.ddw-conversation__log').children.length,
      avatarCount: document.querySelectorAll('.ddw-mini-avatar').length,
      busy: document.querySelector('.ddw-root').hasAttribute('aria-busy'),
      url: location.pathname + location.search + location.hash,
      animations: document.getAnimations().filter((a) => a.effect?.target?.closest?.('.ddw-mini-avatar')).length,
    })`);
    check('lifecycle:new-conversation-cancels-and-stale-response-ignored', afterCancel.welcomeHidden === false && afterCancel.conversationHidden === true
      && afterCancel.logChildren === 0 && afterCancel.avatarCount === 0 && afterCancel.busy === false
      && afterCancel.url === '/' && afterCancel.animations === 0, afterCancel);
    await evaluate(cdp, 'window.fetch = window.__ddwMiniOrigFetch; window.__ddwMiniDelayMs = 0;');

    // ---- Asset loading fallback (real blocked 512 image -> existing assistant-64 fallback) ----
    await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });
    await cdp.send('Network.setBlockedURLs', { urls: ['*mini-warrior-ai-512.png'] });
    await navigate(cdp, `${baseUrl}/`);
    await waitHydrated(cdp);
    const beforeFallback = await assistantReplyCount(cdp);
    await fillAndSubmit(cdp, '.ddw-composer--welcome .ddw-composer__input', en.topics.understand.query);
    await waitForReply(cdp, beforeFallback);
    await waitFor(cdp, `(() => {
      const img = document.querySelector('.ddw-mini-avatar__image');
      const av = document.querySelector('.ddw-mini-avatar');
      return av?.classList.contains('ddw-mini-avatar--fallback') && av?.getAttribute('data-state') === 'idle'
        && av?.classList.contains('ddw-mini-avatar--active') && img?.complete && img?.naturalWidth > 0;
    })()`, 10_000);
    const fallbackMetrics = await avatarMetrics(cdp);
    const fAv = fallbackMetrics.latestAvatar;
    check('fallback:image-error-uses-static-assistant-avatar', fAv?.fallback && fAv.className.includes('ddw-mini-avatar--fallback')
      && fAv.image?.src.endsWith(AVATAR_FALLBACK_PATH) && fAv.image?.naturalWidth > 0
      && fAv.state === 'idle' && fAv.active && fAv.eyes?.display === 'none'
      && fAv.orbit?.display === 'none', { src: fAv?.image?.src, natural: fAv?.image?.naturalWidth, state: fAv?.state, eyes: fAv?.eyes?.display, orbit: fAv?.orbit?.display });
    screenshots.push(await writeArtifact('phase9-mini-warrior-fallback.png', await capturePng(cdp, { fullPage: false })));
    await cdp.send('Network.setBlockedURLs', { urls: [] });
    await cdp.send('Network.setCacheDisabled', { cacheDisabled: false });

    // ---- Reduced motion: all avatar animations disabled, text/status preserved ----
    await setReducedMotion(cdp, true);
    await navigate(cdp, `${baseUrl}/`);
    await waitHydrated(cdp);
    await evaluate(cdp, `(() => {
      window.__ddwMiniOrigFetch = window.fetch;
      window.__ddwMiniDelayMs = 350;
      window.fetch = (...args) => {
        if (String(args[0]).includes('/api/search')) {
          return new Promise((resolve, reject) => {
            setTimeout(() => window.__ddwMiniOrigFetch(...args).then(resolve, reject), window.__ddwMiniDelayMs);
          });
        }
        return window.__ddwMiniOrigFetch(...args);
      };
    })()`);
    await fillAndSubmit(cdp, '.ddw-composer--welcome .ddw-composer__input', en.topics.understand.query);
    await waitFor(cdp, '!!document.querySelector(".ddw-msg--loading .ddw-mini-avatar")');
    const reducedLoading = await avatarMetrics(cdp);
    const rlAv = reducedLoading.latestAvatar;
    const reducedLoadingAnims = await evaluate(cdp, `document.getAnimations().filter((a) => a.effect?.target?.closest?.('.ddw-mini-avatar')).length`);
    check('reduced-motion:loading-static', rlAv?.state === 'processing' && rlAv.active
      && rlAv.animationName === 'none' && rlAv.body?.animationName === 'none' && rlAv.image?.animationName === 'none'
      && rlAv.eyes?.animationName === 'none' && rlAv.eyes?.backgroundPositionX === '0%'
      && rlAv.glow?.animationName === 'none' && rlAv.orbit?.animationName === 'none'
      && rlAv.orbit?.display === 'none' && reducedLoadingAnims === 0
      && (await evaluate(cdp, "getComputedStyle(document.querySelector('.ddw-motion-toggle--toolbar')).display")) === 'none', { avatar: rlAv, animationCount: reducedLoadingAnims });
    await waitForReply(cdp, 0);
    await sleep(80);
    const reducedReply = await avatarMetrics(cdp);
    const rrAv = reducedReply.latestAvatar;
    const reducedReplyAnims = await evaluate(cdp, `document.getAnimations().filter((a) => a.effect?.target?.closest?.('.ddw-mini-avatar')).length`);
    const reducedText = await evaluate(cdp, `document.querySelector('.ddw-msg--assistant:not(.ddw-msg--loading) .ddw-msg__intro')?.textContent?.trim() || ''`);
    const reducedHero = await heroMetrics(cdp);
    check('reduced-motion:reply-static-and-text-preserved', rrAv?.state === 'idle' && rrAv.active
      && rrAv.animationName === 'none' && rrAv.body?.animationName === 'none' && rrAv.image?.animationName === 'none'
      && rrAv.eyes?.animationName === 'none' && rrAv.glow?.animationName === 'none' && rrAv.orbit?.animationName === 'none'
      && reducedReplyAnims === 0 && [en.answerLead, en.answerNoPassage].includes(reducedText)
      && reducedHero.animationName === 'none' && reducedHero.body?.animationName === 'none'
      && reducedHero.eyes?.animationName === 'none' && reducedHero.pauseButton?.display === 'none', { avatar: rrAv, hero: { wrapper: reducedHero.animationName, body: reducedHero.body?.animationName, eyes: reducedHero.eyes?.animationName }, text: reducedText, animationCount: reducedReplyAnims });
    await evaluate(cdp, 'window.fetch = window.__ddwMiniOrigFetch;');
    await setReducedMotion(cdp, false);

    // ---- Responsive sizes, themes, overflow (one conversation, resized/toggled) ----
    await setScheme(cdp, 'light');
    await navigate(cdp, `${baseUrl}/`);
    await waitHydrated(cdp);
    await evaluate(cdp, "localStorage.setItem('ddw-theme', 'light')");
    await navigate(cdp, `${baseUrl}/`);
    await waitHydrated(cdp);
    const beforeResponsive = await assistantReplyCount(cdp);
    await fillAndSubmit(cdp, '.ddw-composer--welcome .ddw-composer__input', en.topics.understand.query);
    await waitForReply(cdp, beforeResponsive);
    await waitFor(cdp, `(() => {
      const last = [...document.querySelectorAll('.ddw-mini-avatar')].at(-1);
      return last?.getAttribute('data-state') === 'idle' && last.classList.contains('ddw-mini-avatar--active');
    })()`, 10_000);
    for (const width of WIDTHS) {
      await setViewport(cdp, width, width <= 480 ? 844 : 900);
      await sleep(180);
      const metrics = await avatarMetrics(cdp);
      const av = metrics.latestAvatar;
      const expected = width <= 680 ? 40 : width <= 1024 ? 44 : 48;
      const sizesOk = Math.abs(Number.parseFloat(av?.width || 0) - expected) <= 0.6
        && Math.abs(Number.parseFloat(av?.height || 0) - expected) <= 0.6;
      const layoutOk = metrics.viewport.scrollWidth <= metrics.viewport.width + 1
        && metrics.viewport.bodyScrollWidth <= metrics.viewport.width + 1
        && av?.rect && av.rect.left >= -1 && av.rect.right <= metrics.viewport.width + 1
        && av.image?.complete && av.image?.naturalWidth === 512 && av.image?.objectFit === 'contain'
        && av.borderRadius === '0px' && av.backgroundColor === 'rgba(0, 0, 0, 0)' && av.boxShadow === 'none';
      const ok = sizesOk && layoutOk && metrics.activeCount === 1 && metrics.staticCount === 0;
      report.responsive[width] = { ok, expected, actual: { width: av?.width, height: av?.height }, scrollWidth: metrics.viewport.scrollWidth, viewport: metrics.viewport.width };
      check(`responsive:${width}`, ok, report.responsive[width]);
      if (width === 375) {
        await evaluate(cdp, 'document.querySelector(".ddw-msg--assistant:not(.ddw-msg--loading):not(.ddw-msg--error)")?.scrollIntoView({ block: "center" })');
        await sleep(100);
        screenshots.push(await writeArtifact('phase9-mini-warrior-mobile.png', await capturePng(cdp, { fullPage: false })));
      }
    }
    // Theme switch: dark theme, no image re-fetch, no layout shift.
    const darkReqStart = networkRequests.length;
    await evaluate(cdp, "document.querySelector('.ddw-theme-switch').click()");
    await sleep(220);
    const darkMetrics = await avatarMetrics(cdp);
    const darkAv = darkMetrics.latestAvatar;
    const darkExtraReq = networkRequests.slice(darkReqStart).filter((r) => /mini-warrior|assistant-64|api\/search/.test(r.url));
    const darkOk = darkMetrics.root?.theme === 'dark' && darkAv?.image?.complete && darkAv?.image?.naturalWidth === 512
      && /ddw-mini-avatar/.test(darkAv.className) && darkExtraReq.length === 0;
    report.themes.dark = { ok: darkOk, theme: darkMetrics.root?.theme, state: darkAv?.state, extraRequests: darkExtraReq };
    check('themes:dark-switch-no-refetch', darkOk, report.themes.dark);
    await setViewport(cdp, 1280, 900);
    await sleep(160);
    screenshots.push(await writeArtifact('phase9-mini-warrior-dark.png', await capturePng(cdp, { fullPage: true })));
    await setStoredTheme(cdp, baseUrl, 'light');
    await setViewport(cdp, 1280, 900);
    await setScheme(cdp, 'light');

    // ---- 10 locale conversation check + Turkish light / Arabic RTL screenshots ----
    for (const locale of SUPPORTED_LOCALES) {
      const messages = localeData[locale];
      await navigate(cdp, `${baseUrl}${LOCALE_ROUTES[locale]}`);
      await waitHydrated(cdp);
      await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: '' });
      const hm = await heroMetrics(cdp);
      const heroRtl = locale === 'ar';
      const heroRowOk = hm.exists && hm.root?.lang === messages.htmlLang && hm.root?.dir === messages.dir
        && hm.titleText === messages.welcomeTitle && Number.parseFloat(hm.width) === 96
        && hm.image?.complete && hm.image?.naturalWidth === 512 && hm.eyes?.exists
        && hm.eyes?.animationName === 'ddw-avatar-blink'
        && hm.pauseButton?.text === messages.motionPause && hm.pauseButton?.ariaLabel === messages.motionPause
        && hm.titleRect && hm.rect
        && (heroRtl ? hm.rect.left >= hm.titleRect.right - 1 : hm.rect.right <= hm.titleRect.left + 1)
        && Math.abs(hm.rect.centerY - hm.titleRect.centerY) <= 8.5
        && Math.abs(hm.heroRowRect.centerX - hm.welcomeRect.centerX) <= 2
        && hm.viewport.scrollWidth <= hm.viewport.width + 1
        && !/\b(motionPause|motionResume|welcomeTitle)\b/.test(hm.pauseButton?.text || '');
      report.locales[locale] = { heroOk: heroRowOk, ok: false, dir: hm.root?.dir, lang: hm.root?.lang, state: null, placementOk: false, width: null };
      check(`locale:${locale}:hero-avatar`, heroRowOk, {
        dir: hm.root?.dir, lang: hm.root?.lang, width: hm.width, title: hm.titleText, pause: hm.pauseButton,
        heroRect: hm.rect, titleRect: hm.titleRect,
      });
      const before = await assistantReplyCount(cdp);
      await fillAndSubmit(cdp, '.ddw-composer--welcome .ddw-composer__input', messages.topics.understand.query);
      await waitForReply(cdp, before);
      await waitFor(cdp, `(() => {
        const last = [...document.querySelectorAll('.ddw-mini-avatar')].at(-1);
        return last?.getAttribute('data-state') === 'idle' && last.classList.contains('ddw-mini-avatar--active');
      })()`, 12_000);
      const metrics = await avatarMetrics(cdp);
      const av = metrics.latestAvatar;
      const rtl = locale === 'ar';
      const placementOk = rtl
        ? av?.bubbleRect && av.rect.left > av.bubbleRect.left && av.rect.left >= av.bubbleRect.right - 1
        : av?.bubbleRect && av.rect.right <= av.bubbleRect.left + 1;
      const ok = metrics.root?.lang === messages.htmlLang && metrics.root?.dir === messages.dir
        && metrics.htmlDir === (rtl ? 'rtl' : 'ltr')
        && metrics.avatarCount === 1 && metrics.activeCount === 1 && metrics.staticCount === 0 && metrics.userAvatars === 0
        && av?.state === 'idle' && av.image?.complete && av.image?.naturalWidth === 512
        && av.image?.src.endsWith(AVATAR_ASSET_PATH)
        && av.image?.objectFit === 'contain' && Number.parseFloat(av.width) === 48
        && placementOk && metrics.viewport.scrollWidth <= metrics.viewport.width + 1
        && metrics.roleLabels.length === 1 && metrics.roleLabels[0] === messages.assistantMessageLabel
        && metrics.faviconHref === '/ui/brand/favicon-32.png'
        && metrics.logoHref === '/ui/brand/dmdwarrior-logo-light.png'
        && !/\b(assistantMessageLabel|assistantLoading|assistantNoResults|answerLead)\b/.test(metrics.visibleText);
      report.locales[locale] = { ...report.locales[locale], ok, dir: metrics.root?.dir, lang: metrics.root?.lang, state: av?.state, placementOk, width: av?.width };
      check(`locale:${locale}:avatar-conversation`, ok, report.locales[locale]);
      if (locale === 'tr') {
        screenshots.push(await writeArtifact('phase9-mini-warrior-light.png', await capturePng(cdp, { fullPage: true })));
      }
      if (locale === 'ar') {
        screenshots.push(await writeArtifact('phase9-mini-warrior-ar-rtl.png', await capturePng(cdp, { fullPage: true })));
      }
    }

    // ---- Chinese long follow-up at mobile width ----
    await setViewport(cdp, 320, 844);
    await setScheme(cdp, 'light');
    await navigate(cdp, `${baseUrl}/zh`);
    await waitHydrated(cdp);
    const zh = localeData.zh;
    const zhBefore = await assistantReplyCount(cdp);
    await fillAndSubmit(cdp, '.ddw-composer--welcome .ddw-composer__input', zh.topics.understand.query);
    await waitForReply(cdp, zhBefore);
    const zhBefore2 = await assistantReplyCount(cdp);
    await fillAndSubmit(cdp, '.ddw-composer--followup .ddw-composer__input', '那外显子44呢？');
    await waitForReply(cdp, zhBefore2);
    await evaluate(cdp, `[...document.querySelectorAll('.ddw-mini-avatar')].at(-1)?.scrollIntoView({ block: 'center' })`);
    await waitFor(cdp, `(() => {
      const all = [...document.querySelectorAll('.ddw-mini-avatar')];
      const last = all.at(-1);
      return all.length >= 2 && last?.getAttribute('data-state') === 'idle' && last.classList.contains('ddw-mini-avatar--active');
    })()`, 10_000);
    const zhMetrics = await avatarMetrics(cdp);
    const zhPlacementOk = zhMetrics.avatarCount >= 2 && zhMetrics.activeCount === 1 && zhMetrics.staticCount === zhMetrics.avatarCount - 1
      && zhMetrics.viewport.scrollWidth <= zhMetrics.viewport.width + 1
      && Number.parseFloat(zhMetrics.latestAvatar?.width) === 40
      && zhMetrics.latestAvatar?.image?.complete && zhMetrics.latestAvatar?.image?.naturalWidth === 512;
    check('locale:zh:long-followup-mobile-no-overflow', zhPlacementOk, {
      avatarCount: zhMetrics.avatarCount, activeCount: zhMetrics.activeCount, staticCount: zhMetrics.staticCount,
      scrollWidth: zhMetrics.viewport.scrollWidth, viewport: zhMetrics.viewport.width, size: zhMetrics.latestAvatar?.width,
    });
    screenshots.push(await writeArtifact('phase9-mini-warrior-zh-mobile.png', await capturePng(cdp, { fullPage: true })));

    // ---- CSP / page errors ----
    check('runtime:no-page-exceptions', pageExceptions.length === 0, pageExceptions.slice(0, 5));
    check('runtime:no-csp-errors', cssErrors.length === 0, cssErrors.slice(0, 5));
    check('runtime:no-raw-locale-keys', !/\b(assistantMessageLabel|assistantLoading|assistantPreparing|assistantNoResults|errorNetwork|errorServer)\b/.test((await avatarMetrics(cdp)).visibleText), null);
    report.performance = {
      vitalsAfterFirst,
      resourcesMini: resourceMini,
      assetGzipBytes: report.asset.gzipBytes,
      networkRequests: networkRequests.length,
    };
  } finally {
    if (cdp) {
      try { cdp.close(); } catch { /* ignore */ }
    }
    try { chrome.kill(); } catch { /* ignore */ }
    await new Promise((resolve) => server.close(resolve));
    await sleep(250);
    await rm(profileDir, { recursive: true, force: true }).catch(() => {});
  }

  for (const c of checks) {
    const group = c.name.split(':')[0];
    const g = (checksByGroup[group] ??= { total: 0, passed: 0, failed: 0 });
    g.total++;
    if (c.ok) g.passed++;
    else g.failed++;
  }
  report.checksByGroup = checksByGroup;
  report.summary = {
    checks: checks.length,
    passed: checks.filter((c) => c.ok).length,
    failed: failures.length,
    allPass: failures.length === 0,
  };
  report.failures = failures;
  await writeFile(path.join(ARTIFACTS, 'phase9-mini-warrior.json'), JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify({
    summary: report.summary,
    asset: report.asset,
    responsive: report.responsive,
    themes: report.themes,
    locales: report.locales,
    failed: failures.slice(0, 20),
    screenshots: screenshots.map((s) => s.path),
  }, null, 2));
  if (failures.length > 0) process.exitCode = 1;
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
