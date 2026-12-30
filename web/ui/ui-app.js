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
  validateQuery,
  message,
  errorMessageKey,
  classifyHttpError,
} from './ui-core.js';
import {
  buildAssistantReply,
  buildLastTopic,
  resolveFollowUp,
} from './conversation-core.js';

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

const TOPIC_ICON_PATHS = {
  clinicalTrials: ['M9 3h6M10 3v5l-5 9a2 2 0 0 0 1.8 3h10.4a2 2 0 0 0 1.8-3l-5-9V3'],
  treatments: ['M4 7h16M7 4v6M17 4v6M7 14h10M7 18h6'],
  understand: ['M4 5a3 3 0 0 1 3-1h5v16H7a3 3 0 0 0-3 1V5zm16 0a3 3 0 0 0-3-1h-5v16h5a3 3 0 0 1 3 1V5z'],
  dailyCare: ['M20.8 5.6a5 5 0 0 0-7.1 0L12 7.3l-1.7-1.7a5 5 0 0 0-7.1 7.1L12 21l8.8-8.3a5 5 0 0 0 0-7.1z'],
};
const TOPIC_ORDER = ['clinicalTrials', 'treatments', 'understand', 'dailyCare'];
const SEND_ICON_PATHS = ['M5 12h14M13 6l6 6-6 6'];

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
  const showLanguageLinks = mode === 'page' || options.showLanguageSelect === true;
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

  // ---- Header ----
  const header = createEl(doc, 'header', 'ddw-header');
  const brand = createEl(doc, 'div', 'ddw-brand');
  const brandLogo = createEl(doc, 'span', 'ddw-brand__logo');
  brandLogo.setAttribute('aria-hidden', 'true');
  const logoLight = createEl(doc, 'img', 'ddw-logo ddw-logo--light');
  logoLight.src = asset('/ui/brand/dmdwarrior-logo-light.png');
  logoLight.alt = '';
  logoLight.width = 600;
  logoLight.height = 200;
  const logoDark = createEl(doc, 'img', 'ddw-logo ddw-logo--dark');
  logoDark.src = asset('/ui/brand/dmdwarrior-logo-dark.png');
  logoDark.alt = '';
  logoDark.width = 600;
  logoDark.height = 200;
  brandLogo.append(logoLight, logoDark);
  const brandName = createEl(doc, 'span', 'ddw-brand__name', productName);
  brand.append(brandLogo, brandName);

  const headerActions = createEl(doc, 'div', 'ddw-header__actions');
  const themeControl = createEl(doc, 'div', 'ddw-theme-control');
  const themeSelect = createEl(doc, 'select', 'ddw-theme-select');
  themeSelect.id = `${uid}-theme`;
  themeSelect.setAttribute('aria-label', message(messages, 'themeLabel'));
  for (const [value, labelKey] of [['light', 'themeLight'], ['dark', 'themeDark'], ['system', 'themeSystem']]) {
    const option = createEl(doc, 'option', '', message(messages, labelKey));
    option.value = value;
    themeSelect.appendChild(option);
  }
  themeSelect.value = theme;
  themeControl.appendChild(themeSelect);

  const newConversationBtn = createEl(doc, 'button', 'ddw-new-conversation', message(messages, 'newConversation'));
  newConversationBtn.type = 'button';
  newConversationBtn.hidden = true;
  newConversationBtn.addEventListener('click', () => newConversation());

  let languageNav = null;
  if (showLanguageLinks) {
    languageNav = createEl(doc, 'nav', 'ddw-lang');
    languageNav.setAttribute('aria-label', message(messages, 'languageSelectorLabel'));
    for (const code of SUPPORTED_LOCALES) {
      const link = createEl(doc, 'a', '', languageNames[code] || code);
      link.href = localeRoute(code);
      link.setAttribute('hreflang', hreflangForLocale(code));
      link.setAttribute('lang', htmlLangForLocale(code));
      if (code === locale) link.setAttribute('aria-current', 'page');
      languageNav.appendChild(link);
    }
  }
  headerActions.append(themeControl, newConversationBtn);
  if (languageNav) headerActions.appendChild(languageNav);
  header.append(brand, headerActions);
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

  // ---- Welcome view ----
  const welcome = createEl(doc, 'section', 'ddw-welcome');
  welcome.setAttribute('aria-labelledby', welcomeTitleId);
  const welcomeHero = createEl(doc, 'div', 'ddw-welcome__hero');
  const assistantAvatar = createEl(doc, 'img', 'ddw-welcome__assistant');
  assistantAvatar.src = asset('/ui/brand/assistant-64.png');
  assistantAvatar.alt = '';
  assistantAvatar.width = 64;
  assistantAvatar.height = 64;
  const welcomeProduct = createEl(doc, 'p', 'ddw-welcome__product', productName);
  const welcomeTitle = createEl(doc, 'h1', 'ddw-welcome__title', message(messages, 'welcomeTitle'));
  welcomeTitle.id = welcomeTitleId;
  const welcomeDescription = createEl(doc, 'p', 'ddw-welcome__description', message(messages, 'welcomeDescription'));
  welcomeHero.append(assistantAvatar, welcomeProduct, welcomeTitle, welcomeDescription);
  welcome.appendChild(welcomeHero);

  const composers = [];
  function createComposer(variant) {
    const form = createEl(doc, 'form', `ddw-composer ddw-composer--${variant}`);
    form.setAttribute('role', 'search');
    form.noValidate = true;
    const inputId = `${uid}-${variant}-input`;
    const hintId = `${uid}-${variant}-hint`;
    const errorId = `${uid}-${variant}-error`;
    const label = createEl(doc, 'label', 'ddw-sr-only', message(messages, 'composerLabel'));
    label.htmlFor = inputId;
    const box = createEl(doc, 'div', 'ddw-composer__box');
    const input = createEl(doc, 'textarea', 'ddw-composer__input');
    input.id = inputId;
    input.name = 'query';
    input.rows = 2;
    input.maxLength = 250;
    input.placeholder = message(messages, 'composerPlaceholder');
    input.setAttribute('aria-label', message(messages, 'composerLabel'));
    input.setAttribute('aria-describedby', `${hintId} ${errorId}`);
    input.setAttribute('autocomplete', 'off');
    input.setAttribute('enterkeyhint', 'send');
    input.spellcheck = false;
    const button = createEl(doc, 'button', 'ddw-send');
    button.type = 'submit';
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
    form.append(label, box, hint, error);
    const composer = { variant, form, input, button, hint, error, errorText };
    composers.push(composer);
    input.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' && !event.shiftKey && !event.isComposing && event.keyCode !== 229) {
        event.preventDefault();
        if (state === 'loading') return;
        const text = input.value;
        clearTransientInput(input);
        handleQuery(text);
      }
    });
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      if (state === 'loading') return;
      const text = input.value;
      clearTransientInput(input);
      handleQuery(text);
    });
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
  const composerDock = createEl(doc, 'div', 'ddw-conversation__composer');
  const followUpComposer = createComposer('followup');
  composerDock.appendChild(followUpComposer.form);
  conversation.append(log, composerDock);
  main.appendChild(conversation);

  const footer = createEl(doc, 'footer', 'ddw-footer');
  footer.append(
    createEl(doc, 'p', 'ddw-footer__disclaimer', message(messages, 'footerDisclaimer')),
    createEl(doc, 'p', 'ddw-footer__note', message(messages, 'footerDataNote')),
  );
  main.appendChild(footer);
  root.appendChild(main);
  root.setAttribute('data-ddw-mounted', '1');
  container.replaceChildren(root);

  // ---- State (memory only) ----
  let state = 'idle';
  let lastTopic = null;
  let lastAttempt = null;
  let requestSeq = 0;
  let activeController = null;

  function setTheme(nextTheme, { persist = false } = {}) {
    theme = normalizeTheme(nextTheme);
    root.setAttribute('data-theme', theme);
    themeSelect.value = theme;
    if (persist && persistTheme) storeTheme(theme);
  }
  themeSelect.addEventListener('change', () => setTheme(themeSelect.value, { persist: true }));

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
  }

  function showWelcomeView() {
    conversation.hidden = true;
    welcome.hidden = false;
    root.classList.remove('ddw-chat-active');
    root.classList.add('ddw-welcome-view');
    newConversationBtn.hidden = true;
  }

  function createAvatar(docRef) {
    const avatar = createEl(docRef, 'img', 'ddw-msg__avatar');
    avatar.src = asset('/ui/brand/assistant-64.png');
    avatar.alt = '';
    avatar.width = 32;
    avatar.height = 32;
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
    article.appendChild(createAvatar(doc));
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
    return article;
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

  function appendAssistantText(text, { suggestions = false } = {}) {
    const article = createEl(doc, 'article', 'ddw-msg ddw-msg--assistant');
    article.appendChild(createAvatar(doc));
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

  function createCard(model) {
    const card = createEl(doc, 'li', 'ddw-card');
    card.setAttribute('data-type', model.type);
    const top = createEl(doc, 'div', 'ddw-card__top');
    top.appendChild(createEl(doc, 'span', 'ddw-badge', model.typeLabel));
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

    if (model.description) {
      card.appendChild(createEl(doc, 'p', 'ddw-card__description', model.description));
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
    article.appendChild(createAvatar(doc));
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
      for (const model of reply.models) list.appendChild(createCard(model));
      bubble.appendChild(list);
    } else {
      const suggestionsEl = createSuggestionList();
      if (suggestionsEl) bubble.appendChild(suggestionsEl);
    }
    body.appendChild(bubble);
    article.appendChild(body);
    log.appendChild(article);
    return article;
  }

  function appendErrorMessage(kind, attempt) {
    const article = createEl(doc, 'article', 'ddw-msg ddw-msg--assistant ddw-msg--error');
    article.setAttribute('role', 'alert');
    article.appendChild(createAvatar(doc));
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
    return article;
  }

  function newConversation() {
    requestSeq++;
    if (activeController) {
      try { activeController.abort(); } catch { /* noop */ }
      activeController = null;
    }
    state = 'idle';
    lastTopic = null;
    lastAttempt = null;
    setBusy(false);
    setFormError(null);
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
    if (activeController) {
      try { activeController.abort(); } catch { /* noop */ }
    }
    const controller = new AbortController();
    activeController = controller;
    const reqId = ++requestSeq;
    let timedOut = false;
    const timeout = setTimeout(() => { timedOut = true; try { controller.abort(); } catch { /* noop */ } }, 20_000);
    const loadingEl = appendLoadingMessage();
    try {
      const response = await fetchImpl(`${apiBase}/api/search`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ query: attempt.effectiveQuery, locale, limit: 5 }),
        signal: controller.signal,
      });
      let payload = null;
      try { payload = await response.json(); } catch { payload = null; }
      if (reqId !== requestSeq) return;
      if (!response.ok) {
        const kind = classifyHttpError(response.status, payload?.error);
        loadingEl.remove();
        if (kind === 'invalid_query' || kind === 'too_long') {
          state = kind;
          setFormError(kind);
          focusInput();
          return;
        }
        state = 'error';
        appendErrorMessage(kind, attempt);
        const retry = log.querySelector('.ddw-retry');
        if (retry) { try { retry.focus({ preventScroll: true }); } catch { /* noop */ } }
        return;
      }
      if (!payload || typeof payload !== 'object' || !Array.isArray(payload.results)) {
        loadingEl.remove();
        state = 'error';
        appendErrorMessage('server', attempt);
        return;
      }
      loadingEl.remove();
      const reply = buildAssistantReply(payload, locale, messages);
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
    } catch (err) {
      if (reqId !== requestSeq) return;
      if (err?.name === 'AbortError' && !timedOut) return;
      loadingEl.remove();
      state = 'error';
      appendErrorMessage('network', attempt);
    } finally {
      clearTimeout(timeout);
      if (reqId === requestSeq) {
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
    newConversation,
    submit: handleQuery,
  };
}
