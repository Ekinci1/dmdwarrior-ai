#!/usr/bin/env node
/**
 * Phase 9 Mini Warrior AI 3.1 facial animation audit.
 *
 * Browser-dependent (Chrome/Edge DevTools Protocol, no extra dependency).
 * Verifies the unified 9-frame face atlas, homepage hero expressions, direct
 * character pause/resume accessibility (no visible pause toggle), calm
 * continuously animated history avatars with independent phases, state faces,
 * offscreen/tab-hidden pausing, reduced motion, fallback, 10 locales, Arabic
 * RTL, responsive sizes, themes, CLS/overflow, real pixel changes at small
 * usage sizes (including 40/72px mobile) and the v3.1 preview.
 */
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { access, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { gzipSync, inflateSync } from 'node:zlib';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { buildRuntime } from '../../src/server/runtime.js';
import { SUPPORTED_LOCALES, LOCALE_ROUTES } from '../../web/ui/ui-core.js';
import {
  AVATAR_ASSET_PATH,
  AVATAR_FACE_ATLAS,
  AVATAR_FACE_ATLAS_PATH,
  AVATAR_FACE_FRAME_COUNT,
  AVATAR_FALLBACK_PATH,
  AVATAR_STATES,
} from '../../web/ui/avatar-core.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const ARTIFACTS = path.join(ROOT, 'docs', 'phases', 'artifacts');
const WIDTHS = [320, 375, 768, 1280, 1920];
const FACE_REGIONS = {
  mouth: { x0: 226, y0: 238, x1: 286, y1: 272 },
  brows: { x0: 145, y0: 140, x1: 365, y1: 182 },
  eyes: { x0: 150, y0: 175, x1: 360, y1: 260 },
};
const VISOR_ALLOWED = { x0: 140, y0: 136, x1: 370, y1: 274 };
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
    if (form) { form.requestSubmit(); return; }
    const send = el.closest('.ddw-composer')?.querySelector('.ddw-send');
    if (!send) throw new Error('composer send button not found');
    send.click();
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
async function capturePng(cdp, { fullPage = false, maxHeight = 9000 } = {}) {
  const params = { format: 'png' };
  if (fullPage) {
    const metrics = await cdp.send('Page.getLayoutMetrics');
    params.captureBeyondViewport = true;
    params.clip = {
      x: 0, y: 0,
      width: Math.max(1, Math.ceil(metrics.cssContentSize.width)),
      height: Math.max(1, Math.min(maxHeight, Math.ceil(metrics.cssContentSize.height))),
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
function decodePngRgba(buf) {
  if (buf.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a') throw new Error('invalid screenshot PNG');
  let pos = 8;
  let width = 0; let height = 0; let colorType = 0; let bitDepth = 0; let interlace = 0;
  const idat = [];
  while (pos < buf.length) {
    const len = buf.readUInt32BE(pos);
    const type = buf.toString('ascii', pos + 4, pos + 8);
    const data = buf.subarray(pos + 8, pos + 8 + len);
    pos += 12 + len;
    if (type === 'IHDR') {
      width = data.readUInt32BE(0); height = data.readUInt32BE(4);
      bitDepth = data[8]; colorType = data[9]; interlace = data[12];
    } else if (type === 'IDAT') idat.push(data);
  }
  if (bitDepth !== 8 || interlace !== 0) throw new Error(`unsupported PNG ${bitDepth}/${interlace}`);
  const channels = colorType === 6 ? 4 : colorType === 2 ? 3 : colorType === 0 ? 1 : null;
  if (!channels) throw new Error(`unsupported PNG color type ${colorType}`);
  const raw = inflateSync(Buffer.concat(idat));
  const stride = width * channels;
  const filtered = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    const row = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    for (let x = 0; x < stride; x++) {
      const a = x >= channels ? filtered[y * stride + x - channels] : 0;
      const b = y > 0 ? filtered[(y - 1) * stride + x] : 0;
      const c = (x >= channels && y > 0) ? filtered[(y - 1) * stride + x - channels] : 0;
      let v = row[x];
      if (filter === 1) v = (v + a) & 255;
      else if (filter === 2) v = (v + b) & 255;
      else if (filter === 3) v = (v + Math.floor((a + b) / 2)) & 255;
      else if (filter === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a); const pb = Math.abs(p - b); const pc = Math.abs(p - c);
        v = (v + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c)) & 255;
      } else if (filter !== 0) throw new Error(`unsupported PNG filter ${filter}`);
      filtered[y * stride + x] = v;
    }
  }
  const rgba = Buffer.alloc(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    const j = i * channels;
    rgba[i * 4] = filtered[j];
    rgba[i * 4 + 1] = filtered[channels >= 3 ? j + 1 : j];
    rgba[i * 4 + 2] = filtered[channels >= 3 ? j + 2 : j];
    rgba[i * 4 + 3] = channels === 4 ? filtered[j + 3] : 255;
  }
  return { width, height, data: rgba };
}
function regionDiff(a, b, region) {
  const x0 = Math.max(0, Math.floor((region.x0 / 512) * a.width));
  const x1 = Math.min(a.width, Math.ceil((region.x1 / 512) * a.width));
  const y0 = Math.max(0, Math.floor((region.y0 / 512) * a.height));
  const y1 = Math.min(a.height, Math.ceil((region.y1 / 512) * a.height));
  let count = 0; let max = 0;
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const i = (y * a.width + x) * 4;
      const d = Math.abs(a.data[i] - b.data[i]) + Math.abs(a.data[i + 1] - b.data[i + 1]) + Math.abs(a.data[i + 2] - b.data[i + 2]);
      if (d > 16) count++;
      if (d > max) max = d;
    }
  }
  return { count, max };
}
function visorOverflowDiff(a, b, allowed = VISOR_ALLOWED) {
  const scale = 512 / a.width;
  let total = 0; let out = 0;
  for (let y = 0; y < a.height; y++) {
    for (let x = 0; x < a.width; x++) {
      const i = (y * a.width + x) * 4;
      const d = Math.abs(a.data[i] - b.data[i]) + Math.abs(a.data[i + 1] - b.data[i + 1]) + Math.abs(a.data[i + 2] - b.data[i + 2]);
      if (d <= 16) continue;
      total++;
      const sx = (x + 0.5) * scale;
      const sy = (y + 0.5) * scale;
      if (sx < allowed.x0 || sx > allowed.x1 || sy < allowed.y0 || sy > allowed.y1) out++;
    }
  }
  return { total, out };
}
async function captureElementPng(cdp, selector) {
  await evaluate(cdp, `(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    if (!el) throw new Error('capture target not found');
    el.scrollIntoView({ block: 'center', inline: 'center' });
    return true;
  })()`);
  await sleep(70);
  const rect = await evaluate(cdp, `(() => {
    const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();
    return { x: r.left + window.scrollX, y: r.top + window.scrollY, width: r.width, height: r.height };
  })()`);
  const shot = await cdp.send('Page.captureScreenshot', {
    format: 'png',
    captureBeyondViewport: true,
    clip: { x: Math.round(rect.x), y: Math.round(rect.y), width: Math.max(1, Math.round(rect.width)), height: Math.max(1, Math.round(rect.height)), scale: 1 },
  });
  return decodePngRgba(Buffer.from(shot.data, 'base64'));
}
async function freezeFaceAt(cdp, selector, ms) {
  return evaluate(cdp, `(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    if (!el) return null;
    const face = el.querySelector('.ddw-mini-avatar__face');
    const anims = el.getAnimations ? el.getAnimations({ subtree: true }) : [];
    let faceAnim = null;
    for (const a of anims) {
      try { a.pause(); } catch { /* ignore */ }
      if (a.effect && a.effect.target === face && /^ddw-face-(active|calm|ready)$/.test(a.animationName)) faceAnim = a;
      else { try { a.currentTime = 0; } catch { /* ignore */ } }
    }
    if (!faceAnim) return null;
    const timing = faceAnim.effect.getTiming();
    const cycle = Number(timing.duration) || 15000;
    const delay = Number(timing.delay) || 0;
    faceAnim.currentTime = cycle + Number(${Number(ms)}) + delay;
    return { animationName: faceAnim.animationName, position: getComputedStyle(face).backgroundPositionX };
  })()`);
}
async function resumeElementAnimations(cdp, selector) {
  await evaluate(cdp, `(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    if (!el || !el.getAnimations) return false;
    for (const a of el.getAnimations({ subtree: true })) { try { a.play(); } catch { /* ignore */ } }
    return true;
  })()`);
}
async function pixelFrameCheck(cdp, selector, times = { normal: 50, smile: 700, brows: 1300, closed: 2320 }) {
  const shots = {};
  for (const [name, ms] of Object.entries(times)) {
    await evaluate(cdp, `document.querySelector(${JSON.stringify(selector)}).scrollIntoView({ block: 'center', inline: 'center' })`);
    await sleep(45);
    await freezeFaceAt(cdp, selector, ms);
    await sleep(30);
    shots[name] = await captureElementPng(cdp, selector);
  }
  await resumeElementAnimations(cdp, selector);
  const size = shots.normal.width;
  return {
    size,
    height: shots.normal.height,
    smileMouth: regionDiff(shots.normal, shots.smile, FACE_REGIONS.mouth).count,
    browsBrow: regionDiff(shots.normal, shots.brows, FACE_REGIONS.brows).count,
    browsMouth: regionDiff(shots.normal, shots.brows, FACE_REGIONS.mouth).count,
    closedEyes: regionDiff(shots.normal, shots.closed, FACE_REGIONS.eyes).count,
  };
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
  const face = q('.ddw-mini-avatar__face', el);
  const cs = getComputedStyle(el);
  const is = image ? getComputedStyle(image) : null;
  const gs = glow ? getComputedStyle(glow) : null;
  const os = orbit ? getComputedStyle(orbit) : null;
  const bs = body ? getComputedStyle(body) : null;
  const fs = face ? getComputedStyle(face) : null;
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
    rect: rect(el), bubbleRect: rect(el.closest('.ddw-msg')?.querySelector('.ddw-msg__bubble')), bodyRect: rect(body),
    width: cs.width, height: cs.height, display: cs.display,
    borderRadius: cs.borderRadius, backgroundColor: cs.backgroundColor, boxShadow: cs.boxShadow, borderTopWidth: cs.borderTopWidth,
    animationName: cs.animationName, animationDuration: cs.animationDuration, animationPlayState: cs.animationPlayState,
    offscreen: el.getAttribute('data-motion-offscreen') === 'true',
    faceLayerCount: el.querySelectorAll('.ddw-mini-avatar__face').length,
    oldLayerCount: el.querySelectorAll('.ddw-mini-avatar__eyes, .ddw-mini-avatar__eyes-gaze-left, .ddw-mini-avatar__eyes-gaze-right, .ddw-mini-avatar__eyes-squint, .ddw-mini-avatar__brows, .ddw-mini-avatar__brows-both, .ddw-mini-avatar__brows-one, .ddw-mini-avatar__mouth, .ddw-mini-avatar__mouth-wide, .ddw-mini-avatar__mouth-thinking, .ddw-mini-avatar__face-layer').length,
    face: face ? {
      exists: true, rect: rect(face), display: fs.display, opacity: fs.opacity, zIndex: fs.zIndex,
      backgroundImage: fs.backgroundImage, backgroundSize: fs.backgroundSize, backgroundPositionX: fs.backgroundPositionX,
      animationName: fs.animationName, animationDuration: fs.animationDuration, animationDelay: fs.animationDelay,
      animationPlayState: fs.animationPlayState,
    } : null,
    body: body ? { animationName: bs.animationName, animationDuration: bs.animationDuration, animationPlayState: bs.animationPlayState } : null,
    image: image ? { srcAttr: image.getAttribute('src'), src: image.src, alt: image.alt, width: image.width, height: image.height, naturalWidth: image.naturalWidth, naturalHeight: image.naturalHeight, complete: image.complete, objectFit: is.objectFit, borderRadius: is.borderRadius, animationName: is.animationName, animationPlayState: is.animationPlayState, zIndex: is.zIndex } : null,
    glow: glow ? { exists: true, opacity: gs.opacity, animationName: gs.animationName, animationPlayState: gs.animationPlayState } : null,
    orbit: orbit ? { exists: true, opacity: os.opacity, animationName: os.animationName, animationPlayState: os.animationPlayState, display: os.display, borderColor: os.borderColor } : null,
  };
}`;

function faceRectFitsAvatar(bodyRect, faceRect) {
  if (!bodyRect || !faceRect) return false;
  const expected = {
    left: bodyRect.left + bodyRect.width * (AVATAR_FACE_ATLAS.sourceX / 512),
    top: bodyRect.top + bodyRect.height * (AVATAR_FACE_ATLAS.sourceY / 512),
    width: bodyRect.width * (AVATAR_FACE_ATLAS.frameWidth / 512),
    height: bodyRect.height * (AVATAR_FACE_ATLAS.frameHeight / 512),
  };
  return Math.abs(faceRect.left - expected.left) <= 0.9
    && Math.abs(faceRect.top - expected.top) <= 0.9
    && Math.abs(faceRect.width - expected.width) <= 0.9
    && Math.abs(faceRect.height - expected.height) <= 0.9;
}

async function avatarMetrics(cdp) {
  return evaluate(cdp, `(() => {
    const read = ${browserReadAvatar};
    const q = (s, root = document) => root.querySelector(s);
    const all = (s, root = document) => [...root.querySelectorAll(s)];
    const root = q('.ddw-root');
    const avatars = all('.ddw-mini-avatar');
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
      heroPresent: Boolean(q('.ddw-hero-avatar')),
      heroOffscreen: q('.ddw-hero-avatar') ? q('.ddw-hero-avatar').getAttribute('data-motion-offscreen') === 'true' : null,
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
    const all = (s, root = document) => [...root.querySelectorAll(s)];
    const rect = (node) => { if (!node) return null; const r = node.getBoundingClientRect(); return { left: r.left + window.scrollX, right: r.right + window.scrollX, top: r.top + window.scrollY, bottom: r.bottom + window.scrollY, width: r.width, height: r.height, centerX: r.left + window.scrollX + r.width / 2, centerY: r.top + window.scrollY + r.height / 2 }; };
    const root = q('.ddw-root');
    const hero = q('.ddw-hero-avatar');
    const welcome = q('.ddw-welcome');
    const title = q('.ddw-welcome__title');
    const welcomeHero = q('.ddw-welcome__hero');
    if (!hero) return {
      exists: false, welcomeHidden: welcome?.hidden ?? null, titleRect: rect(title), titleText: title?.textContent?.trim() || '',
      welcomeRect: rect(welcome), heroRowRect: rect(welcomeHero), motionToggleCount: all('.ddw-motion-toggle').length,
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
      motionToggleCount: all('.ddw-motion-toggle').length,
      root: root ? { lang: root.getAttribute('lang'), dir: root.getAttribute('dir'), theme: root.getAttribute('data-theme'), motionPaused: root.classList.contains('ddw-motion-paused') } : null,
      viewport: { width: window.innerWidth, height: window.innerHeight, scrollWidth: document.documentElement.scrollWidth },
    };
  })()`);
}

async function sampleFaceFrames(cdp, selector, samples) {
  return evaluate(cdp, `(() => {
    const face = document.querySelector(${JSON.stringify(selector)});
    if (!face) return { found: false, reason: 'no_face_layer' };
    const anim = face.getAnimations().find((a) => /^ddw-face-(active|calm|ready)$/.test(a.animationName));
    if (!anim) return { found: false, animations: face.getAnimations().map((a) => a.animationName) };
    const prevTime = anim.currentTime; const wasRunning = anim.playState === 'running';
    const timing = anim.effect.getTiming();
    const cycle = Number(timing.duration) || 15000;
    const delay = Number(timing.delay) || 0;
    anim.pause();
    const sampleTimes = ${JSON.stringify(samples)};
    const frames = {};
    for (const [key, ms] of Object.entries(sampleTimes)) {
      anim.currentTime = cycle + Number(ms) + delay;
      frames[key] = getComputedStyle(face).backgroundPositionX;
    }
    anim.currentTime = prevTime ?? 0;
    if (wasRunning) anim.play();
    return { found: true, animationName: anim.animationName, duration: timing.duration, frames };
  })()`);
}

const HERO_BLINK_TIMES = {
  open1: 50, half1: 2260, closed1: 2320, half2: 2390, open2: 2460,
  half2nd: 6970, closed2nd: 7030, half2nd2: 7100, open2nd: 7160,
  half3rd: 11260, closed3rd: 11320, half3rd2: 11395, open3rd: 11460,
};
const HERO_EXPRESSION_TIMES = {
  normal: 50, smile: 700, browsRaised: 1300, squint: 1800, blinkClosed: 2320,
  gazeLeft: 3200, gazeRight: 4500, backNormal: 5600,
};
const ACTIVE_PIXEL_TIMES = { normal: 50, smile: 700, brows: 1300, closed: 2320 };
const HERO_PIXEL_TIMES = { normal: 50, smile: 700, brows: 1300, closed: 2320 };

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
  const profileDir = await mkdtemp(path.join(os.tmpdir(), 'ddw-mini-warrior-v31-'));
  const chrome = spawn(chromePath, ['--headless=new', `--remote-debugging-port=${chromePort}`, '--remote-allow-origins=*', `--user-data-dir=${profileDir}`, '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--disable-background-networking', '--disable-sync', '--metrics-recording-only', '--hide-scrollbars', '--window-size=1280,900', 'about:blank'], { stdio: 'ignore' });
  const screenshots = [];
  const pageExceptions = [];
  const cssErrors = [];
  const networkRequests = [];
  let cdp = null;
  const report = {
    generatedAt: new Date().toISOString(), browser: path.basename(chromePath), baseUrl, states: [...AVATAR_STATES],
    asset: {}, checks, failures, screenshots, pixel: {}, preview: {}, locales: {}, responsive: {}, heroResponsive: {}, themes: {}, summary: null,
  };
  try {
    // ---- Static asset checks ----
    const basePath = path.join(ROOT, 'web', 'ui', 'brand', 'mini-warrior-ai-512.png');
    const facePath = path.join(ROOT, 'web', 'ui', 'brand', 'mini-warrior-ai-face-atlas.png');
    const baseBuf = await readFile(basePath);
    const faceBuf = await readFile(facePath);
    const originalFile = await readFile(path.join(ROOT, 'docs', 'phases', 'artifacts', 'mini-warrior-ai-original.png'));
    const fallbackFile = await readFile(path.join(ROOT, 'web', 'ui', 'brand', 'assistant-64.png'));
    const assetPaths = { base: AVATAR_ASSET_PATH, face: AVATAR_FACE_ATLAS_PATH };
    report.asset = { paths: assetPaths, fallbackPath: AVATAR_FALLBACK_PATH, originalBytes: originalFile.length, fallbackBytes: fallbackFile.length, files: {} };
    for (const [key, name, expectedWidth, expectedHeight] of [
      ['base', 'mini-warrior-ai-512.png', 512, 512],
      ['face', 'mini-warrior-ai-face-atlas.png', AVATAR_FACE_ATLAS.width, AVATAR_FACE_ATLAS.height],
    ]) {
      const buf = key === 'base' ? baseBuf : faceBuf;
      const res = await fetch(`${baseUrl}${assetPaths[key]}`);
      const served = Buffer.from(await res.arrayBuffer());
      report.asset.files[key] = {
        name, width: buf.readUInt32BE(16), height: buf.readUInt32BE(20), colorType: buf[25],
        bytes: buf.length, gzipBytes: gzipSync(buf).length,
        sha256: (await import('node:crypto')).createHash('sha256').update(buf).digest('hex'),
      };
      check(`asset:${key}-served`, res.status === 200 && res.headers.get('content-type')?.startsWith('image/png')
        && res.headers.get('cache-control') === 'public, max-age=3600' && /noindex/.test(res.headers.get('x-robots-tag') || '')
        && buf.readUInt32BE(16) === expectedWidth && buf.readUInt32BE(20) === expectedHeight && buf[25] === 6
        && served.equals(buf), { status: res.status, width: expectedWidth, height: expectedHeight, bytes: buf.length });
    }
    check('asset:base-preserved-and-original-small', baseBuf.length === 289969 && originalFile.length === 1587746 && baseBuf.length < originalFile.length && fallbackFile.length === 4980,
      { base: baseBuf.length, original: originalFile.length });
    check('asset:single-face-atlas-nine-frames', AVATAR_FACE_ATLAS_PATH === '/ui/brand/mini-warrior-ai-face-atlas.png'
      && AVATAR_FACE_FRAME_COUNT === 9 && faceBuf.readUInt32BE(16) === 2160 && faceBuf.readUInt32BE(20) === 144
      && faceBuf.length <= 180 * 1024, { bytes: faceBuf.length, width: faceBuf.readUInt32BE(16), height: faceBuf.readUInt32BE(20) });
    const coreRes = await fetch(`${baseUrl}/ui/avatar-core.js`);
    const coreBuf = await coreRes.text();
    check('asset:avatar-core-served', coreRes.status === 200 && /javascript/.test(coreRes.headers.get('content-type') || '')
      && coreRes.headers.get('cache-control') === 'public, max-age=3600'
      && coreBuf.includes('AVATAR_FACE_ATLAS_PATH') && coreBuf.includes('mini-warrior-ai-face-atlas.png')
      && !coreBuf.includes('AVATAR_EYES_SPRITE_PATH'), { status: coreRes.status });
    const appCss = await fetch(`${baseUrl}/ui/app.css`).then((r) => r.text());
    check('asset:css-v31-unified-atlas', appCss.includes('mini-warrior-ai-face-atlas.png') && appCss.includes('background-size: 900% 100%')
      && appCss.includes('.ddw-mini-avatar__face') && appCss.includes('@keyframes ddw-face-active') && appCss.includes('@keyframes ddw-face-calm')
      && appCss.includes('ddw-mini-avatar--calm') && !appCss.includes('mini-warrior-ai-eyes-sprite.png')
      && !appCss.includes('mini-warrior-ai-eyebrows-sprite.png') && !appCss.includes('mini-warrior-ai-mouth-sprite.png')
      && !appCss.includes('ddw-mini-avatar__eyes') && !appCss.includes('ddw-motion-toggle'), { bytes: appCss.length });
    const oldAssets = await Promise.all(['mini-warrior-ai-eyes-sprite.png', 'mini-warrior-ai-eyebrows-sprite.png', 'mini-warrior-ai-mouth-sprite.png']
      .map(async (name) => ({ name, status: (await fetch(`${baseUrl}/ui/brand/${name}`)).status })));
    check('asset:old-independent-sprites-removed', oldAssets.every((a) => a.status === 404), oldAssets);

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
    await waitFor(cdp, '(() => { const img = document.querySelector(".ddw-hero-avatar .ddw-mini-avatar__image"); return Boolean(img && img.complete && img.naturalWidth === 512); })()', 10_000);
    const en = localeData.en;

    // ---- Homepage hero: layout, unified face layer, expression sequence, pause via character ----
    const heroInitial = await heroMetrics(cdp);
    const faceRectOk = faceRectFitsAvatar(heroInitial.bodyRect, heroInitial.face?.rect);
    const desktopLayoutOk = heroInitial.exists && heroInitial.tagName === 'BUTTON' && heroInitial.type === 'button'
      && heroInitial.dataPhase === null && heroInitial.ariaLabel === en.motionPause && heroInitial.ariaPressed === 'false'
      && heroInitial.ariaHidden === null && heroInitial.motionToggleCount === 0 && heroInitial.welcomeHidden === false
      && Number.parseFloat(heroInitial.width) === 96 && Number.parseFloat(heroInitial.height) === 96
      && heroInitial.image?.complete && heroInitial.image?.naturalWidth === 512 && heroInitial.image?.naturalHeight === 512
      && heroInitial.image?.objectFit === 'contain' && heroInitial.image?.alt === '' && heroInitial.image?.srcAttr === AVATAR_ASSET_PATH
      && heroInitial.borderRadius === '0px' && heroInitial.backgroundColor === 'rgba(0, 0, 0, 0)' && heroInitial.boxShadow === 'none'
      && heroInitial.rect && heroInitial.titleRect && heroInitial.rect.right <= heroInitial.titleRect.left + 1
      && Math.abs(heroInitial.rect.centerY - heroInitial.titleRect.centerY) <= 8.5
      && Math.abs(heroInitial.heroRowRect.centerX - heroInitial.welcomeRect.centerX) <= 2.5
      && heroInitial.viewport.scrollWidth <= heroInitial.viewport.width + 1
      && heroInitial.faceLayerCount === 1 && heroInitial.oldLayerCount === 0 && heroInitial.face?.exists && faceRectOk
      && heroInitial.face?.backgroundImage.includes('mini-warrior-ai-face-atlas.png') && heroInitial.face?.backgroundSize === '900% 100%'
      && Number.parseInt(heroInitial.face?.zIndex || '0', 10) > Number.parseInt(heroInitial.image?.zIndex || '0', 10);
    check('homepage:hero-desktop-layout-and-single-face-atlas', desktopLayoutOk, heroInitial);
    const heroAnimsOk = /ddw-hero-float/.test(heroInitial.animationName || '') && heroInitial.animationDuration === '4.6s'
      && /ddw-hero-sway/.test(heroInitial.body?.animationName || '') && /ddw-avatar-light-hero/.test(heroInitial.image?.animationName || '')
      && /ddw-face-active/.test(heroInitial.face?.animationName || '') && heroInitial.face?.animationDuration === '15s'
      && /ddw-avatar-orbit/.test(heroInitial.orbit?.animationName || '') && /ddw-hero-glow/.test(heroInitial.glow?.animationName || '');
    check('homepage:hero-continuous-face-animation', heroAnimsOk, { animation: heroInitial.animationName, body: heroInitial.body?.animationName, image: heroInitial.image?.animationName, face: heroInitial.face, orbit: heroInitial.orbit, glow: heroInitial.glow });
    const heroBlink = await sampleFaceFrames(cdp, '.ddw-hero-avatar .ddw-mini-avatar__face', HERO_BLINK_TIMES);
    const blinkFrames = heroBlink.frames || {};
    check('homepage:blink-frames-preserved', heroBlink.found === true && heroBlink.animationName === 'ddw-face-active' && heroBlink.duration === 15000
      && blinkFrames.open1 === '0%' && blinkFrames.half1 === '12.5%' && blinkFrames.closed1 === '25%'
      && blinkFrames.half2 === '12.5%' && blinkFrames.open2 === '0%'
      && blinkFrames.half2nd === '12.5%' && blinkFrames.closed2nd === '25%' && blinkFrames.open2nd === '0%'
      && blinkFrames.half3rd === '12.5%' && blinkFrames.closed3rd === '25%' && blinkFrames.open3rd === '0%', heroBlink);
    const heroExpr = await sampleFaceFrames(cdp, '.ddw-hero-avatar .ddw-mini-avatar__face', HERO_EXPRESSION_TIMES);
    const exprFrames = heroExpr.frames || {};
    check('homepage:coordinated-atlas-expression-sequence', heroExpr.found === true
      && exprFrames.normal === '0%' && exprFrames.smile === '37.5%' && exprFrames.browsRaised === '50%'
      && exprFrames.squint === '62.5%' && exprFrames.blinkClosed === '25%'
      && exprFrames.gazeLeft === '87.5%' && exprFrames.gazeRight === '100%' && exprFrames.backNormal === '0%', heroExpr);
    screenshots.push(await writeArtifact('phase9-mini-warrior-v31-hero-desktop.png', await capturePng(cdp, { fullPage: false })));

    await evaluate(cdp, "document.querySelector('.ddw-hero-avatar').click()");
    await sleep(90);
    const pausedHero = await heroMetrics(cdp);
    check('homepage:character-click-pause-pauses', pausedHero.root?.motionPaused === true && pausedHero.ariaPressed === 'true'
      && pausedHero.ariaLabel === en.motionResume && pausedHero.motionToggleCount === 0
      && pausedHero.animationPlayState === 'paused' && pausedHero.body?.animationPlayState === 'paused'
      && pausedHero.face?.animationPlayState === 'paused' && pausedHero.glow?.animationPlayState === 'paused'
      && pausedHero.orbit?.animationPlayState === 'paused', { button: { label: pausedHero.ariaLabel, pressed: pausedHero.ariaPressed }, face: pausedHero.face, body: pausedHero.body, orbit: pausedHero.orbit });
    await evaluate(cdp, "document.querySelector('.ddw-hero-avatar').click()");
    await sleep(90);
    const resumedHero = await heroMetrics(cdp);
    check('homepage:character-click-pause-resumes', resumedHero.root?.motionPaused === false && resumedHero.ariaPressed === 'false'
      && resumedHero.ariaLabel === en.motionPause && resumedHero.animationPlayState === 'running'
      && resumedHero.face?.animationPlayState === 'running' && resumedHero.body?.animationPlayState === 'running', { button: { label: resumedHero.ariaLabel, pressed: resumedHero.ariaPressed }, face: resumedHero.face });
    await evaluate(cdp, "document.querySelector('.ddw-hero-avatar').focus()");
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', text: '\r', unmodifiedText: '\r', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 });
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 });
    await sleep(90);
    const keyPaused = await heroMetrics(cdp);
    check('homepage:keyboard-pause-accessible', keyPaused.root?.motionPaused === true && keyPaused.ariaPressed === 'true' && keyPaused.ariaLabel === en.motionResume, { label: keyPaused.ariaLabel, pressed: keyPaused.ariaPressed });
    if (keyPaused.root?.motionPaused) { await evaluate(cdp, "document.querySelector('.ddw-hero-avatar').click()"); await sleep(80); }
    await evaluate(cdp, 'document.activeElement?.blur?.()');
    await sleep(60);
    const heroReadyUnpaused = await heroMetrics(cdp);
    check('homepage:resume-before-conversation', heroReadyUnpaused.root?.motionPaused === false && heroReadyUnpaused.ariaPressed === 'false', { paused: heroReadyUnpaused.root?.motionPaused, pressed: heroReadyUnpaused.ariaPressed });

    const heroDarkStart = networkRequests.length;
    await evaluate(cdp, "document.querySelector('.ddw-theme-switch').click()");
    await waitFor(cdp, 'document.querySelector(".ddw-root")?.getAttribute("data-theme") === "dark"', 4000);
    await sleep(120);
    const heroDark = await heroMetrics(cdp);
    const heroDarkExtra = networkRequests.slice(heroDarkStart).filter((r) => /mini-warrior|avatar-core|api\/search/.test(r.url));
    check('homepage:dark-theme-hero-no-refetch', heroDark.root?.theme === 'dark' && heroDark.image?.complete && heroDark.image?.naturalWidth === 512 && heroDarkExtra.length === 0, { theme: heroDark.root?.theme, extra: heroDarkExtra });
    screenshots.push(await writeArtifact('phase9-mini-warrior-v31-hero-dark.png', await capturePng(cdp, { fullPage: false })));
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
        && hm.rect.left >= -1 && hm.rect.right <= hm.viewport.width + 1 && hm.tagName === 'BUTTON' && hm.motionToggleCount === 0
        && hm.faceLayerCount === 1 && hm.oldLayerCount === 0 && hm.face?.exists && faceRectFitsAvatar(hm.bodyRect, hm.face?.rect)
        && hm.face?.display !== 'none' && hm.image?.complete && hm.image?.naturalWidth === 512;
      report.heroResponsive[width] = { ok: sizeOk && layoutOk, expected, actual: { width: hm.width, height: hm.height }, stacked, scrollWidth: hm.viewport.scrollWidth, viewport: hm.viewport.width };
      check(`homepage-hero:${width}`, sizeOk && layoutOk, report.heroResponsive[width]);
      if (width === 375) {
        await evaluate(cdp, 'window.scrollTo(0, 0)');
        await sleep(90);
        screenshots.push(await writeArtifact('phase9-mini-warrior-v31-hero-mobile.png', await capturePng(cdp, { fullPage: false })));
      }
    }
    await setViewport(cdp, 1280, 900);
    await sleep(100);

    // ---- Real pixel changes on homepage hero at desktop/tablet/mobile sizes ----
    report.pixel.hero = {};
    for (const width of [1280, 900, 375]) {
      await setViewport(cdp, width, width <= 480 ? 844 : 900);
      await sleep(130);
      await evaluate(cdp, 'window.scrollTo(0, 0)');
      const px = await pixelFrameCheck(cdp, '.ddw-hero-avatar', HERO_PIXEL_TIMES);
      const expected = width <= 680 ? 72 : width <= 1024 ? 84 : 96;
      report.pixel.hero[width] = { ...px, expected, ok: px.size === expected && px.smileMouth >= 1 && px.browsBrow >= 5 && px.browsMouth >= 1 && px.closedEyes >= 20 };
      check(`pixel:hero-${expected}px-mouth-and-brows-change`, report.pixel.hero[width].ok, report.pixel.hero[width]);
    }
    await setViewport(cdp, 1280, 900);
    await sleep(100);

    // ---- Reduced motion hero (evaluated on fresh normal page state) ----
    await setReducedMotion(cdp, true);
    const reducedHero = await heroMetrics(cdp);
    const reducedHeroOk = reducedHero.animationName === 'none' && reducedHero.body?.animationName === 'none'
      && reducedHero.face?.animationName === 'none' && reducedHero.face?.backgroundPositionX === '0%' && reducedHero.face?.display !== 'none'
      && reducedHero.face?.opacity === '1' && reducedHero.faceLayerCount === 1 && reducedHero.oldLayerCount === 0
      && reducedHero.glow?.animationName === 'none' && reducedHero.image?.complete && reducedHero.image?.naturalWidth === 512
      && reducedHero.orbit?.display === 'none' && reducedHero.motionToggleCount === 0;
    check('homepage:reduced-motion-static-normal-face', reducedHeroOk, { wrapper: reducedHero.animationName, face: reducedHero.face, orbit: reducedHero.orbit, glow: reducedHero.glow });
    await setReducedMotion(cdp, false);
    await sleep(80);
    await navigate(cdp, `${baseUrl}/`);
    await waitHydrated(cdp);

    // Prepare delayed fetch wrapper and trace for conversation states.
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
    await sleep(250);
    const processingMetrics = await avatarMetrics(cdp);
    const pAv = processingMetrics.latestAvatar;
    const pOk = processingMetrics.avatarCount === 1 && processingMetrics.activeCount === 1 && processingMetrics.staticCount === 0
      && processingMetrics.calmCount === 0 && processingMetrics.motionToggleCount === 0
      && pAv?.state === 'processing' && pAv.active && !pAv.static && !pAv.calm && pAv.className.includes('ddw-mini-avatar--processing')
      && pAv.tagName === 'SPAN' && pAv.role === 'button' && pAv.tabindex === '0' && pAv.ariaHidden === null
      && pAv.ariaLabel === en.motionPause && pAv.ariaPressed === 'false' && pAv.dataPhase === '0'
      && Number.parseFloat(pAv.width) === 48 && Number.parseFloat(pAv.height) === 48 && pAv.image?.complete && pAv.image?.naturalWidth === 512
      && pAv.image?.objectFit === 'contain' && pAv.image?.alt === '' && pAv.faceLayerCount === 1 && pAv.oldLayerCount === 0
      && pAv.borderRadius === '0px' && pAv.backgroundColor === 'rgba(0, 0, 0, 0)' && pAv.boxShadow === 'none'
      && pAv.bubbleRect && pAv.rect.right <= pAv.bubbleRect.left + 1
      && pAv.face?.backgroundImage.includes('mini-warrior-ai-face-atlas.png') && pAv.face?.backgroundPositionX === '75%'
      && pAv.face?.animationName === 'none' && pAv.face?.display !== 'none'
      && /ddw-avatar-think/.test(pAv.body?.animationName || '') && /ddw-avatar-eye-pulse/.test(pAv.image?.animationName || '')
      && /ddw-avatar-pulse/.test(pAv.glow?.animationName || '') && /ddw-avatar-orbit/.test(pAv.orbit?.animationName || '');
    check('states:processing-thinking-face-and-lifecycle', pOk, pAv);
    screenshots.push(await writeArtifact('phase9-mini-warrior-v31-processing.png', await capturePng(cdp, { fullPage: false })));

    await waitFor(cdp, '!!document.querySelector(".ddw-mini-avatar[data-state=\\"ready\\"]")', 10_000);
    const readyMetrics = await avatarMetrics(cdp);
    const rAv = readyMetrics.latestAvatar;
    const readyOk = rAv?.state === 'ready' && rAv.active && !rAv.static && Number.parseFloat(rAv.width) === 48
      && rAv.animationName === 'ddw-avatar-ready' && rAv.animationDuration === '1.5s'
      && /ddw-avatar-ready-ring/.test(rAv.orbit?.animationName || '')
      && /ddw-face-ready/.test(rAv.face?.animationName || '') && rAv.face?.animationDuration === '1.5s'
      && ['50%', '62.5%'].includes(rAv.face?.backgroundPositionX) && rAv.faceLayerCount === 1 && rAv.oldLayerCount === 0;
    check('states:ready-1500ms-smile-brows-squint', readyOk, { wrapper: rAv?.animationName, duration: rAv?.animationDuration, orbit: rAv?.orbit, face: rAv?.face });
    await sleep(420);
    await evaluate(cdp, `document.querySelector('.ddw-msg--assistant:not(.ddw-msg--loading):not(.ddw-msg--error)')?.scrollIntoView({ block: 'center' })`);
    await sleep(80);
    screenshots.push(await writeArtifact('phase9-mini-warrior-v31-ready.png', await capturePng(cdp, { fullPage: false })));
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
      && sAv?.state === 'idle' && sAv.active && !sAv.calm && !sAv.static && sAv.faceLayerCount === 1 && sAv.oldLayerCount === 0
      && /ddw-avatar-idle/.test(sAv.body?.animationName || '') && sAv.body?.animationDuration === '4.8s'
      && /ddw-face-active/.test(sAv.face?.animationName || '') && sAv.face?.animationDuration === '15s'
      && faceRectFitsAvatar(sAv.bodyRect, sAv.face?.rect)
      && /ddw-avatar-idle-glow/.test(sAv.glow?.animationName || '') && /ddw-avatar-light/.test(sAv.image?.animationName || '')
      && sAv.role === 'button' && sAv.tabindex === '0' && sAv.ariaLabel === en.motionPause && sAv.ariaPressed === 'false' && traceOk
      && settled.viewport.scrollWidth <= settled.viewport.width + 1;
    check('states:idle-active-expressive-continuous', idleOk, { avatar: sAv, trace });
    const activeExpr = await sampleFaceFrames(cdp, '.ddw-mini-avatar--active .ddw-mini-avatar__face', HERO_EXPRESSION_TIMES);
    const activeFrames = activeExpr.frames || {};
    check('states:idle-active-atlas-expression-sequence', activeExpr.found === true && activeExpr.animationName === 'ddw-face-active'
      && activeFrames.normal === '0%' && activeFrames.smile === '37.5%' && activeFrames.browsRaised === '50%'
      && activeFrames.squint === '62.5%' && activeFrames.blinkClosed === '25%'
      && activeFrames.gazeLeft === '87.5%' && activeFrames.gazeRight === '100%' && activeFrames.backNormal === '0%', activeExpr);
    await evaluate(cdp, `document.querySelector('.ddw-msg--assistant:not(.ddw-msg--loading):not(.ddw-msg--error)')?.scrollIntoView({ block: 'center' })`);
    await sleep(80);
    screenshots.push(await writeArtifact('phase9-mini-warrior-v31-desktop.png', await capturePng(cdp, { fullPage: true })));

    // ---- Real pixel changes for active conversation avatar at 48/44/40 px ----
    report.pixel.conversation = {};
    for (const width of [1280, 768, 375]) {
      await setViewport(cdp, width, width <= 480 ? 844 : 900);
      await sleep(130);
      const px = await pixelFrameCheck(cdp, '.ddw-mini-avatar--active', ACTIVE_PIXEL_TIMES);
      const expected = width <= 680 ? 40 : width <= 1024 ? 44 : 48;
      report.pixel.conversation[width] = { ...px, expected, ok: px.size === expected && px.smileMouth >= 1 && px.browsBrow >= 5 && px.browsMouth >= 1 && px.closedEyes >= 20 };
      check(`pixel:conversation-${expected}px-mouth-and-brows-change`, report.pixel.conversation[width].ok, report.pixel.conversation[width]);
      if (width === 375) {
        await evaluate(cdp, `document.querySelector('.ddw-mini-avatar--active')?.scrollIntoView({ block: 'center' })`);
        await sleep(100);
        screenshots.push(await writeArtifact('phase9-mini-warrior-v31-mobile.png', await capturePng(cdp, { fullPage: false })));
      }
    }
    await setViewport(cdp, 1280, 900);
    await sleep(130);

    // Active avatar character pause/resume (click + keyboard) and no separate pause control.
    check('lifecycle:no-visible-pause-toggle-anywhere', settled.motionToggleCount === 0 && (await evaluate(cdp, "document.querySelectorAll('.ddw-motion-toggle').length === 0")), { motionToggleCount: settled.motionToggleCount });
    const heroWhileChat = await heroMetrics(cdp);
    check('lifecycle:hero-paused-while-chat-active', heroWhileChat.welcomeHidden === true && heroWhileChat.offscreen === true
      && heroWhileChat.animationPlayState === 'paused' && heroWhileChat.body?.animationPlayState === 'paused' && heroWhileChat.face?.animationPlayState === 'paused', {
      welcomeHidden: heroWhileChat.welcomeHidden, offscreen: heroWhileChat.offscreen, wrapper: heroWhileChat.animationPlayState, body: heroWhileChat.body?.animationPlayState, face: heroWhileChat.face?.animationPlayState,
    });
    await evaluate(cdp, `[...document.querySelectorAll('.ddw-mini-avatar')].at(-1).click()`);
    await sleep(90);
    const pausedChat = await avatarMetrics(cdp);
    const pausedActive = pausedChat.latestAvatar;
    check('lifecycle:active-character-click-pauses', pausedChat.root?.motionPaused === true && pausedChat.motionToggleCount === 0
      && pausedActive?.ariaPressed === 'true' && pausedActive?.ariaLabel === en.motionResume
      && pausedActive?.body?.animationPlayState === 'paused' && pausedActive?.face?.animationPlayState === 'paused', { root: pausedChat.root, avatar: { label: pausedActive?.ariaLabel, pressed: pausedActive?.ariaPressed, body: pausedActive?.body, face: pausedActive?.face } });
    await evaluate(cdp, `[...document.querySelectorAll('.ddw-mini-avatar')].at(-1).click()`);
    await sleep(90);
    const resumedChat = await avatarMetrics(cdp);
    check('lifecycle:active-character-click-resumes', resumedChat.root?.motionPaused === false
      && resumedChat.latestAvatar?.ariaPressed === 'false' && resumedChat.latestAvatar?.ariaLabel === en.motionPause
      && resumedChat.latestAvatar?.body?.animationPlayState === 'running' && resumedChat.latestAvatar?.face?.animationPlayState === 'running', resumedChat.latestAvatar);
    await evaluate(cdp, "document.querySelector('.ddw-mini-avatar--active')?.focus()");
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: ' ', code: 'Space', windowsVirtualKeyCode: 32, nativeVirtualKeyCode: 32 });
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: ' ', code: 'Space', windowsVirtualKeyCode: 32, nativeVirtualKeyCode: 32 });
    await sleep(90);
    const keyChat = await avatarMetrics(cdp);
    check('lifecycle:active-character-keyboard-pause', keyChat.root?.motionPaused === true && keyChat.latestAvatar?.ariaPressed === 'true' && keyChat.latestAvatar?.ariaLabel === en.motionResume, { root: keyChat.root, label: keyChat.latestAvatar?.ariaLabel, pressed: keyChat.latestAvatar?.ariaPressed });
    if (keyChat.root?.motionPaused) { await evaluate(cdp, `[...document.querySelectorAll('.ddw-mini-avatar')].at(-1).click()`); await sleep(80); }
    await evaluate(cdp, 'document.activeElement?.blur?.()');
    await sleep(60);
    const chatReadyUnpaused = await avatarMetrics(cdp);
    check('lifecycle:active-character-unpaused-before-continue', chatReadyUnpaused.root?.motionPaused === false && chatReadyUnpaused.latestAvatar?.ariaPressed === 'false', { paused: chatReadyUnpaused.root?.motionPaused, pressed: chatReadyUnpaused.latestAvatar?.ariaPressed });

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
      && offscreenMetrics.latestAvatar?.face?.animationPlayState === 'paused', { before: visibleBeforeScroll.latestAvatar?.offscreen, after: offscreenMetrics.latestAvatar?.offscreen, body: offscreenMetrics.latestAvatar?.body?.animationPlayState, face: offscreenMetrics.latestAvatar?.face?.animationPlayState, rect: offscreenMetrics.latestAvatar?.rect, viewport: offscreenMetrics.viewport });
    await evaluate(cdp, `[...document.querySelectorAll('.ddw-mini-avatar')].at(-1).scrollIntoView({ block: 'center' })`);
    await sleep(280);
    const backVisible = await avatarMetrics(cdp);
    check('lifecycle:visible-avatar-resumes-after-scroll', backVisible.latestAvatar?.offscreen === false
      && backVisible.latestAvatar?.body?.animationPlayState === 'running' && backVisible.latestAvatar?.face?.animationPlayState === 'running', { offscreen: backVisible.latestAvatar?.offscreen, body: backVisible.latestAvatar?.body?.animationPlayState, face: backVisible.latestAvatar?.face?.animationPlayState });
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
      return { core: count('/ui/avatar-core.js'), base: count('/ui/brand/mini-warrior-ai-512.png'), face: count('/ui/brand/mini-warrior-ai-face-atlas.png') };
    })()`);
    check('performance:base-and-face-atlas-loaded-once', resourceCounts.core === 1 && resourceCounts.base === 1 && resourceCounts.face === 1, resourceCounts);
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
      && /ddw-avatar-calm-float/.test(oldAv.body?.animationName || '') && /ddw-face-calm/.test(oldAv.face?.animationName || '')
      && oldAv.face?.animationDuration === '21s' && oldAv.faceLayerCount === 1 && oldAv.oldLayerCount === 0
      && loadAv?.state === 'processing' && loadAv.active && loadAv.role === 'button' && loadAv.dataPhase !== oldAv?.dataPhase, {
      old: { className: oldAv?.className, body: oldAv?.body?.animationName, face: oldAv?.face, ariaHidden: oldAv?.ariaHidden, role: oldAv?.role },
      loading: { state: loadAv?.state, phase: loadAv?.dataPhase },
    });
    await waitForReply(cdp, 1);
    await evaluate(cdp, `[...document.querySelectorAll('.ddw-mini-avatar')].at(-1)?.scrollIntoView({ block: 'center' })`);
    await waitFor(cdp, `(() => { const last = [...document.querySelectorAll('.ddw-mini-avatar')].at(-1); return last?.getAttribute('data-state') === 'idle' && last.classList.contains('ddw-mini-avatar--active'); })()`, 10_000);
    const afterSecond = await avatarMetrics(cdp);
    const old1 = afterSecond.avatars[0];
    const cur2 = afterSecond.latestAvatar;
    const phasesDiffer = old1?.dataPhase !== cur2?.dataPhase && old1?.face?.animationDelay !== cur2?.face?.animationDelay;
    check('lifecycle:history-calm-and-unsynchronized', afterSecond.avatarCount === 2 && afterSecond.activeCount === 1 && afterSecond.calmCount === 1 && afterSecond.staticCount === 0
      && old1?.calm && !old1.static && !old1.active && old1.ariaHidden === 'true' && old1.role === null
      && /ddw-avatar-calm-float/.test(old1.body?.animationName || '') && /ddw-face-calm/.test(old1.face?.animationName || '') && old1.face?.animationDuration === '21s'
      && old1.faceLayerCount === 1 && old1.oldLayerCount === 0
      && /ddw-avatar-idle/.test(cur2?.body?.animationName || '') && /ddw-face-active/.test(cur2?.face?.animationName || '')
      && cur2?.role === 'button' && cur2?.tabindex === '0' && cur2?.ariaLabel === en.motionPause && phasesDiffer, {
      old: { phase: old1?.dataPhase, delay: old1?.face?.animationDelay, body: old1?.body?.animationName, face: old1?.face?.animationName, duration: old1?.face?.animationDuration },
      current: { phase: cur2?.dataPhase, delay: cur2?.face?.animationDelay, body: cur2?.body?.animationName, role: cur2?.role },
    });

    // ---- No results: gentle tilt one-shot + calm continuous atlas motion (not static) ----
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
      && /ddw-avatar-calm-float/.test(nrCur.body?.animationName || '') && /ddw-face-calm/.test(nrCur.face?.animationName || '')
      && nrCur.face?.animationDuration === '21s' && nrCur.faceLayerCount === 1 && nrCur.oldLayerCount === 0
      && nrLastText.text === en.assistantNoResults && nrLastText.cards === 0 && nrLastText.suggestions === 3, { avatar: nrCur, text: nrLastText, counts: { active: nrSettled.activeCount, calm: nrSettled.calmCount, static: nrSettled.staticCount } });
    screenshots.push(await writeArtifact('phase9-mini-warrior-v31-no-results.png', await capturePng(cdp, { fullPage: false })));

    // ---- Error + retry: error avatar static, history calm, retry resumes active ----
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
    const errFaceStatic = errAv?.face?.animationName === 'none' && errAv?.face?.backgroundPositionX === '0%' && errAv?.face?.display !== 'none' && errAv?.faceLayerCount === 1 && errAv?.oldLayerCount === 0;
    check('states:error-static-no-research-impression', errAv?.state === 'error' && errAv.static && !errAv.active && !errAv.calm
      && errAv.animationName === 'none' && errAv.body?.animationName === 'none' && errAv.face?.animationName === 'none'
      && errAv.orbit?.display === 'none' && errFaceStatic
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
      && dAv.animationName === 'none' && dAv.body?.animationName === 'none' && dAv.face?.animationName === 'none'
      && dAv.face?.backgroundPositionX === '0%' && dAv.orbit?.display === 'none' && disabledMetrics.activeCount === 0 && disabledText === en.errorServer, { avatar: dAv, text: disabledText });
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
      && /ddw-face-calm/.test(iAv.face?.animationName || '') && iAv.face?.animationDuration === '24s'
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

    // ---- Fallback: blocked 512 image uses assistant-64, hides the face atlas + orbit ----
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
    check('fallback:image-error-uses-static-face-hidden', fbAv?.fallback && fbAv.className.includes('ddw-mini-avatar--fallback')
      && fbAv.image?.src.endsWith(AVATAR_FALLBACK_PATH) && fbAv.image?.naturalWidth === 64
      && fbAv.state === 'idle' && fbAv.active && fbAv.faceLayerCount === 1 && fbAv.oldLayerCount === 0
      && fbAv.face?.display === 'none' && fbAv.orbit?.display === 'none' && fb.avatarCount === 1,
      { src: fbAv?.image?.src, naturalWidth: fbAv?.image?.naturalWidth, face: fbAv?.face, orbit: fbAv?.orbit?.display });
    await evaluate(cdp, `document.querySelector('.ddw-msg--assistant:not(.ddw-msg--loading):not(.ddw-msg--error)')?.scrollIntoView({ block: 'center' })`);
    await sleep(80);
    screenshots.push(await writeArtifact('phase9-mini-warrior-v31-fallback.png', await capturePng(cdp, { fullPage: false })));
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
    const reducedFaceOk = reducedAv?.face?.animationName === 'none' && reducedAv?.face?.backgroundPositionX === '0%'
      && reducedAv?.face?.display !== 'none' && reducedAv?.face?.opacity === '1' && reducedAv?.faceLayerCount === 1 && reducedAv?.oldLayerCount === 0;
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
        && av.role === 'button' && av.faceLayerCount === 1 && av.oldLayerCount === 0 && av.face?.exists
        && faceRectFitsAvatar(av.bodyRect, av.face?.rect) && av.face?.display !== 'none' && /ddw-avatar-idle/.test(av.body?.animationName || '');
      report.responsive[width] = { ok: sizeOk && layoutOk, expected, actual: { width: av?.width, height: av?.height }, scrollWidth: m.viewport.scrollWidth, viewport: m.viewport.width };
      check(`responsive:${width}`, sizeOk && layoutOk, report.responsive[width]);
      if (width === 375) {
        await evaluate(cdp, `[...document.querySelectorAll('.ddw-mini-avatar')].at(-1)?.scrollIntoView({ block: 'center' })`);
        await sleep(100);
        screenshots.push(await writeArtifact('phase9-mini-warrior-v31-mobile-chat.png', await capturePng(cdp, { fullPage: false })));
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
    screenshots.push(await writeArtifact('phase9-mini-warrior-v31-dark.png', await capturePng(cdp, { fullPage: true })));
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
        && hm.faceLayerCount === 1 && hm.oldLayerCount === 0 && hm.face?.exists && faceRectFitsAvatar(hm.bodyRect, hm.face?.rect)
        && hm.face?.display !== 'none' && faceRectOk
        && hm.face?.backgroundSize === '900% 100%' && hm.titleRect && hm.rect
        && (rtl ? hm.rect.left >= hm.titleRect.right - 1 : hm.rect.right <= hm.titleRect.left + 1)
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
        && av.ariaLabel === messages.motionPause && av.ariaPressed === 'false' && av.faceLayerCount === 1 && av.oldLayerCount === 0
        && Number.parseFloat(av.width) === 48 && av.image?.complete && av.image?.naturalWidth === 512 && av.image?.objectFit === 'contain'
        && faceRectFitsAvatar(av.bodyRect, av.face?.rect)
        && /ddw-avatar-idle/.test(av.body?.animationName || '') && /ddw-face-active/.test(av.face?.animationName || '')
        && placementOk && metrics.viewport.scrollWidth <= metrics.viewport.width + 1
        && metrics.roleLabels.length === 1 && metrics.roleLabels[0] === messages.assistantMessageLabel
        && metrics.faviconHref === '/ui/brand/favicon-32.png' && metrics.logoHref === '/ui/brand/dmdwarrior-logo-light.png'
        && !/\b(assistantMessageLabel|assistantLoading|assistantNoResults|answerLead|motionPause|motionResume)\b/.test(metrics.visibleText);
      report.locales[locale] = { ok, dir: metrics.root?.dir, lang: metrics.root?.lang, state: av?.state, width: av?.width, placementOk };
      check(`locale:${locale}:conversation-expressive`, ok, report.locales[locale]);
      if (locale === 'tr') screenshots.push(await writeArtifact('phase9-mini-warrior-v31-light.png', await capturePng(cdp, { fullPage: true })));
      if (locale === 'ar') screenshots.push(await writeArtifact('phase9-mini-warrior-v31-ar-rtl.png', await capturePng(cdp, { fullPage: true })));
    }

    // ---- Chinese long follow-up at mobile width: calm history + active expressive, no overflow ----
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
      && zhMetrics.avatars.slice(0, -1).every((a) => a.calm && /ddw-avatar-calm-float/.test(a.body?.animationName || '') && /ddw-face-calm/.test(a.face?.animationName || '') && a.faceLayerCount === 1 && a.oldLayerCount === 0)
      && /ddw-face-active/.test(zhMetrics.latestAvatar?.face?.animationName || '')
      && zhMetrics.latestAvatar?.dataPhase !== zhMetrics.avatars[0]?.dataPhase;
    check('locale:zh:mobile-calm-history-active-current', zhOk, { count: zhMetrics.avatarCount, active: zhMetrics.activeCount, calm: zhMetrics.calmCount, static: zhMetrics.staticCount, scrollWidth: zhMetrics.viewport.scrollWidth, viewport: zhMetrics.viewport.width, width: zhMetrics.latestAvatar?.width });
    screenshots.push(await writeArtifact('phase9-mini-warrior-v31-zh-mobile.png', await capturePng(cdp, { fullPage: true })));

    // ---- Preview page checks + real 256px frame-by-frame visor overflow verification ----
    await setViewport(cdp, 1280, 900);
    await setScheme(cdp, 'light');
    const previewUrl = pathToFileURL(path.join(ARTIFACTS, 'phase9-mini-warrior-v3.1-preview.html')).href;
    await navigate(cdp, previewUrl);
    await waitFor(cdp, 'document.readyState === "complete" && document.querySelectorAll(".preview-expression-card").length === 9', 20_000);
    await sleep(450);
    const previewMetrics = await evaluate(cdp, `(() => {
      const root = document.querySelector('.preview-root');
      const theme = document.getElementById('preview-theme');
      theme.click(); const dark = root.getAttribute('data-theme') === 'dark'; theme.click(); const light = root.getAttribute('data-theme') === 'light';
      const hero = document.querySelector('#preview-live-hero button.ddw-hero-avatar');
      hero.click();
      const paused = root.classList.contains('ddw-motion-paused') && hero.getAttribute('aria-pressed') === 'true' && hero.getAttribute('aria-label') === 'Resume animations';
      hero.click();
      const resumed = !root.classList.contains('ddw-motion-paused') && hero.getAttribute('aria-pressed') === 'false' && hero.getAttribute('aria-label') === 'Pause animations';
      const btn5 = document.querySelector('[data-set-frame="4"]'); btn5.click();
      const inspector = document.getElementById('preview-inspector');
      const frame4 = inspector.getAttribute('data-frame') === '4'
        && [...inspector.querySelectorAll('.ddw-mini-avatar__face')].every((f) => f.getAnimations().length === 0 && getComputedStyle(f).backgroundPositionX === '50%');
      document.getElementById('preview-replay').click();
      const cards = [...document.querySelectorAll('.preview-expression-card')];
      const cardsSizesOk = cards.length === 9 && cards.every((card) => {
        const expected = ['256px', '96px', '84px', '72px', '48px', '44px', '40px'];
        const labels = [...card.querySelectorAll('.preview-size-item span')].map((s) => s.textContent.trim());
        return expected.every((label) => labels.includes(label));
      });
      return {
        dark, light, paused, resumed, frame4, cardsSizesOk,
        imagesOk: [...document.images].every((img) => img.complete && img.naturalWidth > 0),
        faceAtlasLoaded: [...document.querySelectorAll('.ddw-mini-avatar__face')].every((f) => /mini-warrior-ai-face-atlas\\.png/.test(getComputedStyle(f).backgroundImage)),
        noExternalUrls: [...document.querySelectorAll('[src],[href]')].every((el) => { const u = el.getAttribute('src') || el.getAttribute('href') || ''; return !/^(https?:)?\\/\\//i.test(u); }),
        separateToggleButtons: document.querySelectorAll('.ddw-motion-toggle').length,
        faceLayerCount: document.querySelectorAll('.ddw-mini-avatar__face').length,
        oldLayerCount: document.querySelectorAll('.ddw-mini-avatar__eyes, .ddw-mini-avatar__brows, .ddw-mini-avatar__mouth, .ddw-mini-avatar__face-layer').length,
      };
    })()`);
    report.preview.metrics = previewMetrics;
    check('preview:v31-controls-assets-static-frames', previewMetrics.dark && previewMetrics.light && previewMetrics.paused && previewMetrics.resumed
      && previewMetrics.frame4 && previewMetrics.cardsSizesOk && previewMetrics.imagesOk && previewMetrics.faceAtlasLoaded
      && previewMetrics.noExternalUrls && previewMetrics.separateToggleButtons === 0 && previewMetrics.oldLayerCount === 0
      && previewMetrics.faceLayerCount > 60, previewMetrics);
    await evaluate(cdp, "document.querySelector('[data-set-frame=\\\"0\\\"]').click()");
    await sleep(160);
    const preview256 = await captureElementPng(cdp, '#preview-inspector .preview-size-256');
    const frameOverflow = {};
    let overflowOk = preview256.width === 256;
    for (let f = 1; f < 9; f++) {
      await evaluate(cdp, `document.querySelector('[data-set-frame="${f}"]').click()`);
      await sleep(130);
      const shot = await captureElementPng(cdp, '#preview-inspector .preview-size-256');
      const d = visorOverflowDiff(preview256, shot, VISOR_ALLOWED);
      frameOverflow[f] = { ...d, width: shot.width, height: shot.height };
      if (shot.width !== 256 || d.total <= 0 || d.out !== 0) overflowOk = false;
    }
    report.preview.frameOverflow = frameOverflow;
    check('preview:v31-256px-expressions-only-change-inside-visor', overflowOk, frameOverflow);
    await evaluate(cdp, "document.querySelector('[data-set-frame=\\\"0\\\"]').click()");
    await sleep(100);
    await evaluate(cdp, 'window.scrollTo(0, 0)');
    await sleep(120);
    screenshots.push(await writeArtifact('phase9-mini-warrior-v31-preview-desktop.png', await capturePng(cdp, { fullPage: true, maxHeight: 12000 })));
    await setViewport(cdp, 375, 900);
    await sleep(300);
    await evaluate(cdp, 'window.scrollTo(0, 0)');
    await sleep(100);
    screenshots.push(await writeArtifact('phase9-mini-warrior-v31-preview-mobile.png', await capturePng(cdp, { fullPage: true, maxHeight: 16000 })));

    check('runtime:no-page-exceptions', pageExceptions.length === 0, pageExceptions.slice(0, 5));
    check('runtime:no-csp-errors', cssErrors.length === 0, cssErrors.slice(0, 5));
    // Go back to the app to check visible raw locale keys if needed; preview only has English static labels.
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
  console.log(JSON.stringify({ summary: report.summary, checksByGroup: report.checksByGroup, asset: report.asset, pixel: report.pixel, preview: report.preview, failed: failures.slice(0, 20), screenshots: screenshots.map((s) => s.path), performance: report.performance }, null, 2));
  if (failures.length > 0) process.exitCode = 1;
}
main().catch((err) => { console.error(err); process.exitCode = 1; });
