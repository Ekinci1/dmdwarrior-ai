/**
 * DMDWarrior AI WordPress widget entry (Phase 5).
 * Loaded lazily by /embed/loader.js (type="module") and mounts queued widgets.
 */
import { mountSearchWidget } from '../ui/ui-app.js';

window.__ddwMount = async function mount(el, config) {
  el.setAttribute('data-ddw-state', 'mounting');
  const app = await mountSearchWidget(el, {
    mode: 'widget',
    locale: config.locale,
    baseUrl: config.baseUrl,
    apiBase: config.apiBase,
    theme: config.theme,
    showLanguageSelect: false,
    autoFocus: config.autoFocus !== false,
  });
  el.setAttribute('data-ddw-state', 'ready');
  return app;
};

const queue = Array.isArray(window.__ddwQueue) ? window.__ddwQueue.splice(0) : [];
for (const item of queue) {
  Promise.resolve(window.__ddwMount(item.el, item.config))
    .then(() => { item.el.setAttribute('data-ddw-state', 'ready'); })
    .catch(() => { item.el.setAttribute('data-ddw-state', 'error'); });
}
