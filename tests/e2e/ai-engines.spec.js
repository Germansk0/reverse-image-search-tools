import {readFile} from 'node:fs/promises';
import {interfaceLanguages} from '../../src/utils/localization.js';
import {collectProviderNotices, expect, fixtureOrigin, imageBytes, imageUrl, observeUmami, test} from './extension.js';
import {aiChatUrls} from '../../src/utils/aiProviders.js';
import {prompt} from '../../src/engines/ai/prompt.js';
import de from '../../src/assets/locales/de/messages.json' with {type: 'json'};
import deChrome from '../../src/assets/locales/de/messages-chrome.json' with {type: 'json'};

const providers = {
  gemini: {
    composer:
      '<input-area-v2><rich-textarea><div role="textbox" class="ql-editor" contenteditable="true"></div></rich-textarea><button id="tools" aria-label="Upload &amp; tools" aria-expanded="false"></button><gem-icon-button class="send-button"><button id="send" disabled>Send</button></gem-icon-button></input-area-v2>',
    picker:
      '<images-files-uploader><input type="file" accept=".png,.jpg" hidden></images-files-uploader><uploader><input type="file" accept="image/*,video/*" hidden></uploader>',
    responsePath: '/app/image-search'
  },
  claude: {
    composer:
      '<form><div role="textbox" data-testid="chat-input" class="ProseMirror" contenteditable="true"></div><button id="tools" type="button" data-testid="add-menu-trigger" aria-expanded="false"></button><button type="button" id="send" data-testid="chat-input-send" disabled>Send</button></form>',
    picker: '<input type="file" multiple hidden>',
    responsePath: '/chat/image-search'
  },
  perplexity: {
    composer:
      '<div data-composer="true"><div data-appearance="framed"><div data-framed-header></div><div class="bg-composer"><div class="group/composer-row"><div role="textbox" class="composer-editable" data-lexical-editor="true" contenteditable="true"></div><button id="search-mode" aria-label="Search" aria-pressed="false">Search</button><button id="send" type="button" aria-label="Submit" disabled>Submit</button></div></div></div></div>',
    picker: '<input type="file" accept=".pdf,.png,.jpeg,.jpg" hidden>',
    responsePath: '/session/image-search'
  }
};

function perplexityAccountButton(label = '') {
  return `<aside data-sidebar-session-row="true"><button type="button" ${label ? `aria-label="${label}"` : ''}><svg width="20" height="20"><use xlink:href="#pplx-icon-user-circle"></use></svg>${label ? '' : 'Sign In'}</button></aside>`;
}

function fixture(
  {composer, picker, responsePath},
  {
    requiresLogin = false,
    signedOut = false,
    uploadRestricted = false,
    restoredDraft = null,
    unfinished = false
  } = {}
) {
  return `<!doctype html>
  ${responsePath.startsWith('/chat/') ? '<button data-testid="user-menu-button">Account</button>' : ''}
  ${responsePath.startsWith('/app/') ? '<a href="https://accounts.google.com/SignOutOptions">Account</a>' : ''}
  ${responsePath.startsWith('/session/') ? perplexityAccountButton(signedOut ? '' : 'Profile avatar') : ''}
  <main>${composer}${picker}</main>
  <script>
    window.uploads = 0;
    window.messages = [];
    window.files = [];
    let editor = document.querySelector('[role=textbox]');
    const send = document.querySelector('#send');
    const tools = document.querySelector('#tools');
    const mode = document.querySelector('#search-mode');
    if (${unfinished}) {
      editor.textContent = 'Previous unsent text';
      for (const name of ['old.jpg', 'old.pdf']) {
        files.push(name);
        const chip = document.createElement('div');
        const remove = document.createElement('button');
        remove.type = 'button';
        if (mode) {
          chip.className = 'group/attachment';
          remove.title = 'Remove file';
        } else if (editor.dataset.testid === 'chat-input') {
          chip.dataset.testid = 'file-thumbnail';
          remove.setAttribute('aria-label', 'Remove ' + name);
        } else {
          chip.setAttribute('data-test-id', 'file-preview');
          remove.setAttribute('data-test-id', 'remove-file');
        }
        chip.append(name, remove);
        editor.before(chip);
        remove.onclick = () => setTimeout(() => {
          files.splice(files.indexOf(name), 1);
          chip.remove();
        }, 120);
      }
    }
    if (mode) {
      mode.onclick = () => mode.setAttribute('aria-pressed', 'true');
      editor.addEventListener('input', function deferPrompt() {
        if (!editor.innerText.trim()) return;
        editor.removeEventListener('input', deferPrompt);
        // The signed-in Lexical editor commits programmatic text on a later turn.
        const joined = editor.innerText.replace(/\\n+/g, '');
        editor.textContent = '';
        setTimeout(() => { editor.textContent = ${JSON.stringify(restoredDraft)} ?? joined; }, 350);
      });
    }
    if (tools) tools.onclick = () => {
      const wasOpen = tools.getAttribute('aria-expanded') === 'true';
      tools.setAttribute('aria-expanded', String(!wasOpen));
      if (tools.dataset.testid === 'add-menu-trigger' && !wasOpen) {
        const item = document.createElement('button');
        item.dataset.testid = 'web-search';
        item.setAttribute('role', 'menuitemcheckbox');
        item.setAttribute('aria-checked', 'false');
        item.textContent = 'Web search';
        item.onclick = () => {
          document.body.dataset.webSearch = 'enabled';
          item.remove();
          tools.setAttribute('aria-expanded', 'false');
        };
        document.body.append(item);
      }
    };
    document.querySelector('input[type=file]').onchange = async event => {
      uploads += 1;
      if (${requiresLogin}) {
        editor.insertAdjacentHTML('beforebegin', '<div role="dialog"><input type="email"></div>');
        return;
      }
      if (${uploadRestricted}) {
        setTimeout(() => {
          editor.insertAdjacentHTML('beforebegin', '<div role="dialog" aria-label="Upgrade for additional document analysis"><button data-testid="upgrade-to-pro-button">Get Pro</button></div>');
          send.disabled = false;
        }, 500);
        return;
      }
      const file = event.target.files[0];
      files.push(file.name);
      const preview = new Image(40, 40);
      const progress = document.createElement('progress');
      const header = document.querySelector('[data-framed-header]');
      if (editor.dataset.testid === 'chat-input') {
        const thumbnail = document.createElement('div');
        thumbnail.dataset.testid = 'file-thumbnail';
        thumbnail.textContent = file.name;
        preview.src = URL.createObjectURL(file);
        thumbnail.append(preview, progress);
        editor.before(thumbnail);
        // Claude reconciles its rich-text editor after the file is accepted.
        const replacement = editor.cloneNode(false);
        editor.replaceWith(replacement);
        editor = replacement;
      } else if (header) {
        const thumbnail = document.createElement('button');
        thumbnail.className = 'group/thumb';
        thumbnail.setAttribute('aria-label', file.name);
        preview.alt = '';
        preview.src = '/uploaded-preview.png';
        thumbnail.append(preview);
        header.append(thumbnail, progress);
      } else {
        preview.alt = file.name;
        preview.src = URL.createObjectURL(file);
        editor.before(preview, progress);
      }
      document.body.dataset.bytes = [...new Uint8Array(await file.arrayBuffer())].join(',');
    };
    send.onclick = () => {
      messages.push({
        files: files.slice(),
        prompt: editor.innerText.trim(),
        uploading: !!document.querySelector('progress'),
        webSearch: document.body.dataset.webSearch || mode?.getAttribute('aria-pressed')
      });
      editor.textContent = '';
      history.pushState(null, '', ${JSON.stringify(responsePath)});
    };
  </script>`;
}

async function selectEngine(extension, ...engines) {
  await extension.worker.evaluate(async engines => {
    const {disabledEngines} = await chrome.storage.local.get('disabledEngines');
    await chrome.storage.local.set({
      disabledEngines: disabledEngines.filter(id => !engines.includes(id)),
      sidebarEngineSelection: {mode: 'custom', engines}
    });
  }, engines);
}

test('an expired AI session keeps the preview alongside an ordinary result and confirms recovery', async ({
  extension
}) => {
  await selectEngine(extension, 'claude', 'tineye');
  let guest = true;
  await extension.context.route(aiChatUrls.claude, route =>
    route.fulfill({
      contentType: 'text/html',
      body: guest ? '<button id="google">Sign in</button>' : fixture(providers.claude)
    })
  );
  const panel = await extension.openPanel();
  await panel.locator('input[type="file"]').setInputFiles({
    name: 'fixture.png', mimeType: 'image/png', buffer: imageBytes
  });
  const preview = panel.getByRole('img', {name: 'Preview: fixture.png'});
  const image = await preview.getAttribute('src');
  await panel.getByRole('button', {name: 'Search by image'}).press('Enter');
  await expect(panel.locator('.ai-recovery li')).toHaveCount(1);
  const tinEye = extension.context.pages().find(page => page.url().startsWith('https://www.tineye.com'));
  await expect.poll(() => tinEye.locator('#upload-box').evaluate(async input =>
    input.files[0] && [...new Uint8Array(await input.files[0].arrayBuffer())]
  )).toEqual([...imageBytes]);
  const signedOut = extension.context.pages().find(page => page.url() === aiChatUrls.claude);
  await signedOut.bringToFront();
  guest = false;
  const opened = extension.context.waitForEvent('page');
  await panel.getByRole('button', {name: 'Retry · Claude'}).click();
  const result = await opened;
  await expect(result.locator('body')).toHaveAttribute('data-bytes', [...imageBytes].join(','));
  await result.evaluate(() => {
    document.querySelector('progress').remove();
    document.querySelector('#send').disabled = false;
  });
  await expect(result).toHaveURL('https://claude.ai/chat/image-search');
  await expect(panel.getByText('Search sent to Claude.')).toBeVisible();
  await expect(preview).toHaveAttribute('src', image);
  await expect(panel.locator('.ai-recovery')).toHaveCount(0);
  expect(extension.context.pages().filter(page => page.url().startsWith('https://www.tineye.com'))).toEqual([tinEye]);
});

test('right-click sign-in tells the user to repeat the image command after signing in', async ({extension}) => {
  test.slow(); // Two provider handoffs and a browser restart.
  const handoff = expect.configure({timeout: 15000});
  await selectEngine(extension, 'claude');
  await extension.worker.evaluate(() => chrome.storage.local.set({
    searchModeContextMenu: 'selectUrl', imgFullParse: false, detectAltImageDimension: false
  }));
  await extension.restart();
  const notices = await collectProviderNotices(extension);
  let guest = true;
  await extension.context.route(aiChatUrls.claude, route =>
    route.fulfill({
      contentType: 'text/html',
      body: guest ? '<button id="google">Sign in</button>' : fixture(providers.claude)
    })
  );
  const source = await extension.context.newPage();
  await source.goto(fixtureOrigin);
  await expect.poll(() => extension.readOptions('menuItems')).toMatchObject({
    menuItems: expect.arrayContaining(['search_claude_1'])
  });
  await source.getByRole('img', {name: 'Fixture image'}).click({button: 'right'});
  await source.keyboard.press('Escape');
  const search = () => extension.worker.evaluate(async ({pageUrl, imageUrl}) => {
    const [tab] = await chrome.tabs.query({url: pageUrl});
    chrome.contextMenus.onClicked.dispatch({
      menuItemId: 'search_claude_1', mediaType: 'image', srcUrl: imageUrl, pageUrl, frameId: 0
    }, tab);
  }, {pageUrl: source.url(), imageUrl});
  const opened = extension.context.waitForEvent('page');
  await search();
  const signIn = await opened;
  await expect(signIn.getByRole('button', {name: 'Sign in'})).toBeVisible();
  await handoff.poll(notices).toContain('Sign in to Claude in its tab, then right-click the image and search with Claude again.');
  guest = false;
  const retry = extension.context.waitForEvent('page');
  await search();
  const result = await retry;
  await handoff(result.locator('body')).toHaveAttribute('data-bytes', [...imageBytes].join(','));
  await result.evaluate(() => {
    document.querySelector('progress').remove();
    document.querySelector('#send').disabled = false;
  });
  await expect(result).toHaveURL('https://claude.ai/chat/image-search');
  expect(await result.evaluate(() => messages.length)).toBe(1);
});

test('retry instructions name the visible action in every interface language', async ({extension}, testInfo) => {
  test.setTimeout(120000);
  await selectEngine(extension, 'perplexity');
  await extension.context.route(aiChatUrls.perplexity, route =>
    route.fulfill({contentType: 'text/html', body: fixture(providers.perplexity, {signedOut: true})})
  );
  const panel = await extension.openPanel({width: 320, height: 540});
  await panel.locator('input[type=file]').setInputFiles({name: 'fixture.png', mimeType: 'image/png', buffer: imageBytes});
  await panel.getByRole('button', {name: 'Search by image', exact: true}).click();
  const action = panel.locator('.ai-recovery button[data-engine="perplexity"]');
  await expect(action).toBeVisible();
  if (await action.getAttribute('aria-label') === 'Open Perplexity') await action.click();
  const hint = panel.locator('#ai-recovery-hint');
  await expect(hint).toBeVisible();
  for (const {value: locale} of interfaceLanguages) {
    const root = new URL(`../../src/assets/locales/${locale}/`, import.meta.url);
    const shared = JSON.parse(await readFile(new URL('messages.json', root)));
    const chrome = JSON.parse(await readFile(new URL('messages-chrome.json', root)));
    const label = shared.ui_retry.message;
    const instruction = chrome.panel_aiSignInHint.message.replace('$ACTION$', label);
    await extension.worker.evaluate(interfaceLanguage => chrome.storage.local.set({interfaceLanguage}), locale);
    await expect(panel.locator('#ai-recovery-title')).toHaveText(chrome.panel_aiSignInHeading.message);
    await expect(action).toHaveText(label);
    await expect(action).toHaveAccessibleName(`${label} · Perplexity`);
    await expect(action).toHaveAccessibleDescription(instruction);
    await expect(hint).toBeVisible();
    expect(await panel.evaluate(() => document.documentElement.scrollWidth), locale).toBe(320);
    if (['ar', 'ja', 'pl', 'ta', 'pt_BR', 'pt_PT'].includes(locale)) {
      await panel.screenshot({path: testInfo.outputPath(`retry-${locale}.png`)});
    }
  }
});

test('localized AI recovery fits a narrow panel and keeps its keyboard focus in both themes', async ({extension}, testInfo) => {
  await selectEngine(extension, 'perplexity');
  await extension.worker.evaluate(() => chrome.storage.local.set({tabInBackgound: true}));
  let guest = true;
  await extension.context.route(aiChatUrls.perplexity, route =>
    route.fulfill({
      contentType: 'text/html',
      body: fixture(providers.perplexity, {signedOut: guest})
    })
  );
  const panel = await extension.openPanel({width: 320, height: 540});
  const settings = await extension.context.newPage();
  await settings.goto(extension.url('options'));
  await settings.locator('#setting-interfaceLanguage').selectOption('de');
  for (const theme of ['light', 'dark']) {
    guest = true;
    await settings.locator('#setting-appTheme').selectOption(theme);
    await panel.bringToFront();
    await expect(panel.locator(`.theme-${theme}`)).toBeVisible();
    await panel.locator('input[type="file"]').setInputFiles({
      name: 'fixture.png', mimeType: 'image/png', buffer: imageBytes
    });
    await panel.getByRole('button', {name: de.panel_searchImage.message, exact: true}).press('Enter');
    await panel.bringToFront();
    const open = panel.getByRole('button', {name: deChrome.panel_aiOpenEngine.message.replace('$ENGINE$', 'Perplexity')});
    await expect(open).toBeVisible();
    await panel.locator('#engine-selector-button').focus();
    await panel.keyboard.press('Tab');
    await expect(open).toBeFocused();
    await panel.keyboard.press('Enter');
    const retry = panel.getByRole('button', {name: `${de.ui_retry.message} · Perplexity`});
    await expect(retry).toHaveAccessibleDescription(deChrome.panel_aiSignInHint.message.replace('$ACTION$', de.ui_retry.message));
    await expect(retry).toBeInViewport();
    expect(await panel.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
    await panel.screenshot({path: testInfo.outputPath(`ai-recovery-${theme}.png`)});
    guest = false;
    const opened = extension.context.waitForEvent('page');
    await retry.press('Enter');
    const result = await opened;
    await expect(result.locator('body')).toHaveAttribute('data-bytes', [...imageBytes].join(','));
    await result.evaluate(() => {
      document.querySelector('progress').remove();
      document.querySelector('#send').disabled = false;
    });
    const startOver = panel.getByRole('button', {name: de.panel_newSearch.message});
    await expect(startOver).toBeFocused();
    await startOver.press('Enter');
  }
});

test('the panel recovers Claude, Gemini and Perplexity independently', async ({
  extension
}) => {
  const requests = await observeUmami(extension);
  await selectEngine(extension, 'claude', 'gemini', 'perplexity');
  let geminiSignedIn = false;
  await extension.context.route(aiChatUrls.claude, route =>
    route.fulfill({
      contentType: 'text/html',
      body: '<button id="google">Sign in</button>'
    })
  );
  await extension.context.route(aiChatUrls.gemini, route =>
    route.fulfill({
      contentType: 'text/html',
      body: geminiSignedIn
        ? fixture(providers.gemini)
        : '<button data-test-id="sign-in-button">Sign in</button>'
    })
  );
  await extension.context.route(aiChatUrls.perplexity, route =>
    route.fulfill({
      contentType: 'text/html',
      body: fixture(providers.perplexity, {requiresLogin: true})
    })
  );
  const panel = await extension.openPanel({width: 320, height: 680});
  await panel.locator('input[type="file"]').setInputFiles({
    name: 'fixture.png',
    mimeType: 'image/png',
    buffer: imageBytes
  });
  await panel.getByRole('button', {name: 'Search by image'}).click();
  await expect(
    panel.getByRole('heading', {name: 'Sign in to search'})
  ).toBeVisible();
  await panel.bringToFront();
  const hint = panel.getByText('Sign in on this page, then choose “Retry” in the side panel.');
  for (const engine of ['Claude', 'Gemini', 'Perplexity']) {
    await expect(panel.getByRole('button', {name: `Open ${engine}`})).toBeVisible();
  }
  await expect(hint).toHaveCount(0);
  await expect(panel.getByText(/^Opened \d/)).toHaveCount(0);

  const tabCount = extension.context.pages().length;
  await panel.getByRole('button', {name: 'Open Claude'}).click();
  const retryClaude = panel.getByRole('button', {name: 'Retry · Claude'});
  await expect(retryClaude).toBeInViewport();
  await expect(retryClaude).toHaveAccessibleDescription('Sign in on this page, then choose “Retry” in the side panel.');
  await expect(hint).toBeVisible();
  await expect(panel.getByRole('button', {name: 'Open Perplexity'})).toBeVisible();
  expect(extension.context.pages()).toHaveLength(tabCount);

  const signedOutPerplexity = extension.context
    .pages()
    .find(tab => tab.url() === aiChatUrls.perplexity);
  await signedOutPerplexity.bringToFront();
  await expect(panel.getByRole('button', {name: 'Retry · Perplexity'})).toBeVisible();
  await expect(panel.getByRole('button', {name: 'Open Claude'})).toBeVisible();
  await panel.bringToFront();
  await expect(panel.getByRole('button', {name: 'Open Perplexity'})).toBeVisible();
  await expect(hint).toHaveCount(0);

  const signedOutGemini = extension.context
    .pages()
    .find(tab => tab.url() === aiChatUrls.gemini);
  await signedOutGemini.close();
  const opened = extension.context.waitForEvent('page');
  await panel.getByRole('button', {name: 'Open Gemini'}).click();
  await expect(await opened).toHaveURL(aiChatUrls.gemini);
  await expect(hint).toBeVisible();

  const premature = extension.context.waitForEvent('page');
  const retryGemini = panel.getByRole('button', {name: 'Retry · Gemini'});
  await retryGemini.click();
  const stillSignedOut = await premature;
  await expect(stillSignedOut).toHaveURL(aiChatUrls.gemini);
  await stillSignedOut.bringToFront();
  await expect(retryGemini).toBeEnabled();
  geminiSignedIn = true;
  const retried = extension.context.waitForEvent('page');
  await retryGemini.evaluate(button => {
    button.click();
    button.click();
  });
  const result = await retried;
  await expect(result.locator('body')).toHaveAttribute(
    'data-bytes',
    [...imageBytes].join(',')
  );
  await result.evaluate(() => {
    document.querySelector('progress').remove();
    document.querySelector('#send').disabled = false;
  });
  await expect(result).toHaveURL('https://gemini.google.com/app/image-search');
  await expect(panel.locator('.ai-recovery').getByText('Gemini')).toHaveCount(
    0
  );
  await expect(
    panel.getByRole('button', {name: 'Open Claude'})
  ).toBeVisible();
  await expect(
    panel.getByRole('button', {name: 'Open Perplexity'})
  ).toBeVisible();
  expect(await result.evaluate(() => messages.length)).toBe(1);
  const launchEvents = () =>
    requests
      .map(request => request.postDataJSON().payload)
      .filter(payload => payload.name === 'rist_extension_search')
      .map(payload => payload.data.engine);
  await expect
    .poll(launchEvents)
    .toEqual([
      expect.arrayContaining(['claude', 'gemini', 'perplexity']),
      ['gemini'],
      ['gemini']
    ]);
  await panel.getByRole('button', {name: 'New search'}).click();
  await expect(
    panel.getByRole('heading', {name: 'Sign in to search'})
  ).toHaveCount(0);
});

test('a multi-image retry sends only the image blocked by sign-in', async ({
  extension
}) => {
  const engine = 'claude';
  await selectEngine(extension, engine);
  let newChats = 0;
  await extension.context.route(aiChatUrls.claude, route => {
    newChats += 1;
    return newChats === 2
      ? route.fulfill({
          contentType: 'text/html',
          body: '<button id="google">Sign in</button>'
        })
      : route.fulfill({
          contentType: 'text/html',
          body: fixture(providers.claude)
        });
  });
  const secondImage = Buffer.concat([imageBytes, Buffer.from([1, 2, 3])]);
  const panel = await extension.openPanel();
  await panel.locator('input[type="file"]').setInputFiles([
    {name: 'first.png', mimeType: 'image/png', buffer: imageBytes},
    {name: 'second.png', mimeType: 'image/png', buffer: secondImage}
  ]);
  await panel.getByRole('button', {name: 'Search with 2 images'}).click();
  await expect(panel.getByRole('heading', {name: 'Sign in to search'})).toBeVisible();
  const [original] = await Promise.all(
    extension.context
      .pages()
      .filter(tab => tab.url() === aiChatUrls.claude)
      .map(async tab =>
        (await tab.locator('[role="textbox"]').count()) ? tab : null
      )
  ).then(pages => pages.filter(Boolean));
  await expect(original.locator('body')).toHaveAttribute(
    'data-bytes',
    [...imageBytes].join(',')
  );
  await original.evaluate(() => {
    document.querySelector('progress').remove();
    document.querySelector('#send').disabled = false;
  });
  await expect(original).toHaveURL('https://claude.ai/chat/image-search');
  const blocked = extension.context.pages().find(tab => tab.url() === aiChatUrls.claude);
  await blocked.bringToFront();
  const retried = extension.context.waitForEvent('page');
  await panel.getByRole('button', {name: 'Retry · Claude'}).click();
  const result = await retried;
  await expect(result.locator('body')).toHaveAttribute(
    'data-bytes',
    [...secondImage].join(',')
  );
  await result.evaluate(() => {
    document.querySelector('progress').remove();
    document.querySelector('#send').disabled = false;
  });
  await expect(result).toHaveURL('https://claude.ai/chat/image-search');
  await expect(
    panel.getByRole('heading', {name: 'Sign in to search'})
  ).toHaveCount(0);
  await expect.poll(async () => (await extension.readOptions('feedbackPromptState'))
    .feedbackPromptState?.successfulSearches).toBe(1);
  expect(newChats).toBe(3);
  expect(await original.evaluate(() => messages.length)).toBe(1);
  expect(await result.evaluate(() => messages.length)).toBe(1);
});

async function searchImage(extension, {upload = false} = {}) {
  const panel = await extension.openPanel();
  if (upload) {
    await panel.locator('input[type="file"]').setInputFiles({
      name: 'fixture.png',
      mimeType: 'image/png',
      buffer: imageBytes
    });
  } else {
    await panel.getByRole('textbox', {name: 'Image link'}).fill(imageUrl);
    await panel.getByRole('button', {name: 'Preview image'}).click();
  }
  const opened = extension.context.waitForEvent('page');
  await panel.getByRole('button', {name: 'Search by image'}).click();
  return opened;
}

for (const [engine, provider] of Object.entries(providers)) {
  test(`${engine} clears the restored draft and submits only the selected image and prompt in a regular chat`, async ({
    extension
  }) => {
    const requests = await observeUmami(extension);
    await selectEngine(extension, engine);
    const origin = new URL(aiChatUrls[engine]).origin;
    await extension.context.route(`${origin}/**`, route =>
      route.fulfill({
        contentType: 'text/html',
        body: fixture(provider, {unfinished: true})
      })
    );

    const result = await searchImage(extension, {upload: engine === 'claude'});
    const editor = result.getByRole('textbox');
    if (engine !== 'claude') {
      await expect(editor).toContainText('No exact match verified.');
    }
    await expect(result.locator('body')).toHaveAttribute(
      'data-bytes',
      [...imageBytes].join(',')
    );
    expect(await result.evaluate(() => uploads)).toBe(1);
    expect(result.url()).toBe(aiChatUrls[engine]);

    // Check both gates independently.
    await result.locator('#send').evaluate(button => {
      button.disabled = false;
    });
    await expect.poll(() => result.evaluate(() => messages.length)).toBe(0);
    await result.evaluate(() => {
      document.querySelector('#send').disabled = true;
      document.querySelector('progress').remove();
    });
    await expect(editor).toContainText('No exact match verified.');
    await expect.poll(() => result.evaluate(() => messages.length)).toBe(0);
    await result.locator('#send').evaluate(button => {
      button.disabled = false;
    });
    await expect(result).toHaveURL(origin + provider.responsePath);

    const messages = await result.evaluate(() => window.messages);
    expect(messages).toHaveLength(1);
    expect(messages[0].uploading).toBe(false);
    expect(messages[0].files).toEqual([
      expect.stringMatching(/^image-[\da-f-]+\.png$/)
    ]);
    expect(messages[0].prompt.replace(/\s+/g, ' ')).toBe(
      prompt.replace(/\s+/g, ' ')
    );
    if (engine === 'claude') expect(messages[0].webSearch).toBe('enabled');
    if (engine === 'perplexity') expect(messages[0].webSearch).toBe('true');

    await expect.poll(() => requests.length).toBe(1);
    expect(requests[0].postDataJSON().payload).toMatchObject({
      name: 'rist_extension_search',
      data: {engine: [engine], entry_point: 'side_panel'}
    });
  });
}

test('reloading or editing a provider draft cannot upload or send it again', async ({
  extension
}) => {
  const engine = 'gemini';
  await selectEngine(extension, engine);
  await extension.context.route(aiChatUrls[engine], route =>
    route.fulfill({contentType: 'text/html', body: fixture(providers[engine])})
  );
  const result = await searchImage(extension);
  const editor = result.getByRole('textbox');
  await expect(editor).toContainText('Search the web for the attached image.');
  await editor.press('End');
  await editor.pressSequentially('draft changed by the user');
  await result.evaluate(() => {
    document.querySelector('progress').remove();
    document.querySelector('#send').disabled = false;
  });
  await expect(editor).toContainText('draft changed by the user');
  expect(await result.evaluate(() => messages.length)).toBe(0);

  await result.reload();
  await expect(editor).toBeEmpty();
  expect(await result.evaluate(() => ({uploads, messages}))).toEqual({
    uploads: 0,
    messages: []
  });
});

function failureEvents(requests) {
  return requests
    .map(request => request.postDataJSON().payload)
    .filter(payload => payload.name === 'rist_extension_search_failed')
    .map(payload => payload.data);
}

test('Gemini reports an upload failure to Umami without sending the draft', async ({
  extension
}) => {
  const requests = await observeUmami(extension);
  const engine = 'gemini';
  await selectEngine(extension, engine);
  await extension.context.route(aiChatUrls[engine], route =>
    route.fulfill({contentType: 'text/html', body: fixture(providers[engine])})
  );

  const result = await searchImage(extension);
  await expect(result.getByRole('textbox')).toContainText('Search the web');
  await result.locator('progress').evaluate(progress => {
    progress.insertAdjacentHTML(
      'afterend',
      '<span data-upload-state="error">Upload failed</span>'
    );
    progress.remove();
    document.querySelector('#send').disabled = false;
  });
  await expect
    .poll(() => failureEvents(requests))
    .toEqual([expect.objectContaining({engine, stage: 'upload'})]);
  expect(await result.evaluate(() => messages)).toEqual([]);
});

test('Perplexity leaves the draft empty when uploading requires sign-in', async ({
  extension
}) => {
  const requests = await observeUmami(extension);
  const engine = 'perplexity';
  await selectEngine(extension, engine);
  await extension.context.route(aiChatUrls[engine], route =>
    route.fulfill({
      contentType: 'text/html',
      body: fixture(providers[engine], {requiresLogin: true})
    })
  );

  const result = await searchImage(extension);
  await expect(result).toHaveURL(aiChatUrls[engine], {timeout: 15000});
  await expect(result.getByRole('dialog')).toBeVisible({timeout: 15000});
  await expect(result.locator('[role="textbox"]')).toBeEmpty();
  expect(await result.evaluate(() => ({uploads, messages}))).toEqual({
    uploads: 1,
    messages: []
  });
  await expect
    .poll(() => failureEvents(requests))
    .toEqual([expect.objectContaining({engine, stage: 'access'})]);
});

test('Perplexity detects the guest sidebar before changing the draft or attaching the image', async ({
  extension
}) => {
  const requests = await observeUmami(extension);
  const engine = 'perplexity';
  await selectEngine(extension, engine);
  await extension.context.route(aiChatUrls[engine], route =>
    route.fulfill({
      contentType: 'text/html',
      body: fixture(providers[engine], {signedOut: true})
    })
  );
  const result = await searchImage(extension, {upload: true});
  const panel = extension.context
    .pages()
    .find(page => page.url() === extension.url('sidepanel'));
  await result.bringToFront();
  await expect(panel.getByRole('button', {name: 'Retry · Perplexity'})).toBeVisible();
  await expect(panel.getByText(/^Opened \d/)).toHaveCount(0);
  await expect(result.getByRole('textbox')).toBeEmpty();
  expect(await result.evaluate(() => ({uploads, messages}))).toEqual({
    uploads: 0,
    messages: []
  });
  expect((await extension.readOptions('feedbackPromptState')).feedbackPromptState).toBeUndefined();
  await expect.poll(() => failureEvents(requests)).toEqual([
    expect.objectContaining({engine, stage: 'access'})
  ]);
});

test('a late sign-in outcome cannot change a newly selected image', async ({
  extension
}) => {
  const requests = await observeUmami(extension);
  const engine = 'perplexity';
  await selectEngine(extension, engine);
  await extension.context.route(aiChatUrls[engine], route =>
    route.fulfill({contentType: 'text/html', body: fixture(providers[engine])})
  );
  const result = await searchImage(extension, {upload: true});
  await expect(result.locator('progress')).toBeAttached();
  const panel = extension.context
    .pages()
    .find(page => page.url() === extension.url('sidepanel'));
  await panel.getByRole('button', {name: 'New search'}).click();
  await panel.locator('input[type="file"]').setInputFiles({
    name: 'new-image.png',
    mimeType: 'image/png',
    buffer: imageBytes
  });
  await expect(
    panel.getByRole('heading', {name: 'new-image.png'})
  ).toBeVisible();
  await result.locator('main').evaluate(main => {
    main.insertAdjacentHTML(
      'beforeend',
      '<div role="dialog"><input type="email"></div>'
    );
  });
  await expect
    .poll(() => failureEvents(requests))
    .toEqual([expect.objectContaining({engine, stage: 'access'})]);
  await expect(
    panel.getByRole('heading', {name: 'Sign in to search'})
  ).toHaveCount(0);
  await expect(
    panel.getByRole('button', {name: 'Search by image'})
  ).toBeEnabled();
});

test('Perplexity replaces a late-restored draft before submitting', async ({
  extension
}) => {
  const engine = 'perplexity';
  await selectEngine(extension, engine);
  await extension.context.route(aiChatUrls[engine], route =>
    route.fulfill({
      contentType: 'text/html',
      body: fixture(providers[engine], {restoredDraft: 'A restored draft'})
    })
  );
  const result = await searchImage(extension);
  await result.locator('progress').waitFor({state: 'attached'});
  await result.evaluate(() => {
    document.querySelector('progress').remove();
    document.querySelector('#send').disabled = false;
  });
  await expect(result).toHaveURL(
    'https://www.perplexity.ai/session/image-search'
  );
  expect(await result.evaluate(() => messages.map(m => m.prompt))).toEqual([
    prompt.replace(/\s+/g, ' ')
  ]);
});

test('Perplexity reports its plan restriction and leaves the search unsent', async ({
  extension
}) => {
  const engine = 'perplexity';
  const requests = await observeUmami(extension);
  await selectEngine(extension, engine);
  await extension.worker.evaluate(() => {
    chrome.runtime.onMessage.addListener(request => {
      if (request.id === 'notification' && request.engine === 'perplexity') {
        self.uploadNotice = request.messageId;
      }
    });
  });
  await extension.context.route(aiChatUrls[engine], route =>
    route.fulfill({
      contentType: 'text/html',
      body: fixture(providers[engine], {uploadRestricted: true})
    })
  );
  const result = await searchImage(extension);
  await expect(result.getByRole('dialog')).toBeVisible();
  await expect
    .poll(() => extension.worker.evaluate(() => self.uploadNotice))
    .toBe('error_engineUploadRestricted');
  await expect
    .poll(() => failureEvents(requests))
    .toEqual([expect.objectContaining({engine, stage: 'upload'})]);
  expect(await result.evaluate(() => ({uploads, messages}))).toEqual({
    uploads: 1,
    messages: []
  });
});

test('Claude cancels if another image appears alongside the selected upload', async ({
  extension
}) => {
  const engine = 'claude';
  const requests = await observeUmami(extension);
  await selectEngine(extension, engine);
  await extension.context.route(aiChatUrls[engine], route =>
    route.fulfill({contentType: 'text/html', body: fixture(providers.claude)})
  );
  const result = await searchImage(extension, {upload: true});
  await result.locator('progress').evaluate(progress => {
    progress
      .closest('[data-testid="file-thumbnail"]')
      .insertAdjacentHTML(
        'afterend',
        '<div data-testid="file-thumbnail">different.png</div>'
      );
    progress.remove();
    document.querySelector('#send').disabled = false;
  });
  await expect
    .poll(() => failureEvents(requests))
    .toEqual([expect.objectContaining({engine, stage: 'upload'})]);
  expect(await result.evaluate(() => messages)).toEqual([]);
});

test('Claude login redirects never receive the image, including after returning to the new-chat URL', async ({
  extension
}) => {
  const requests = await observeUmami(extension);
  const engine = 'claude';
  await selectEngine(extension, engine);
  await extension.context.route(aiChatUrls[engine], route =>
    route.fulfill({status: 302, headers: {location: 'https://claude.ai/login'}})
  );
  await extension.context.route('https://claude.ai/login', route =>
    route.fulfill({contentType: 'text/html', body: fixture(providers[engine])})
  );

  const result = await searchImage(extension);
  await expect(result).toHaveURL('https://claude.ai/login');
  const panel = extension.context
    .pages()
    .find(page => page.url() === extension.url('sidepanel'));
  await result.bringToFront();
  await expect(
    panel.getByRole('button', {name: 'Retry · Claude'})
  ).toBeVisible();
  await expect(result.getByRole('textbox')).toBeEmpty();
  expect(await result.evaluate(() => uploads)).toBe(0);
  await expect
    .poll(() => failureEvents(requests))
    .toEqual([expect.objectContaining({engine, stage: 'access'})]);

  await extension.context.unroute(aiChatUrls[engine]);
  await extension.context.route(aiChatUrls[engine], route =>
    route.fulfill({contentType: 'text/html', body: fixture(providers[engine])})
  );
  await result.goto(aiChatUrls[engine]);
  await expect(panel.getByRole('button', {name: 'Retry · Claude'})).toBeVisible();
  await expect(result.getByRole('textbox')).toBeEmpty();
  expect(await result.evaluate(() => uploads)).toBe(0);
});

test('a late Claude reauthentication redirect replaces the handoff error with sign-in', async ({
  extension
}) => {
  const engine = 'claude';
  const intermediateUrl = 'https://claude.ai/reauth';
  const loginUrl = 'https://claude.ai/login?from=logout&reauth=1&returnTo=%2Fnew%3F';
  await selectEngine(extension, engine);
  await extension.context.route(aiChatUrls[engine], route =>
    route.fulfill({status: 302, headers: {location: intermediateUrl}})
  );
  await extension.context.route(intermediateUrl, route =>
    route.fulfill({contentType: 'text/html', body: 'Redirecting'})
  );
  await extension.context.route(url => url.href === loginUrl, route =>
    route.fulfill({contentType: 'text/html', body: '<button data-testid="login-with-google">Continue with Google</button>'})
  );

  const result = await searchImage(extension, {upload: true});
  const panel = extension.context
    .pages()
    .find(page => page.url() === extension.url('sidepanel'));
  const error = panel.getByText('The image search on Claude failed.');
  await expect(error).toBeVisible();
  await result.bringToFront();
  await result.goto(loginUrl);
  await expect(panel.getByRole('button', {name: 'Retry · Claude'})).toBeVisible();
  await expect(error).toHaveCount(0);
  await expect(panel.getByText(/^Opened \d/)).toHaveCount(0);
  await result.goto('https://images.example.test/');
  await expect(panel.getByRole('button', {name: 'Open Claude'})).toBeVisible();
});

test('a provider verification page during retry keeps the original image available', async ({extension}) => {
  const engine = 'claude';
  const loginUrl = 'https://claude.ai/login';
  await selectEngine(extension, engine);
  let state = 'guest';
  await extension.context.route(aiChatUrls[engine], route => {
    if (state === 'guest') return route.fulfill({status: 302, headers: {location: loginUrl}});
    return route.fulfill({
      contentType: 'text/html',
      body: state === 'verification'
        ? '<title>Just a moment...</title><meta http-equiv="refresh" content="300"><script defer src="/cdn-cgi/challenge-platform/example.js"></script><h1>Verify access</h1>'
        : fixture(providers[engine])
    });
  });
  await extension.context.route(loginUrl, route =>
    route.fulfill({contentType: 'text/html', body: '<button id="google">Sign in</button>'})
  );
  const login = await searchImage(extension, {upload: true});
  const panel = extension.context.pages().find(page => page.url() === extension.url('sidepanel'));
  const preview = panel.getByRole('img', {name: 'Preview: fixture.png'});
  const originalImage = await preview.getAttribute('src');
  await expect(login).toHaveURL(loginUrl);
  await login.bringToFront();

  state = 'verification';
  const challengeOpened = extension.context.waitForEvent('page');
  await panel.getByRole('button', {name: 'Retry · Claude'}).click();
  const challenge = await challengeOpened;
  await expect(challenge.getByRole('heading', {name: 'Verify access'})).toBeVisible();
  await expect(panel.getByText('Complete the verification in the Claude tab, then try the search again.')).toBeVisible();
  await expect(panel.getByRole('heading', {name: 'Sign in to search'})).toHaveCount(0);
  await panel.bringToFront();
  await panel.getByRole('button', {name: 'Open Claude'}).click();
  await expect(panel.getByRole('button', {name: 'Retry · Claude'})).toBeEnabled();
  await expect.poll(() => extension.worker.evaluate(async () =>
    (await chrome.tabs.query({active: true}))[0].url
  )).toBe(aiChatUrls[engine]);

  // The verification document can continue to the provider's sign-in page.
  await challenge.goto(loginUrl);
  await expect(panel.getByRole('heading', {name: 'Sign in to search'})).toBeVisible();
  await expect(panel.getByText(/verification in the Claude tab/)).toHaveCount(0);
  state = 'member';
  const resultOpened = extension.context.waitForEvent('page');
  await panel.getByRole('button', {name: 'Retry · Claude'}).click();
  const result = await resultOpened;
  await expect(result.locator('body')).toHaveAttribute('data-bytes', [...imageBytes].join(','));
  await result.evaluate(() => {
    document.querySelector('progress').remove();
    document.querySelector('#send').disabled = false;
  });
  await expect(result).toHaveURL('https://claude.ai/chat/image-search');
  await expect(panel.getByText('Search sent to Claude.')).toBeVisible();
  await expect(preview).toHaveAttribute('src', originalImage);
  expect(await result.evaluate(() => messages.length)).toBe(1);
});

test('a Claude login redirect after Send leaves the attempt out of sign-in recovery', async ({
  extension
}) => {
  const engine = 'claude';
  const loginUrl = 'https://claude.ai/login?reauth=1';
  await selectEngine(extension, engine);
  await extension.context.route(aiChatUrls[engine], route =>
    route.fulfill({contentType: 'text/html', body: fixture(providers[engine])})
  );
  await extension.context.route(url => url.href === loginUrl, route =>
    route.fulfill({contentType: 'text/html', body: 'Sign in'})
  );
  const result = await searchImage(extension, {upload: true});
  const panel = extension.context
    .pages()
    .find(page => page.url() === extension.url('sidepanel'));
  await expect(result.locator('progress')).toBeVisible();
  await result.evaluate(url => {
    const send = document.querySelector('#send');
    send.onclick = () => {
      sessionStorage.setItem('attemptedSends', String(1 + Number(sessionStorage.getItem('attemptedSends'))));
      location.assign(url);
    };
    document.querySelector('progress').remove();
    send.disabled = false;
  }, loginUrl);
  await expect(result).toHaveURL(loginUrl);
  await expect(panel.getByText(/Couldn’t confirm that the search started on Claude/)).toBeVisible();
  await expect(panel.getByRole('heading', {name: 'Sign in to search'})).toHaveCount(0);
  expect(await result.evaluate(() => sessionStorage.getItem('attemptedSends'))).toBe('1');
});

test('closing a pending provider tab reports the interruption and keeps the selected image', async ({extension}) => {
  await selectEngine(extension, 'claude');
  await extension.context.route(aiChatUrls.claude, route =>
    route.fulfill({contentType: 'text/html', body: fixture(providers.claude)})
  );
  const result = await searchImage(extension, {upload: true});
  await expect(result.locator('progress')).toBeVisible();
  const panel = extension.context.pages().find(page => page.url() === extension.url('sidepanel'));
  await result.close();
  await expect(panel.getByText(/^The Claude tab closed\./)).toBeVisible();
  await expect(panel.getByRole('img', {name: 'Preview: fixture.png'})).toBeVisible();
  await expect(panel.getByRole('button', {name: 'New search'})).toBeEnabled();
  await expect(panel.getByText(/^Opened \d/)).toHaveCount(0);
  await expect(panel.getByRole('button', {name: 'Retry · Claude'})).toHaveCount(0);
});
