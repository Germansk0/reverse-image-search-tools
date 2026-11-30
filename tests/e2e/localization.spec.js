import {readFile} from 'node:fs/promises';
import {expect, imageBytes, test} from './extension.js';

const locales = ['am', 'ar', 'bg', 'bn', 'ca', 'cs', 'da', 'de', 'el', 'en', 'es', 'es_419', 'et', 'fa', 'fi', 'fil', 'fr', 'gu', 'hi', 'hr', 'hu', 'id', 'it', 'iw', 'ja', 'kn', 'ko', 'lt', 'lv', 'ml', 'mr', 'ms', 'nl', 'no', 'pl', 'pt_BR', 'pt_PT', 'ro', 'ru', 'sk', 'sl', 'sr', 'sv', 'sw', 'ta', 'te', 'th', 'tr', 'uk', 'vi', 'zh_CN', 'zh_TW'];
const catalogs = Object.fromEntries(await Promise.all(locales.map(async locale => [
  locale, JSON.parse(await readFile(new URL(`../../src/assets/locales/${locale}/messages.json`, import.meta.url)))
])));

// Supply each shipped catalog to the real extension UI without changing the
// test machine's browser language. Storage, messages, tabs, and providers keep
// using the native extension APIs.
async function localizedPage(extension, locale, viewport) {
  const page = await extension.context.newPage();
  await page.setViewportSize(viewport);
  await page.addInitScript(({locale, catalog}) => {
    const native = chrome.i18n.getMessage.bind(chrome.i18n);
    chrome.i18n.getUILanguage = () => locale.replace('_', '-').replace('iw', 'he');
    chrome.i18n.getMessage = (key, substitutions = []) => {
      if (key === '@@ui_locale') return locale;
      if (key === '@@bidi_dir') return ['ar', 'fa', 'iw'].includes(locale) ? 'rtl' : 'ltr';
      const entry = catalog[key];
      if (!entry) return native(key, substitutions);
      const values = Array.isArray(substitutions) ? substitutions : [substitutions];
      const replaceValue = content => content.replace(/\$(\d+)/g, (_, number) => values[Number(number) - 1] || '');
      return replaceValue(entry.message.replace(/\$([A-Z_]+)\$/g, (_, name) => {
        const match = Object.entries(entry.placeholders || {}).find(([key]) => key.toLowerCase() === name.toLowerCase());
        return match ? replaceValue(match[1].content) : '';
      }));
    };
  }, {locale, catalog: catalogs[locale]});
  return page;
}

async function expectNoHorizontalOverflow(page) {
  expect(await page.evaluate(() => {
    const root = document.querySelector('.engine-dialog') || document.querySelector('.sidebar-prototype, .options-shell');
    return root.scrollWidth <= root.clientWidth + 1;
  })).toBe(true);
}

for (let start = 0; start < locales.length; start += 6) {
  const batch = locales.slice(start, start + 6);
  test(`localized panel and Settings fit narrow screens: ${batch.join(', ')}`, async ({extension}, testInfo) => {
    for (const locale of batch) {
      const catalog = catalogs[locale];
      const panel = await localizedPage(extension, locale, {width: 290, height: 680});
      await panel.goto(extension.url('sidepanel'));
      await expect(panel.getByRole('heading', {name: catalog.panel_findMatches.message})).toBeVisible();
      await expect(panel.getByRole('button', {name: catalog.panel_chooseFile.message, exact: true})).toBeVisible();
      await expect(panel.getByRole('link', {name: catalog.feedback_sendFeedback.message})).toBeVisible();
      await expect(panel.locator('html')).toHaveAttribute('dir', ['ar', 'fa', 'iw'].includes(locale) ? 'rtl' : 'ltr');
      await expectNoHorizontalOverflow(panel);
      await panel.locator('input[type=file]').setInputFiles({name: 'image.png', mimeType: 'image/png', buffer: imageBytes});
      await expect(panel.getByRole('button', {name: catalog.panel_searchImage.message, exact: true})).toBeVisible();
      await panel.locator('#engine-selector-button').click();
      await expect(panel.getByRole('dialog')).toBeVisible();
      await expect(panel.locator('.dialog-done')).toContainText(catalog.ui_done.message);
      await expectNoHorizontalOverflow(panel);
      if (['de', 'ar', 'ja', 'te'].includes(locale)) await panel.screenshot({path: testInfo.outputPath(`${locale}-engines.png`)});
      await panel.close();

      await extension.worker.evaluate(() => chrome.storage.local.set({appTheme: 'auto'}));
      const settings = await localizedPage(extension, locale, {width: 360, height: 900});
      await settings.goto(extension.url('options'));
      await expect(settings.getByRole('heading', {name: catalog.ui_settings.message, level: 1, exact: true})).toBeVisible();
      await expect(settings.getByRole('link', {name: catalog.feedback_writeReview.message})).toBeVisible();
      await settings.locator('#setting-appTheme').selectOption('dark');
      await expect(settings.getByText(catalog.settings_saved.message, {exact: true})).toBeVisible();
      await expectNoHorizontalOverflow(settings);
      if (['de', 'ar', 'ja', 'te'].includes(locale)) await settings.screenshot({path: testInfo.outputPath(`${locale}-settings.png`), fullPage: true});
      await settings.close();
    }
  });
}

test('Arabic rating controls follow the visual keyboard direction', async ({extension}, testInfo) => {
  const day = 24 * 60 * 60 * 1000;
  await extension.worker.evaluate(({day}) => chrome.storage.local.set({
    feedbackPromptState: {
      searchCount: 5,
      firstSearchAt: Date.now() - 8 * day,
      firstSearchDay: '2026-11-1',
      usedOnMultipleDays: true,
      submissionIds: [],
      impressionCount: 0,
      lastPromptAt: 0,
      dismissed: false
    }
  }), {day});
  const panel = await localizedPage(extension, 'ar', {width: 290, height: 680});
  await panel.goto(extension.url('sidepanel'));
  const stars = panel.locator('.feedback-star');
  await expect(stars).toHaveCount(5);
  expect((await stars.nth(0).boundingBox()).x).toBeGreaterThan((await stars.nth(4).boundingBox()).x);
  await expect(panel.locator('#feedback-question')).toHaveText(catalogs.ar.feedback_question.message);
  await stars.nth(2).focus();
  await stars.nth(2).press('ArrowLeft');
  await expect(stars.nth(3)).toBeFocused();
  await stars.nth(3).press('Home');
  await expect(stars.nth(0)).toBeFocused();
  await expectNoHorizontalOverflow(panel);
  await panel.screenshot({path: testInfo.outputPath('ar-rating.png')});
});
