const languageNames = {
  am: 'አማርኛ', ar: 'العربية', bg: 'Български', bn: 'বাংলা', ca: 'Català',
  cs: 'Čeština', da: 'Dansk', de: 'Deutsch', el: 'Ελληνικά', en: 'English',
  es: 'Español (España)', es_419: 'Español (Latinoamérica)', et: 'Eesti',
  fa: 'فارسی', fi: 'Suomi', fil: 'Filipino', fr: 'Français', gu: 'ગુજરાતી',
  hi: 'हिन्दी', hr: 'Hrvatski', hu: 'Magyar', id: 'Bahasa Indonesia',
  it: 'Italiano', iw: 'עברית', ja: '日本語', kn: 'ಕನ್ನಡ', ko: '한국어',
  lt: 'Lietuvių', lv: 'Latviešu', ml: 'മലയാളം', mr: 'मराठी', ms: 'Bahasa Melayu',
  nl: 'Nederlands', no: 'Norsk bokmål', pl: 'Polski', pt_BR: 'Português (Brasil)',
  pt_PT: 'Português (Portugal)', ro: 'Română', ru: 'Русский', sk: 'Slovenčina',
  sl: 'Slovenščina', sr: 'Српски', sv: 'Svenska', sw: 'Kiswahili', ta: 'தமிழ்',
  te: 'తెలుగు', th: 'ไทย', tr: 'Türkçe', uk: 'Українська', vi: 'Tiếng Việt',
  zh_CN: '简体中文', zh_TW: '繁體中文'
};

export const interfaceLanguages = Object.entries(languageNames)
  .sort(([, a], [, b]) => a.localeCompare(b, 'en'))
  .map(([value, name]) => ({value, name, lang: languageTag(value)}));

export function normalizeInterfaceLanguage(value) {
  return typeof value === 'string' && Object.hasOwn(languageNames, value) ? value : 'auto';
}

function languageTag(locale) {
  if (locale === 'iw') return 'he';
  if (locale === 'no') return 'nb';
  return locale.replaceAll('_', '-');
}

let current = {preference: 'auto'};
let initialization;
let pendingLanguage;
let defaultCatalog;
const listeners = new Set();

export function getInterfaceLocale() {
  return current;
}

export function onInterfaceLocaleChange(listener) {
  listeners.add(listener);
}

async function loadCatalog(locale) {
  const directory = locale === 'iw' && process.env.TARGET_ENV === 'chrome' ? 'he' : locale;
  const response = await fetch(browser.runtime.getURL(`/_locales/${directory}/messages.json`));
  if (!response.ok) throw new Error(`Could not load the catalog for ${locale}`);
  return response.json();
}

function selectLanguage(value) {
  const preference = normalizeInterfaceLanguage(value);
  const loading = (async () => {
    if (preference === 'auto') return {preference};
    try {
      defaultCatalog ??= loadCatalog('en').catch(error => {
        defaultCatalog = undefined;
        throw error;
      });
      const [catalog, fallback] = await Promise.all([
        preference === 'en' ? defaultCatalog : loadCatalog(preference),
        defaultCatalog
      ]);
      return {preference, catalog, fallback};
    } catch (error) {
      console.error('Could not load the interface language', error);
      return {preference};
    }
  })();
  const pending = loading.then(locale => {
    if (pending !== pendingLanguage || (locale.preference === current.preference && !locale.catalog && !current.catalog)) return;
    current = locale;
    for (const listener of listeners) listener(locale);
  });
  pendingLanguage = pending;
  return pending;
}

export async function prepareInterfaceLanguage() {
  if (!initialization) {
    browser.storage.onChanged.addListener((changes, area) => {
      if (area === 'local' && changes.interfaceLanguage) {
        selectLanguage(changes.interfaceLanguage.newValue);
      }
    });
    initialization = browser.storage.local.get('interfaceLanguage')
      .then(({interfaceLanguage}) => {
        if (!pendingLanguage) return selectLanguage(interfaceLanguage);
      })
      .catch(error => console.error('Could not read the interface language', error));
  }
  await initialization;
  let pending;
  do {
    pending = pendingLanguage;
    await pending;
  } while (pending !== pendingLanguage);
  return current;
}

export function formatCatalogMessage(entry, substitutions = []) {
  const values = Array.isArray(substitutions) ? substitutions : [substitutions];
  const replacePosition = (_, position) => position ? String(values[Number(position) - 1] ?? '') : '$';
  return entry.message.replace(/\$\$|\$([a-z_][a-z0-9_]*)\$|\$([1-9]\d*)/gi, (token, name, position) => {
    if (!name) return replacePosition(token, position);
    const placeholder = Object.keys(entry.placeholders || {}).find(key => key.toLowerCase() === name.toLowerCase());
    return placeholder ? entry.placeholders[placeholder].content.replace(/\$\$|\$([1-9]\d*)/g, replacePosition) : '';
  });
}

export function getText(key, substitutions, {catalog, fallback} = current) {
  if (!catalog || key.startsWith('@@')) return browser.i18n.getMessage(key, substitutions);
  const entry = Object.hasOwn(catalog, key) ? catalog[key] : fallback[key];
  return entry?.message ? formatCatalogMessage(entry, substitutions) : '';
}

export function getInterfaceLanguageTag(i18n = browser.i18n) {
  const locale = current.catalog?.localeCode?.message || i18n.getMessage('localeCode') ||
    i18n.getMessage('@@ui_locale') || i18n.getUILanguage() || 'en';
  return languageTag(locale);
}

export function configureDocumentLocale(document, i18n = browser.i18n) {
  const locale = getInterfaceLanguageTag(i18n);
  document.documentElement.lang = locale;
  document.documentElement.dir = /^(ar|fa|he|iw)(-|$)/i.test(locale) ? 'rtl' : 'ltr';
}
