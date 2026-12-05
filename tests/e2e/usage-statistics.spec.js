import {expect, fixtureOrigin, imageBytes, imageUrl, observeUmami, test} from './extension.js';
import {selectCaptureArea} from './native-panel.js';
import release from '../../package.json' with {type: 'json'};

async function search(panel) {
  await panel.getByRole('button', {name: /Search by image|Search with \d+ images/}).click();
  await expect(panel.locator('.search-feedback')).toContainText(/Opened \d+/);
}

async function pasteImage(panel) {
  await panel.getByRole('button', {name: 'Choose file', exact: true}).evaluate((button, bytes) => {
    const clipboardData = new DataTransfer();
    const file = new File([new Uint8Array(bytes)], 'clipboard-private.png', {type: 'image/png'});
    clipboardData.items.add(file);
    button.dispatchEvent(new ClipboardEvent('paste', {bubbles: true, cancelable: true, clipboardData}));
  }, [...imageBytes]);
}

async function pasteLink(panel) {
  await panel.getByRole('textbox', {name: 'Image link'}).evaluate((input, url) => {
    const clipboardData = new DataTransfer();
    clipboardData.setData('text/plain', url);
    input.dispatchEvent(new ClipboardEvent('paste', {bubbles: true, cancelable: true, clipboardData}));
  }, imageUrl);
}

test('usage statistics start on and the Settings switch saves keyboard changes', async ({extension}) => {
  const searches = await observeUmami(extension);
  const settings = await extension.context.newPage();
  await settings.setViewportSize({width: 360, height: 640});
  await settings.goto(extension.url('options'));
  const toggle = settings.getByRole('checkbox', {name: 'Share usage statistics'});
  await expect(toggle).toBeChecked();
  await expect(toggle).toHaveAccessibleDescription(/which search engines you use/);

  const panel = await extension.openPanel();
  await pasteLink(panel);
  await search(panel);
  await expect.poll(() => searches.length).toBe(1);

  await settings.bringToFront();
  await toggle.press('Space');
  await expect.poll(() => extension.readOptions('shareUsageStatistics')).toEqual({shareUsageStatistics: false});
  await settings.reload();
  await expect(toggle).not.toBeChecked();

  await panel.bringToFront();
  await panel.reload();
  await pasteLink(panel);
  await search(panel);
  expect(searches).toHaveLength(1);

  await settings.bringToFront();
  await toggle.press('Space');
  await expect.poll(() => extension.readOptions('shareUsageStatistics')).toEqual({shareUsageStatistics: true});
  await panel.bringToFront();
  await panel.reload();
  await pasteLink(panel);
  await search(panel);
  await expect.poll(() => searches.length).toBe(2);
});

test('all five search sources send one search event with each opened engine', async ({extension}) => {
  const searches = await observeUmami(extension);
  await extension.worker.evaluate(() => chrome.storage.local.set({
    engines: ['bing', 'tineye'],
    disabledEngines: [],
    searchModeContextMenu: 'selectUrl',
    imgFullParse: false,
    detectAltImageDimension: false,
    tabInBackgound: true
  }));

  const panel = await extension.openPanel();
  const file = name => ({name, mimeType: 'image/png', buffer: imageBytes});
  await panel.locator('input[type=file]').setInputFiles([file('private-one.png'), file('private-two.png')]);
  await search(panel);
  await expect.poll(() => searches.length).toBe(1);

  await panel.reload();
  await pasteImage(panel);
  await search(panel);
  await expect.poll(() => searches.length).toBe(2);

  await panel.reload();
  await pasteLink(panel);
  await search(panel);
  await expect.poll(() => searches.length).toBe(3);

  await panel.reload();
  const source = await extension.context.newPage();
  await source.goto(fixtureOrigin);
  await source.bringToFront();
  const captureFrame = source.waitForEvent('framenavigated', {
    predicate: frame => frame.url().startsWith(extension.url('capture'))
  });
  await panel.getByRole('button', {name: 'Capture area'}).evaluate(button => button.click());
  const frame = await captureFrame;
  await selectCaptureArea(source, frame);
  await frame.getByRole('button', {name: 'Use screenshot'}).click();
  await expect(panel.getByRole('img', {name: 'Preview: Page capture.png'})).toBeVisible();
  expect(searches).toHaveLength(3);
  await panel.bringToFront();
  await search(panel);
  await expect.poll(() => searches.length).toBe(4);

  await extension.worker.evaluate(async ({sourceUrl, imageUrl}) => {
    await chrome.storage.local.set({interfaceLanguage: 'pl'});
    const [tab] = await chrome.tabs.query({url: sourceUrl});
    chrome.contextMenus.onClicked.dispatch({
      menuItemId: 'search_tineye_1', mediaType: 'image', srcUrl: imageUrl, pageUrl: sourceUrl, frameId: 0
    }, tab);
  }, {sourceUrl: source.url(), imageUrl});
  await expect.poll(() => searches.length).toBe(5);

  const sources = ['upload', 'clipboard_image', 'image_url', 'capture', 'right_click'];
  for (const [index, request] of searches.entries()) {
    const rightClick = sources[index] === 'right_click';
    const language = rightClick ? 'pl' : 'en';
    const body = request.postDataJSON();
    body.payload.data.engine.sort();
    expect(request.method()).toBe('POST');
    expect(body).toEqual({
      type: 'event',
      payload: {
        website: '41322133-3161-4348-b4a4-d739eb0ce96a',
        hostname: 'reverse-image-search-tools.tilda.ws',
        url: '/extension/search',
        language,
        name: 'rist_extension_search',
        data: {
          source: sources[index],
          entry_point: rightClick ? 'right_click' : 'side_panel',
          language,
          version: release.version,
          engine: rightClick ? ['tineye'] : ['bing', 'tineye'],
          ...(index === 0 ? {first_search_within_24h: true} : {})
        }
      }
    });
  }
});
