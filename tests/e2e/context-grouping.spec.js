import {expect, fixtureOrigin, imageBytes, imageUrl, test} from './extension.js';

const bingUploader = 'https://www.bing.com/images';

async function stubBingUploader(context) {
  await context.route(bingUploader, route => route.fulfill({
    contentType: 'text/html',
    body: `<button id="sb_sbi">Search using an image</button>
           <h1 hidden>Visual Search results</h1>
           <script>
             document.querySelector('#sb_sbi').addEventListener('click', () => {
               const input = document.createElement('input');
               input.type = 'file';
               input.id = 'sb_fileinput';
               input.addEventListener('change', async () => {
                 const file = input.files[0];
                 if (!file) return;
                 document.body.dataset.bytes = [...new Uint8Array(await file.arrayBuffer())].join(',');
                 document.querySelector('h1').hidden = false;
               });
               document.body.append(input);
             });
           </script>`
  }));
}

async function expectBingResults(context) {
  const pages = () => context.pages().filter(page => page.url() === bingUploader);
  await expect.poll(() => pages().length).toBe(1);
  const [results] = pages();
  await expect(results.getByRole('heading', {name: 'Visual Search results'})).toBeVisible({timeout: 12000});
  await expect(results.locator('body')).toHaveAttribute('data-bytes', [...imageBytes].join(','));
}

async function clickSearchCommand(extension, source, parsePage, engine = 'allEngines') {
  await source.bringToFront();
  if (parsePage) {
    await source
      .getByRole('img', {name: 'Fixture image'})
      .click({button: 'right'});
    await source.keyboard.press('Escape');
  }

  return extension.worker.evaluate(
    async ({sourceUrl, imageUrl, engine}) => {
      const [tab] = await chrome.tabs.query({url: sourceUrl});
      // Exercise the registered production handler with Chrome's event dispatch.
      chrome.contextMenus.onClicked.dispatch(
        {
          menuItemId: `search_${engine}_1`,
          mediaType: 'image',
          srcUrl: imageUrl,
          pageUrl: sourceUrl,
          frameId: 0
        },
        tab
      );
      return {id: tab.id, windowId: tab.windowId};
    },
    {sourceUrl: source.url(), imageUrl, engine}
  );
}

async function resultTabs(extension) {
  return extension.worker.evaluate(async () =>
    (await chrome.tabs.query({}))
      .filter(tab => /^https:\/\/www\.(bing|tineye)\.com\//.test(tab.url))
      .map(tab => ({id: tab.id, windowId: tab.windowId, groupId: tab.groupId}))
  );
}

test('the Bing right-click command uploads the selected image and renders results', async ({extension}) => {
  await stubBingUploader(extension.context);
  const source = await extension.context.newPage();
  await source.goto(fixtureOrigin);
  await clickSearchCommand(extension, source, true, 'bing');
  await expectBingResults(extension.context);
});

for (const parsePage of [false, true]) {
  test(`right-click searches create separate groups with ${parsePage ? 'page parsing' : 'direct image URLs'}`, async ({
    extension
  }) => {
    await stubBingUploader(extension.context);
    await extension.worker.evaluate(
      options => chrome.storage.local.set(options),
      {
        engines: ['bing', 'tineye'],
        disabledEngines: [],
        searchModeContextMenu: 'selectUrl',
        imgFullParse: parsePage,
        detectAltImageDimension: false,
        tabInBackgound: true
      }
    );
    const source = await extension.context.newPage();
    await source.goto(`${fixtureOrigin}/`);
    const sourceTab = await clickSearchCommand(extension, source, parsePage);

    await expect
      .poll(async () => {
        const tabs = await resultTabs(extension);
        return (
          tabs.length === 2 &&
          tabs[0].groupId >= 0 &&
          tabs[1].groupId === tabs[0].groupId
        );
      })
      .toBe(true);
    await expectBingResults(extension.context);
    const first = await resultTabs(extension);
    expect(first.every(tab => tab.windowId === sourceTab.windowId)).toBe(true);
    const firstIds = first.map(tab => tab.id);
    const firstGroupId = first[0].groupId;

    await clickSearchCommand(extension, source, parsePage);
    await expect
      .poll(async () => {
        const tabs = await resultTabs(extension);
        const next = tabs.filter(tab => !firstIds.includes(tab.id));
        return (
          tabs.length === 4 &&
          next.length === 2 &&
          next[0].groupId >= 0 &&
          next[1].groupId === next[0].groupId &&
          next[0].groupId !== firstGroupId
        );
      })
      .toBe(true);
    const all = await resultTabs(extension);
    expect(
      all.filter(tab => firstIds.includes(tab.id)).map(tab => tab.groupId)
    ).toEqual([firstGroupId, firstGroupId]);
    expect(all.every(tab => tab.windowId === sourceTab.windowId)).toBe(true);
    const original = await extension.worker.evaluate(
      id => chrome.tabs.get(id),
      sourceTab.id
    );
    expect(original.groupId).toBe(-1);
    expect(original.active).toBe(true);
  });
}
