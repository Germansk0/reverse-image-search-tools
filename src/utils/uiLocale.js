import {shallowRef} from 'vue';
import {
  configureDocumentLocale,
  getInterfaceLocale,
  getText as translate,
  onInterfaceLocaleChange,
  prepareInterfaceLanguage
} from 'utils/localization';

const locale = shallowRef(getInterfaceLocale());
export const documentDirection = shallowRef('ltr');

function updateLocale(value) {
  configureDocumentLocale(document);
  documentDirection.value = document.documentElement.dir;
  locale.value = value;
}

export async function initializeDocumentLocale() {
  onInterfaceLocaleChange(updateLocale);
  updateLocale(await prepareInterfaceLanguage());
}

export function getText(key, substitutions) {
  return translate(key, substitutions, locale.value);
}

export function getLanguagePreference() {
  return locale.value.preference;
}
