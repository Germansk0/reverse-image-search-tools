import {expect, fixtureOrigin, imageUrl, test} from './extension.js';

async function clickAllEngines(extension, source, parsePage) {
  await source.bringToFront();
  if (parsePage) {
    await source
      .getByRole('img', {name: 'Fixture image'})
      .click({button: 'right'});
    await source.keyboard.press('Escape');
  }

  return extension.worker.evaluate(
    async ({sourceUrl, imageUrl}) => {
      const [tab] = await chrome.tabs.query({url: sourceUrl});
      // Exercise the registered production handler with Chrome's event dispatch.
      chrome.contextMenus.onClicked.dispatch(
        {
          menuItemId: 'search_allEngines_1',
          mediaType: 'image',
          srcUrl: imageUrl,
          pageUrl: sourceUrl,
          frameId: 0
        },
        tab
      );
      return {id: tab.id, windowId: tab.windowId};
    },
    {sourceUrl: source.url(), imageUrl}
  );
}

async function resultTabs(extension) {
  return extension.worker.evaluate(async () =>
    (await chrome.tabs.query({}))
      .filter(tab => /^https:\/\/www\.(bing|tineye)\.com\//.test(tab.url))
      .map(tab => ({id: tab.id, windowId: tab.windowId, groupId: tab.groupId}))
  );
}

for (const parsePage of [false, true]) {
  test(`right-click searches create separate groups with ${parsePage ? 'page parsing' : 'direct image URLs'}`, async ({
    extension
  }) => {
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
    const sourceTab = await clickAllEngines(extension, source, parsePage);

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
    const first = await resultTabs(extension);
    expect(first.every(tab => tab.windowId === sourceTab.windowId)).toBe(true);
    const firstIds = first.map(tab => tab.id);
    const firstGroupId = first[0].groupId;

    await clickAllEngines(extension, source, parsePage);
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
