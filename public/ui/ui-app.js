/**
 * Search widget UI (Phase 5).
 * Shared by the standalone page (/ui/page.js) and the WordPress embed
 * (/embed/widget.js). All visible text comes from the locale JSON files;
 * dynamic content is always inserted with textContent (no HTML injection).
 */
import {
  SUPPORTED_LOCALES,
  LOCALE_NAMES,
  normalizeLocale,
  localeDirection,
  validateQuery,
  message,
  errorMessageKey,
  classifyHttpError,
  mapResults,
} from './ui-core.js';

let uidCounter = 0;

function createEl(doc, tag, className = '', text = null) {
  const el = doc.createElement(tag);
  if (className) el.className = className;
  if (text !== null) el.textContent = text;
  return el;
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
  const mode = options.mode === 'widget' ? 'widget' : 'page';
  const showLanguageSelect = options.showLanguageSelect === true;
  const baseUrl = String(options.baseUrl || '').replace(/\/+$/, '');
  const apiBase = options.apiBase === undefined ? baseUrl : String(options.apiBase || '').replace(/\/+$/, '');
  const fetchImpl = options.fetchImpl || ((...args) => fetch(...args));
  const theme = ['light', 'dark', 'auto'].includes(options.theme) ? options.theme : 'auto';
  let locale = normalizeLocale(options.locale);
  let messages = options.messages || null;
  let localeFallback = false;

  if (!messages) {
    const loaded = await loadLocaleMessages(locale, { baseUrl, fetchImpl });
    locale = loaded.locale;
    messages = loaded.messages;
    localeFallback = loaded.locale !== normalizeLocale(options.locale);
  }

  const uid = `ddw-${++uidCounter}`;
  const mainId = `${uid}-main`;
  const inputId = `${uid}-query`;
  const hintId = `${uid}-hint`;
  const formErrorId = `${uid}-form-error`;
  const resultsTitleId = `${uid}-results-title`;
  const resultsBodyId = `${uid}-results-body`;

  const root = createEl(doc, 'div', `ddw-root ddw-mode-${mode}`);
  root.setAttribute('lang', locale);
  root.setAttribute('dir', message(messages, 'dir') || localeDirection(locale));
  if (theme !== 'auto') root.setAttribute('data-theme', theme);

  let skipLink = null;
  if (mode === 'page') {
    skipLink = createEl(doc, 'a', 'ddw-skip-link');
    skipLink.href = `#${mainId}`;
    root.appendChild(skipLink);
  }

  // ---- Header ----
  const header = createEl(doc, 'header', 'ddw-header');
  const brand = createEl(doc, 'div', 'ddw-brand');
  const brandMark = createEl(doc, 'span', 'ddw-brand__mark', 'D');
  brandMark.setAttribute('aria-hidden', 'true');
  const brandText = createEl(doc, 'div', 'ddw-brand__text');
  const brandName = createEl(doc, 'span', 'ddw-brand__name', 'DMDWarrior AI');
  const brandTagline = createEl(doc, 'span', 'ddw-brand__tagline');
  brandText.append(brandName, brandTagline);
  brand.append(brandMark, brandText);
  header.appendChild(brand);

  let localeSelect = null;
  let localeLabel = null;
  if (showLanguageSelect && mode === 'page') {
    const localeWrap = createEl(doc, 'div', 'ddw-locale');
    localeLabel = createEl(doc, 'label', 'ddw-locale__label');
    localeLabel.htmlFor = `${uid}-locale`;
    localeSelect = createEl(doc, 'select', 'ddw-locale__select');
    localeSelect.id = `${uid}-locale`;
    localeSelect.name = 'locale';
    for (const code of SUPPORTED_LOCALES) {
      const opt = createEl(doc, 'option', '', LOCALE_NAMES[code] || code);
      opt.value = code;
      localeSelect.appendChild(opt);
    }
    localeSelect.value = locale;
    localeWrap.append(localeLabel, localeSelect);
    header.appendChild(localeWrap);
  }
  root.appendChild(header);

  // ---- Main ----
  const main = createEl(doc, 'main', 'ddw-main');
  main.id = mainId;

  let heroTitle = null;
  let heroSubtitle = null;
  if (mode === 'page') {
    const hero = createEl(doc, 'section', 'ddw-hero');
    heroTitle = createEl(doc, 'h1', 'ddw-hero__title');
    heroSubtitle = createEl(doc, 'p', 'ddw-hero__subtitle');
    hero.append(heroTitle, heroSubtitle);
    main.appendChild(hero);
  }

  const searchSection = createEl(doc, 'section', 'ddw-search');
  const medicalNotice = createEl(doc, 'div', 'ddw-notice');
  medicalNotice.setAttribute('role', 'note');
  const noticeMark = createEl(doc, 'span', 'ddw-notice__mark', '!');
  noticeMark.setAttribute('aria-hidden', 'true');
  const noticeText = createEl(doc, 'p', 'ddw-notice__text');
  medicalNotice.append(noticeMark, noticeText);
  searchSection.appendChild(medicalNotice);

  const form = createEl(doc, 'form', 'ddw-search-form');
  form.setAttribute('role', 'search');
  form.noValidate = true;
  const searchLabel = createEl(doc, 'label', 'ddw-label');
  searchLabel.htmlFor = inputId;
  const searchRow = createEl(doc, 'div', 'ddw-search-row');
  const input = createEl(doc, 'input', 'ddw-input');
  input.id = inputId;
  input.name = 'query';
  input.type = 'search';
  input.inputMode = 'search';
  input.enterKeyHint = 'search';
  input.autocomplete = 'off';
  input.spellcheck = false;
  input.setAttribute('aria-describedby', `${hintId} ${formErrorId}`);
  const submitButton = createEl(doc, 'button', 'ddw-button');
  submitButton.type = 'submit';
  searchRow.append(input, submitButton);
  const queryHint = createEl(doc, 'p', 'ddw-hint');
  queryHint.id = hintId;
  const formError = createEl(doc, 'p', 'ddw-error');
  formError.id = formErrorId;
  formError.setAttribute('role', 'alert');
  formError.hidden = true;
  const formErrorText = createEl(doc, 'span', 'ddw-error__text');
  const retryButton = createEl(doc, 'button', 'ddw-link-button');
  retryButton.type = 'button';
  retryButton.hidden = true;
  formError.append(formErrorText, retryButton);
  form.append(searchLabel, searchRow, queryHint, formError);
  searchSection.appendChild(form);

  const examplesWrap = createEl(doc, 'div', 'ddw-examples');
  const examplesLabel = createEl(doc, 'span', 'ddw-examples__label');
  const examplesChips = createEl(doc, 'div', 'ddw-examples__chips');
  examplesWrap.append(examplesLabel, examplesChips);
  searchSection.appendChild(examplesWrap);
  main.appendChild(searchSection);

  const resultsSection = createEl(doc, 'section', 'ddw-results');
  resultsSection.setAttribute('aria-labelledby', resultsTitleId);
  resultsSection.hidden = true;
  const resultsHeader = createEl(doc, 'div', 'ddw-results__header');
  const resultsTitle = createEl(doc, 'h2', 'ddw-results__title');
  resultsTitle.id = resultsTitleId;
  resultsTitle.tabIndex = -1;
  const resultsQuery = createEl(doc, 'p', 'ddw-results__query');
  resultsHeader.append(resultsTitle, resultsQuery);
  const statusEl = createEl(doc, 'div', 'ddw-status');
  statusEl.setAttribute('role', 'status');
  statusEl.setAttribute('aria-live', 'polite');
  const resultsBody = createEl(doc, 'div', 'ddw-results__body');
  resultsBody.id = resultsBodyId;
  resultsSection.append(resultsHeader, statusEl, resultsBody);
  main.appendChild(resultsSection);

  const footer = createEl(doc, 'footer', 'ddw-footer');
  const footerDisclaimer = createEl(doc, 'p', 'ddw-footer__disclaimer');
  const footerDataNote = createEl(doc, 'p', 'ddw-footer__note');
  footer.append(footerDisclaimer, footerDataNote);
  main.appendChild(footer);
  root.appendChild(main);
  container.replaceChildren(root);

  let state = 'idle';
  let lastQuery = '';
  let lastResponse = null;
  let lastErrorKind = null;
  let requestSeq = 0;
  let activeController = null;

  function setFormError(rawKind) {
    if (!rawKind) {
      formError.hidden = true;
      formErrorText.textContent = '';
      retryButton.hidden = true;
      input.removeAttribute('aria-invalid');
      return;
    }
    const kind = rawKind === 'empty' ? 'invalid_query' : rawKind;
    formErrorText.textContent = message(messages, errorMessageKey(kind));
    formError.hidden = false;
    retryButton.hidden = kind === 'invalid_query' || kind === 'too_long';
    retryButton.textContent = message(messages, 'retry');
    input.setAttribute('aria-invalid', 'true');
  }

  function rebuildExamples() {
    const examples = Array.isArray(messages.examples) ? messages.examples.slice(0, 3) : [];
    examplesChips.replaceChildren();
    for (const text of examples) {
      if (typeof text !== 'string' || !text.trim()) continue;
      const chip = createEl(doc, 'button', 'ddw-chip', text);
      chip.type = 'button';
      chip.addEventListener('click', () => {
        input.value = text;
        submitSearch(text);
      });
      examplesChips.appendChild(chip);
    }
    examplesWrap.hidden = examplesChips.childElementCount === 0;
  }

  function applyStaticMessages() {
    root.setAttribute('lang', locale);
    root.setAttribute('dir', message(messages, 'dir') || localeDirection(locale));
    if (skipLink) skipLink.textContent = message(messages, 'skipToContent');
    brandTagline.textContent = message(messages, 'brandTagline');
    if (heroTitle) heroTitle.textContent = message(messages, 'heroTitle');
    if (heroSubtitle) heroSubtitle.textContent = message(messages, 'heroSubtitle');
    noticeText.textContent = message(messages, 'medicalNotice');
    searchLabel.textContent = message(messages, 'searchLabel');
    input.placeholder = message(messages, 'searchPlaceholder');
    input.setAttribute('aria-label', message(messages, 'searchLabel'));
    submitButton.textContent = state === 'loading' ? message(messages, 'searching') : message(messages, 'searchButton');
    queryHint.textContent = message(messages, 'queryHint');
    retryButton.textContent = message(messages, 'retry');
    examplesLabel.textContent = message(messages, 'examplesLabel');
    if (localeLabel) localeLabel.textContent = message(messages, 'languageSelectorLabel');
    if (localeSelect) localeSelect.setAttribute('aria-label', message(messages, 'languageSelectorLabel'));
    resultsTitle.textContent = message(messages, 'resultsTitle');
    footerDisclaimer.textContent = message(messages, 'footerDisclaimer');
    footerDataNote.textContent = message(messages, 'footerDataNote');
    if (mode === 'page' && doc.documentElement) {
      doc.documentElement.lang = locale;
      doc.documentElement.dir = message(messages, 'dir') || localeDirection(locale);
      if (doc.title) doc.title = message(messages, 'pageTitle');
      const meta = doc.querySelector && doc.querySelector('meta[name="description"]');
      if (meta) meta.setAttribute('content', message(messages, 'metaDescription'));
    }
    rebuildExamples();
    if (formError.hidden === false && (state === 'invalid_query' || state === 'too_long')) {
      formErrorText.textContent = message(messages, errorMessageKey(state));
    }
    if (state === 'error' && lastErrorKind) renderError();
    if (state === 'ok' || state === 'no_results') renderResponse(lastResponse, false);
  }

  function setLoadingUI(query) {
    state = 'loading';
    lastErrorKind = null;
    setFormError(null);
    resultsSection.hidden = false;
    resultsTitle.textContent = message(messages, 'resultsTitle');
    resultsQuery.textContent = message(messages, 'resultsFor', { query });
    resultsQuery.hidden = false;
    statusEl.textContent = message(messages, 'searching');
    resultsBody.replaceChildren();
    for (let i = 0; i < 3; i++) {
      const skeleton = createEl(doc, 'div', 'ddw-skeleton');
      skeleton.setAttribute('aria-hidden', 'true');
      skeleton.append(createEl(doc, 'span', 'ddw-skeleton__line ddw-skeleton__line--short'));
      skeleton.append(createEl(doc, 'span', 'ddw-skeleton__line ddw-skeleton__line--title'));
      skeleton.append(createEl(doc, 'span', 'ddw-skeleton__line'));
      resultsBody.appendChild(skeleton);
    }
    root.setAttribute('aria-busy', 'true');
    submitButton.disabled = true;
    submitButton.textContent = message(messages, 'searching');
  }

  function createRelatedLinks(model) {
    const wrap = createEl(doc, 'div', 'ddw-card__related');
    wrap.appendChild(createEl(doc, 'h4', 'ddw-card__related-title', message(messages, 'relatedLinksHeading')));
    const list = createEl(doc, 'ul', 'ddw-related-list');
    for (const link of model.relatedLinks) {
      const item = createEl(doc, 'li', 'ddw-related-list__item');
      const anchor = createEl(doc, 'a', 'ddw-card__related-link', link.title);
      anchor.href = link.url;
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

    const heading = createEl(doc, 'h3', 'ddw-card__title');
    const link = createEl(doc, 'a', 'ddw-card__link', model.title);
    link.href = model.url;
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
      for (const id of model.nctIds) {
        const chip = createEl(doc, 'span', 'ddw-nct', id);
        nctWrap.appendChild(chip);
      }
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

  function renderResponse(response, focusHeading = true) {
    const rawResults = Array.isArray(response?.results) ? response.results : [];
    const models = mapResults(rawResults, locale, messages);
    const hasResults = models.length > 0 && response.status !== 'no_results';
    state = hasResults ? 'ok' : 'no_results';
    lastResponse = response;
    lastErrorKind = null;
    setFormError(null);
    resultsSection.hidden = false;
    root.removeAttribute('aria-busy');
    submitButton.disabled = false;
    submitButton.textContent = message(messages, 'searchButton');
    resultsTitle.textContent = message(messages, 'resultsTitle');
    resultsQuery.textContent = message(messages, 'resultsFor', { query: lastQuery });
    resultsQuery.hidden = false;
    resultsBody.replaceChildren();

    if (Array.isArray(response?.notices) && response.notices.includes('medical_advice')) {
      const advice = createEl(doc, 'div', 'ddw-advice');
      advice.setAttribute('role', 'alert');
      const mark = createEl(doc, 'span', 'ddw-advice__mark', '!');
      mark.setAttribute('aria-hidden', 'true');
      const text = createEl(doc, 'p', 'ddw-advice__text', message(messages, 'adviceNotice'));
      advice.append(mark, text);
      resultsBody.appendChild(advice);
    }
    if (response?.modelFallback) {
      resultsBody.appendChild(createEl(doc, 'p', 'ddw-mode-note', message(messages, 'modelFallbackNotice')));
    }

    if (!hasResults) {
      if (Array.isArray(response?.notices) && response.notices.includes('medical_advice')) {
        statusEl.textContent = '';
      } else {
        statusEl.textContent = message(messages, 'resultCount', { count: 0 });
      }
      const empty = createEl(doc, 'div', 'ddw-empty');
      empty.appendChild(createEl(doc, 'p', 'ddw-empty__title', message(messages, 'noResultsTitle')));
      empty.appendChild(createEl(doc, 'p', 'ddw-empty__body', message(messages, 'noResultsBody')));
      resultsBody.appendChild(empty);
    } else {
      statusEl.textContent = message(messages, 'resultCount', { count: models.length });
      const list = createEl(doc, 'ol', 'ddw-results__list');
      for (const model of models) list.appendChild(createCard(model));
      resultsBody.appendChild(list);
    }
    if (focusHeading) {
      try { resultsTitle.focus({ preventScroll: false }); } catch { resultsTitle.focus(); }
    }
  }

  function renderError() {
    if (!lastErrorKind) return;
    state = 'error';
    resultsSection.hidden = false;
    root.removeAttribute('aria-busy');
    submitButton.disabled = false;
    submitButton.textContent = message(messages, 'searchButton');
    resultsTitle.textContent = message(messages, 'resultsTitle');
    resultsQuery.textContent = message(messages, 'resultsFor', { query: lastQuery });
    resultsQuery.hidden = false;
    statusEl.textContent = '';
    resultsBody.replaceChildren();
    const errorBox = createEl(doc, 'div', 'ddw-error-state');
    errorBox.setAttribute('role', 'alert');
    errorBox.appendChild(createEl(doc, 'p', 'ddw-error-state__title', message(messages, 'errorTitle')));
    errorBox.appendChild(createEl(doc, 'p', 'ddw-error-state__body', message(messages, errorMessageKey(lastErrorKind))));
    const button = createEl(doc, 'button', 'ddw-button ddw-button--secondary', message(messages, 'retry'));
    button.type = 'button';
    button.addEventListener('click', () => {
      if (lastQuery) submitSearch(lastQuery);
      else input.focus();
    });
    errorBox.appendChild(button);
    resultsBody.appendChild(errorBox);
  }

  async function submitSearch(rawQuery) {
    const validated = validateQuery(rawQuery);
    if (!validated.ok) {
      const kind = validated.error === 'too_long' ? 'too_long' : 'invalid_query';
      state = kind;
      lastErrorKind = null;
      setFormError(kind);
      resultsSection.hidden = true;
      input.focus();
      return;
    }
    const query = validated.query;
    input.value = query;
    lastQuery = query;
    lastErrorKind = null;
    if (activeController) activeController.abort();
    const controller = new AbortController();
    activeController = controller;
    const reqId = ++requestSeq;
    let timedOut = false;
    const timeout = setTimeout(() => { timedOut = true; controller.abort(); }, 20_000);
    setLoadingUI(query);
    try {
      const response = await fetchImpl(`${apiBase}/api/search`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ query, locale, limit: 5 }),
        signal: controller.signal,
      });
      let payload = null;
      try { payload = await response.json(); } catch { payload = null; }
      if (reqId !== requestSeq) return;
      if (!response.ok) {
        const kind = classifyHttpError(response.status, payload?.error);
        if (kind === 'invalid_query' || kind === 'too_long') {
          state = kind;
          resultsSection.hidden = true;
          setFormError(kind);
          input.focus();
          return;
        }
        lastErrorKind = kind;
        renderError();
        try { resultsTitle.focus(); } catch { /* noop */ }
        return;
      }
      if (!payload || typeof payload !== 'object' || !Array.isArray(payload.results)) {
        lastErrorKind = 'server';
        renderError();
        try { resultsTitle.focus(); } catch { /* noop */ }
        return;
      }
      renderResponse(payload, true);
    } catch (err) {
      if (reqId !== requestSeq) return;
      if (err?.name === 'AbortError' && !timedOut) return;
      lastErrorKind = 'network';
      renderError();
      try { resultsTitle.focus(); } catch { /* noop */ }
    } finally {
      clearTimeout(timeout);
      if (reqId === requestSeq) {
        activeController = null;
        root.removeAttribute('aria-busy');
        submitButton.disabled = false;
        submitButton.textContent = message(messages, 'searchButton');
      }
    }
  }

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    submitSearch(input.value);
  });
  retryButton.addEventListener('click', () => {
    if (lastQuery) submitSearch(lastQuery);
    else input.focus();
  });

  if (localeSelect) {
    localeSelect.addEventListener('change', async () => {
      const nextLocale = normalizeLocale(localeSelect.value);
      if (nextLocale === locale) return;
      localeSelect.disabled = true;
      try {
        const loaded = await loadLocaleMessages(nextLocale, { baseUrl, fetchImpl });
        locale = loaded.locale;
        messages = loaded.messages;
        localeSelect.value = locale;
        applyStaticMessages();
        if (lastQuery && state !== 'idle') {
          input.value = lastQuery;
          await submitSearch(lastQuery);
        } else if (state === 'error') {
          renderError();
        }
      } catch {
        localeSelect.value = locale;
      } finally {
        localeSelect.disabled = false;
      }
    });
  }

  applyStaticMessages();
  if (mode === 'widget' && options.autoFocus !== false) {
    try { input.focus({ preventScroll: true }); } catch { input.focus(); }
  }

  return {
    root,
    getLocale: () => locale,
    getMessages: () => messages,
    localeFallback,
    submit: submitSearch,
  };
}
