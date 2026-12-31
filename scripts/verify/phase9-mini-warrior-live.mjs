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
import {
  AVATAR_ASSET_PATH,
  AVATAR_EYES_SPRITE_PATH,
  AVATAR_EYEBROWS_SPRITE_PATH,
  AVATAR_MOUTH_SPRITE_PATH,
  AVATAR_FALLBACK_PATH,
} from '../../web/ui/avatar-core.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const ARTIFACTS = path.join(ROOT, 'docs', 'phases', 'artifacts');
const BASE = (process.env.AI_BASE_URL || 'https://ai.dmdwarrior.com').replace(/\/+$/, '');
const EXPECTED_INDEX_VERSION = process.env.EXPECTED_INDEX_VERSION
  || (BASE === 'https://ai.dmdwarrior.com' ? 'live-20261231T063806Z' : null);
const COLD_START = process.argv.includes('--cold-start') || process.argv.includes('--watch-deploy');
const WATCH_DEPLOY = process.argv.includes('--watch-deploy');
const COLD_START_WAIT_MS = Number(process.env.COLD_START_WAIT_MS || 360000);
const DEPLOY_WATCH_TIMEOUT_MS = Number(process.env.DEPLOY_WATCH_TIMEOUT_MS || 180000);
const USER_AGENT = 'DMDWarriorAI-mini-warrior-live-smoke/2.0 (+https://ai.dmdwarrior.com)';
const FACE_LAYERS = [
  'eyes', 'eyes-gaze-left', 'eyes-gaze-right', 'eyes-squint',
  'brows', 'brows-both', 'brows-one',
  'mouth', 'mouth-wide', 'mouth-thinking',
];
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

async function setReducedMotion(cdp, enabled) {
  const features = [{ name: 'prefers-color-scheme', value: 'light' }];
  if (enabled) features.push({ name: 'prefers-reduced-motion', value: 'reduce' });
  await cdp.send('Emulation.setEmulatedMedia', { features });
  await sleep(80);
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
      return { left: r.left + window.scrollX, right: r.right + window.scrollX, top: r.top + window.scrollY, bottom: r.bottom + window.scrollY, width: r.width, height: r.height, centerX: r.left + window.scrollX + r.width / 2, centerY: r.top + window.scrollY + r.height / 2 };
    };
    const root = q('.ddw-root');
    const avatars = all('.ddw-mini-avatar');
    const read = (el) => {
      const image = q('.ddw-mini-avatar__image', el);
      const glow = q('.ddw-mini-avatar__glow', el);
      const orbit = q('.ddw-mini-avatar__orbit', el);
      const body = q('.ddw-mini-avatar__body', el);
      const bubble = el.closest('.ddw-msg')?.querySelector('.ddw-msg__bubble');
      const cs = getComputedStyle(el);
      const is = image ? getComputedStyle(image) : null;
      const gs = glow ? getComputedStyle(glow) : null;
      const os = orbit ? getComputedStyle(orbit) : null;
      const bs = body ? getComputedStyle(body) : null;
      const layers = {};
      for (const name of ${JSON.stringify(FACE_LAYERS)}) {
        const node = q('.ddw-mini-avatar__' + name, el);
        const ls = node ? getComputedStyle(node) : null;
        layers[name] = node ? {
          exists: true, opacity: ls.opacity, animationName: ls.animationName, animationDuration: ls.animationDuration,
          animationPlayState: ls.animationPlayState, backgroundImage: ls.backgroundImage,
          backgroundPositionX: ls.backgroundPositionX, backgroundSize: ls.backgroundSize, display: ls.display,
        } : null;
      }
      return {
        tagName: el.tagName,
        state: el.getAttribute('data-state'),
        className: el.className,
        active: el.classList.contains('ddw-mini-avatar--active'),
        calm: el.classList.contains('ddw-mini-avatar--calm'),
        static: el.classList.contains('ddw-mini-avatar--static'),
        fallback: el.classList.contains('ddw-mini-avatar--fallback'),
        unavailable: el.classList.contains('ddw-mini-avatar--unavailable'),
        dataPhase: el.getAttribute('data-avatar-phase'),
        ariaHidden: el.getAttribute('aria-hidden'),
        role: el.getAttribute('role'),
        tabindex: el.getAttribute('tabindex'),
        ariaLabel: el.getAttribute('aria-label'),
        ariaPressed: el.getAttribute('aria-pressed'),
        rect: rect(el),
        bubbleRect: rect(bubble),
        width: cs.width, height: cs.height,
        borderRadius: cs.borderRadius, backgroundColor: cs.backgroundColor, boxShadow: cs.boxShadow,
        animationName: cs.animationName, animationDuration: cs.animationDuration, animationPlayState: cs.animationPlayState,
        offscreen: el.getAttribute('data-motion-offscreen') === 'true',
        body: body ? { animationName: bs.animationName, animationDuration: bs.animationDuration, animationPlayState: bs.animationPlayState } : null,
        image: image ? {
          srcAttr: image.getAttribute('src'), src: image.src,
          alt: image.alt, width: image.width, height: image.height,
          naturalWidth: image.naturalWidth, naturalHeight: image.naturalHeight,
          complete: image.complete, objectFit: is.objectFit, borderRadius: is.borderRadius,
          animationName: is.animationName, animationPlayState: is.animationPlayState,
        } : null,
        glow: glow ? { exists: true, opacity: gs.opacity, animationName: gs.animationName, animationPlayState: gs.animationPlayState } : null,
        orbit: orbit ? { exists: true, opacity: os.opacity, animationName: os.animationName, animationPlayState: os.animationPlayState, display: os.display } : null,
        layers,
      };
    };
    return {
      viewport: { width: window.innerWidth, height: window.innerHeight, scrollWidth: document.documentElement.scrollWidth, bodyScrollWidth: document.body.scrollWidth },
      root: root ? {
        theme: root.getAttribute('data-theme'), dir: root.getAttribute('dir'), lang: root.getAttribute('lang'),
        busy: root.getAttribute('aria-busy'), motionPaused: root.classList.contains('ddw-motion-paused'),
      } : null,
      htmlDir: document.documentElement.dir,
      avatarCount: avatars.length,
      activeCount: avatars.filter((el) => el.classList.contains('ddw-mini-avatar--active')).length,
      calmCount: avatars.filter((el) => el.classList.contains('ddw-mini-avatar--calm')).length,
      staticCount: avatars.filter((el) => el.classList.contains('ddw-mini-avatar--static')).length,
      avatars: avatars.map(read),
      latestAvatar: avatars.length ? read(avatars[avatars.length - 1]) : null,
      userAvatars: all('.ddw-msg--user .ddw-mini-avatar').length,
      motionToggleCount: all('.ddw-motion-toggle').length,
      faviconHref: q('link[rel="icon"]')?.getAttribute('href') || null,
      logoHref: q('.ddw-logo--light')?.getAttribute('src') || null,
      roleLabels: all('.ddw-msg--assistant .ddw-msg__role').map((el) => el.textContent.trim()),
      visibleText: root?.innerText || '',
      vitals: window.__ddwMiniVitals || null,
    };
  })()`);
}

async function heroMetrics(cdp) {
  return evaluate(cdp, `(() => {
    const q = (s, root = document) => root.querySelector(s);
    const all = (s, root = document) => [...root.querySelectorAll(s)];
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
      exists: false, welcomeHidden: welcome?.hidden ?? null,
      titleRect, titleText: title?.textContent?.trim() || '', welcomeRect, heroRowRect,
      motionToggleCount: all('.ddw-motion-toggle').length,
      viewport: { width: window.innerWidth, height: window.innerHeight, scrollWidth: document.documentElement.scrollWidth },
      root: root ? { theme: root.getAttribute('data-theme'), dir: root.getAttribute('dir'), lang: root.getAttribute('lang'), motionPaused: root.classList.contains('ddw-motion-paused') } : null,
    };
    const body = q('.ddw-mini-avatar__body', hero);
    const image = q('.ddw-mini-avatar__image', hero);
    const glow = q('.ddw-mini-avatar__glow', hero);
    const orbit = q('.ddw-mini-avatar__orbit', hero);
    const cs = getComputedStyle(hero);
    const bs = body ? getComputedStyle(body) : null;
    const is = image ? getComputedStyle(image) : null;
    const gs = glow ? getComputedStyle(glow) : null;
    const os = orbit ? getComputedStyle(orbit) : null;
    const ga = glow ? getComputedStyle(glow, '::after') : null;
    const layers = {};
    for (const name of ${JSON.stringify(FACE_LAYERS)}) {
      const node = q('.ddw-mini-avatar__' + name, hero);
      const ls = node ? getComputedStyle(node) : null;
      layers[name] = node ? {
        exists: true, opacity: ls.opacity, animationName: ls.animationName, animationDuration: ls.animationDuration,
        animationPlayState: ls.animationPlayState, backgroundImage: ls.backgroundImage,
        backgroundPositionX: ls.backgroundPositionX, backgroundSize: ls.backgroundSize, display: ls.display,
      } : null;
    }
    return {
      exists: true,
      welcomeHidden: welcome?.hidden ?? null,
      rect: heroRect,
      titleRect,
      titleText: title?.textContent?.trim() || '',
      welcomeRect,
      heroRowRect,
      root: root ? { theme: root.getAttribute('data-theme'), dir: root.getAttribute('dir'), lang: root.getAttribute('lang'), motionPaused: root.classList.contains('ddw-motion-paused') } : null,
      viewport: { width: window.innerWidth, height: window.innerHeight, scrollWidth: document.documentElement.scrollWidth },
      tagName: hero.tagName, type: hero.getAttribute('type'),
      className: hero.className,
      ariaHidden: hero.getAttribute('aria-hidden'), ariaLabel: hero.getAttribute('aria-label'), ariaPressed: hero.getAttribute('aria-pressed'),
      dataAvatar: hero.getAttribute('data-avatar'),
      width: cs.width, height: cs.height, display: cs.display,
      borderRadius: cs.borderRadius, backgroundColor: cs.backgroundColor, boxShadow: cs.boxShadow,
      animationName: cs.animationName, animationDuration: cs.animationDuration, animationPlayState: cs.animationPlayState,
      offscreen: hero.getAttribute('data-motion-offscreen') === 'true',
      fallback: hero.classList.contains('ddw-hero-avatar--fallback'),
      unavailable: hero.classList.contains('ddw-hero-avatar--unavailable'),
      motionToggleCount: all('.ddw-motion-toggle').length,
      body: body ? { animationName: bs.animationName, animationDuration: bs.animationDuration, animationPlayState: bs.animationPlayState } : null,
      image: image ? {
        srcAttr: image.getAttribute('src'), src: image.src, alt: image.alt,
        width: image.width, height: image.height, naturalWidth: image.naturalWidth, naturalHeight: image.naturalHeight,
        complete: image.complete, objectFit: is.objectFit, animationName: is.animationName, animationPlayState: is.animationPlayState,
      } : null,
      glow: glow ? { exists: true, opacity: gs.opacity, animationName: gs.animationName, animationPlayState: gs.animationPlayState, afterAnimationName: ga?.animationName } : null,
      orbit: orbit ? { exists: true, opacity: os.opacity, animationName: os.animationName, animationPlayState: os.animationPlayState, display: os.display } : null,
      layers,
    };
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
      if (!anims[key]) return { found: false, noAnimation: key };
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
    return { found: true, frames };
  })()`);
}

async function sampleBlinkFrames(cdp, selector) {
  return evaluate(cdp, `(() => {
    const eyes = document.querySelector(${JSON.stringify(selector)});
    if (!eyes) return { found: false, reason: 'no_eyes_layer' };
    const anim = eyes.getAnimations().find((a) => a.animationName === 'ddw-avatar-blink');
    if (!anim) return { found: false, animations: eyes.getAnimations().map((a) => a.animationName) };
    const previousTime = anim.currentTime;
    const wasRunning = anim.playState === 'running';
    anim.pause();
    const sample = (ms) => { anim.currentTime = ms; return getComputedStyle(eyes).backgroundPositionX; };
    const frames = {
      open1: sample(1000), half1: sample(2270), closed1: sample(2350), half2: sample(2410), open2: sample(2500),
      half2nd: sample(6960), closed2nd: sample(7040), half3rd: sample(11280), closed3rd: sample(11340), open3rd: sample(11460),
    };
    anim.currentTime = previousTime ?? 0;
    if (wasRunning) anim.play();
    const timing = anim.effect.getTiming();
    return { found: true, animationName: anim.animationName, duration: timing.duration, frames };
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
  const localEyes = await readFile(path.join(ROOT, 'web', 'ui', 'brand', 'mini-warrior-ai-eyes-sprite.png'));
  const asset = await req(AVATAR_ASSET_PATH, { headers: { Origin: origin } });
  check('asset:live-mini-warrior-512', asset.http === 200 && /image\/png/.test(asset.headers.get('content-type') || '')
    && asset.buf.length === localAvatar.length && asset.buf.equals(localAvatar)
    && asset.headers.get('access-control-allow-origin') === origin
    && /noindex/.test(asset.headers.get('x-robots-tag') || '')
    && /max-age=3600/.test(asset.headers.get('cache-control') || ''), {
    http: asset.http, bytes: asset.buf.length, sha256: sha256(asset.buf),
    cache: asset.headers.get('cache-control'), robots: asset.headers.get('x-robots-tag'),
  });
  const eyesAsset = await req(AVATAR_EYES_SPRITE_PATH, { headers: { Origin: origin } });
  const eyebrowsAsset = await req(AVATAR_EYEBROWS_SPRITE_PATH, { headers: { Origin: origin } });
  const mouthAsset = await req(AVATAR_MOUTH_SPRITE_PATH, { headers: { Origin: origin } });
  for (const [label, response, file] of [
    ['eyes-sprite', eyesAsset, localEyes],
    ['eyebrows-sprite', eyebrowsAsset, await readFile(path.join(ROOT, 'web', 'ui', 'brand', 'mini-warrior-ai-eyebrows-sprite.png'))],
    ['mouth-sprite', mouthAsset, await readFile(path.join(ROOT, 'web', 'ui', 'brand', 'mini-warrior-ai-mouth-sprite.png'))],
  ]) {
    check(`asset:live-mini-warrior-${label}`, response.http === 200 && /image\/png/.test(response.headers.get('content-type') || '')
      && response.buf.length === file.length && response.buf.equals(file)
      && response.headers.get('access-control-allow-origin') === origin
      && /noindex/.test(response.headers.get('x-robots-tag') || '')
      && /max-age=3600/.test(response.headers.get('cache-control') || ''), {
      http: response.http, bytes: response.buf.length, sha256: sha256(response.buf),
    });
  }

  const core = await req('/ui/avatar-core.js', { headers: { Origin: origin } });
  check('code:live-avatar-core', core.http === 200 && /javascript/.test(core.headers.get('content-type') || '')
    && core.text.includes(AVATAR_ASSET_PATH) && core.text.includes(AVATAR_EYES_SPRITE_PATH)
    && core.text.includes(AVATAR_EYEBROWS_SPRITE_PATH) && core.text.includes(AVATAR_MOUTH_SPRITE_PATH) && core.text.includes('AVATAR_STATES')
    && core.headers.get('access-control-allow-origin') === origin
    && /noindex/.test(core.headers.get('x-robots-tag') || ''), { http: core.http, bytes: core.text.length });

  const css = await req('/ui/app.css', { headers: { Origin: origin } });
  check('code:live-css-mini-avatar', css.http === 200 && /text\/css/.test(css.headers.get('content-type') || '')
    && css.text.includes('.ddw-mini-avatar') && css.text.includes('ddw-avatar-ready')
    && css.text.includes('.ddw-hero-avatar') && css.text.includes('mini-warrior-ai-eyes-sprite.png')
    && css.text.includes('mini-warrior-ai-eyebrows-sprite.png') && css.text.includes('mini-warrior-ai-mouth-sprite.png')
    && css.text.includes('ddw-mini-avatar__mouth-thinking') && css.text.includes('ddw-mini-avatar--calm')
    && css.text.includes('ddw-avatar-blink') && css.text.includes('prefers-reduced-motion')
    && !css.text.includes('ddw-motion-toggle')
    && /noindex/.test(css.headers.get('x-robots-tag') || ''), { bytes: css.text.length });

  const app = await req('/ui/ui-app.js', { headers: { Origin: origin } });
  check('code:live-ui-app-mini-avatar', app.http === 200 && /javascript/.test(app.headers.get('content-type') || '')
    && app.text.includes('ddw-mini-avatar') && app.text.includes('data-avatar') && app.text.includes('avatar-core.js')
    && app.text.includes('createHeroAvatar') && app.text.includes('data-avatar-phase')
    && app.text.includes('ddw-mini-avatar__brows-both')
    && app.text.includes('ddw-mini-avatar__mouth-wide') && !app.text.includes('createMotionToggle')
    && !app.text.includes('ddw-motion-toggle')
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
    reports.heroLocales = {};
    reports.heroResponsive = {};
    reports.responsive = {};
    const en = localeData.en;
    let firstEnMetrics = null;
    let traceEvents = [];

    for (const locale of SUPPORTED_LOCALES) {
      const messages = localeData[locale];
      await navigate(cdp, `${BASE}${LOCALE_ROUTES[locale]}`);
      await waitHydrated(cdp);
      await waitFor(cdp, '(() => { const img = document.querySelector(".ddw-hero-avatar .ddw-mini-avatar__image"); return Boolean(img && img.complete && img.naturalWidth === 512); })()', 10_000);
      const hm = await heroMetrics(cdp);
      const heroRtl = isRtlLocale(locale);
      const heroLayoutOk = hm.exists
        && hm.root?.lang === messages.htmlLang && hm.root?.dir === messages.dir
        && hm.titleText === messages.welcomeTitle
        && Number.parseFloat(hm.width) === 96 && Number.parseFloat(hm.height) === 96
        && hm.tagName === 'BUTTON' && hm.type === 'button' && hm.ariaHidden === null
        && hm.ariaLabel === messages.motionPause && hm.ariaPressed === 'false'
        && hm.dataAvatar === 'mini-warrior-ai' && hm.motionToggleCount === 0
        && hm.image?.complete && hm.image?.naturalWidth === 512 && hm.image?.naturalHeight === 512
        && hm.image?.objectFit === 'contain' && hm.image?.alt === ''
        && hm.borderRadius === '0px' && hm.backgroundColor === 'rgba(0, 0, 0, 0)' && hm.boxShadow === 'none'
        && hm.layers.eyes?.exists && /ddw-avatar-blink/.test(hm.layers.eyes?.animationName || '')
        && /mini-warrior-ai-eyes-sprite\.png/.test(hm.layers.eyes?.backgroundImage || '')
        && hm.layers.brows?.exists && hm.layers['brows-both']?.exists && hm.layers.mouth?.exists
        && hm.layers['mouth-wide']?.exists && hm.layers['mouth-thinking']?.exists
        && /mini-warrior-ai-eyebrows-sprite\.png/.test(hm.layers['brows-both']?.backgroundImage || '')
        && /mini-warrior-ai-mouth-sprite\.png/.test(hm.layers['mouth-wide']?.backgroundImage || '')
        && hm.rect && hm.titleRect
        && (heroRtl ? hm.rect.left >= hm.titleRect.right - 1 : hm.rect.right <= hm.titleRect.left + 1)
        && Math.abs(hm.rect.centerY - hm.titleRect.centerY) <= 8.5
        && Math.abs(hm.heroRowRect.centerX - hm.welcomeRect.centerX) <= 2.5
        && hm.viewport.scrollWidth <= hm.viewport.width + 1;
      reports.heroLocales[locale] = { ok: heroLayoutOk, lang: hm.root?.lang, dir: hm.root?.dir, width: hm.width, title: hm.titleText };
      check(`hero:${locale}:live-homepage`, heroLayoutOk, reports.heroLocales[locale]);

      if (locale === 'en') {
        const liveAnimations = /ddw-hero-float/.test(hm.animationName || '') && hm.animationDuration === '4.6s'
          && /ddw-hero-sway/.test(hm.body?.animationName || '')
          && /ddw-avatar-blink/.test(hm.layers.eyes?.animationName || '') && hm.layers.eyes?.animationDuration === '15s'
          && hm.layers.eyes?.backgroundSize === '600% 100%'
          && /ddw-avatar-gaze-left/.test(hm.layers['eyes-gaze-left']?.animationName || '')
          && /ddw-avatar-gaze-right/.test(hm.layers['eyes-gaze-right']?.animationName || '')
          && /ddw-face-squint/.test(hm.layers['eyes-squint']?.animationName || '')
          && /ddw-face-brows-both/.test(hm.layers['brows-both']?.animationName || '')
          && /ddw-face-smile-wide/.test(hm.layers['mouth-wide']?.animationName || '')
          && hm.layers.brows?.opacity === '1' && hm.layers.mouth?.opacity === '1'
          && /ddw-avatar-orbit/.test(hm.orbit?.animationName || '')
          && /ddw-hero-glow/.test(hm.glow?.animationName || '')
          && /ddw-hero-eye-light/.test(hm.glow?.afterAnimationName || '');
        check('hero:en:live-continuous-animations', liveAnimations, {
          wrapper: hm.animationName, body: hm.body?.animationName, layers: hm.layers, orbit: hm.orbit, glow: hm.glow,
        });
        const heroBlink = await sampleBlinkFrames(cdp, '.ddw-hero-avatar .ddw-mini-avatar__eyes');
        check('hero:en:live-blink-frames', heroBlink.found === true && heroBlink.duration === 15000
          && heroBlink.frames?.open1 === '0%' && heroBlink.frames?.half1 === '20%' && heroBlink.frames?.closed1 === '40%'
          && heroBlink.frames?.half2 === '20%' && heroBlink.frames?.open2 === '0%'
          && heroBlink.frames?.closed2nd === '40%' && heroBlink.frames?.open3rd === '0%', heroBlink);
        const heroExpr = await sampleHeroExpression(cdp);
        check('hero:en:live-expression-sequence', heroExpr.found === true
          && heroExpr.frames.normal.wide === 0 && heroExpr.frames.normal.brows === 0 && heroExpr.frames.normal.squint === 0
          && heroExpr.frames.smileBrowsSquint.wide >= 0.9 && heroExpr.frames.smileBrowsSquint.brows >= 0.9 && heroExpr.frames.smileBrowsSquint.squint >= 0.85
          && heroExpr.frames.coordinatedBlink.eyeFrame === '40%'
          && heroExpr.frames.backToNormal.wide <= 0.05 && heroExpr.frames.backToNormal.brows <= 0.05 && heroExpr.frames.backToNormal.squint <= 0.05, heroExpr);
        screenshots.push(await writeArtifact('phase9-mini-warrior-live-hero-desktop.png', await capturePng(cdp, { fullPage: false })));

        await evaluate(cdp, "document.querySelector('.ddw-hero-avatar').click()");
        await sleep(90);
        const pausedHero = await heroMetrics(cdp);
        const pausedParts = await evaluate(cdp, `(() => {
          const sels = ['.ddw-hero-avatar', '.ddw-hero-avatar .ddw-mini-avatar__body', '.ddw-hero-avatar .ddw-mini-avatar__eyes', '.ddw-hero-avatar .ddw-mini-avatar__brows-both', '.ddw-hero-avatar .ddw-mini-avatar__mouth-wide', '.ddw-hero-avatar .ddw-mini-avatar__glow', '.ddw-hero-avatar .ddw-mini-avatar__orbit'];
          return sels.map((s) => ({ s, state: getComputedStyle(document.querySelector(s)).animationPlayState }));
        })()`);
        check('hero:en:pause-pauses', pausedHero.root?.motionPaused === true
          && pausedHero.ariaPressed === 'true' && pausedHero.ariaLabel === en.motionResume
          && pausedHero.motionToggleCount === 0
          && pausedParts.every((p) => p.state === 'paused'), { hero: { label: pausedHero.ariaLabel, pressed: pausedHero.ariaPressed }, parts: pausedParts });
        await evaluate(cdp, "document.querySelector('.ddw-hero-avatar').click()");
        await sleep(90);
        const resumedHero = await heroMetrics(cdp);
        const resumedParts = await evaluate(cdp, `(() => {
          const sels = ['.ddw-hero-avatar', '.ddw-hero-avatar .ddw-mini-avatar__body', '.ddw-hero-avatar .ddw-mini-avatar__eyes'];
          return sels.map((s) => ({ s, state: getComputedStyle(document.querySelector(s)).animationPlayState }));
        })()`);
        check('hero:en:pause-resumes', resumedHero.root?.motionPaused === false
          && resumedHero.ariaPressed === 'false' && resumedHero.ariaLabel === en.motionPause
          && resumedParts.every((p) => p.state === 'running'), { hero: { label: resumedHero.ariaLabel, pressed: resumedHero.ariaPressed }, parts: resumedParts });

        const darkHeroNetStart = networkRequests.length;
        await evaluate(cdp, "document.querySelector('.ddw-theme-switch').click()");
        await waitFor(cdp, 'document.querySelector(".ddw-root")?.getAttribute("data-theme") === "dark"', 4000);
        await sleep(120);
        const darkHero = await heroMetrics(cdp);
        const darkHeroReq = networkRequests.slice(darkHeroNetStart).filter((r) => /mini-warrior|avatar-core|api\/search/.test(r.url));
        check('hero:en:dark-theme-no-refetch', darkHero.root?.theme === 'dark'
          && darkHero.image?.complete && darkHero.image?.naturalWidth === 512
          && darkHero.layers.eyes?.exists && darkHero.layers['mouth-wide']?.exists && darkHeroReq.length === 0, { theme: darkHero.root?.theme, extraRequests: darkHeroReq });
        screenshots.push(await writeArtifact('phase9-mini-warrior-live-hero-dark.png', await capturePng(cdp, { fullPage: false })));
        await evaluate(cdp, "document.querySelector('.ddw-theme-switch').click()");
        await waitFor(cdp, 'document.querySelector(".ddw-root")?.getAttribute("data-theme") === "light"', 4000);

        for (const width of [320, 375, 768, 1024, 1280, 1920]) {
          await setViewport(cdp, width, width <= 480 ? 844 : 900);
          await sleep(140);
          const h = await heroMetrics(cdp);
          const expected = width <= 680 ? 72 : width <= 1024 ? 84 : 96;
          const sizeOk = Math.abs(Number.parseFloat(h.width || 0) - expected) <= 0.6
            && Math.abs(Number.parseFloat(h.height || 0) - expected) <= 0.6;
          const stacked = width <= 680;
          const layoutOk = h.rect && h.titleRect && h.heroRowRect
            && (stacked
              ? h.rect.bottom <= h.titleRect.top + 1
              : h.rect.right <= h.titleRect.left + 1 && Math.abs(h.rect.centerY - h.titleRect.centerY) <= 8.5)
            && Math.abs(h.heroRowRect.centerX - h.welcomeRect.centerX) <= 2.5
            && h.viewport.scrollWidth <= h.viewport.width + 1
            && h.rect.left >= -1 && h.rect.right <= h.viewport.width + 1
            && h.tagName === 'BUTTON' && h.motionToggleCount === 0
            && h.image?.complete && h.image?.naturalWidth === 512 && h.layers.eyes?.exists && h.layers['mouth-wide']?.exists;
          reports.heroResponsive[width] = {
            ok: sizeOk && layoutOk, expected, width: h.width, height: h.height, stacked, scrollWidth: h.viewport.scrollWidth,
          };
          check(`hero:live-responsive:${width}`, sizeOk && layoutOk, reports.heroResponsive[width]);
          if (width === 375) {
            await evaluate(cdp, 'window.scrollTo(0, 0)');
            await sleep(80);
            screenshots.push(await writeArtifact('phase9-mini-warrior-live-hero-mobile.png', await capturePng(cdp, { fullPage: false })));
          }
        }
        await setViewport(cdp, 1280, 900);
        await sleep(100);

        await setReducedMotion(cdp, true);
        const reducedHero = await heroMetrics(cdp);
        const reducedHeroFaceOk = FACE_LAYERS.every((name) => reducedHero.layers[name]?.animationName === 'none')
          && reducedHero.layers.eyes?.backgroundPositionX === '0%'
          && reducedHero.layers.brows?.opacity === '1' && reducedHero.layers.mouth?.opacity === '1'
          && ['eyes-gaze-left', 'eyes-gaze-right', 'eyes-squint', 'brows-both', 'brows-one', 'mouth-wide', 'mouth-thinking']
            .every((name) => reducedHero.layers[name]?.opacity === '0');
        check('hero:en:reduced-motion-static', reducedHero.animationName === 'none' && reducedHero.body?.animationName === 'none'
          && reducedHeroFaceOk && reducedHero.motionToggleCount === 0
          && reducedHero.glow?.animationName === 'none' && reducedHero.glow?.afterAnimationName === 'none'
          && reducedHero.orbit?.display === 'none'
          && reducedHero.image?.complete && reducedHero.image?.naturalWidth === 512, {
          wrapper: reducedHero.animationName, body: reducedHero.body?.animationName, layers: reducedHero.layers,
          glow: reducedHero.glow, orbit: reducedHero.orbit,
        });
        screenshots.push(await writeArtifact('phase9-mini-warrior-live-reduced-motion.png', await capturePng(cdp, { fullPage: false })));
        await setReducedMotion(cdp, false);
        await sleep(80);
      }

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
            active: pm.latestAvatar?.active,
            calm: pm.latestAvatar?.calm,
            bodyAnimation: pm.latestAvatar?.body?.animationName,
            imageAnimation: pm.latestAvatar?.image?.animationName,
            glowAnimation: pm.latestAvatar?.glow?.animationName,
            orbitAnimation: pm.latestAvatar?.orbit?.animationName,
            width: pm.latestAvatar?.width,
            imageComplete: pm.latestAvatar?.image?.complete,
            mouthThinkingOpacity: pm.latestAvatar?.layers?.['mouth-thinking']?.opacity,
            browsOneOpacity: pm.latestAvatar?.layers?.['brows-one']?.opacity,
            browsBothOpacity: pm.latestAvatar?.layers?.['brows-both']?.opacity,
            mouthWideOpacity: pm.latestAvatar?.layers?.['mouth-wide']?.opacity,
            eyesSquintOpacity: pm.latestAvatar?.layers?.['eyes-squint']?.opacity,
            gazeLeftAnimation: pm.latestAvatar?.layers?.['eyes-gaze-left']?.animationName,
            gazeRightAnimation: pm.latestAvatar?.layers?.['eyes-gaze-right']?.animationName,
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
      const trace = await evaluate(cdp, 'window.__ddwAvatarTrace?.events?.map((e) => ({ state: e.state, active: e.active, calm: e.calm, static: e.static, fallback: e.fallback })) || []');
      const rtl = isRtlLocale(locale);
      const av = metrics.latestAvatar;
      const traceOk = trace.some((e) => e.state === 'processing')
        && trace.some((e) => e.state === 'ready' && e.active)
        && trace.some((e) => e.state === 'idle' && e.active);
      const idleAnimated = /ddw-avatar-idle/.test(av?.body?.animationName || '')
        && /ddw-avatar-idle-glow/.test(av?.glow?.animationName || '')
        && /ddw-avatar-blink/.test(av?.layers?.eyes?.animationName || '')
        && /ddw-avatar-gaze-left/.test(av?.layers?.['eyes-gaze-left']?.animationName || '')
        && /ddw-avatar-gaze-right/.test(av?.layers?.['eyes-gaze-right']?.animationName || '')
        && /ddw-face-squint/.test(av?.layers?.['eyes-squint']?.animationName || '')
        && /ddw-face-brows-both/.test(av?.layers?.['brows-both']?.animationName || '')
        && /ddw-face-smile-wide/.test(av?.layers?.['mouth-wide']?.animationName || '')
        && /mini-warrior-ai-eyes-sprite\.png/.test(av?.layers?.eyes?.backgroundImage || '')
        && /mini-warrior-ai-eyebrows-sprite\.png/.test(av?.layers?.['brows-both']?.backgroundImage || '')
        && /mini-warrior-ai-mouth-sprite\.png/.test(av?.layers?.['mouth-wide']?.backgroundImage || '');
      const ok = metrics.root?.lang === messages.htmlLang && metrics.root?.dir === messages.dir
        && metrics.htmlDir === (rtl ? 'rtl' : 'ltr')
        && metrics.avatarCount === 1 && metrics.activeCount === 1 && metrics.calmCount === 0 && metrics.staticCount === 0 && metrics.userAvatars === 0
        && metrics.motionToggleCount === 0
        && av?.state === 'idle' && av.active && !av.calm && !av.static && !av.fallback
        && av.role === 'button' && av.tabindex === '0' && av.ariaHidden === null
        && av.ariaLabel === messages.motionPause && av.ariaPressed === 'false' && Boolean(av.dataPhase)
        && av.image?.alt === ''
        && av.image?.complete && av.image?.naturalWidth === 512 && av.image?.naturalHeight === 512
        && av.image?.src === resourceUrl && av.image?.objectFit === 'contain'
        && av.image && av.image.srcAttr === AVATAR_ASSET_PATH
        && Number.parseFloat(av.width) === 48 && Number.parseFloat(av.height) === 48
        && av.borderRadius === '0px' && av.backgroundColor === 'rgba(0, 0, 0, 0)' && av.boxShadow === 'none'
        && idleAnimated && traceOk && validPlacement(metrics, rtl)
        && metrics.viewport.scrollWidth <= metrics.viewport.width + 1
        && metrics.roleLabels.length === 1 && metrics.roleLabels[0] === messages.assistantMessageLabel
        && metrics.faviconHref === '/ui/brand/favicon-32.png'
        && metrics.logoHref === '/ui/brand/dmdwarrior-logo-light.png'
        && !/\b(assistantMessageLabel|assistantLoading|assistantPreparing|assistantNoResults|answerLead|motionPause|motionResume)\b/.test(metrics.visibleText);
      reports.locales[locale] = {
        ok, dir: metrics.root?.dir, lang: metrics.root?.lang, state: av?.state,
        width: av?.width, imageComplete: av?.image?.complete, naturalWidth: av?.image?.naturalWidth,
        idleAnimated, traceOk, placementOk: validPlacement(metrics, rtl),
      };
      check(`locale:${locale}:live-conversation-avatar`, ok, reports.locales[locale]);

      if (locale === 'en') {
        await evaluate(cdp, `[...document.querySelectorAll('.ddw-mini-avatar')].at(-1)?.scrollIntoView({ block: 'center' })`);
        await sleep(120);
        const heroWhileChat = await heroMetrics(cdp);
        check('hero:en:paused-while-chat-active', heroWhileChat.welcomeHidden === true && heroWhileChat.offscreen === true
          && heroWhileChat.animationPlayState === 'paused' && heroWhileChat.body?.animationPlayState === 'paused'
          && heroWhileChat.layers.eyes?.animationPlayState === 'paused', {
          welcomeHidden: heroWhileChat.welcomeHidden, offscreen: heroWhileChat.offscreen,
          wrapper: heroWhileChat.animationPlayState, body: heroWhileChat.body?.animationPlayState, eyes: heroWhileChat.layers.eyes?.animationPlayState,
        });

        await evaluate(cdp, "[...document.querySelectorAll('.ddw-mini-avatar')].at(-1).click()");
        await sleep(90);
        const charPaused = await avatarMetrics(cdp);
        const charPausedAv = charPaused.latestAvatar;
        check('chat:en:character-click-pause', charPaused.root?.motionPaused === true
          && charPaused.motionToggleCount === 0
          && charPausedAv?.ariaPressed === 'true' && charPausedAv?.ariaLabel === en.motionResume
          && charPausedAv?.body?.animationPlayState === 'paused'
          && charPausedAv?.layers.eyes?.animationPlayState === 'paused'
          && charPausedAv?.layers['mouth-wide']?.animationPlayState === 'paused'
          && charPausedAv?.glow?.animationPlayState === 'paused', {
          root: charPaused.root, label: charPausedAv?.ariaLabel, pressed: charPausedAv?.ariaPressed,
          body: charPausedAv?.body, eyes: charPausedAv?.layers.eyes, glow: charPausedAv?.glow,
        });
        await evaluate(cdp, "[...document.querySelectorAll('.ddw-mini-avatar')].at(-1).click()");
        await sleep(90);
        const charResumed = await avatarMetrics(cdp);
        const charResumedAv = charResumed.latestAvatar;
        check('chat:en:character-click-resume', charResumed.root?.motionPaused === false
          && charResumedAv?.ariaPressed === 'false' && charResumedAv?.ariaLabel === en.motionPause
          && charResumedAv?.body?.animationPlayState === 'running'
          && charResumedAv?.layers.eyes?.animationPlayState === 'running', {
          root: charResumed.root, label: charResumedAv?.ariaLabel, pressed: charResumedAv?.ariaPressed,
          body: charResumedAv?.body, eyes: charResumedAv?.layers.eyes,
        });

        await setReducedMotion(cdp, true);
        const reducedChat = await avatarMetrics(cdp);
        const reducedChatAv = reducedChat.latestAvatar;
        const reducedChatFaceOk = FACE_LAYERS.every((name) => reducedChatAv?.layers[name]?.animationName === 'none')
          && reducedChatAv?.layers.eyes?.backgroundPositionX === '0%'
          && reducedChatAv?.layers.brows?.opacity === '1' && reducedChatAv?.layers.mouth?.opacity === '1'
          && ['eyes-gaze-left', 'eyes-gaze-right', 'eyes-squint', 'brows-both', 'brows-one', 'mouth-wide', 'mouth-thinking']
            .every((name) => reducedChatAv?.layers[name]?.opacity === '0');
        check('chat:en:reduced-motion-static', reducedChatAv?.animationName === 'none'
          && reducedChatAv?.body?.animationName === 'none' && reducedChatFaceOk
          && reducedChatAv?.glow?.animationName === 'none'
          && reducedChatAv?.orbit?.display === 'none'
          && reducedChat.motionToggleCount === 0, {
          wrapper: reducedChatAv?.animationName, body: reducedChatAv?.body?.animationName,
          layers: reducedChatAv?.layers, glow: reducedChatAv?.glow?.animationName,
          orbit: reducedChatAv?.orbit?.display,
        });
        await setReducedMotion(cdp, false);
        await sleep(80);

        firstEnMetrics = metrics;
        traceEvents = trace;
        reports.processingSample = processingSample;
        if (processingSample) {
          check('animation:processing-live', processingSample.state === 'processing'
            && processingSample.active === true && processingSample.calm === false
            && /ddw-avatar-think/.test(processingSample.bodyAnimation || '')
            && /ddw-avatar-eye-pulse/.test(processingSample.imageAnimation || '')
            && /ddw-avatar-pulse/.test(processingSample.glowAnimation || '')
            && /ddw-avatar-orbit/.test(processingSample.orbitAnimation || '')
            && processingSample.mouthThinkingOpacity === '1' && processingSample.browsOneOpacity === '1'
            && processingSample.browsBothOpacity === '0' && processingSample.mouthWideOpacity === '0'
            && processingSample.eyesSquintOpacity === '0'
            && /ddw-gaze-think-left/.test(processingSample.gazeLeftAnimation || '')
            && /ddw-gaze-think-right/.test(processingSample.gazeRightAnimation || ''), processingSample);
        } else {
          check('animation:processing-live', traceOk, { note: 'processing state observed via mutation trace (response completed quickly)', trace });
        }
        const vitals = metrics.vitals;
        reports.performance = { vitals, resources: [] };
        check('performance:live-cls', typeof vitals?.cls === 'number' && vitals.cls <= 0.05, vitals);
        const resources = await evaluate(cdp, `[...new Set(performance.getEntriesByType('resource').map((r) => r.name).filter((n) => n.includes('mini-warrior-ai-512') || n.includes('mini-warrior-ai-eyes-sprite') || n.includes('mini-warrior-ai-eyebrows-sprite') || n.includes('mini-warrior-ai-mouth-sprite') || n.endsWith('/ui/avatar-core.js')))]`);
        reports.performance.resources = resources;
        const coreCount = resources.filter((u) => u.endsWith('/ui/avatar-core.js')).length;
        const pngCount = resources.filter((u) => u.endsWith('/ui/brand/mini-warrior-ai-512.png')).length;
        const eyesCount = resources.filter((u) => u.endsWith('/ui/brand/mini-warrior-ai-eyes-sprite.png')).length;
        const eyebrowsCount = resources.filter((u) => u.endsWith('/ui/brand/mini-warrior-ai-eyebrows-sprite.png')).length;
        const mouthCount = resources.filter((u) => u.endsWith('/ui/brand/mini-warrior-ai-mouth-sprite.png')).length;
        check('performance:live-avatar-loaded-once', coreCount === 1 && pngCount === 1 && eyesCount === 1
          && eyebrowsCount === 1 && mouthCount === 1, resources);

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
          const expected = width <= 680 ? 40 : width <= 1024 ? 44 : 48;
          const a = m.latestAvatar;
          const sizeOk = Math.abs(Number.parseFloat(a?.width || 0) - expected) <= 0.6
            && Math.abs(Number.parseFloat(a?.height || 0) - expected) <= 0.6;
          const layoutOk = m.viewport.scrollWidth <= m.viewport.width + 1
            && a?.rect && a.rect.left >= -1 && a.rect.right <= m.viewport.width + 1
            && a.image?.objectFit === 'contain' && a.image?.complete && a.image?.naturalWidth === 512
            && a.borderRadius === '0px' && a.backgroundColor === 'rgba(0, 0, 0, 0)' && a.boxShadow === 'none';
          const ok = sizeOk && layoutOk && m.activeCount === 1 && m.calmCount === 0 && m.staticCount === 0
            && m.motionToggleCount === 0 && a?.layers.eyes?.exists && a?.layers['mouth-wide']?.exists;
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

        // No-results live: gentle one-shot tilt then calm continuous motion (not static).
        await sleep(1050);
        const beforeNoResults = await assistantReplyCount(cdp);
        await fillAndSubmit(cdp, '.ddw-composer--followup .ddw-composer__input', 'weather tomorrow');
        await waitForReply(cdp, beforeNoResults, 30_000);
        await waitFor(cdp, '!!document.querySelector(".ddw-mini-avatar--no-results.ddw-mini-avatar--active")', 12_000);
        await sleep(1100);
        const nr = await avatarMetrics(cdp);
        const nrAssistant = await evaluate(cdp, `(() => {
          const assistant = [...document.querySelectorAll('.ddw-msg--assistant:not(.ddw-msg--loading):not(.ddw-msg--error)')].at(-1);
          return {
            text: assistant?.querySelector('.ddw-msg__intro')?.textContent?.trim() || '',
            cards: assistant?.querySelectorAll('.ddw-card').length || 0,
            suggestions: assistant?.querySelectorAll('.ddw-suggestion').length || 0,
          };
        })()`);
        const nrAv = nr.latestAvatar;
        const nrOk = nr.avatarCount === 2 && nr.activeCount === 1 && nr.calmCount === 1 && nr.staticCount === 0
          && nr.motionToggleCount === 0
          && nrAv?.state === 'no-results' && nrAv?.active && !nrAv?.static && !nrAv?.calm
          && nrAv?.animationName === 'ddw-avatar-no-results' && nrAv?.animationDuration === '0.9s'
          && /ddw-avatar-calm-float/.test(nrAv?.body?.animationName || '')
          && /ddw-avatar-blink-calm/.test(nrAv?.layers.eyes?.animationName || '')
          && /ddw-face-smile-wide-calm/.test(nrAv?.layers['mouth-wide']?.animationName || '')
          && nrAssistant.text === en.assistantNoResults && nrAssistant.cards === 0 && nrAssistant.suggestions === 3;
        reports.noResults = {
          ok: nrOk, avatarCount: nr.avatarCount, activeCount: nr.activeCount, calmCount: nr.calmCount,
          staticCount: nr.staticCount, latestState: nrAv?.state, bodyAnimation: nrAv?.body?.animationName, assistant: nrAssistant,
        };
        check('state:live-no-results-calm-continuous', nrOk, reports.noResults);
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
      && fbAv.state === 'idle' && fbAv.active && fb.avatarCount === 1
      && FACE_LAYERS.every((name) => fbAv.layers[name]?.display === 'none') && fbAv.orbit?.display === 'none';
    reports.fallback = {
      ok: fbOk, src: fbAv?.image?.src, naturalWidth: fbAv?.image?.naturalWidth,
      state: fbAv?.state, fallback: fbAv?.fallback,
      faceLayersHidden: FACE_LAYERS.every((name) => fbAv.layers[name]?.display === 'none'),
    };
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
        eyesAnimation: initMetrics.latestAvatar?.layers?.eyes?.animationName,
        mouthWideAnimation: initMetrics.latestAvatar?.layers?.['mouth-wide']?.animationName,
        orbitAnimation: initMetrics.latestAvatar?.orbit?.animationName,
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
      && /ddw-avatar-init-glow/.test(uiInitializing.glowAnimation || '')
      && /ddw-avatar-blink-calm/.test(uiInitializing.eyesAnimation || '')
      && /ddw-face-smile-wide-calm/.test(uiInitializing.mouthWideAnimation || '')
      && /ddw-avatar-orbit/.test(uiInitializing.orbitAnimation || ''), uiInitializing);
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
