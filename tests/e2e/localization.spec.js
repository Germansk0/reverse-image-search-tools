import {readFile} from 'node:fs/promises';
import {expect, fixtureOrigin, imageBytes, test} from './extension.js';
import {selectCaptureArea} from './native-panel.js';

const locales = ['am', 'ar', 'bg', 'bn', 'ca', 'cs', 'da', 'de', 'el', 'en', 'es', 'es_419', 'et', 'fa', 'fi', 'fil', 'fr', 'gu', 'hi', 'hr', 'hu', 'id', 'it', 'iw', 'ja', 'kn', 'ko', 'lt', 'lv', 'ml', 'mr', 'ms', 'nl', 'no', 'pl', 'pt_BR', 'pt_PT', 'ro', 'ru', 'sk', 'sl', 'sr', 'sv', 'sw', 'ta', 'te', 'th', 'tr', 'uk', 'vi', 'zh_CN', 'zh_TW'];
const catalogs = Object.fromEntries(await Promise.all(locales.map(async locale => {
  const root = new URL(`../../src/assets/locales/${locale}/`, import.meta.url);
  const shared = JSON.parse(await readFile(new URL('messages.json', root)));
  const chrome = JSON.parse(await readFile(new URL('messages-chrome.json', root)));
  return [locale, {...shared, ...chrome}];
})));

// Test browser-language mode independently of the test machine's language.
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
  test(`compact batch preview and confirmation fit: ${batch.join(', ')}`, {tag: '@release-panel'}, async ({extension}) => {
    await extension.worker.evaluate(() => chrome.storage.local.set({disabledEngines: []}));
    for (const locale of batch) {
      await test.step(locale, async () => {
        const catalog = catalogs[locale];
        await extension.worker.evaluate(interfaceLanguage => chrome.storage.local.set({interfaceLanguage}), locale);
        const panel = await extension.context.newPage();
        await panel.setViewportSize({width: 290, height: 260});
        await panel.goto(extension.url('sidepanel'));
        await expect(panel.getByRole('heading', {name: catalog.panel_findMatches.message})).toBeVisible();
        const image = {name: 'first.png', mimeType: 'image/png', buffer: imageBytes};
        await panel.locator('input[type=file]').setInputFiles([
          image,
          {...image, name: 'second.png'},
          {name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('Notes')}
        ]);
        const main = panel.getByRole('main');
        const warning = main.locator('.panel-heading [role="status"]');
        const feedback = main.getByRole('link', {name: catalog.feedback_sendFeedback.message});
        const expectFit = () => expect.poll(() => main.evaluate(el =>
          Math.max(el.scrollWidth - el.clientWidth, el.scrollHeight - el.clientHeight)
        )).toBe(0);
        await expect(warning).toHaveText(catalog.panel_skippedOne.message.replace(/\$COUNT\$/i, '1'));
        await panel.evaluate(() => document.fonts.ready);
        await expectFit();
        await expect(feedback).toBeInViewport({ratio: 1});
        await main.locator('.sidebar-all').press('Enter');
        await expect(main.getByRole('button', {name: catalog.panel_openTabs.message})).toBeFocused();
        await expectFit();
        await expect(warning).toBeInViewport({ratio: 1});
        await expect(feedback).toBeInViewport({ratio: 1});
        await panel.close();
      });
    }
  });

  test(`localized panel and Settings fit narrow screens: ${batch.join(', ')}`, async ({extension}, testInfo) => {
    for (const locale of batch) {
      const catalog = catalogs[locale];
      await extension.worker.evaluate(interfaceLanguage => chrome.storage.local.set({interfaceLanguage}), locale);
      const panel = await extension.context.newPage();
      await panel.setViewportSize({width: 290, height: 680});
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
      const settings = await extension.context.newPage();
      await settings.setViewportSize({width: 360, height: 900});
      await settings.goto(extension.url('options'));
      await expect(settings.getByRole('heading', {name: catalog.ui_settings.message, level: 1, exact: true})).toBeVisible();
      const language = settings.getByRole('combobox', {name: catalog.settings_interfaceLanguage.message});
      await expect(language).toHaveValue(locale);
      const sharing = settings.getByRole('checkbox', {name: catalog.settings_shareUsageStatistics.message, exact: true});
      await expect(sharing).toHaveAccessibleDescription(catalog.settings_shareUsageStatisticsHelp.message);
      await settings.getByRole('button', {name: catalog.settings_addEngines.message, exact: true}).click();
      await expect(settings.locator('[data-engine="claude"] input[type="checkbox"]')).toHaveAccessibleDescription(catalog.settings_signInToEnable.message);
      await expect(language).toHaveAccessibleDescription(catalog.settings_interfaceLanguageHelp.message);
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
  await extension.worker.evaluate(() => chrome.storage.local.set({
    interfaceLanguage: 'ar',
    feedbackPromptState: {successfulSearches: 3}
  }));
  const panel = await extension.context.newPage();
  await panel.setViewportSize({width: 290, height: 680});
  await panel.goto(extension.url('sidepanel'));
  const stars = panel.locator('.feedback-star');
  await expect(stars).toHaveCount(5);
  await expect(panel.locator('.feedback-card')).not.toHaveAttribute('inert', '');
  expect((await stars.nth(0).boundingBox()).x).toBeGreaterThan((await stars.nth(4).boundingBox()).x);
  await expect(panel.locator('#feedback-question')).toHaveText(catalogs.ar.feedback_question.message);
  await stars.nth(2).focus();
  await expect(stars.nth(2)).toBeFocused();
  await stars.nth(2).press('ArrowLeft');
  await expect(stars.nth(3)).toBeFocused();
  await stars.nth(3).press('Home');
  await expect(stars.nth(0)).toBeFocused();
  await expectNoHorizontalOverflow(panel);
  await panel.screenshot({path: testInfo.outputPath('ar-rating.png')});
});

test('choosing a language updates open pages and right-click commands and survives restart', async ({extension}) => {
  const panel = await extension.openPanel();
  await panel.locator('input[type=file]').setInputFiles({name: 'keep-this.png', mimeType: 'image/png', buffer: imageBytes});
  await expect(panel.getByRole('heading', {name: 'keep-this.png'})).toBeVisible();
  const settings = await extension.context.newPage();
  await settings.goto(extension.url('options'));
  const picker = settings.locator('#setting-interfaceLanguage');
  await expect(picker).toHaveValue('auto');
  await expect(picker.locator('option')).toHaveCount(53);

  await extension.worker.evaluate(() => {
    self.localizedMenuTitles = {};
    const apis = new Set([chrome.contextMenus, globalThis.browser?.contextMenus].filter(Boolean));
    for (const api of apis) {
      const create = api.create.bind(api);
      api.create = function (item, callback) {
        self.localizedMenuTitles[item.id] = item.title;
        return create(item, callback);
      };
    }
    self.localizedNotification = '';
    const notificationAPIs = new Set([chrome.notifications, globalThis.browser?.notifications].filter(Boolean));
    for (const api of notificationAPIs) {
      const create = api.create.bind(api);
      api.create = function (id, options, callback) {
        self.localizedNotification = options.message;
        return callback ? create(id, options, callback) : create(id, options);
      };
    }
  });

  await picker.selectOption('ar');
  await expect(settings.getByRole('heading', {name: catalogs.ar.ui_settings.message, level: 1})).toBeVisible();
  await expect(settings.getByRole('status').first()).toHaveText(catalogs.ar.settings_saved.message);
  await expect(settings.locator('html')).toHaveAttribute('lang', 'ar');
  await expect(panel.locator('html')).toHaveAttribute('dir', 'rtl');
  await expect(panel.getByRole('heading', {name: 'keep-this.png'})).toBeVisible();
  await expect(panel.getByRole('button', {name: catalogs.ar.panel_searchImage.message, exact: true})).toBeEnabled();
  await expect.poll(() => extension.worker.evaluate(() => Object.values(self.localizedMenuTitles))).toContain(catalogs.ar.menuItemTitle_viewImage.message);

  await settings.evaluate(() => chrome.runtime.sendMessage({id: 'notification', engine: 'sogou', messageId: 'error_sogouImageLink'}));
  await expect.poll(() => extension.worker.evaluate(() => self.localizedNotification)).toBe(catalogs.ar.error_sogouImageLink.message);

  await extension.restart();
  const reopened = await extension.context.newPage();
  await reopened.goto(extension.url('options'));
  await expect(reopened.getByRole('combobox', {name: catalogs.ar.settings_interfaceLanguage.message})).toHaveValue('ar');

  const followsBrowser = await localizedPage(extension, 'fr', {width: 640, height: 900});
  await followsBrowser.goto(extension.url('options'));
  await followsBrowser.locator('#setting-interfaceLanguage').selectOption('auto');
  await expect(followsBrowser.getByRole('heading', {name: catalogs.fr.ui_settings.message, level: 1})).toBeVisible();
  await expect(followsBrowser.getByRole('checkbox', {name: catalogs.fr.settings_shareUsageStatistics.message})).toHaveAccessibleDescription(catalogs.fr.settings_shareUsageStatisticsHelp.message);
  await expect(followsBrowser.locator('html')).toHaveAttribute('dir', 'ltr');
  await expect.poll(() => extension.readOptions('interfaceLanguage')).toEqual({interfaceLanguage: 'auto'});
});

test('localized webpage capture completes without an overlay transition', async ({extension}) => {
  await extension.worker.evaluate(() => chrome.storage.local.set({interfaceLanguage: 'pl'}));
  const source = await extension.context.newPage();
  await source.goto(fixtureOrigin);
  const panel = await extension.context.newPage();
  await panel.goto(extension.url('sidepanel'));
  await expect(panel.getByRole('heading', {name: catalogs.pl.panel_findMatches.message})).toBeVisible();
  await source.bringToFront();
  const frameOpened = source.waitForEvent('framenavigated', {
    predicate: frame => frame.url().startsWith(extension.url('capture'))
  });
  const capture = panel.getByRole('button', {name: catalogs.pl.panel_captureArea.message, exact: true});
  await capture.evaluate(button => button.click());
  const frame = await frameOpened;
  const useCapture = frame.getByRole('button', {name: catalogs.pl.buttonLabel_useCapture.message});
  await expect(useCapture).toBeDisabled();
  await expect(frame.locator('html')).toHaveAttribute('lang', 'pl');
  await frame.addStyleTag({content: '.canvas-wrap { transition: none !important; }'});

  const filename = `${catalogs.pl.panel_pageCapture.message}.png`;
  const preview = panel.getByRole('heading', {name: filename});
  async function completeCapture() {
    await selectCaptureArea(source, frame);
    await useCapture.click();
    await expect(preview).toBeVisible();
    await expect.poll(() => panel.locator('.preview-image').evaluate(image => {
      if (!image.naturalWidth) return null;
      const context = new OffscreenCanvas(1, 1).getContext('2d');
      context.drawImage(image, 0, 0, 1, 1);
      return [...context.getImageData(0, 0, 1, 1).data];
    })).toEqual([0, 128, 0, 255]);
  }

  await completeCapture();
  await panel.getByRole('button', {name: catalogs.pl.panel_newSearch.message}).evaluate(button => button.click());
  await expect(preview).toHaveCount(0);
  await capture.evaluate(button => button.click());
  await expect(useCapture).toBeDisabled();
  await completeCapture();
});
