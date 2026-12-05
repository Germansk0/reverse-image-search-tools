import {
  expect,
  fixtureOrigin,
  imageBytes,
  imageUrl,
  test
} from './extension.js';

const fixture = `<!doctype html><main><form>
  <input type="file" accept="image/*" capture>
  <input type="file" accept="image/*,video/*" multiple hidden>
  <input type="file" accept="image/*" multiple hidden>
  <input type="file" multiple hidden>
  <button type="button" data-composer-navigation-target="add-context">Tools</button>
  <div contenteditable="true" role="textbox" data-composer-markdown></div>
  <button type="submit">Send</button>
</form></main><script>
  window.messages = [];
  const form = document.querySelector('form');
  const editor = form.querySelector('[role=textbox]');
  const tools = form.querySelector('button');
  tools.onclick = () => {
    const item = document.createElement('button');
    item.type = 'button';
    item.dataset.listNavigationItem = 'true';
    item.textContent = 'Web search';
    item.onclick = () => {
      const chip = document.createElement('span');
      chip.dataset.systemHintType = 'search';
      chip.contentEditable = 'false';
      chip.textContent = 'Web search';
      editor.append(chip, ' ');
      form.dataset.mode = 'web';
      item.remove();
    };
    document.body.append(item);
  };
  form.querySelector('input[multiple]:not([accept])').onchange = async event => {
    const file = event.target.files[0];
    const preview = new Image();
    preview.alt = file.name;
    form.append(preview, document.createElement('progress'));
    form.dataset.bytes = [...new Uint8Array(await file.arrayBuffer())].join(',');
  };
  form.onsubmit = event => {
    event.preventDefault();
    editor.querySelector('[data-system-hint-type]')?.remove();
    window.messages.push({prompt: editor.innerText.trim(), mode: form.dataset.mode, uploading: !!form.querySelector('progress')});
    editor.textContent = '';
    const turn = document.createElement('article');
    turn.dataset.messageAuthorRole = 'assistant';
    form.after(turn);
    history.pushState(null, '', '/c/test-search');
  };
</script>`;

async function enableChatGPT(extension, changes = {}) {
  await extension.worker.evaluate(async changes => {
    const {disabledEngines} = await chrome.storage.local.get('disabledEngines');
    await chrome.storage.local.set({
      disabledEngines: disabledEngines.filter(id => id !== 'chatgpt'),
      sidebarEngineSelection: {mode: 'custom', engines: ['chatgpt']},
      ...changes
    });
  }, changes);
  await extension.context.route('https://chatgpt.com/**', route =>
    route.fulfill({contentType: 'text/html', body: fixture})
  );
}

async function startLinkSearch(extension) {
  const panel = await extension.openPanel();
  await panel.getByRole('textbox', {name: 'Image link'}).fill(imageUrl);
  await panel.getByRole('button', {name: 'Preview image'}).click();
  await expect(panel.locator('#engine-selector-button')).toContainText(
    'ChatGPT'
  );
  const opened = extension.context.waitForEvent('page');
  await panel.getByRole('button', {name: 'Search by image'}).click();
  return opened;
}

test('signed-in ChatGPT uses the desktop picker, waits for upload and Send, and starts one search', async ({
  extension
}) => {
  await enableChatGPT(extension);
  const result = await startLinkSearch(extension);
  const editor = result.getByRole('textbox');
  await expect(editor).toContainText('Search the web for the attached image.');
  await expect(result.locator('form')).toHaveAttribute(
    'data-bytes',
    [...imageBytes].join(',')
  );
  expect(await result.evaluate(() => messages)).toEqual([]);
  await result.evaluate(() => {
    document.querySelector('[type=submit]').disabled = true;
    document.querySelector('progress').remove();
  });
  const prompt = (await editor.innerText()).replace(/^Web search\s*/, '');
  expect(prompt).toMatch(/\*\*Search strategy\*\*\s*\n\s*- First/);
  expect(prompt).toMatch(/\*\*Verification\*\*\s*\n\s*Before confirming/);
  expect(prompt).toContain('**Source attribution:**');
  expect(prompt).toContain('“No exact match verified.”');
  expect(prompt).toMatch(
    /Keep the response concise, evidence-based, and focused on locating the original image\.$/
  );
  expect(await result.evaluate(() => messages)).toEqual([]);
  await result.evaluate(() => {
    document.querySelector('[type=submit]').disabled = false;
  });
  await expect
    .poll(() => result.evaluate(() => messages))
    .toEqual([{prompt, mode: 'web', uploading: false}]);
  await result.reload();
  await expect(result.getByRole('textbox')).toBeEmpty();
  expect(await result.evaluate(() => messages)).toEqual([]);
});

test('ChatGPT replaces a restored desktop draft and submits the image search', async ({extension}) => {
  const draft = 'A previous message\nthat I did not send';
  await enableChatGPT(extension);
  await extension.context.route('https://chatgpt.com/', route =>
    route.fulfill({contentType: 'text/html', body: fixture.replace(
      '  window.messages = [];',
      `  document.querySelector('[role=textbox]').innerText = ${JSON.stringify(draft)};
         const previous = document.createElement('div');
         previous.className = 'composer-attachment-surface';
         previous.setAttribute('role', 'button');
         previous.innerHTML = '<button type="button" aria-label="Remove file">Remove file</button>';
         previous.querySelector('button').onclick = () => previous.remove();
         document.querySelector('form').append(previous);
         window.messages = [];`
    )})
  );

  const result = await startLinkSearch(extension);
  const editor = result.getByRole('textbox');
  await expect(editor).toContainText('Search the web for the attached image.');
  await expect(result.locator('.composer-attachment-surface')).toHaveCount(0);
  await expect(result.locator('form')).toHaveAttribute('data-bytes', [...imageBytes].join(','));
  await result.evaluate(() => document.querySelector('progress').remove());
  await expect.poll(() => result.evaluate(() => messages.map(({prompt, mode}) => ({
    startsWithImageSearch: prompt.startsWith('Search the web for the attached image.'),
    containsDraft: prompt.includes('A previous message'),
    mode
  })))).toEqual([{startsWithImageSearch: true, containsDraft: false, mode: 'web'}]);

  await expect(editor).toBeEmpty();
});

const guestFixture = `<!doctype html><html><body>
<a href="/auth/login">Log in</a>
<form data-mobile-composer data-logged-out>
  <input id="camera" type="file" accept="image/*" capture>
  <input id="library" type="file" accept="image/*" hidden>
  <input id="desktop-photos" type="file" hidden>
  <img alt="" hidden><progress hidden></progress>
  <textarea data-mobile-composer-prompt></textarea>
  <button type="button" data-octane-native-image-menu-trigger popovertarget="tools">Tools</button>
  <div id="tools" popover>
    <button type="button" data-octane-native-image-picker-source="photos"
      data-octane-native-image-picker-input-id="library" hidden>Photos</button>
    <button type="button" data-octane-native-image-picker-source="files"
      data-octane-native-image-picker-input-id="desktop-photos">Add photos</button>
    <button type="button" data-octane-composer-auth-tool>Add files · Log in</button>
    <button type="button" data-octane-web-search-toggle aria-pressed="false">Web search</button>
  </div>
  <button type="submit" hidden>Hidden button</button>
  <button type="submit" data-composer-submit data-stop-label="Stop generating" aria-disabled="true">Send</button>
</form>
<script>
  window.messages = [];
  const form = document.querySelector('form');
  const editor = form.querySelector('textarea');
  const send = form.querySelector('[data-composer-submit]');
  const web = form.querySelector('[data-octane-web-search-toggle]');
  web.onclick = () => { web.setAttribute('aria-pressed', 'true'); };
  form.querySelector('#desktop-photos').onchange = async event => {
    const file = event.target.files[0];
    const preview = new Image();
    preview.alt = file.name;
    preview.dataset.composerImageAttachmentPreview = '';
    preview.src = URL.createObjectURL(file);
    form.append(preview);
    form.dataset.bytes = [...new Uint8Array(await file.arrayBuffer())].join(',');
  };
  editor.oninput = () => { form.dataset.prompt = editor.value; };
  form.onsubmit = event => {
    event.preventDefault();
    window.messages.push({prompt: editor.value, web: web.getAttribute('aria-pressed')});
    editor.value = '';
    send.setAttribute('aria-label', send.dataset.stopLabel);
  };
</script></body></html>`;

async function startGuestSearch(extension) {
  await enableChatGPT(extension);
  await extension.context.route('https://chatgpt.com/', route =>
    route.fulfill({contentType: 'text/html', body: guestFixture})
  );
  const result = await startLinkSearch(extension);
  await expect(
    result.locator('textarea[data-mobile-composer-prompt]')
  ).toBeVisible();
  return result;
}

test('signed-out ChatGPT uses Add photos and clicks Send once with the image and prompt', async ({
  extension
}) => {
  const result = await startGuestSearch(extension);
  const form = result.locator('form');
  await result.evaluate(() => {
    document.documentElement.dataset.octaneHomeBehaviorReady = '1';
  });
  await expect(form).toHaveAttribute('data-bytes', [...imageBytes].join(','));
  await expect(form).toHaveAttribute(
    'data-prompt',
    /Keep the response concise, evidence-based, and focused on locating the original image\.$/
  );
  const prompt = await result.getByRole('textbox').inputValue();
  expect(prompt).toContain('**Verification**\n\nBefore confirming');
  expect(prompt).toContain('“No exact match verified.”');
  expect(await result.evaluate(() => messages)).toEqual([]);
  await result
    .locator('[data-composer-submit]')
    .evaluate(el => el.removeAttribute('aria-disabled'));
  await expect
    .poll(() => result.evaluate(() => messages))
    .toEqual([{prompt, web: 'true'}]);
});

test('ChatGPT handles a guest draft restored while the composer is loading', async ({extension}) => {
  const draft = 'A guest draft';
  const result = await startGuestSearch(extension);
  await result.evaluate(text => {
    document.querySelector('textarea').value = text;
    const restored = document.createElement('div');
    restored.innerHTML = '<img data-composer-image-attachment-preview alt="old photo" width="32" height="32"><button type="button" aria-label="Remove image">Remove image</button>';
    restored.querySelector('button').onclick = () => restored.remove();
    document.querySelector('form').append(restored);
    document.documentElement.dataset.octaneHomeBehaviorReady = '1';
  }, draft);
  await expect(result.getByRole('textbox')).toHaveValue(/^Search the web for the attached image\./);
  await expect(result.getByAltText('old photo')).toHaveCount(0);
  await result.locator('[data-composer-submit]').evaluate(el => el.removeAttribute('aria-disabled'));
  await expect.poll(() => result.evaluate(() => messages.map(({prompt}) => prompt.includes('A guest draft')))).toEqual([false]);

  await expect(result.getByRole('textbox')).toHaveValue('');
});

test('signed-out ChatGPT with only a login-gated attachment action leaves the chat empty', async ({
  extension
}) => {
  const notices = [];
  extension.context.on('console', message => notices.push(message.text()));
  const result = await startGuestSearch(extension);
  await result.evaluate(() => {
    document.querySelector(
      '[data-octane-native-image-picker-input-id="desktop-photos"]'
    ).hidden = true;
    document.documentElement.dataset.octaneHomeBehaviorReady = '1';
  });
  await expect
    .poll(() => notices.some(value => value.includes('error_engineSignIn')))
    .toBe(true);
  await expect(result.getByRole('textbox')).toHaveValue('');
  expect(await result.evaluate(() => messages)).toEqual([]);
});

test('ChatGPT replaces a user edit made during upload and completes the search', async ({
  extension
}) => {
  await enableChatGPT(extension);
  const result = await startLinkSearch(extension);
  const editor = result.getByRole('textbox');
  await expect(editor).toContainText('Search the web');
  await expect(result.locator('form')).toHaveAttribute('data-bytes', [...imageBytes].join(','));
  await editor.fill('My own draft');
  await result.evaluate(() => document.querySelector('progress').remove());
  await expect
    .poll(() => result.evaluate(() => messages.map(({prompt, uploading}) => ({
      startsWithImageSearch: prompt.startsWith('Search the web for the attached image.'),
      containsDraft: prompt.includes('My own draft'),
      uploading
    }))))
    .toEqual([{startsWithImageSearch: true, containsDraft: false, uploading: false}]);
  await expect(editor).toBeEmpty();
});

test('ChatGPT runs for each uploaded image alongside other engines in background tabs', async ({
  extension
}) => {
  await enableChatGPT(extension, {
    tabInBackgound: true,
    sidebarEngineSelection: {mode: 'custom', engines: ['tineye', 'chatgpt']}
  });
  const panel = await extension.openPanel();
  const inputs = ['one.png', 'two.png'].map(name => ({
    name,
    mimeType: 'image/png',
    buffer: imageBytes
  }));
  await panel.locator('input[type=file]').setInputFiles(inputs);
  await panel.getByRole('button', {name: /Search .*images/}).click();
  await expect
    .poll(
      () =>
        extension.context
          .pages()
          .filter(p => p.url() === 'https://chatgpt.com/').length
    )
    .toBe(2);
  const tabs = extension.context
    .pages()
    .filter(p => p.url() === 'https://chatgpt.com/');
  for (const tab of tabs) {
    await expect(tab.getByRole('textbox')).toContainText('Search the web');
    await tab.evaluate(() => document.querySelector('progress').remove());
    await expect.poll(() => tab.evaluate(() => messages.length)).toBe(1);
  }
  expect(
    extension.context
      .pages()
      .filter(p => p.url().startsWith('https://www.tineye.com')).length
  ).toBe(2);
});

test('upgrade adds the AI engines and preserves the saved selection', async ({
  extension
}) => {
  await extension.worker.evaluate(() =>
    chrome.storage.local.set({
      storageVersion: '20261112000001_remove_lenso',
      engines: ['tineye', 'bing'],
      disabledEngines: ['bing'],
      imgFullParse: false,
      detectAltImageDimension: false,
      searchModeContextMenu: 'selectUrl',
      sidebarEngineSelection: {mode: 'custom', engines: ['tineye']}
    })
  );
  await extension.restart();
  await expect
    .poll(() =>
      extension.readOptions([
        'engines',
        'disabledEngines',
        'sidebarEngineSelection'
      ])
    )
    .toEqual({
      engines: ['tineye', 'bing', 'chatgpt', 'gemini', 'claude', 'perplexity'],
      disabledEngines: ['bing', 'chatgpt', 'gemini', 'claude', 'perplexity'],
      sidebarEngineSelection: {mode: 'custom', engines: ['tineye']}
    });
  const panel = await extension.openPanel();
  await panel.getByRole('textbox', {name: 'Image link'}).fill(imageUrl);
  await panel.getByRole('button', {name: 'Preview image'}).click();
  await expect(panel.locator('#engine-selector-button')).toHaveAccessibleName('Search engines TinEye');
  const opened = extension.context.waitForEvent('page');
  await panel.getByRole('button', {name: 'Search by image'}).click();
  await expect(await opened).toHaveURL(/^https:\/\/www\.tineye\.com\//);
  await expect(panel.getByText('Opened 1 search tab.')).toBeVisible();
});

test('right-click Search all includes ChatGPT when enabled', async ({
  extension
}) => {
  await enableChatGPT(extension, {
    engines: ['tineye', 'chatgpt'],
    disabledEngines: [],
    searchModeContextMenu: 'selectUrl',
    imgFullParse: false,
    detectAltImageDimension: false
  });
  const source = await extension.context.newPage();
  await source.goto(fixtureOrigin + '/');
  await extension.worker.evaluate(
    async ({pageUrl, imageUrl}) => {
      const [tab] = await chrome.tabs.query({url: pageUrl});
      chrome.contextMenus.onClicked.dispatch(
        {
          menuItemId: 'search_allEngines_1',
          mediaType: 'image',
          srcUrl: imageUrl,
          pageUrl,
          frameId: 0
        },
        tab
      );
    },
    {pageUrl: source.url(), imageUrl}
  );
  const chatTab = () =>
    extension.context.pages().find(tab => tab.url() === 'https://chatgpt.com/');
  await expect.poll(() => Boolean(chatTab())).toBe(true);
  const result = chatTab();
  await expect(result.getByRole('textbox')).toContainText('Search the web');
  await result.evaluate(() => document.querySelector('progress').remove());
  await expect.poll(() => result.evaluate(() => messages.length)).toBe(1);
});

test('ChatGPT leaves an authentication redirect alone and never resumes that task', async ({
  extension
}) => {
  await enableChatGPT(extension);
  await extension.context.route('https://chatgpt.com/', route =>
    route.fulfill({
      status: 302,
      headers: {location: 'https://auth.openai.com/log-in'}
    })
  );
  const result = await startLinkSearch(extension);
  await expect(result).toHaveURL('https://auth.openai.com/log-in');
  await expect
    .poll(() =>
      extension
        .readOptions('taskRegistry')
        .then(x => Object.keys(x.taskRegistry.tasks))
    )
    .toEqual([]);
  await extension.context.unroute('https://chatgpt.com/');
  await result.goto('https://chatgpt.com/');
  await expect(result.getByRole('textbox')).toBeEmpty();
  expect(await result.evaluate(() => messages)).toEqual([]);
});
