import {readdir} from 'node:fs/promises';
import path from 'node:path';
import {expect, extensionPath, imageUrl, test} from './extension.js';
import {aiChatUrls} from '../../src/utils/aiProviders.js';
import packageInfo from '../../package.json' with {type: 'json'};

const releaseNames = [
  'Google Lens',
  'Bing',
  'Yandex',
  'TinEye',
  'Baidu',
  'Sogou',
  'Pinterest',
  'SauceNAO',
  'SHEIN',
  'Wildberries',
  'ChatGPT',
  'Gemini',
  'Claude',
  'Perplexity'
];
const releaseIds = [
  'googleLens',
  'bing',
  'yandex',
  'tineye',
  'baidu',
  'sogou',
  'pinterest',
  'saucenao',
  'shein',
  'wildberries',
  'chatgpt',
  'gemini',
  'claude',
  'perplexity'
];

async function previewLink(panel) {
  await panel.getByRole('textbox', {name: 'Image link'}).fill(imageUrl);
  await panel.getByRole('button', {name: 'Preview image'}).click();
  return panel.locator('#engine-selector-button');
}

async function individualMenuItems(extension) {
  const {menuItems} = await extension.readOptions('menuItems');
  return (menuItems ?? []).filter(
    id =>
      id.startsWith('search_') &&
      id.endsWith('_1') &&
      id !== 'search_allEngines_1'
  );
}

test('Chrome release selects four default engines for the first search and offers all fourteen', async ({
  extension
}, testInfo) => {
  const settings = await extension.context.newPage();
  await settings.goto(extension.url('options'));
  await expect(settings.locator('.engine-toggle span')).toHaveText(
    releaseNames.slice(0, 4)
  );
  await expect(settings.locator('.engine-toggle input:checked')).toHaveCount(4);
  await settings.screenshot({
    path: testInfo.outputPath('release-engine-settings.png')
  });
  await settings.getByRole('button', {name: 'More search engines'}).click();
  await expect(settings.locator('.engine-toggle span')).toHaveText(
    releaseNames
  );
  await expect(settings.locator('.engine-toggle input:checked')).toHaveCount(4);
  const aiEngines = releaseIds.slice(-4);
  for (const [index, engine] of aiEngines.entries()) {
    const row = settings.locator(`[data-engine="${engine}"]`);
    const name = releaseNames.at(index - aiEngines.length);
    const checkbox = row.getByRole('checkbox', {name: `${name} Beta`, exact: true});
    await expect(checkbox).not.toBeChecked();
    if (engine !== 'chatgpt') {
      await expect(checkbox).toHaveAccessibleDescription('Sign in to enable');
    }
    await expect(row.getByText('Beta', {exact: true})).toBeVisible();
  }
  const chatGPTToggle = settings.getByRole('checkbox', {name: 'ChatGPT Beta', exact: true});
  await settings
    .getByRole('searchbox', {name: 'Filter search engines'})
    .fill('Taobao');
  await expect(
    settings.getByText('No engines match this filter.')
  ).toBeVisible();

  const panel = await extension.openPanel({width: 290, height: 420});
  await expect(panel.getByRole('button', {name: 'Choose file', exact: true})).toBeFocused();
  const engineButton = await previewLink(panel);
  await expect(engineButton).toContainText('Google Lens');
  await expect(engineButton).toHaveAccessibleName(/Google Lens.*Bing.*Yandex.*TinEye/);
  await engineButton.click();
  const dialog = panel.getByRole('dialog');
  await expect(dialog.locator('.engine-name')).toHaveText(
    releaseNames.slice(0, 4)
  );
  for (const name of releaseNames.slice(0, 4)) {
    await expect(dialog.getByRole('checkbox', {name, exact: true})).toBeChecked();
  }
  await expect(dialog.getByRole('checkbox', {name: 'All enabled engines'})).toBeChecked();
  await expect(dialog.getByRole('button', {name: /^Done/})).toBeInViewport();
  await panel.screenshot({
    path: testInfo.outputPath('release-engine-picker.png')
  });
  await dialog.getByRole('button', {name: /^Done/}).click();
  await panel.getByRole('button', {name: 'Search by image', exact: true}).click();
  await expect(panel.getByText('Opened 4 search tabs in a group.')).toBeVisible();

  await expect
    .poll(() => individualMenuItems(extension))
    .toEqual(releaseIds.slice(0, 4).map(id => `search_${id}_1`));
  const menuItemExists = id =>
    extension.worker.evaluate(
      id =>
        new Promise(resolve => {
          chrome.contextMenus.update(id, {enabled: true}, () => {
            resolve(!chrome.runtime.lastError);
          });
        }),
      id
    );
  await expect.poll(() => menuItemExists('search_wildberries_1')).toBe(false);
  for (const engine of aiEngines) {
    expect(await menuItemExists(`search_${engine}_1`)).toBe(false);
  }
  expect(await menuItemExists('search_taobao_1')).toBe(false);

  await settings.getByRole('button', {name: 'Clear filter'}).click();
  await settings
    .getByRole('checkbox', {name: 'Wildberries', exact: true})
    .check();
  await engineButton.click();
  await expect(dialog.locator('.engine-name')).toHaveText([
    ...releaseNames.slice(0, 4),
    'Wildberries'
  ]);
  await expect.poll(() => menuItemExists('search_wildberries_1')).toBe(true);
  const bundles = await readdir(path.join(extensionPath, 'src/engines'), {
    withFileTypes: true
  });
  expect(
    bundles.filter(entry => entry.isDirectory()).map(entry => entry.name)
  ).toEqual(expect.arrayContaining(['bing', 'sogou', 'wildberries', ...aiEngines]));
  expect(
    bundles
      .filter(entry => entry.isDirectory() && entry.name !== 'css')
      .every(entry => releaseIds.includes(entry.name))
  ).toBe(true);

  await chatGPTToggle.check();
  const chatGPTChoice = dialog.getByRole('checkbox', {
    name: 'ChatGPT Beta',
    exact: true
  });
  await expect(chatGPTChoice).toBeChecked();
  await expect(dialog.locator('.ui-beta-badge')).toHaveText('Beta');
  await expect(dialog.locator('.engine-name').last()).toHaveText('ChatGPT');
  await expect(dialog.locator('.ui-beta-badge')).toBeInViewport();
  await panel.screenshot({
    path: testInfo.outputPath('release-engine-picker-chatgpt-beta.png')
  });
  await expect.poll(() => menuItemExists('search_chatgpt_1')).toBe(true);

  for (const [index, engine] of aiEngines.slice(1).entries()) {
    const name = releaseNames.at(index - 3);
    const account = {
      claude: '<button data-testid="user-menu-button">Account</button>',
      gemini: '<a href="https://accounts.google.com/SignOutOptions">Account</a>',
      perplexity: '<aside data-sidebar-session-row><button aria-label="Profile avatar">Account</button></aside>'
    }[engine];
    await extension.context.route(aiChatUrls[engine], route =>
      route.fulfill({contentType: 'text/html', body: '<textarea aria-label="Ask"></textarea>'})
    );
    const toggle = settings.locator(`[data-engine="${engine}"] input`);
    const opened = extension.context.waitForEvent('page');
    await toggle.click();
    const provider = await opened;
    await expect(provider.getByLabel('Ask')).toBeVisible();
    await expect(toggle).not.toBeChecked();
    expect(await menuItemExists(`search_${engine}_1`)).toBe(false);
    await expect(dialog.getByRole('checkbox', {name: `${name} Beta`, exact: true})).toHaveCount(0);
    await provider.evaluate(html => document.body.insertAdjacentHTML('beforeend', html), account);
    await expect(toggle).toBeChecked();
    await expect(toggle).toHaveAccessibleName(`${name} Beta`);
    await expect(dialog.getByRole('checkbox', {name: `${name} Beta`, exact: true})).toBeChecked();
    await expect.poll(() => menuItemExists(`search_${engine}_1`)).toBe(true);
  }

  await extension.restart();
  const {disabledEngines} = await extension.readOptions('disabledEngines');
  for (const engine of aiEngines) expect(disabledEngines).not.toContain(engine);
});

test('closing a sign-in tab leaves the engine off even when a guest composer is available', async ({extension}) => {
  const settings = await extension.context.newPage();
  await settings.setViewportSize({width: 320, height: 640});
  await settings.goto(extension.url('options'));
  await settings.getByRole('button', {name: 'More search engines'}).click();
  await extension.context.route(aiChatUrls.perplexity, route => route.fulfill({
    contentType: 'text/html',
    body: '<button data-testid="sign-in-button" onclick="this.textContent += 1">Sign In</button><button aria-label="Profile avatar">Account</button><textarea></textarea>'
  }));
  const toggle = settings.locator('[data-engine="perplexity"] input');
  const opening = extension.context.waitForEvent('page');
  await toggle.click();
  const login = await opening;
  await expect(login.getByRole('button', {name: 'Sign In1', exact: true})).toBeVisible();
  await expect(toggle).toHaveAccessibleDescription('Finish signing in on the Perplexity tab.');
  const nameLines = await settings.locator('#engine-label-perplexity').evaluate(label => {
    const range = document.createRange();
    range.selectNodeContents(label);
    return new Set([...range.getClientRects()].map(rect => rect.top)).size;
  });
  expect(nameLines).toBe(1);
  await toggle.click();
  expect(extension.context.pages().filter(page => page.url() === aiChatUrls.perplexity)).toEqual([login]);
  await login.close();
  await expect(toggle).toHaveAttribute('aria-busy', 'false');
  await expect(toggle).not.toBeChecked();
  await expect(toggle).toHaveAccessibleDescription(/Sign-in didn’t finish/);
  expect((await extension.readOptions('disabledEngines')).disabledEngines).toContain('perplexity');
  const retry = extension.context.waitForEvent('page');
  await toggle.press('Space');
  await expect((await retry).getByRole('button', {name: 'Sign In1'})).toBeVisible();
});

test('upgrading requires fresh activation of previously enabled gated engines', async ({extension}) => {
  await extension.worker.evaluate(() => chrome.storage.local.set({
    storageVersion: '20261205000000_add_ai_chat_engines',
    disabledEngines: ['tineye']
  }));
  await extension.restart();
  await expect.poll(async () => (await extension.readOptions('disabledEngines')).disabledEngines.sort())
    .toEqual(['claude', 'gemini', 'perplexity', 'tineye']);
});

test('Settings opens sign-in when Gemini renders its sign-in button after its guest banner', async ({extension}) => {
  const settings = await extension.context.newPage();
  await settings.goto(extension.url('options'));
  await settings.getByRole('button', {name: 'More search engines'}).click();
  await extension.context.route(aiChatUrls.gemini, route => route.fulfill({
    contentType: 'text/html',
    body: `<p data-test-id="sign-out-banner">Sign in to Gemini</p>
      <script>
        setTimeout(() => {
          const button = document.createElement('button');
          button.dataset.testId = 'sign-in-button';
          button.textContent = 'Sign in';
          button.onclick = () => {
            document.body.innerHTML = '<a href="https://accounts.google.com/SignOutOptions">Account</a>';
          };
          document.body.append(button);
        }, 1700);
      </script>`
  }));
  const checkbox = settings.getByRole('checkbox', {name: 'Gemini Beta', exact: true});
  const opened = extension.context.waitForEvent('page');
  await checkbox.press('Space');
  const provider = await opened;
  await expect(provider.getByRole('link', {name: 'Account'})).toBeVisible();
  await expect(checkbox).toBeChecked();
});

test('Chrome release preserves saved preferences and falls back from a deferred selection', async ({
  extension
}) => {
  const engines = ['taobao', 'yandex', 'googleLens', 'kagi', 'bing'];
  const disabledEngines = ['kagi', 'yandex'];
  const sidebarEngineSelection = {mode: 'custom', engines: ['taobao']};
  const preferences = {
    appTheme: 'dark',
    searchModeAction: 'url',
    tabInBackgound: true,
    imgFullParse: false,
    detectAltImageDimension: false
  };
  await extension.worker.evaluate(saved => chrome.storage.local.set(saved), {
    appVersion: '1.2.0',
    engines,
    disabledEngines,
    sidebarEngineSelection,
    ...preferences
  });
  await extension.restart();
  await expect.poll(() => extension.readOptions('appVersion')).toEqual({appVersion: packageInfo.version});
  expect(await extension.readOptions(Object.keys(preferences))).toEqual(preferences);

  const panel = await extension.openPanel();
  const engineButton = await previewLink(panel);
  await expect(engineButton).toContainText('Google Lens');
  await expect
    .poll(() => individualMenuItems(extension))
    .toEqual(['search_googleLens_1', 'search_bing_1']);
  const settings = await extension.context.newPage();
  await settings.goto(extension.url('options'));
  await settings.getByRole('button', {name: 'More search engines'}).click();
  await expect(settings.locator('.engine-toggle span')).toHaveText([
    'Yandex',
    'Google Lens',
    'Bing'
  ]);
  await expect(
    settings.getByRole('checkbox', {name: 'Yandex', exact: true})
  ).not.toBeChecked();
  await settings.getByRole('button', {name: 'Move Bing up'}).click();

  await expect
    .poll(() =>
      extension.readOptions([
        'engines',
        'disabledEngines',
        'sidebarEngineSelection'
      ])
    )
    .toEqual({
      engines: ['taobao', 'yandex', 'bing', 'kagi', 'googleLens'],
      disabledEngines,
      sidebarEngineSelection
    });
  await expect
    .poll(() => individualMenuItems(extension))
    .toEqual(['search_bing_1', 'search_googleLens_1']);
  await expect(engineButton).toContainText('Google Lens');

  const rejected = await panel.evaluate(
    async imageUrl =>
      chrome.runtime.sendMessage({
        id: 'panelSearchSubmit',
        selectedEngines: ['taobao'],
        sourceTabId: (await chrome.tabs.getCurrent()).id,
        searchModeOverride: 'url',
        imageUrl
      }),
    imageUrl
  );
  expect(rejected).toMatchObject({accepted: false, openedCount: 0});
});
