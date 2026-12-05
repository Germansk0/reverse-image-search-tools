import test from 'node:test';
import assert from 'node:assert/strict';
import {readdirSync, readFileSync} from 'node:fs';
import {parse} from '@vue/compiler-sfc';
import {baseParse} from '@vue/compiler-dom';
import {configureDocumentLocale, formatCatalogMessage, getText, interfaceLanguages, normalizeInterfaceLanguage} from '../src/utils/localization.js';

const root = new URL('../src/assets/locales/', import.meta.url);
const locales = readdirSync(root, {withFileTypes: true})
  .filter(entry => entry.isDirectory()).map(entry => entry.name);
const readCatalog = locale => JSON.parse(readFileSync(new URL(`${locale}/messages.json`, root), 'utf8'));
const english = readCatalog('en');
const tokens = text => [...text.matchAll(/\$[A-Z_]+\$|\$\d+/g)].map(match => match[0]).sort();

test('all 52 locale catalogs cover the UI and preserve substitution definitions', () => {
  assert.equal(locales.length, 52);
  assert.deepEqual(interfaceLanguages.map(language => language.value).sort(), [...locales].sort());
  for (const locale of locales) {
    const data = readCatalog(locale);
    assert.deepEqual(Object.keys(data).sort(), Object.keys(english).sort(), `${locale}: catalog keys`);
    for (const [key, source] of Object.entries(english)) {
      assert.ok(data[key]?.message?.trim(), `${locale}: ${key} is empty`);
      assert.doesNotMatch(data[key].message, /[⁇�]|<unk>/, `${locale}: ${key} contains a damaged character`);
      assert.deepEqual(tokens(data[key].message), tokens(source.message), `${locale}: ${key} placeholders`);
      assert.deepEqual(data[key].placeholders, source.placeholders, `${locale}: ${key} substitution definitions`);
    }
    if (locale !== 'en') {
      for (const key of ['panel_findMatches', 'ui_settings', 'panel_searchImage', 'feedback_question', 'feedback_sendFeedback', 'feedback_writeReview']) {
        assert.notEqual(data[key].message, english[key].message, `${locale}: ${key} still uses English`);
      }
    }
  }
});

test('manual language selection rejects unsupported preferences', () => {
  assert.equal(normalizeInterfaceLanguage('es_419'), 'es_419');
  assert.equal(normalizeInterfaceLanguage(undefined), 'auto');
  assert.equal(normalizeInterfaceLanguage('../en'), 'auto');
});

test('all Chrome interface languages localize usage statistics and AI sign-in recovery', () => {
  const chromeCatalog = locale => JSON.parse(readFileSync(new URL(`${locale}/messages-chrome.json`, root), 'utf8'));
  const englishChrome = chromeCatalog('en');
  for (const locale of locales) {
    const catalog = chromeCatalog(locale);
    assert.deepEqual(Object.keys(catalog).sort(), Object.keys(englishChrome).sort(), `${locale}: Chrome keys`);
    const retryLabel = readCatalog(locale).ui_retry.message;
    for (const [key, source] of Object.entries(englishChrome)) {
      assert.deepEqual(catalog[key].placeholders, source.placeholders, `${locale}: ${key} substitution definitions`);
      const substitutions = source.placeholders?.action ? retryLabel :
        source.placeholders ? 'Claude' : undefined;
      const message = getText(key, substitutions, {catalog});
      assert.ok(message.trim(), `${locale}: ${key} is empty`);
      assert.deepEqual(tokens(catalog[key].message), tokens(englishChrome[key].message), `${locale}: ${key} placeholders`);
      assert.doesNotMatch(message, /[⁇�]|<unk>/, `${locale}: ${key} contains a damaged character`);
      assert.doesNotMatch(message, /Umami/i, `${locale}: ${key} names the analytics provider`);
      if (substitutions) assert.ok(message.includes(substitutions), `${locale}: ${key} omits the substitution`);
      if (locale !== 'en') assert.notEqual(catalog[key].message, englishChrome[key].message, `${locale}: ${key} still uses English`);
    }
  }
});

test('manual translations handle numbered and named substitutions without rewriting inserted text', () => {
  const entry = {
    message: '$NAME$ · $$ · $2 · $name$ · $3',
    placeholders: {name: {content: 'Photo $1'}}
  };
  assert.equal(formatCatalogMessage(entry, ['has $2 and $NAME$', '2']), 'Photo has $2 and $NAME$ · $ · 2 · Photo has $2 and $NAME$ · ');
  assert.equal(formatCatalogMessage({message: 'Image $1'}, '3'), 'Image 3');
});

test('a missing manual translation falls back to the packaged English message', () => {
  const catalog = {settings_interfaceLanguage: {message: 'Język interfejsu'}};
  const locale = {catalog, fallback: english};
  assert.equal(getText('settings_interfaceLanguage', undefined, locale), 'Język interfejsu');
  assert.equal(getText('settings_useBrowserLanguage', undefined, locale), 'Use browser language');
  assert.equal(getText('unknownMessage', undefined, locale), '');
});

test('primary screens and accessible labels use locale messages instead of static UI copy', () => {
  for (const file of ['sidepanel/App.vue', 'sidepanel/FeedbackPrompt.vue', 'options/App.vue']) {
    const {descriptor} = parse(readFileSync(new URL(`../src/${file}`, import.meta.url), 'utf8'));
    const ast = baseParse(descriptor.template.content);
    const visit = node => {
      if (node.type === 2) assert.doesNotMatch(node.content, /\p{Letter}/u, `${file}: static text ${node.content}`);
      for (const prop of node.props || []) {
        if (prop.type === 6 && ['aria-label', 'title', 'label', 'alt', 'placeholder'].includes(prop.name)) {
          assert.ok(!prop.value?.content || prop.value.content === 'https://…', `${file}: static ${prop.name}`);
        }
      }
      for (const child of node.children || []) visit(child);
    };
    visit(ast);
  }
});

test('document language and direction follow the native extension locale', () => {
  for (const [locale, direction, language] of [['de', 'ltr', 'de'], ['ar', 'rtl', 'ar'], ['he', 'rtl', 'he'], ['zh_TW', 'ltr', 'zh-TW']]) {
    const document = {documentElement: {}};
    configureDocumentLocale(document, {
      getMessage: key => ({'@@ui_locale': locale, '@@bidi_dir': direction}[key] || ''),
      getUILanguage: () => 'en-US'
    });
    assert.deepEqual(document.documentElement, {lang: language, dir: direction});
  }
});

test('an unsupported browser language keeps the English fallback layout', () => {
  const document = {documentElement: {}};
  configureDocumentLocale(document, {
    getMessage: key => ({localeCode: 'en', '@@ui_locale': 'ur', '@@bidi_dir': 'rtl'}[key] || ''),
    getUILanguage: () => 'ur'
  });
  assert.deepEqual(document.documentElement, {lang: 'en', dir: 'ltr'});
});
