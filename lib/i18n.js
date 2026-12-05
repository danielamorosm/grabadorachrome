/* Textos de la interfaz con chrome.i18n (_locales/en y _locales/es).
 * El offscreen document no tiene chrome.i18n: ahí _t devuelve la clave y el texto llega desde el service worker. */
const HAS_I18N = typeof chrome !== 'undefined' && !!chrome.i18n && typeof chrome.i18n.getMessage === 'function';
const UI_LANG = (HAS_I18N && chrome.i18n.getUILanguage && chrome.i18n.getUILanguage())
  || (typeof navigator !== 'undefined' && navigator.language) || 'en';
const IS_ES = /^es\b/i.test(UI_LANG);
/** Idioma para fechas y números: en español se queda 'es' (como siempre); si no, el de Chrome. */
const DATE_LOCALE = IS_ES ? 'es' : UI_LANG;
/** Textos que el service worker manda a contextos sin chrome.i18n (offscreen). */
const I18N_OVERRIDES = {};

/** Texto traducido. subs: valor o lista de valores para $1, $2… */
function _t(key, subs) {
  if (HAS_I18N) {
    const s = chrome.i18n.getMessage(key, subs == null ? undefined : (Array.isArray(subs) ? subs.map(String) : String(subs)));
    if (s) return s;
  }
  if (I18N_OVERRIDES[key]) {
    const list = subs == null ? [] : (Array.isArray(subs) ? subs : [subs]);
    return I18N_OVERRIDES[key].replace(/\$(\d)/g, (_, n) => (list[n - 1] != null ? String(list[n - 1]) : ''));
  }
  return key;
}

/** Rellena data-i18n (texto), data-i18n-html (HTML propio de los mensajes), data-i18n-title,
 *  data-i18n-placeholder y data-i18n-aria-label. */
function applyI18n(root) {
  if (!root || !root.querySelectorAll) return;
  root.querySelectorAll('[data-i18n]').forEach((el) => { el.textContent = _t(el.dataset.i18n); });
  root.querySelectorAll('[data-i18n-html]').forEach((el) => { el.innerHTML = _t(el.dataset.i18nHtml); });
  root.querySelectorAll('[data-i18n-title]').forEach((el) => { el.title = _t(el.dataset.i18nTitle); });
  root.querySelectorAll('[data-i18n-placeholder]').forEach((el) => { el.placeholder = _t(el.dataset.i18nPlaceholder); });
  root.querySelectorAll('[data-i18n-aria-label]').forEach((el) => { el.setAttribute('aria-label', _t(el.dataset.i18nAriaLabel)); });
}

if (typeof document !== 'undefined' && HAS_I18N) {
  document.documentElement.lang = IS_ES ? 'es' : 'en';
  const titleKey = document.documentElement.dataset.i18nTitle;
  if (titleKey) document.title = _t(titleKey);
  applyI18n(document);
}
