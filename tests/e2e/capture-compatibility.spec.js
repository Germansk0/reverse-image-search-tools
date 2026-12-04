import {expect, fixtureOrigin, test} from './extension.js';
import {selectCaptureArea} from './native-panel.js';

async function openCapturePanel(extension, url = fixtureOrigin) {
  const panel = await extension.openPanel();
  const source = await extension.context.newPage();
  await source.goto(url);
  await source.bringToFront();
  const capture = panel.getByRole('button', {name: 'Capture area'});
  return {panel, source, capture, requestCapture: () => capture.evaluate(button => button.click())};
}

test('a protected browser page shows capture is unavailable', async ({extension}) => {
  const {panel, source, capture, requestCapture} = await openCapturePanel(extension, 'chrome://version/');
  const pageCount = extension.context.pages().length;
  await requestCapture();

  await expect(panel.getByText('This page can’t be captured. Try another webpage.')).toBeVisible();
  await expect(capture).toBeEnabled();
  await expect(panel.getByRole('button', {name: 'Use screenshot'})).toHaveCount(0);
  expect(source.frames()).toHaveLength(1);
  expect(extension.context.pages()).toHaveLength(pageCount);
});

test('capture restores the page script on an already-open website', async ({extension}) => {
  const {source, requestCapture} = await openCapturePanel(extension);
  await extension.worker.evaluate(async url => {
    const [tab] = await chrome.tabs.query({url});
    await chrome.scripting.executeScript({target: {tabId: tab.id}, func: () => delete globalThis.runStore.baseModule});
  }, source.url());

  const frameOpened = source.waitForEvent('framenavigated', {
    predicate: frame => frame.url().startsWith(extension.url('capture'))
  });
  await requestCapture();
  const frame = await frameOpened;
  await expect(frame.getByRole('button', {name: 'Use screenshot'})).toBeVisible();
});

test('capture works on the webpage with external overlay CSS blocked', async ({extension}) => {
  const {panel, source, requestCapture} = await openCapturePanel(extension);
  const cdp = await extension.context.newCDPSession(source);
  await cdp.send('Network.enable');
  await cdp.send('Network.setBlockedURLs', {urls: ['*/src/content/style.css']});

  const frameOpened = source.waitForEvent('framenavigated', {
    predicate: frame => frame.url().startsWith(extension.url('capture'))
  });
  await requestCapture();
  const frame = await frameOpened;
  await selectCaptureArea(source, frame);
  await frame.getByRole('button', {name: 'Use screenshot'}).click();

  const preview = panel.getByRole('img', {name: 'Preview: Page capture.png'});
  await expect(preview).toBeVisible();
  await expect.poll(() => preview.evaluate(image => {
    if (!image.naturalWidth) return null;
    const context = new OffscreenCanvas(1, 1).getContext('2d');
    context.drawImage(image, 0, 0, 1, 1);
    return [...context.getImageData(0, 0, 1, 1).data];
  })).toEqual([0, 128, 0, 255]);
  await expect(panel.getByRole('button', {name: 'Use screenshot'})).toHaveCount(0);
});

test('an overlay timeout closes the capture and allows retry', async ({extension}) => {
  const {panel, source, capture, requestCapture} = await openCapturePanel(extension);
  await source.addInitScript(() => {
    if (location.protocol !== 'chrome-extension:' || location.pathname !== '/src/capture/index.html') return;
    for (const runtime of new Set([globalThis.chrome?.runtime, globalThis.browser?.runtime].filter(Boolean))) {
      const send = runtime.sendMessage.bind(runtime);
      runtime.sendMessage = (request, ...args) => request.id === 'panelCaptureReady' ? Promise.resolve() : send(request, ...args);
    }
  });

  await requestCapture();
  await expect(panel.getByText('This page can’t be captured. Try another webpage.')).toBeVisible();
  await expect(capture).toBeEnabled();
  await expect(panel.getByRole('button', {name: 'Use screenshot'})).toHaveCount(0);
  const frame = source.frames().find(item => item.url().startsWith(extension.url('capture')));
  await expect(frame.getByRole('button', {name: 'Use screenshot'})).toBeHidden();
});
