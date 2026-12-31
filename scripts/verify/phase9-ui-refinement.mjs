#!/usr/bin/env node
/**
 * Phase 9 UI refinement audit: medical disclaimer + standardized footer.
 *
 * Browser-dependent (Chrome/Edge DevTools Protocol, no extra dependency).
 * Verifies all 10 locales, light/dark themes, 320/375/768/1280/1920 widths,
 * Arabic RTL, footer/disclaimer copy and links, reference-matched visual
 * tokens, horizontal overflow, layout shift and after screenshots.
 *
 * Writes docs/phases/artifacts/phase9-ui-refinement.json and
 * docs/phases/artifacts/phase9-ui-refinement-after-*.png.
 */
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { access, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { buildRuntime } from '../../src/server/runtime.js';
import { SUPPORTED_LOCALES, LOCALE_ROUTES, mainSiteFooterUrls } from '../../web/ui/ui-core.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const ARTIFACTS = path.join(ROOT, 'docs', 'phases', 'artifacts');
const WIDTHS = [320, 375, 768, 1280, 1920];
const THEMES = ['light', 'dark'];
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const checks = [];
const failures = [];

function check(name, ok, detail = null) {
  const entry = { name, ok: Boolean(ok), ...(detail !== null && detail !== undefined ? { detail } : {}) };
  checks.push(entry);
  if (!ok) failures.push(entry);
}

const THEME_TOKENS = {
  light: {
    pageBg: 'rgb(250, 250, 250)',
    cardBg: 'rgb(255, 255, 255)',
    footerBg: 'rgb(245, 245, 245)',
    mutedText: 'rgb(89, 89, 89)',
    border: 'rgb(229, 229, 229)',
    link: 'rgb(193, 0, 0)',
    noticeBg: 'rgb(255, 251, 235)',
    noticeBorder: 'rgb(229, 192, 123)',
    noticeText: 'rgb(74, 51, 0)',
  },
  dark: {
    pageBg: 'rgb(15, 23, 42)',
    cardBg: 'rgb(30, 41, 59)',
    footerBg: 'rgb(36, 50, 71)',
    mutedText: 'rgb(203, 213, 225)',
    border: 'rgb(71, 85, 105)',
    link: 'rgb(255, 170, 170)',
    noticeBg: 'rgb(42, 33, 15)',
    noticeBorder: 'rgb(156, 116, 37)',
    noticeText: 'rgb(248, 229, 189)',
  },
};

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
    this.ready = new Promise((resolve, reject) => {
      this.ws.onopen = () => resolve();
      this.ws.onerror = (ev) => reject(new Error(`CDP websocket error: ${ev?.message || 'unknown'}`));
    });
    this.ws.onmessage = (event) => {
      const msg = JSON.parse(event.data);
      if (!msg.id) return;
      const pending = this.pending.get(msg.id);
      if (!pending) return;
      this.pending.delete(msg.id);
      if (msg.error) pending.reject(new Error(`${msg.error.message || 'CDP error'} (${msg.error.code || ''})`));
      else pending.resolve(msg.result);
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
    await sleep(100);
  }
  throw new Error(`Timed out waiting for: ${expression}${lastError ? ` (${lastError.message})` : ''}`);
}

async function navigate(cdp, url) {
  await cdp.send('Page.navigate', { url });
  await waitFor(cdp, `document.readyState === 'complete'`, 30_000);
}

async function waitHydrated(cdp) {
  await waitFor(cdp, `!!document.querySelector('.ddw-root[data-ddw-mounted="1"]')`, 30_000);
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

async function setScheme(cdp, scheme) {
  await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }] });
  await sleep(60);
}

async function setStoredTheme(cdp, baseUrl, theme) {
  await setScheme(cdp, theme);
  await navigate(cdp, `${baseUrl}/`);
  await evaluate(cdp, `localStorage.setItem('ddw-theme', ${JSON.stringify(theme)})`);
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

function approx(actual, expected, tolerance = 0.75) {
  return Number.isFinite(actual) && Math.abs(actual - expected) <= tolerance;
}

function installVitalsScript() {
  return `(() => {
    window.__ddwRefinementVitals = { cls: 0 };
    try {
      new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) {
          if (!entry.hadRecentInput) window.__ddwRefinementVitals.cls += entry.value;
        }
      }).observe({ type: 'layout-shift', buffered: true });
    } catch { /* observer unavailable */ }
  })();`;
}

async function readMetrics(cdp) {
  return evaluate(cdp, `(() => {
    const q = (s) => document.querySelector(s);
    const all = (s) => [...document.querySelectorAll(s)];
    const style = (el) => (el ? getComputedStyle(el) : null);
    const rect = (el) => {
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { left: r.left + window.scrollX, right: r.right + window.scrollX, top: r.top + window.scrollY, bottom: r.bottom + window.scrollY, width: r.width, height: r.height };
    };
    const info = (el) => {
      const s = style(el);
      if (!s) return null;
      return {
        rect: rect(el),
        color: s.color,
        backgroundColor: s.backgroundColor,
        borderColor: s.borderColor,
        borderTopColor: s.borderTopColor,
        borderTopWidth: s.borderTopWidth,
        borderTopStyle: s.borderTopStyle,
        borderRadius: s.borderRadius,
        fontSize: parseFloat(s.fontSize),
        lineHeight: parseFloat(s.lineHeight),
        fontWeight: Number(s.fontWeight),
        textAlign: s.textAlign,
        paddingInlineStart: parseFloat(s.paddingInlineStart),
        paddingInlineEnd: parseFloat(s.paddingInlineEnd),
        paddingTop: parseFloat(s.paddingTop),
        paddingBottom: parseFloat(s.paddingBottom),
        marginTop: parseFloat(s.marginTop),
        maxWidth: s.maxWidth,
        boxShadow: s.boxShadow,
        textDecorationLine: s.textDecorationLine,
        textDecorationStyle: s.textDecorationStyle,
        textUnderlineOffset: s.textUnderlineOffset,
        display: s.display,
        flexWrap: s.flexWrap,
        justifyContent: s.justifyContent,
        gap: s.gap,
        overflowWrap: s.overflowWrap,
      };
    };
    const root = q('.ddw-root');
    const main = q('.ddw-main');
    const notice = q('.ddw-notice--compact');
    const noticeText = q('.ddw-notice--compact .ddw-notice__text');
    const noticeMark = q('.ddw-notice--compact .ddw-notice__mark');
    const footer = q('.ddw-footer');
    const card = q('.ddw-footer__card');
    const linksBox = q('.ddw-footer__links');
    const links = all('.ddw-footer__links .ddw-footer__link');
    const dot = q('.ddw-footer__dot');
    const disclaimer = q('.ddw-footer__disclaimer');
    const copyright = q('.ddw-footer__copyright');
    const initiative = q('.ddw-footer__initiative');
    const mainRect = rect(main);
    const mainStyle = style(main);
    const mainContent = mainRect && mainStyle ? {
      left: mainRect.left + parseFloat(mainStyle.paddingLeft),
      right: mainRect.right - parseFloat(mainStyle.paddingRight),
      width: mainRect.width - parseFloat(mainStyle.paddingLeft) - parseFloat(mainStyle.paddingRight),
    } : null;
    const offenders = all('.ddw-footer *, .ddw-notice--compact, .ddw-notice--compact *').filter((el) => {
      const s = style(el);
      if (!s || s.display === 'none' || s.visibility === 'hidden') return false;
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0 && (r.left < -1 || r.right > window.innerWidth + 1);
    }).slice(0, 8).map((el) => ({ tag: el.tagName.toLowerCase(), cls: typeof el.className === 'string' ? el.className : '' }));
    return {
      viewport: {
        width: window.innerWidth,
        height: window.innerHeight,
        scrollWidth: document.documentElement.scrollWidth,
        bodyScrollWidth: document.body.scrollWidth,
        scrollHeight: document.documentElement.scrollHeight,
      },
      root: root ? { theme: root.getAttribute('data-theme'), dir: root.getAttribute('dir'), lang: root.getAttribute('lang'), mounted: root.getAttribute('data-ddw-mounted') } : null,
      htmlDir: document.documentElement.dir,
      noticeFirst: Boolean(notice && main && notice === main.firstElementChild),
      mainContent,
      notice: notice && noticeText && noticeMark ? {
        ...info(notice),
        text: noticeText.textContent.trim(),
        textColor: style(noticeText).color,
        textAlignText: style(noticeText).textAlign,
        markText: noticeMark.textContent.trim(),
        markColor: style(noticeMark).color,
        markBg: style(noticeMark).backgroundColor,
        parentTag: notice.parentElement ? notice.parentElement.tagName : null,
      } : null,
      footer: footer && card ? {
        outer: info(footer),
        card: info(card),
        linksBox: info(linksBox),
        disclaimer: { ...info(disclaimer), text: disclaimer ? disclaimer.textContent.trim() : '' },
        links: links.map((a) => ({ text: a.textContent.trim(), href: a.getAttribute('href'), ...info(a) })),
        dot: dot ? { text: dot.textContent, ariaHidden: dot.getAttribute('aria-hidden'), ...info(dot) } : null,
        copyright: { ...info(copyright), text: copyright ? copyright.textContent.trim() : '' },
        initiative: {
          ...info(initiative),
          text: initiative ? initiative.textContent.trim() : '',
          links: initiative ? [...initiative.querySelectorAll('a')].map((a) => ({ text: a.textContent.trim(), href: a.getAttribute('href') })) : [],
        },
        children: card ? [...card.children].map((el) => el.className) : [],
        parentClass: footer.parentElement ? footer.parentElement.className : '',
        previousTag: footer.previousElementSibling ? footer.previousElementSibling.tagName : null,
        linkTotal: all('.ddw-footer a').length,
      } : null,
      cls: window.__ddwRefinementVitals ? window.__ddwRefinementVitals.cls : null,
      offenders,
      visibleText: document.querySelector('.ddw-root')?.innerText || '',
    };
  })()`);
}

function validateCombo({ locale, width, theme, messages, urls, metrics }) {
  const tokens = THEME_TOKENS[theme];
  const mobile = width <= 680;
  const failureNames = [];
  const expect = (name, ok) => {
    if (!ok) failureNames.push(name);
  };

  expect('viewport-width', metrics.viewport.width === width, `${metrics.viewport.width} !== ${width}`);
  expect('root-theme', metrics.root?.theme === theme, `root data-theme=${metrics.root?.theme}`);
  expect('root-dir', metrics.root?.dir === (locale === 'ar' ? 'rtl' : 'ltr'), `root dir=${metrics.root?.dir}`);
  expect('html-dir', metrics.htmlDir === (locale === 'ar' ? 'rtl' : 'ltr'), `html dir=${metrics.htmlDir}`);
  expect('root-lang', metrics.root?.lang === messages.htmlLang, `root lang=${metrics.root?.lang}`);
  expect('overflow', metrics.viewport.scrollWidth <= metrics.viewport.width + 1 && metrics.viewport.bodyScrollWidth <= metrics.viewport.width + 1 && metrics.offenders.length === 0, JSON.stringify({ scrollWidth: metrics.viewport.scrollWidth, bodyScrollWidth: metrics.viewport.bodyScrollWidth, offenders: metrics.offenders }));
  expect('layout-shift', typeof metrics.cls === 'number' && metrics.cls <= 0.01, `cls=${metrics.cls}`);

  const notice = metrics.notice;
  const main = metrics.mainContent;
  expect('notice-present', Boolean(notice && main && notice.parentTag === 'MAIN' && metrics.noticeFirst), 'medical disclaimer must be the first block inside main');
  if (notice && main) {
    const ratio = notice.rect.width / main.width;
    if (mobile) expect('notice-width-mobile', approx(ratio, 1, 0.015), `ratio=${ratio.toFixed(4)}`);
    else expect('notice-width-desktop', approx(ratio, 0.8, 0.015), `ratio=${ratio.toFixed(4)}`);
    const noticeCenter = (notice.rect.left + notice.rect.right) / 2;
    const contentCenter = (main.left + main.right) / 2;
    expect('notice-centered', Math.abs(noticeCenter - contentCenter) <= 1.25, `diff=${(noticeCenter - contentCenter).toFixed(2)}px`);
    expect('notice-text-center', notice.textAlign === 'center' && notice.textAlignText === 'center', `notice=${notice.textAlign} text=${notice.textAlignText}`);
    expect('notice-copy', notice.text === messages.medicalNotice, 'medical notice text must remain unchanged');
    expect('notice-mark', notice.markText === 'i', `mark=${notice.markText}`);
    expect('notice-font-size', approx(notice.fontSize, mobile ? 12.16 : 12.64, 0.05), `fontSize=${notice.fontSize}`);
    expect('notice-radius', notice.borderRadius === (mobile ? '10px' : '11px'), `radius=${notice.borderRadius}`);
    expect('notice-colors', notice.backgroundColor === tokens.noticeBg && notice.borderColor === tokens.noticeBorder && notice.textColor === tokens.noticeText && notice.color === tokens.noticeText, JSON.stringify({ bg: notice.backgroundColor, border: notice.borderColor, color: notice.color, textColor: notice.textColor }));
  } else {
    for (const name of ['notice-width-mobile', 'notice-width-desktop', 'notice-centered', 'notice-text-center', 'notice-copy', 'notice-mark', 'notice-font-size', 'notice-radius', 'notice-colors']) failureNames.push(name);
  }

  const footer = metrics.footer;
  expect('footer-outside-main', Boolean(footer && footer.previousTag === 'MAIN' && footer.parentClass.includes('ddw-root')), JSON.stringify({ previousTag: footer?.previousTag, parentClass: footer?.parentClass }));
  expect('footer-present', Boolean(footer), 'footer exists');
  if (footer) {
    const expectedInitiative = `${messages.footerInitiativeBefore}${messages.footerSiteName}${messages.footerInitiativeAfter}`;
    expect('footer-copy-brand', footer.disclaimer.text === messages.footerDisclaimer && footer.copyright.text === messages.footerCopyright && footer.initiative.text === expectedInitiative && footer.initiative.links.length === 1 && footer.initiative.links[0].text === messages.footerSiteName, JSON.stringify({ disclaimer: footer.disclaimer.text, copyright: footer.copyright.text, initiative: footer.initiative.text }));
    expect('footer-order', footer.children.join('>') === 'ddw-footer__disclaimer>ddw-footer__links>ddw-footer__copyright>ddw-footer__initiative', footer.children.join('>'));
    expect('footer-link-count', footer.linkTotal === 3 && footer.links.length === 2, `links=${footer.linkTotal}`);
    expect('footer-link-copy', footer.links[0]?.text === messages.footerAbout && footer.links[1]?.text === messages.footerContact && footer.initiative.links[0]?.text === messages.footerSiteName, JSON.stringify(footer.links.map((l) => l.text)));
    expect('footer-link-hrefs', footer.links[0]?.href === urls.aboutUs && footer.links[1]?.href === urls.contact && footer.initiative.links[0]?.href === urls.home, JSON.stringify({ about: footer.links[0]?.href, contact: footer.links[1]?.href, site: footer.initiative.links[0]?.href }));
    expect('footer-links-same-line', Boolean(footer.links[0] && footer.links[1] && Math.abs(footer.links[0].rect.top - footer.links[1].rect.top) <= 1.25), JSON.stringify(footer.links.map((l) => ({ top: l.rect.top, left: l.rect.left }))));
    expect('footer-dot', footer.dot?.text === '·' && footer.dot?.ariaHidden === 'true', JSON.stringify({ text: footer.dot?.text, aria: footer.dot?.ariaHidden }));
    const about = footer.links[0]?.rect;
    const contact = footer.links[1]?.rect;
    const dotRect = footer.dot?.rect;
    const directed = locale === 'ar'
      ? Boolean(about && contact && dotRect && about.left >= dotRect.right - 0.5 && dotRect.left >= contact.right - 0.5)
      : Boolean(about && contact && dotRect && dotRect.left >= about.right - 0.5 && contact.left >= dotRect.right - 0.5);
    expect('footer-link-direction', directed, JSON.stringify({ about, dot: dotRect, contact }));
    expect('footer-link-style', footer.links.every((l) => l.color === tokens.link && l.textDecorationLine.includes('underline') && l.textDecorationStyle === 'dotted' && l.textUnderlineOffset === '4px'), JSON.stringify(footer.links.map((l) => ({ color: l.color, line: l.textDecorationLine, style: l.textDecorationStyle, offset: l.textUnderlineOffset }))));
    expect('footer-last-line-bold', footer.initiative.fontWeight >= 700 && footer.copyright.fontWeight < 700, JSON.stringify({ initiative: footer.initiative.fontWeight, copyright: footer.copyright.fontWeight }));
    expect('footer-text-center', footer.outer.textAlign === 'center' && footer.outer.color === tokens.mutedText, JSON.stringify({ outerAlign: footer.outer.textAlign, color: footer.outer.color }));
    expect('footer-outer', approx(footer.outer.rect.width, width, 1) && footer.outer.backgroundColor === tokens.footerBg && footer.outer.borderTopWidth === '1px' && footer.outer.borderTopStyle === 'solid' && footer.outer.borderTopColor === tokens.border && footer.outer.boxShadow.includes('inset') && approx(footer.outer.fontSize, 14, 0.05), JSON.stringify({ rect: footer.outer.rect, bg: footer.outer.backgroundColor, border: footer.outer.borderTopWidth, borderColor: footer.outer.borderTopColor, shadow: footer.outer.boxShadow, fontSize: footer.outer.fontSize }));
    expect('footer-card', footer.card.textAlign === 'center' && footer.card.backgroundColor === tokens.cardBg && footer.card.borderColor === tokens.border && footer.card.borderTopWidth === '1px' && footer.card.borderRadius === '16px' && footer.card.maxWidth === '896px' && approx(footer.card.lineHeight, 22.75, 0.1), JSON.stringify({ bg: footer.card.backgroundColor, border: footer.card.borderColor, radius: footer.card.borderRadius, maxWidth: footer.card.maxWidth, lineHeight: footer.card.lineHeight }));
    const cardCenter = (footer.card.rect.left + footer.card.rect.right) / 2;
    expect('footer-card-centered', Math.abs(cardCenter - width / 2) <= 1.25, `diff=${(cardCenter - width / 2).toFixed(2)}px`);
    const outerPad = width >= 640 ? 24 : 12;
    const cardPad = width >= 640 ? 24 : 16;
    const expectedCardWidth = width >= 1000 ? 896 : width - outerPad * 2;
    expect('footer-spacing', approx(footer.card.rect.width, expectedCardWidth, 1.25) && approx(footer.outer.paddingTop, 24, 0.25) && approx(footer.outer.paddingBottom, 16, 0.25) && approx(footer.outer.paddingInlineStart, outerPad, 0.25) && approx(footer.outer.paddingInlineEnd, outerPad, 0.25) && approx(footer.card.paddingTop, 20, 0.25) && approx(footer.card.paddingBottom, 20, 0.25) && approx(footer.card.paddingInlineStart, cardPad, 0.25) && approx(footer.card.paddingInlineEnd, cardPad, 0.25), JSON.stringify({ cardWidth: footer.card.rect.width, outer: [footer.outer.paddingTop, footer.outer.paddingBottom, footer.outer.paddingInlineStart, footer.outer.paddingInlineEnd], card: [footer.card.paddingTop, footer.card.paddingBottom, footer.card.paddingInlineStart, footer.card.paddingInlineEnd] }));
    const rowGaps = [footer.linksBox?.marginTop, footer.copyright.marginTop, footer.initiative.marginTop].map((n) => Number(n));
    expect('footer-row-gaps', rowGaps.every((n) => approx(n, 8, 0.1)), JSON.stringify(rowGaps));
    expect('footer-disclaimer-size', approx(footer.disclaimer.fontSize, 12, 0.05) && footer.disclaimer.textAlign === 'center' && footer.disclaimer.color === tokens.mutedText, JSON.stringify({ fontSize: footer.disclaimer.fontSize, align: footer.disclaimer.textAlign, color: footer.disclaimer.color }));
    expect('footer-links-layout', footer.linksBox?.display === 'flex' && footer.linksBox?.justifyContent === 'center' && footer.linksBox?.flexWrap === 'wrap', JSON.stringify({ display: footer.linksBox?.display, justify: footer.linksBox?.justifyContent, wrap: footer.linksBox?.flexWrap }));
  } else {
    for (const name of ['footer-copy-brand', 'footer-order', 'footer-link-count', 'footer-link-copy', 'footer-link-hrefs', 'footer-links-same-line', 'footer-dot', 'footer-link-direction', 'footer-link-style', 'footer-last-line-bold', 'footer-text-center', 'footer-outer', 'footer-card', 'footer-card-centered', 'footer-spacing', 'footer-row-gaps', 'footer-disclaimer-size', 'footer-links-layout']) failureNames.push(name);
  }
  expect('visible-copy-no-key-leak', !/\b(footerDisclaimer|footerAbout|footerContact|footerCopyright|footerInitiativeBefore|footerInitiativeAfter|footerLinksLabel|footerSiteName|medicalNotice)\b/.test(metrics.visibleText), 'raw locale keys in visible text');
  return failureNames;
}

async function buildContactSheet(cdp, { title, images, outputName }) {
  const rows = images.map(({ locale, png }) => `<section><div class="label">${locale.toUpperCase()}</div><img src="data:image/png;base64,${png.toString('base64')}" alt="${locale}"></section>`).join('\n');
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><style>
    body{margin:0;padding:16px;background:#e5e7eb;font-family:system-ui,sans-serif;color:#111827}
    h1{font-size:18px;margin:0 0 12px}
    section{margin:0 0 12px;background:#fff;border:1px solid #cbd5e1;border-radius:10px;overflow:hidden}
    .label{font-size:12px;font-weight:700;padding:5px 10px;background:#f1f5f9;border-bottom:1px solid #cbd5e1}
    img{display:block;max-width:100%;height:auto;margin:0 auto}
  </style></head><body><h1>${title}</h1>${rows}</body></html>`;
  const tmpFile = path.join(os.tmpdir(), `ddw-ui-refinement-sheet-${Date.now()}.html`);
  await writeFile(tmpFile, html, 'utf8');
  await cdp.send('Page.navigate', { url: `file:///${tmpFile.replaceAll('\\', '/')}` });
  await waitFor(cdp, `document.readyState === 'complete'`, 20_000);
  await sleep(150);
  const png = await capturePng(cdp, { fullPage: true });
  await rm(tmpFile, { force: true }).catch(() => {});
  return writeArtifact(outputName, png);
}

async function main() {
  const chromePath = await findChrome();
  if (!chromePath) throw new Error('Chrome/Edge not found. Set CHROME_PATH to run the UI refinement audit.');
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
  const profileDir = await mkdtemp(path.join(os.tmpdir(), 'ddw-refinement-'));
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
  const matrix = [];
  const screenshots = [];
  const report = {
    generatedAt: new Date().toISOString(),
    browser: path.basename(chromePath),
    widths: WIDTHS,
    themes: THEMES,
    locales: SUPPORTED_LOCALES,
    reference: {
      url: 'https://dmdwarrior.com/duchenne-exon-deletion-tool/',
      tokens: THEME_TOKENS,
      geometry: {
        footerMaxWidthPx: 896,
        footerCardRadiusPx: 16,
        footerOuterPaddingInlinePx: { mobile: 12, desktop: 24 },
        footerOuterPaddingTopPx: 24,
        footerOuterPaddingBottomPx: 16,
        footerCardPaddingInlinePx: { mobile: 16, desktop: 24 },
        footerCardPaddingBlockPx: 20,
        footerRowGapPx: 8,
        footerFontSizePx: 14,
        footerLineHeight: 1.625,
        disclaimerFontSizePx: 12,
        noticeDesktopWidthRatio: 0.8,
        noticeMobileWidthRatio: 1,
      },
    },
    checks,
    failures,
    summary: null,
    matrix,
    screenshots,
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
    await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: installVitalsScript() });

    // ---- Matrix: 10 locales × 5 widths × 2 themes = 100 combos ----
    for (const theme of THEMES) {
      await setStoredTheme(cdp, baseUrl, theme);
      for (const locale of SUPPORTED_LOCALES) {
        const messages = localeData[locale];
        const urls = mainSiteFooterUrls(locale);
        for (const width of WIDTHS) {
          await setScheme(cdp, theme);
          await setViewport(cdp, width, 900);
          await navigate(cdp, `${baseUrl}${LOCALE_ROUTES[locale]}`);
          await waitHydrated(cdp);
          await sleep(320);
          const metrics = await readMetrics(cdp);
          const failedNames = validateCombo({ locale, width, theme, messages, urls, metrics });
          const entry = {
            locale,
            width,
            theme,
            ok: failedNames.length === 0,
            failed: failedNames,
            metrics: {
              rootTheme: metrics.root?.theme,
              rootDir: metrics.root?.dir,
              noticeWidthRatio: metrics.notice && metrics.mainContent ? Number((metrics.notice.rect.width / metrics.mainContent.width).toFixed(4)) : null,
              noticeFontSize: metrics.notice?.fontSize ?? null,
              footerCardWidth: metrics.footer?.card.rect.width ?? null,
              footerCardLeft: metrics.footer?.card.rect.left ?? null,
              footerCardRight: metrics.footer?.card.rect.right ?? null,
              footerLinksTop: metrics.footer?.links.map((l) => l.rect.top) ?? null,
              footerLinkColors: metrics.footer?.links.map((l) => l.color) ?? null,
              scrollWidth: metrics.viewport.scrollWidth,
              cls: metrics.cls,
            },
          };
          matrix.push(entry);
          check(`matrix:${locale}:${width}:${theme}`, entry.ok, entry.ok ? null : failedNames);
        }
      }
    }

    // ---- Evidence screenshots (after): desktop/mobile, dark, Arabic RTL ----
    await setStoredTheme(cdp, baseUrl, 'light');
    const footerSheet = [];
    const noticeSheet = [];
    for (const locale of SUPPORTED_LOCALES) {
      await setScheme(cdp, 'light');
      await setViewport(cdp, 1280, 900);
      await navigate(cdp, `${baseUrl}${LOCALE_ROUTES[locale]}`);
      await waitHydrated(cdp);
      await sleep(550);
      const footerPng = await capturePng(cdp, { selector: '.ddw-footer' });
      const noticePng = await capturePng(cdp, { selector: '.ddw-notice--compact' });
      footerSheet.push({ locale, png: footerPng });
      noticeSheet.push({ locale, png: noticePng });
      if (locale === 'en') {
        screenshots.push(await writeArtifact('phase9-ui-refinement-after-desktop.png', await capturePng(cdp, { fullPage: true })));
        screenshots.push(await writeArtifact('phase9-ui-refinement-after-disclaimer-desktop.png', noticePng));
        screenshots.push(await writeArtifact('phase9-ui-refinement-after-footer-desktop.png', footerPng));
      }
    }
    screenshots.push(await buildContactSheet(cdp, {
      title: 'DMDWarrior AI footer — 10 locales (1280px, light)',
      images: footerSheet,
      outputName: 'phase9-ui-refinement-after-locales-footer.png',
    }));
    screenshots.push(await buildContactSheet(cdp, {
      title: 'DMDWarrior AI medical disclaimer — 10 locales (1280px, light)',
      images: noticeSheet,
      outputName: 'phase9-ui-refinement-after-locales-disclaimer.png',
    }));

    await setScheme(cdp, 'light');
    await setViewport(cdp, 375, 844);
    await navigate(cdp, `${baseUrl}/`);
    await waitHydrated(cdp);
    await sleep(550);
    screenshots.push(await writeArtifact('phase9-ui-refinement-after-mobile.png', await capturePng(cdp, { fullPage: true })));
    screenshots.push(await writeArtifact('phase9-ui-refinement-after-disclaimer-mobile.png', await capturePng(cdp, { selector: '.ddw-notice--compact' })));
    screenshots.push(await writeArtifact('phase9-ui-refinement-after-footer-mobile.png', await capturePng(cdp, { selector: '.ddw-footer' })));

    await setStoredTheme(cdp, baseUrl, 'dark');
    await setViewport(cdp, 1280, 900);
    await navigate(cdp, `${baseUrl}/`);
    await waitHydrated(cdp);
    await sleep(550);
    screenshots.push(await writeArtifact('phase9-ui-refinement-after-dark.png', await capturePng(cdp, { fullPage: true })));
    screenshots.push(await writeArtifact('phase9-ui-refinement-after-footer-dark.png', await capturePng(cdp, { selector: '.ddw-footer' })));

    await setStoredTheme(cdp, baseUrl, 'light');
    await setViewport(cdp, 1280, 900);
    await navigate(cdp, `${baseUrl}/ar`);
    await waitHydrated(cdp);
    await sleep(550);
    screenshots.push(await writeArtifact('phase9-ui-refinement-after-ar-rtl.png', await capturePng(cdp, { fullPage: true })));
    await setViewport(cdp, 375, 844);
    await navigate(cdp, `${baseUrl}/ar`);
    await waitHydrated(cdp);
    await sleep(550);
    screenshots.push(await writeArtifact('phase9-ui-refinement-after-ar-rtl-mobile.png', await capturePng(cdp, { fullPage: true })));

    check('reference:all-locales-widths-themes-match', matrix.every((m) => m.ok), matrix.filter((m) => !m.ok).map((m) => `${m.locale}:${m.width}:${m.theme}`));
  } finally {
    if (cdp) cdp.close();
    try { chrome.kill(); } catch { /* ignore */ }
    await new Promise((resolve) => server.close(resolve));
    await sleep(250);
    await rm(profileDir, { recursive: true, force: true }).catch(() => {});
  }

  report.summary = {
    combos: matrix.length,
    combosPassed: matrix.filter((m) => m.ok).length,
    checks: checks.length,
    passed: checks.filter((c) => c.ok).length,
    failed: failures.length,
    allPass: failures.length === 0,
  };
  report.failures = failures;
  await writeFile(path.join(ARTIFACTS, 'phase9-ui-refinement.json'), JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify({
    summary: report.summary,
    failed: failures.slice(0, 20),
    screenshots: screenshots.map((s) => s.path),
  }, null, 2));
  if (failures.length > 0) process.exitCode = 1;
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
