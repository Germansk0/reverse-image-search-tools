import test from 'node:test';
import assert from 'node:assert/strict';
import {readdirSync, readFileSync} from 'node:fs';
import {parse} from '@vue/compiler-sfc';
import {baseParse} from '@vue/compiler-dom';
import {configureDocumentLocale} from '../src/utils/localization.js';

const root = new URL('../src/assets/locales/', import.meta.url);
const locales = readdirSync(root, {withFileTypes: true})
  .filter(entry => entry.isDirectory()).map(entry => entry.name);
const readCatalog = locale => JSON.parse(readFileSync(new URL(`${locale}/messages.json`, root), 'utf8'));
const english = readCatalog('en');
const tokens = text => [...text.matchAll(/\$[A-Z_]+\$|\$\d+/g)].map(match => match[0]).sort();

test('all 52 locale catalogs cover the UI and preserve substitution definitions', () => {
  assert.equal(locales.length, 52);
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
