/**
 * DMDWarrior AI conversational assistant UI (Phase 8).
 *
 * Shared by the standalone localized landing page (/ui/page.js) and the
 * WordPress embed (/embed/widget.js). All visible text comes from the locale
 * JSON files; dynamic content is inserted with textContent / DOM APIs only.
 * Conversation state lives only in page memory. The only optional browser
 * storage is the light/dark/system theme preference (key "ddw-theme").
 */
import {
  SUPPORTED_LOCALES,
  LOCALE_NAMES,
  normalizeLocale,
  localeDirection,
  htmlLangForLocale,
  hreflangForLocale,
  localeRoute,
  languageLinkLabel,
  mainSiteNavUrls,
  mainSiteFooterUrls,
  headerNavItems,
  ALLOWED_SOURCE_FILTERS,
  validateQuery,
  message,
  errorMessageKey,
  classifyHttpError,
  preparingRetryDelayMs,
} from './ui-core.js';
import {
  buildAssistantReply,
  buildLastTopic,
  resolveFollowUp,
} from './conversation-core.js';
import {
  AVATAR_ASSET_PATH,
  AVATAR_FALLBACK_PATH,
  avatarClassString,
  avatarStateForErrorCode,
  avatarStateForReplyKind,
  avatarTransitionOnAnimationEnd,
  heroAvatarClassString,
  normalizeAvatarState,
  settledAvatarState,
} from './avatar-core.js';

export const THEME_STORAGE_KEY = 'ddw-theme';
let uidCounter = 0;

function createEl(doc, tag, className = '', text = null) {
  const el = doc.createElement(tag);
  if (className) el.className = className;
  if (text !== null) el.textContent = text;
  return el;
}

function createSvg(doc, className, paths = []) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = doc.createElementNS(ns, 'svg');
  svg.setAttribute('class', className);
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  for (const d of paths) {
    const path = doc.createElementNS(ns, 'path');
    path.setAttribute('d', d);
    svg.appendChild(path);
  }
  return svg;
}

function createThemeSwitchIcon(doc, kind) {
  const icon = createSvg(doc, 'ddw-theme-switch__icon', kind === 'sun' ? SUN_ICON_PATHS : MOON_ICON_PATHS);
  if (kind === 'sun') {
    const circle = doc.createElementNS('http://www.w3.org/2000/svg', 'circle');
    circle.setAttribute('cx', '12');
    circle.setAttribute('cy', '12');
    circle.setAttribute('r', '4');
    icon.insertBefore(circle, icon.firstChild);
  }
  return icon;
}

const TOPIC_ICON_PATHS = {
  clinicalTrials: ['M9 3h6M10 3v5l-5 9a2 2 0 0 0 1.8 3h10.4a2 2 0 0 0 1.8-3l-5-9V3'],
  treatments: ['M4 7h16M7 4v6M17 4v6M7 14h10M7 18h6'],
  understand: ['M4 5a3 3 0 0 1 3-1h5v16H7a3 3 0 0 0-3 1V5zm16 0a3 3 0 0 0-3-1h-5v16h5a3 3 0 0 1 3 1V5z'],
  dailyCare: ['M20.8 5.6a5 5 0 0 0-7.1 0L12 7.3l-1.7-1.7a5 5 0 0 0-7.1 7.1L12 21l8.8-8.3a5 5 0 0 0 0-7.1z'],
};
const SUN_ICON_PATHS = ['M12 2v2', 'M12 20v2', 'm4.93 4.93 1.41 1.41', 'm17.66 17.66 1.41 1.41', 'M2 12h2', 'M20 12h2', 'm6.34 17.66-1.41 1.41', 'm19.07 4.93-1.41 1.41'];
const MOON_ICON_PATHS = ['M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z'];
const TOPIC_ORDER = ['clinicalTrials', 'treatments', 'understand', 'dailyCare'];
const SEND_ICON_PATHS = ['M5 12h14M13 6l6 6-6 6'];
const EXTERNAL_ICON_PATHS = ['M15 3h6v6', 'M10 14 21 3', 'M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6'];
const WHATSAPP_ICON_PATHS = ['M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.435 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.480-8.413z'];

export function normalizeTheme(value) {
  return value === 'light' || value === 'dark' ? value : 'system';
}

export function readStoredTheme(storage = null) {
  try {
    const store = storage || (typeof localStorage !== 'undefined' ? localStorage : null);
    if (!store) return 'system';
    const raw = store.getItem(THEME_STORAGE_KEY);
    return raw === 'light' || raw === 'dark' || raw === 'system' ? raw : 'system';
  } catch {
    return 'system';
  }
}

export function storeTheme(value, storage = null) {
  try {
    const store = storage || (typeof localStorage !== 'undefined' ? localStorage : null);
    if (!store) return;
    store.setItem(THEME_STORAGE_KEY, normalizeTheme(value));
  } catch {
    // Storage may be disabled; theme stays in memory.
  }
}

export async function loadLocaleMessages(locale, { baseUrl = '', fetchImpl = fetch } = {}) {
  const normalized = normalizeLocale(locale);
  const base = String(baseUrl || '').replace(/\/+$/, '');
  async function load(code) {
    const response = await fetchImpl(`${base}/ui/locales/${code}.json`, { headers: { Accept: 'application/json' } });
    if (!response.ok) throw new Error(`locale_${code}_${response.status}`);
    return response.json();
  }
  try {
    return { locale: normalized, messages: await load(normalized) };
  } catch (err) {
    if (normalized === 'en') throw err;
    return { locale: 'en', messages: await load('en') };
  }
}

export async function mountSearchWidget(container, options = {}) {
  if (!container) throw new Error('mountSearchWidget requires a container element');
  const doc = container.ownerDocument || document;
  const win = doc.defaultView || (typeof window !== 'undefined' ? window : null);
  const mode = options.mode === 'widget' ? 'widget' : 'page';
  const baseUrl = String(options.baseUrl || '').replace(/\/+$/, '');
  const apiBase = options.apiBase === undefined ? baseUrl : String(options.apiBase || '').replace(/\/+$/, '');
  const fetchImpl = options.fetchImpl || ((...args) => fetch(...args));
  const persistTheme = options.persistTheme === true || (mode === 'page' && options.persistTheme !== false);
  let theme = options.theme !== undefined
    ? normalizeTheme(options.theme)
    : (persistTheme ? readStoredTheme() : 'system');
  let locale = normalizeLocale(options.locale);
  let messages = options.messages || null;
  let localeFallback = false;
  let sourceFilter = 'all';
  const filterButtons = [];
  const FILTER_ORDER = ALLOWED_SOURCE_FILTERS;

  if (!messages) {
    const loaded = await loadLocaleMessages(locale, { baseUrl, fetchImpl });
    locale = loaded.locale;
    messages = loaded.messages;
    localeFallback = loaded.locale !== normalizeLocale(options.locale);
  }

  const asset = (pathname) => `${baseUrl}${pathname}`;
  const uid = `ddw-${++uidCounter}`;
  const mainId = `${uid}-main`;
  const welcomeTitleId = `${uid}-welcome-title`;
  const logId = `${uid}-log`;
  const productName = message(messages, 'productName') || 'DMDWarrior AI';
  const headerHeadline = message(messages, 'headerHeadline') || productName;
  const languageNames = { ...LOCALE_NAMES, ...(messages.languageNames || {}) };

  const root = createEl(doc, 'div', `ddw-root ddw-mode-${mode} ddw-welcome-view`);
  root.setAttribute('lang', message(messages, 'htmlLang') || htmlLangForLocale(locale));
  root.setAttribute('dir', message(messages, 'dir') || localeDirection(locale));
  root.setAttribute('data-theme', theme);
  root.setAttribute('data-locale', locale);

  if (mode === 'page') {
    const skipLink = createEl(doc, 'a', 'ddw-skip-link', message(messages, 'skipToContent'));
    skipLink.href = `#${mainId}`;
    root.appendChild(skipLink);
  }

  // ---- Header (reference-aligned: logo → H1 → description → language selector → nav + theme switch) ----
  const header = createEl(doc, 'header', 'ddw-header');
  const headerInner = createEl(doc, 'div', 'ddw-header__inner');
  const brand = createEl(doc, 'a', 'ddw-brand');
  brand.href = mainSiteNavUrls(locale).home;
  brand.title = productName;
  brand.setAttribute('aria-label', productName);
  const logoLight = createEl(doc, 'img', 'ddw-logo ddw-logo--light');
  logoLight.src = asset('/ui/brand/dmdwarrior-logo-light.png');
  logoLight.alt = '';
  logoLight.width = 300;
  logoLight.height = 100;
  const logoDark = createEl(doc, 'img', 'ddw-logo ddw-logo--dark');
  logoDark.src = asset('/ui/brand/dmdwarrior-logo-dark.png');
  logoDark.alt = '';
  logoDark.width = 300;
  logoDark.height = 100;
  brand.append(logoLight, logoDark);

  const headerTitle = createEl(doc, 'h1', 'ddw-header__title', headerHeadline);
  const headerDescription = createEl(doc, 'p', 'ddw-header__description', message(messages, 'welcomeDescription'));

  const languageNav = createEl(doc, 'nav', 'ddw-lang');
  const languageSelectorLabel = message(messages, 'languageSelectorLabel') || 'Language';
  languageNav.setAttribute('aria-label', languageSelectorLabel);
  for (const code of SUPPORTED_LOCALES) {
    const nativeName = languageNames[code] || code;
    const link = createEl(doc, 'a', '', languageLinkLabel(code));
    link.href = localeRoute(code);
    link.setAttribute('hreflang', hreflangForLocale(code));
    link.setAttribute('lang', htmlLangForLocale(code));
    link.setAttribute('title', nativeName);
    link.setAttribute('aria-label', `${languageSelectorLabel}: ${nativeName}`);
    if (code === locale) link.setAttribute('aria-current', 'page');
    languageNav.appendChild(link);
  }

  const nav = createEl(doc, 'nav', 'ddw-nav');
  nav.setAttribute('aria-label', (messages.nav && messages.nav.ariaLabel) || productName);
  const navItems = headerNavItems(locale, messages);
  navItems.forEach((item, index) => {
    const itemWrap = createEl(doc, 'span', 'ddw-nav__item');
    if (index > 0) {
      const separator = createEl(doc, 'span', 'ddw-nav__sep', '|');
      separator.setAttribute('aria-hidden', 'true');
      itemWrap.appendChild(separator);
    }
    const link = createEl(doc, 'a', 'ddw-nav__link', item.label);
    link.href = item.href;
    if (item.external) {
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
    }
    if (item.key === 'whatsapp') {
      link.appendChild(createSvg(doc, 'ddw-nav__icon ddw-nav__icon--whatsapp', WHATSAPP_ICON_PATHS));
      link.appendChild(createSvg(doc, 'ddw-nav__icon', EXTERNAL_ICON_PATHS));
    } else if (item.icon === 'external') {
      link.appendChild(createSvg(doc, 'ddw-nav__icon', EXTERNAL_ICON_PATHS));
    }
    itemWrap.appendChild(link);
    nav.appendChild(itemWrap);
  });

  const themeSwitch = createEl(doc, 'button', 'ddw-theme-switch');
  themeSwitch.type = 'button';
  themeSwitch.setAttribute('role', 'switch');
  themeSwitch.setAttribute('aria-label', message(messages, 'themeDark') || message(messages, 'themeLabel') || 'Dark');
  themeSwitch.setAttribute('title', message(messages, 'themeLabel') || 'Theme');
  themeSwitch.setAttribute('aria-checked', 'false');
  themeSwitch.append(createThemeSwitchIcon(doc, 'sun'), createThemeSwitchIcon(doc, 'moon'));
  nav.appendChild(themeSwitch);

  headerInner.append(brand, headerTitle, headerDescription, languageNav, nav);
  header.appendChild(headerInner);
  root.appendChild(header);

  // ---- Main ----
  const main = createEl(doc, 'main', 'ddw-main');
  main.id = mainId;

  const medicalNotice = createEl(doc, 'div', 'ddw-notice ddw-notice--compact');
  medicalNotice.setAttribute('role', 'note');
  const noticeMark = createEl(doc, 'span', 'ddw-notice__mark', 'i');
  noticeMark.setAttribute('aria-hidden', 'true');
  const noticeText = createEl(doc, 'p', 'ddw-notice__text', message(messages, 'medicalNotice'));
  medicalNotice.append(noticeMark, noticeText);
  main.appendChild(medicalNotice);

  // ---- Motion state (memory only; only ddw-theme is ever persisted) ----
  let heroAvatar = null;
  let motionPaused = false;
  let motionObserver = null;
  let avatarSerial = 0;
  const syncDocumentMotion = () => {
    root.classList.toggle('ddw-motion-document-hidden', Boolean(doc && doc.hidden));
  };
  if (doc && typeof doc.addEventListener === 'function') doc.addEventListener('visibilitychange', syncDocumentMotion);
  syncDocumentMotion();

  // ---- Welcome view ----
  const welcome = createEl(doc, 'section', 'ddw-welcome');
  welcome.setAttribute('aria-labelledby', welcomeTitleId);
  const welcomeHero = createEl(doc, 'div', 'ddw-welcome__hero');
  const welcomeTitle = createEl(doc, 'h2', 'ddw-welcome__title', message(messages, 'welcomeTitle'));
  welcomeTitle.id = welcomeTitleId;
  if (mode === 'page') {
    heroAvatar = createHeroAvatar(doc);
    const heroWrap = createEl(doc, 'div', 'ddw-welcome__avatar-wrap');
    heroWrap.appendChild(heroAvatar);
    welcomeHero.append(heroWrap, welcomeTitle);
  } else {
    welcomeHero.append(welcomeTitle);
  }
  welcome.appendChild(welcomeHero);

  function updateFilterButtons() {
    for (const button of filterButtons) {
      button.setAttribute('aria-pressed', button.getAttribute('data-source') === sourceFilter ? 'true' : 'false');
    }
  }
  function setSourceFilter(value) {
    if (!ALLOWED_SOURCE_FILTERS.includes(value)) return;
    sourceFilter = value;
    updateFilterButtons();
  }
  function createFilterBar() {
    const wrap = createEl(doc, 'div', 'ddw-filters');
    wrap.setAttribute('role', 'group');
    wrap.setAttribute('aria-label', message(messages, 'filterLabel') || 'Filter by source');
    const labels = messages.filters && typeof messages.filters === 'object' ? messages.filters : {};
    for (const key of FILTER_ORDER) {
      const button = createEl(doc, 'button', 'ddw-filter', labels[key] || (key === 'all' ? 'All Sources' : key));
      button.type = 'button';
      button.setAttribute('data-source', key);
      button.setAttribute('aria-pressed', sourceFilter === key ? 'true' : 'false');
      button.addEventListener('click', () => {
        if (state === 'loading') return;
        setSourceFilter(key);
      });
      filterButtons.push(button);
      wrap.appendChild(button);
    }
    return wrap;
  }

  const composers = [];
  function createComposer(variant) {
    // Standalone page mode intentionally avoids <form> elements so GA4's
    // automatic enhanced-measurement form tracking cannot attach to the AI
    // composer. Keyboard (Enter) and the send button keep the same behavior;
    // the WordPress widget keeps its native form (widget never loads GA).
    const isPageMode = mode === 'page';
    const form = createEl(doc, isPageMode ? 'div' : 'form', `ddw-composer ddw-composer--${variant}`);
    form.setAttribute('role', 'search');
    if (!isPageMode) form.noValidate = true;
    const inputId = `${uid}-${variant}-input`;
    const hintId = `${uid}-${variant}-hint`;
    const errorId = `${uid}-${variant}-error`;
    const label = createEl(doc, 'label', 'ddw-sr-only', message(messages, 'composerLabel'));
    label.htmlFor = inputId;
    const box = createEl(doc, 'div', 'ddw-composer__box');
    const input = createEl(doc, 'textarea', 'ddw-composer__input');
    input.id = inputId;
    if (!isPageMode) input.name = 'query';
    input.rows = 2;
    input.maxLength = 250;
    input.placeholder = message(messages, 'composerPlaceholder');
    input.setAttribute('aria-label', message(messages, 'composerLabel'));
    input.setAttribute('aria-describedby', `${hintId} ${errorId}`);
    input.setAttribute('autocomplete', 'off');
    input.setAttribute('enterkeyhint', 'send');
    input.spellcheck = false;
    const button = createEl(doc, 'button', 'ddw-send');
    button.type = isPageMode ? 'button' : 'submit';
    button.setAttribute('aria-label', message(messages, 'sendLabel'));
    button.appendChild(createSvg(doc, 'ddw-send__icon', SEND_ICON_PATHS));
    box.append(input, button);
    const hint = createEl(doc, 'p', 'ddw-composer__hint', message(messages, 'queryHint'));
    hint.id = hintId;
    const error = createEl(doc, 'p', 'ddw-error');
    error.id = errorId;
    error.setAttribute('role', 'alert');
    error.hidden = true;
    const errorText = createEl(doc, 'span', 'ddw-error__text');
    error.appendChild(errorText);
    form.append(label, box, createFilterBar(), hint, error);
    const composer = { variant, form, input, button, hint, error, errorText };
    composers.push(composer);
    const submitComposer = () => {
      if (state === 'loading') return;
      const text = input.value;
      clearTransientInput(input);
      handleQuery(text);
    };
    input.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' && !event.shiftKey && !event.isComposing && event.keyCode !== 229) {
        event.preventDefault();
        submitComposer();
      }
    });
    if (isPageMode) {
      button.addEventListener('click', (event) => {
        event.preventDefault();
        submitComposer();
      });
    } else {
      form.addEventListener('submit', (event) => {
        event.preventDefault();
        submitComposer();
      });
    }
    return composer;
  }

  function clearTransientInput(input) {
    // Keep the welcome input value when a topic card triggers a search so the
    // transition is predictable; follow-up input clears after submit.
    if (input && input.closest && input.closest('.ddw-composer--followup')) input.value = '';
  }

  const welcomeComposer = createComposer('welcome');
  welcome.appendChild(welcomeComposer.form);
  welcome.appendChild(createEl(doc, 'p', 'ddw-source-statement', message(messages, 'sourceStatement')));

  const topics = createEl(doc, 'div', 'ddw-topics');
  topics.setAttribute('role', 'group');
  topics.setAttribute('aria-label', message(messages, 'topicsLabel'));
  for (const key of TOPIC_ORDER) {
    const topic = (messages.topics && messages.topics[key]) || {};
    const card = createEl(doc, 'button', `ddw-topic ddw-topic--${key}`);
    card.type = 'button';
    card.setAttribute('data-topic-key', key);
    card.setAttribute('data-topic-query', String(topic.query || ''));
    card.appendChild(createSvg(doc, 'ddw-topic__icon', TOPIC_ICON_PATHS[key]));
    const textWrap = createEl(doc, 'span', 'ddw-topic__text');
    textWrap.appendChild(createEl(doc, 'span', 'ddw-topic__title', String(topic.title || '')));
    textWrap.appendChild(createEl(doc, 'span', 'ddw-topic__desc', String(topic.description || '')));
    card.appendChild(textWrap);
    card.addEventListener('click', () => {
      if (state === 'loading') return;
      const query = String(topic.query || '');
      welcomeComposer.input.value = query;
      handleQuery(query);
    });
    topics.appendChild(card);
  }
  welcome.appendChild(topics);
  main.appendChild(welcome);

  // ---- Conversation view ----
  const conversation = createEl(doc, 'section', 'ddw-conversation');
  conversation.setAttribute('aria-label', message(messages, 'conversationLabel'));
  conversation.hidden = true;
  const log = createEl(doc, 'div', 'ddw-conversation__log');
  log.id = logId;
  log.setAttribute('role', 'log');
  log.setAttribute('aria-live', 'polite');
  log.setAttribute('aria-relevant', 'additions text');
  log.setAttribute('aria-label', message(messages, 'conversationLabel'));
  const newConversationBtn = createEl(doc, 'button', 'ddw-new-conversation', message(messages, 'newConversation'));
  newConversationBtn.type = 'button';
  newConversationBtn.hidden = true;
  newConversationBtn.addEventListener('click', () => newConversation());
  const conversationToolbar = createEl(doc, 'div', 'ddw-conversation__toolbar');
  conversationToolbar.appendChild(newConversationBtn);
  const composerDock = createEl(doc, 'div', 'ddw-conversation__composer');
  const followUpComposer = createComposer('followup');
  composerDock.appendChild(followUpComposer.form);
  conversation.append(conversationToolbar, log, composerDock);
  main.appendChild(conversation);

  // Footer standard (reference: DMDWarrior Exon Deletion Tool): full-bleed
  // muted band with a centered card, two inline links, copyright and a bold
  // initiative line. Kept outside <main> so the band aligns to the page edges.
  const footer = createEl(doc, 'footer', 'ddw-footer');
  const footerCard = createEl(doc, 'div', 'ddw-footer__card');
  footerCard.appendChild(createEl(doc, 'p', 'ddw-footer__disclaimer', message(messages, 'footerDisclaimer')));
  const footerLinks = createEl(doc, 'nav', 'ddw-footer__links');
  footerLinks.setAttribute('aria-label', message(messages, 'footerLinksLabel'));
  const footerUrls = mainSiteFooterUrls(locale);
  const footerAbout = createEl(doc, 'a', 'ddw-footer__link', message(messages, 'footerAbout'));
  footerAbout.href = footerUrls.aboutUs;
  const footerDot = createEl(doc, 'span', 'ddw-footer__dot', '·');
  footerDot.setAttribute('aria-hidden', 'true');
  const footerContact = createEl(doc, 'a', 'ddw-footer__link', message(messages, 'footerContact'));
  footerContact.href = footerUrls.contact;
  footerLinks.append(footerAbout, footerDot, footerContact);
  footerCard.appendChild(footerLinks);
  footerCard.appendChild(createEl(doc, 'p', 'ddw-footer__copyright', message(messages, 'footerCopyright')));
  const footerInitiative = createEl(doc, 'p', 'ddw-footer__initiative');
  const footerSite = createEl(doc, 'a', 'ddw-footer__link', message(messages, 'footerSiteName'));
  footerSite.href = footerUrls.home;
  footerInitiative.append(
    createEl(doc, 'span', '', message(messages, 'footerInitiativeBefore')),
    footerSite,
    createEl(doc, 'span', '', message(messages, 'footerInitiativeAfter')),
  );
  footerCard.appendChild(footerInitiative);
  footer.appendChild(footerCard);
  if (mode === 'page') {
    const analyticsSettings = createEl(doc, 'button', 'ddw-footer__link ddw-analytics-settings', message(messages, 'analyticsSettings'));
    analyticsSettings.type = 'button';
    analyticsSettings.hidden = true;
    analyticsSettings.setAttribute('hidden', '');
    footer.appendChild(analyticsSettings);
  }
  root.appendChild(main);
  root.appendChild(footer);
  root.setAttribute('data-ddw-mounted', '1');
  container.replaceChildren(root);

  // ---- State (memory only) ----
  let state = 'idle';
  let lastTopic = null;
  let lastAttempt = null;
  let requestSeq = 0;
  let activeController = null;
  let retryTimer = null;
  let activeAvatar = null;

  function clearPendingRetry() {
    if (retryTimer) {
      clearTimeout(retryTimer);
      retryTimer = null;
    }
  }

  function waitForRetry(ms, controller) {
    return new Promise((resolve, reject) => {
      const abort = () => {
        const err = new Error('aborted');
        err.name = 'AbortError';
        reject(err);
      };
      if (controller.signal.aborted) {
        abort();
        return;
      }
      const onAbort = () => {
        if (retryTimer) {
          clearTimeout(retryTimer);
          retryTimer = null;
        }
        abort();
      };
      retryTimer = setTimeout(() => {
        retryTimer = null;
        controller.signal.removeEventListener('abort', onAbort);
        resolve();
      }, Math.max(0, ms));
      controller.signal.addEventListener('abort', onAbort, { once: true });
    });
  }

  const darkMedia = win && typeof win.matchMedia === 'function' ? win.matchMedia('(prefers-color-scheme: dark)') : null;
  function isDarkEffective() {
    return theme === 'dark' || (theme === 'system' && Boolean(darkMedia && darkMedia.matches));
  }
  function updateThemeSwitch() {
    themeSwitch.setAttribute('aria-checked', isDarkEffective() ? 'true' : 'false');
  }
  function setTheme(nextTheme, { persist = false } = {}) {
    theme = normalizeTheme(nextTheme);
    root.setAttribute('data-theme', theme);
    updateThemeSwitch();
    if (persist && persistTheme) storeTheme(theme);
  }
  updateThemeSwitch();
  themeSwitch.addEventListener('click', () => {
    setTheme(isDarkEffective() ? 'light' : 'dark', { persist: true });
  });
  if (darkMedia) {
    const handleSchemeChange = () => {
      if (theme === 'system') updateThemeSwitch();
    };
    if (typeof darkMedia.addEventListener === 'function') darkMedia.addEventListener('change', handleSchemeChange);
    else if (typeof darkMedia.addListener === 'function') darkMedia.addListener(handleSchemeChange);
  }

  function setBusy(busy) {
    if (busy) root.setAttribute('aria-busy', 'true');
    else root.removeAttribute('aria-busy');
    for (const composer of composers) composer.button.disabled = Boolean(busy);
  }

  function setFormError(kind) {
    if (!kind) {
      for (const composer of composers) {
        composer.error.hidden = true;
        composer.errorText.textContent = '';
        composer.input.removeAttribute('aria-invalid');
      }
      return;
    }
    const key = kind === 'empty' ? 'invalid_query' : kind;
    const text = message(messages, errorMessageKey(key === 'invalid_query' || key === 'too_long' ? key : 'invalid_query'));
    for (const composer of composers) {
      composer.error.hidden = false;
      composer.errorText.textContent = text;
      composer.input.setAttribute('aria-invalid', 'true');
    }
  }

  function activeInput() {
    return conversation.hidden ? welcomeComposer.input : followUpComposer.input;
  }

  function focusInput(input = activeInput(), { preventScroll = true } = {}) {
    if (!input) return;
    try { input.focus({ preventScroll }); } catch { try { input.focus(); } catch { /* noop */ } }
  }

  function showConversationView() {
    welcome.hidden = true;
    conversation.hidden = false;
    root.classList.add('ddw-chat-active');
    root.classList.remove('ddw-welcome-view');
    newConversationBtn.hidden = false;
    setFormError(null);
    if (heroAvatar) heroAvatar.setAttribute('data-motion-offscreen', 'true');
  }

  function showWelcomeView() {
    conversation.hidden = true;
    welcome.hidden = false;
    root.classList.remove('ddw-chat-active');
    root.classList.add('ddw-welcome-view');
    newConversationBtn.hidden = true;
    if (heroAvatar) heroAvatar.removeAttribute('data-motion-offscreen');
  }

  function avatarClassFor(avatar, state, { active = false } = {}) {
    const fallback = avatar.dataset?.fallbackApplied === '1' || avatar.dataset?.fallbackApplied === true;
    const unavailable = avatar.dataset?.unavailable === '1' || avatar.dataset?.unavailable === true;
    return avatarClassString(state, { active, fallback, unavailable });
  }

  function updateMotionControl(el) {
    if (!el) return;
    const label = message(messages, motionPaused ? 'motionResume' : 'motionPause') || '';
    el.setAttribute('aria-label', label);
    el.setAttribute('aria-pressed', motionPaused ? 'true' : 'false');
  }

  function updateAvatarInteractivity(avatar, active) {
    const normalized = normalizeAvatarState(avatar.getAttribute('data-state') || 'idle');
    const interactive = Boolean(active) && normalized !== 'error' && normalized !== 'disabled';
    if (interactive) {
      avatar.setAttribute('role', 'button');
      avatar.setAttribute('tabindex', '0');
      avatar.removeAttribute('aria-hidden');
      updateMotionControl(avatar);
    } else {
      avatar.removeAttribute('role');
      avatar.removeAttribute('tabindex');
      avatar.setAttribute('aria-hidden', 'true');
      avatar.removeAttribute('aria-label');
      avatar.removeAttribute('aria-pressed');
    }
  }

  function bindAvatarAnimationEnd(avatar) {
    if (!avatar || avatar.dataset?.avatarBound === '1' || typeof avatar.addEventListener !== 'function') return;
    if (avatar.dataset) avatar.dataset.avatarBound = '1';
    avatar.addEventListener('animationend', (event) => {
      if (!event || event.target !== avatar) return;
      if (avatar !== activeAvatar) return;
      const next = avatarTransitionOnAnimationEnd(avatar.getAttribute('data-state'), { active: true });
      if (!next) return;
      if (next.active) {
        applyAvatarState(avatar, next.state, { active: true });
      } else {
        applyAvatarState(avatar, next.state, { active: false });
        activeAvatar = null;
      }
    });
  }

  function applyAvatarState(avatar, state, { active = false } = {}) {
    if (!avatar) return;
    const normalized = normalizeAvatarState(state);
    avatar.className = avatarClassFor(avatar, normalized, { active });
    avatar.setAttribute('data-state', normalized);
    bindAvatarAnimationEnd(avatar);
    updateAvatarInteractivity(avatar, active);
  }

  function settleActiveAvatar() {
    if (!activeAvatar) return;
    const state = settledAvatarState(activeAvatar.getAttribute('data-state') || 'idle');
    applyAvatarState(activeAvatar, state, { active: false });
    activeAvatar = null;
  }

  function cancelActiveAvatar() {
    if (!activeAvatar) return;
    const state = settledAvatarState(activeAvatar.getAttribute('data-state') || 'idle');
    applyAvatarState(activeAvatar, state, { active: false });
    activeAvatar = null;
  }

  function prefersReducedMotion() {
    return Boolean(win && typeof win.matchMedia === 'function' && win.matchMedia('(prefers-reduced-motion: reduce)').matches);
  }

  function activateAvatar(avatar, state) {
    if (!avatar) return;
    if (activeAvatar && activeAvatar !== avatar) settleActiveAvatar();
    const normalized = normalizeAvatarState(state);
    activeAvatar = avatar;
    applyAvatarState(avatar, normalized, { active: true });
    if (prefersReducedMotion() && normalized === 'ready') {
      applyAvatarState(avatar, 'idle', { active: true });
    }
  }

  function setActiveAvatarState(state) {
    if (!activeAvatar) return;
    applyAvatarState(activeAvatar, normalizeAvatarState(state), { active: true });
  }

  function ensureMotionObserver() {
    if (motionObserver || !win || typeof win.IntersectionObserver !== 'function') return;
    motionObserver = new win.IntersectionObserver((entries) => {
      for (const entry of entries) {
        const el = entry.target;
        if (!el || !el.dataset) continue;
        if (entry.isIntersecting) el.removeAttribute('data-motion-offscreen');
        else el.setAttribute('data-motion-offscreen', 'true');
      }
    }, { threshold: 0.01 });
  }

  function observeMotion(el) {
    if (!el) return;
    ensureMotionObserver();
    if (motionObserver) motionObserver.observe(el);
  }

  function setMotionPaused(value) {
    motionPaused = Boolean(value);
    root.classList.toggle('ddw-motion-paused', motionPaused);
    if (heroAvatar) updateMotionControl(heroAvatar);
    if (activeAvatar && activeAvatar.getAttribute('role') === 'button') updateMotionControl(activeAvatar);
  }

  function createAvatarLayers(docRef, wrapper) {
    const glow = createEl(docRef, 'span', 'ddw-mini-avatar__glow');
    glow.setAttribute('aria-hidden', 'true');
    const orbit = createEl(docRef, 'span', 'ddw-mini-avatar__orbit');
    orbit.setAttribute('aria-hidden', 'true');
    const body = createEl(docRef, 'span', 'ddw-mini-avatar__body');
    const image = createEl(docRef, 'img', 'ddw-mini-avatar__image');
    image.alt = '';
    image.width = 512;
    image.height = 512;
    image.decoding = 'async';
    image.draggable = false;
    body.appendChild(image);
    // Unified face atlas: one complete, opaque visor patch per expression.
    // Switching frames replaces every facial feature at once (no independent
    // eye/brow/mouth overlays, no double features, nothing outside the visor).
    const face = createEl(docRef, 'span', 'ddw-mini-avatar__face');
    face.setAttribute('aria-hidden', 'true');
    body.appendChild(face);
    wrapper.append(glow, orbit, body);
    return { glow, orbit, body, image, face };
  }

  function bindAvatarImageFallback(wrapper, image, onFallbackChange) {
    image.addEventListener('error', () => {
      if (wrapper.dataset?.fallbackApplied !== '1') {
        if (wrapper.dataset) wrapper.dataset.fallbackApplied = '1';
        onFallbackChange();
        image.src = asset(AVATAR_FALLBACK_PATH);
      } else {
        if (wrapper.dataset) wrapper.dataset.unavailable = '1';
        onFallbackChange();
      }
    });
    image.src = asset(AVATAR_ASSET_PATH);
  }

  function createHeroAvatar(docRef) {
    const hero = createEl(docRef, 'button', heroAvatarClassString());
    hero.type = 'button';
    hero.setAttribute('data-state', 'idle');
    hero.setAttribute('data-avatar', 'mini-warrior-ai');
    updateMotionControl(hero);
    const layers = createAvatarLayers(docRef, hero);
    bindAvatarImageFallback(hero, layers.image, () => {
      hero.className = heroAvatarClassString({
        fallback: hero.dataset?.fallbackApplied === '1',
        unavailable: hero.dataset?.unavailable === '1',
      });
    });
    hero.addEventListener('click', () => setMotionPaused(!motionPaused));
    observeMotion(hero);
    return hero;
  }

  function createAvatar(docRef) {
    const avatar = createEl(docRef, 'span', avatarClassString('idle', { active: false }));
    avatar.setAttribute('aria-hidden', 'true');
    avatar.setAttribute('data-state', 'idle');
    avatar.setAttribute('data-avatar', 'mini-warrior-ai');
    avatar.setAttribute('data-avatar-phase', String(avatarSerial++ % 12));
    const layers = createAvatarLayers(docRef, avatar);
    bindAvatarImageFallback(avatar, layers.image, () => {
      applyAvatarState(avatar, avatar.getAttribute('data-state') || 'idle', { active: avatar === activeAvatar });
    });
    const toggleFromCharacter = (event) => {
      if (!avatar.classList.contains('ddw-mini-avatar--active')) return;
      if (event && event.type === 'keydown') {
        if (event.key !== 'Enter' && event.key !== ' ') return;
        event.preventDefault();
      }
      setMotionPaused(!motionPaused);
    };
    avatar.addEventListener('click', toggleFromCharacter);
    avatar.addEventListener('keydown', toggleFromCharacter);
    observeMotion(avatar);
    return avatar;
  }

  function appendUserMessage(text) {
    const article = createEl(doc, 'article', 'ddw-msg ddw-msg--user');
    const role = createEl(doc, 'span', 'ddw-msg__role', message(messages, 'userMessageLabel'));
    const bubble = createEl(doc, 'div', 'ddw-msg__bubble');
    bubble.appendChild(createEl(doc, 'p', 'ddw-msg__text', text));
    article.append(role, bubble);
    log.appendChild(article);
    return article;
  }

  function appendLoadingMessage() {
    const article = createEl(doc, 'article', 'ddw-msg ddw-msg--assistant ddw-msg--loading');
    article.setAttribute('role', 'status');
    const avatar = createAvatar(doc);
    article.appendChild(avatar);
    const body = createEl(doc, 'div', 'ddw-msg__body');
    body.appendChild(createEl(doc, 'span', 'ddw-msg__role', message(messages, 'assistantMessageLabel')));
    const bubble = createEl(doc, 'div', 'ddw-msg__bubble');
    const loadingLine = createEl(doc, 'p', 'ddw-msg__loading');
    const spinner = createEl(doc, 'span', 'ddw-spinner');
    spinner.setAttribute('aria-hidden', 'true');
    loadingLine.append(spinner, createEl(doc, 'span', 'ddw-msg__text', message(messages, 'assistantLoading')));
    bubble.appendChild(loadingLine);
    body.appendChild(bubble);
    article.appendChild(body);
    log.appendChild(article);
    activateAvatar(avatar, 'processing');
    return article;
  }

  function markPreparing(article) {
    if (!article) return;
    article.classList.add('ddw-msg--preparing');
    article.setAttribute('data-state', 'preparing');
    const text = article.querySelector ? article.querySelector('.ddw-msg__loading .ddw-msg__text') : null;
    if (text) text.textContent = message(messages, 'assistantPreparing') || message(messages, 'assistantLoading');
    const avatar = article.querySelector ? article.querySelector('.ddw-mini-avatar') : null;
    if (avatar && avatar === activeAvatar) applyAvatarState(avatar, 'initializing', { active: true });
  }

  function createSuggestionList() {
    const examples = Array.isArray(messages.examples) ? messages.examples.filter((item) => typeof item === 'string' && item.trim()).slice(0, 3) : [];
    if (examples.length === 0) return null;
    const wrap = createEl(doc, 'div', 'ddw-suggestions');
    wrap.appendChild(createEl(doc, 'p', 'ddw-suggestions__label', message(messages, 'examplesLabel')));
    const list = createEl(doc, 'div', 'ddw-suggestions__chips');
    for (const example of examples) {
      const chip = createEl(doc, 'button', 'ddw-suggestion', example);
      chip.type = 'button';
      chip.addEventListener('click', () => {
        if (state === 'loading') return;
        followUpComposer.input.value = example;
        handleQuery(example);
      });
      list.appendChild(chip);
    }
    wrap.appendChild(list);
    return wrap;
  }

  function createFollowUpList(suggestions) {
    const items = Array.isArray(suggestions)
      ? suggestions.filter((item) => typeof item === 'string' && item.trim()).slice(0, 3)
      : [];
    if (items.length === 0) return null;
    const wrap = createEl(doc, 'div', 'ddw-followups');
    wrap.appendChild(createEl(doc, 'p', 'ddw-followups__label', message(messages, 'followUpsLabel')));
    const list = createEl(doc, 'div', 'ddw-suggestions__chips');
    for (const item of items) {
      const chip = createEl(doc, 'button', 'ddw-suggestion', item);
      chip.type = 'button';
      chip.addEventListener('click', () => {
        if (state === 'loading') return;
        handleQuery(item);
      });
      list.appendChild(chip);
    }
    wrap.appendChild(list);
    return wrap;
  }

  function appendAssistantText(text, { suggestions = false } = {}) {
    const article = createEl(doc, 'article', 'ddw-msg ddw-msg--assistant');
    const avatar = createAvatar(doc);
    article.appendChild(avatar);
    const body = createEl(doc, 'div', 'ddw-msg__body');
    body.appendChild(createEl(doc, 'span', 'ddw-msg__role', message(messages, 'assistantMessageLabel')));
    const bubble = createEl(doc, 'div', 'ddw-msg__bubble');
    bubble.appendChild(createEl(doc, 'p', 'ddw-msg__intro', text));
    if (suggestions) {
      const suggestionsEl = createSuggestionList();
      if (suggestionsEl) bubble.appendChild(suggestionsEl);
    }
    body.appendChild(bubble);
    article.appendChild(body);
    log.appendChild(article);
    activateAvatar(avatar, 'idle');
    return article;
  }

  function createRelatedLinks(model) {
    const wrap = createEl(doc, 'div', 'ddw-card__related');
    wrap.appendChild(createEl(doc, 'p', 'ddw-card__related-title', message(messages, 'relatedLinksHeading')));
    const list = createEl(doc, 'ul', 'ddw-related-list');
    for (const link of model.relatedLinks) {
      const item = createEl(doc, 'li', 'ddw-related-list__item');
      const anchor = createEl(doc, 'a', 'ddw-card__related-link', link.title);
      anchor.href = link.url;
      anchor.target = '_blank';
      anchor.rel = 'noopener noreferrer';
      const relatedLabels = messages.typeLabels || {};
      const kind = createEl(doc, 'span', 'ddw-card__related-type', relatedLabels[link.type] || link.type);
      item.append(anchor, kind);
      list.appendChild(item);
    }
    wrap.appendChild(list);
    return wrap;
  }

  function createCard(model, isBest = false) {
    const card = createEl(doc, 'li', 'ddw-card');
    card.setAttribute('data-type', model.type);
    const top = createEl(doc, 'div', 'ddw-card__top');
    top.appendChild(createEl(doc, 'span', 'ddw-badge', model.typeLabel));
    if (isBest) {
      top.appendChild(createEl(doc, 'span', 'ddw-card__best', message(messages, 'bestMatchingSource')));
    }
    if (model.isLanguageFallback) {
      top.appendChild(createEl(doc, 'span', 'ddw-card__fallback', message(messages, 'languageFallback')));
    }
    card.appendChild(top);

    const heading = createEl(doc, 'p', 'ddw-card__title');
    const link = createEl(doc, 'a', 'ddw-card__link', model.title);
    link.href = model.url;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    heading.appendChild(link);
    card.appendChild(heading);

    if (model.termName) {
      card.appendChild(createEl(doc, 'p', 'ddw-card__term', message(messages, 'termLabel', { term: model.termName })));
    }

    const metaParts = [];
    if (model.trial) {
      if (model.trial.sponsor) metaParts.push(createEl(doc, 'p', 'ddw-card__meta', message(messages, 'sponsorLabel', { sponsor: model.trial.sponsor })));
      if (model.trial.status) metaParts.push(createEl(doc, 'p', 'ddw-card__meta', message(messages, 'statusLabel', { status: model.trial.statusLabel })));
    }
    if (metaParts.length > 0) {
      const metaWrap = createEl(doc, 'div', 'ddw-card__meta-group');
      for (const part of metaParts) metaWrap.appendChild(part);
      card.appendChild(metaWrap);
    }

    if (model.nctIds.length > 0) {
      const nctWrap = createEl(doc, 'div', 'ddw-card__ncts');
      for (const id of model.nctIds) nctWrap.appendChild(createEl(doc, 'span', 'ddw-nct', id));
      card.appendChild(nctWrap);
    }

    if (model.description || model.excerpt) {
      card.appendChild(createEl(doc, 'p', 'ddw-card__description', model.excerpt || model.description));
    }

    if (model.relatedLinks.length > 0) {
      card.appendChild(createRelatedLinks(model));
    }

    if (model.updatedAt) {
      card.appendChild(createEl(doc, 'p', 'ddw-card__updated', message(messages, 'updatedLabel', { date: model.updatedAt })));
    }
    return card;
  }

  function appendAssistantReply(reply) {
    const article = createEl(doc, 'article', 'ddw-msg ddw-msg--assistant');
    const avatar = createAvatar(doc);
    article.appendChild(avatar);
    const body = createEl(doc, 'div', 'ddw-msg__body');
    body.appendChild(createEl(doc, 'span', 'ddw-msg__role', message(messages, 'assistantMessageLabel')));
    const bubble = createEl(doc, 'div', 'ddw-msg__bubble');
    bubble.appendChild(createEl(doc, 'p', 'ddw-msg__intro', reply.intro));

    if (reply.medicalAdvice) {
      const advice = createEl(doc, 'div', 'ddw-advice');
      advice.setAttribute('role', 'alert');
      const mark = createEl(doc, 'span', 'ddw-advice__mark', '!');
      mark.setAttribute('aria-hidden', 'true');
      advice.append(mark, createEl(doc, 'p', 'ddw-advice__text', message(messages, 'adviceNotice')));
      bubble.appendChild(advice);
    }
    if (reply.modelFallback) {
      bubble.appendChild(createEl(doc, 'p', 'ddw-mode-note', message(messages, 'modelFallbackNotice')));
    }

    if (reply.kind === 'ok') {
      if (reply.snippet) {
        const snippet = createEl(doc, 'blockquote', 'ddw-reply__snippet', reply.snippet);
        bubble.appendChild(snippet);
      }
      bubble.appendChild(createEl(doc, 'h2', 'ddw-sources__heading', message(messages, 'sourcesHeading')));
      const list = createEl(doc, 'ol', 'ddw-sources');
      reply.models.forEach((model, index) => list.appendChild(createCard(model, index === 0)));
      bubble.appendChild(list);
      const followUpList = createFollowUpList(reply.followUps);
      if (followUpList) bubble.appendChild(followUpList);
    } else {
      const suggestionsEl = createSuggestionList();
      if (suggestionsEl) bubble.appendChild(suggestionsEl);
    }
    body.appendChild(bubble);
    article.appendChild(body);
    log.appendChild(article);
    activateAvatar(avatar, avatarStateForReplyKind(reply.kind));
    return article;
  }

  function appendErrorMessage(kind, attempt, avatarState = 'error') {
    const article = createEl(doc, 'article', 'ddw-msg ddw-msg--assistant ddw-msg--error');
    article.setAttribute('role', 'alert');
    const avatar = createAvatar(doc);
    article.appendChild(avatar);
    const body = createEl(doc, 'div', 'ddw-msg__body');
    body.appendChild(createEl(doc, 'span', 'ddw-msg__role', message(messages, 'assistantMessageLabel')));
    const bubble = createEl(doc, 'div', 'ddw-msg__bubble');
    bubble.appendChild(createEl(doc, 'p', 'ddw-msg__intro ddw-msg__title', message(messages, 'errorTitle')));
    bubble.appendChild(createEl(doc, 'p', 'ddw-msg__error-text', message(messages, errorMessageKey(kind))));
    const retry = createEl(doc, 'button', 'ddw-button ddw-button--secondary ddw-retry', message(messages, 'retry'));
    retry.type = 'button';
    retry.addEventListener('click', () => {
      if (state === 'loading') return;
      retry.disabled = true;
      const errorArticle = retry.closest ? retry.closest('.ddw-msg--error') : null;
      if (errorArticle) errorArticle.remove();
      if (attempt) executeSearch(attempt);
    });
    bubble.appendChild(retry);
    body.appendChild(bubble);
    article.appendChild(body);
    log.appendChild(article);
    activateAvatar(avatar, normalizeAvatarState(avatarState));
    return article;
  }

  function newConversation() {
    requestSeq++;
    clearPendingRetry();
    cancelActiveAvatar();
    if (activeController) {
      try { activeController.abort(); } catch { /* noop */ }
      activeController = null;
    }
    state = 'idle';
    lastTopic = null;
    lastAttempt = null;
    setSourceFilter('all');
    setBusy(false);
    setFormError(null);
    if (motionObserver) {
      for (const avatar of log.querySelectorAll('.ddw-mini-avatar')) {
        try { motionObserver.unobserve(avatar); } catch { /* noop */ }
      }
    }
    log.replaceChildren();
    welcomeComposer.input.value = '';
    followUpComposer.input.value = '';
    showWelcomeView();
    try { if (typeof win?.scrollTo === 'function') win.scrollTo(0, 0); } catch { /* noop */ }
    focusInput(welcomeComposer.input, { preventScroll: true });
  }

  async function executeSearch(attempt) {
    state = 'loading';
    setFormError(null);
    setBusy(true);
    clearPendingRetry();
    if (activeController) {
      try { activeController.abort(); } catch { /* noop */ }
    }
    const reqId = ++requestSeq;
    const loadingEl = appendLoadingMessage();
    try {
      for (let attemptIndex = 0; ; attemptIndex++) {
        if (reqId !== requestSeq) return;
        const controller = new AbortController();
        activeController = controller;
        let timedOut = false;
        const timeout = setTimeout(() => {
          timedOut = true;
          try { controller.abort(); } catch { /* noop */ }
        }, 20_000);
        try {
          const response = await fetchImpl(`${apiBase}/api/search`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
            body: JSON.stringify({
              query: attempt.effectiveQuery,
              locale,
              limit: 5,
              ...(sourceFilter !== 'all' ? { sourceType: sourceFilter } : {}),
            }),
            signal: controller.signal,
          });
          let payload = null;
          try { payload = await response.json(); } catch { payload = null; }
          if (reqId !== requestSeq) return;
          if (!response.ok) {
            let kind = classifyHttpError(response.status, payload?.error);
            if (kind === 'initializing') {
              const retryAfter = typeof response.headers?.get === 'function' ? response.headers.get('Retry-After') : null;
              const waitMs = preparingRetryDelayMs({
                httpStatus: response.status,
                errorCode: payload?.error,
                retryAfter,
                attemptIndex,
              });
              if (waitMs !== null) {
                markPreparing(loadingEl);
                clearTimeout(timeout);
                await waitForRetry(waitMs, controller);
                if (reqId !== requestSeq) return;
                setActiveAvatarState('processing');
                continue;
              }
              kind = 'starting';
            }
            loadingEl.remove();
            cancelActiveAvatar();
            if (kind === 'invalid_query' || kind === 'too_long') {
              state = kind;
              setFormError(kind);
              focusInput();
              return;
            }
            state = 'error';
            appendErrorMessage(kind, attempt, avatarStateForErrorCode(payload?.error));
            const retry = log.querySelector('.ddw-retry');
            if (retry) { try { retry.focus({ preventScroll: true }); } catch { /* noop */ } }
            return;
          }
          if (!payload || typeof payload !== 'object' || !Array.isArray(payload.results)) {
            loadingEl.remove();
            cancelActiveAvatar();
            state = 'error';
            appendErrorMessage('server', attempt);
            return;
          }
          loadingEl.remove();
          cancelActiveAvatar();
          const reply = buildAssistantReply(payload, locale, messages, {
            query: attempt.originalQuery || attempt.effectiveQuery,
          });
          appendAssistantReply(reply);
          lastTopic = buildLastTopic({
            originalQuery: attempt.originalQuery,
            effectiveQuery: attempt.effectiveQuery,
            response: payload,
            locale,
            messages,
            usedContext: attempt.usedContext,
          });
          state = reply.kind === 'ok' ? 'ok' : 'no_results';
          return;
        } catch (err) {
          if (reqId !== requestSeq) return;
          if (err?.name === 'AbortError' && !timedOut) return;
          loadingEl.remove();
          cancelActiveAvatar();
          state = 'error';
          appendErrorMessage('network', attempt);
          return;
        } finally {
          clearTimeout(timeout);
        }
      }
    } finally {
      if (reqId === requestSeq) {
        clearPendingRetry();
        activeController = null;
        setBusy(false);
      }
    }
  }

  async function handleQuery(rawQuery) {
    if (state === 'loading') return;
    if (!conversation.hidden) followUpComposer.input.value = '';
    const validated = validateQuery(rawQuery);
    if (!validated.ok) {
      const kind = validated.error === 'too_long' ? 'too_long' : 'invalid_query';
      state = kind;
      setFormError(kind);
      focusInput();
      return;
    }
    const originalQuery = validated.query;
    setFormError(null);
    const resolution = resolveFollowUp(lastTopic, originalQuery, locale);
    showConversationView();
    appendUserMessage(originalQuery);

    if (resolution.action === 'clarify') {
      appendAssistantText(message(messages, 'assistantClarify'), { suggestions: true });
      state = 'idle';
      focusInput(followUpComposer.input);
      return;
    }

    const effectiveValidated = validateQuery(resolution.query || originalQuery);
    if (!effectiveValidated.ok) {
      setFormError('too_long');
      state = 'too_long';
      focusInput(followUpComposer.input);
      return;
    }
    lastAttempt = {
      originalQuery,
      effectiveQuery: effectiveValidated.query,
      usedContext: resolution.usedContext === true,
    };
    focusInput(followUpComposer.input);
    await executeSearch(lastAttempt);
  }

  if (mode === 'widget' && options.autoFocus !== false) {
    focusInput(welcomeComposer.input, { preventScroll: true });
  }

  return {
    root,
    getLocale: () => locale,
    getMessages: () => messages,
    localeFallback,
    getTheme: () => theme,
    setTheme,
    getState: () => state,
    getSourceFilter: () => sourceFilter,
    setSourceFilter,
    newConversation,
    submit: handleQuery,
    getMotionPaused: () => motionPaused,
    setMotionPaused,
  };
}
