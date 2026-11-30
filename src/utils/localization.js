// Use the language of the selected extension catalog, including its direction.
// Chrome falls back to the default catalog for unsupported browser languages.
export function configureDocumentLocale(document, i18n = browser.i18n) {
  const locale = i18n.getMessage('localeCode') || i18n.getMessage('@@ui_locale') || i18n.getUILanguage();
  document.documentElement.lang = locale.replaceAll('_', '-');
  document.documentElement.dir = /^(ar|fa|he|iw)(-|_|$)/i.test(locale) ? 'rtl' : 'ltr';
}
